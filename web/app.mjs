import { catalog, categories, wireColors } from '../core/catalog.mjs';
import { addPart, buildNets, copy, definition, emptyProject, newWire, parseCDL, readProject, removePart, snapComponent, toCDL, validateProject } from '../core/project.mjs';
import { fromTemplate, templates } from '../core/templates.mjs';
import { electricalChecks, simulate, truthTable } from '../core/simulate.mjs';
import { addTrace, autoRoute, drc, gerbers, pcbGeometry } from '../core/pcb.mjs';
import { bom, projectDiff, resultsCSV, spice, zipFiles } from '../core/exports.mjs';
import { availableSignals, chart } from './chart.mjs';
import { draw, esc, pcbViewport, wirePreviewPath } from './drawing.mjs';
import { makeEditor } from './editor.mjs';
import { icon } from './icons.mjs';
import { action, byId, consolePanel, filesPanel, inspectorPanel, libraryPanel, number, query, readings } from './panels.mjs';
import { createSerialMonitor } from './serial.mjs';

const storageKey = 'ohmwork.project-library.v1';
const scene = byId('scene');
const canvas = byId('canvas');
const dialog = byId('dialog');
const popover = byId('popover');
const world = { width: 900, height: 483 };
const fallback = fromTemplate('blink');
const serial = createSerialMonitor();
const now = () => new Date().toISOString();
const cleanName = value => value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'') || 'circuit';

function readLibrary() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.records && saved.records[saved.active]) {
      saved.records[saved.active].project = validateProject(saved.records[saved.active].project);
      return saved;
    }
  } catch { /* A damaged local record should not prevent opening the studio. */ }
  return { active:'starter-blink', records:{'starter-blink':{ project:fallback, source:toCDL(fallback), draft:null, edited:now() }} };
}

const library = readLibrary();
const record = library.records[library.active];
const state = {
  project: record.project, source: record.source ?? toCDL(record.project), draft: record.draft ?? null, draftStale: false, codeError: '', file: 'circuit.cdl',
  selection: record.project.parts.find(part=>part.id==='R1') ? {kind:'part',id:'R1'} : null,
  mode:'breadboard', libTab:'components', inspectorTab:'properties', dockTab:'code', dockSize:'normal', category:'All', search:'',
  tool:'select', wireColor:'green', wireStart:'', bends:[], pointer:null, snap:true, grid:true, labels:true, zoom:1, pan:{x:0,y:0}, transform:{x:0,y:0,scale:1},
  pcb3d:false, pcbLayer:'front', orbit:-29, drag:null, positions:null,
  analysis:'transient', sweep:{from:10,to:100000,samples:100}, simulation:null, requested:0, pending:false, speed:1, cursor:0, transport:'stopped', signal:'probes|LED forward voltage', simError:'', logs:[],
  agentOnline:false, proposal:null, localProposal:null, revision:null
};
let topology = buildNets(state.project);
let validation = electricalChecks(state.project, topology);
const history = { undo:[], redo:[] };
let codeTimer;
let firmwareTimer;
let firmwareDraft;
let spacePan = false;
let anchor;
let animation;
let playbackStart;
let lastPaint = 0;
let lastGlow = '';

