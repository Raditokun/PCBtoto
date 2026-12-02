import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { measureAutoClean } from '../../core/auto-clean.mjs';
import { generateBreadboard } from '../../core/breadboard-generation.mjs';
import { validateLogicalBreadboard } from '../../core/logical-breadboard.mjs';
import { validatePhysicalPlacement } from '../../core/physical-placement.mjs';
import { parseCDL, toCDL } from '../../core/project.mjs';
import { boardIndex } from '../../core/prototyping.mjs';
import { draw, esc } from '../../web/drawing.mjs';
import { generationCasesV42 } from './corpus-v42.mjs';

const local = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const modes = ['generate', 'wires', 'quick', 'balanced', 'deep'];
const repeatedCases = new Set(['parallel/bb400', 'seeded-blocks/bb400/20261128', 'seeded-blocks/bb830/20261128',
  'counter-leds/bb400', 'timer-shift-split/bb830', 'ne555-access-backtracking/bb170']);
const keyMetrics = ['crossings', 'length', 'bends', 'overlaps', 'bodyHits', 'diagonal', 'parallel', 'clearance', 'groupSpread', 'alignment'];

const { values } = parseArgs({ options: {
  worker: { type: 'boolean' }, profile: { type: 'boolean' }, examples: { type: 'boolean' }, case: { type: 'string' },
  out: { type: 'string' }
} });

function config(mode, weights) {
  if (mode === 'generate') return;
  return { mode: mode === 'wires' ? 'wires' : 'full', preset: 'readable',
    ...(mode === 'wires' ? {} : { effort: mode }), ...(weights ? { weights } : {}) };
}

function quality(project, validation, result) {
  const metrics = measureAutoClean(project, { mode: 'full' });
  return { ...validation.metrics, ...Object.fromEntries(keyMetrics.map(key => [key, metrics[key]])),
    accessiblePorts: Object.keys(result.portHoles).length, protectedJunctions: Object.keys(result.junctions).length };
}

function measure({ item, mode, trials, weights, cancelStage }) {
  const { id, source, expected, issue } = item;
  const { cancelAfter, ...options } = item.options;
  const original = JSON.stringify(source);
  const optimization = config(mode, weights);
  const calls = [], finished = [];
  globalThis.gc?.();
  const rssBeforeBytes = process.memoryUsage.rss();
  for (let run = 0; run < trials; run++) {
    let polls = 0;
    const shouldCancel = cancelStage ? stage => stage === cancelStage && ++polls >= 3 :
      cancelAfter ? () => ++polls >= cancelAfter : undefined;
    const result = generateBreadboard(source, { ...options, optimization, shouldCancel });
    assert.equal(JSON.stringify(source), original, id + ' source changed');
    if (expected) {
      assert.equal(result.status, expected, id + '/' + mode + ': ' + JSON.stringify(result.issues));
      if (issue) assert.ok(result.issues.some(entry => entry.code === issue), id + '/' + mode + ' missing issue ' + issue);
    } else assert.ok(result.ok, id + '/' + mode + ': ' + JSON.stringify(result.issues));
    const { project, junctions, portHoles, ...details } = result;
    if (!result.ok) assert.ok(!project && !junctions && !portHoles, id + ' exposed a partial layout');
    const peakRssBytes = process.resourceUsage().maxRSS * 1024;
    calls.push({ elapsedMs: result.elapsedMs, peakRssBytes, status: result.status,
      ...(result.optimization ? { optimizationStatus: result.optimization.status, reason: result.optimization.reason,
        selectedMode: result.optimization.selectedMode, stages: result.optimization.stages } : {}),
      ...(shouldCancel ? { polls } : {}) });
    finished.push({ saved: project ? toCDL(project) : null, junctions, portHoles, details });
  }
  const baseline = optimization && finished[0].saved ? generateBreadboard(source, options) : null;
  let firstGeometry, verification;
  for (const { saved, junctions, portHoles } of finished) {
    if (!saved) continue;
    const project = parseCDL(saved);
    const logical = validateLogicalBreadboard(source, project, { junctions, portHoles });
    assert.ok(logical.valid, id + '/' + mode + ': ' + JSON.stringify(logical.issues));
    if (baseline) {
      assert.ok(baseline.ok);
      const physical = validatePhysicalPlacement(baseline.project, project);
      assert.ok(physical.valid && physical.equivalent, id + '/' + mode + ': ' + JSON.stringify(physical.issues));
      assert.deepEqual(junctions, baseline.junctions);
    }
    if (!firstGeometry) firstGeometry = quality(project, logical, { junctions, portHoles });
    verification = { physical: logical.physicalValid, equivalent: logical.equivalent, access: logical.accessValid,
      reopened: true, againstBaseline: Boolean(baseline) };
  }
  const first = finished[0].details;
  return { id, mode, status: first.status, issues: first.issues, search: first.search, board: first.board,
    trials: calls, rssBeforeBytes, geometry: firstGeometry, verification,
    ...(first.optimization ? { optimization: first.optimization } : {}) };
}

