import assert from 'node:assert/strict';
import test from 'node:test';
import { generationCases } from '../benchmarks/breadboard-generation/corpus.mjs';
import { connectBreadboard } from '../core/breadboard-connections.mjs';
import { generateBreadboard } from '../core/breadboard-generation.mjs';
import { validateLogicalBreadboard } from '../core/logical-breadboard.mjs';
import { inspectPhysicalPlacement } from '../core/physical-placement.mjs';
import { addPart, newWire, parseCDL, toCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const cases = generationCases();
const fixture = id => cases.find(item => item.id === id);
const accepted = ['single-resistor/bb170', 'led-resistor/bb170', 'diode-rectifier/bb400', 'lc-filter/bb830',
  'voltage-divider/bb170', 'rc-low-pass/bb400', 'repeated-leds/bb400', 'split-rails-and-isolated-supplies/bb830',
  'series/bb170', 'parallel/bb400', 'seeded-blocks/bb830/20261128'];

for (const id of accepted) test('generates and round-trips ' + id, () => {
  const { source, options } = fixture(id);
  const original = structuredClone(source);
  const result = generateBreadboard(source, options);
  assert.equal(result.status, 'generated', JSON.stringify(result.issues));
  assert.equal(result.project.boards[0].type, options.boardType);
  assert.equal(result.validation.equivalent, true);
  assert.equal(result.validation.physicalValid, true);
  const saved = parseCDL(toCDL(result.project));
  assert.equal(validateLogicalBreadboard(source, saved, { junctions: result.junctions }).valid, true);
  assert.deepEqual(source, original);
});

test('the generated split rails keep supplies distinct and preserve usable port and junction holes', () => {
  const { source, options } = fixture('split-rails-and-isolated-supplies/bb830');
  const result = generateBreadboard(source, options);
  const model = inspectPhysicalPlacement(result.project);
  const ids = Object.values(result.junctions);
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.every(id => model.holes.get(id).rail && !model.occupants.has(id)));
  assert.notEqual(model.topology.pinNet.get(ids[0]), model.topology.pinNet.get(ids[1]));
  for (const port of result.project.ports) assert.equal(result.portHoles[port.name], port.pin);
});

test('advanced metadata and net assertions bind to the generated copper', () => {
  const { source } = fixture('voltage-divider/bb400');
  const logical = structuredClone(source);
  logical.parts.reverse();
  logical.parts[0].locked = true;
  logical.parts[0].note = 'Keep this position in the derived layout.';
  logical.labels = logical.labels.filter(label => label.name !== 'VCC');
  logical.assertions = [{ kind: 'net', time: .01, target: 'N2', min: 4 }];
  logical.files['program.ino'] = 'void setup() {}\nvoid loop() {}';
  logical.groups = { Divider: ['R1', 'R2'] };
  logical.stimuli = [{ part: 'R2', property: 'resistance', value: 3300, time: .01 }];
  const result = generateBreadboard(logical, { boardType: 'bb400', rails: 'split' });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.equal(result.project.boards[0].rails, 'split');
  assert.deepEqual(result.project.files, logical.files);
  assert.deepEqual(result.project.groups, logical.groups);
  assert.deepEqual(result.project.stimuli, logical.stimuli);
  assert.ok(result.project.parts.find(part => part.id === 'R2').locked);
  const model = inspectPhysicalPlacement(result.project);
  const supply = result.portHoles.Supply;
  const pin = result.project.ports[0].pin;
  assert.ok(model.holes.has(supply) && !model.occupants.has(supply));
  assert.equal(model.topology.pinNet.get(supply), model.topology.pinNet.get(pin));
  assert.equal(result.project.assertions[0].target, model.topology.pinNet.get('R1.p1').id);
});

