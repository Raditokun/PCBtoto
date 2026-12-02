import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { measureAutoClean } from '../../core/auto-clean.mjs';
import { generateBreadboard } from '../../core/breadboard-generation.mjs';
import { validateLogicalBreadboard } from '../../core/logical-breadboard.mjs';
import { parseCDL, toCDL } from '../../core/project.mjs';
import { boardIndex } from '../../core/prototyping.mjs';
import { draw, esc } from '../../web/drawing.mjs';
import { generationCases } from './corpus.mjs';

export const repetitions = 5;
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));

function layoutMetrics(project, validation) {
  const { crossings, length, bends, overlaps } = measureAutoClean(project);
  return { ...validation.metrics, crossings, length, bends, overlaps };
}

function validate(source, project, options) {
  const result = validateLogicalBreadboard(source, project, options);
  if (!result.valid) throw new Error('Independent validation failed: ' + JSON.stringify(result.issues));
  return result;
}

export function measure(item) {
  const { id, source, reference, referenceOptions, expected, issue, seed, knownFeasible, control } = item;
  const { cancelAfter, ...options } = item.options;
  const original = JSON.stringify(source);
  globalThis.gc?.();
  const rssBeforeBytes = process.memoryUsage.rss(), runtimeMs = [], polls = [];
  let result, signature;
  for (let run = 0; run < repetitions; run++) {
    let count = 0;
    if (cancelAfter) options.shouldCancel = () => ++count >= cancelAfter;
    result = generateBreadboard(source, options);
    runtimeMs.push(result.elapsedMs);
    if (cancelAfter) polls.push(count);
    if (JSON.stringify(source) !== original) throw new Error('Source changed for ' + id);
    if (expected && (result.status !== expected || issue && !result.issues.some(entry => entry.code === issue))) {
      throw new Error(`Expected ${expected}/${issue} for ${id}, received ${JSON.stringify(result.issues)}`);
    }
    const { elapsedMs, ...repeatable } = result;
    const current = JSON.stringify(repeatable);
    if (signature && signature !== current) throw new Error('Generation changed between repetitions for ' + id);
    signature = current;
  }
  const peakRssBytes = process.resourceUsage().maxRSS * 1024 || null;
  if (result.status === 'internal-validation-failure') throw new Error(id + ': ' + JSON.stringify(result.issues));
  if (!result.ok && Object.hasOwn(result, 'project')) throw new Error('Partial project escaped for ' + id);
  const check = result.ok ? validate(source, parseCDL(toCDL(result.project)), { junctions: result.junctions }) : null;
  const manual = reference ? validate(source, reference, referenceOptions) : null;
  return { id, board: result.board, seed, knownFeasible: Boolean(knownFeasible), control: Boolean(control),
    expected, expectedIssue: issue, status: result.status, issues: result.issues, search: result.search,
    componentCount: typeof source === 'string' ? reference?.parts.length ?? null : source.parts.length,
    runtimeMs, rssBeforeBytes, peakRssBytes, ...(cancelAfter ? { cancellationPolls: polls } : {}),
    validation: check && { equivalent: check.equivalent, physicalValid: check.physicalValid,
      componentAndNamedPinPreservation: check.valid },
    generated: check && layoutMetrics(result.project, check), reference: manual && layoutMetrics(reference, manual) };
}

function saveExamples(cases) {
  for (const [id, name, title] of [
    ['led-resistor/bb170', 'led', 'LED and series resistor'],
    ['rc-low-pass/bb400', 'filter', 'RC low-pass filter'],
    ['repeated-leds/bb400', 'led-bank', 'Four LED channels']
  ]) {
    const item = cases.find(item => item.id === id);
    const result = generateBreadboard({ ...item.source, name: title }, item.options);
    if (!result.ok) throw new Error('Example generation failed: ' + id);
    const [board] = boardIndex(result.project).layouts;
    const width = board.width + 36, height = board.height + 56;
    const state = { mode: 'breadboard', transform: { x: 0, y: 0, scale: 1 }, labels: true };
    const drawing = draw(result.project, state);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-18 -38 ${width} ${height}" role="img">
<title>${esc(title)}</title>
<style>.part-frame,.wire-hit,.pin-hit{fill:none;stroke:none}</style>
<rect x="-18" y="-38" width="${width}" height="${height}" fill="#171b22"/>
${drawing}
</svg>\n`;
    writeFileSync(resolve(projectRoot, `examples/breadboard-v41-${name}.cdl`), toCDL(result.project));
    writeFileSync(resolve(projectRoot, `docs/images/breadboard-v41-${name}.svg`), svg);
  }
}

function main() {
  const { values } = parseArgs({ options: {
    case: { type: 'string' }, examples: { type: 'boolean' }, worker: { type: 'boolean' },
    out: { type: 'string', default: 'benchmarks/breadboard-generation/results-v41.json' }
  } });
  if (values.worker) {
    process.stdout.write(JSON.stringify(measure(JSON.parse(readFileSync(0, 'utf8')))));
    return;
  }
  const cases = generationCases();
  const selected = values.case ? cases.filter(item => item.id === values.case) : cases;
  if (!selected.length) throw new Error('Unknown case ' + values.case);
  const script = fileURLToPath(import.meta.url);
  const rows = selected.map(item => {
    const child = spawnSync(process.execPath, ['--expose-gc', script, '--worker'], {
      input: JSON.stringify(item), encoding: 'utf8', timeout: 10000, maxBuffer: 1024 * 1024, windowsHide: true
    });
    if (child.status !== 0) throw new Error(`${item.id}: ${child.error?.message ?? child.stderr.trim()}`);
    return JSON.parse(child.stdout);
  });
  const out = resolve(values.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ schema: 1, node: process.version, platform: process.platform, architecture: process.arch,
    cpu: cpus()[0]?.model.trim(), repetitions, rows }, null, 2) + '\n');
  if (values.examples) saveExamples(cases);
  process.stdout.write(`Saved ${rows.length} generation cases to ${out}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