const profileStages = new Map([
  ['prepareLogicalBreadboard', 'Source preparation'], ['createTasks', 'Footprint domains'],
  ['findLayout', 'Constructive placement and jumpers'], ['materialize', 'Project materialization'],
  ['validateLogicalBreadboard', 'V4.0 validation'], ['autoClean', 'Wires Only router'],
  ['autoCleanBreadboard', 'Full V3.3 optimization'], ['verifyGeneratedCleanup', 'Final verification']
]);

async function worker() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (!values.profile) return measure(input);
  const { profileGeneration } = await import('./profile-v42.mjs');
  const { item, mode } = input;
  return profileGeneration({ ...item, id: item.id + '/' + mode, options: {
    ...item.options, optimization: config(mode)
  } }, { stageNames: profileStages, iterations: 8 });
}

function child(item, mode, { trials = 1, weights, profile = false, cancelStage } = {}) {
  const run = spawnSync(process.execPath, ['--expose-gc', local, '--worker', ...(profile ? ['--profile'] : [])], {
    input: JSON.stringify({ item, mode, trials, weights, cancelStage }), encoding: 'utf8', timeout: 30000,
    maxBuffer: 4 * 1024 * 1024, windowsHide: true
  });
  if (run.status !== 0) throw new Error(`${item.id}/${mode}: ${run.error?.message ?? run.stderr.trim()}`);
  return JSON.parse(run.stdout);
}

function verifyV42(rows) {
  const original = JSON.parse(readFileSync(resolve(root, 'benchmarks/breadboard-generation/results-v42.json'), 'utf8'));
  const byId = new Map(original.rows.map(row => [row.id, row]));
  for (const item of rows) {
    const actual = item.modes.generate, expected = byId.get(item.id);
    assert.ok(expected, item.id);
    for (const key of ['status', 'issues', 'search', 'board']) assert.deepEqual(actual[key], expected[key], item.id + '/' + key);
    for (const [key, value] of Object.entries(expected.generated ?? {})) assert.equal(actual.geometry[key], value, item.id + '/' + key);
  }
  return rows.length;
}

