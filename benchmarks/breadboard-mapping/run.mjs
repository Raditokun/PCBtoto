import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { measureAutoClean } from '../../core/auto-clean.mjs';
import { validateLogicalBreadboard } from '../../core/logical-breadboard.mjs';
import { mappingCases } from './corpus.mjs';

const repetitions = 25;
const { values } = parseArgs({ options: {
  case: { type: 'string' },
  out: { type: 'string', default: 'benchmarks/breadboard-mapping/results-v40.json' }
} });

function runCase({ id, source, candidate, options, expected, issue }) {
  globalThis.gc?.();
  const rssBeforeBytes = process.memoryUsage.rss();
  const runtimeMs = [];
  let result;
  for (let i = 0; i < repetitions; i++) {
    const start = performance.now();
    result = validateLogicalBreadboard(source, candidate, options);
    runtimeMs.push(performance.now() - start);
    if (result.status !== expected || (issue && !result.issues.some(item => item.code === issue))) {
      throw new Error(`${id} expected ${expected} ${issue ?? ''}, got ${JSON.stringify(result.issues)}`);
    }
  }
  const peakRssBytes = process.resourceUsage().maxRSS * 1024 || null;
  const routing = result.valid ? measureAutoClean(candidate) : null;
  return { id, expected, ...(issue ? { expectedIssue: issue } : {}), ...result,
    componentCount: source.parts.length, candidateComponentCount: candidate.parts.length,
    boardType: candidate.boards[0]?.type, runtimeMs, rssBeforeBytes, peakRssBytes,
    routing: routing && { crossings: routing.crossings, length: routing.length, bends: routing.bends, overlaps: routing.overlaps } };
}

const cases = mappingCases();
if (values.case) {
  const scenario = cases.find(item => item.id === values.case);
  if (!scenario) throw new Error(`Unknown case ${values.case}`);
  process.stdout.write(JSON.stringify(runCase(scenario)));
} else {
  const script = fileURLToPath(import.meta.url);
  const rows = cases.map(({ id }) => {
    const run = spawnSync(process.execPath, ['--expose-gc', script, '--case', id], {
      encoding: 'utf8', timeout: 10000, maxBuffer: 1024 * 1024, windowsHide: true
    });
    if (run.status !== 0) throw new Error(`${id}: ${run.error?.message ?? run.stderr.trim()}`);
    return JSON.parse(run.stdout);
  });
  const out = resolve(values.out);
  mkdirSync(dirname(out), { recursive: true });
  const report = { schema: 1, node: process.version, platform: process.platform, architecture: process.arch,
    cpu: cpus()[0]?.model.trim(), repetitions, rows };
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(`Saved ${rows.length} validation cases to ${out}\n`);
}
