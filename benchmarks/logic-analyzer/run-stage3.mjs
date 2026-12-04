import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { analyzeLogic } from '../../core/logic-analyzer.mjs';
import { minimizeLogicReport } from '../../core/boolean-minimization.mjs';
import { parseCDL } from '../../core/project.mjs';
import { counterCircuit } from './sequential-fixtures.mjs';

if (!globalThis.gc) throw new Error('Run with node --expose-gc benchmarks/logic-analyzer/run-stage3.mjs');

const dff=readFileSync(new URL('../../examples/logic-d-flip-flop.cdl',import.meta.url),'utf8');
const fixtures=[['D flip-flop',1,dff],['Two-bit counter',2,counterCircuit(2)],
  ['Three-bit up/down counter',3,counterCircuit(3,{upDown:true})],
  ['Four-bit up/down counter',4,counterCircuit(4,{upDown:true})]];
const warmups=5,calls=30;
const round=value => Number(value.toFixed(2));
const mib=bytes => round(bytes/1024**2);

function measure(run) {
  for(let i=0;i<warmups;i++) run();
  globalThis.gc();
  const before=process.memoryUsage(),samples=[];
  let rss=before.rss,heap=before.heapUsed;
  for(let i=0;i<calls;i++) {
    const begin=performance.now();
    run();
    samples.push(performance.now()-begin);
    const memory=process.memoryUsage();
    rss=Math.max(rss,memory.rss);
    heap=Math.max(heap,memory.heapUsed);
  }
  globalThis.gc();
  samples.sort((a,b)=>a-b);
  return { medianMs:round((samples[calls/2-1]+samples[calls/2])/2),p95Ms:round(samples[Math.ceil(calls*.95)-1]),
    maxMs:round(samples.at(-1)),sampledPeakRssMiB:mib(rss),sampledHeapGrowthMiB:mib(heap-before.heapUsed),
    retainedHeapDeltaMiB:mib(process.memoryUsage().heapUsed-before.heapUsed) };
}

function derivedTruthTable(report) {
  const functions=report.equations.functions;
  return { version:1,status:'verified',inputs:report.equations.variables,functions,outputs:functions,
    rows:report.rows.map(row=>({ index:row.index,binary:row.presentId+row.inputId,inputs:[...row.present,...row.inputs],
      outputs:functions.map(item=>item.kind==='next-state'?row.next[item.bit]:
        row.excitation[item.bit].required[item.slot]==='-' ? 0 : row.excitation[item.bit].required[item.slot]) })) };
}

const cases=fixtures.map(([name,width,source]) => {
  const project=parseCDL(source,{logical:true});
  const initialState='0'.repeat(width);
  const classify=()=>analyzeLogic(project);
  const table=()=>analyzeLogic(project,{sequential:{initialState,minimize:false}}).sequential;
  const both=()=>analyzeLogic(project,{sequential:{initialState}});
  const original=table(),full=both(),report=full.sequential,limit=2**width;
  assert.equal(original.status,'verified',original.message);
  assert.equal(report.status,'verified',report.message);
  assert.equal(report.equations.combinedVerification.status,'verified');
  assert.equal(report.graph.edges.length,report.rows.length);
  for(const row of report.rows) {
    const expected=width===1 ? row.inputs[0] :
      (parseInt(row.presentId,2)+(row.inputs[0]===1?-1:1)+limit)%limit;
    assert.equal(parseInt(row.nextId,2),expected);
  }
  const derived=derivedTruthTable(original);
  const minimize=()=>minimizeLogicReport(derived);
  assert.deepEqual(minimize(),report.equations.minimization);
  const limited=analyzeLogic(project,{sequential:{initialState,limits:{maxWork:1}}}).sequential;
  const cancelled=analyzeLogic(project,{sequential:{initialState,shouldCancel:()=>true}}).sequential;
  assert.equal(limited.status,'limited');
  assert.equal(cancelled.status,'cancelled');
  assert.equal(limited.graph,undefined);
  assert.equal(cancelled.graph,undefined);
  return { name,stateBits:width,inputBits:report.inputs.length,states:report.metrics.states,transitions:report.rows.length,
    verifiedTransitions:report.metrics.verifiedTransitions,reachable:report.reachability.reachable.length,
    statuses:[report.status,limited.status,cancelled.status],reportBytes:Buffer.byteLength(JSON.stringify(full)),
    work:report.metrics.work,minimizationWork:report.equations.minimization.metrics.work,
    classify:measure(classify),analysis:measure(table),minimization:measure(minimize),combined:measure(both) };
});
console.log(JSON.stringify({ node:process.version,platform:process.platform,arch:process.arch,
  cpu:cpus()[0]?.model.trim(),warmups,calls,cases },null,2));
