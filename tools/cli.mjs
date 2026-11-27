import { readFile, writeFile } from 'node:fs/promises';
import { catalog } from '../core/catalog.mjs';
import { readProject, toCDL } from '../core/project.mjs';
import { fromTemplate, templates } from '../core/templates.mjs';
import { electricalChecks, simulate, truthTable } from '../core/simulate.mjs';
import { autoRoute, drc, gerbers } from '../core/pcb.mjs';
import { bom, projectDiff, resultsCSV, spice, zipFiles } from '../core/exports.mjs';

const usage = `Ohmwork CLI
  catalog
  template <blink|rc|counter> [--format cdl|json]
  validate <file>
  inspect <file>
  convert <file> [--format cdl|json]
  simulate <file> [--mode transient|dc|ac] [--format json|csv]
    [--duration seconds] [--step seconds] [--from Hz] [--to Hz] [--samples N]
  truth <type>
  bom <file>
  spice <file>
  pcb-check <file>
  pcb-route <file>
  gerber <file> --out <fabrication.zip>
  diff <before> <after>
  workspace [--url http://127.0.0.1:4173]
  publish <file> [--url URL]
  propose <file> --title <title> [--url URL]

Use --out <path> to write a file or use - as the input for stdin.
`;

const json = value => JSON.stringify(value,null,2)+'\n';
const input = async path => {
  if(!path)throw new Error('Supply a project path or - for stdin');
  if(path==='-') {
    const chunks=[];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return readProject(Buffer.concat(chunks).toString('utf8'));
  }
  return readProject(await readFile(path,'utf8'));
};

async function request(base,path,method='GET',data) {
  const url=new URL(path,base);
  if(!['http:','https:'].includes(url.protocol))throw new Error('Use an HTTP or HTTPS workspace URL');
  const response=await fetch(url,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error ?? `HTTP ${response.status}`);
  return result;
}

async function run(args) {
  const [command,...values]=args;
  if(!command||['help','--help','-h'].includes(command))return process.stdout.write(usage);
  const options={};
  const position=[];
  for(let i=0;i<values.length;i++) {
    const value=values[i];
    if(value.startsWith('--')) {
      if(!values[i+1]||values[i+1].startsWith('--'))throw new Error(`Supply a value for ${value}`);
      options[value.slice(2)]=values[++i];
    } else position.push(value);
  }
  const [path,second]=position;
  const url=options.url ?? 'http://127.0.0.1:4173';
  let result;
  if(command==='catalog')result=json(catalog);
  else if(command==='template') {
    const project=fromTemplate(path);
    result=options.format==='json'?json(project):templates[path].source;
  } else if(command==='truth')result=json(truthTable(path));
  else if(command==='workspace')result=json(await request(url,'/api/workspace'));
  else if(command==='propose'||command==='publish') {
    const current=await request(url,'/api/workspace');
    const project=await input(path);
    if(command==='propose'&&!options.title)throw new Error('Use --title to label the proposal');
    result=json(await request(url,command==='publish'?'/api/workspace':'/api/proposal',command==='publish'?'PUT':'POST',{revision:current.revision,project,...(options.title?{title:options.title}:{})}));
  } else {
    const project=await input(path);
    if(command==='validate')result=json({valid:true,name:project.name,components:project.parts.length,wires:project.wires.length});
    else if(command==='inspect')result=json({project,warnings:electricalChecks(project)});
    else if(command==='convert')result=options.format==='json'?json(project):toCDL(project);
    else if(command==='simulate') {
      const {mode,duration,step,from,to,samples}=options;
      const analysis=simulate(project,{mode,duration,step,from,to,samples});
      result=options.format==='csv'?resultsCSV(analysis):json(analysis);
    } else if(command==='bom')result=bom(project);
    else if(command==='spice')result=spice(project);
    else if(command==='pcb-check')result=json(drc(project));
    else if(command==='pcb-route'){const routes=autoRoute(project);process.stderr.write(`Added ${routes.added} trace(s). ${routes.unrouted} unrouted connection(s).\n`);result=json(project);}
    else if(command==='gerber'){if(!options.out)throw new Error('Use --out for the ZIP archive');result=zipFiles(gerbers(project));}
    else if(command==='diff')result=json(projectDiff(project,await input(second)));
    else throw new Error(`Unknown command ${command}. Run npm run circuit -- --help`);
  }
  if(options.out)await writeFile(options.out,result);
  else process.stdout.write(result);
}

try { await run(process.argv.slice(2)); }
catch (error) { process.stderr.write(`${error.message}\n`);process.exitCode=1; }
