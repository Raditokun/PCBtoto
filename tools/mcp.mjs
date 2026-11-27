import readline from 'node:readline';
import { catalog } from '../core/catalog.mjs';
import { fromTemplate, templates } from '../core/templates.mjs';
import { electricalChecks, simulate } from '../core/simulate.mjs';
import { readProject, toCDL, validateProject } from '../core/project.mjs';

const text = {type:'string'};
const shape = (properties, required=[]) => ({type:'object',properties,required});
const schema = (name,description,inputSchema) => ({name,description,inputSchema});
const projectInput = {source:text,project:{type:'object'}};
const manifest = [
  schema('list_components','List built-in components, pins, units and simulation model fidelity.',shape({})),
  schema('get_template','Read a complete starter in Circuit Description Language.',shape({name:{type:'string',enum:Object.keys(templates)}},['name'])),
  schema('read_workspace','Read the circuit shared by Ohmwork and its revision.',shape({})),
  schema('validate_circuit','Validate CDL or project JSON and return normalized data and electrical checks.',shape(projectInput)),
  schema('simulate_circuit','Run transient, DC, or AC analysis. Return sampled frames and diagnostics as JSON.',shape({...projectInput,mode:{type:'string',enum:['transient','dc','ac']},duration:{type:'number'},step:{type:'number'},from:{type:'number'},to:{type:'number'},samples:{type:'integer'}})),
  schema('propose_circuit','Submit a named circuit for visual review and undoable application.',shape({...projectInput,title:text,revision:text},['title','revision']))
];
const base=process.env.OHMWORK_URL??'http://127.0.0.1:4173';
const projectFrom = args => args.source!==undefined?readProject(args.source):validateProject(args.project);

async function request(path,method='GET',body) {
  const response=await fetch(new URL(path,base),{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(25000)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error??`HTTP ${response.status}`);
  return result;
}

async function call(name,args) {
  if(name==='list_components')return catalog;
  if(name==='get_template')return {source:templates[args.name]?.source??toCDL(fromTemplate(args.name))};
  if(name==='read_workspace')return request('/api/workspace');
  if(name==='validate_circuit'){const project=projectFrom(args);return {project,warnings:electricalChecks(project),source:toCDL(project)};}
  if(name==='simulate_circuit') {
    const {source,project,...options}=args;
    const input=source!==undefined||project!==undefined?projectFrom(args):(await request('/api/workspace')).project;
    return simulate(input,options);
  }
  if(name==='propose_circuit')return request('/api/proposal','POST',{project:projectFrom(args),title:args.title,revision:args.revision});
  throw new Error(`Unknown tool ${name}`);
}

function send(message) { process.stdout.write(`${JSON.stringify({jsonrpc:'2.0',...message})}\n`); }
const supported=['2024-11-05','2025-03-26','2025-06-18','2025-11-25'];
const lines=readline.createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
for await (const line of lines) {
  if(!line.trim())continue;
  let request;
  try { request=JSON.parse(line); } catch { send({id:null,error:{code:-32700,message:'Invalid JSON'}});continue; }
  const {id,method,params={}}=request??{};
  if(id===undefined)continue;
  if(request.jsonrpc!=='2.0'||typeof method!=='string'){send({id,error:{code:-32600,message:'Invalid request'}});continue;}
  if(method==='initialize'){send({id,result:{protocolVersion:supported.includes(params.protocolVersion)?params.protocolVersion:supported.at(-1),capabilities:{tools:{}},serverInfo:{name:'ohmwork',version:'0.1.0'}}});continue;}
  if(method==='ping'){send({id,result:{}});continue;}
  if(method==='tools/list'){send({id,result:{tools:manifest}});continue;}
  if(method==='tools/call') {
    try {const result=await call(params.name,params.arguments??{});send({id,result:{content:[{type:'text',text:JSON.stringify(result)}]}});}
    catch(error){send({id,result:{content:[{type:'text',text:error.message}],isError:true}});}
    continue;
  }
  send({id,error:{code:-32601,message:'Method not found'}});
}
