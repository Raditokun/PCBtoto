import { catalog, categories, wireColors } from '../core/catalog.mjs';
import { addPart, buildNets, copy, definition, emptyProject, endpointPoint, engineeringValue, movePrototypingBoard, newWire, removeEndpoints, removePart, snapComponent, toCDL, validateProject } from '../core/project.mjs';
import { addPrototypingBoard, boardIndex, boardPoint, boardTypes, defaultRails } from '../core/prototyping.mjs';
import { connectedPlacement, routeCircuitWire } from '../core/layout.mjs';
import { autoCleanObjectiveLabels, autoCleanPresets, autoCleanWeights } from '../core/auto-clean-objectives.mjs';
import { importSpiceModel } from '../core/spice-model.mjs';
import { fromTemplate, templates } from '../core/templates.mjs';
import { electricalChecks, simulate, truthTable } from '../core/simulate.mjs';
import { addTrace, autoRoute, drc, gerbers, pcbGeometry, routeVia } from '../core/pcb.mjs';
import { toKiCad } from '../core/kicad.mjs';
import { readProjectFile } from '../core/project-file.mjs';
import { bom, projectDiff, resultsCSV, spice, zipFiles } from '../core/exports.mjs';
import { availableSignals, chart } from './chart.mjs';
import { draw, esc, pcbViewport, wirePreviewPath } from './drawing.mjs';
import { makeEditor } from './editor.mjs';
import { desktop } from './desktop.mjs';
import { icon } from './icons.mjs';
import { action, byId, consolePanel, filesPanel, inspectorPanel, libraryPanel, number, query, readings } from './panels.mjs';
import { createSerialMonitor } from './serial.mjs';
import { generationBoards, generationEfforts, generationIssue, generationModes, generationPhases, generationSettings,
  makeGenerationRunner, readBreadboardDerivation, sourceRevision, verifiedBreadboard } from './breadboard-generation.mjs';

const storageKey = 'ohmwork.project-library.v1';
const breadboardLabelsKey = 'ohmwork.breadboard-labels';
const workspaceTokenKey = 'ohmwork.workspace-access';
let workspaceToken = '';
try { workspaceToken = sessionStorage.getItem(workspaceTokenKey) ?? ''; }
catch { /* Workspace access can remain in memory if browser storage is unavailable. */ }

function readPrivateLink() {
  const token = new URLSearchParams(location.hash.slice(1)).get('access');
  if (token === null) return false;
  window.history.replaceState(null,'',location.pathname+location.search);
  if (!/^[a-f\d]{64}$/i.test(token)) return false;
  workspaceToken = token;
  try { sessionStorage.setItem(workspaceTokenKey,token); } catch { /* Storage can be disabled. */ }
  return true;
}
readPrivateLink();
const scene = byId('scene');
const canvas = byId('canvas');
const dialog = byId('dialog');
const popover = byId('popover');
const world = { width: 900, height: 483 };
const fallback = fromTemplate('blink');
const serial = createSerialMonitor(Boolean(desktop));
const now = () => new Date().toISOString();
const cleanName = value => value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'') || 'circuit';

function readLibrary(text) {
  if (text !== null) {
    const saved = JSON.parse(text);
    if (!saved?.records || !Object.hasOwn(saved.records, saved.active)) throw new Error('The project library is invalid');
    saved.records[saved.active].project = validateProject(saved.records[saved.active].project);
    return saved;
  }
  return { active:'starter-blink', records:{'starter-blink':{ project:fallback, source:toCDL(fallback), draft:null, edited:now() }} };
}

function readBrowserLibrary() {
  try { return readLibrary(localStorage.getItem(storageKey)); }
  catch { return readLibrary(null); }
}

function showBreadboardLabels() {
  try { return localStorage.getItem(breadboardLabelsKey) !== 'hidden'; }
  catch { return true; }
}

let libraryLoadError;
const library = desktop ? await desktop.load().then(readLibrary).catch(error => {
  libraryLoadError = error;
  return readLibrary(null);
}) : readBrowserLibrary();
const record = library.records[library.active];
const state = {
  project: record.project, source: record.source ?? toCDL(record.project), draft: record.draft ?? null, draftStale: false, codeError: '', file: 'circuit.cdl',
  derivation: readBreadboardDerivation(record.breadboardDerivation), breadboardVerification: '', sourceRelationship: '',
  selection: record.project.parts.find(part=>part.id==='R1') ? {kind:'part',id:'R1'} : null,
  selectedParts:[], highlight:'', boardPlacement:'', wireStyle:'jumper',
  mode:'breadboard', libTab:'components', inspectorTab:'properties', dockTab:'code', dockSize:'normal', category:'All', search:'',
  tool:'select', wireColor:'green', wireStart:'', bends:[], pointer:null, snap:true, grid:true, labels:showBreadboardLabels(), zoom:1, pan:{x:0,y:0}, transform:{x:0,y:0,scale:1},
  pcb3d:false, pcbLayer:'front', orbit:-29, drag:null, positions:null,
  analysis:'transient', sweep:{from:10,to:100000,samples:100}, simulation:null, requested:0, pending:false, speed:1, cursor:0, transport:'stopped', signal:'probes|LED forward voltage', simError:'', logs:[], live:null, heldButtons:new Set(),
  desktop:Boolean(desktop), workspaceBusy:false, agentOnline:false, agentPaired:!desktop&&Boolean(workspaceToken),
  proposal:null, localProposal:null, revision:null
};
let topology = buildNets(state.project);
let validation = electricalChecks(state.project, topology);
const history = { undo:[], redo:[] };
let codeTimer;
let cleanupTask;
let cleanupPreview;
const generationRunner = makeGenerationRunner(() => new Worker('/web/breadboard-generation-worker.mjs',{type:'module'}));
let generationContext;
let generationPreview;
let derivationCheck;
let pendingDraft;
let pendingImport;
let firmwareTimer;
let firmwareDraft;
let spacePan = false;
let anchor;
let animation;
let playbackStart;
let lastPaint = 0;
let lastGlow = '';
let desktopWorkspaceTimer;
let saveRevision = 0;

function persist() {
  const current = { project:state.project, source:state.source, draft:state.draft, edited:now() };
  if (state.derivation) current.breadboardDerivation = state.derivation;
  library.records[library.active] = current;
  const status = byId('save-state');
  if (desktop) {
    const revision = ++saveRevision;
    status.textContent = 'Saving locally…';
    const write = (libraryLoadError ? Promise.reject(libraryLoadError) : desktop.save(library)).then(() => {
      if (revision !== saveRevision) return;
      status.classList.remove('error');
      status.innerHTML = '<span class="status-dot"></span> Saved locally';
    }, error => {
      if (revision === saveRevision) {
        status.classList.add('error');
        status.textContent = 'Project library could not be saved';
        status.title = String(error);
      }
      throw error;
    });
    void write.catch(() => {});
    return write;
  }
  try {
    const stored=JSON.parse(localStorage.getItem(storageKey));
    for(const [id,item] of Object.entries(stored?.records??{})) {
      if(id!==library.active && (!library.records[id] || item.edited>library.records[id].edited)) library.records[id]=item;
    }
    localStorage.setItem(storageKey,JSON.stringify(library));
    status.classList.remove('error');
    status.innerHTML = '<span class="status-dot"></span> Saved locally';
  } catch {
    status.classList.add('error');
    status.innerHTML = '<span class="status-dot"></span> Local storage full';
  }
}

const partSelected = () => state.selection?.kind === 'part' && state.project.parts.find(part => part.id === state.selection.id);
const currentFrame = () => state.simulation?.frames[state.cursor] ?? state.simulation?.frames[0];
const snapshot = () => ({ project:state.project, source:state.source });

function setProject(next, { source, preserveDraft = false, undoable = true, continuePlayback = false, resimulate = true } = {}) {
  const normalized = validateProject(next);
  pendingDraft?.abort();
  const code = source ?? toCDL(normalized);
  const libraryChanged = JSON.stringify(normalized.custom) !== JSON.stringify(state.project.custom);
  const changed = JSON.stringify(normalized) !== JSON.stringify(state.project) || code !== state.source;
  if (changed && state.derivation) {
    if (derivationCheck) cancelDerivationCheck();
    state.breadboardVerification = 'Edited · recheck layout';
  }
  if (changed && undoable) {
    history.undo.push(snapshot());
    if (history.undo.length > 120) history.undo.shift();
    history.redo.length = 0;
  }
  state.project = normalized;
  state.source = code;
  if (preserveDraft && state.draft !== null) state.draftStale = true;
  else { state.draft = null; state.draftStale = false; state.codeError = ''; }
  if (state.selection?.kind === 'part' && !partSelected()) state.selection = null;
  if (state.selection?.kind === 'wire' && !normalized.wires.some(wire=>wire.id===state.selection.id)) state.selection = null;
  if (state.selection?.kind === 'board' && !normalized.boards.some(board=>board.id===state.selection.id)) state.selection=null;
  state.selectedParts=state.selectedParts.filter(id=>normalized.parts.some(part=>part.id===id));
  if (state.file !== 'circuit.cdl' && !Object.hasOwn(normalized.files,state.file)) { state.file = 'circuit.cdl'; if (state.dockTab==='firmware') state.dockTab = 'code'; }
  topology = buildNets(normalized);
  validation = electricalChecks(normalized,topology);
  persist();
  if (changed&&resimulate) requestSimulation(continuePlayback);
  if (libraryChanged) libraryPanel(state.project,state.category,state.search);
  render();
}

function commit(edit, options) {
  clearTimeout(codeTimer);
  const next = copy(state.project);
  edit(next);
  setProject(next,{preserveDraft:true,...options});
}

function navigateHistory(direction) {
  flushFirmware();
  const opposite = direction === 'undo' ? 'redo':'undo';
  const item = history[direction].pop();
  if (!item) return;
  history[opposite].push(snapshot());
  setProject(item.project,{source:item.source,preserveDraft:true,undoable:false});
}

function openProject(key, project, source, verified = false) {
  if (generationContext) closeDialog();
  flushFirmware();
  clearTimeout(codeTimer);
  if (derivationCheck) cancelDerivationCheck();
  if (project) {
    const { breadboardDerivation, ...circuit } = project;
    library.records[key] = {project:circuit,source:source ?? toCDL(circuit),draft:null,edited:now(),breadboardDerivation};
  }
  const item = library.records[key];
  library.active = key;
  Object.assign(state,{selection:null,selectedParts:[],highlight:'',file:'circuit.cdl',mode:'breadboard',dockTab:'code',draft:null,codeError:'',wireStart:'',bends:[],drag:null,zoom:1,pan:{x:0,y:0},signal:'',analysis:'transient',derivation:null,breadboardVerification:'',sourceRelationship:''});
  history.undo.length = history.redo.length = 0;
  state.derivation = readBreadboardDerivation(item.breadboardDerivation);
  setProject(item.project,{source:item.source,undoable:false});
  if (item.draft !== null && item.draft !== undefined) { state.draft = item.draft; state.draftStale = true; persist(); renderEditor(); }
  if (state.derivation) {
    if (verified) { state.breadboardVerification = 'Verified against source snapshot'; renderBreadboardStatus(); void refreshSourceRelationship(); }
    else verifyDerivedBreadboard();
  } else if (item.breadboardDerivation !== undefined) toast('Breadboard derivation metadata was invalid. The circuit itself is open.',true);
}

function toast(message,error = false) {
  const node = document.createElement('div');
  node.className = `toast${error?' error':''}`;
  node.innerHTML = `${icon(error?'warning':'circle-check')}<span>${esc(message)}</span>`;
  byId('toasts').append(node);
  setTimeout(()=>node.remove(),4300);
}

const errorToast = error => toast(error.message ?? String(error),true);

const editor = makeEditor(text => {
  if (state.dockTab === 'firmware') {
    firmwareDraft = { file:state.file, text };
    clearTimeout(firmwareTimer);
    firmwareTimer = setTimeout(flushFirmware,420);
    return;
  }
  state.draft = text === state.source ? null : text;
  pendingDraft?.abort();
  if (state.draft === null) { state.codeError=''; state.draftStale=false; }
  clearTimeout(codeTimer);
  renderEditor();
  persist();
  if (state.draft !== null && !state.draftStale) codeTimer = setTimeout(()=>applyCode(false),500);
}, () => state.dockTab === 'firmware' ? flushFirmware() : applyCode(true), (language, head) => {
  if (language !== 'cdl') return language==='python' ? ['def','from','import','machine','Pin','print','sleep','while'] : ['digitalWrite','digitalRead','delay','pinMode','Serial','void','setup','loop'];
  if (/^\s*wire\s/.test(head)) return [...topology.pinNet.keys()].sort();
  if (/^\s*part\s+\S+\s/.test(head)) return Object.keys({...catalog,...state.project.custom});
  return ['circuit','board','breadboard','part','wire','junction','net','group','probe','port','sim','stimulus','assert','module','use','param','end'];
});

async function readSourceInWorker({source,filename,cdlOnly},signal) {
  signal.throwIfAborted();
  if (typeof Worker !== 'function') return readProjectFile(source,{filename,cdlOnly,positionlessCDL:true});
  return new Promise((resolve,reject)=>{
    const parser = new Worker('/web/project-worker.mjs',{type:'module'});
    function finish(error,project) {
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      parser.terminate();
      if (error) reject(error);
      else resolve(project);
    }
    const abort = () => finish(signal.reason);
    const timer = setTimeout(()=>finish(new Error('Project parsing timed out')),5000);
    signal.addEventListener('abort',abort,{once:true});
    parser.onmessage = ({data}) => finish(data.error?new Error(data.error):null,data);
    parser.onerror = () => finish(new Error('Unable to run the project parser'));
    parser.postMessage({source,filename,cdlOnly});
  });
}

async function applyCode(explicit) {
  clearTimeout(codeTimer);
  if (state.draft === null) return;
  pendingDraft?.abort();
  const controller = new AbortController();
  pendingDraft = controller;
  const source = state.draft;
  try {
    const {project} = await readSourceInWorker({source,cdlOnly:true},controller.signal);
    if (controller.signal.aborted) return;
    pendingDraft = null;
    setProject(project,{source});
    if (explicit) toast('Circuit code applied');
  } catch (error) {
    if (controller.signal.aborted) return;
    state.codeError = error.message;
    renderEditor();
    if (explicit) errorToast(error);
  } finally { if (pendingDraft === controller) pendingDraft = null; }
}

function flushFirmware() {
  clearTimeout(firmwareTimer);
  if (!firmwareDraft) return;
  const { file,text } = firmwareDraft;
  firmwareDraft = null;
  if (Object.hasOwn(state.project.files,file) && state.project.files[file] !== text) commit(project => { project.files[file] = text; });
}

function renderEditor() {
  const firmware = state.dockTab === 'firmware';
  const file = firmware ? state.file : 'circuit.cdl';
  const content = firmware ? (firmwareDraft?.file === file ? firmwareDraft.text : state.project.files[file] ?? '') : state.draft ?? state.source;
  editor.render(content,firmware ? (/\.py$/i.test(file)?'python':'cpp') : 'cdl');
  byId('code-filename').textContent = file;
  query('.pane-header .file-tab').hidden=firmware;
  const tabs=byId('firmware-files');
  tabs.hidden=!firmware;
  if(firmware)tabs.innerHTML=Object.keys(state.project.files).map(name=>action('file-open',name,'',name,name===file?'active':'')).join('')+action('file-new','','plus','','','aria-label="Add firmware tab" title="Add firmware tab"');
  byId('code-state').textContent = firmware ? 'Local file' : state.draft === null ? 'In sync' : state.draftStale ? 'Draft differs' : 'Editing';
  byId('code-state').classList.toggle('pending',!firmware && state.draft !== null);
  byId('apply-code').hidden = firmware || state.draft === null;
  byId('generate-breadboard-code').hidden = firmware;
  byId('code-error').hidden = firmware || !state.codeError;
  byId('code-error').textContent = state.codeError;
}

const worker = typeof Worker === 'function' ? new Worker('/web/sim-worker.mjs',{type:'module'}) : null;
if (worker) worker.addEventListener('message',({data})=>receiveSimulation(data));

