import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { betaCircuits, drivenCDL } from '../benchmarks/beta/circuits.mjs';
import { desktopWorkload } from './desktop-workload.mjs';

const [port, operation, output] = process.argv.slice(2);
if (!/^\d{1,5}$/.test(port ?? '') || !['ready', 'workload', 'workspace', 'identity', 'open-import', 'open-save'].includes(operation)) {
  throw new Error('Usage: node tools/desktop-probe.mjs <WebView2 test port> <operation> [report.json]');
}
const endpoint = `http://127.0.0.1:${port}`;
const started = performance.now();
let page;
while (!page && performance.now() - started < 15000) {
  try {
    const targets = await (await fetch(endpoint + '/json/list', { signal: AbortSignal.timeout(1000) })).json();
    page = targets.find(target => target.type === 'page' && target.url.startsWith('https://tauri.localhost/'));
  } catch { /* Wait for the isolated verification instance to open. */ }
  if (!page) await new Promise(resolve => setTimeout(resolve, 70));
}
if (!page) throw new Error('No bundled Ohmwork editor appeared in the WebView2 test instance');
const address = new URL(page.webSocketDebuggerUrl);
if (address.protocol !== 'ws:' || address.hostname !== '127.0.0.1' || address.port !== port) {
  throw new Error('Unexpected WebView2 test socket address');
}
const socket = new WebSocket(address);
await once(socket, 'open');
let sequence = 0;
const replies = new Map();
socket.addEventListener('message', ({data}) => {
  const message = JSON.parse(data);
  if (message.id) replies.get(message.id)?.(message);
});
async function cdp(method, params) {
  const id = ++sequence;
  const response = await new Promise((resolve,reject) => {
    const timer = setTimeout(() => { replies.delete(id); reject(new Error(`${method} timed out`)); }, 45000);
    replies.set(id, value => { clearTimeout(timer); replies.delete(id); resolve(value); });
    socket.send(JSON.stringify({ id, method, params }));
  });
  if (response.error) throw new Error(response.error.message);
  return response.result;
}
async function evaluate(script) {
  const { result, exceptionDetails } = await cdp('Runtime.evaluate',
    { expression:script, awaitPromise:true, returnByValue:true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}
const invoke = (name, args) => evaluate(`globalThis.__TAURI__.core.invoke(${JSON.stringify(name)}, ${JSON.stringify(args ?? {})})`);
const checkStartup = `new Promise((resolve,reject)=>{
  const start=performance.now();
  const timer=setInterval(()=>{
    if(document.querySelector('#scene [data-part]')){
      clearInterval(timer);resolve({ ready: true, origin: location.origin, serial: Boolean(navigator.serial) });
    }else if(performance.now()-start>8000){
      clearInterval(timer);reject(new Error('Editor did not render'));
    }
  },20);
})`;
try {
  const ready = await evaluate(checkStartup);
  let result = ready;
  if (operation === 'workload') {
    const item = betaCircuits().find(item => item.id === 'dual-oscillator');
    const options = { cdl:item.source, testbench:drivenCDL(item), expectDesktop:true };
    result = await evaluate(`(${desktopWorkload})(${JSON.stringify(options)})`);
  }
  if (operation === 'identity') result = await evaluate(`({
    source: document.querySelector('#code-input').value, badge: document.querySelector('#breadboard-verification').textContent,
    save: document.querySelector('#save-state').textContent, serial:Boolean(navigator.serial),
    mode:document.querySelector('#canvas-label').textContent
  })`);
  if (operation === 'open-import' || operation === 'open-save') {
    await evaluate(operation === 'open-import' ?
      `setTimeout(()=>{document.querySelector('[data-action=projects]').click();document.querySelector('#popover [data-action=import]').click()},20)` :
      `setTimeout(()=>{document.querySelector('[data-action=export]').click();document.querySelector('#popover [data-action=download][data-value=json]').click()},20)`);
  }
  if (operation === 'workspace') {
    await evaluate(`document.querySelector('[data-action=inspector-tab][data-value=agent]').click();
      document.querySelector('[data-action=desktop-workspace]').click();`);
    let connection;
    for (let attempt=0;attempt<40&&!connection;attempt++) {
      try { connection = await invoke('workspace_connection'); }
      catch { await new Promise(resolve=>setTimeout(resolve,70)); }
    }
    assert.ok(connection, 'The packaged workspace did not start');
    const { url, agentToken, nodePath, mcpPath } = connection;
    const req = (path, method, body, token = agentToken) => fetch(url + path, {method,
      headers:{ ...(token ? {Authorization:`Bearer ${token}`} : {}), ...(body ? {'Content-Type':'application/json'} : {}) },
      body:body ? JSON.stringify(body) : undefined });
    assert.equal((await req('/api/workspace','GET',undefined,null)).status,401);
    let project = await (await req('/api/workspace','GET')).json();
    assert.equal((await req('/api/workspace','PUT',{ project:project.project,revision:project.revision })).status,403);
    const cli = await promisify(execFile)(nodePath, [mcpPath.replace(/mcp\.mjs$/, 'cli.mjs'), 'workspace', '--url', url],
      { env:{ ...process.env, OHMWORK_TOKEN:agentToken }, windowsHide:true });
    assert.equal(JSON.parse(cli.stdout).revision,project.revision);
    const mcp = spawn(nodePath,[mcpPath],{env:{...process.env,OHMWORK_URL:url,OHMWORK_TOKEN:agentToken},stdio:['pipe','pipe','pipe'],windowsHide:true});
    let reply='';
    mcp.stdout.on('data',chunk=>reply+=chunk);
    mcp.stdin.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'read_workspace'}})+'\n');
    assert.equal((await once(mcp,'close'))[0],0);
    assert.equal(JSON.parse(JSON.parse(reply).result.content[0].text).revision,project.revision);

    await evaluate(`document.querySelector('[data-action=publish]').click()`);
    for(let attempt=0;attempt<40;attempt++){
      project=await (await req('/api/workspace','GET')).json();
      if(project.project.name!=='LED Blink Circuit') break;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    assert.notEqual(project.project.name,'LED Blink Circuit');
    const proposed = await req('/api/proposal','POST',{
      title:'Packaged workspace check',revision:project.revision,
      source:'circuit "Packaged workspace verified"\nboard off\npart R resistor at 100 100 resistance=1k'
    });
    assert.equal(proposed.status,201);
    const {proposal} = await proposed.json();
    assert.equal((await req('/api/proposal','DELETE',{id:proposal.id,accept:true})).status,403);
    await evaluate(`new Promise((resolve,reject)=>{
      const end=performance.now()+6000;
      const timer=setInterval(()=>{
        const proposal=document.querySelector('[data-action=proposal-review]');
        if(proposal){clearInterval(timer);proposal.click();document.querySelector('#dialog [data-action=apply-proposal]').click();resolve(true);}
        else if(performance.now()>end){clearInterval(timer);reject(new Error('No proposal reached the editor'));}
      },75);
    })`);
    for(let attempt=0;attempt<40;attempt++){
      if((await (await req('/api/workspace','GET')).json()).project.name==='Packaged workspace verified')break;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    assert.equal((await (await req('/api/workspace','GET')).json()).project.name,'Packaged workspace verified');
    result = { loopbackPort:Number(new URL(url).port), unauthorizedRejected:true,
      agentMutationRejected:true, cli:true, mcp:true, ownerPublish:true, ownerReview:true };
  }
  const json = JSON.stringify(result,null,2)+'\n';
  if (output) await writeFile(output,json);
  else process.stdout.write(json);
} finally { socket.close(); }
