import { catalog, categories, featured, footprints, wireColors } from '../core/catalog.mjs';
import { definition } from '../core/project.mjs';
import { pcbGeometry } from '../core/pcb.mjs';
import { esc, thumbnail } from './drawing.mjs';
import { icon } from './icons.mjs';

export const byId = id => document.getElementById(id);
export const query = selector => document.querySelector(selector);
export const action = (name, text, glyph, value = '', className = 'soft-button', extra = '') => `<button class="${className}" data-action="${name}"${value !== '' ? ` data-value="${esc(value)}"` : ''} ${extra}>${glyph ? icon(glyph) : ''}${text ? `<span>${esc(text)}</span>` : ''}</button>`;
export const section = (title, content, hint = '') => `<section class="inspector-section"><h2>${esc(title)}${hint ? `<span title="${esc(hint)}">${icon('info')}</span>` : ''}</h2>${content}</section>`;
export const empty = (glyph, title, description) => `<div class="empty-state">${icon(glyph)}<strong>${esc(title)}</strong><p>${esc(description)}</p></div>`;
export const modelTag = model => `<span class="model-tag ${model}">${({ electrical: 'Simulated', approximate: 'Approximate', visual: 'Layout only', resistive: 'Resistive' })[model]}</span>`;
export const number = (value, digits = 2) => Number.isFinite(value) ? (Math.abs(value) < 10 ** -digits / 2 ? 0 : value).toFixed(digits) : '—';

export function libraryPanel(project, category, search) {
  const all = Object.keys({ ...catalog, ...project.custom });
  const q = search.toLowerCase().trim();
  const matching = all.filter(type => {
    const model = definition(project,type);
    return (!q || `${type} ${model.name} ${model.category}`.toLowerCase().includes(q)) && (category === 'All' || category === model.category);
  });
  const favorites = q || category !== 'All' ? [] : featured;
  const groups = [[favorites.length ? 'Essentials' : q ? 'Search results' : category, favorites.length ? favorites : matching], ...(!favorites.length ? [] : categories.map(name => [name,matching.filter(type => !favorites.includes(type) && definition(project,type).category === name)]))];
  const tile = type => {
    const model = definition(project,type);
    return `<button class="component-tile" draggable="true" data-action="add-part" data-value="${type}" title="${esc(`${model.name} · Drag or click to add`)}" aria-label="Add ${esc(model.name)}"><span class="tile-art">${thumbnail(type,model)}</span><span class="tile-name">${esc(model.name)}</span></button>`;
  };
  byId('component-results').innerHTML = matching.length ? groups.filter(([,types])=>types.length).map(([group,types])=>`<section class="component-group"><h2 class="section-kicker">${esc(group)}</h2><div class="component-grid">${types.map(tile).join('')}</div></section>`).join('') : empty('search','No components found','Try a component name or another category.');
  byId('library-count').textContent = `${matching.length} component${matching.length === 1 ? '' : 's'}`;
  for (const element of document.querySelectorAll('.library-filters [data-action=category]')) element.classList.toggle('active',element.dataset.value === category);
  const more = query('.more-filter');
  const selectedMore = !['All','Passive','Logic'].includes(category);
  more.classList.toggle('active',selectedMore);
  more.innerHTML = selectedMore ? esc(category) : icon('dots');
}

export function filesPanel(project, file) {
  const entries = ['circuit.cdl',...Object.keys(project.files)];
  byId('project-files').innerHTML = `<div class="file-list"><div class="file-toolbar"><h2 class="section-kicker">Project files</h2>${action('file-new','','plus','','subtle-icon','title="Add a file" aria-label="Add a file"')}</div>${entries.map(name=>action('file-open',name,name==='circuit.cdl'?'filecode':'file',name,`file-row${name===file?' active':''}`)).join('')}<div class="menu-rule"></div>${action('projects','Manage projects','folder','','file-row')}${action('add-custom','Import component model','chip','','file-row')}</div><div class="library-footer">${entries.length} file${entries.length===1?'':'s'}</div>`;
}

export function readings(part, frame, result, transport) {
  const item = frame?.components?.[part.id];
  if (!item) return `<p class="muted-copy">${result?.mode === 'ac' ? 'Select a net or probe in the oscilloscope for AC readings.' : 'No electrical results for this component.'}</p>`;
  const tile = (title,value,unit,full = false) => `<div class="measure-tile${full?' full':''}"><span>${title}</span><strong>${number(value)} ${unit}</strong></div>`;
  return `<div class="measure-grid">${tile('Voltage',item.voltage,'V')}${tile('Current',item.current*1000,'mA')}${tile('Power',item.power*1000,'mW',true)}</div><p class="measure-note">${result.mode==='dc'?'DC operating point':transport==='stopped'?'Transient preview':`Simulation at ${number(frame.time,3)} s`}</p>`;
}

