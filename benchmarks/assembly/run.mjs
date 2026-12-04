import { performance } from 'node:perf_hooks';
import { createAssemblyPlan, validateAssemblyPlan } from '../../core/assembly-plan.mjs';
import { generationCasesV42 } from '../breadboard-generation/corpus-v42.mjs';

if (!globalThis.gc) throw new Error('Run with node --expose-gc benchmarks/assembly/run.mjs');

const fixtures = generationCasesV42();
const examples = ['interconnected-ics/bb170', 'counter-leds/bb400', 'timer-shift-split/bb830'];
const warmups = 15, runs = 120;
const mib = bytes => Number((bytes / 1024 ** 2).toFixed(2));
const ms = value => Number(value.toFixed(2));

function measure(run) {
  for (let i = 0; i < warmups; i++) run();
  globalThis.gc();
  const initial = process.memoryUsage();
  let peakRss = initial.rss, peakHeap = initial.heapUsed;
  const elapsed = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    run();
    elapsed.push(performance.now() - start);
    const after = process.memoryUsage();
    peakRss = Math.max(peakRss, after.rss);
    peakHeap = Math.max(peakHeap, after.heapUsed);
  }
  globalThis.gc();
  const final = process.memoryUsage();
  elapsed.sort((a, b) => a - b);
  return {
    medianMs: ms((elapsed[runs / 2 - 1] + elapsed[runs / 2]) / 2),
    p95Ms: ms(elapsed[Math.ceil(runs * .95) - 1]), maxMs: ms(elapsed.at(-1)),
    sampledPeakRssMiB: mib(peakRss), sampledHeapGrowthMiB: mib(peakHeap - initial.heapUsed),
    retainedHeapDeltaMiB: mib(final.heapUsed - initial.heapUsed)
  };
}

const cases = examples.map(id => {
  const { source, reference: project, referenceOptions } = fixtures.find(item => item.id === id);
  const options = { source, ...referenceOptions, power: { kind: 'current-limited-dc', maxVoltage: 9, maxCurrentMa: 50 } };
  const requireValid = result => {
    if (!result.valid) throw new Error(`${id}: ${JSON.stringify(result.issues)}`);
    return result;
  };
  const create = () => requireValid(createAssemblyPlan(project, options));
  const { plan } = create();
  return { id, operations: plan.operations.length, planBytes: Buffer.byteLength(JSON.stringify(plan)),
    create: measure(create), validate: measure(() => requireValid(validateAssemblyPlan(project, plan, options))) };
});

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, warmups, runs, cases }, null, 2));
