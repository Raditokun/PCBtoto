import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { measureAutoClean } from '../../core/auto-clean.mjs';
import { inspectPhysicalPlacement, validatePhysicalPlacement } from '../../core/physical-placement.mjs';
import { physicalDesigns, physicalSeeds, messyPhysicalVariant } from './corpus.mjs';

const {values}=parseArgs({options:{'verify-v21':{type:'boolean'}}});
const designs=physicalDesigns();
const median=values=>{
  const sorted=values.slice().sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
};
const wireMetrics=project=>{
  const {crossings,length,bends,overlaps}=measureAutoClean(project);
  return {crossings,length,bends,overlaps};
};

const rows=[];
for(const design of designs) {
  const model=inspectPhysicalPlacement(design.project),before=wireMetrics(design.project);
  const movable=[...model.parts.values()].filter(part=>part.movable).length;
  for(const seed of physicalSeeds) {
    const candidate=messyPhysicalVariant(design,seed);
    const started=performance.now();
    const result=validatePhysicalPlacement(design.project,candidate);
    const validationMs=performance.now()-started;
    const movement=candidate.parts.reduce((sum,part,i)=>sum+Math.hypot(part.x-design.project.parts[i].x,part.y-design.project.parts[i].y),0);
    const {valid,equivalent,issues}=result;
    rows.push({id:`${design.id}/${seed}`,components:model.parts.size,movable,validationMs,valid,equivalent,issues,
      before:{...result.before,...before,movement:0},after:{...result.after,...wireMetrics(candidate),movement}});
  }
}

const durations=rows.map(row=>row.validationMs);
const report={node:process.version,platform:process.platform,designCount:designs.length,scenarioCount:rows.length,
  medianValidationMs:median(durations),worstValidationMs:Math.max(...durations),rows};
writeFileSync(new URL('results.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
const accepted=rows.filter(row=>row.valid&&row.equivalent).length;
console.log(`Physical validation passed ${accepted}/${rows.length} scenarios. Median ${report.medianValidationMs.toFixed(2)} ms.`);
if(accepted!==rows.length)process.exitCode=1;

if(values['verify-v21']) {
  const source=JSON.parse(readFileSync(new URL('../auto-clean/results-v21.json',import.meta.url),'utf8'));
  const replay=JSON.parse(readFileSync(new URL('v21-compatibility.json',import.meta.url),'utf8'));
  if(source.hashes.v21!==replay.hashes.v21||source.conventionsSha256!==replay.conventionsSha256||
     source.corpusSha256!==replay.corpusSha256||source.rows.length!==71||replay.rows.length!==71)throw new Error('V2.1 replay metadata changed');
  let equivalent=0;
  const checked=['id','design','family','components','seed','options','wires'];
  const outputs=['status','changed','reason','equivalent','before','after','search'];
  for(const [index,original] of source.rows.entries()) {
    const current=replay.rows[index];
    if(checked.some(key=>JSON.stringify(original[key])!==JSON.stringify(current[key]))||
      outputs.some(key=>JSON.stringify(original.v21[key])!==JSON.stringify(current.v21[key]))) {
      throw new Error('V2.1 geometry or status changed: '+original.id);
    }
    if(current.v21.equivalent===true)equivalent++;
  }
  if(equivalent!==71)throw new Error('V2.1 replay failed electrical equivalence');
  console.log(`V2.1 replay matched the stable outputs in all ${equivalent} scenarios.`);
  console.log(`V2.1 replay median ${median(replay.rows.map(row=>row.v21.durationMs)).toFixed(1)} ms, peak RSS ${(Math.max(...replay.rows.map(row=>row.v21.peakRssAfterKiB))/1024).toFixed(2)} MiB.`);
}
