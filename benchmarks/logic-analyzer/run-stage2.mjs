import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { analyzeLogic } from '../../core/logic-analyzer.mjs';
import { minimizeLogicReport } from '../../core/boolean-minimization.mjs';
import { parseCDL } from '../../core/project.mjs';
import { complexQuartet, denseQuartet, parity } from './fixtures.mjs';
import { referenceCost } from './reference-cover.mjs';

if (!globalThis.gc) throw new Error('Run with node --expose-gc benchmarks/logic-analyzer/run-stage2.mjs');

const example = id => readFileSync(new URL(`../../examples/logic-${id}.cdl`,import.meta.url),'utf8');
const fixtures = [
  ['full-adder',example('full-adder')],['complex-four',complexQuartet],['dense-four',denseQuartet],
  ['seven-segment',example('seven-segment')],['eight-input-parity',parity(8)],
  ['ten-input-parity',parity(10),{ maxInputs:10,maxRows:1024 }]
];
const warmups = 5, calls = 24;
const round = value => Number(value.toFixed(2));
const mib = value => round(value / 1024 ** 2);
const reportBytes = value => Buffer.byteLength(JSON.stringify(value));

function measure(run) {
  for (let i = 0; i < warmups; i++) run();
  globalThis.gc();
  const before = process.memoryUsage(), elapsed = [];
  let peakRss = before.rss, peakHeap = before.heapUsed;
  for (let i = 0; i < calls; i++) {
    const start = performance.now();
    run();
    elapsed.push(performance.now() - start);
    const memory = process.memoryUsage();
    peakRss = Math.max(peakRss,memory.rss);
    peakHeap = Math.max(peakHeap,memory.heapUsed);
  }
  globalThis.gc();
  const after = process.memoryUsage();
  elapsed.sort((a,b) => a-b);
  return {
    medianMs:round((elapsed[calls/2-1]+elapsed[calls/2])/2),p95Ms:round(elapsed[Math.ceil(calls*.95)-1]),maxMs:round(elapsed.at(-1)),
    sampledPeakRssMiB:mib(peakRss),sampledHeapGrowthMiB:mib(peakHeap - before.heapUsed),
    retainedHeapDeltaMiB:mib(after.heapUsed - before.heapUsed)
  };
}

const results = fixtures.map(([id,source,limits]) => {
  const project = parseCDL(source,{ logical:true });
  const stage1 = () => {
    const report = analyzeLogic(project,{ limits });
    assert.equal(report.status,'verified',JSON.stringify(report.diagnostics));
    return report;
  };
  const base = stage1();
  const stage2 = () => {
    const result = minimizeLogicReport(base);
    assert.equal(result.status,'exact',JSON.stringify(result.message));
    return result;
  };
  const minimized = stage2();
  const combined = () => {
    const report = analyzeLogic(project,{ limits,minimize:true });
    assert.equal(report.minimization.status,'exact',JSON.stringify(report.minimization.message));
    return report;
  };
  const width = base.inputs.length;
  let primeCount = 0;
  for (const [index,output] of minimized.outputs.entries()) {
    const modeled = base.rows.map(row => row.outputs[index]);
    for (const [form,target] of [['sop',1],['pos',0]]) {
      const result = output.forms[form];
      const expected = width <= 4 ? referenceCost(modeled,target) :
        { terms:modeled.length/2,literals:width*modeled.length/2 };
      assert.deepEqual(result.cost,expected,id);
      assert.equal(result.verification.equivalent,true,id);
      primeCount += result.primes.length;
    }
  }
  const limited = minimizeLogicReport(base,{ limits:{ maxWork:1 } });
  const cancelled = minimizeLogicReport(base,{ shouldCancel:()=>true });
  assert.equal(limited.status,'limited');
  assert.equal(cancelled.status,'cancelled');
  return { id,inputs:width,outputs:base.outputs.length,rows:base.rows.length,
    primeCount,...minimized.metrics,stage1Bytes:reportBytes(base),combinedBytes:reportBytes(combined()),
    statuses:[minimized.status,limited.status,cancelled.status],equivalenceChecked:true,
    minimalityReference:width<=4?'enumerated-cubes':'parity-singletons',
    analysis:measure(stage1),minimization:measure(stage2),combined:measure(combined) };
});
console.log(JSON.stringify({ node:process.version,platform:process.platform,arch:process.arch,
  cpu:cpus()[0]?.model.trim(),warmups,calls,results },null,2));