function requestSimulation(continuePlayback=false) {
  if(continuePlayback&&state.live) { refreshLiveInputs(); return; }
  stopTransport();
  state.pending = true;
  state.simulation = null;
  state.simError = '';
  dispatchSimulation({id:++state.requested,project:simulationProject(),options:{mode:state.analysis,...(state.analysis==='ac'?state.sweep:{})}});
}

function simulationProject() {
  if(!state.heldButtons.size)return state.project;
  const project=copy(state.project);
  for(const part of project.parts)if(state.heldButtons.has(part.id))part.props.closed=true;
  return project;
}

function dispatchSimulation(data) {
  if (worker) worker.postMessage(data);
  else setTimeout(()=>{ try { receiveSimulation({...data,result:simulate(data.project,data.options)}); } catch(e) {receiveSimulation({...data,error:e.message});} },0);
}

function receiveSimulation({id,type,result,error}) {
  if (id !== state.requested) return;
  if(type==='live') { receiveLive(result,error); return; }
  state.pending = false;
  state.simulation = result ?? null;
  state.simError = error ?? '';
  state.cursor = state.transport==='queued' ? Math.min(state.cursor,(result?.frames.length??1)-1) : 0;
  renderScope();
  renderChecks();
  renderConsole();
  renderMeasurements();
  if (state.transport === 'queued') {
    state.transport='stopped';
    if (state.simError) { errorToast(state.simError); renderTransport(); }
    else runTransport();
  }
}

function stopTransport() {
  if (animation) cancelAnimationFrame(animation);
  animation = undefined;
  state.transport = 'stopped';
  state.cursor = 0;
  state.live=null;
  lastGlow = '';
}

function runTransport() {
  if (state.transport === 'running') { pauseTransport(); return; }
  if (state.transport === 'queued') { state.transport='stopped'; renderTransport(); return; }
  if (!state.project.parts.length) { toast('Add a component before running the simulation.',true); return; }
  if (state.pending) { state.transport='queued'; renderTransport(); return; }
  if (!state.simulation) { toast(state.simError || 'No simulation is available.',true); return; }
  if (state.analysis !== 'transient') {
    state.dockTab = 'scope';
    state.dockSize = 'normal';
    toast(state.analysis==='ac'?'AC sweep complete':'DC operating point calculated');
    render();
    return;
  }
  if(!state.live) {
    state.live={checkpoints:[],busy:false};
    state.cursor=0;
    queueLive();
  }
  state.transport = 'running';
  playbackStart = performance.now() - (currentFrame()?.time ?? 0)*1000/state.speed;
  lastPaint = 0;
  renderTransport();
  renderFrame(true);
  animation = requestAnimationFrame(tick);
}

function queueLive(continuation=state.live?.checkpoints.at(-1)) {
  const live=state.live;
  if(!live||live.busy)return;
  live.busy=true;
  const {step}=state.project.simulation;
  const duration=step*Math.max(1,Math.min(30,Math.ceil(.28/step)));
  dispatchSimulation({id:++state.requested,type:'live',project:simulationProject(),options:{mode:'transient',duration,step,trackState:true,continuation}});
}

function refreshLiveInputs() {
  if(!state.live)return;
  const live=state.live;
  const checkpoint=live.checkpoints[state.cursor]??live.fork;
  if(checkpoint){
    live.checkpoints.length=state.cursor;
    state.simulation.frames.length=state.cursor;
    state.simulation.digitalEvents=(state.simulation.digitalEvents??[]).filter(event=>event.time<checkpoint.time);
  }
  live.fork=checkpoint;
  live.busy=false;
  queueLive(checkpoint);
}

function receiveLive(result,error) {
  const live=state.live;
  if(!live)return;
  live.busy=false;
  if(error){state.simError=error;pauseTransport();errorToast(error);return;}
  const {checkpoints,...output}=result;
  live.fork=null;
  const prior=live.checkpoints.length?state.simulation.frames:[];
  const first=prior.at(-1)?.time===output.frames[0]?.time?1:0;
  const frames=prior.concat(output.frames.slice(first));
  live.checkpoints=live.checkpoints.concat(checkpoints.slice(first));
  const limit=Math.max(200,Math.min(1500,Math.ceil(state.project.simulation.duration/output.step)+1));
  const discard=Math.max(0,frames.length-limit);
  if(discard){frames.splice(0,discard);live.checkpoints.splice(0,discard);state.cursor=Math.max(0,state.cursor-discard);}
  const events=prior.length?(state.simulation.digitalEvents??[]).concat(output.digitalEvents??[]):output.digitalEvents??[];
  state.simulation={...output,frames,digitalEvents:events.filter(event=>event.time>=frames[0].time),duration:frames.at(-1).time-frames[0].time};
  state.cursor=Math.min(state.cursor,frames.length-1);
  renderFrame(true);
  renderChecks();renderConsole();
}

function pauseTransport() {
  if (animation) cancelAnimationFrame(animation);
  animation = undefined;
  state.transport = 'paused';
  renderTransport();
  renderFrame(true);
}

function tick(timestamp) {
  if (state.transport !== 'running' || !state.simulation) return;
  const elapsed = (timestamp-playbackStart)*state.speed/1000;
  const frames=state.simulation.frames;
  if(state.live?.checkpoints.length) {
    const start=frames[0]?.time??0,end=frames.at(-1)?.time??start;
    state.cursor = Math.max(0,Math.min(frames.length-1,Math.floor((elapsed-start)/state.simulation.step+1e-7)));
    if(end-elapsed < Math.min(.18,Math.max(state.simulation.step,.1))*state.speed)queueLive();
    if(elapsed>end)playbackStart=timestamp-end*1000/state.speed;
  }
  if (timestamp - lastPaint > 60) { lastPaint = timestamp; renderFrame(); }
  animation = requestAnimationFrame(tick);
}

function renderFrame(force=false) {
  const nextGlow = state.transport === 'stopped' ? '' : state.project.parts.map(part=>{
    const model=definition(state.project,part.type), reading=currentFrame()?.components?.[part.id];
    if((model.primitive??part.type)==='led' && (reading?.current??0)>.001)return part.id;
    if(reading?.segments)return `${part.id}:${Object.keys(reading.segments).filter(segment=>reading.segments[segment]>.0005).join('')}`;
    if(reading?.display)return `${part.id}:${reading.display.on}:${reading.display.invert??false}:${reading.display.lines?.join('')??reading.display.pixels}`;
    return '';
  }).filter(Boolean).join(' ');
  if (force || nextGlow !== lastGlow) { lastGlow=nextGlow; renderCanvas(); }
  renderScope();
  renderMeasurements();
}

function renderMeasurements() {
  const part = partSelected(), element = byId('measurement-values');
  if (part && element) element.innerHTML = readings(part,currentFrame(),state.simulation,state.transport);
  if(part)for(const pin of document.querySelectorAll('[data-logic]'))pin.textContent=currentFrame()?.components?.[part.id]?.logic[pin.dataset.logic]??'—';
}

function renderTransport() {
  const button=byId('run-button');
  const [glyph,label]=state.transport==='running'?['pause','Pause simulation']:state.transport==='queued'?['stop','Cancel simulation']:state.transport==='paused' && state.cursor < (state.simulation?.frames.length ?? 1)-1?['play','Resume simulation']:['play','Run simulation'];
  button.innerHTML = `${icon(glyph)}<span>${label}</span>`;
  button.classList.toggle('running',state.transport==='running');
  byId('stop-simulation').hidden=!state.live;
}

function renderScope() {
  const wrap = byId('chart-wrap');
  if (byId('scope-pane').hidden || !wrap.clientWidth) return;
  const signals = availableSignals(state.simulation);
  if (signals.length && !signals.some(signal=>signal.id===state.signal)) state.signal = signals[0].id;
  const select = byId('signal-select');
  const opt = signals.length ? signals.map(signal=>`<option value="${esc(signal.id)}">${esc(signal.label)}</option>`).join('') : '<option value="">No signal</option>';
  if (select.innerHTML !== opt) select.innerHTML = opt;
  select.value = signals.some(signal=>signal.id===state.signal) ? state.signal : '';
  const signal = signals.find(item=>item.id===state.signal);
  wrap.innerHTML = state.pending ? '<div class="chart-empty">Calculating preview…</div>' : state.simError ? `<div class="chart-empty">${esc(state.simError)}</div>` : chart(state.simulation,signal,Math.max(170,wrap.clientWidth-16),Math.max(95,wrap.clientHeight-8),state.transport!=='stopped'||state.dockTab==='scope',state.cursor);
  const controls=byId('scope-controls');
  const t = currentFrame();
  controls.hidden = state.dockTab!=='scope';
  if (controls.hidden) return;
  if (!controls.children.length) controls.innerHTML = `${action('run','','play','','icon-btn','title="Play or pause" aria-label="Play or pause"')}${action('step','','step','','icon-btn','title="Step one sample" aria-label="Step one sample"')}${action('reset','','stop','','icon-btn','title="Reset simulation" aria-label="Reset simulation"')}<input id="sample-slider" type="range" min="0" max="0" value="0" aria-label="Simulation sample"><span id="scope-time"></span><select id="sim-speed" aria-label="Playback speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>${action('analysis-setup','','settings','','icon-btn','aria-label="Analysis settings" title="Analysis settings"')}`;
  const slider=byId('sample-slider');
  slider.max = Math.max(0,(state.simulation?.frames.length ?? 1)-1);
  slider.value = state.cursor;
  byId('sim-speed').value = state.speed;
  byId('scope-time').textContent = t ? (state.analysis==='ac'?`${number(t.frequency,1)} Hz`:`${number(t.time,3)} s`) : '—';
}

function renderChecks() {
  const warnings=[...(state.simulation?.warnings ?? validation),...(state.simError?[{level:'error'}]:[])].filter(item=>item.level!=='info');
  const failed=warnings.some(warning=>warning.level==='error');
  const checked=byId('check-status');
  checked.className=failed?'error':warnings.length?'warn':'ok';
  checked.innerHTML=`${icon(warnings.length?'warning':'circle-check')}<span>${warnings.length?`${warnings.length} ${failed?'check issue':'warning'}${warnings.length===1?'':'s'}`:'No electrical issues'}</span>`;
  byId('console-count').hidden = warnings.length===0;
  byId('console-count').textContent = warnings.length;
}

function renderConsole() {
  if (state.dockTab==='console') consolePanel(state.simulation,validation,state.simError,state.logs);
  if (state.dockTab==='serial') serial.render();
}

function viewTransform() {
  const width=canvas.clientWidth, height=canvas.clientHeight;
  const base=Math.max(.06,Math.min(width/world.width,height/world.height));
  const scale=base*state.zoom;
  state.transform={scale,x:(width-world.width*scale)/2+state.pan.x,y:(height-world.height*scale)/2+state.pan.y};
  return state.transform;
}

function renderCanvas() {
  viewTransform();
  const positions = state.mode==='schematic' ? {...state.project.schematic,...state.positions} : state.positions;
  let project = state.mode==='pcb' && state.drag?.placement ? {...state.project,pcb:{...state.project.pcb,placement:{...state.project.pcb.placement,[state.drag.id]:state.drag.placement}}} : state.project;
  if(state.drag?.kind==='board'&&state.drag.placement) {
    project=copy(state.project);
    movePrototypingBoard(project,state.drag.id,state.drag.placement);
  }
  const connectedPins=new Set(topology.nets.find(net=>net.id===state.highlight||net.labels?.includes(state.highlight))?.members??[]);
  scene.innerHTML = draw(project,{...state,positions,topology,connectedPins,frame:currentFrame()});
  canvas.classList.toggle('no-grid',!state.grid);
  canvas.classList.toggle('tool-wire',state.tool==='wire');
  canvas.classList.toggle('tool-pan',state.tool==='pan'||spacePan);
  canvas.classList.toggle('panning',state.drag?.kind==='pan');
  byId('zoom-value').textContent = `${Math.round(state.zoom*100)}%`;
}

function renderCanvasControls() {
  const pcb = state.mode==='pcb';
  const toolButton = (value, glyph, label, key) => action('tool','',glyph,value,state.tool===value?'active':'',`title="${label} (${key})" aria-label="${label}" aria-pressed="${state.tool===value}"`);
  const color = `<button data-action="wire-colors" title="Wire color" aria-label="Choose wire color"><span class="wire-swatch" style="background:${wireColors[state.wireColor]}"></span></button>`;
  const cut=state.mode==='breadboard'&&state.project.boards.some(board=>board.type==='stripboard')?toolButton('cut','minus','Toggle strip cut','C'):'';
  byId('canvas-tools').innerHTML = `${toolButton('select','cursor','Select','V')}${toolButton('wire','wire',pcb?'Route trace':'Wire','W')}${toolButton('pan','hand','Pan','H')}${cut}<span class="tool-rule"></span>${action('rotate','','rotate','','','title="Rotate selection (R)" aria-label="Rotate selection"'+(partSelected()||state.selection?.kind==='board'?'':' disabled'))}${pcb ? action('pcb-layer','','layers','','',`title="${state.pcbLayer==='front'?'Front':'Back'} copper layer" aria-label="Change copper layer"`)+action('pcb-via','','pin','',state.tool==='via'?'active':'',`title="Add routing via (L)" aria-label="Add routing via" ${state.wireStart?'':'disabled'}`) : color}`;
  byId('canvas-actions').innerHTML = (pcb ? `${action('autoroute','Auto-route','wire','','canvas-action','title="Auto-route unrouted PCB nets" aria-label="Auto-route unrouted PCB nets"')}${action('pcb-check','DRC','circle-check','','canvas-action','title="Check PCB" aria-label="Check PCB"')}${action('pcb-3d','3D preview','box','',`canvas-action${state.pcb3d?' active':''}`,'title="Toggle 3D PCB preview" aria-label="Toggle 3D PCB preview"')}` : `${action('grid','Grid','grid','',`canvas-action${state.grid?' active':''}`,'title="Toggle grid" aria-label="Toggle grid"')}${action('snap','Snap','pin','',`canvas-action${state.snap?' active':''}`,'title="Toggle snapping" aria-label="Toggle snapping"')}`) + action('show-inspector','','sliders','','canvas-action mobile-inspector','title="Toggle inspector" aria-label="Toggle inspector"');
  if(state.mode==='breadboard') {
    const actions = byId('canvas-actions');
    actions.insertAdjacentHTML('afterbegin',action('boards','Add board','breadboard','','canvas-action','title="Add prototyping board" aria-label="Add prototyping board"'));
    actions.insertAdjacentHTML('beforeend',action('breadboard-labels','Labels','eye','',`canvas-action${state.labels?' active':''}`,
      `title="Toggle breadboard labels" aria-label="Breadboard labels" aria-pressed="${state.labels}"`));
  }
  if(!pcb)byId('canvas-actions').insertAdjacentHTML('beforeend',action('auto-clean','Auto Clean','sparkles','','canvas-action','title="Preview Auto Clean" aria-label="Auto Clean"'));
  if(!pcb)byId('canvas-actions').insertAdjacentHTML('beforeend',action('route-wires','','wire','','canvas-action','title="Route all jumper wires" aria-label="Route all jumper wires"'));
  const count=boardIndex(state.project).layouts.length;
  byId('canvas-label').innerHTML = pcb ? `<span class="canvas-label-dot"></span>${state.pcb3d?'ASSEMBLY PREVIEW':`${state.pcbLayer==='front'?'FRONT':'BACK'} COPPER`}` : `<span class="canvas-label-dot"></span>${state.mode==='schematic'?'SCHEMATIC SHEET':count?`${count} PROTOTYPING BOARD${count===1?'':'S'}`:'FREE PLACEMENT'}`;
  const instructions=byId('canvas-instruction');
  instructions.hidden=!['wire','cut','junction','via'].includes(state.tool)&&!state.wireStart&&!state.pcb3d&&!state.boardPlacement;
  const hint=state.boardPlacement?'Click the canvas to place the board.':state.tool==='cut'?'Click a hole to cut the copper immediately before it.':state.tool==='junction'?'Click the canvas to place a junction.':state.tool==='via'?'Click the board to place a via and continue on the other layer.':state.wireStart?'Choose the end point or click to add a bend.':pcb?'Select the first pad to route.':'Select a pin or breadboard hole to start a wire.';
  instructions.innerHTML=state.pcb3d?`${icon('box')} Drag to rotate the PCB`:`${icon('wire')} ${hint}`;
}

