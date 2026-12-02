import { Session } from 'node:inspector/promises';
import { generateBreadboard } from '../../core/breadboard-generation.mjs';

const defaultStages = new Map([
  ['prepareLogicalBreadboard', 'Source preparation'],
  ['createTasks', 'Footprint domains'],
  ['rankedSeats', 'Placement ranking'], ['rankPacking', 'Placement ranking'],
  ['updateSeat', 'Occupancy and capacity'], ['limitingNet', 'Occupancy and capacity'],
  ['connectBreadboard', 'Jumper construction'],
  ['materialize', 'Project materialization'], ['validateLogicalBreadboard', 'Independent validation']
]);
const sampleInterval = 8192;
export async function profileGeneration({ source, options, id }, { stageNames = defaultStages, iterations = 30 } = {}) {
  function runBatch(count) {
    for (let i = 0; i < count; i++) {
      const result = generateBreadboard(source, options);
      if (!result.ok) throw new Error(id + ': ' + JSON.stringify(result.issues));
    }
  }
  runBatch(3);
  globalThis.gc?.();
  const unprofiledHeapBeforeBytes = process.memoryUsage().heapUsed;
  runBatch(iterations);
  globalThis.gc?.();
  const unprofiledHeapAfterBytes = process.memoryUsage().heapUsed;
  const session = new Session();
  session.connect();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
    await session.post('HeapProfiler.startSampling', { samplingInterval: sampleInterval,
      includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    runBatch(iterations);
    const { profile: cpu } = await session.post('Profiler.stop');
    const { profile: heap } = await session.post('HeapProfiler.stopSampling');
    const nodes = new Map(cpu.nodes.map(node => [node.id, node]));
    const parents = new Map(cpu.nodes.flatMap(node => (node.children ?? []).map(child => [child, node.id])));
    const cpuMicros = {};
    for (const [index, nodeId] of (cpu.samples ?? []).entries()) {
      let stage = 'Other generation work';
      for (let cursor = nodeId; cursor !== undefined; cursor = parents.get(cursor)) {
        const name = nodes.get(cursor).callFrame.functionName;
        if (stageNames.has(name)) stage = stageNames.get(name);
        if (name === 'generateBreadboard') {
          cpuMicros[stage] = (cpuMicros[stage] ?? 0) + (cpu.timeDeltas?.[index] ?? 0);
          break;
        }
      }
    }
    const pending = [[heap.head, null]], allocations = {};
    while (pending.length) {
      const [entry, parent] = pending.pop();
      const name = entry.callFrame.functionName;
      const stage = parent === 'Other generation work' ? stageNames.get(name) ?? parent :
        parent ?? (name === 'generateBreadboard' ? 'Other generation work' : null);
      if (stage && entry.selfSize) allocations[stage] = (allocations[stage] ?? 0) + entry.selfSize;
      for (const child of entry.children) pending.push([child, stage]);
    }
    return { id, iterations, sampleInterval, cpuMicros, sampledAllocationBytes: allocations,
      unprofiledHeapBeforeBytes, unprofiledHeapAfterBytes, peakRssBytes: process.resourceUsage().maxRSS * 1024 };
  } finally { session.disconnect(); }
}
