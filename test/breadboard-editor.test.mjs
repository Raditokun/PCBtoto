import assert from 'node:assert/strict';
import test from 'node:test';
import { generationCasesV42 } from '../benchmarks/breadboard-generation/corpus-v42.mjs';
import { readProjectFile } from '../core/project-file.mjs';
import { parseCDL, validateProject } from '../core/project.mjs';
import { templates } from '../core/templates.mjs';
import { generationIssue, generationSettings, makeGenerationRunner, readBreadboardDerivation, sourceRevision,
  verifiedBreadboard } from '../web/breadboard-generation.mjs';
import { runBreadboardOperation } from '../web/breadboard-generation-worker.mjs';
import { draw } from '../web/drawing.mjs';

const cases = generationCasesV42();
const scenario = id => cases.find(item => item.id === id);
const raw = 'circuit "Protected tap"\npart R resistor resistance=10k\njunction Tap\nwire R.p1 &Tap\nport output "Tap" &Tap';

test('hiding breadboard labels clears overlays on selected components while keeping wires and pin targets', () => {
  const project = parseCDL(`circuit "Label visibility"
board off
breadboard B bb170 at 0 0
part R1 resistor at 76 35 note="Check here"
part R2 resistor at 171 54
net SIGNAL R1.p2
wire R1.p2 R2.p1`);
  const state = { mode:'breadboard', selection:{ kind:'part', id:'R1' }, transform:{ x:0, y:0, scale:1 } };
  const shown = draw(project, { ...state, labels:true });
  const hidden = draw(project, { ...state, labels:false });
  assert.match(shown, /class="component-label"/);
  assert.match(shown, /Check here/);
  assert.match(shown, /data-net-label="SIGNAL"/);
  assert.doesNotMatch(hidden, /component-label|Check here|data-net-label/);
  assert.match(hidden, /class="scene-part selected" data-part="R1"/);
  assert.match(hidden, /data-pin="R1.p2"/);
  assert.match(hidden, /data-board="B"/);
  const wire = /<path [^<>]+data-wire="W1"[^<>]*>/;
  assert.match(shown, wire);
  assert.equal(hidden.match(wire)?.[0], shown.match(wire)?.[0]);
  assert.match(draw(project, { ...state, mode:'schematic', labels:false }), /data-net-label="SIGNAL"/);
});

test('editor options preserve core settings and reject incompatible board rails', () => {
  const settings = { boardType:'bb400', rails:'split', mode:'wires', preset:'readable', effort:'deep' };
  assert.deepEqual(generationSettings(settings), { boardType:'bb400', rails:'split', optimization:{ mode:'wires', preset:'readable' } });
  assert.deepEqual(generationSettings({ ...settings, mode:'none' }).optimization, { mode:'none' });
  for (const effort of ['quick','balanced','deep']) {
    assert.equal(generationSettings({ ...settings, mode:'full', effort }).optimization.effort, effort);
  }
  assert.throws(() => generationSettings({ ...settings, boardType:'bb170' }), /rail configuration/);
  assert.throws(() => generationSettings({ ...settings, boardType:'' }), /Select a breadboard/);
});

test('editor preflight distinguishes unsupported layouts and proven board limits', async () => {
  for (const [id, code] of [['unsupported-smd','unsupported-footprint'], ['insufficient-holes','insufficient-holes'],
    ['insufficient-terminal-strips','insufficient-compatible-strips'], ['invalid-source','invalid-source']]) {
    const { source, options } = scenario(id);
    const result = await runBreadboardOperation({ operation:'preflight', source, options });
    assert.ok(!result.ok && result.issues.some(issue => issue.code === code), id);
    assert.ok(result.issues.every(issue => generationIssue(issue)));
  }
  const source = parseCDL('circuit "PCB layout"\nboard off\npart R resistor at 0 0');
  source.pcb.placement.R = { x:5,y:5,rotation:0,side:'front' };
  assert.equal((await runBreadboardOperation({ operation:'preflight', source })).issues[0].code, 'physical-pcb-source');
  const alreadySeated = await runBreadboardOperation({ operation:'generate', source:raw, options:{ boardType:'bb170' } });
  const rejected = await runBreadboardOperation({ operation:'preflight', source:alreadySeated.project });
  assert.ok(!rejected.ok && /already uses breadboard contacts/.test(generationIssue(rejected.issues[0])));
});

test('built-in simulation schematics report what is needed for breadboard preflight', async () => {
  const options = { boardType: 'bb170', rails: 'none' };
  const rc = await runBreadboardOperation({ operation: 'preflight', source: templates.rc.source, options });
  assert.ok(!rc.ok);
  const messages = Object.fromEntries(rc.issues.map(issue => [issue.subject, generationIssue(issue)]));
  assert.match(messages.V1, /input ports.*return/);
  assert.match(messages.GND1, /GND net/);
  const counter = await runBreadboardOperation({ operation: 'preflight', source: templates.counter.source, options });
  assert.match(generationIssue(counter.issues.find(issue => issue.type === 'jk')), /physical logic IC.*power/);
  assert.match(generationIssue({ code: 'unsupported-footprint', type: 'resistor_0603' }), /through-hole equivalent/);
});