function writeExamples(cases) {
  for (const [id, suffix, title, mode] of [
    ['counter-leds/bb400', 'counter-leds', '74HC393 and four LED channels', 'balanced'],
    ['timer-shift-split/bb830', 'timer-shift', 'NE555 and 74HC595 on separate supplies', 'balanced'],
    ['seeded-blocks/bb830/20261128', 'resistor-blocks', 'Resistor blocks on an 830-tie-point board', 'wires']
  ]) {
    const item = cases.find(entry => entry.id === id);
    const original = generateBreadboard({ ...item.source, name: title }, item.options);
    const final = generateBreadboard({ ...item.source, name: title }, { ...item.options, optimization: config(mode) });
    assert.equal(final.optimization.status, 'accepted', id);
    writeFileSync(resolve(root, `examples/breadboard-v43-${suffix}.cdl`), toCDL(final.project));
    const [board] = boardIndex(original.project).layouts;
    const margin = 64, width = board.width + 2 * margin, height = board.height + 74;
    const panel = (project, top, name, prefix) => {
      const image = draw(project, { mode: 'breadboard', labels: true,
        transform: { x: margin, y: top + 52, scale: 1 } }).replaceAll('scene-', prefix + '-');
      return `<text x="${margin}" y="${top + 26}">${esc(name)}</text>\n${image}`;
    };
    const modeLabel = final.optimization.selectedMode === 'wires' ? 'Optimize Wires' : 'Full Auto Clean';
    writeFileSync(resolve(root, `docs/images/breadboard-v43-${suffix}.svg`),
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${2 * height}" role="img">
<title>${esc(title)}</title>
<style>.part-frame,.wire-hit,.pin-hit{fill:none;stroke:none}svg&gt;text{fill:#f0eee5;font:600 16px sans-serif}</style>
<rect width="${width}" height="${2 * height}" fill="#171b22"/>
${panel(original.project, 0, 'Generated layout', 'before')}
${panel(final.project, height, modeLabel, 'after')}
</svg>\n`);
  }
}

function save(path, report) {
  const out = resolve(path);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  console.log('Saved ' + out);
}

if (values.worker) process.stdout.write(JSON.stringify(await worker()));
else {
  const host = { node: process.version, platform: process.platform, architecture: process.arch, cpu: cpus()[0]?.model.trim() };
  const cases = generationCasesV42();
  const selected = values.case ? cases.filter(item => item.id === values.case) : cases;
  assert.ok(selected.length, 'Unknown benchmark case');
  if (values.profile) {
    const targets = new Set(['seeded-blocks/bb830/20261128', 'counter-leds/bb400', 'timer-shift-split/bb830']);
    const profileCases = values.case ? selected : selected.filter(item => targets.has(item.id));
    const profiles = profileCases.flatMap(item => ['generate', 'wires', 'balanced'].map(mode => child(item, mode, { profile: true })));
    save(values.out ?? 'benchmarks/breadboard-generation/profiles-v43.json', { schema: 1, ...host, profiles });
  } else {
    const rows = selected.map((item, index) => {
      const order = [...modes.slice(index % modes.length), ...modes.slice(0, index % modes.length)];
      const trials = repeatedCases.has(item.id) ? 5 : 2;
      const runs = Object.fromEntries(order.map(mode => [mode, child(item, mode, { trials })]));
      if ((index + 1) % 10 === 0) console.log(`Measured ${index + 1}/${selected.length} inputs`);
      return { id: item.id, knownFeasible: Boolean(item.knownFeasible), control: Boolean(item.control), modes: runs };
    });
    const baselineMatches = verifyV42(rows);
    const movementWeights = { displacement: .1, excessDisplacement: .1 };
    const movementStudy = values.case ? [] : selected.filter(item => repeatedCases.has(item.id))
      .map(item => child(item, 'balanced', { trials: 3, weights: movementWeights }));
    const cancellation = values.case ? [] : ['optimization', 'final-validation'].map(cancelStage => {
      const item = cases.find(entry => entry.id === 'interconnected-ics/bb170');
      const expected = 'cancelled';
      return child({ ...item, id: `cancel-${cancelStage}`, expected, issue: expected }, 'wires', { cancelStage, trials: 3 });
    });
    save(values.out ?? 'benchmarks/breadboard-generation/results-v43.json',
      { schema: 1, ...host, preset: 'readable', baselineMatches, rows, movementWeights, movementStudy, cancellation });
    if (values.examples) writeExamples(cases);
  }
}
