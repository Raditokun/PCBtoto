import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { analyzeLogic } from '../../core/logic-analyzer.mjs';
import { parseCDL } from '../../core/project.mjs';

if (!globalThis.gc) throw new Error('Run with node --expose-gc benchmarks/logic-analyzer/run.mjs');

function parity(count) {
  const lines = ['circuit "Parity chain"', 'board off', 'part P1 xor', 'port input "A1" P1.a', 'port input "A2" P1.b'];
  for (let i = 2; i < count; i++) {
    lines.push(`part P${i} xor`, `wire P${i-1}.q P${i}.a`, `port input "A${i+1}" P${i}.b`);
  }
  lines.push(`port output "Parity" P${count-1}.q`);
  return lines.join('\n');
}

const fixtures = [
  { id: 'full-adder', source: readFileSync(new URL('../../examples/logic-full-adder.cdl', import.meta.url), 'utf8') },
  { id: '8-input-parity', source: parity(8) },
  { id: '10-input-parity', source: parity(10), limits: { maxInputs: 10, maxRows: 1024 } }
];
const warmups = 10, calls = 80;
const round = value => Number(value.toFixed(2));
const mib = bytes => round(bytes / 1024 ** 2);

const results = fixtures.map(({ id, source, limits }) => {
  const project = parseCDL(source,{ logical: true });
  function ready() {
    const result = analyzeLogic(project,{ limits });
    if (result.status !== 'verified') throw new Error(`${id}: ${JSON.stringify(result.diagnostics)}`);
    return result;
  }
  for (let i = 0; i < warmups; i++) ready();
  const result = ready();
  const reportBytes = Buffer.byteLength(JSON.stringify(result));
  globalThis.gc();
  const before = process.memoryUsage();
  const elapsed = [];
  let peakRss = before.rss, peakHeap = before.heapUsed;
  for (let i = 0; i < calls; i++) {
    const start = performance.now();
    ready();
    elapsed.push(performance.now() - start);
    const sample = process.memoryUsage();
    peakRss = Math.max(peakRss, sample.rss);
    peakHeap = Math.max(peakHeap, sample.heapUsed);
  }
  globalThis.gc();
  const after = process.memoryUsage();
  elapsed.sort((a,b) => a-b);
  return { id, rows: result.rows.length, reportBytes,
    medianMs: round((elapsed[calls/2-1]+elapsed[calls/2])/2), p95Ms: round(elapsed[Math.ceil(calls*.95)-1]),
    maxMs: round(elapsed.at(-1)), sampledRssMiB: mib(peakRss), sampledHeapGrowthMiB: mib(peakHeap - before.heapUsed),
    retainedHeapDeltaMiB: mib(after.heapUsed - before.heapUsed) };
});

console.log(JSON.stringify({ node:process.version, platform:process.platform, arch:process.arch,
  cpu:cpus()[0]?.model.trim(), warmups, calls, results },null,2));
