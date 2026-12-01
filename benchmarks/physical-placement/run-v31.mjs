import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { autoCleanBreadboard } from '../../core/breadboard-auto-clean.mjs';
import { validatePhysicalPlacement } from '../../core/physical-placement.mjs';
import { automaticPlacementDesigns, messyPhysicalVariant, physicalSeeds } from './corpus.mjs';

function worker() {
  const {project,mode}=JSON.parse(readFileSync(0,'utf8'));
  const peakBeforeKiB=process.resourceUsage().maxRSS;
  const started=performance.now();
  const result=autoCleanBreadboard(project,{mode});
  const elapsedMs=performance.now()-started;
  const peakRssKiB=process.resourceUsage().maxRSS;
  const {valid,equivalent,issues}=validatePhysicalPlacement(project,result.project);
  const {status,reason,moved,movable,verified,before,after,search,jumpers}=result;
  const movedIds=result.project.parts.filter((part,i)=>['x','y','rotation'].some(key=>part[key]!==project.parts[i][key])).map(part=>part.id);
  process.stdout.write(JSON.stringify({status,reason,moved,movedIds,movable,verified,valid,equivalent,issues,before,after,search,
    jumpers,elapsedMs,peakBeforeKiB,peakRssKiB}));
}

function verifyReplay() {
  const source=JSON.parse(readFileSync(new URL('../auto-clean/results-v21.json',import.meta.url),'utf8'));
  const replay=JSON.parse(readFileSync(new URL('v31-v21-compatibility.json',import.meta.url),'utf8'));
  if(source.hashes.v21!==replay.hashes.v21||source.conventionsSha256!==replay.conventionsSha256||
     source.corpusSha256!==replay.corpusSha256||source.rows.length!==71||replay.rows.length!==71)throw new Error('V2.1 replay metadata changed');
  for(const [i,baseline] of source.rows.entries()) {
    const row=replay.rows[i];
    const inputs=['id','design','family','components','seed','options','wires'];
    const outputs=['status','changed','reason','equivalent','before','after','search'];
    if(inputs.some(key=>JSON.stringify(baseline[key])!==JSON.stringify(row[key]))||
      outputs.some(key=>JSON.stringify(baseline.v21[key])!==JSON.stringify(row.v21[key]))||!row.v21.equivalent) {
      throw new Error('V2.1 fixture or output changed: '+baseline.id);
    }
  }
  return {matched:replay.rows.length};
}

function cooperativeCancellation(project) {
  let polls=0;
  const started=performance.now();
  const result=autoCleanBreadboard(project,{mode:'full',shouldCancel:()=>++polls===120});
  return {status:result.status,elapsedMs:performance.now()-started,polls,evaluations:result.search.evaluations,
    originalPreserved:JSON.stringify(result.project)===JSON.stringify(project),verified:result.verified};
}

if(process.argv[2]==='--worker')worker();
else {
  const designs=automaticPlacementDesigns(),rows=[];
  for(const design of designs)for(const seed of physicalSeeds)for(const mode of ['arrange','full']) {
    const project=messyPhysicalVariant(design,seed);
    const processResult=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--worker'],{
      input:JSON.stringify({project,mode}),encoding:'utf8',timeout:10000,maxBuffer:2**20,windowsHide:true
    });
    if(processResult.status!==0)throw new Error(processResult.error?.message??processResult.stderr);
    const result=JSON.parse(processResult.stdout),id=`${design.id}/${seed}/${mode}`;
    rows.push({id,design:design.id,seed,mode,components:project.parts.length,...result});
  }
  const dense=designs.find(design=>design.id==='dense-170');
  const cancellation=cooperativeCancellation(messyPhysicalVariant(dense,physicalSeeds[0]));
  const compatibility=process.argv.includes('--verify-v21')?verifyReplay():null;
  const report={node:process.version,platform:process.platform,cpu:cpus()[0]?.model.trim(),designCount:designs.length,
    scenarioCount:rows.length,cancellation,compatibility,rows};
  writeFileSync(new URL('results-v31.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
  const safe=rows.filter(row=>row.valid&&row.equivalent&&(row.status!=='improved'||row.verified)).length;
  console.log(`Physical search returned ${safe}/${rows.length} valid, equivalent layouts.`);
  if(compatibility)console.log(`V2.1 replay matched all ${compatibility.matched} stable outcomes.`);
  console.log(`Cancellation returned the original after ${cancellation.evaluations} candidates and ${cancellation.elapsedMs.toFixed(1)} ms.`);
  if(safe!==rows.length||cancellation.status!=='cancelled'||!cancellation.originalPreserved)process.exitCode=1;
}
