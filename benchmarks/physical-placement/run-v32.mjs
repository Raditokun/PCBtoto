import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { autoCleanBreadboard } from '../../core/breadboard-auto-clean.mjs';
import { validatePhysicalPlacement } from '../../core/physical-placement.mjs';
import { automaticPlacementDesigns, messyPhysicalVariant, physicalSeeds } from './corpus.mjs';
import { multipinDesigns } from './multipin-corpus.mjs';

const orders=['existing','largest-first'];

function worker() {
  const {project,mode,placementOrder}=JSON.parse(readFileSync(0,'utf8'));
  const peakBeforeKiB=process.resourceUsage().maxRSS;
  const start=performance.now();
  const result=autoCleanBreadboard(project,{mode,placementOrder});
  const elapsedMs=performance.now()-start,peakRssKiB=process.resourceUsage().maxRSS;
  const {valid,equivalent,issues}=validatePhysicalPlacement(project,result.project);
  const movedParts=result.project.parts.flatMap((part,i)=>['x','y','rotation'].some(key=>part[key]!==project.parts[i][key])?
    [{id:part.id,type:part.type}]:[]);
  const {status,reason,verified,before,after,search,jumpers,movable}=result;
  process.stdout.write(JSON.stringify({status,reason,verified,valid,equivalent,issues,movedParts,movable,before,after,
    search,jumpers,elapsedMs,peakBeforeKiB,peakRssKiB}));
}

function verifyV21Replay() {
  const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
  const stable=read('../auto-clean/results-v21.json'),replay=read('v32-v21-compatibility.json');
  if(stable.hashes.v21!==replay.hashes.v21||stable.conventionsSha256!==replay.conventionsSha256||
    stable.corpusSha256!==replay.corpusSha256||stable.rows.length!==71||replay.rows.length!==71)throw new Error('V2.1 baseline metadata changed.');
  for(const [i,a] of stable.rows.entries()) {
    const b=replay.rows[i];
    for(const key of ['id','design','family','components','seed','options','wires']) {
      if(JSON.stringify(a[key])!==JSON.stringify(b[key]))throw new Error('V2.1 fixture changed: '+a.id);
    }
    for(const key of ['before','after','status','reason','changed','search','equivalent']) {
      if(JSON.stringify(a.v21[key])!==JSON.stringify(b.v21[key]))throw new Error('V2.1 output changed: '+a.id+'/'+key);
    }
    if(b.v21.equivalent!==true)throw new Error('V2.1 lost electrical equivalence: '+a.id);
  }
  return replay.rows.length;
}

function cancellationCheck(design) {
  const project=messyPhysicalVariant(design,physicalSeeds[0]);
  let polls=0;
  const started=performance.now();
  const result=autoCleanBreadboard(project,{mode:'full',shouldCancel:()=>++polls>=32});
  return {status:result.status,elapsedMs:performance.now()-started,polls,evaluations:result.search.evaluations,
    originalPreserved:JSON.stringify(project)===JSON.stringify(result.project)};
}

if(process.argv[2]==='--worker')worker();
else {
  const stable=automaticPlacementDesigns(),newDesigns=multipinDesigns(),rows=[];
  for(const design of [...stable,...newDesigns])for(const seed of physicalSeeds)for(const mode of ['arrange','full']) {
    const project=messyPhysicalVariant(design,seed),id=`${design.id}/${seed}/${mode}`;
    const variants={};
    const order=rows.length%2?orders.slice().reverse():orders;
    for(const placementOrder of order) {
      const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--worker'],{
        input:JSON.stringify({project,mode,placementOrder}),encoding:'utf8',timeout:10000,maxBuffer:2**20,windowsHide:true
      });
      if(child.status!==0)throw new Error(`${id}/${placementOrder}: ${child.error?.message??child.stderr}`);
      variants[placementOrder]=JSON.parse(child.stdout);
    }
    rows.push({id,design:design.id,seed,mode,baseline:stable.includes(design),components:project.parts.length,variants});
  }
  const cancellation=cancellationCheck(newDesigns.find(design=>design.id==='dense-mixed-ic-board'));
  const replay=process.argv.includes('--verify-v21')?verifyV21Replay():null;
  const report={node:process.version,platform:process.platform,cpu:cpus()[0]?.model.trim(),designCount:stable.length+newDesigns.length,
    caseCount:rows.length,strategies:orders,cancellation,replay,rows};
  writeFileSync(new URL('results-v32.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
  const good=value=>value.valid&&value.equivalent&&(value.status!=='improved'||value.verified);
  const baseline=rows.filter(row=>row.baseline);
  for(const key of orders)console.log(`${key}: ${rows.filter(row=>good(row.variants[key])).length}/${rows.length} valid and equivalent, including ${baseline.filter(row=>good(row.variants[key])).length}/${baseline.length} V3.1 inputs.`);
  if(replay)console.log(`V2.1 replay matched all ${replay} stable outcomes.`);
  console.log(`Cancellation returned the original after ${cancellation.evaluations} candidates and ${cancellation.elapsedMs.toFixed(1)} ms of total work.`);
  if(rows.some(row=>orders.some(order=>!good(row.variants[order])))||cancellation.status!=='cancelled'||!cancellation.originalPreserved)process.exitCode=1;
}