function field(part,key,value) {
  const attrs = `data-field="${key}" aria-label="${esc(value.label)}"`;
  const input = value.kind==='boolean' ? `<input type="checkbox" ${attrs} ${part.props[key]?'checked':''}>` : value.kind==='select' ? `<select ${attrs}>${value.options.map(option=>`<option ${option===part.props[key]?'selected':''}>${esc(option)}</option>`).join('')}</select>` : `<input type="number" step="any" min="${value.min}" max="${value.max}" value="${part.props[key]}" ${attrs}>`;
  return `<label class="field-row"><span>${esc(value.label)}</span><span class="field-control">${input}${value.unit ? `<span class="field-unit">${esc(value.unit)}</span>` : ''}</span></label>`;
}

function coordinate(name, value, key) {
  return `<label><span class="field-unit">${name}</span><span class="field-control"><span class="field-unit">${name}</span><input aria-label="${name} position" type="number" step="any" value="${Math.round(value*100)/100}" data-position="${key}"></span></label>`;
}

export function inspectorPanel(project, state, topology, frame, result) {
  if (state.inspectorTab === 'agent') return agentPanel(project,state);
  const part = state.selection?.kind === 'part' && project.parts.find(part=>part.id===state.selection.id);
  const wire = state.selection?.kind === 'wire' && project.wires.find(wire=>wire.id===state.selection.id);
  const trace = state.selection?.kind === 'trace' && project.pcb.traces[state.selection.id];
  const hole = state.selection?.kind === 'hole' && project.pcb.holes[state.selection.id];
  const heading = (glyph, name, description) => `<div class="inspect-selection"><span class="inspect-art">${icon(glyph)}</span><div class="inspect-heading"><h2 class="inspect-id">${esc(name)}</h2><span class="inspect-type">${esc(description)}</span></div></div>`;
  if (wire) return heading('wire',wire.id,'Jumper wire') + section('Connection',`<div class="field-row"><span>From</span><code>${esc(wire.a)}</code></div><div class="field-row"><span>To</span><code>${esc(wire.b)}</code></div><label class="field-row"><span>Wire color</span><span class="field-control"><select data-wire-color aria-label="Wire color">${Object.keys(wireColors).map(color=>`<option ${color===wire.color?'selected':''}>${color}</option>`).join('')}</select></span></label>`) + section('Actions',`<div class="inspect-buttons">${action('straighten','Straighten','wire')}${action('delete','Delete','trash','','danger-button')}</div>`);
  if (trace) return heading('pcb',`Trace ${Number(state.selection.id)+1}`,`${trace.layer==='front'?'Front':'Back'} copper`) + section('Connection',`<div class="field-row"><span>From</span><code>${esc(trace.a)}</code></div><div class="field-row"><span>To</span><code>${esc(trace.b)}</code></div><div class="field-row"><span>Width</span><code>${trace.width} mm</code></div>`+action('delete','Remove trace','trash','','danger-button'));
  if (hole) return heading('pcb','Mounting hole',`${hole.diameter} mm diameter`) + section('Position',`<div class="field-row"><span>Center</span><code>${hole.x}, ${hole.y} mm</code></div>`+action('delete','Remove hole','trash','','danger-button'));
  if (!part) {
    if (state.mode === 'pcb') return heading('pcb','Board setup',`${project.pcb.width} × ${project.pcb.height} mm · 2 layers`) + section('Dimensions',`<div class="field-pair">${coordinate('Width',project.pcb.width,'width')}${coordinate('Height',project.pcb.height,'height')}</div>`) + section('Routing',`<div class="inspect-buttons">${action('autoroute','Auto-route','wire')}${action('pcb-check','Check board','circle-check')}${action('mounting-hole','Add mounting hole','plus')}</div>`);
    return empty('cursor','No selection','Select a component or wire to inspect its properties.') + section('Circuit',`<div class="field-row"><span>Components</span><code>${project.parts.length}</code></div><div class="field-row"><span>Connections</span><code>${project.wires.length}</code></div><div class="inspect-buttons">${action('analysis-setup','Analysis settings','settings')}${action('arrange','Arrange','grid')}</div>`);
  }
  const model = definition(project,part.type);
  const item = state.mode === 'pcb' && pcbGeometry(project).parts.find(item=>item.part.id===part.id);
  const label = `<div class="inspect-selection"><span class="inspect-art">${thumbnail(part.type,model,part.props)}</span><div class="inspect-heading"><h2 class="inspect-id">${esc(part.id)} ${modelTag(model.model)}</h2><span class="inspect-type">${esc(model.name)}</span></div></div>`;
  const fields = Object.entries(model.props).map(([key,value])=>field(part,key,value)).join('');
  const location = item || (state.mode === 'schematic' ? project.schematic[part.id] : undefined) || part;
  const place = `<div class="field-pair">${coordinate('X',location.x,'x')}${coordinate('Y',location.y,'y')}</div>`;
  const pins = model.pins.map(pin=>{
    const endpoint = `${part.id}.${pin.id}`;
    const net=topology.pinNet.get(endpoint);
    const unused=net.pins.length<2;
    return `<div class="pin-row"><span class="pin-name"><span class="pin-dot"></span>${esc(pin.name)}</span>${action('net-signal',unused?'Open':net.id,'',net.id,unused?'unconnected':'',`title="Plot ${esc(net.id)}"`)}</div>`;
  }).join('');
  const compatible = Object.entries(footprints).filter(([,points])=>points.length===model.pins.length);
  const footprint = `<label class="field-row"><span>Footprint</span><span class="field-control"><select data-footprint aria-label="Footprint"><option value="">${model.footprint?'Default':'Unassigned'}</option>${compatible.map(([name])=>`<option ${project.pcb.placement[part.id]?.footprint===name?'selected':''}>${esc(name)}</option>`).join('')}</select></span></label>`;
  const main = state.mode==='pcb' ? section('PCB footprint',footprint+(item?place:'<p class="muted-copy">Assign a footprint to place this component.</p>')) : (fields ? section('Properties',fields) : '') + section('Placement',place);
  const actions = `<div class="inspect-buttons">${action('rotate','Rotate','rotate')}${state.mode==='pcb'?'':action('duplicate','Duplicate','duplicate')}${action('delete','','trash','','danger-button','aria-label="Delete selected component" title="Delete selected component"')}${['not','and','or','nand','nor','xor','xnor','mux','decoder'].includes(part.type)?action('truth','Truth table','list',part.type):''}</div>`;
  return label + main + section('Connections',pins) + (state.mode==='pcb' ? '' : section('Measurements',`<div id="measurement-values">${readings(part,frame,result,state.transport)}</div>`,'Voltage and current follow the component pin order.')) + section('Actions',actions);
}

