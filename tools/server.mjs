import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { catalog } from '../core/catalog.mjs';
import { readProject, toCDL, validateProject } from '../core/project.mjs';
import { bom, projectDiff, spice } from '../core/exports.mjs';
import { fromTemplate } from '../core/templates.mjs';

const root = fileURLToPath(new URL('..',import.meta.url));
const file = resolve(process.env.OHMWORK_DATA_DIR ?? resolve(root,'.ohmwork'),'workspace.json');
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 4173);
const types = { '.html':'text/html','.css':'text/css','.mjs':'text/javascript','.svg':'image/svg+xml','.md':'text/plain' };
const security = { 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin' };
const revisionOf = project => createHash('sha256').update(JSON.stringify(project)).digest('hex');
let workspace;
let writes = Promise.resolve();
let activeSimulations = 0;

async function load() {
  try {
    const saved = JSON.parse(await readFile(file,'utf8'));
    const project = validateProject(saved.project);
    return { project, revision:revisionOf(project), proposal:saved.proposal ? {...saved.proposal,project:validateProject(saved.proposal.project)} : null };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const project = fromTemplate('blink');
    return { project, revision:revisionOf(project), proposal:null };
  }
}

workspace = await load();

function transaction(update) {
  const operation = writes.then(async () => {
    const next = update(workspace);
    await mkdir(dirname(file),{recursive:true});
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp,JSON.stringify(next,null,2)+'\n');
    await rename(temp,file);
    workspace = next;
    return next;
  });
  writes = operation.catch(()=>{});
  return operation;
}

function json(response, status, data) { response.writeHead(status,{...security,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(data)); }
function fail(status,message) { throw Object.assign(new Error(message),{status}); }

async function body(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) fail(415,'Use application/json');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 5_000_000) fail(413,'Request exceeds the 5 MB limit');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400,'Expected a JSON object');
    return value;
  } catch (error) { fail(400,error.status ? error.message : 'Invalid JSON'); }
}

function submitted(data) { return typeof data.source === 'string' ? readProject(data.source) : validateProject(data.project); }

function simulateInWorker(project,options) {
  if (activeSimulations >= 3) fail(429,'Too many running analyses');
  activeSimulations++;
  return new Promise((resolve,reject)=>{
    const worker = new Worker(new URL('./node-sim-worker.mjs',import.meta.url),{workerData:{project,options}});
    const timer = setTimeout(()=>{void worker.terminate();reject(Object.assign(new Error('Analysis timed out'),{status:408}));},20000);
    worker.once('message',result=>result.error?reject(new Error(result.error)):resolve(result.result));
    worker.once('error',reject);
    worker.once('exit',code=>{clearTimeout(timer);activeSimulations--;if(code!==0)reject(new Error(`Simulation worker exited with code ${code}`));});
  });
}

async function api(request,response,path) {
  const method = request.method;
  if (path === '/api/catalog' && method==='GET') return json(response,200,catalog);
  if (path === '/api/workspace' && method==='GET') return json(response,200,workspace);
  if (path === '/api/workspace' && method==='PUT') {
    const data = await body(request);
    const project = submitted(data);
    const next = await transaction(current=>{
      if (data.revision!==current.revision) fail(409,'Workspace changed. Read its current revision before retrying.');
      return {...current,project,revision:revisionOf(project)};
    });
    return json(response,200,next);
  }
  if (path === '/api/proposal' && method==='GET') return json(response,200,{proposal:workspace.proposal});
  if (path === '/api/proposal' && method==='POST') {
    const data = await body(request);
    const project = submitted(data);
    if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 160) fail(400,'Provide a proposal title of at most 160 characters');
    const result = await transaction(current=>{
      if (data.revision!==current.revision) fail(409,'Proposal revision does not match the published project');
      if (current.proposal) fail(409,'A proposal is already pending review');
      return {...current,proposal:{id:randomUUID(),title:data.title.trim(),revision:current.revision,submitted:new Date().toISOString(),project,diff:projectDiff(current.project,project)}};
    });
    return json(response,201,{proposal:result.proposal});
  }
  if (path === '/api/proposal' && method==='DELETE') {
    const data = await body(request);
    const next = await transaction(current=>{
      if (!current.proposal || current.proposal.id!==data.id) fail(409,'This proposal is no longer pending');
      if (data.accept === true && current.proposal.revision !== current.revision) fail(409,'The published circuit changed after this proposal. Dismiss it and ask the agent to submit a new proposal.');
      const project = data.accept === true ? current.proposal.project : current.project;
      return {project,revision:revisionOf(project),proposal:null};
    });
    return json(response,200,next);
  }
  if (path === '/api/simulate' && method==='POST') {
    const data = await body(request);
    const project = data.project || data.source ? submitted(data) : workspace.project;
    return json(response,200,await simulateInWorker(project,data.options ?? {}));
  }
  if (path === '/api/validate' && method==='POST') {
    const project = submitted(await body(request));
    return json(response,200,{project,source:toCDL(project)});
  }
  if (path === '/api/export' && method==='POST') {
    const data = await body(request);
    const project = data.project || data.source ? submitted(data) : workspace.project;
    const render = { cdl:toCDL,bom,spice };
    if (!Object.hasOwn(render,data.format)) fail(400,'Choose cdl, bom or spice');
    return json(response,200,{content:render[data.format](project)});
  }
  fail(404,'Unknown API route');
}

const server = createServer(async (request,response)=>{
  try {
    const socketPort = request.socket.localPort;
    const hosts = new Set([`${host}:${socketPort}`,`localhost:${socketPort}`]);
    if (!hosts.has(request.headers.host)) fail(403,'The studio accepts localhost requests only');
    if (request.headers.origin && request.headers.origin !== `http://${request.headers.host}`) fail(403,'Cross-origin requests are unavailable');
    const {pathname} = new URL(request.url,`http://${request.headers.host}`);
    if (pathname.startsWith('/api/')) { await api(request,response,pathname); return; }
    if (!['GET','HEAD'].includes(request.method)) fail(405,'Method unavailable');
    const path = pathname==='/'||pathname==='/index.html' ? '/web/index.html' : pathname;
    if (!/^\/(?:web|core)\/[\w.-]+\.(?:mjs|css|html|svg)$/.test(path)) fail(404,'File not found');
    let data;
    try { data=await readFile(resolve(root,`.${path}`)); }
    catch (error) { if (error.code==='ENOENT') fail(404,'File not found'); throw error; }
    const policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
    response.writeHead(200,{...security,'Content-Type':`${types[extname(path)]}; charset=utf-8`,'Content-Security-Policy':policy,'Content-Length':data.length,'Cache-Control':'no-store'}).end(request.method==='HEAD'?undefined:data);
  } catch (error) {
    json(response,error.status ?? 400,{error:error.message});
  }
});

server.listen(port,host,()=>process.stdout.write(`Ohmwork Circuit Studio is available at http://${host}:${server.address().port}\n`));