test('editor worker returns verified results across board sizes, examples, and mode settings', async () => {
  for (const [id, mode, effort, rails] of [['voltage-divider/bb170','none',undefined,'none'],
    ['rc-low-pass/bb400','wires',undefined,'continuous'], ['npn-switch/bb400','full','quick','split'],
    ['pushbutton/bb170','wires',undefined,'none'], ['ne555-timer/bb830','full','balanced','continuous'],
    ['counter-leds/bb400','full','deep','continuous'], ['interconnected-ics/bb830','wires',undefined,'split']]) {
    const { source:input, options:{ boardType } } = scenario(id);
    const source = typeof input === 'string' ? input : validateProject({ ...input,
      parts: input.parts.map((part,index) => ({ x:30 + 80*index, y:100, ...part })),
      junctions: input.junctions.map(junction => ({ x:100,y:200,...junction })) });
    const options = generationSettings({ boardType, rails, mode, preset:'readable', effort });
    const phases = [];
    const preflight = await runBreadboardOperation({ operation:'preflight', source, options });
    assert.equal(preflight.ok, true, id);
    const generated = await runBreadboardOperation({ operation:'generate', source, options }, phase => phases.push(phase));
    assert.equal(generated.ok, true, `${id} ${JSON.stringify(generated.issues)}`);
    assert.ok(verifiedBreadboard(generated.validation), id);
    assert.deepEqual([generated.project.boards[0].type, generated.project.boards[0].rails], [boardType, rails]);
    assert.equal(phases[0], 'generation');
    assert.equal(phases.at(-1), 'final-validation');
    if (mode !== 'none') assert.ok(phases.includes('optimization'));
    assert.ok(Object.values(generated.final).every(Number.isFinite), id);
  }
});

test('bounded search returns no partial project and a harmless fallback is previewable', async () => {
  const { source, options } = scenario('candidate-budget');
  assert.ok((await runBreadboardOperation({ operation:'preflight', source, options })).ok);
  const limited = await runBreadboardOperation({ operation:'generate', source, options });
  assert.equal(limited.status, 'search-budget-exhausted');
  assert.ok(!Object.hasOwn(limited,'project'));
  const fallback = await runBreadboardOperation({ operation:'generate', source:raw,
    options:{ boardType:'bb170', optimization:{ mode:'wires' } } });
  assert.equal(fallback.optimization.status, 'fallback');
  assert.ok(verifiedBreadboard(fallback.validation));
  assert.deepEqual(fallback.before, fallback.final);
});

test('Project JSON round-trips access metadata and edited layouts lose independent verification', async () => {
  const settings = generationSettings({ boardType:'bb170', rails:'none', mode:'none' });
  const result = await runBreadboardOperation({ operation:'generate', source:raw, options:settings });
  const derivation = { version:1, source:result.logicalSource, sourceId:'original', sourceRevision:await sourceRevision(raw),
    settings, junctions:result.junctions, portHoles:result.portHoles };
  const { project: imported } = readProjectFile(JSON.stringify({ ...result.project, breadboardDerivation:derivation }));
  const { breadboardDerivation, ...project } = imported;
  assert.deepEqual(readBreadboardDerivation(breadboardDerivation), derivation);
  assert.notEqual(derivation.sourceRevision, await sourceRevision(raw + '\n# changed'));
  const verify = mappings => runBreadboardOperation({ operation:'verify', source:derivation.source, project, mappings });
  const mappings = { junctions:derivation.junctions, portHoles:derivation.portHoles };
  assert.ok(verifiedBreadboard(await verify(mappings)));
  assert.ok(!verifiedBreadboard(await verify({ ...mappings, portHoles:{} })));
  project.parts[0].props.resistance = 330;
  assert.ok(!verifiedBreadboard(await verify(mappings)));
  assert.equal(readBreadboardDerivation({ ...derivation, junctions:{ Tap:'@B.X99' } }), null);
});

test('generation runner ignores late responses after cancellation and supersession', () => {
  const workers = [], seen = [];
  const runner = makeGenerationRunner(() => {
    const worker = { terminate() { this.terminated = true; }, postMessage(request) { this.request = request; } };
    workers.push(worker);
    return worker;
  });
  const callbacks = { onPhase:phase => seen.push(phase), done:result => seen.push(result) };
  try {
    for (const phase of ['generation','optimization']) {
      runner.start({ operation:'generate' }, callbacks);
      const worker = workers.at(-1), deliver = worker.onmessage;
      deliver({ data:{ phase } });
      runner.cancel();
      assert.ok(worker.terminated && worker.onmessage === null);
      deliver({ data:{ result:'cancelled success must be ignored' } });
    }
    runner.start({ operation:'preflight' }, callbacks);
    const superseded = workers.at(-1).onmessage;
    runner.start({ operation:'generate' }, callbacks);
    superseded({ data:{ result:'superseded response must be ignored' } });
    workers.at(-1).onmessage({ data:{ result:'ready' } });
    assert.deepEqual(seen, ['generation','optimization','ready']);
    assert.ok(workers.every(worker => worker.terminated));
  } finally { runner.cancel(); }
});

test('generation runner terminates on timeout and worker errors', async () => {
  for (const event of ['timeout','error','messageerror']) {
    const worker = { terminate() { this.terminated = true; }, postMessage() {} };
    const runner = makeGenerationRunner(() => worker, { timeoutMs:5 });
    const result = await new Promise(resolve => {
      runner.start({ operation:'generate' }, { done:(_,error) => resolve(error) });
      if (event !== 'timeout') worker[`on${event}`]({});
    });
    assert.ok(worker.terminated && result);
  }
});