function renderInspector() { byId('inspector-body').innerHTML=inspectorPanel(state.project,{...state,proposal:state.localProposal??state.proposal},topology,currentFrame(),state.simulation); }

function renderTabs() {
  for (const [name,value] of [['library-tab',state.libTab],['inspector-tab',state.inspectorTab],['mode',state.mode],['dock-tab',state.dockTab]]) {
    for(const tab of document.querySelectorAll(`[data-action="${name}"]`)) {
      const matches=tab.dataset.value===value;
      tab.classList.toggle('active',matches);
      tab.setAttribute(name==='mode'?'aria-pressed':'aria-selected',String(matches));
    }
  }
  byId('component-library').hidden=state.libTab!=='components';
  byId('project-files').hidden=state.libTab!=='files';
  const bench=query('.workbench');
  bench.classList.toggle('dock-collapsed',state.dockSize==='collapsed');
  bench.classList.toggle('dock-expanded',state.dockSize==='expanded');
  byId('dock-body').hidden=state.dockSize==='collapsed';
  byId('editor-pane').hidden=!['code','firmware'].includes(state.dockTab);
  byId('scope-pane').hidden=!['code','scope'].includes(state.dockTab);
  byId('scope-pane').classList.toggle('full',state.dockTab==='scope');
  byId('console-pane').hidden=!['console','serial'].includes(state.dockTab);
  query('[data-action=collapse-dock]').innerHTML=icon(state.dockSize==='collapsed'?'up':'collapse');
  query('.preview-title').innerHTML=`${icon('wave')}${state.dockTab==='scope'?'Signal monitor':'Signal preview'}`;
}

function render() {
  renderTabs();
  renderBreadboardStatus();
  byId('project-name').textContent=state.project.name;
  query('[data-action=undo]').disabled=!history.undo.length;
  query('[data-action=redo]').disabled=!history.redo.length;
  byId('part-count').textContent=`${state.project.parts.length} component${state.project.parts.length===1?'':'s'}`;
  byId('wire-count').textContent=`${state.project.wires.length} wire${state.project.wires.length===1?'':'s'}`;
  const netCount=topology.nets.filter(net=>net.pins.length>1).length;
  byId('net-count').textContent=`${netCount} net${netCount===1?'':'s'}`;
  byId('agent-indicator').hidden=!(state.proposal||state.localProposal);
  filesPanel(state.project,state.file);
  renderCanvasControls();
  renderCanvas();
  renderInspector();
  renderEditor();
  renderScope();
  renderChecks();
  renderConsole();
  renderTransport();
}

function select(item, show = false, multi=false) {
  if(item?.kind==='part'&&state.mode!=='pcb') {
    const members=Object.values(state.project.groups).find(members=>members.includes(item.id))??[item.id];
    if(multi) {
      const previous=new Set(state.selectedParts);
      if(members.every(id=>previous.has(id)))members.forEach(id=>previous.delete(id));
      else members.forEach(id=>previous.add(id));
      state.selectedParts=[...previous];
      if(!previous.has(item.id))item=state.selectedParts.length?{kind:'part',id:state.selectedParts.at(-1)}:null;
    } else if(!state.selectedParts.includes(item.id))state.selectedParts=members.slice();
  } else state.selectedParts=[];
  state.selection=item;
  if (item) state.inspectorTab='properties';
  if (show && matchMedia('(max-width:760px)').matches) query('.workspace').classList.add('show-inspector');
  renderTabs(); renderCanvasControls(); renderCanvas(); renderInspector();
}

function addComponent(type, point) {
  if (!definition(state.project,type)) return;
  if (state.mode==='pcb') { toast('Add components in Breadboard or Schematic.',true); return; }
  const index=state.project.parts.length;
  const selectedBoard=state.selection?.kind==='board'?boardIndex(state.project).layouts.find(board=>board.id===state.selection.id):null;
  const location=point ?? (selectedBoard?boardPoint(selectedBoard,selectedBoard.width/2,selectedBoard.height/2):state.project.board && state.mode==='breadboard' ? {x:340+(index%7)*55,y:299+(index%2)*38} : {x:320+(index%6)*58,y:165+(index%5)*35});
  let added;
  commit(project=>{
    added=addPart(project,type,location.x,location.y);
    if (state.snap && state.mode==='breadboard') Object.assign(added,snapComponent(project,added));
    state.selection={kind:'part',id:added.id};
    state.selectedParts=[added.id];
    state.inspectorTab='properties';
  });
  toast(`Added ${added.id} · ${definition(state.project,type).name}`);
}

function deleteSelection() {
  if (!state.selection) return;
  const {kind,id}=state.selection;
  const selected=state.selectedParts.length?state.selectedParts:[id];
  state.selection=null;
  state.selectedParts=[];
  commit(project=>{
    if(kind==='part')selected.forEach(part=>removePart(project,part));
    if(kind==='wire')project.wires=project.wires.filter(wire=>wire.id!==id);
    if(kind==='trace')project.pcb.traces.splice(Number(id),1);
    if(kind==='hole')project.pcb.holes.splice(Number(id),1);
    if(kind==='silk')project.pcb.silk.splice(Number(id),1);
    if(kind==='via') {
      project.pcb.vias=project.pcb.vias.filter(via=>via.id!==id);
      project.pcb.traces=project.pcb.traces.filter(trace=>trace.a!==`~${id}`&&trace.b!==`~${id}`);
    }
    if(kind==='board'){project.boards=project.boards.filter(board=>board.id!==id);removeEndpoints(project,value=>value?.startsWith(`@${id}.`));}
    if(kind==='junction'){project.junctions=project.junctions.filter(item=>item.id!==id);removeEndpoints(project,value=>value===`&${id}`);}
  });
}

function position(part) { return state.mode==='schematic' ? {...part,...state.project.schematic[part.id]} : part; }

function pcbPlacement(project,id) {
  const existing=project.pcb.placement[id];
  if(existing)return existing;
  const item=pcbGeometry(project,{zones:false}).parts.find(item=>item.part.id===id);
  return {x:item?.x??10,y:item?.y??12,rotation:item?.rotation??0,side:item?.side??'front',...(item?{footprint:item.footprint}:{})};
}

function rotate() {
  if(state.selection?.kind==='board') {
    const board=state.project.boards.find(item=>item.id===state.selection.id);
    if(board)commit(project=>movePrototypingBoard(project,board.id,{rotation:(board.rotation+90)%360}));
    return;
  }
  const part=partSelected();
  if(!part)return;
  commit(project=>{
    if(state.mode==='pcb') {
      const placement=pcbGeometry(project).parts.find(item=>item.part.id===part.id);
      if(!placement)throw new Error('Assign a PCB footprint first');
      project.pcb.placement[part.id]={...pcbPlacement(project,part.id),rotation:((placement.rotation??0)+90)%360};
    } else if(state.mode==='schematic') {
      const point=position(part);
      project.schematic[part.id]={ x:point.x,y:point.y,rotation:(point.rotation+90)%360 };
    } else project.parts.find(item=>item.id===part.id).rotation=(part.rotation+90)%360;
  });
}

function duplicate() {
  const part=partSelected();
  if(!part||state.mode==='pcb')return;
  commit(project=>{
    const next=addPart(project,part.type,part.x+38,part.y+34,copy(part.props));
    next.rotation=part.rotation;
    if(part.note)next.note=part.note;
    state.selection={kind:'part',id:next.id};
    state.selectedParts=[next.id];
  });
}

function cancelWire() { state.wireStart=''; state.bends=[]; state.pointer=null; }

function tool(value) { cancelWire(); state.boardPlacement=''; state.tool=value; renderCanvasControls(); renderCanvas(); }

function setMode(value) {
  if(value===state.mode) return;
  cancelWire();
  state.mode=value;
  state.pcb3d=false;
  state.tool='select';
  state.pan={x:0,y:0};
  state.zoom=1;
  state.selection=null;
  state.selectedParts=[];
  state.boardPlacement='';
  if(value==='pcb')state.inspectorTab='properties';
  render();
}

function canvasPoint(clientX,clientY) {
  const rect=canvas.getBoundingClientRect();
  return {x:(clientX-rect.left-state.transform.x)/state.transform.scale,y:(clientY-rect.top-state.transform.y)/state.transform.scale};
}

function pcbPoint(point) { const view=pcbViewport(state.project); return {x:Math.round((point.x-view.x)/view.scale*10)/10,y:Math.round((point.y-view.y)/view.scale*10)/10}; }

function pcbViaTool() {
  if(state.mode!=='pcb'||!state.wireStart)return;
  state.tool=state.tool==='via'?'wire':'via';
  renderCanvasControls();renderCanvas();
}

function dropRoutingVia(point) {
  let endpoint;
  commit(project=>{endpoint=routeVia(project,state.wireStart,pcbPoint(point),state.pcbLayer,state.bends);});
  state.pcbLayer=state.pcbLayer==='front'?'back':'front';
  state.tool='wire';state.wireStart=endpoint;state.bends=[];
  renderCanvasControls();renderCanvas();
}

function wireEnd(endpoint) {
  if (!state.wireStart) {
    state.wireStart=endpoint;
    state.tool='wire';
  } else if (endpoint===state.wireStart) cancelWire();
  else {
    const start=state.wireStart;
    const bends=state.bends;
    if(state.mode==='pcb') commit(project=>addTrace(project,start,endpoint,state.pcbLayer,bends));
    else commit(project=>{
      const points=bends.length?bends:state.mode==='breadboard'?routeCircuitWire(project,start,endpoint):[];
      const wire=newWire(project,start,endpoint,state.wireColor,points);
      if(wire&&state.wireStyle==='solder')wire.kind='solder';
    });
    cancelWire();
  }
  renderCanvasControls(); renderCanvas();
}

function changeZoom(multiplier, center) {
  const current=state.zoom;
  const next=Math.max(.25,Math.min(5,current*multiplier));
  if(center && next!==current){
    const rect=canvas.getBoundingClientRect();
    const x=center.clientX-rect.left-canvas.clientWidth/2, y=center.clientY-rect.top-canvas.clientHeight/2;
    const ratio=next/current;
    state.pan.x=x-(x-state.pan.x)*ratio;
    state.pan.y=y-(y-state.pan.y)*ratio;
  }
  state.zoom=next; renderCanvas();
}

function fit() {
  const layouts=state.mode==='breadboard'?boardIndex(state.project).layouts:[];
  if (state.mode==='pcb' || (!state.project.boards.length&&state.mode==='breadboard'&&state.project.board) || !state.project.parts.length&&!layouts.length) {
    state.pan={x:0,y:0}; state.zoom=1;
  } else {
    const points=state.project.parts.map(position).concat(layouts.flatMap(board=>[[0,0],[0,board.height],[board.width,0],[board.width,board.height]].map(([x,y])=>boardPoint(board,x,y))));
    const xs=points.map(point=>point.x),ys=points.map(point=>point.y);
    const dx=(Math.max(...xs)-Math.min(...xs))/2,dy=(Math.max(...ys)-Math.min(...ys))/2;
    state.zoom=Math.min(1.8,world.width/(dx*2+200),world.height/(dy*2+150));
    const base=Math.min(canvas.clientWidth/world.width,canvas.clientHeight/world.height)*state.zoom;
    state.pan={x:(world.width/2-Math.min(...xs)-dx)*base,y:(world.height/2-Math.min(...ys)-dy)*base};
  }
  renderCanvas();
}

function renderDrag(event) {
  const d=state.drag;
  const dx=event.clientX-d.x,dy=event.clientY-d.y;
  if (!d.moved && Math.hypot(dx,dy)<3) return;
  d.moved=true;
  if(d.button){setButton(d.button,false);d.button=null;}
  if(d.kind==='pan')state.pan={x:d.pan.x+dx,y:d.pan.y+dy};
  else if(d.kind==='orbit')state.orbit=d.angle+dx*.6;
  else if(d.kind==='pcb'){
    const scale=state.transform.scale*pcbViewport(state.project).scale;
    d.placement={...d.origin,x:Math.round((d.origin.x+dx/scale)*10)/10,y:Math.round((d.origin.y+dy/scale)*10)/10};
  } else if(d.kind==='board') {
    d.placement={x:Math.round(d.origin.x+dx/state.transform.scale),y:Math.round(d.origin.y+dy/state.transform.scale)};
  } else {
    const point={...d.origin,x:d.origin.x+dx/state.transform.scale,y:d.origin.y+dy/state.transform.scale};
    const rounded=state.snap && state.mode==='breadboard' ? snapComponent(state.project,point) : {x:Math.round(point.x*10)/10,y:Math.round(point.y*10)/10};
    const translate={x:rounded.x-d.origin.x,y:rounded.y-d.origin.y};
    state.positions=Object.fromEntries((d.members??[d.origin]).map(origin=>[origin.id,{x:origin.x+translate.x,y:origin.y+translate.y,rotation:origin.rotation}]));
  }
  renderCanvas();
}

function setButton(id,pressed) {
  if(state.heldButtons.has(id)===pressed)return;
  if(pressed)state.heldButtons.add(id);else state.heldButtons.delete(id);
  if(state.live)refreshLiveInputs();
  else requestSimulation();
  renderCanvas();
}

const isMomentaryButton=part=>part?.type==='button'||part?.type==='tactile4';

function addJunction(project,point) {
  let index=1;
  while(project.junctions.some(item=>item.id===`J${index}`))index++;
  const junction={id:`J${index}`,x:Math.round(point.x),y:Math.round(point.y)};
  project.junctions.push(junction);
  return junction;
}

function cutStrip(endpoint) {
  const hole=boardIndex(state.project).points.get(endpoint);
  const board=state.project.boards.find(board=>board.id===hole?.board);
  if(board?.type!=='stripboard'||hole.column<2){toast('Choose a stripboard hole after the first column.',true);return;}
  const name=`${hole.row}${hole.column}`;
  commit(project=>{
    const target=project.boards.find(item=>item.id===board.id);
    target.cuts=target.cuts.includes(name)?target.cuts.filter(cut=>cut!==name):[...target.cuts,name];
  });
}