function persist() {
  const current = { project:state.project, source:state.source, draft:state.draft, edited:now() };
  library.records[library.active] = current;
  const status = byId('save-state');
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

function setProject(next, { source, preserveDraft = false, undoable = true, continuePlayback = false } = {}) {
  const normalized = validateProject(next);
  const code = source ?? toCDL(normalized);
  const libraryChanged = JSON.stringify(normalized.custom) !== JSON.stringify(state.project.custom);
  const changed = JSON.stringify(normalized) !== JSON.stringify(state.project) || code !== state.source;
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
  if (state.file !== 'circuit.cdl' && !Object.hasOwn(normalized.files,state.file)) { state.file = 'circuit.cdl'; if (state.dockTab==='firmware') state.dockTab = 'code'; }
  topology = buildNets(normalized);
  validation = electricalChecks(normalized,topology);
  persist();
  if (changed) requestSimulation(continuePlayback);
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

function openProject(key, project, source) {
  flushFirmware();
  clearTimeout(codeTimer);
  if (project) library.records[key] = {project,source:source ?? toCDL(project),draft:null,edited:now()};
  const item = library.records[key];
  library.active = key;
  Object.assign(state,{selection:null,file:'circuit.cdl',mode:'breadboard',dockTab:'code',draft:null,codeError:'',wireStart:'',bends:[],drag:null,zoom:1,pan:{x:0,y:0},signal:'',analysis:'transient'});
  history.undo.length = history.redo.length = 0;
  setProject(item.project,{source:item.source,undoable:false});
  if (item.draft !== null && item.draft !== undefined) { state.draft = item.draft; state.draftStale = true; persist(); renderEditor(); }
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
  if (state.draft === null) { state.codeError=''; state.draftStale=false; }
  clearTimeout(codeTimer);
  renderEditor();
  persist();
  if (state.draft !== null && !state.draftStale) codeTimer = setTimeout(()=>applyCode(false),500);
}, () => state.dockTab === 'firmware' ? flushFirmware() : applyCode(true), (language, head) => {
  if (language !== 'cdl') return language==='python' ? ['def','from','import','machine','Pin','print','sleep','while'] : ['digitalWrite','digitalRead','delay','pinMode','Serial','void','setup','loop'];
  if (/^\s*wire\s/.test(head)) return [...topology.pinNet.keys()].sort();
  if (/^\s*part\s+\S+\s/.test(head)) return Object.keys({...catalog,...state.project.custom});
  return ['circuit','board','part','wire','probe','port','sim','module','use','param','end'];
});

function applyCode(explicit) {
  clearTimeout(codeTimer);
  if (state.draft === null) return;
  try {
    const source = state.draft;
    setProject(parseCDL(source),{source});
    if (explicit) toast('Circuit code applied');
  } catch (error) {
    state.codeError = error.message;
    renderEditor();
    if (explicit) errorToast(error);
  }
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
  byId('code-error').hidden = firmware || !state.codeError;
  byId('code-error').textContent = state.codeError;
}

const worker = typeof Worker === 'function' ? new Worker('/web/sim-worker.mjs',{type:'module'}) : null;
if (worker) worker.addEventListener('message',({data})=>receiveSimulation(data));

function requestSimulation(continuePlayback=false) {
  const resume=continuePlayback&&state.transport==='running' ? state.cursor : null;
  stopTransport();
  if(resume!==null){state.transport='queued';state.cursor=resume;}
  state.pending = true;
  state.simulation = null;
  state.simError = '';
  const data = { id:++state.requested, project:state.project, options:{mode:state.analysis,...(state.analysis==='ac'?state.sweep:{})} };
  if (worker) worker.postMessage(data);
  else setTimeout(()=>{ try { receiveSimulation({id:data.id,result:simulate(data.project,data.options)}); } catch(e) {receiveSimulation({id:data.id,error:e.message});} },0);
}

function receiveSimulation({id,result,error}) {
  if (id !== state.requested) return;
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
  if (state.cursor >= state.simulation.frames.length-1) state.cursor = 0;
  state.transport = 'running';
  playbackStart = performance.now() - (currentFrame()?.time ?? 0)*1000/state.speed;
  lastPaint = 0;
  renderTransport();
  renderFrame(true);
  animation = requestAnimationFrame(tick);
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
  state.cursor = Math.max(0,Math.min(state.simulation.frames.length-1,Math.floor(elapsed/state.simulation.step)));
  if (timestamp - lastPaint > 60) { lastPaint = timestamp; renderFrame(); }
  if (elapsed >= state.simulation.duration) { pauseTransport(); return; }
  animation = requestAnimationFrame(tick);
}

function renderFrame(force=false) {
  const nextGlow = state.transport === 'stopped' ? '' : state.project.parts.filter(part=>part.type==='led' && (currentFrame()?.components?.[part.id]?.current ?? 0)>.001).map(part=>part.id).join(' ');
  if (force || nextGlow !== lastGlow) { lastGlow=nextGlow; renderCanvas(); }
  renderScope();
  renderMeasurements();
}

function renderMeasurements() {
  const part = partSelected(), element = byId('measurement-values');
  if (part && element) element.innerHTML = readings(part,currentFrame(),state.simulation,state.transport);
}

function renderTransport() {
  const button=byId('run-button');
  const [glyph,label]=state.transport==='running'?['pause','Pause simulation']:state.transport==='queued'?['stop','Cancel simulation']:state.transport==='paused' && state.cursor < (state.simulation?.frames.length ?? 1)-1?['play','Resume simulation']:['play','Run simulation'];
  button.innerHTML = `${icon(glyph)}<span>${label}</span>`;
  button.classList.toggle('running',state.transport==='running');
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
  const project = state.mode==='pcb' && state.drag?.placement ? {...state.project,pcb:{...state.project.pcb,placement:{...state.project.pcb.placement,[state.drag.id]:state.drag.placement}}} : state.project;
  scene.innerHTML = draw(project,{...state,positions,frame:currentFrame()});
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
  byId('canvas-tools').innerHTML = `${toolButton('select','cursor','Select','V')}${toolButton('wire','wire',pcb?'Route trace':'Wire','W')}${toolButton('pan','hand','Pan','H')}<span class="tool-rule"></span>${action('rotate','','rotate','','','title="Rotate selection (R)" aria-label="Rotate selection"'+(partSelected()?'':' disabled'))}${pcb ? action('pcb-layer','','layers','','',`title="${state.pcbLayer==='front'?'Front':'Back'} copper layer" aria-label="Change copper layer"`) : color}`;
  byId('canvas-actions').innerHTML = (pcb ? `${action('autoroute','Auto-route','wire','','canvas-action','title="Auto-route unrouted PCB nets" aria-label="Auto-route unrouted PCB nets"')}${action('pcb-check','DRC','circle-check','','canvas-action','title="Check PCB" aria-label="Check PCB"')}${action('pcb-3d','3D preview','box','',`canvas-action${state.pcb3d?' active':''}`,'title="Toggle 3D PCB preview" aria-label="Toggle 3D PCB preview"')}` : `${action('grid','Grid','grid','',`canvas-action${state.grid?' active':''}`,'title="Toggle grid" aria-label="Toggle grid"')}${action('snap','Snap','pin','',`canvas-action${state.snap?' active':''}`,'title="Toggle snapping" aria-label="Toggle snapping"')}`) + action('show-inspector','','sliders','','canvas-action mobile-inspector','title="Toggle inspector" aria-label="Toggle inspector"');
  byId('canvas-label').innerHTML = pcb ? `<span class="canvas-label-dot"></span>${state.pcb3d?'ASSEMBLY PREVIEW':`${state.pcbLayer==='front'?'FRONT':'BACK'} COPPER`}` : `<span class="canvas-label-dot"></span>${state.mode==='schematic'?'SCHEMATIC SHEET':state.project.board?'BREADBOARD · 30 COLUMNS':'FREE PLACEMENT'}`;
  const instructions=byId('canvas-instruction');
  instructions.hidden=state.tool!=='wire' && !state.wireStart && !state.pcb3d;
  instructions.innerHTML=state.pcb3d?`${icon('box')} Drag to rotate the PCB`:`${icon('wire')} ${state.wireStart?'Choose the end point or click to add a bend.':pcb?'Select the first pad to route.':'Select a pin or breadboard hole to start a wire.'}`;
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

function select(item, show = false) {
  state.selection=item;
  if (item) state.inspectorTab='properties';
  if (show && matchMedia('(max-width:760px)').matches) query('.workspace').classList.add('show-inspector');
  renderTabs(); renderCanvasControls(); renderCanvas(); renderInspector();
}

function addComponent(type, point) {
  if (!definition(state.project,type)) return;
  if (state.mode==='pcb') { toast('Add components in Breadboard or Schematic.',true); return; }
  const index=state.project.parts.length;
  const location=point ?? (state.project.board && state.mode==='breadboard' ? {x:340+(index%7)*55,y:299+(index%2)*38} : {x:320+(index%6)*58,y:165+(index%5)*35});
  let added;
  commit(project=>{
    added=addPart(project,type,location.x,location.y);
    if (state.snap && state.mode==='breadboard') Object.assign(added,snapComponent(project,added));
    state.selection={kind:'part',id:added.id};
    state.inspectorTab='properties';
  });
  toast(`Added ${added.id} · ${definition(state.project,type).name}`);
}

function deleteSelection() {
  if (!state.selection) return;
  const {kind,id}=state.selection;
  state.selection=null;
  commit(project=>{
    if(kind==='part')removePart(project,id);
    if(kind==='wire')project.wires=project.wires.filter(wire=>wire.id!==id);
    if(kind==='trace')project.pcb.traces.splice(Number(id),1);
    if(kind==='hole')project.pcb.holes.splice(Number(id),1);
  });
}

function position(part) { return state.mode==='schematic' ? {...part,...state.project.schematic[part.id]} : part; }

function rotate() {
  const part=partSelected();
  if(!part)return;
  commit(project=>{
    if(state.mode==='pcb') {
      const placement=pcbGeometry(project).parts.find(item=>item.part.id===part.id);
      if(!placement)throw new Error('Assign a PCB footprint first');
      project.pcb.placement[part.id]={ x:placement.x,y:placement.y,rotation:((placement.rotation??0)+90)%360,footprint:placement.footprint };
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
    state.selection={kind:'part',id:next.id};
  });
}

function cancelWire() { state.wireStart=''; state.bends=[]; state.pointer=null; }

function tool(value) { cancelWire(); state.tool=value; renderCanvasControls(); renderCanvas(); }

function setMode(value) {
  if(value===state.mode) return;
  cancelWire();
  state.mode=value;
  state.pcb3d=false;
  state.tool='select';
  state.pan={x:0,y:0};
  state.zoom=1;
  state.selection=null;
  if(value==='pcb')state.inspectorTab='properties';
  render();
}

function canvasPoint(clientX,clientY) {
  const rect=canvas.getBoundingClientRect();
  return {x:(clientX-rect.left-state.transform.x)/state.transform.scale,y:(clientY-rect.top-state.transform.y)/state.transform.scale};
}

function pcbPoint(point) { const view=pcbViewport(state.project); return {x:Math.round((point.x-view.x)/view.scale*10)/10,y:Math.round((point.y-view.y)/view.scale*10)/10}; }

function wireEnd(endpoint) {
  if (!state.wireStart) {
    state.wireStart=endpoint;
    state.tool='wire';
  } else if (endpoint===state.wireStart) cancelWire();
  else {
    const start=state.wireStart;
    const bends=state.bends;
    if(state.mode==='pcb') commit(project=>addTrace(project,start,endpoint,state.pcbLayer,bends));
    else commit(project=>newWire(project,start,endpoint,state.wireColor,bends));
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
  if (state.mode==='pcb' || (state.mode==='breadboard' && state.project.board) || !state.project.parts.length) {
    state.pan={x:0,y:0}; state.zoom=1;
  } else {
    const points=state.project.parts.map(position);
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
  if(d.kind==='pan')state.pan={x:d.pan.x+dx,y:d.pan.y+dy};
  else if(d.kind==='orbit')state.orbit=d.angle+dx*.6;
  else if(d.kind==='pcb'){
    const scale=state.transform.scale*pcbViewport(state.project).scale;
    d.placement={...d.origin,x:Math.round((d.origin.x+dx/scale)*10)/10,y:Math.round((d.origin.y+dy/scale)*10)/10};
  } else {
    const point={...d.origin,x:d.origin.x+dx/state.transform.scale,y:d.origin.y+dy/state.transform.scale};
    const rounded=state.snap && state.mode==='breadboard' ? snapComponent(state.project,point) : {x:Math.round(point.x*10)/10,y:Math.round(point.y*10)/10};
    state.positions={[d.id]:{...rounded,rotation:point.rotation}};
  }
  renderCanvas();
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
      if (pad && state.tool==='wire') wireEnd(pad);
      else if (pin && (!pin.startsWith('@') || state.tool==='wire')) wireEnd(pin);
      else if (state.tool==='wire' && state.wireStart) {
        if(state.bends.length<80)state.bends.push(state.mode==='pcb'?pcbPoint(point):{x:Math.round(point.x),y:Math.round(point.y)});
        state.pointer=point; renderCanvas();
      } else if (wire) select({kind:'wire',id:wire});
      else if (trace!==undefined) select({kind:'trace',id:trace});
      else if (hole!==undefined) select({kind:'hole',id:hole});
      else if (part) {
        select({kind:'part',id:part});
        if (state.mode==='pcb') {
          const item=pcbGeometry(state.project).parts.find(item=>item.part.id===part);
          if(item)state.drag={...d,kind:'pcb',id:part,origin:{x:item.x,y:item.y,rotation:item.rotation??0,footprint:item.footprint}};
        } else state.drag={...d,kind:'part',id:part,origin:position(partSelected())};
      } else select(null);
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
  const point=state.positions?.[d.id];
  state.positions=null;
  if(d.moved&&commitDrag) {
    try {
      if(d.kind==='pcb' && d.placement) commit(project=>{project.pcb.placement[d.id]=d.placement;});
      else if(d.kind==='part'&&point)commit(project=>{
        if(state.mode==='schematic')project.schematic[d.id]=point;
        else Object.assign(project.parts.find(item=>item.id===d.id),point);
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
  if(part && ['switch','button'].includes(part.type)) commit(project=>{const component=project.parts.find(item=>item.id===id);component.props.closed=!component.props.closed;},{continuePlayback:true});
});
scene.addEventListener('keydown',event=>{
  if(!['Enter',' '].includes(event.key))return;
  const node=event.target;
  const pin=node.dataset.pin, pad=node.dataset.pad, id=node.dataset.partKey??node.dataset.part, wire=node.dataset.wire;
  if(!pin&&!pad&&!id&&!wire)return;
  event.preventDefault(); event.stopPropagation();
  try{if(pin||pad)wireEnd(pin||pad); else select({kind:wire?'wire':'part',id:wire||id},true);}catch(error){errorToast(error);}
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
const closeDialog = () => dialog.close();
const inputField = (name,label,value,attrs='') => `<label>${esc(label)}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;

function projectMenu(element) {
  showMenu(element,menuItem('New project','plus','new-project')+menuItem('Open saved project','folder','saved-projects')+menuItem('Start from template','layers','templates')+menuItem('Import JSON or CDL','upload','import')+'<div class="menu-rule"></div>'+menuItem('Rename project','filecode','rename')+menuItem('Toggle breadboard','breadboard','toggle-board')+menuItem('Arrange components','grid','arrange')+menuItem('Analysis settings','settings','analysis-setup'));
}

function exportMenu(element) {
  showMenu(element,'<div class="menu-label">Project</div>'+menuItem('Project JSON','download','download','json')+menuItem('Circuit description (CDL)','code','download','cdl')+menuItem('Bill of materials','list','download','bom')+menuItem('SPICE netlist','schematic','download','spice')+menuItem('Gerber and drill archive','pcb','download','gerber')+'<div class="menu-rule"></div><div class="menu-label">Simulation</div>'+menuItem('Results CSV','wave','results-csv','',state.simulation?'':'disabled')+menuItem('Results JSON','code','results-json','',state.simulation?'':'disabled'),'right');
}

function download(file,content,type='text/plain') {
  const url=URL.createObjectURL(new Blob([content],{type}));
  const link=document.createElement('a');
  link.href=url; link.download=file; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  toast(`Exported ${file}`);
}

function exportFile(value) {
  const project=state.project,name=cleanName(project.name);
  if(value==='json')download(`${name}.ohm.json`,JSON.stringify(project,null,2)+'\n','application/json');
  if(value==='cdl')download(`${name}.cdl`,state.source);
  if(value==='bom')download(`${name}-bom.csv`,bom(project),'text/csv');
  if(value==='spice')download(`${name}.cir`,spice(project));
  if(value==='gerber')download(`${name}-fabrication.zip`,zipFiles(gerbers(project)),'application/zip');
}

function showTemplates() {
  showDialog('Circuit templates',`<div class="dialog-body">${Object.entries(templates).map(([key,item])=>`<button class="template-card" data-action="open-template" data-value="${key}">${icon('schematic')}<span><strong>${esc(item.name)}</strong>${esc(item.description)}</span></button>`).join('')}</div>`);
}

function showSaved() {
  const records=Object.entries(library.records).sort(([,a],[,b])=>b.edited.localeCompare(a.edited));
  showDialog('Saved projects',`<div class="dialog-body">${records.map(([key,item])=>`<button class="template-card" data-action="open-saved" data-value="${esc(key)}">${icon('folder')}<span><strong>${esc(item.project.name)}</strong>${key===library.active?'Current project':`${item.project.parts.length} components · ${new Date(item.edited).toLocaleDateString()}`}</span></button>`).join('')}</div>`);
}

function analysisDialog() {
  const {duration,step}=state.project.simulation;
  formDialog('Simulation settings','analysis',`<label>Analysis<select name="mode"><option value="transient"${state.analysis==='transient'?' selected':''}>Transient</option><option value="dc"${state.analysis==='dc'?' selected':''}>DC operating point</option><option value="ac"${state.analysis==='ac'?' selected':''}>AC sweep</option></select></label><div data-analysis-fields="transient" ${state.analysis==='transient'?'':'hidden'}>${inputField('duration','Duration (seconds)',duration,'type="number" step="any" min="0.000001" max="10000"')}${inputField('step','Sample interval (seconds)',step,'type="number" step="any" min="0.000000001"')}</div><div data-analysis-fields="ac" ${state.analysis==='ac'?'':'hidden'}>${inputField('from','Start (Hz)',state.sweep.from,'type="number" step="any" min="0.001"')}${inputField('to','End (Hz)',state.sweep.to,'type="number" step="any" min="0.001"')}${inputField('samples','Logarithmic points',state.sweep.samples,'type="number" min="2" max="1000"')}</div>`,'Apply settings');
}

function toggleBoard() {
  commit(project=>{
    if(!project.board){project.board=true;return;}
    const nets=buildNets(project);
    project.wires=project.wires.filter(wire=>!wire.a.startsWith('@')&&!wire.b.startsWith('@'));
    for(const net of nets.nets) for(let i=1;i<net.pins.length;i++)newWire(project,net.pins[0],net.pins[i],net.index===0?'blue':'green');
    const pin = name => name?.startsWith('@')?nets.pinNet.get(name)?.pins[0]:name;
    project.probes=project.probes.flatMap(probe=>pin(probe.a)&&(!probe.b||pin(probe.b))?[{name:probe.name,a:pin(probe.a),...(probe.b?{b:pin(probe.b)}:{})}]:[]);
    project.ports=project.ports.flatMap(port=>pin(port.pin)?[{...port,pin:pin(port.pin)}]:[]);
    project.board=false;
  });
}

function arrange() {
  commit(project=>{
    for (const [i,part] of project.parts.entries()) {
      const point={x:180+(i%6)*106,y:132+Math.floor(i/6)*96,rotation:0};
      if(state.mode==='schematic') project.schematic[part.id]=point;
      else if(!project.board || !definition(project,part.type).pins.some(pin=>topology.touching.has(`${part.id}.${pin.id}`))) {
        if(project.board)point.y=63+Math.floor(i/6)*60+(i>=6?395:0);
        Object.assign(part,point);
      }
    }
  });
  fit();
  toast('Component positions updated');
}

function showBoardReport() {
  const check=drc(state.project);
  const geometry=pcbGeometry(state.project);
  const assignments=state.project.parts.filter(part=>part.type!=='ground'&&!geometry.parts.some(item=>item.part.id===part.id));
  showDialog('PCB design rule check',`<div class="dialog-body"><p>${check.pads} pads · ${check.routed} routed traces · ${check.unrouted} unrouted connections</p>${check.errors.length?`<ul class="inspector-console">${check.errors.slice(0,100).map(error=>`<li>${esc(error)}</li>`).join('')}</ul>`:'<p>No design rule issues detected by the local checks.</p>'}${assignments.map(part=>action('assign-footprint',`Assign footprint to ${part.id}`,'pcb',part.id,'soft-button action-wide')).join('')}</div>`);
}

async function agentRequest(path,method='GET',data) {
  const response=await fetch(`/api/${path}`,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined,cache:'no-store'});
  const value=await response.json();
  if(!response.ok)throw new Error(value.error||`Agent API returned HTTP ${response.status}`);
  return value;
}

async function refreshAgent() {
  try {
    const result=await agentRequest('workspace');
    const changed=state.agentOnline!==true||state.proposal?.id!==result.proposal?.id;
    state.agentOnline=true;
    state.revision=result.revision;
    state.proposal=result.proposal;
    if(changed && state.inspectorTab==='agent')renderInspector();
  } catch {
    const changed=state.agentOnline;
    state.agentOnline=false;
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
  const preview=draw(proposal.project,{mode,positions:mode==='schematic'?proposal.project.schematic:undefined,transform:{x:0,y:0,scale:1},labels:true}).replaceAll('id="scene-','id="proposal-').replaceAll('url(#scene-','url(#proposal-');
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
  const instructions=`Use Ohmwork at ${location.origin}.\nGET /api/workspace to read the published project and revision.\nPOST /api/simulate with { project, options: { mode: "transient" } } for structured results.\nPOST /api/proposal with { title, revision, project } to preview your changes in the editor.\nGET /api/catalog for configurable component models. Run node tools/mcp.mjs for the stdio server. See README.md for the CDL grammar and exports.`;
  if(navigator.clipboard){await navigator.clipboard.writeText(instructions);toast('Agent instructions copied');}
  else showDialog('Agent instructions',`<div class="dialog-body"><textarea aria-label="Agent instructions" readonly>${esc(instructions)}</textarea></div>`);
}

function handleAction(button) {
  const {action:name,value}=button.dataset;
  const fromMenu=popover.contains(button);
  if(fromMenu)hideMenu();
  if(name==='projects')projectMenu(button);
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
  else if(name==='reset'){stopTransport();renderTransport();renderFrame(true);}
  else if(name==='undo'||name==='redo')navigateHistory(name);
  else if(name==='add-part')addComponent(value);
  else if(name==='rotate')rotate();
  else if(name==='duplicate')duplicate();
  else if(name==='delete')deleteSelection();
  else if(name==='straighten'&&state.selection?.kind==='wire')commit(project=>{project.wires.find(wire=>wire.id===state.selection.id).points=[];});
  else if(name==='grid'||name==='snap'){state[name]=!state[name];renderCanvasControls();renderCanvas();}
  else if(name==='zoom-in')changeZoom(1.22);
  else if(name==='zoom-out')changeZoom(1/1.22);
  else if(name==='zoom-reset'){state.zoom=1;state.pan={x:0,y:0};renderCanvas();}
  else if(name==='fit')fit();
  else if(name==='wire-colors')showMenu(button,Object.entries(wireColors).map(([color,hex])=>`<button class="menu-item${state.wireColor===color?' active':''}" data-action="wire-color" data-value="${color}"><span class="wire-swatch" style="background:${hex}"></span>${color.charAt(0).toUpperCase()+color.slice(1)}</button>`).join(''));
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
  else if(name==='results-csv'||name==='results-json'){if(state.simulation){const csv=name==='results-csv';download(`${cleanName(state.project.name)}-${state.analysis}.${csv?'csv':'json'}`,csv?resultsCSV(state.simulation):JSON.stringify(state.simulation,null,2),csv?'text/csv':'application/json');}}
  else if(name==='new-project')formDialog('New circuit project','new',inputField('name','Project name','Untitled Circuit','required maxlength="120"'),'Create project');
  else if(name==='rename')formDialog('Rename project','rename',inputField('name','Project name',state.project.name,'required maxlength="120"'),'Save name');
  else if(name==='saved-projects')showSaved();
  else if(name==='open-saved'){openProject(value);closeDialog();}
  else if(name==='templates')showTemplates();
  else if(name==='open-template'){openProject(crypto.randomUUID(),fromTemplate(value),templates[value].source);closeDialog();toast(`Opened ${templates[value].name}`);}
  else if(name==='import')byId('import-input').click();
  else if(name==='toggle-board')toggleBoard();
  else if(name==='arrange')arrange();
  else if(name==='add-custom')formDialog('Import custom component','custom',`<p>Set the type identifier, display name, pin offsets, and model. Use a layout-only model or a two-pin resistor.</p>${inputField('type','Type identifier','custom_resistor','required')}<label>Component JSON<textarea name="model" required>${esc(JSON.stringify({name:'Custom resistor',prefix:'RX',model:'resistive',resistance:330,pins:[{id:'p1',name:'Pin 1',x:-38,y:0},{id:'p2',name:'Pin 2',x:38,y:0}]},null,2))}</textarea></label>`,'Import model');
  else if(name==='pcb-layer' && state.mode==='pcb'){state.pcbLayer=state.pcbLayer==='front'?'back':'front';renderCanvasControls();renderCanvas();}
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
  else if(name==='proposal-review')reviewProposal();
  else if(name==='reject-proposal'||name==='apply-proposal')return resolveProposal(name==='apply-proposal');
  else if(name==='agent-prompt')formDialog('Describe a circuit','prompt','<p>Starter suggestions are available for LED blink, RC filters, and four-bit counters.</p><label>Circuit description<textarea name="prompt" placeholder="Build a 4-bit counter with a 1 Hz clock and LEDs" required maxlength="500"></textarea></label>','Suggest circuit');
  else if(name==='agent-analyze') {
    const result=state.simulation;
    const key=Object.keys(result?.frames[0]?.probes??{})[0];
    const values=key&&result.mode!=='ac'?result.frames.map(frame=>frame.probes[key]).filter(Number.isFinite):[];
    showDialog('Simulation summary',`<div class="dialog-body"><p>${result?`${esc(result.mode)} analysis produced ${result.frames.length} sample${result.frames.length===1?'':'s'}.`:'Run a simulation to inspect the circuit.'}</p>${values.length?`<p>${esc(key)} ranges from ${number(Math.min(...values),3)} V to ${number(Math.max(...values),3)} V.</p>`:''}<ul class="inspector-console">${(result?.warnings??validation).map(item=>`<li>${esc(item.message)}</li>`).join('')}</ul></div>`);
  }
  else if(name==='help')showDialog('Ohmwork shortcuts',`<div class="dialog-body">${[['Select','V'],['Draw wire / route trace','W'],['Pan','H or Space + drag'],['Rotate selection','R'],['Duplicate selection','Ctrl+D'],['Delete selection','Delete'],['Undo / redo','Ctrl+Z / Ctrl+Shift+Z'],['Find / replace in editor','Ctrl+F'],['Complete code token','Ctrl+Space'],['Apply circuit code','Ctrl+Enter']].map(([label,key])=>`<div class="keyline"><span>${esc(label)}</span><kbd>${esc(key)}</kbd></div>`).join('')}<p>Click two pins to connect them. Click the canvas between pins to add wire bends. Double-click a switch or button to toggle it.</p></div>`);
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
    const part=partSelected();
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
          const item=pcbGeometry(project).parts.find(item=>item.part.id===part.id);
          if(item)project.pcb.placement[part.id]={x:item.x,y:item.y,rotation:item.rotation??0,footprint:item.footprint,[key]:value};
        } else if(state.mode==='schematic'){const point=position(part);project.schematic[part.id]={x:point.x,y:point.y,rotation:point.rotation,[key]:value};}
        else project.parts.find(item=>item.id===part.id)[key]=value;
      });
    }
    if(target.hasAttribute('data-footprint') && part) commit(project=>{
      const placed=pcbGeometry(project).parts.find(item=>item.part.id===part.id);
      project.pcb.placement[part.id]={x:placed?.x??10,y:placed?.y??12,rotation:placed?.rotation??0,...(target.value?{footprint:target.value}:{})};
    });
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

dialog.addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.target;
  const data=Object.fromEntries(new FormData(form));
  try {
    if(form.dataset.form==='new')openProject(crypto.randomUUID(),emptyProject(data.name.trim()));
    if(form.dataset.form==='rename')commit(project=>{project.name=data.name.trim();});
    if(form.dataset.form==='file') {
      const name=data.name.trim();
      if(Object.hasOwn(state.project.files,name))throw new Error('A file with that name already exists');
      const content=/\.ino$/i.test(name)?'void setup() {\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED_BUILTIN, HIGH);\n  delay(500);\n  digitalWrite(LED_BUILTIN, LOW);\n  delay(500);\n}\n':/\.py$/i.test(name)?'# MicroPython firmware\n':'\n';
      commit(project=>{project.files[name]=content;});
      state.file=name; state.dockTab='firmware'; state.dockSize='normal';render();toast('Firmware source is editable. Compilation and emulation are unavailable.');
    }
    if(form.dataset.form==='analysis') {
      const mode=data.mode;
      if(mode==='transient')commit(project=>{project.simulation={duration:Number(data.duration),step:Number(data.step)};});
      if(mode==='ac') {
        const sweep={from:Number(data.from),to:Number(data.to),samples:Number(data.samples)};
        if(sweep.to<=sweep.from)throw new Error('End frequency must exceed the start frequency');
        state.sweep=sweep;
      }
      state.analysis=mode;
      state.dockTab='scope';state.dockSize='normal';requestSimulation();render();
    }
    if(form.dataset.form==='custom') {
      const key=data.type.trim();
      if(!/^[A-Za-z][\w-]{0,47}$/.test(key)||['constructor','prototype'].includes(key)||definition(state.project,key))throw new Error('Use a new component type identifier');
      const model=JSON.parse(data.model);
      commit(project=>{project.custom[key]=model;});
      state.libTab='components';state.category='Custom';state.search='';byId('component-search').value='';renderTabs();libraryPanel(state.project,state.category,state.search);
    }
    if(form.dataset.form==='hole')commit(project=>{project.pcb.holes.push({x:Number(data.x),y:Number(data.y),diameter:Number(data.diameter)});});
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

byId('import-input').addEventListener('change',async event=>{
  const file=event.target.files[0];
  if(!file)return;
  try {
    if(file.size>5_000_000)throw new Error('Import a project smaller than 5 MB');
    const source=await file.text();
    openProject(crypto.randomUUID(),readProject(source),source.trim().startsWith('{')?undefined:source);
    libraryPanel(state.project,state.category,state.search);
    toast(`Imported ${file.name}`);
  } catch(error){errorToast(error);}finally{event.target.value='';}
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
    else if(key==='r')rotate(); else if(key==='delete'||key==='backspace'){event.preventDefault();deleteSelection();}
    else if(key==='escape'){cancelWire();state.tool='select';select(null);}
    else if(key===' ' && (event.target===document.body||event.target===scene)){event.preventDefault();spacePan=true;canvas.classList.add('tool-pan');}
  }catch(error){errorToast(error);}
});
document.addEventListener('keyup',event=>{if(event.key===' '&&spacePan){spacePan=false;canvas.classList.toggle('tool-pan',state.tool==='pan');}});
window.addEventListener('pagehide',flushFirmware);

for(const element of document.querySelectorAll('[data-icon]'))element.innerHTML=icon(element.dataset.icon);
new ResizeObserver(()=>{renderCanvas();renderScope();}).observe(canvas);
new ResizeObserver(()=>renderScope()).observe(byId('chart-wrap'));
libraryPanel(state.project,state.category,state.search);
requestSimulation();
render();
void refreshAgent();
setInterval(refreshAgent,4000);
