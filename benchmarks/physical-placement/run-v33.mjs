import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { autoCleanBreadboard } from '../../core/breadboard-auto-clean.mjs';
import { validatePhysicalPlacement } from '../../core/physical-placement.mjs';
import { automaticPlacementDesigns, messyPhysicalVariant, physicalSeeds } from './corpus.mjs';
import { multipinDesigns } from './multipin-corpus.mjs';
import { coordinationDesigns, coordinationVariant } from './coordination-corpus.mjs';

const v32='fe66eec4e3571f9c93ad1b847715bc7435c3c66b';
const variants=['v32','quick','balanced','deep'];
const here=fileURLToPath(import.meta.url);
const root=fileURLToPath(new URL('../../',import.meta.url));
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const write=(path,value)=>writeFileSync(new URL(path,import.meta.url),JSON.stringify(value,null,2)+'\n');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function withBaseline(run) {
  const git=args=>execFileSync('git',args,{cwd:root,maxBuffer:16*1024*1024});
  const files=git(['ls-tree','-r','--name-only',v32,'core']).toString().trim().split(/\r?\n/)
    .filter(path=>/^core\/[\w-]+\.mjs$/.test(path));
  const scratch=mkdtempSync(join(tmpdir(),'ohmwork-v32-'));
  mkdirSync(join(scratch,'core'));
  try {
    for(const file of files)writeFileSync(join(scratch,file),git(['show',`${v32}:${file}`]));
    return run(join(scratch,'core','breadboard-auto-clean.mjs'));
  } finally {
    for(const file of files)if(existsSync(join(scratch,file)))unlinkSync(join(scratch,file));
    rmdirSync(join(scratch,'core'));
    rmdirSync(scratch);
  }
}

