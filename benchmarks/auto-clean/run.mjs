import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { normalizedNetlist } from '../../core/auto-clean.mjs';
import { benchmarkCases, messyVariant } from './corpus.mjs';
import { benchmarkVersions, hash, root } from './versions.mjs';

const caseScript=fileURLToPath(new URL('case.mjs',import.meta.url));
const {values}=parseArgs({options:{
  baseline:{type:'string'},
  out:{type:'string',default:'benchmarks/auto-clean/results-v21.json'},
  match:{type:'string'},
  'baseline-only':{type:'boolean'}
}});
const {versions,revision,close}=benchmarkVersions(values.baseline);
const names=values['baseline-only']?['v1']:Object.keys(versions);

function run(module,input) {
  const child=spawnSync(process.execPath,['--expose-gc',caseScript,module],{
    input,encoding:'utf8',timeout:10000,maxBuffer:2*1024*1024,windowsHide:true
  });
  return child.status===0?JSON.parse(child.stdout):{
    status:child.error?.code==='ETIMEDOUT'?'timeout':'error',
    reason:child.error?.message??child.stderr.trim(),
    changed:false,equivalent:null,before:null,after:null
  };
}

try {
  const cases=benchmarkCases().filter(item=>!values.match||item.id.includes(values.match));
  if(!cases.length)throw new Error('No benchmark cases match');
  const rows=[];
  for(const [index,item] of cases.entries()) {
    const {reference,...identity}=item;
    const project=messyVariant(reference,item.options,item.seed);
    if(normalizedNetlist(reference)!==normalizedNetlist(project))throw new Error('Fixture changed connectivity: '+item.id);
    const input=JSON.stringify({project,options:item.options});
    const results={};
    for(let turn=0;turn<names.length;turn++) {
      const name=names[(index+turn)%names.length];
      results[name]=run(versions[name],input);
    }
    rows.push({...identity,wires:project.wires.length,...results});
    process.stderr.write(`[${index+1}/${cases.length}] ${item.id} ${names.map(name=>results[name].status).join(' / ')}\n`);
  }
  const report={schema:2,baselineRevision:revision,hashes:Object.fromEntries(names.map(name=>[name,hash(versions[name])])),
    conventionsSha256:hash(join(root,'core','auto-clean-conventions.mjs')),
    corpusSha256:hash(fileURLToPath(new URL('corpus.mjs',import.meta.url))),
    node:process.version,platform:process.platform,architecture:process.arch,cpu:cpus()[0]?.model.trim(),
    designCount:new Set(rows.map(row=>row.design)).size,caseCount:rows.length,rows};
  const out=resolve(values.out);
  mkdirSync(dirname(out),{recursive:true});
  writeFileSync(out,JSON.stringify(report,null,2)+'\n');
  if(rows.some(row=>names.some(name=>row[name].equivalent!==true)))process.exitCode=1;
  process.stdout.write(`Saved ${rows.length} benchmark cases to ${out}\n`);
} finally {
  close();
}
