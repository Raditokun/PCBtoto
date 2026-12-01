import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { automaticPlacementDesigns, messyPhysicalVariant } from './corpus.mjs';
import { multipinDesigns } from './multipin-corpus.mjs';

const v31='8620eb3a1c33ac762963481a8b52e8c17a5582d0';
const root=fileURLToPath(new URL('../../',import.meta.url));
const git=args=>execFileSync('git',args,{cwd:root,maxBuffer:16*1024*1024});
const interval=8192;
const tally=(map,name,value)=>map.set(name,(map.get(name)??0)+value);
const leaders=map=>[...map].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([name,value])=>({name,value}));

async function worker(module) {
  const {autoCleanBreadboard}=await import(pathToFileURL(module));
  const {project,placementOrder}=JSON.parse(readFileSync(0,'utf8'));
  const session=new Session();
  session.connect();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
    await session.post('HeapProfiler.startSampling',{samplingInterval:interval,
      includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
    const result=autoCleanBreadboard(project,{mode:'full',placementOrder});
    const {profile:cpu}=await session.post('Profiler.stop');
    const {profile:heap}=await session.post('HeapProfiler.stopSampling');
    const stages=new Map(),leaves=new Map(),allocations=new Map();
    const nodes=new Map(cpu.nodes.map(node=>[node.id,node]));
    const parents=new Map(cpu.nodes.flatMap(node=>(node.children??[]).map(child=>[child,node.id])));
    const group={nearPlacements:'candidate generation',reconstruct:'jumper reconstruction',comparePhysicalPlacement:'validation',
      validatePhysicalPlacement:'validation',layoutMetrics:'metrics',autoClean:'wire routing',snapshot:'placement snapshot'};
    for(const id of cpu.samples??[]) {
      let phase='other',inside=false;
      for(let i=id;i!==undefined;i=parents.get(i)) {
        const name=nodes.get(i).callFrame.functionName;
        if(name==='autoCleanBreadboard') { inside=true;break; }
        if(Object.hasOwn(group,name))phase=group[name];
      }
      if(inside) {
        tally(stages,phase,1);
        tally(leaves,nodes.get(id).callFrame.functionName||'(anonymous)',1);
      }
    }
    const pending=[[heap.head,false]];
    while(pending.length) {
      const [node,inside]=pending.pop();
      const active=inside||node.callFrame.functionName==='autoCleanBreadboard';
      if(active&&node.selfSize)tally(allocations,node.callFrame.functionName||'(anonymous)',node.selfSize);
      for(const child of node.children)pending.push([child,active]);
    }
    process.stdout.write(JSON.stringify({status:result.status,moved:result.moved,search:result.search,
      cpuStages:Object.fromEntries(stages),topCpuLeaves:leaders(leaves),allocatedSampleBytes:[...allocations.values()].reduce((a,b)=>a+b,0),
      topSampledAllocations:leaders(allocations)}));
  } finally { session.disconnect(); }
}

if(process.argv[2]==='--worker')await worker(process.argv[3]);
else {
  const files=git(['ls-tree','-r','--name-only',v31,'core']).toString().trim().split(/\r?\n/).filter(path=>/^core\/[\w-]+\.mjs$/.test(path));
  const scratch=mkdtempSync(join(tmpdir(),'ohmwork-v31-'));
  mkdirSync(join(scratch,'core'));
  try {
    for(const path of files)writeFileSync(join(scratch,path),git(['show',`${v31}:${path}`]));
    const modules={v31:join(scratch,'core','breadboard-auto-clean.mjs'),v32:join(root,'core','breadboard-auto-clean.mjs')};
    const fixtures=[...automaticPlacementDesigns(),...multipinDesigns()];
    const cases=[];
    for(const [design,seed] of [['rotated-multiple-boards',20261128],['interconnected-ics',1931]]) {
      const project=messyPhysicalVariant(fixtures.find(fixture=>fixture.id===design),seed),profiles={};
      for(const [name,version,placementOrder] of [['v31','v31','existing'],['existing','v32','existing'],['largest-first','v32','largest-first']]) {
        const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--worker',modules[version]],{
          input:JSON.stringify({project,placementOrder}),encoding:'utf8',timeout:20000,maxBuffer:2**20,windowsHide:true
        });
        if(child.status!==0)throw new Error(child.error?.message??child.stderr);
        profiles[name]=JSON.parse(child.stdout);
      }
      cases.push({design,seed,mode:'full',profiles});
    }
    writeFileSync(new URL('profiles-v32.json',import.meta.url),JSON.stringify({v31,samplingIntervalBytes:interval,cases},null,2)+'\n');
    console.log('Saved two V8 CPU and allocation profile comparisons.');
  } finally {
    for(const path of files)if(existsSync(join(scratch,path)))unlinkSync(join(scratch,path));
    rmdirSync(join(scratch,'core'));
    rmdirSync(scratch);
  }
}
