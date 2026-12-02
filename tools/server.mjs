import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { catalog } from '../core/catalog.mjs';
import { validateProject } from '../core/project.mjs';
import { projectDiff } from '../core/exports.mjs';
import { fromTemplate } from '../core/templates.mjs';
import { workspaceAccess } from './access.mjs';

const [major,minor,patch] = process.versions.node.split('.').map(Number);
if (!((major===24 && (minor>22 || minor===22 && patch>=3)) || (major===26 && (minor>13 || minor===13 && patch>=1)))) {
  throw new Error('Ohmwork requires a current Node.js 24 LTS (24.22.3+) or 26 LTS (26.13.1+) patch release');
}

const root = fileURLToPath(new URL('..',import.meta.url));
const file = resolve(process.env.OHMWORK_DATA_DIR ?? resolve(root,'.ohmwork'),'workspace.json');
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 4173);
const managedDesktop = process.argv.includes('--managed-desktop');
if (managedDesktop && (process.stdin.isTTY || process.stdout.isTTY)) {
  throw new Error('The managed desktop service requires private parent-process pipes');
}
const types = { '.html':'text/html','.css':'text/css','.mjs':'text/javascript','.svg':'image/svg+xml','.md':'text/plain' };
const security = { 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin' };
const revisionOf = project => createHash('sha256').update(JSON.stringify(project)).digest('hex');
const credentials = workspaceAccess();
let workspace;
let writes = Promise.resolve();
let activeRequests = 0;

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
    await mkdir(dirname(file),{recursive:true,mode:0o700});
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp,JSON.stringify(next,null,2)+'\n',{mode:0o600,flag:'wx'});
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
  return Buffer.concat(chunks).toString('utf8');
}

function runWorker(workerData) {
  return new Promise((resolve,reject)=>{
    const worker = new Worker(new URL('./node-workspace-worker.mjs',import.meta.url),{workerData,env:{},resourceLimits:{maxOldGenerationSizeMb:256}});
    let message, failure;
    const timer = setTimeout(()=>{
      failure=Object.assign(new Error('Workspace operation timed out'),{status:408});
      void worker.terminate().catch(reject);
    },20000);
    worker.once('message',result=>{message=result;});
    worker.once('error',error=>{failure??=error;});
    worker.once('exit',code=>{
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code!==0 || !message) reject(new Error(`Workspace worker exited with code ${code}`));
      else if (message.error) reject(new Error(message.error));
      else resolve(message.result);
    });
  });
}

async function processRequest(request,action,published) {
  if (activeRequests >= 3) fail(429,'Too many active workspace operations');
  activeRequests++;
  try { return await runWorker({action,body:await body(request),published}); }
  finally { activeRequests--; }
}

async function api(request,response,path) {
  const method = request.method;
  if (path === '/api/catalog' && method==='GET') return json(response,200,catalog);
  const role = credentials.role(request.headers.authorization);
  if (!role) fail(401,'Use a valid Ohmwork workspace token');
  if (role !== 'owner' && (path === '/api/workspace' && method==='PUT' || path === '/api/proposal' && method==='DELETE')) {
    fail(403,'The workspace owner token is required');
  }
  if (path === '/api/workspace' && method==='GET') return json(response,200,workspace);
  if (path === '/api/workspace' && method==='PUT') {
    const {project,revision} = await processRequest(request,'publish');
    const next = await transaction(current=>{
      if (revision!==current.revision) fail(409,'Workspace changed. Read its current revision before retrying.');
      return {...current,project,revision:revisionOf(project)};
    });
    return json(response,200,next);
  }
  if (path === '/api/proposal' && method==='GET') return json(response,200,{proposal:workspace.proposal});
  if (path === '/api/proposal' && method==='POST') {
    const {project,revision,title} = await processRequest(request,'propose');
    const result = await transaction(current=>{
      if (revision!==current.revision) fail(409,'Proposal revision does not match the published project');
      if (current.proposal) fail(409,'A proposal is already pending review');
      return {...current,proposal:{id:randomUUID(),title,revision:current.revision,submitted:new Date().toISOString(),project,diff:projectDiff(current.project,project)}};
    });
    return json(response,201,{proposal:result.proposal});
  }
  if (path === '/api/proposal' && method==='DELETE') {
    const {id,accept} = await processRequest(request,'resolve');
    const next = await transaction(current=>{
      if (!current.proposal || current.proposal.id!==id) fail(409,'This proposal is no longer pending');
      if (accept && current.proposal.revision !== current.revision) fail(409,'The published circuit changed after this proposal. Dismiss it and ask the agent to submit a new proposal.');
      const project = accept ? current.proposal.project : current.project;
      return {project,revision:revisionOf(project),proposal:null};
    });
    return json(response,200,next);
  }
  if (path === '/api/simulate' && method==='POST') {
    return json(response,200,await processRequest(request,'simulate',workspace.project));
  }
  if (path === '/api/validate' && method==='POST') {
    return json(response,200,await processRequest(request,'validate'));
  }
  if (path === '/api/export' && method==='POST') {
    return json(response,200,await processRequest(request,'export',workspace.project));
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

server.requestTimeout = 30000;
server.listen(port,host,()=>{
  const url = `http://${host}:${server.address().port}`;
  if (managedDesktop) {
    // The desktop parent owns these pipes. Never print credentials to an inherited terminal.
    process.stdin.on('end', () => {
      server.close(() => void writes.finally(() => process.exit(0)));
      setTimeout(() => process.exit(0), 1200).unref();
    });
    process.stdin.resume();
    process.stdout.write(JSON.stringify({ url, owner: credentials.owner, agent: credentials.agent }) + '\n');
    return;
  }
  process.stdout.write(`Ohmwork Circuit Studio is available at ${url}\n`);
  if (process.stdout.isTTY) {
    process.stdout.write(`Private owner link: ${url}/#access=${credentials.owner}\nAgent token: ${credentials.agent}\n`);
  }
});
