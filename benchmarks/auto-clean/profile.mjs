import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { benchmarkCases, messyVariant } from './corpus.mjs';
import { benchmarkVersions } from './versions.mjs';

function leaders(entries) {
  return [...entries].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([name,value])=>({name,value}));
}

async function profileWorker(module) {
  const {autoClean}=await import(pathToFileURL(module).href);
  const {project,options}=JSON.parse(readFileSync(0,'utf8'));
  const session=new Session();
  session.connect();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
    await session.post('HeapProfiler.startSampling',{samplingInterval:8192,
      includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
    const result=autoClean(project,options);
    const {profile:cpu}=await session.post('Profiler.stop');
    const {profile:memory}=await session.post('HeapProfiler.stopSampling');
    const byId=new Map(cpu.nodes.map(node=>[node.id,node]));
    const parent=new Map(cpu.nodes.flatMap(node=>(node.children??[]).map(child=>[child,node.id])));
    const stack=[{node:memory.head,inside:false}];
    const allocations=new Map(),samples=new Map(),stages={placement:0,routing:0,measurement:0,validation:0,other:0};
    const phaseNames={optimizePlacement:'placement',placementCandidates:'placement',optimizeRoutes:'routing',
      assessPlacement:'measurement',measure:'measurement',validateProject:'validation',normalizedNetlist:'validation',buildNets:'validation'};
    let sampledBytes=0;
    for(const id of cpu.samples??[]) {
      const {url,functionName}=byId.get(id).callFrame;
      if(url.includes('auto-clean')) {
        const name=functionName||'(anonymous)';
        samples.set(name,(samples.get(name)??0)+1);
      }
      let active=false,phase='other';
      for(let cursor=id;cursor!==undefined;cursor=parent.get(cursor)) {
        const name=byId.get(cursor).callFrame.functionName;
        if(name==='autoClean') { active=true;break; }
        if(Object.hasOwn(phaseNames,name))phase=phaseNames[name];
      }
      if(active)stages[phase]++;
    }
    while(stack.length) {
      const {node,inside}=stack.pop();
      const active=inside||node.callFrame.functionName==='autoClean';
      if(active&&node.selfSize) {
        const name=node.callFrame.functionName||'(anonymous)';
        allocations.set(name,(allocations.get(name)??0)+node.selfSize);
        sampledBytes+=node.selfSize;
      }
      for(const child of node.children)stack.push({node:child,inside:active});
    }
    return {status:result.status??(result.changed?'improved':'unchanged'),
      cpuSamples:[...samples.values()].reduce((total,count)=>total+count,0),stageCpuSamples:stages,topCpuSamples:leaders(samples),
      sampledBytes,topSampledAllocationBytes:leaders(allocations)};
  } finally { session.disconnect(); }
}

if(process.argv[2]==='--worker') {
  process.stdout.write(JSON.stringify(await profileWorker(process.argv[3])));
} else {
  const {values}=parseArgs({options:{match:{type:'string',default:'divider-banks-250/20261128'},
    out:{type:'string',default:'benchmarks/auto-clean/profiles-v21.json'}}});
  const selected=benchmarkCases().find(item=>item.id===values.match);
  if(!selected)throw new Error('Supply an exact benchmark case ID');
  const {versions,close}=benchmarkVersions();
  try {
    const input=JSON.stringify({project:messyVariant(selected.reference,selected.options,selected.seed),options:selected.options});
    const profiles={};
    for(const [version,module] of Object.entries(versions)) {
      const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--worker',module],{
        input,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024,windowsHide:true});
      if(child.status!==0)throw new Error(child.error?.message??child.stderr);
      profiles[version]=JSON.parse(child.stdout);
    }
    writeFileSync(values.out,JSON.stringify({case:selected.id,samplingIntervalBytes:8192,versions:profiles},null,2)+'\n');
    process.stdout.write(`Saved CPU and heap profiles for ${selected.id} to ${values.out}\n`);
  } finally { close(); }
}