test('generated RC filter preserves driven transient readings and its assertion', () => {
  const { source, options } = fixture('rc-low-pass/bb400');
  const { project } = generateBreadboard(source, options);
  function drive(input) {
    const circuit = structuredClone(input);
    for (const item of [...circuit.parts, ...circuit.junctions]) {
      item.x ??= 0;
      item.y ??= 0;
    }
    const supply = addPart(circuit, 'voltage', -250, -250, { voltage: 5 });
    newWire(circuit, `${supply.id}.pos`, circuit.ports.find(port => port.kind === 'input').pin);
    newWire(circuit, `${supply.id}.neg`, 'C.p2');
    return simulate(circuit);
  }
  const expected = drive(source), generated = drive(project);
  assert.equal(generated.frames.length, expected.frames.length);
  const voltages = generated.frames.map(frame => frame.probes['Capacitor voltage']);
  assert.ok(voltages[0] < 4 && voltages.at(-1) > 4.9);
  for (const [index, frame] of expected.frames.entries()) assert.ok(Math.abs(voltages[index] - frame.probes['Capacitor voltage']) < 1e-7);
  assert.ok(generated.assertions[0].passed);
});

test('seeded source ordering and schematic poses give the same generated project', () => {
  const { source, options } = fixture('repeated-leds/bb400');
  const original = generateBreadboard(source, options);
  assert.ok(original.ok);
  for (const id of ['repeated-leds/bb400/1931', 'repeated-leds/bb400/20261128']) {
    const changed = structuredClone(fixture(id).source);
    changed.parts.forEach((part, i) => Object.assign(part, { x: 630 - 34 * i, y: 12 + 100 * i, rotation: 90 }));
    const rerun = generateBreadboard(changed, options);
    assert.deepEqual(rerun.project, original.project);
    assert.deepEqual(rerun.search, original.search);
  }
});

test('capacity-aware connections skip the shortest edge when it strands another group', () => {
  const strips = [{ holes: [0] }, { holes: [1] }, { holes: [2, 3] }];
  const holes = [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 1, y: 0 },
    { id: 'C', x: 100, y: 0 }, { id: 'D', x: 100, y: 1 }];
  const result = connectBreadboard({ geometry: { strips, holes }, logical: { junctions: [], ports: [], nets: [{ role: 'signal' }] },
    state: { owners: Int16Array.of(0, 0, 0), netStrips: [new Set([0, 1, 2])], unavailable: new Uint8Array(4) },
    check: () => {} });
  assert.equal(result.wires.length, 2);
  assert.deepEqual(result.wires.map(({ a, b }) => [a, b]), [['B', 'C'], ['A', 'D']]);
});

test('placement reserves jumper sockets and can backtrack when the first seat would consume one', () => {
  const { source, options } = fixture('repeated-leds/bb400');
  const success = generateBreadboard(source, options);
  assert.equal(success.status, 'generated');
  assert.ok(success.search.placementRejections.capacity > 0 && success.search.backtracks > 0);
  const limited = generateBreadboard(source, { ...options, limits: { backtracks: 0 } });
  assert.equal(limited.status, 'search-budget-exhausted');
  assert.ok(!Object.hasOwn(limited, 'project'));
});

for (const { id, source, options, expected, issue } of cases.filter(item => item.expected && item.id !== 'unsupported-multi-pin')) {
  test('reports and hides partial layouts for ' + id, () => {
    const { cancelAfter, ...supplied } = options;
    const original = structuredClone(source);
    let polls = 0;
    if (cancelAfter) supplied.shouldCancel = () => ++polls >= cancelAfter;
    const result = generateBreadboard(source, supplied);
    assert.equal(result.status, expected);
    assert.ok(result.issues.some(entry => entry.code === issue));
    assert.equal(result.ok, false);
    assert.ok(!Object.hasOwn(result, 'project'));
    assert.deepEqual(source, original);
    if (cancelAfter) assert.ok(result.search.deepestPlacement > 0);
  });
}

test('a known manual dense layout can exhaust a bounded search without being declared infeasible', () => {
  const { source, options, reference } = fixture('isolated-dense/bb170');
  assert.ok(validateLogicalBreadboard(source, reference).valid);
  const result = generateBreadboard(source, { ...options, limits: { candidateChecks: 1000 } });
  assert.equal(result.status, 'search-budget-exhausted');
  assert.ok(!Object.hasOwn(result, 'project'));
});

test('explicit board selection and pre-aborted signals are handled before search', () => {
  const { source, options } = fixture('single-resistor/bb170');
  assert.equal(generateBreadboard(source).issues[0].code, 'board-required');
  assert.equal(generateBreadboard(source, { ...options, rails: 'split' }).issues[0].code, 'invalid-rails');
  const cancelled = generateBreadboard(source, { ...options, signal: AbortSignal.abort() });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.search.candidateChecks, 0);
});