async function collectProfile(work) {
  const session=new Session(),interval=8192;
  session.connect();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
    await session.post('HeapProfiler.startSampling',{samplingInterval:interval,
      includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
    const result=work();
    const {profile:cpu}=await session.post('Profiler.stop');
    const {profile:heap}=await session.post('HeapProfiler.stopSampling');
    const nodes=new Map(cpu.nodes.map(node=>[node.id,node]));
    const parents=new Map(cpu.nodes.flatMap(node=>(node.children??[]).map(child=>[child,node.id])));
    const aliases={nearPlacements:'greedy candidates',reconstruct:'reconstruction',layoutMetrics:'geometry',snapshot:'snapshot',
      autoClean:'routing',comparePhysicalPlacement:'validation',validatePhysicalPlacement:'validation',
      coordinatedPass:'coordinated alternatives',functionalGroups:'group graph'};
    const stages={},allocations={};
    for(const id of cpu.samples??[]) {
      let stage='other';
      for(let node=id;node!==undefined;node=parents.get(node)) {
        const name=nodes.get(node).callFrame.functionName;
        if(name==='autoCleanBreadboard') { stages[stage]=(stages[stage]??0)+1;break; }
        if(Object.hasOwn(aliases,name))stage=aliases[name];
      }
    }
    const pending=[[heap.head,false]];
    let sampledBytes=0;
    while(pending.length) {
      const [node,inside]=pending.pop(),name=node.callFrame.functionName||'(anonymous)';
      const active=inside||name==='autoCleanBreadboard';
      if(active&&node.selfSize) {
        sampledBytes+=node.selfSize;
        allocations[name]=(allocations[name]??0)+node.selfSize;
      }
      for(const child of node.children)pending.push([child,active]);
    }
    return {status:result.status,moved:result.moved,search:result.search,interval,stages,sampledBytes,
      topAllocations:Object.entries(allocations).sort((a,b)=>b[1]-a[1]).slice(0,10)};
  } finally { session.disconnect(); }
}

async function worker() {
  const {project,mode,effort,coordination,baseline,profile}=JSON.parse(readFileSync(0,'utf8'));
  const optimize=baseline?(await import(pathToFileURL(baseline))).autoCleanBreadboard:autoCleanBreadboard;
  const work=()=>optimize(project,{mode,effort,coordination});
  if(profile) {
    process.stdout.write(JSON.stringify(await collectProfile(work)));
    return;
  }
  const peakBeforeKiB=process.resourceUsage().maxRSS,start=performance.now();
  const result=work();
  const elapsedMs=performance.now()-start,peakRssKiB=process.resourceUsage().maxRSS;
  const {valid,equivalent,issues}=validatePhysicalPlacement(project,result.project);
  const {status,verified,moved,before,after,search,jumpers}=result;
  const poses=result.project.parts.map(part=>[part.id,part.x,part.y,part.rotation]);
  const wires=result.project.wires.map(wire=>[wire.id,wire.a,wire.b,wire.points]);
  process.stdout.write(JSON.stringify({status,verified,valid,equivalent,issues,moved,before,after,search,jumpers,
    poses,wires,elapsedMs,peakBeforeKiB,peakRssKiB}));
}

function call(project,mode,effort,baseline,coordination,profile=false) {
  const child=spawnSync(process.execPath,[here,'--worker'],{encoding:'utf8',maxBuffer:4*1024*1024,timeout:10000,windowsHide:true,
    input:JSON.stringify({project,mode,effort,coordination,baseline:effort==='v32'?baseline:undefined,profile})});
  if(child.status!==0)throw new Error(child.error?.message??child.stderr);
  const result=JSON.parse(child.stdout);
  if(!profile&&(!result.valid||!result.equivalent||result.status==='improved'&&!result.verified))throw new Error(
    `${project.name}/${mode}/${effort}: ${JSON.stringify(result.issues)}`);
  return result;
}

function verifyV21Replay() {
  const stable=read('../auto-clean/results-v21.json'),current=read('v33-v21-compatibility.json');
  if(!same(stable.hashes,current.hashes)||stable.conventionsSha256!==current.conventionsSha256||
    stable.corpusSha256!==current.corpusSha256||stable.rows.length!==71||current.rows.length!==71)throw new Error('V2.1 benchmark metadata changed.');
  for(const [i,row] of stable.rows.entries()) {
    const now=current.rows[i];
    for(const key of ['id','seed','options','components','wires'])if(!same(row[key],now[key]))throw new Error('V2.1 fixture changed: '+row.id);
    for(const key of ['before','after','status','reason','changed','search','equivalent']) {
      if(!same(row.v21[key],now.v21[key]))throw new Error('V2.1 output changed: '+row.id+'/'+key);
    }
    if(!now.v21.equivalent)throw new Error('V2.1 changed connectivity: '+row.id);
  }
  return current.rows.length;
}

function cancellationCheck(project) {
  let baselinePolls=0,polls=0;
  autoCleanBreadboard(project,{effort:'quick',shouldCancel:()=>{ baselinePolls++;return false; }});
  const started=performance.now();
  const result=autoCleanBreadboard(project,{effort:'deep',shouldCancel:()=>++polls>baselinePolls+2});
  const observed={status:result.status,polls,elapsedMs:performance.now()-started,
    coordinatedProbes:result.search.coordinated.probes,originalPreserved:same(project,result.project)};
  if(observed.status!=='cancelled'||!observed.originalPreserved||!observed.coordinatedProbes)throw new Error('Coordinated cancellation failed.');
  return observed;
}

function main(baseline) {
  const stable=[...automaticPlacementDesigns(),...multipinDesigns()],targeted=coordinationDesigns(),designs=[...stable,...targeted];
  const fixture=(design,seed)=>targeted.includes(design)?coordinationVariant(design,seed):messyPhysicalVariant(design,seed);
  const compareStrategies=()=>{
    const rows=[];
    for(const design of [...targeted,stable.find(item=>item.id==='repeated-led-chains')])for(const seed of physicalSeeds) {
      const project=fixture(design,seed),runs={};
      for(const strategy of ['swaps','groups','repeated'])runs[strategy]=call(project,'arrange','balanced',baseline,strategy);
      rows.push({id:`${design.id}/${seed}`,runs});
    }
    return rows;
  };
  if(process.argv.includes('--ablation-only')) {
    const recorded=read('results-v33.json');
    if(recorded.revision!==v32)throw new Error('Stored comparison uses a different V3.2 revision.');
    const ablation=compareStrategies();
    write('results-v33.json',{...recorded,ablation});
    console.log(`Replayed the isolated strategies on ${ablation.length} layouts.`);
    return;
  }
  const representative=[['rotated-multiple-boards',20261128],['dense-170',20261128],['dense-locked-group',1931]];
  const caseFor=(id,seed)=>fixture(designs.find(design=>design.id===id),seed);
  if(process.argv.includes('--profiles-only')) {
    const cases=representative.map(([id,seed])=>({id,seed,profiles:Object.fromEntries(variants.map(effort=>
      [effort,call(caseFor(id,seed),'full',effort,baseline,undefined,true)]))}));
    write('profiles-v33.json',{revision:v32,cases});
    console.log('Saved V8 CPU and allocation profiles for three cases.');
    return;
  }
  const rows=[];
  for(const design of designs)for(const seed of physicalSeeds)for(const mode of ['arrange','full']) {
    const project=fixture(design,seed),runs={},first=rows.length%variants.length;
    for(const effort of [...variants.slice(first),...variants.slice(0,first)])runs[effort]=call(project,mode,effort,baseline);
    const id=`${design.id}/${seed}/${mode}`;
    for(const key of ['status','moved','poses','wires']) {
      if(!same(runs.v32[key],runs.quick[key]))throw new Error('Quick differs from pinned V3.2: '+id+'/'+key);
    }
    rows.push({id,seed,mode,prior:stable.includes(design),runs});
    if(rows.length%36===0)console.error(`Compared ${rows.length}/${designs.length*4} scenarios`);
  }
  const ablation=compareStrategies();
  const repeated=[];
  for(const [id,seed] of representative) {
    const project=caseFor(id,seed),runs=Object.fromEntries(variants.map(effort=>[effort,[]]));
    for(let trial=0;trial<5;trial++) {
      const first=trial%variants.length;
      for(const effort of [...variants.slice(first),...variants.slice(0,first)]) {
        const {elapsedMs,peakRssKiB,status}=call(project,'full',effort,baseline);
        runs[effort].push({elapsedMs,peakRssKiB,status});
      }
    }
    repeated.push({id,seed,runs});
  }
  const cancellation=cancellationCheck(caseFor('parallel-load-group',1931));
  const replay=process.argv.includes('--verify-v21')?verifyV21Replay():null;
  write('results-v33.json',{revision:v32,node:process.version,platform:process.platform,cpu:cpus()[0]?.model.trim(),
    designCount:designs.length,caseCount:rows.length,priorCases:rows.filter(row=>row.prior).length,rows,ablation,repeated,cancellation,replay});
  console.log(`All four versions returned ${rows.length}/${rows.length} independently valid, equivalent layouts. Quick matched V3.2 poses and routes.`);
  if(replay)console.log(`All ${replay} V2.1 scenarios matched the stored results.`);
  console.log(`Cancel preserved the original after ${cancellation.coordinatedProbes} coordinated probes.`);
}

if(process.argv[2]==='--worker')await worker();
else withBaseline(main);