scene.addEventListener('pointerdown',event=>{
  if (event.button!==0 && event.button!==1) return;
  hideMenu();
  const point=canvasPoint(event.clientX,event.clientY);
  const target=event.target;
  const d={x:event.clientX,y:event.clientY,moved:false,pointerId:event.pointerId};
  try {
    if(event.button===1 || state.tool==='pan' || spacePan) state.drag={...d,kind:'pan',pan:{...state.pan}};
    else if(state.mode==='pcb'&&state.pcb3d) state.drag={...d,kind:'orbit',angle:state.orbit};
    else {
      const pad=target.closest('[data-pad]')?.dataset.pad;
      const pin=target.closest('[data-pin]')?.dataset.pin;
      const part=target.closest('[data-part]')?.dataset.part;
      const wire=target.closest('[data-wire]')?.dataset.wire;
      const trace=target.closest('[data-trace]')?.dataset.trace;
      const hole=target.closest('[data-hole]')?.dataset.hole;
      const via=target.closest('[data-via]')?.dataset.via;
      const silk=target.closest('[data-silk]')?.dataset.silk;
      const board=target.closest('[data-board]')?.dataset.board;
      const junction=target.closest('[data-junction]')?.dataset.junction;
      const label=target.closest('[data-net-label]')?.dataset.netLabel;
      if(state.tool==='via'&&state.wireStart)dropRoutingVia(point);
      else if(state.boardPlacement) {
        const type=state.boardPlacement;
        state.boardPlacement='';
        commit(project=>{state.selection={kind:'board',id:addPrototypingBoard(project,type,Math.round(point.x),Math.round(point.y)).id};});
      } else if(state.tool==='cut'&&pin)cutStrip(pin);
      else if(label)highlightNet(label.toUpperCase());
      else if(state.tool==='junction') {
        state.tool='select';
        commit(project=>{state.selection={kind:'junction',id:addJunction(project,point).id};});
      } else if(junction) {
        if(state.tool==='wire')wireEnd(`&${junction}`);else select({kind:'junction',id:junction});
      } else if (pad && state.tool==='wire') wireEnd(pad);
      else if (pin && (!pin.startsWith('@') || state.tool==='wire')) wireEnd(pin);
      else if (state.tool==='wire' && state.wireStart) {
        if(state.bends.length<80)state.bends.push(state.mode==='pcb'?pcbPoint(point):{x:Math.round(point.x),y:Math.round(point.y)});
        state.pointer=point; renderCanvas();
      } else if (wire) select({kind:'wire',id:wire});
      else if (trace!==undefined) select({kind:'trace',id:trace});
      else if (hole!==undefined) select({kind:'hole',id:hole});
      else if(via!==undefined)select({kind:'via',id:via});
      else if(silk!==undefined)select({kind:'silk',id:silk});
      else if (part) {
        select({kind:'part',id:part},false,event.shiftKey);
        if(event.shiftKey)return;
        if (state.mode==='pcb') {
          const item=pcbGeometry(state.project).parts.find(item=>item.part.id===part);
          if(item)state.drag={...d,kind:'pcb',id:part,origin:pcbPlacement(state.project,part)};
        } else {
          const item=partSelected();
          const members=state.project.parts.filter(part=>state.selectedParts.includes(part.id)).map(position);
          state.drag={...d,kind:'part',id:part,origin:position(item),members};
          if(isMomentaryButton(item)&&state.mode==='breadboard'){state.drag.button=item.id;setButton(item.id,true);}
        }
      } else if(board) {
        select({kind:'board',id:board});
        state.drag={...d,kind:'board',id:board,origin:state.project.boards.find(item=>item.id===board)};
      } else {state.highlight='';select(null);}
    }
    if(state.drag)scene.setPointerCapture(event.pointerId);
  } catch(error){errorToast(error);}
});

scene.addEventListener('pointermove',event=>{
  if(state.drag){renderDrag(event);return;}
  if(state.wireStart){
    state.pointer=canvasPoint(event.clientX,event.clientY);
    const positions=state.mode==='schematic'?state.project.schematic:state.positions;
    byId('active-wire-preview')?.setAttribute('d',wirePreviewPath(state.project,{...state,positions}));
  }
});

function finishDrag(commitDrag) {
  const d=state.drag;
  if(!d)return;
  state.drag=null;
  if(scene.hasPointerCapture(d.pointerId))scene.releasePointerCapture(d.pointerId);
  if(d.button)setButton(d.button,false);
  const positions=state.positions;
  state.positions=null;
  if(d.moved&&commitDrag) {
    try {
      if(d.kind==='pcb' && d.placement) commit(project=>{project.pcb.placement[d.id]=d.placement;});
      else if(d.kind==='board'&&d.placement)commit(project=>movePrototypingBoard(project,d.id,d.placement));
      else if(d.kind==='part'&&positions)commit(project=>{
        for(const [id,point] of Object.entries(positions)) {
          if(state.mode==='schematic')project.schematic[id]=point;
          else Object.assign(project.parts.find(item=>item.id===id),point);
        }
      });
    } catch(error){errorToast(error);}
  }
  renderCanvas();
}

scene.addEventListener('pointerup',()=>finishDrag(true));
scene.addEventListener('pointercancel',()=>finishDrag(false));
scene.addEventListener('dblclick',event=>{
  const id=event.target.closest('[data-part]')?.dataset.part;
  const part=state.project.parts.find(item=>item.id===id);
  if(part?.type==='switch') commit(project=>{const component=project.parts.find(item=>item.id===id);component.props.closed=!component.props.closed;},{continuePlayback:true});
});

scene.addEventListener('contextmenu',event=>{
  if(state.mode==='pcb')return;
  const pin=event.target.closest('[data-pin]')?.dataset.pin;
  const wire=event.target.closest('[data-wire]')?.dataset.wire;
  if(!wire&&!pin)return;
  event.preventDefault();
  if(pin) {
    showMenu(event.target,menuItem('Inspect net','eye','highlight-pin',pin)+menuItem('Label net','pin','label-pin',pin));
  } else {
    const point=canvasPoint(event.clientX,event.clientY);
    showMenu(event.target,menuItem('Highlight net','eye','highlight-wire',wire)+menuItem('Insert junction','plus','split-wire',JSON.stringify({wire,point})));
  }
});
scene.addEventListener('keydown',event=>{
  if(!['Enter',' '].includes(event.key))return;
  const node=event.target;
  const pin=node.dataset.pin, pad=node.dataset.pad, id=node.dataset.partKey??node.dataset.part, wire=node.dataset.wire, junction=node.dataset.junction;
  const label=node.dataset.netLabel;
  if(!pin&&!pad&&!id&&!wire&&!junction&&!label)return;
  event.preventDefault(); event.stopPropagation();
  try{
    if(label){highlightNet(label.toUpperCase());return;}
    if(event.key===' '&&id&&isMomentaryButton(state.project.parts.find(part=>part.id===id))){setButton(id,true);return;}
    if(pin||pad||junction)wireEnd(pin||pad||`&${junction}`);
    else select({kind:wire?'wire':'part',id:wire||id},true,event.shiftKey);
  }catch(error){errorToast(error);}
});
canvas.addEventListener('wheel',event=>{event.preventDefault();changeZoom(event.deltaY<0?1.10:1/1.10,event);},{passive:false});
canvas.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes('application/x-ohmwork-part')){event.preventDefault();event.dataTransfer.dropEffect='copy';}});
canvas.addEventListener('drop',event=>{const type=event.dataTransfer.getData('application/x-ohmwork-part');if(type){event.preventDefault();try{addComponent(type,canvasPoint(event.clientX,event.clientY));}catch(error){errorToast(error);}}});
byId('component-results').addEventListener('dragstart',event=>{const tile=event.target.closest('.component-tile');if(tile){event.dataTransfer.setData('application/x-ohmwork-part',tile.dataset.value);event.dataTransfer.effectAllowed='copy';}});
byId('component-search').addEventListener('input',event=>{state.search=event.target.value;libraryPanel(state.project,state.category,state.search);});

function menuItem(label,glyph,command,value='',extra='') { return action(command,label,glyph,value,'menu-item',extra); }

function showMenu(element,contents,align='left') {
  if (!popover.hidden && anchor===element) {hideMenu();return;}
  anchor=element;
  popover.innerHTML=contents;
  popover.hidden=false;
  const rect=element.getBoundingClientRect();
  const x=align==='right'?rect.right-popover.offsetWidth:rect.left;
  const bottom=rect.bottom+5+popover.offsetHeight;
  popover.style.left=`${Math.max(6,Math.min(window.innerWidth-popover.offsetWidth-6,x))}px`;
  popover.style.top=`${Math.max(6,bottom<window.innerHeight-3?rect.bottom+5:rect.top-popover.offsetHeight-5)}px`;
  popover.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
}

function hideMenu(returnFocus=false) { if(popover.hidden)return;popover.hidden=true;if(returnFocus)anchor?.focus();anchor=undefined; }

function showDialog(title,content) {
  hideMenu();
  byId('dialog-content').innerHTML=`<header class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2>${action('close-dialog','','close','','icon-btn','aria-label="Close dialog"')}</header>${content}`;
  dialog.setAttribute('aria-labelledby','dialog-title');
  if(!dialog.open)dialog.showModal();
}

