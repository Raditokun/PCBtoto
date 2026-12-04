import { readFile, writeFile } from 'node:fs/promises';
import { catalog } from '../core/catalog.mjs';
import { toCDL } from '../core/project.mjs';
import { readProjectFile } from '../core/project-file.mjs';
import { fromTemplate, templates } from '../core/templates.mjs';
import { electricalChecks, simulate, truthTable } from '../core/simulate.mjs';
import { analyzeLogic } from '../core/logic-analyzer.mjs';
import { autoRoute, drc, gerbers } from '../core/pcb.mjs';
import { bom, projectDiff, resultsCSV, spice, zipFiles } from '../core/exports.mjs';
import { toKiCad } from '../core/kicad.mjs';
import { workspaceRequest } from './access.mjs';

const usage = `Ohmwork CLI
  catalog
  template <blink|rc|counter> [--format cdl|json]
  validate <file>
  inspect <file>
  convert <file> [--format cdl|json]
  simulate <file> [--mode transient|dc|ac] [--format json|csv]
    [--duration seconds] [--step seconds] [--adaptive true|false] [--from Hz] [--to Hz] [--samples N]
  truth <type>
  logic <file> [--sequential true|false] [--initial-state bits|reset|preset]
    [--minimize sop|pos|both] [--options analysis-options.json] [--out report.json]
  test <file>
  bom <file>
  spice <file>
  pcb-check <file>
  pcb-route <file>
  gerber <file> --out <fabrication.zip>
  kicad-export <file> [--out board.kicad_pcb]
  kicad-import <board.kicad_pcb> [--out board.ohm.json]
  eagle-import <board.brd> [--out board.ohm.json]
  diff <before> <after>
  workspace [--url http://127.0.0.1:4173]
  publish <file> [--url URL]
  propose <file> --title <title> [--url URL]

Use --out <path> to write a file or use - as the input for stdin.
Set OHMWORK_TOKEN for workspace, publish, and propose.
`;

const json = value => JSON.stringify(value,null,2)+'\n';
const input = async (path, parseOptions = {}) => {
  if(!path)throw new Error('Supply a project path or - for stdin');
  if(path==='-') {
    const chunks=[];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return readProjectFile(Buffer.concat(chunks).toString('utf8'),parseOptions).project;
  }
  const text=await readFile(path,'utf8');
  return readProjectFile(text,{...parseOptions,filename:path}).project;
};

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
  else if(command==='workspace')result=json(await workspaceRequest(url,'/api/workspace'));
  else if(command==='propose'||command==='publish') {
    const current=await workspaceRequest(url,'/api/workspace');
    const project=await input(path);
    if(command==='propose'&&!options.title)throw new Error('Use --title to label the proposal');
    result=json(await workspaceRequest(url,command==='publish'?'/api/workspace':'/api/proposal',command==='publish'?'PUT':'POST',{revision:current.revision,project,...(options.title?{title:options.title}:{})}));
  } else {
    const project=await input(path,{positionlessCDL:command==='logic'});
    if(command==='validate')result=json({valid:true,name:project.name,components:project.parts.length,wires:project.wires.length});
    else if(command==='inspect')result=json({project,warnings:electricalChecks(project)});
    else if(command==='convert')result=options.format==='json'?json(project):toCDL(project);
    else if(command==='logic') {
      const settings=options.options ? JSON.parse(await readFile(options.options,'utf8')) : {};
      if(options.sequential!==undefined || options['initial-state']!==undefined) {
        if (!settings || typeof settings!=='object' || Array.isArray(settings)) throw new Error('Logic options must be a JSON object.');
        if (options.sequential!==undefined && !['true','false'].includes(options.sequential)) throw new Error('--sequential expects true or false.');
        if (options.sequential==='false' && options['initial-state']!==undefined) throw new Error('An initial state requires sequential analysis.');
        const requested=settings.sequential;
        settings.sequential=options.sequential==='false' ? false : {
          ...(requested && typeof requested==='object' && !Array.isArray(requested) ? requested : {}),
          ...(options['initial-state']===undefined ? {} : { initialState:options['initial-state'] })
        };
      }
      if(options.minimize!==undefined) {
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Logic options must be a JSON object.');
        if (settings.sequential===true) settings.sequential={};
        const target=settings.sequential && typeof settings.sequential==='object' && !Array.isArray(settings.sequential) ?
          settings.sequential : settings;
        const requested=target.minimize;
        const configured=requested && typeof requested==='object' && !Array.isArray(requested) ? requested : {};
        target.minimize={ ...configured,form:options.minimize };
      }
      const report=analyzeLogic(project,settings);
      if (['invalid','blocked','limited','cancelled'].includes(report.status)) process.exitCode=1;
      if (['invalid','unverified','cancelled'].includes(report.minimization?.status)) process.exitCode=1;
      if (['invalid','blocked','unverified','limited','cancelled'].includes(report.sequential?.status)) process.exitCode=1;
      result=json(report);
    }
    else if(command==='simulate') {
      const {mode,duration,step,from,to,samples,adaptive}=options;
      if(adaptive!==undefined&&!['true','false'].includes(adaptive))throw new Error('--adaptive expects true or false');
      const analysis=simulate(project,{mode,duration,step,from,to,samples,...(adaptive===undefined?{}:{adaptive:adaptive==='true'})});
      result=options.format==='csv'?resultsCSV(analysis):json(analysis);
    } else if(command==='test') {
      if(!project.assertions.length)throw new Error('Add at least one CDL assertion before running a circuit test');
      const report=simulate(project);
      result=json({passed:report.assertions.every(item=>item.passed),assertions:report.assertions,warnings:report.warnings});
      if(report.assertions.some(item=>!item.passed))process.exitCode=1;
    } else if(command==='bom')result=bom(project);
    else if(command==='spice')result=spice(project);
    else if(command==='pcb-check')result=json(drc(project));
    else if(command==='pcb-route'){const routes=autoRoute(project);process.stderr.write(`Added ${routes.added} trace(s). ${routes.unrouted} unrouted connection(s).\n`);result=json(project);}
    else if(command==='gerber'){if(!options.out)throw new Error('Use --out for the ZIP archive');result=zipFiles(gerbers(project));}
    else if(command==='kicad-export')result=toKiCad(project);
    else if(command==='kicad-import'||command==='eagle-import')result=json(project);
    else if(command==='diff')result=json(projectDiff(project,await input(second)));
    else throw new Error(`Unknown command ${command}. Run npm run circuit -- --help`);
  }
  if(options.out)await writeFile(options.out,result);
  else process.stdout.write(result);
}

try { await run(process.argv.slice(2)); }
catch (error) { process.stderr.write(`${error.message}\n`);process.exitCode=1; }
