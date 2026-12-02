import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { promisify } from 'node:util';
import { fromTemplate, templates } from '../core/templates.mjs';

test('the managed desktop workspace authenticates requests and stops when its parent pipe closes', { timeout: 8000 }, async t => {
  const data = await mkdtemp(join(tmpdir(), 'ohmwork-desktop-api-'));
  const server = spawn(process.execPath, ['tools/server.mjs', '--managed-desktop'],
    { env: { ...process.env, PORT: '0', OHMWORK_DATA_DIR: data }, stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = once(server, 'exit');
  t.after(async () => {
    server.kill();
    await exited;
    await rmdir(data);
  });
  const output = createInterface({ input: server.stdout });
  const [startup] = await once(output, 'line', { signal: AbortSignal.timeout(5000) });
  const { url, owner, agent } = JSON.parse(startup);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(owner, /^[a-f\d]{64}$/);
  assert.match(agent, /^[a-f\d]{64}$/);
  assert.notEqual(owner, agent);
  assert.equal((await fetch(url + '/api/workspace')).status, 401);
  const result = await fetch(url + '/api/workspace', { headers: { Authorization: `Bearer ${agent}` } });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).project.name, 'LED Blink Circuit');
  assert.equal((await fetch(url + '/api/workspace', {
    headers: { Authorization: `Bearer ${owner}`, Origin: 'https://tauri.localhost' }
  })).status, 403);
  server.stdin.end();
  assert.equal((await exited)[0], 0);
  await assert.rejects(fetch(url + '/api/workspace'));
});

test('localhost API authenticates workspace access and keeps proposal resolution owner-only',async t=>{
  const data=await mkdtemp(join(tmpdir(),'ohmwork-api-'));
  const saved=join(data,'workspace.json');
  const owner=randomBytes(32).toString('hex'),agent=randomBytes(32).toString('hex');
  const server=spawn(process.execPath,['tools/server.mjs'],{env:{...process.env,PORT:'0',OHMWORK_DATA_DIR:data,OHMWORK_OWNER_TOKEN:owner,OHMWORK_AGENT_TOKEN:agent},stdio:['ignore','pipe','pipe']});
  const exited=once(server,'exit');
  t.after(async()=>{
    server.kill();
    await exited;
    await unlink(saved).catch(error=>{if(error.code!=='ENOENT')throw error;});
    await rmdir(data);
  });
  const url=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Test server did not start')),5000);
    server.stdout.on('data',output=>{const match=output.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timer);resolve(match[0]);}});
    server.once('error',error=>{clearTimeout(timer);reject(error);});
    void exited.then(([code])=>{clearTimeout(timer);reject(new Error(`Test server exited (${code})`));});
  });
  const request=(path,method='GET',body,token=owner)=>fetch(`${url}${path}`,{method,
    headers:{...(token?{Authorization:`Bearer ${token}`}:{}),...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined});
  assert.equal((await request('/','GET',undefined,null)).status,200);
  assert.equal((await request('/api/catalog','GET',undefined,null)).status,200);
  assert.equal((await request('/api/workspace','GET',undefined,null)).status,401);
  assert.equal((await request('/api/proposal','GET',undefined,null)).status,401);
  const first=await (await request('/api/workspace')).json();
  assert.equal(first.project.name,'LED Blink Circuit');
  const source=templates.rc.source;
  assert.equal((await request('/api/validate','POST',{source},agent)).status,200);
  const sim=await (await request('/api/simulate','POST',{source,options:{mode:'ac',from:1,to:100,samples:3}},agent)).json();
  assert.equal(sim.frames.length,3);
  const kicad=await (await request('/api/export','POST',{source,format:'kicad'},agent)).json();
  assert.match(kicad.content,/^\(kicad_pcb/);
  const cli=await promisify(execFile)(process.execPath,['tools/cli.mjs','workspace','--url',url],{env:{...process.env,OHMWORK_TOKEN:agent}});
  assert.equal(JSON.parse(cli.stdout).revision,first.revision);
  const mcp=spawn(process.execPath,['tools/mcp.mjs'],{env:{...process.env,OHMWORK_URL:url,OHMWORK_TOKEN:agent},stdio:['pipe','pipe','pipe']});
  const mcpOutput=[];
  mcp.stdout.on('data',chunk=>mcpOutput.push(chunk));
  mcp.stdin.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'read_workspace'}})+'\n');
  assert.equal((await once(mcp,'close'))[0],0);
  const mcpReply=JSON.parse(Buffer.concat(mcpOutput).toString());
  assert.equal(JSON.parse(mcpReply.result.content[0].text).revision,first.revision);
  assert.equal((await request('/api/proposal','POST',{source,title:'Stale',revision:'old'})).status,409);
  const proposal=await request('/api/proposal','POST',{source,title:'Try a low-pass filter',revision:first.revision},agent);
  assert.equal(proposal.status,201);
  const created=(await proposal.json()).proposal;
  assert.equal(created.project.name,'RC Low-Pass Filter');
  assert.ok(created.diff.parts.added.length);
  assert.equal((await request('/api/workspace','PUT',{project:fromTemplate('rc'),revision:first.revision},agent)).status,403);
  assert.equal((await request('/api/proposal','DELETE',{id:created.id,accept:true},agent)).status,403);
  assert.equal((await request('/api/proposal','DELETE',{id:'old',accept:true})).status,409);
  const final=await (await request('/api/proposal','DELETE',{id:created.id,accept:true})).json();
  assert.equal(final.proposal,null);
  assert.equal(final.project.name,'RC Low-Pass Filter');
  assert.notEqual(final.revision,first.revision);
  assert.equal((await request('/api/workspace','PUT',{project:fromTemplate('blink'),revision:first.revision})).status,409);
  assert.equal(JSON.parse(await readFile(saved,'utf8')).revision,final.revision);
});

test('MCP stdio exposes project tools and runs an offline analysis',async()=>{
  const mcp=spawn(process.execPath,['tools/mcp.mjs'],{stdio:['pipe','pipe','pipe']});
  const chunks=[];
  mcp.stdout.on('data',chunk=>chunks.push(chunk));
  const messages=[
    {id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'},
    {id:3,method:'tools/call',params:{name:'simulate_circuit',arguments:{source:templates.blink.source,duration:.05,step:.01}}}
  ];
  mcp.stdin.end(messages.map(message=>JSON.stringify({jsonrpc:'2.0',...message})).join('\n')+'\n');
  const [code]=await once(mcp,'close');
  assert.equal(code,0);
  const [init,list,sim]=Buffer.concat(chunks).toString().trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(init.result.protocolVersion,'2025-06-18');
  assert.ok(list.result.tools.some(tool=>tool.name==='propose_circuit'));
  assert.equal(JSON.parse(sim.result.content[0].text).frames.length,6);
});