const dialogButtons = (primary='Apply') => `<div class="dialog-buttons">${action('close-dialog','Cancel','','','soft-button')}<button class="solid-button" type="submit">${esc(primary)}</button></div>`;
const formDialog = (title,form,body,submit) => showDialog(title,`<form class="dialog-body" data-form="${form}">${body}<p class="dialog-error" hidden></p>${dialogButtons(submit)}</form>`);
const closeDialog = () => { if (generationContext) clearGeneration(); dialog.close(); };
const inputField = (name,label,value,attrs='') => `<label>${esc(label)}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;

const cleanupSwitches=[['signalFlow','Left-to-right signal flow'],['powerGround','Power above and ground below'],
  ['grouping','Functional grouping'],['symmetry','Symmetry for matched branches'],['orientation','Consistent passive orientation']];
const cleanupMetrics=Object.entries(autoCleanObjectiveLabels);
const cleanupThresholds=Object.keys(autoCleanPresets.balanced.thresholds);

function renderBreadboardStatus() {
  const badge = byId('breadboard-verification');
  badge.hidden = !state.derivation;
  if (badge.hidden) return;
  badge.textContent = [state.breadboardVerification || 'Recheck breadboard', state.sourceRelationship].filter(Boolean).join(' · ');
  badge.title = `${badge.textContent}. Click to recheck the current layout and access mappings.`;
}

async function refreshSourceRelationship() {
  const derivation = state.derivation;
  if (!derivation) return;
  const record = library.records[derivation.sourceId];
  const source = record?.draft ?? record?.source;
  let status;
  try {
    status = source === undefined ? 'Source project unavailable here' :
      await sourceRevision(source) === derivation.sourceRevision ? '' : 'Source changed';
  } catch { status = 'Source revision unavailable'; }
  const latest = library.records[derivation.sourceId];
  if (derivation !== state.derivation || source !== (latest?.draft ?? latest?.source)) return;
  state.sourceRelationship = status;
  renderBreadboardStatus();
}

function cancelDerivationCheck() {
  generationRunner.cancel();
  derivationCheck = null;
  state.breadboardVerification = 'Recheck breadboard';
}

function verifyDerivedBreadboard(explicit = false) {
  const derivation = state.derivation;
  if (!derivation || generationContext) return;
  void refreshSourceRelationship();
  const { project } = state;
  const check = { project };
  derivationCheck = check;
  state.breadboardVerification = 'Verifying breadboard…';
  renderBreadboardStatus();
  generationRunner.start({ operation:'verify', project, source:derivation.source,
    mappings:{ junctions:derivation.junctions, portHoles:derivation.portHoles } }, { done(result, error) {
    if (check !== derivationCheck) return;
    derivationCheck = null;
    if (project !== state.project || derivation !== state.derivation) return;
    const verified = verifiedBreadboard(result);
    state.breadboardVerification = verified ? 'Verified against source snapshot' :
      error ? 'Verification unavailable' : 'Does not match source snapshot';
    renderBreadboardStatus();
    if (explicit) toast(verified ? 'Connectivity, physical placement, and access points verified' :
      error ?? result?.issues?.slice(0,3).map(generationIssue).join(' · ') ?? 'Breadboard verification failed', !verified);
  } });
}

function clearGeneration() {
  generationRunner.cancel();
  generationContext = generationPreview = null;
  byId('dialog-content').replaceChildren();
}

function currentGeneration(context) {
  return generationContext === context && dialog.open && library.active === context.key &&
    state.project === context.project && state.draft === context.draft;
}

const optionList = entries => Object.entries(entries).map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
const generationIssues = issues => issues.length ? `<ul class="generation-issues">${issues.slice(0,12).map(issue => `<li>${esc(generationIssue(issue))}</li>`).join('')}</ul>${issues.length > 12 ? `<p>${issues.length - 12} additional issues.</p>` : ''}` : '';

function generationError(message, issues = [], back = true) {
  generationPreview = null;
  showDialog('Generate Breadboard', `<div class="dialog-body"><p class="dialog-error" role="alert">${esc(message)}</p>
    ${generationIssues(issues)}<div class="dialog-buttons">${action('close-dialog','Cancel','','','soft-button')}
    ${back ? action('breadboard-generation-settings','Back','','','solid-button') : ''}</div></div>`);
}

function openGeneration() {
  if (state.mode === 'pcb' && state.draft === null) return generationError('Switch to a logical schematic or open its CDL to generate a breadboard.', [], false);
  if (firmwareDraft) return generationError('The editor is saving firmware changes. Open Generate Breadboard after they are saved.', [], false);
  // A pending logical CDL draft belongs to the source entry, even if it cannot open in the canvas.
  clearTimeout(codeTimer);
  pendingDraft?.abort();
  if (derivationCheck) { cancelDerivationCheck(); renderBreadboardStatus(); }
  generationContext = { key:library.active, project:state.project, draft:state.draft, sourceText:state.draft ?? state.source,
    settings:{ boardType:'', rails:'', mode:'wires', preset:'readable', effort:'balanced' } };
  showGenerationSettings();
}

function showGenerationSettings() {
  const context = generationContext;
  if (!context) return;
  generationPreview = null;
  const { settings } = context;
  formDialog('Generate Breadboard','generate-breadboard',`
    <p>${context.draft === null ? `Current circuit · ${esc(context.project.name)}` : 'Current CDL draft'}</p>
    <div class="generation-fields">
      <label>Breadboard<select name="boardType" required><option value="">Select a board</option>${optionList(Object.fromEntries(generationBoards.map(type => [type, boardTypes[type].name.split(' · ').at(-1)])))}</select></label>
      <label>Power rails<select name="rails"><option value="none">No rails</option>${optionList({ continuous:'Continuous rails', split:'Split rails' })}</select></label>
      <label>Optimization<select name="mode">${optionList(generationModes)}</select></label>
      <label>Layout preset<select name="preset">${optionList(Object.fromEntries(Object.entries(autoCleanPresets).map(([id, preset]) => [id, preset.label])))}</select></label>
      <label>Full optimization effort<select name="effort">${optionList(generationEfforts)}</select></label>
    </div><div id="generation-preflight" aria-live="polite"></div>`, 'Generate preview');
  const form = dialog.querySelector('[data-form="generate-breadboard"]');
  const start = form.querySelector('[type=submit]');
  const status = byId('generation-preflight');
  const { boardType, rails, mode, preset, effort } = form.elements;
  for (const element of [boardType, rails, mode, preset, effort]) element.value = settings[element.name];
  function updateVisibility() {
    const hasRails = Boolean(boardType.value) && defaultRails(boardType.value) !== 'none';
    rails.parentElement.hidden = !hasRails;
    rails.options[0].disabled = hasRails;
    preset.parentElement.hidden = mode.value === 'none';
    effort.parentElement.hidden = mode.value !== 'full';
  }
  function preflight() {
    start.disabled = true;
    context.ready = false;
    status.innerHTML = '<p>Checking source and board requirements…</p>';
    generationRunner.start({ operation:'preflight', source:context.draft ?? context.project,
      options:boardType.value ? { boardType:boardType.value, rails:rails.value } : undefined }, { done(result, error) {
      if (!currentGeneration(context)) {
        if (generationContext === context && dialog.open) generationError('The source changed. Open Generate Breadboard again.', [], false);
        return;
      }
      if (error) { status.innerHTML = `<p class="dialog-error">${esc(error)}</p>`; return; }
      if (!result.ok) {
        status.innerHTML = `<p class="dialog-error">${boardType.value ? 'This source and board cannot proceed.' : 'The source cannot proceed.'}</p>${generationIssues(result.issues)}`;
        return;
      }
      context.ready = Boolean(boardType.value);
      start.disabled = !context.ready;
      status.innerHTML = `<p>${esc(result.name)} · ${result.count} supported component${result.count === 1 ? '' : 's'}. ${context.ready ? 'Preflight passed. Placement and routing still need to be solved.' : 'Choose a board to check its capacity.'}</p>`;
    } });
  }
  form.addEventListener('change', event => {
    if (event.target === boardType) rails.value = defaultRails(boardType.value) ?? '';
    if (event.target === mode && mode.value === 'full') effort.value = 'balanced';
    for (const element of [boardType, rails, mode, preset, effort]) settings[element.name] = element.value;
    updateVisibility();
    if (event.target === boardType || event.target === rails) preflight();
  });
  updateVisibility();
  preflight();
}

function showGenerationPreview(result) {
  const { project, junctions, portHoles, before, final, optimization, warnings } = result;
  const { layouts:[board], points } = boardIndex(project);
  const drawing = draw(project,{mode:'breadboard',transform:{x:0,y:0,scale:1},labels:state.labels})
    .replaceAll('id="scene-', 'id="generation-preview-').replaceAll('url(#scene-', 'url(#generation-preview-');
  const access = [...Object.entries(portHoles).map(([name, hole]) => ['Port', name, hole]),
    ...Object.entries(junctions).map(([name, hole]) => ['Junction', name, hole])];
  const markers = access.map(([kind, name, id]) => {
    const hole = points.get(id);
    return `<circle cx="${hole.x}" cy="${hole.y}" r="7" fill="none" stroke="${kind === 'Port' ? '#bef78d' : '#aab8ff'}" stroke-width="2"><title>${esc(`${kind} ${name} at ${id}`)}</title></circle>`;
  }).join('');
  const rows = [['Jumpers','jumperCount'], ['Wire crossings','crossings'], ['Overlapping segments','overlaps'],
    ['Component-body intersections','bodyHits'], ['Wire length','length'], ['Occupied area','occupiedArea']].map(([label,key]) =>
    `<tr><th scope="row">${label}</th>${before ? `<td>${number(before[key])}</td>` : ''}<td>${number(final[key])}</td></tr>`).join('');
  const fallback = { 'no-improvement':'the optimizer found no usable improvement', 'time-budget':'the optimization time budget expired',
    'search-limit':'the optimization search limit was reached', 'physical-validation':'the proposed changes failed physical validation',
    'logical-validation':'the proposed changes failed electrical validation', 'protected-access':'the proposed changes could not preserve access points',
    'engine-rejected':'the optimizer rejected its proposal', 'regression-limit':'the proposed changes exceeded layout regression limits' };
  const outcome = !optimization ? 'Generate Only completed.' : optimization.status === 'accepted' ?
    `${generationModes[optimization.selectedMode]} improved the generated layout.` :
    `Using the verified generated layout because ${fallback[optimization.reason] ?? 'the optimization could not be accepted'}.`;
  let left = board.x, top = board.y, right = left + board.width, bottom = top + board.height;
  for (const wire of project.wires) for (const { x, y } of wire.points) {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  const viewBox = `${left - 12} ${top - 12} ${right - left + 24} ${bottom - top + 24}`;
  showDialog('Breadboard preview',`<div class="dialog-body generation-preview">
    <svg class="proposal-preview" viewBox="${viewBox}" role="img" aria-label="Verified generated breadboard">${drawing}${markers}</svg>
    <p class="generation-verified">Electrical connectivity, physical placement, and access mappings verified.</p>
    <p>${esc(outcome)} Apply saves a separate editable project.</p>
    <table class="truth-table cleanup-metrics"><thead><tr><th scope="col">Measurement</th>${before ? '<th scope="col">Generated</th>' : ''}<th scope="col">Final</th></tr></thead><tbody>${rows}</tbody></table>
    <details ${access.length && access.length <= 5 ? 'open' : ''}><summary>Access points (${access.length})</summary>
      ${access.length ? `<ul class="generation-issues">${access.slice(0,150).map(([kind, name, hole]) => `<li>${kind} <code>${esc(name)}</code> at <code>${esc(hole)}</code></li>`).join('')}</ul>` : '<p>No external ports or protected junctions.</p>'}
      ${access.length > 150 ? `<p>${access.length - 150} additional mappings are retained in Project JSON.</p>` : ''}</details>
    <details><summary>Electrical rule check messages (${result.warningCount})</summary>
      ${warnings.length ? `<ul class="generation-issues">${warnings.map(({ message }) => `<li>${esc(message)}</li>`).join('')}</ul>` : '<p>No warnings.</p>'}
      ${result.warningCount > warnings.length ? '<p>Open Checks in the editor to see the full report.</p>' : ''}</details>
    <div class="dialog-buttons">${action('breadboard-generation-settings','Back','','','soft-button')}${action('close-dialog','Cancel','','','soft-button')}
      ${action('apply-generated-breadboard','Apply','check','','solid-button')}</div></div>`);
}

function startBreadboardGeneration(data) {
  const context = generationContext;
  if (!context?.ready || !currentGeneration(context)) return;
  const settings = generationSettings(data);
  showDialog('Generate Breadboard',`<div class="dialog-body"><p id="generation-phase" role="status">Starting the breadboard worker…</p>
    <div class="dialog-buttons">${action('cancel-breadboard-generation','Cancel','','','soft-button')}</div></div>`);
  generationRunner.start({operation:'generate',source:context.draft ?? context.project,options:settings}, {
    onPhase(phase) { if (currentGeneration(context)) byId('generation-phase').textContent = generationPhases[phase]; },
    done(result, error) {
      if (!dialog.open || generationContext !== context) return;
      if (!currentGeneration(context)) return generationError('The source changed. Open Generate Breadboard again.', [], false);
      if (error) return generationError(error);
      if (!result?.ok || !verifiedBreadboard(result.validation)) {
        const messages = { 'search-budget-exhausted':'The bounded search could not find a layout. You can try a larger board or simplify the circuit.',
          infeasible:'The selected board cannot meet this circuit’s requirements.', 'internal-validation-failure':'The generated layout failed independent validation. No layout can be applied.',
          cancelled:'Breadboard generation cancelled.' };
        return generationError(messages[result?.status] ?? 'Breadboard generation could not finish.', result?.issues);
      }
      try {
        showGenerationPreview(result);
        generationPreview = { result, settings, context };
      } catch (error) { generationError(`The verified layout could not be drawn. ${error.message}`); }
    }
  });
}

async function applyGeneratedBreadboard(button) {
  const preview = generationPreview;
  if (!preview) return;
  const { result, context, settings } = preview;
  if (!currentGeneration(context)) return generationError('The source changed. Open Generate Breadboard again.', [], false);
  button.disabled = true;
  try {
    const revision = await sourceRevision(context.sourceText);
    if (generationPreview !== preview || !dialog.open) return;
    if (!currentGeneration(context)) return generationError('The source changed. Open Generate Breadboard again.', [], false);
    const breadboardDerivation = readBreadboardDerivation({ version:1, source:result.logicalSource, sourceId:context.key,
      sourceRevision:revision, settings, junctions:result.junctions, portHoles:result.portHoles });
    if (!breadboardDerivation) return generationError('The source or access mappings could not be saved.');
    const suffix = ' · Breadboard';
    const project = { ...result.project, name:result.project.name.slice(0,120 - suffix.length) + suffix, breadboardDerivation };
    closeDialog();
    openProject(crypto.randomUUID(),project,undefined,true);
    fit();
    const unsaved = byId('save-state').classList.contains('error');
    toast(unsaved ? 'Breadboard opened. Export Project JSON to save it outside browser storage.' :
      'Breadboard saved as a separate project', unsaved);
  } catch (error) { if (generationPreview === preview) generationError(`Unable to save the breadboard. ${error.message}`); }
}

function autoCleanSettings() {
  if(state.mode==='pcb')return;
  const boards=state.mode==='breadboard'?boardIndex(state.project).layouts:[];
  const canArrange=boards.some(layout=>!layout.grid);
  const disabled=boards.length&&!canArrange?'disabled':'';
  cleanupPreview=null;
  formDialog('Auto Clean','auto-clean',`<label>Mode<select name="mode">
    <option value="wires">Wires Only</option>
    <option value="arrange" ${disabled}>Arrange Components</option>
    <option value="full" ${disabled}>Full Auto Clean</option></select></label>
    ${canArrange?'<p>Arrange and Full can move supported, fully seated parts on their own breadboard, including TO-92 transistors, potentiometers, four-pin tactile switches, and DIP-8, DIP-14, and DIP-16 ICs. Locked, unsupported, and off-board parts stay fixed.</p>':
      boards.length?'<p>Perfboard and stripboard support Wires Only.</p>':''}
    ${canArrange?`<label id="cleanup-effort" hidden>Optimization effort<select name="effort" disabled>
      <option value="quick">Quick</option><option value="balanced" selected>Balanced</option><option value="deep">Deep</option>
    </select></label>`:''}
    <label>Optimization preset<select name="preset">
      ${Object.entries(autoCleanPresets).map(([key,{label}])=>`<option value="${key}">${label}</option>`).join('')}
    </select></label>
    <label class="cleanup-checkbox"><input name="colors" type="checkbox"> Standardize power, ground, and signal colors</label>
    <details class="cleanup-conventions"><summary>Layout conventions</summary>
      ${cleanupSwitches.map(([name,label])=>`<label class="cleanup-checkbox"><input name="${name}" type="checkbox" checked> ${label}</label>`).join('')}
      <div class="cleanup-spacing">
        <label>Component gap<input name="spacing" type="number" min="0" max="100" placeholder="22"></label>
        <label>Parallel wire gap<input name="parallelSpacing" type="number" min="0" max="30" placeholder="9"></label>
        <label>Body clearance<input name="bodyClearance" type="number" min="0" max="30" placeholder="6"></label>
        <label>Maximum part movement<input name="maxDisplacement" type="number" min="5" max="1500" placeholder="Auto"></label>
      </div>
      <p>Gaps are in workspace units. Zero disables the preference.</p>
    </details>
    <details class="cleanup-conventions"><summary>Advanced scoring</summary>
      <p>Blank fields use the selected preset. Higher weights give a measurement more influence. Zero disables its score.</p>
      <div class="cleanup-spacing">
        ${cleanupMetrics.map(([key,label])=>`<label>${label} weight<input name="weight-${key}" type="number" min="0" max="10000" step="any"></label>`).join('')}
      </div>
      <p>Set the maximum allowed increase relative to the original layout. Zero is a strict cap.</p>
      <div class="cleanup-spacing">
        ${cleanupThresholds.map(key=>`<label>${autoCleanObjectiveLabels[key]} increase (%)<input name="threshold-${key}" type="number" min="0" max="100" step="any"></label>`).join('')}
      </div>
    </details>`,'Preview');
  const form=dialog.querySelector('form[data-form="auto-clean"]');
  if(form) {
    const updateDefaults=()=>{
      const {weights,thresholds}=autoCleanPresets[form.elements.preset.value];
      for(const [key] of cleanupMetrics)form.elements.namedItem('weight-'+key).placeholder=weights[key]??autoCleanWeights[key];
      for(const key of cleanupThresholds)form.elements.namedItem('threshold-'+key).placeholder=thresholds[key];
    };
    form.elements.preset.addEventListener('change',updateDefaults);
    updateDefaults();
    if(canArrange) {
      const effort=form.elements.effort,mode=form.elements.mode;
      const updateEffort=()=>{
        effort.disabled=mode.value==='wires';
        effort.closest('label').hidden=effort.disabled;
      };
      mode.addEventListener('change',updateEffort);
      updateEffort();
    }
  }
}

function stopAutoClean() {
  if(!cleanupTask)return;
  cleanupTask.worker.terminate();
  clearTimeout(cleanupTask.timer);
  cleanupTask=null;
}

function cleanupError(message) {
  showDialog('Auto Clean',`<div class="dialog-body"><p class="dialog-error" role="alert">${esc(message)}</p><div class="dialog-buttons">
    ${action('close-dialog','Cancel')}${action('auto-clean','Back','','','solid-button')}</div></div>`);
}

function showCleanPreview(result,task) {
  if(!result.before)return cleanupError(result.reason);
  if(result.physical&&result.changed&&!result.verified)return cleanupError('This physical layout did not pass validation.');
  cleanupPreview={result,base:task.base,view:task.view};
  const metrics=[['Crossings','crossings'],['Wire length','length'],['Bends','bends'],['Overlapping segments','overlaps'],
    ['Routes over bodies','bodyHits'],['Component collisions','collisions'],['Alignment penalty','alignment'],
    ['Component displacement','displacement'],...(result.physical?
      [['Occupied breadboard area','occupiedArea'],['Jumpers','jumperCount'],['Functional grouping penalty','groupSpread'],
        ['Component spacing penalty','spacing'],...(result.before.repetition||result.after.repetition?[['Repeated layout difference','repetition']]:[])]:
      [['Component footprint','footprint']]),['Layout score','score']];
  const coordinated=result.search?.coordinated;
  const transactions=coordinated?Object.values(coordinated.operations).reduce((sum,count)=>sum+count,0):0;
  const rows=metrics.map(([label,key])=>`<tr><th scope="row">${label}</th><td>${Math.round(result.before[key]*10)/10}</td><td>${Math.round(result.after[key]*10)/10}</td></tr>`).join('');
  const scene=draw(result.project,{mode:task.view,positions:task.view==='schematic'?result.project.schematic:undefined,transform:{x:0,y:0,scale:1},labels:state.labels})
    .replaceAll('id="scene-','id="clean-preview-').replaceAll('url(#scene-','url(#clean-preview-');
  showDialog('Auto Clean preview',`<div class="dialog-body">
    <div inert><svg class="proposal-preview" viewBox="${result.bounds.join(' ')}" role="img" aria-label="Cleaned circuit layout">${scene}</svg></div>
    <p>Electrical connectivity verified · ${Math.round(result.elapsedMs)} ms${result.kept?` · ${result.kept} existing wire paths kept`:''}</p>
    ${result.physical?`<p>${result.moved} of ${result.movable} eligible components moved. ${result.stationary} locked, external, or unsupported components kept in place.</p>`:''}
    ${transactions?`<p>${transactions} coordinated ${transactions===1?'move':'moves'} verified, including ${coordinated.swaps.accepted} ${coordinated.swaps.accepted===1?'swap':'swaps'}.</p>`:''}
    <table class="truth-table cleanup-metrics"><thead><tr><th scope="col">Measurement</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>${rows}</tbody></table>
    ${result.reason?`<p>${esc(result.reason)}</p>`:''}
    <div class="dialog-buttons">${action('auto-clean','Back')}${action('close-dialog','Cancel')}
    ${action('apply-auto-clean','Apply','check','','solid-button',result.changed?'':'disabled')}</div></div>`);
}

function startAutoClean(data) {
  if(typeof Worker!=='function')throw new Error('Auto Clean requires a browser with Web Workers.');
  stopAutoClean();
  const worker=new Worker('/web/auto-clean-worker.mjs',{type:'module'});
  const task={worker,base:state.project,view:state.mode};
  cleanupTask=task;
  showDialog('Auto Clean',`<div class="dialog-body"><p role="status">Calculating a clean layout…</p>
    <div class="dialog-buttons">${action('close-dialog','Cancel')}</div></div>`);
  const finish=(result,error)=>{
    if(cleanupTask!==task)return;
    stopAutoClean();
    if(!dialog.open)return;
    if(error)cleanupError(error);
    else if(state.project!==task.base||state.mode!==task.view)cleanupError('The circuit changed during optimization. Preview the current circuit again.');
    else {
      try { showCleanPreview(result,task); }
      catch(error) { cleanupError(error.message); }
    }
  };
  task.timer=setTimeout(()=>finish(null,'Auto Clean reached its time limit. Try Wires Only or a smaller circuit.'),6000);
  worker.onmessage=({data:response})=>finish(response.result,response.error);
  worker.onerror=()=>finish(null,'The layout worker could not finish. Try opening a new preview.');
  const conventions=Object.fromEntries(cleanupSwitches.map(([key])=>[key,data[key]==='on']));
  for(const key of ['spacing','parallelSpacing','bodyClearance','maxDisplacement'])if(data[key]!=='')conventions[key]=Number(data[key]);
  const overrides=(keys,prefix)=>Object.fromEntries(keys.filter(key=>data[prefix+key]).map(key=>[key,Number(data[prefix+key])]));
  const weights=overrides(cleanupMetrics.map(([key])=>key),'weight-');
  const thresholds=overrides(cleanupThresholds,'threshold-');
  worker.postMessage({project:task.base,options:{view:task.view,mode:data.mode,standardColors:data.colors==='on',
    preset:data.preset,effort:data.effort,weights,thresholds,conventions}});
}

function projectMenu(element) {
  showMenu(element,menuItem('New project','plus','new-project')+menuItem('Open saved project','folder','saved-projects')+menuItem('Start from template','layers','templates')+menuItem('Import JSON, CDL, or PCB file','upload','import')+'<div class="menu-rule"></div>'+menuItem('Rename project','filecode','rename')+menuItem('Generate Breadboard','breadboard','generate-breadboard')+menuItem('Toggle breadboard','breadboard','toggle-board')+menuItem('Arrange components','grid','arrange')+menuItem('Analysis settings','settings','analysis-setup'));
}

function exportMenu(element) {
  showMenu(element,'<div class="menu-label">Project</div>'+menuItem('Project JSON','download','download','json')+menuItem('Circuit description (CDL)','code','download','cdl')+menuItem('Bill of materials','list','download','bom')+menuItem('SPICE netlist','schematic','download','spice')+menuItem('Gerber and drill archive','pcb','download','gerber')+menuItem('KiCad PCB','pcb','download','kicad')+'<div class="menu-rule"></div><div class="menu-label">Simulation</div>'+menuItem('Results CSV','wave','results-csv','',state.simulation?'':'disabled')+menuItem('Results JSON','code','results-json','',state.simulation?'':'disabled'),'right');
}

function download(file,content,type='text/plain') {
  if (desktop) return desktop.exportFile(file,content).then(saved => { if (saved) toast(`Exported ${file}`); });
  const url=URL.createObjectURL(new Blob([content],{type}));
  const link=document.createElement('a');
  link.href=url; link.download=file; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  toast(`Exported ${file}`);
}

function exportFile(value) {
  const project=state.project,name=cleanName(project.name);
  if(value==='json')return download(`${name}.ohm.json`,JSON.stringify(state.derivation ? {...project,breadboardDerivation:state.derivation} : project,null,2)+'\n','application/json');
  if(value==='cdl')return download(`${name}.cdl`,state.source);
  if(value==='bom')return download(`${name}-bom.csv`,bom(project),'text/csv');
  if(value==='spice')return download(`${name}.cir`,spice(project));
  if(value==='gerber')return download(`${name}-fabrication.zip`,zipFiles(gerbers(project)),'application/zip');
  if(value==='kicad')return download(`${name}.kicad_pcb`,toKiCad(project));
}

function showTemplates() {
  showDialog('Circuit templates',`<div class="dialog-body">${Object.entries(templates).map(([key,item])=>`<button class="template-card" data-action="open-template" data-value="${key}">${icon('schematic')}<span><strong>${esc(item.name)}</strong>${esc(item.description)}</span></button>`).join('')}</div>`);
}

function showSaved() {
  const records=Object.entries(library.records).sort(([,a],[,b])=>b.edited.localeCompare(a.edited));
  showDialog('Saved projects',`<div class="dialog-body">${records.map(([key,item])=>`<button class="template-card" data-action="open-saved" data-value="${esc(key)}">${icon('folder')}<span><strong>${esc(item.project.name)}</strong>${key===library.active?'Current project':`${item.project.parts.length} components · ${new Date(item.edited).toLocaleDateString()}`}</span></button>`).join('')}</div>`);
}

function analysisDialog() {
  const {duration,step,adaptive}=state.project.simulation;
  const modeNames={transient:'Transient',dc:'DC operating point',ac:'AC sweep'};
  const strategyNames={auto:'Automatic',true:'Adaptive',false:'Fixed steps with scheduled events'};
  const selectable=(name,label,choices,current)=>`<label>${label}<select name="${name}">${Object.entries(choices).map(([key,value])=>`<option value="${key}" ${current===key?'selected':''}>${value}</option>`).join('')}</select></label>`;
  const transient=[inputField('duration','Preview duration (seconds)',duration,'type="number" step="any" min="0.000000001" max="10000"'),
    inputField('step','Sample interval (seconds)',step,'type="number" step="any" min="0.000000001"'),
    selectable('strategy','Integration steps',strategyNames,adaptive===undefined?'auto':String(adaptive))].join('');
  const sweep=[inputField('from','Start (Hz)',state.sweep.from,'type="number" step="any" min="0.001"'),
    inputField('to','End (Hz)',state.sweep.to,'type="number" step="any" min="0.001"'),
    inputField('samples','Logarithmic points',state.sweep.samples,'type="number" min="2" max="1000"')].join('');
  formDialog('Simulation settings','analysis',selectable('mode','Analysis',modeNames,state.analysis)+
    `<div data-analysis-fields="transient" ${state.analysis==='transient'?'':'hidden'}>${transient}</div><div data-analysis-fields="ac" ${state.analysis==='ac'?'':'hidden'}>${sweep}</div>`,'Apply settings');
}

function showCustomEditor(key='') {
  const model=state.project.custom[key]??{name:'',prefix:'U',model:'visual',pins:[]};
  const modes={visual:'Layout only',resistive:'Two-pin resistor',digital:'Digital truth table',spice:'SPICE diode or BJT'};
  const sizes={...{shape:'rectangle',color:'#35435a',width:66,height:38},...model.appearance};
  const pinText=model.pins.map(pin=>[pin.id,pin.name,pin.number,pin.x,pin.y,pin.role??'passive'].join(', ')).join('\n');
  const pads=model.footprintData?.map(pad=>[pad.x,pad.y,pad.diameter,pad.drill].join(', ')).join('\n')??'';
  const input=(name,label,value,extra='')=>inputField(name,label,value,extra);
  const area=(name,label,value,placeholder='',rows=4)=>`<label>${label}<textarea name="${name}" placeholder="${esc(placeholder)}" rows="${rows}">${esc(value)}</textarea></label>`;
  const options=(values,current)=>values.map(value=>`<option ${value===current?'selected':''}>${value}</option>`).join('');
  const logic=model.logic??{family:'HC',supply:{positive:'vcc',negative:'gnd',min:2,max:6},rows:[]};
  const body=`<input type="hidden" name="original" value="${esc(key)}"><div class="custom-fields">${input('type','Type identifier',key||'custom_part',`required ${key?'readonly':''}`)}${input('name','Display name',model.name,'required')}${input('prefix','Reference prefix',model.prefix,'required')}${input('package','Package',model.package??'')}</div>${input('datasheet','Datasheet URL',model.datasheet??'','type="url"')}<label>Behavior <select name="behavior">${Object.entries(modes).map(([id,name])=>`<option value="${id}" ${id===model.model?'selected':''}>${name}</option>`).join('')}</select></label>${area('pins','Pins · ID, label, number, X, Y, role',pinText,'a, Input, 1, -38, 0, input')}<div class="custom-fields">${input('width','Artwork width',sizes.width,'type="number" min="8" max="400"')}${input('height','Artwork height',sizes.height,'type="number" min="8" max="400"')}<label>Shape<select name="shape">${options(['rectangle','circle'],sizes.shape)}</select></label>${input('color','Body color',sizes.color,'type="color"')}</div>${area('pads','PCB pads in pin order · X, Y, diameter, drill (mm)',pads,'0, 0, 1.7, 0.8')}
  <div data-custom-fields="resistive" ${model.model==='resistive'?'':'hidden'}>${input('resistance','Resistance',model.resistance??330)}</div>
  <div data-custom-fields="digital" ${model.model==='digital'?'':'hidden'}><div class="custom-fields"><label>Logic family<select name="family">${options(['TTL','LS','HC','HCT','CMOS'],logic.family)}</select></label>${input('positive','Power pin ID',logic.supply.positive)}${input('negative','Ground pin ID',logic.supply.negative)}${input('min','Minimum supply (V)',logic.supply.min,'type="number" step="any"')}${input('max','Maximum supply (V)',logic.supply.max,'type="number" step="any"')}</div>${area('truth','Truth-table rows',logic.rows.length?JSON.stringify(logic.rows,null,2):'','[{"if":{"a":0},"then":{"y":1}}]')}</div>
  <div data-custom-fields="spice" ${model.model==='spice'?'':'hidden'}><p>Paste a diode, NPN, or PNP .MODEL. Leave pins empty to use the default diode or transistor pinout.</p>${area('spice','SPICE .MODEL statement',model.device?`.MODEL ${model.device.name} ${model.device.type} (IS=${model.device.is} N=${model.device.n} RS=${model.device.rs} BF=${model.device.bf})`:'','.MODEL Example D (IS=1e-14 N=1.9 RS=1.2)')}</div>`;
  formDialog(key?'Edit custom component':'Create custom component','custom-editor',body,'Save component');
}

function saveCustomComponent(data) {
  const key=data.type.trim();
  if(!/^[A-Za-z][\w-]{0,47}$/.test(key)||['constructor','prototype'].includes(key)||(!data.original&&definition(state.project,key)))throw new Error('Use a new component type identifier');
  const lines=text=>text.split(/\r?\n/).filter(line=>line.trim()).map(line=>line.split(',').map(cell=>cell.trim()));
  const device=data.behavior==='spice'?importSpiceModel(data.spice):undefined;
  const fallback=device?(device.type==='D'?'anode, Anode, 1, -38, 0, passive\ncathode, Cathode, 2, 38, 0, passive':'e, Emitter, 1, -19, 19, passive\nb, Base, 2, 0, 19, passive\nc, Collector, 3, 19, 19, passive'):'';
  const pins=lines(data.pins.trim()||fallback).map(([id,name,number,x,y,role])=>({id,name,number:Number(number),x:Number(x),y:Number(y),role:role||'passive'}));
  const footprintData=lines(data.pads).map(([x,y,diameter,drill])=>({x:Number(x),y:Number(y),diameter:Number(diameter),drill:Number(drill)}));
  const model={name:data.name.trim(),prefix:data.prefix.trim(),model:data.behavior,pins,appearance:{shape:data.shape,color:data.color,width:Number(data.width),height:Number(data.height)}};
  if(data.datasheet.trim())model.datasheet=data.datasheet.trim();
  if(data.package.trim())model.package=data.package.trim();
  if(footprintData.length){model.footprint='Custom';model.footprintData=footprintData;}
  if(device)model.device=device;
  if(data.behavior==='resistive')model.resistance=engineeringValue(data.resistance,'Ω');
  if(data.behavior==='digital')model.logic={family:data.family,supply:{positive:data.positive,negative:data.negative,min:Number(data.min),max:Number(data.max)},rows:JSON.parse(data.truth)};
  commit(project=>{
    for(const part of project.parts.filter(item=>item.type===key))part.props={};
    project.custom[key]=model;
  });
  state.libTab='components';state.category='Custom';state.search='';byId('component-search').value='';renderTabs();libraryPanel(state.project,state.category,state.search);
}

function toggleBoard() {
  commit(project=>{
    if(!project.board){project.board=true;return;}
    const nets=buildNets(project);
    const legacy=endpoint=>endpoint?.startsWith('@')&&!endpoint.includes('.');
    project.wires=project.wires.filter(wire=>!legacy(wire.a)&&!legacy(wire.b));
    for(const net of nets.nets.filter(net=>net.members.some(legacy)))for(let i=1;i<net.pins.length;i++)newWire(project,net.pins[0],net.pins[i],net.index===0?'blue':'green');
    const pin = name => legacy(name)?nets.pinNet.get(name)?.pins[0]:name;
    project.probes=project.probes.flatMap(probe=>pin(probe.a)&&(!probe.b||pin(probe.b))?[{name:probe.name,a:pin(probe.a),...(probe.b?{b:pin(probe.b)}:{})}]:[]);
    project.ports=project.ports.flatMap(port=>pin(port.pin)?[{...port,pin:pin(port.pin)}]:[]);
    project.labels=project.labels.flatMap(label=>pin(label.pin)?[{...label,pin:pin(label.pin)}]:[]);
    project.assertions=project.assertions.flatMap(check=>check.kind==='pin'?pin(check.target)?[{...check,target:pin(check.target)}]:[]:[check]);
    removeEndpoints(project,legacy);
    project.board=false;
  });
}

function arrange() {
  commit(project=>{
    const layout=connectedPlacement(project);
    for (const part of project.parts) {
      const point=layout[part.id];
      if(state.mode==='schematic') project.schematic[part.id]=point;
      else if(!definition(project,part.type).pins.some(pin=>topology.touching.has(`${part.id}.${pin.id}`))) {
        if(boardIndex(project).layouts.length)point.y+=410;
        Object.assign(part,point);
      }
    }
  });
  fit();
  toast('Component positions updated');
}

function highlightNet(id) {
  const net=topology.nets.find(item=>item.id===id||item.labels?.includes(id));
  if(!net)return;
  state.highlight=state.highlight===net.id?'':net.id;
  renderCanvas();renderInspector();
}

function groupSelection(name) {
  const members=state.selectedParts;
  if(members.length<2)throw new Error('Shift-click at least two components to group them');
  commit(project=>{
    if(Object.hasOwn(project.groups,name))throw new Error('A group with that name already exists');
    for(const [id,group] of Object.entries(project.groups)) {
      project.groups[id]=group.filter(part=>!members.includes(part));
      if(project.groups[id].length<2)delete project.groups[id];
    }
    project.groups[name]=members.slice();
  });
}

function splitWire(data) {
  const {wire,point}=JSON.parse(data);
  commit(project=>{
    const original=project.wires.find(item=>item.id===wire);
    const path=[endpointPoint(project,original.a),...original.points,endpointPoint(project,original.b)];
    let position, best=Infinity;
    for(let i=0;i<path.length-1;i++) {
      const a=path[i],b=path[i+1],dx=b.x-a.x,dy=b.y-a.y;
      const t=Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy||1)));
      const at={x:a.x+t*dx,y:a.y+t*dy};
      const distance=Math.hypot(at.x-point.x,at.y-point.y);
      if(distance<best){best=distance;position={i,at};}
    }
    const junction=addJunction(project,position.at), bid=`&${junction.id}`;
    const second=newWire(project,bid,original.b,original.color,original.points.slice(position.i));
    if(original.kind)second.kind=original.kind;
    original.b=bid;
    original.points=original.points.slice(0,position.i);
    state.selection={kind:'junction',id:junction.id};
  });
}

function showBoardReport() {
  const check=drc(state.project);
  const geometry=pcbGeometry(state.project);
  const assignments=state.project.parts.filter(part=>part.type!=='ground'&&!geometry.parts.some(item=>item.part.id===part.id));
  showDialog('PCB design rule check',`<div class="dialog-body"><p>${check.pads} pads · ${check.routed} routed traces · ${check.vias??0} vias · ${check.unrouted} unrouted connections</p>${check.errors.length?`<ul class="inspector-console">${check.errors.slice(0,100).map(error=>`<li>${esc(error)}</li>`).join('')}</ul>`:'<p>No design rule issues detected by the local checks.</p>'}${assignments.map(part=>action('assign-footprint',`Assign footprint to ${part.id}`,'pcb',part.id,'soft-button action-wide')).join('')}</div>`);
}

const mm='type="number" step="any" required';
const sideOptions=side=>`<label>Copper side<select name="layer"><option ${side==='front'?'selected':''}>front</option><option ${side==='back'?'selected':''}>back</option></select></label>`;

function editPCBSettings() {
  const labels={clearance:'Copper clearance',edge:'Board edge clearance',traceWidth:'Default trace width',padDiameter:'Default through-hole pad diameter',drill:'Default through-hole drill',viaDiameter:'Via diameter',viaDrill:'Via drill'};
  formDialog('PCB rules and sizes','pcb-rules',Object.entries(labels).map(([key,label])=>inputField(key,`${label} (mm)`,state.project.pcb.rules[key],mm)).join(''),'Apply rules');
}

function addCopperDialog() {
  const geometry=pcbGeometry(state.project,{zones:false});
  const nets=new Map();
  for(const pad of geometry.pads.values())if(!nets.has(pad.net))nets.set(pad.net,pad.name);
  if(!nets.size){toast('Assign a footprint before adding a copper pour.',true);return;}
  const net=`<label>Net<select name="anchor">${[...nets].map(([name,pad])=>`<option value="${esc(pad)}" ${name==='GND'?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
  formDialog('Add copper pour','pcb-zone',net+sideOptions(state.pcbLayer)+`<div class="custom-fields">${inputField('x','X (mm)',.5,mm)}${inputField('y','Y (mm)',.5,mm)}${inputField('width','Width (mm)',geometry.width-1,mm)}${inputField('height','Height (mm)',geometry.height-1,mm)}</div>`,'Pour copper');
}

async function agentRequest(path,method='GET',data) {
  if (desktop) return desktop.workspaceRequest(path,method,data);
  if (!workspaceToken) throw new Error('Open the private owner link from the Ohmwork server terminal');
  const token=workspaceToken;
  const headers={Authorization:`Bearer ${token}`,...(data?{'Content-Type':'application/json'}:{})};
  const response=await fetch(`/api/${path}`,{method,headers,body:data?JSON.stringify(data):undefined,cache:'no-store',redirect:'error'});
  if (response.status===401 && token===workspaceToken) {
    workspaceToken='';
    state.agentPaired=false;
    try { sessionStorage.removeItem(workspaceTokenKey); } catch { /* Storage can be disabled. */ }
    throw new Error('Workspace access expired. Open the current private owner link from the server terminal.');
  }
  const value=await response.json();
  if(!response.ok)throw new Error(value.error||`Agent API returned HTTP ${response.status}`);
  return value;
}

async function refreshAgent() {
  if (!(desktop ? state.agentPaired : workspaceToken)) return;
  const poll = desktopWorkspaceTimer;
  try {
    const result=await agentRequest('workspace');
    if (desktop && desktopWorkspaceTimer !== poll) return;
    const changed=state.agentOnline!==true||state.proposal?.id!==result.proposal?.id;
    state.agentOnline=true;
    state.revision=result.revision;
    state.proposal=result.proposal;
    if(changed && state.inspectorTab==='agent')renderInspector();
  } catch {
    if (desktop && desktopWorkspaceTimer !== poll) return;
    const changed=state.agentOnline||!state.agentPaired;
    state.agentOnline=false;
    state.proposal=null;
    state.revision=null;
    if(changed&&state.inspectorTab==='agent')renderInspector();
  }
  byId('agent-indicator').hidden=!(state.localProposal||state.proposal);
}

async function publish() {
  flushFirmware();
  const result=await agentRequest('workspace','PUT',{project:state.project,revision:state.revision});
  state.revision=result.revision;
  state.proposal=result.proposal;
  toast('Current circuit shared on the local API');
  await refreshAgent();
}

function reviewProposal() {
  const proposal=state.localProposal??state.proposal;
  if(!proposal)return;
  const diff=projectDiff(state.project,proposal.project);
  const changes=['parts','wires'].flatMap(group=>Object.entries(diff[group]).map(([kind,list])=>[`${kind} ${group}`,list.map(item=>item.id).join(', ')])).filter(([,list])=>list);
  if(diff.settings.length)changes.push(['Changed settings',diff.settings.join(', ')]);
  const mode=proposal.project.board?'breadboard':'schematic';
  const preview=draw(proposal.project,{mode,positions:mode==='schematic'?proposal.project.schematic:undefined,transform:{x:0,y:0,scale:1},labels:state.labels}).replaceAll('id="scene-','id="proposal-').replaceAll('url(#scene-','url(#proposal-');
  showDialog('Review proposed changes',`<div class="dialog-body"><p><strong>${esc(proposal.title)}</strong></p><svg class="proposal-preview" viewBox="0 45 900 397" role="img" aria-label="Proposed circuit diagram" inert>${preview}</svg><ul class="inspector-console">${changes.length?changes.map(([title,list])=>`<li><strong>${esc(title)}</strong><br>${esc(list)}</li>`).join(''):'<li>The proposed project matches the current circuit.</li>'}</ul><details><summary>Preview circuit description</summary><pre style="white-space:pre-wrap;font:11px var(--mono);color:#becfdf">${esc(toCDL(proposal.project))}</pre></details><div class="dialog-buttons">${action('reject-proposal','Dismiss','','','soft-button')}${action('apply-proposal','Apply changes','check','','solid-button')}</div></div>`);
}

async function resolveProposal(accept) {
  const proposal=state.localProposal??state.proposal;
  if(!proposal)return;
  const project=accept?validateProject(proposal.project):null;
  if (!state.localProposal) {
    const result=await agentRequest('proposal','DELETE',{id:proposal.id,accept});
    state.revision=result.revision;
    state.proposal=null;
  } else state.localProposal=null;
  if(accept){state.selection=null;setProject(project);toast('Applied proposal. Use Undo to revert.');}else{render();toast('Proposal dismissed');}
  closeDialog();
}

async function copyAgentInstructions() {
  const connection = desktop ? await desktop.workspaceConnection() : null;
  const instructions=`Use Ohmwork at ${connection?.url ?? location.origin}.\n${connection ?
    `Set OHMWORK_URL to ${connection.url} and OHMWORK_TOKEN to ${connection.agentToken}.\nFor MCP, run "${connection.nodePath}" "${connection.mcpPath}".` :
    'Set OHMWORK_TOKEN to the agent token from the Ohmwork server terminal. Run node tools/mcp.mjs for the stdio server.'}\nSend the agent token as an Authorization: Bearer header for workspace requests.\nGET /api/workspace to read the published project and revision.\nPOST /api/simulate with { project, options: { mode: "transient" } } for structured results.\nPOST /api/proposal with { title, revision, project } to preview your changes in the editor.\nGET /api/catalog for configurable component models. See README.md for the CDL grammar and exports.`;
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(instructions);
      toast('Agent instructions copied');
      return;
    }
  } catch { /* The WebView can deny clipboard access. Offer selectable instructions. */ }
  showDialog('Agent instructions',`<div class="dialog-body"><textarea aria-label="Agent instructions" readonly>${esc(instructions)}</textarea></div>`);
}

async function toggleDesktopWorkspace() {
  if (!desktop || state.workspaceBusy) return;
  state.workspaceBusy = true;
  renderInspector();
  try {
    if (state.agentPaired) {
      clearInterval(desktopWorkspaceTimer);
      desktopWorkspaceTimer = undefined;
      state.agentPaired = state.agentOnline = false;
      state.revision = state.proposal = null;
      await desktop.stopWorkspace();
      byId('agent-indicator').hidden = !state.localProposal;
    } else {
      await desktop.startWorkspace();
      state.agentPaired = true;
      desktopWorkspaceTimer = setInterval(refreshAgent,4000);
      await refreshAgent();
    }
  } finally {
    state.workspaceBusy = false;
    renderInspector();
  }
}
function handleAction(button) {
  const {action:name,value}=button.dataset;
  const fromMenu=popover.contains(button);
  if(fromMenu)hideMenu();
  if(name==='projects')projectMenu(button);
  else if(name==='boards')showMenu(button,Object.entries(boardTypes).map(([id,type])=>menuItem(type.name,'breadboard','board-place',id)).join('')+'<div class="menu-rule"></div>'+menuItem('Toggle original breadboard','breadboard','toggle-board')+menuItem('Place a junction','plus','tool','junction'));
  else if(name==='board-place'){tool('select');state.boardPlacement=value;renderCanvasControls();}
  else if(name==='export')exportMenu(button);
  else if(name==='categories')showMenu(button,categories.map(category=>menuItem(category,'layers','category',category)).join(''));
  else if(name==='category'){state.category=value;libraryPanel(state.project,state.category,state.search);}
  else if(name==='library-tab'){state.libTab=value;renderTabs();filesPanel(state.project,state.file);}
  else if(name==='inspector-tab'){state.inspectorTab=value;renderTabs();renderInspector();if(value==='agent')return refreshAgent();}
  else if(name==='show-inspector')query('.workspace').classList.toggle('show-inspector');
  else if(name==='mode')setMode(value);
  else if(name==='tool')tool(value);
  else if(name==='run')runTransport();
  else if(name==='step' && state.simulation){pauseTransport();state.cursor=Math.min(state.cursor+1,state.simulation.frames.length-1);renderFrame(true);}
  else if(name==='reset'){requestSimulation();render();}
  else if(name==='undo'||name==='redo')navigateHistory(name);
  else if(name==='generate-breadboard')openGeneration();
  else if(name==='breadboard-generation-settings')showGenerationSettings();
  else if(name==='cancel-breadboard-generation'){closeDialog();toast('Breadboard generation cancelled');}
  else if(name==='apply-generated-breadboard')return applyGeneratedBreadboard(button);
  else if(name==='verify-breadboard')verifyDerivedBreadboard(true);
  else if(name==='auto-clean')autoCleanSettings();
  else if(name==='apply-auto-clean'&&cleanupPreview?.result.changed) {
    const {result,base,view}=cleanupPreview;
    if(state.project!==base||state.mode!==view)return cleanupError('The circuit changed after preview. Preview the current circuit again.');
    setProject(result.project,{preserveDraft:true,resimulate:false});
    closeDialog();
    fit();
    toast('Auto Clean applied');
  }
  else if(name==='add-part')addComponent(value);
  else if(name==='rotate')rotate();
  else if(name==='duplicate')duplicate();
  else if(name==='route-wires'){
    commit(project=>{for(const wire of project.wires)wire.points=routeCircuitWire(project,wire.a,wire.b);});
    toast('Jumper routes updated');
  }
  else if(name==='highlight-net')highlightNet(value);
  else if(name==='highlight-pin')highlightNet(topology.pinNet.get(value)?.id);
  else if(name==='highlight-wire')highlightNet(topology.pinNet.get(state.project.wires.find(wire=>wire.id===value)?.a)?.id);
  else if(name==='label-pin')formDialog('Label electrical net','label',`<p>Matching labels connect electrically. Terminal ${esc(value)}.</p><input type="hidden" name="pin" value="${esc(value)}">${inputField('name','Net name','','maxlength="48" required')}`,'Place label');
  else if(name==='split-wire')splitWire(value);
  else if(name==='group-parts')formDialog('Group selected components','group',inputField('name','Group ID','','maxlength="48" required'),'Create group');
  else if(name==='ungroup-parts')commit(project=>{delete project.groups[value];});
  else if(name==='annotate')formDialog('Component annotation','annotation',inputField('note','Annotation',partSelected()?.note??'','maxlength="180"'),'Save annotation');
  else if(name==='delete')deleteSelection();
  else if(name==='straighten'&&state.selection?.kind==='wire')commit(project=>{project.wires.find(wire=>wire.id===state.selection.id).points=[];});
  else if(name==='grid'||name==='snap'){state[name]=!state[name];renderCanvasControls();renderCanvas();}
  else if(name==='breadboard-labels') {
    state.labels = !state.labels;
    try { localStorage.setItem(breadboardLabelsKey,state.labels?'visible':'hidden'); }
    catch { /* The toggle also works for the current session without storage. */ }
    button.classList.toggle('active',state.labels);
    button.setAttribute('aria-pressed',String(state.labels));
    renderCanvas();
  }
  else if(name==='zoom-in')changeZoom(1.22);
  else if(name==='zoom-out')changeZoom(1/1.22);
  else if(name==='zoom-reset'){state.zoom=1;state.pan={x:0,y:0};renderCanvas();}
  else if(name==='fit')fit();
  else if(name==='wire-colors')showMenu(button,Object.entries(wireColors).map(([color,hex])=>`<button class="menu-item${state.wireColor===color?' active':''}" data-action="wire-color" data-value="${color}"><span class="wire-swatch" style="background:${hex}"></span>${color.charAt(0).toUpperCase()+color.slice(1)}</button>`).join('')+menuItem('Jumper wire','wire','wire-style','jumper')+menuItem('Solder bridge','wire','wire-style','solder'));
  else if(name==='wire-style'){state.wireStyle=value;tool('wire');toast(value==='solder'?'Solder bridge tool enabled':'Jumper wire tool enabled');}
  else if(name==='wire-color'){state.wireColor=value;renderCanvasControls();renderCanvas();}
  else if(name==='net-signal'){state.signal=`nets|${value}`;state.dockTab='scope';state.dockSize='normal';renderTabs();renderScope();}
  else if(name==='dock-tab'||name==='main-file'||name==='file-open') {
    flushFirmware();
    const tab=name==='dock-tab'?value:name==='main-file'?'code':value==='circuit.cdl'?'code':'firmware';
    if(tab==='firmware' && !Object.keys(state.project.files).length){formDialog('Add firmware file','file',inputField('name','File name','sketch.ino','required maxlength="64"'),'Create file');return;}
    state.dockTab=tab;
    if(name==='file-open')state.file=value;
    else if(tab==='firmware' && state.file==='circuit.cdl')state.file=Object.keys(state.project.files)[0];
    else if(tab==='code')state.file='circuit.cdl';
    if(state.dockSize==='collapsed')state.dockSize='normal';
    render();
  }
  else if(name==='file-new')formDialog('Add project file','file',inputField('name','File name','sketch.ino','required maxlength="64"'),'Create file');
  else if(name==='apply-code')applyCode(true);
  else if(name==='search-code')editor.search();
  else if(name==='find-next')editor.findNext();
  else if(name==='replace-all')editor.replaceAll();
  else if(name==='serial-connect')return serial.connect();
  else if(name==='serial-clear')serial.clear();
  else if(name==='collapse-dock'||name==='expand-dock'){state.dockSize=name==='collapse-dock'?(state.dockSize==='collapsed'?'normal':'collapsed'):(state.dockSize==='expanded'?'normal':'expanded');renderTabs();renderScope();}
  else if(name==='checks'){state.dockTab='console';state.dockSize='normal';render();}
  else if(name==='analysis-setup')analysisDialog();
  else if(name==='download')exportFile(value);
  else if(name==='results-csv'||name==='results-json'){if(state.simulation){const csv=name==='results-csv';return download(`${cleanName(state.project.name)}-${state.analysis}.${csv?'csv':'json'}`,csv?resultsCSV(state.simulation):JSON.stringify(state.simulation,null,2),csv?'text/csv':'application/json');}}
  else if(name==='new-project')formDialog('New circuit project','new',inputField('name','Project name','Untitled Circuit','required maxlength="120"'),'Create project');
  else if(name==='rename')formDialog('Rename project','rename',inputField('name','Project name',state.project.name,'required maxlength="120"'),'Save name');
  else if(name==='saved-projects')showSaved();
  else if(name==='open-saved'){openProject(value);closeDialog();}
  else if(name==='templates')showTemplates();
  else if(name==='open-template'){openProject(crypto.randomUUID(),fromTemplate(value),templates[value].source);closeDialog();toast(`Opened ${templates[value].name}`);}
  else if(name==='import'){if (desktop) return importProject(desktop.importFile);byId('import-input').click();}
  else if(name==='toggle-board')toggleBoard();
  else if(name==='arrange')arrange();
  else if(name==='add-custom')showCustomEditor();
  else if(name==='edit-custom')showCustomEditor(value);
  else if(name==='import-custom-json')formDialog('Import component JSON','custom-json',inputField('name','Type identifier','custom_part','required maxlength="48"')+'<label>Component model JSON<textarea name="model" required></textarea></label>','Import model');
  else if(name==='pcb-layer' && state.mode==='pcb'){state.pcbLayer=state.pcbLayer==='front'?'back':'front';renderCanvasControls();renderCanvas();}
  else if(name==='pcb-via')pcbViaTool();
  else if(name==='pcb-rules')editPCBSettings();
  else if(name==='pcb-zone')addCopperDialog();
  else if(name==='remove-zone')commit(project=>{project.pcb.zones.splice(Number(value),1);});
  else if(name==='pcb-silk')formDialog('Add PCB silkscreen label','pcb-silk',inputField('text','Text','','required maxlength="48"')+sideOptions(state.pcbLayer)+`<div class="custom-fields">${inputField('x','X (mm)',5,mm)}${inputField('y','Y (mm)',5,mm)}${inputField('size','Height (mm)',1,mm)}</div>`,'Add label');
  else if(name==='pcb-3d'){state.pcb3d=!state.pcb3d;cancelWire();state.tool='select';renderCanvasControls();renderCanvas();}
  else if(name==='pcb-check')showBoardReport();
  else if(name==='assign-footprint'){closeDialog();select({kind:'part',id:value},true);}
  else if(name==='autoroute') { let result;commit(project=>{result=autoRoute(project);});toast(`Routed ${result.added} trace${result.added===1?'':'s'}. ${result.unrouted} connection${result.unrouted===1?'':'s'} remaining.`); }
  else if(name==='mounting-hole')formDialog('Add mounting hole','hole',inputField('x','X center (mm)',3,'type="number" step="any" required')+inputField('y','Y center (mm)',3,'type="number" step="any" required')+inputField('diameter','Diameter (mm)',3.2,'type="number" step="any" min="0.3" max="20" required'),'Add hole');
  else if(name==='truth') {
    const rows=truthTable(value), keys=[...Object.keys(rows[0].inputs),...Object.keys(rows[0].outputs)];
    showDialog(`${catalog[value].name} truth table`,`<div class="dialog-body"><table class="truth-table"><thead><tr>${keys.map(key=>`<th scope="col">${key}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${[...Object.values(row.inputs),...Object.values(row.outputs)].map(bit=>`<td>${bit}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
  }
  else if(name==='publish')return publish();
  else if(name==='copy-agent')return copyAgentInstructions();
  else if(name==='desktop-workspace')return toggleDesktopWorkspace();
  else if(name==='proposal-review')reviewProposal();
  else if(name==='reject-proposal'||name==='apply-proposal')return resolveProposal(name==='apply-proposal');
  else if(name==='agent-prompt')formDialog('Describe a circuit','prompt','<p>Starter suggestions are available for LED blink, RC filters, and four-bit counters.</p><label>Circuit description<textarea name="prompt" placeholder="Build a 4-bit counter with a 1 Hz clock and LEDs" required maxlength="500"></textarea></label>','Suggest circuit');
  else if(name==='agent-analyze') {
    const result=state.simulation;
    const key=Object.keys(result?.frames[0]?.probes??{})[0];
    const values=key&&result.mode!=='ac'?result.frames.map(frame=>frame.probes[key]).filter(Number.isFinite):[];
    showDialog('Simulation summary',`<div class="dialog-body"><p>${result?`${esc(result.mode)} analysis produced ${result.frames.length} sample${result.frames.length===1?'':'s'}.`:'Run a simulation to inspect the circuit.'}</p>${values.length?`<p>${esc(key)} ranges from ${number(Math.min(...values),3)} V to ${number(Math.max(...values),3)} V.</p>`:''}<ul class="inspector-console">${(result?.warnings??validation).map(item=>`<li>${esc(item.message)}</li>`).join('')}</ul></div>`);
  }
  else if(name==='help')showDialog('Ohmwork shortcuts',`<div class="dialog-body">${[['Select','V'],['Draw wire / route trace','W'],['Place junction','J'],['Cut stripboard','C'],['Multi-select','Shift + click'],['Pan','H or Space + drag'],['Rotate selection','R'],['Duplicate selection','Ctrl+D'],['Delete selection','Delete'],['Undo / redo','Ctrl+Z / Ctrl+Shift+Z'],['Find / replace in editor','Ctrl+F'],['Complete code token','Ctrl+Space'],['Apply circuit code','Ctrl+Enter']].map(([label,key])=>`<div class="keyline"><span>${esc(label)}</span><kbd>${esc(key)}</kbd></div>`).join('')}<p>Click two pins to connect them. Click the canvas between pins to add wire bends. Double-click a slide switch to toggle it. Hold a push button to close it.</p></div>`);
  else if(name==='close-dialog')closeDialog();
}

document.addEventListener('click',event=>{
  const button=event.target.closest('button[data-action]');
  if(!button){if(!popover.contains(event.target))hideMenu();return;}
  if(button.closest('form')&&button.type==='submit'&&button.dataset.action)event.preventDefault();
  if(!popover.hidden&&!popover.contains(button)&&button!==anchor)hideMenu();
  try{Promise.resolve(handleAction(button)).catch(errorToast);}catch(error){errorToast(error);}
});

document.addEventListener('change',event=>{
  const target=event.target;
  try {
    if(target.id==='signal-select'){state.signal=target.value;renderScope();}
    if(target.id==='serial-baud')serial.setRate(Number(target.value));
    if(target.id==='sim-speed'){
      state.speed=Number(target.value);
      if(state.transport==='running')playbackStart=performance.now()-(currentFrame()?.time??0)*1000/state.speed;
    }
    if(target.name==='mode'&&target.closest('[data-form=analysis]'))for(const box of dialog.querySelectorAll('[data-analysis-fields]'))box.hidden=box.dataset.analysisFields!==target.value;
    if(target.name==='behavior'&&target.closest('[data-form=custom-editor]'))for(const box of dialog.querySelectorAll('[data-custom-fields]'))box.hidden=box.dataset.customFields!==target.value;
    const part=partSelected();
    if(target.hasAttribute('data-autoclean-lock')&&part)commit(project=>{
      const component=project.parts.find(item=>item.id===part.id);
      if(target.checked)component.locked=true;
      else delete component.locked;
    });
    if(target.dataset.boardField&&state.selection?.kind==='board') {
      const key=target.dataset.boardField,id=state.selection.id;
      commit(project=>{
        if(key==='rails')project.boards.find(board=>board.id===id).rails=target.value;
        else movePrototypingBoard(project,id,{[key]:target.valueAsNumber});
      });
    }
    if(target.dataset.field && part) {
      const key=target.dataset.field;
      const field=definition(state.project,part.type).props[key];
      const value=field.kind==='boolean'?target.checked:field.kind==='number'?target.valueAsNumber:target.value;
      commit(project=>{project.parts.find(item=>item.id===part.id).props[key]=value;},{continuePlayback:true});
    }
    if(target.dataset.position) {
      const key=target.dataset.position,value=target.valueAsNumber;
      commit(project=>{
        if(!part){project.pcb[key]=value;return;}
        if(state.mode==='pcb'){
          project.pcb.placement[part.id]={...pcbPlacement(project,part.id),[key]:value};
        } else if(state.mode==='schematic'){const point=position(part);project.schematic[part.id]={x:point.x,y:point.y,rotation:point.rotation,[key]:value};}
        else project.parts.find(item=>item.id===part.id)[key]=value;
      });
    }
    if(target.hasAttribute('data-footprint') && part) commit(project=>{
      const {footprint,pads,...placement}=pcbPlacement(project,part.id);
      project.pcb.placement[part.id]={...placement,...(target.value?{footprint:target.value}:{})};
    });
    if(target.hasAttribute('data-pcb-side')&&part)commit(project=>{project.pcb.placement[part.id]={...pcbPlacement(project,part.id),side:target.value};});
    if(target.hasAttribute('data-wire-color'))commit(project=>{const wire=project.wires.find(item=>item.id===state.selection?.id);if(wire)wire.color=target.value;});
  } catch(error){renderInspector();errorToast(error);}
});

function scrub(index) {
  if(!state.simulation)return;
  if(animation)cancelAnimationFrame(animation);
  animation=undefined;
  state.transport='paused'; state.cursor=index;
  renderTransport(); renderFrame();
}

document.addEventListener('input',event=>{if(event.target.id==='sample-slider')scrub(Number(event.target.value));});
byId('chart-wrap').addEventListener('click',event=>{
  const svg=event.target.closest('svg');
  if(!svg||state.dockTab!=='scope'||!state.simulation)return;
  const rect=svg.getBoundingClientRect();
  const position=(event.clientX-rect.left)/rect.width*svg.viewBox.baseVal.width;
  const left=Number(svg.dataset.left),right=Number(svg.dataset.right);
  const fraction=Math.max(0,Math.min(1,(position-left)/(right-left)));
  scrub(Math.round(fraction*(state.simulation.frames.length-1)));
});

dialog.addEventListener('close',()=>{
  if (dialog.open) return;
  if (generationContext) clearGeneration();
  stopAutoClean();
  cleanupPreview=null;
});

dialog.addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.target;
  const data=Object.fromEntries(new FormData(form));
  try {
    if(form.dataset.form==='auto-clean')return startAutoClean(data);
    if(form.dataset.form==='generate-breadboard')return startBreadboardGeneration(data);
    if(form.dataset.form==='new')openProject(crypto.randomUUID(),emptyProject(data.name.trim()));
    if(form.dataset.form==='rename')commit(project=>{project.name=data.name.trim();});
    if(form.dataset.form==='group')groupSelection(data.name.trim());
    if(form.dataset.form==='label')commit(project=>{
      project.labels=project.labels.filter(label=>label.pin!==data.pin);
      project.labels.push({pin:data.pin,name:data.name.trim()});
      state.highlight=data.name.trim().toUpperCase();
    });
    if(form.dataset.form==='annotation'&&partSelected()) {
      const id=partSelected().id;
      commit(project=>{const part=project.parts.find(part=>part.id===id);if(data.note.trim())part.note=data.note.trim();else delete part.note;});
    }
    if(form.dataset.form==='file') {
      const name=data.name.trim();
      if(Object.hasOwn(state.project.files,name))throw new Error('A file with that name already exists');
      const content=/\.ino$/i.test(name)?'void setup() {\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED_BUILTIN, HIGH);\n  delay(500);\n  digitalWrite(LED_BUILTIN, LOW);\n  delay(500);\n}\n':/\.py$/i.test(name)?'# MicroPython firmware\n':'\n';
      commit(project=>{project.files[name]=content;});
      state.file=name; state.dockTab='firmware'; state.dockSize='normal';render();toast('Firmware source is editable. Compilation and emulation are unavailable.');
    }
    if(form.dataset.form==='analysis') {
      const mode=data.mode;
      if(mode==='transient')commit(project=>{project.simulation={duration:Number(data.duration),step:Number(data.step),...(data.strategy==='auto'?{}:{adaptive:data.strategy==='true'})};});
      if(mode==='ac') {
        const sweep={from:Number(data.from),to:Number(data.to),samples:Number(data.samples)};
        if(sweep.to<=sweep.from)throw new Error('End frequency must exceed the start frequency');
        state.sweep=sweep;
      }
      state.analysis=mode;
      state.dockTab='scope';state.dockSize='normal';requestSimulation();render();
    }
    if(form.dataset.form==='custom-editor')saveCustomComponent(data);
    if(form.dataset.form==='custom-json')commit(project=>{
      const id=data.name.trim();
      if(!/^[A-Za-z][\w-]{0,47}$/.test(id)||['constructor','prototype'].includes(id)||definition(project,id))throw new Error('Use a new component type identifier');
      project.custom[id]=JSON.parse(data.model);
    });
    if(form.dataset.form==='hole')commit(project=>{project.pcb.holes.push({x:Number(data.x),y:Number(data.y),diameter:Number(data.diameter)});});
    if(form.dataset.form==='pcb-rules')commit(project=>{project.pcb.rules=Object.fromEntries(Object.entries(data).map(([key,value])=>[key,Number(value)]));});
    if(form.dataset.form==='pcb-zone')commit(project=>{project.pcb.zones.push({anchor:data.anchor,layer:data.layer,x:Number(data.x),y:Number(data.y),width:Number(data.width),height:Number(data.height)});});
    if(form.dataset.form==='pcb-silk')commit(project=>{project.pcb.silk.push({text:data.text.trim(),layer:data.layer,x:Number(data.x),y:Number(data.y),size:Number(data.size)});});
    if(form.dataset.form==='prompt') {
      const prompt=data.prompt.toLowerCase();
      const key=/counter|flip.flop/.test(prompt)?'counter':/filter|rc\b/.test(prompt)?'rc':/blink|led/.test(prompt)?'blink':'';
      if(!key)throw new Error('The local assistant recognizes LED blink, RC filter, and ripple counter designs. An external agent can propose other circuits.');
      state.localProposal={title:`Starter suggestion · ${templates[key].name}`,project:fromTemplate(key)};
      state.inspectorTab='agent';closeDialog();render();reviewProposal();return;
    }
    closeDialog();
  } catch(error){const message=form.querySelector('.dialog-error');if(message){message.hidden=false;message.textContent=error.message;}else errorToast(error);}
});