function agentPanel(project, state) {
  const status = state.agentOnline ? 'Local API connected' : 'Local API unavailable';
  const proposal = state.proposal ? `<p class="muted-copy">${esc(state.proposal.title)}</p>${action('proposal-review','Review changes','eye','','solid-button action-wide')}` : '<p class="muted-copy">Submitted agent changes will appear here for review.</p>';
  return empty('sparkles','Agent workspace','Share the circuit with an external coding assistant and review proposed edits here.') + section('Connection',`<div class="field-row"><span>${status}</span>${state.agentOnline?'<span class="status-dot"></span>':''}</div><div class="inspect-buttons">${action('publish','Share current circuit','upload','','soft-button action-wide')}${action('copy-agent','Copy agent instructions','filecode','','soft-button action-wide')}</div>`) + section('Proposed changes',proposal) + section('Circuit assistant',`<p class="muted-copy">Suggest a starter circuit from a short description or inspect the current simulation.</p><div class="inspect-buttons">${action('agent-prompt','Describe a circuit','sparkles','','soft-button action-wide')}${action('agent-analyze','Inspect simulation','wave','','soft-button action-wide')}</div>`);
}

export function consolePanel(result, validation, error, logs) {
  const notes = [...(result?.warnings ?? validation), ...(error ? [{level:'error',message:error}] : []), ...logs];
  const simulation = result ? `${result.mode==='dc'?'DC operating point':result.mode==='ac'?'AC sweep':'Transient analysis'} · ${result.frames.length} ${result.frames.length===1?'sample':'samples'}` : 'Simulation results';
  byId('console-pane').innerHTML = `<div class="log-summary">${action('analysis-setup','Analysis settings','settings')}${action('results-csv','Export CSV','download','','soft-button',result?'':'disabled')}${action('results-json','Export JSON','download','','soft-button',result?'':'disabled')}</div><div class="log-row"><span class="log-type">Analysis</span><span>${simulation}</span></div>${notes.length ? notes.map(note=>`<div class="log-row ${note.level}"><span class="log-type">${esc(note.level)}</span><span>${esc(note.message)}</span></div>`).join('') : '<div class="log-row"><span class="log-type">Check</span><span>No electrical warnings.</span></div>'}`;
}
