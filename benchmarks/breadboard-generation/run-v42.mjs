import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generateBreadboard } from '../../core/breadboard-generation.mjs';
import { toCDL, validateProject } from '../../core/project.mjs';
import { boardIndex } from '../../core/prototyping.mjs';
import { draw, esc } from '../../web/drawing.mjs';
import { generationCasesV42 } from './corpus-v42.mjs';
import { measure, repetitions } from './run.mjs';

const local = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const { values } = parseArgs({ options: {
  case: { type: 'string' }, worker: { type: 'boolean' }, examples: { type: 'boolean' }, profile: { type: 'boolean' },
  out: { type: 'string', default: 'benchmarks/breadboard-generation/results-v42.json' },
  baseline: { type: 'string', default: 'benchmarks/breadboard-generation/results-v42-v41-baseline.json' }
} });

function runChild(item, profile = false) {
  const run = spawnSync(process.execPath, ['--expose-gc', local, '--worker', ...(profile ? ['--profile'] : [])], {
    input: JSON.stringify(item), encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true
  });
  if (run.status !== 0) throw new Error(`${item.id}: ${run.error?.message ?? run.stderr.trim()}`);
  return JSON.parse(run.stdout);
}

function compareOriginalCohort(rows) {
  const baseline = JSON.parse(readFileSync(values.baseline, 'utf8'));
  const original = rows.filter(row => row.v41);
  if (baseline.rows.length !== original.length) throw new Error('Original V4.1 cohort size changed');
  const byId = new Map(baseline.rows.map(row => [row.id, row]));
  const differences = [];
  for (const row of original) {
    const before = byId.get(row.id);
    if (!before || JSON.stringify(before.board) !== JSON.stringify(row.board) || before.seed !== row.seed) {
      throw new Error('Original V4.1 input changed: ' + row.id);
    }
    if (before.status === 'generated' && row.status !== 'generated') throw new Error('V4.1 success regressed: ' + row.id);
    const fields = ['status', 'issues', 'search', 'validation', 'generated'].filter(key =>
      JSON.stringify(before[key]) !== JSON.stringify(row[key]));
    if (fields.length) differences.push({ id: row.id, before: before.status, after: row.status, fields });
  }
  return { cases: original.length, differences };
}

function orderingComparison(cases, rows) {
  const relevant = new Set(['isolated-dense/bb170', 'npn-switch/bb400', 'ne555-access-backtracking/bb170',
    'interconnected-ics/bb170', 'counter-leds/bb400', 'timer-shift-split/bb830']);
  return cases.filter(item => relevant.has(item.id)).map(item => ({
    id: item.id, constrained: rows.find(row => row.id === item.id),
    ...Object.fromEntries(['existing', 'largest'].map(ordering => [ordering,
      runChild({ ...item, options: { ...item.options, ordering } })]))
  }));
}

function writeExamples(cases) {
  for (const [id, suffix, title] of [
    ['bc547-amplifier/bb400', 'amplifier', 'BC547B common-emitter amplifier'],
    ['interconnected-ics/bb170', 'interconnected', '74HC08 and 74HC595 on a 170-tie-point board'],
    ['timer-shift-split/bb830', 'timer-shift', 'NE555 and 74HC595 with separate supply domains']
  ]) {
    const item = cases.find(item => item.id === id);
    const result = generateBreadboard({ ...item.source, name: title }, item.options);
    if (!result.ok) throw new Error('Failed to generate example ' + id);
    writeFileSync(resolve(root, `examples/breadboard-v42-${suffix}.cdl`), toCDL(result.project));
    const [board] = boardIndex(result.project).layouts;
    const margin = 64, width = board.width + margin * 2, panel = board.height + 74;
    const render = (candidate, top, name, prefix) => {
      const project = validateProject(candidate);
      const origin = boardIndex(project).layouts[0];
      const image = draw(project, { mode: 'breadboard', labels: true,
        transform: { x: margin - origin.x, y: top + 52 - origin.y, scale: 1 } }).replaceAll('scene-', prefix + '-');
      return `<text x="${margin}" y="${top + 26}">${esc(name)}</text>\n${image}`;
    };
    const file = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${panel * 2}" role="img">
<title>${esc(title)}</title>
<style>.part-frame,.wire-hit,.pin-hit{fill:none;stroke:none}svg&gt;text{fill:#f0eee5;font:600 16px sans-serif}</style>
<rect width="${width}" height="${panel * 2}" fill="#171b22"/>
${render(item.reference, 0, 'Hand-authored reference', 'reference')}
${render(result.project, panel, 'Generated breadboard', 'generated')}
</svg>\n`;
    writeFileSync(resolve(root, `docs/images/breadboard-v42-${suffix}.svg`), file);
  }
}

if (values.worker) {
  const item = JSON.parse(readFileSync(0, 'utf8'));
  if (values.profile) {
    const { profileGeneration } = await import('./profile-v42.mjs');
    process.stdout.write(JSON.stringify(await profileGeneration(item)));
  } else process.stdout.write(JSON.stringify(measure(item)));
} else {
  const host = { node: process.version, platform: process.platform, architecture: process.arch, cpu: cpus()[0]?.model.trim() };
  const cases = generationCasesV42();
  const selected = values.case ? cases.filter(item => item.id === values.case) : cases;
  if (!selected.length) throw new Error('Unknown case ' + values.case);
  if (values.profile) {
    const targets = new Set(['isolated-dense/bb170', 'counter-leds/bb400', 'timer-shift-split/bb830', 'seeded-blocks/bb830/20261128']);
    const samples = (values.case ? selected : selected.filter(item => targets.has(item.id))).map(item => runChild(item, true));
    const path = values.out === 'benchmarks/breadboard-generation/results-v42.json' ? 'benchmarks/breadboard-generation/profiles-v42.json' : values.out;
    const out = resolve(path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ schema: 1, ...host, samples }, null, 2) + '\n');
    console.log(`Saved ${samples.length} V8 profiles to ${out}`);
  } else {
    const rows = selected.map(item => ({ ...runChild(item), v41: Boolean(item.v41),
      multiPin: Boolean(item.multiPin), packages: item.packages }));
    const compatibility = values.case ? null : compareOriginalCohort(rows);
    const orderings = values.case ? [] : orderingComparison(cases, rows);
    const out = resolve(values.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ schema: 1, ...host, repetitions, compatibility, rows, orderings }, null, 2) + '\n');
    if (values.examples) writeExamples(cases);
    console.log(`Saved ${rows.length} generation cases and ${orderings.length} ordering comparisons to ${out}`);
  }
}