async function importProject(readFile) {
  pendingImport?.abort();
  const controller=new AbortController();
  pendingImport=controller;
  try {
    const selected = await readFile();
    if (!selected || controller.signal.aborted) return;
    const {source,filename}=selected;
    const {project,format}=await readSourceInWorker({source,filename},controller.signal);
    if(controller.signal.aborted)return;
    openProject(crypto.randomUUID(),project,format==='cdl'?source:undefined);
    if(format==='kicad'||format==='eagle')setMode('pcb');
    libraryPanel(state.project,state.category,state.search);
    toast(`Imported ${filename}`);
  } catch(error){if(!controller.signal.aborted)errorToast(error);}
  finally{if(pendingImport===controller)pendingImport=null;}
}

byId('import-input').addEventListener('change',event=>{
  const file=event.target.files[0];
  if(!file)return;
  event.target.value='';
  void importProject(async () => {
    if(file.size>5_000_000)throw new Error('Import a project smaller than 5 MB');
    return {source:await file.text(),filename:file.name};
  });
});

document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!popover.hidden){hideMenu(true);event.preventDefault();return;}
  if(dialog.open||event.target.matches('input, textarea, select, [contenteditable]'))return;
  const key=event.key.toLowerCase();
  try {
    if(event.ctrlKey||event.metaKey) {
      if(key==='z'||key==='y'){event.preventDefault();navigateHistory(key==='y'||event.shiftKey?'redo':'undo');}
      if(key==='d'){event.preventDefault();duplicate();}
      return;
    }
    if(key==='/'){event.preventDefault();state.libTab='components';renderTabs();byId('component-search').focus();}
    else if(key==='v')tool('select'); else if(key==='w')tool('wire'); else if(key==='h')tool('pan');
    else if(key==='j'&&state.mode!=='pcb')tool('junction');
    else if(key==='c'&&state.mode==='breadboard'&&state.project.boards.some(board=>board.type==='stripboard'))tool('cut');
    else if(key==='l'&&state.mode==='pcb')pcbViaTool();
    else if(key==='r')rotate(); else if(key==='delete'||key==='backspace'){event.preventDefault();deleteSelection();}
    else if(key==='escape'){cancelWire();state.boardPlacement='';state.highlight='';state.tool='select';select(null);}
    else if(key===' ' && (event.target===document.body||event.target===scene)){event.preventDefault();spacePan=true;canvas.classList.add('tool-pan');}
  }catch(error){errorToast(error);}
});
document.addEventListener('keyup',event=>{
  if(event.key!==' ')return;
  if(spacePan){spacePan=false;canvas.classList.toggle('tool-pan',state.tool==='pan');}
  for(const button of [...state.heldButtons])if(state.drag?.button!==button)setButton(button,false);
});
window.addEventListener('pagehide',()=>{
  if (generationContext) { clearGeneration(); if (dialog.open) dialog.close(); }
  if (derivationCheck) cancelDerivationCheck();
  flushFirmware();
});
window.addEventListener('pageshow', event => { if (event.persisted && state.derivation) verifyDerivedBreadboard(); });
window.addEventListener('storage', event => {
  const id = state.derivation?.sourceId;
  if (event.key !== storageKey || !id || id === library.active) return;
  try {
    const source = JSON.parse(event.newValue)?.records?.[id];
    if (source && (!library.records[id] || source.edited > library.records[id].edited)) library.records[id] = source;
    void refreshSourceRelationship();
  } catch { /* Keep the last usable source record. */ }
});
window.addEventListener('hashchange',()=>{
  if (!readPrivateLink()) return;
  state.agentPaired=true;
  void refreshAgent();
});

for(const element of document.querySelectorAll('[data-icon]'))element.innerHTML=icon(element.dataset.icon);
new ResizeObserver(()=>{renderCanvas();renderScope();}).observe(canvas);
new ResizeObserver(()=>renderScope()).observe(byId('chart-wrap'));
libraryPanel(state.project,state.category,state.search);
requestSimulation();
render();
if (state.derivation) verifyDerivedBreadboard();
if (desktop) {
  if (libraryLoadError) toast(`The local project library could not be opened. Its file is preserved. ${libraryLoadError}`,true);
  void desktop.onClose(() => { flushFirmware(); return persist(); }).catch(errorToast);
} else {
  void refreshAgent();
  setInterval(refreshAgent,4000);
}
