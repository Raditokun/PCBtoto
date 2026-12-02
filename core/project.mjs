import { catalog, defaultProps, footprints, wireColors } from './catalog.mjs';
import { digitalProfiles } from './physical.mjs';
import { boardIndex, boardLocal, boardPoint, boardTypes, closestHole, defaultRails } from './prototyping.mjs';
export { board, holes } from './prototyping.mjs';
const identifier = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
const safeKey = value => typeof value === 'string' && identifier.test(value) && !['constructor', 'prototype'].includes(value);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const issue = (message, line) => { throw new Error(line ? `Line ${line}: ${message}` : message); };
const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const string = (value, length) => typeof value === 'string' && value.trim() && value.length <= length;
export const copy = value => structuredClone(value);

export function definition(project, type) {
  return Object.hasOwn(catalog, type) ? catalog[type] : Object.hasOwn(project.custom ?? {}, type) ? project.custom[type] : undefined;
}

export const defaultPcbRules={ clearance:.25,edge:.35,padDiameter:1.7,drill:.8,traceWidth:.32,viaDiameter:.75,viaDrill:.35 };

function emptyPCB() {
  return {width:60,height:40,placement:{},traces:[],holes:[],vias:[],nodes:[],zones:[],silk:[],rules:{...defaultPcbRules}};
}

export function emptyProject(name = 'Untitled Circuit') {
  return { version: 1, name, board: true, boards: [], parts: [], wires: [], junctions: [], labels: [], groups: {}, probes: [], ports: [], assertions: [], stimuli: [], custom: {}, files: {}, schematic: {}, schematicRoutes: {}, simulation: { duration: 2, step: 0.01 }, pcb: emptyPCB() };
}

export function addPart(project, type, x, y, properties = {}) {
  const model = definition(project, type);
  if (!model) issue(`Unknown component type ${type}`);
  const used = new Set(project.parts.map(part => part.id));
  let index = 1;
  while (used.has(`${model.prefix}${index}`)) index++;
  const component = { id: `${model.prefix}${index}`, type, x, y, rotation: 0, props: { ...defaultProps(model), ...properties } };
  project.parts.push(component);
  return component;
}

export function pinPoint(component, pin) {
  const angle = component.rotation * Math.PI / 180;
  return { x: component.x + pin.x * Math.cos(angle) - pin.y * Math.sin(angle), y: component.y + pin.x * Math.sin(angle) + pin.y * Math.cos(angle) };
}

export function snapComponent(project, component) {
  const candidates = [{ x: Math.round(component.x / 5) * 5, y: Math.round(component.y / 5) * 5 }];
  const index = boardIndex(project);
  if (!index.layouts.length) return candidates[0];
  const pins = definition(project, component.type).pins;
  for (const pin of pins) {
    const point = pinPoint(component, pin);
    const hole = closestHole(index, point, 11);
    if (hole) candidates.push({ x: component.x + hole.x - point.x, y: component.y + hole.y - point.y });
  }
  const score = candidate => {
    const seated = pins.map(pin => closestHole(index, pinPoint({ ...component, ...candidate }, pin), 3.25)).filter(Boolean);
    return new Set(seated.map(hole => hole.id)).size;
  };
  return candidates.reduce((best, candidate) => score(candidate) > score(best) ? candidate : best);
}

export function endpointPoint(project, endpoint, positions) {
  if (endpoint.startsWith('@')) return boardIndex(project).points.get(endpoint);
  if (endpoint.startsWith('&')) return project.junctions?.find(junction => `&${junction.id}` === endpoint);
  const [id, terminal] = endpoint.split('.');
  const component = project.parts.find(part => part.id === id);
  const pin = component && definition(project, component.type).pins.find(item => item.id === terminal);
  return pin && pinPoint(positions?.[id] ? { ...component, ...positions[id] } : component, pin);
}

export function movePrototypingBoard(project, id, position) {
  const entry = project.boards.find(board => board.id === id);
  if (!entry) return;
  const { touching } = buildNets(project);
  const moved = { ...entry, ...position };
  const transform = point => {
    const local = boardLocal(entry, point.x, point.y);
    return boardPoint(moved, local.x, local.y);
  };
  for (const part of project.parts) {
    const seats = definition(project, part.type).pins.map(pin => touching.get(`${part.id}.${pin.id}`)).filter(Boolean);
    if (seats.length && seats.every(hole => hole.startsWith(`@${id}.`))) Object.assign(part, transform(part), { rotation: (part.rotation + moved.rotation - entry.rotation + 360) % 360 });
  }
  Object.assign(entry, moved);
}

export function removeEndpoints(project, predicate) {
  project.wires = project.wires.filter(wire => !predicate(wire.a) && !predicate(wire.b));
  project.probes = project.probes.filter(probe => !predicate(probe.a) && !predicate(probe.b));
  project.ports = project.ports.filter(port => !predicate(port.pin));
  project.labels = project.labels.filter(label => !predicate(label.pin));
  for(const id of Object.keys(project.schematicRoutes??{}))if(id.split('|').some(predicate))delete project.schematicRoutes[id];
  project.assertions = project.assertions.filter(check => {
    if(check.kind==='pin'||check.kind==='component')return !predicate(check.target);
    if(check.kind==='probe')return project.probes.some(probe=>probe.name===check.target);
    return /^(GND|N\d+)$/i.test(check.target)||project.labels.some(label=>label.name.toUpperCase()===check.target.toUpperCase());
  });
}

const prefixes = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, meg: 1e6, G: 1e9, T: 1e12 };
const nativeUnits = { 'µF': ['F', 1e-6], mH: ['H', 1e-3], mA: ['A', 1e-3], mV: ['V', 1e-3], ns: ['s', 1e-9] };
export function engineeringValue(value, unit = '') {
  if (typeof value !== 'string') return value;
  const match = value.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(meg|[pnuµμmkKMGT])?(Ω|ohm|F|H|V|W|A|Hz|s|%)?$/i);
  if (!match) return value;
  const [, digits, prefix, suffix] = match;
  if (!prefix && !suffix) return Number(digits);
  const [base, divisor] = nativeUnits[unit] ?? [unit, 1];
  const canonical = value => value?.toLowerCase() === 'ohm' ? 'ω' : value?.toLowerCase();
  if (suffix && base && canonical(suffix) !== canonical(base)) return value;
  const scale = prefix ? prefixes[prefix] ?? prefixes[prefix.toLowerCase()] : 1;
  return Number((Number(digits) * scale / divisor).toPrecision(14));
}

function validateCustom(custom) {
  if (!plain(custom) || Object.keys(custom).length > 80) issue('Custom models must be an object with at most 80 definitions');
  for (const [key, model] of Object.entries(custom)) {
    if (!safeKey(key) || Object.hasOwn(catalog, key) || !plain(model) || !string(model.name, 70) || !safeKey(model.prefix) || !['visual', 'resistive','digital','spice'].includes(model.model)) issue(`Invalid custom model ${key}`);
    if (!Array.isArray(model.pins) || model.pins.length < 1 || model.pins.length > 64) issue(`${key} needs 1–64 pins`);
    const ids = new Set(), numbers=new Set();
    for (const pin of model.pins) {
      if (!plain(pin) || !safeKey(pin.id) || ids.has(pin.id) || !finite(pin.x, -200, 200) || !finite(pin.y, -200, 200) || !string(pin.name, 70)) issue(`Invalid pin in ${key}`);
      pin.number??=ids.size+1;
      if(!Number.isInteger(pin.number)||pin.number<1||pin.number>999||numbers.has(pin.number))issue(`Invalid pin number in ${key}`);
      if(pin.role!==undefined&&!['input','output','power','ground','nc','passive'].includes(pin.role))issue(`Invalid terminal role in ${key}`);
      ids.add(pin.id);
      numbers.add(pin.number);
    }
    model.category = 'Custom';
    model.footprint = model.footprint ?? '';
    if (model.footprint && model.footprint!=='Custom' && footprints[model.footprint]?.length !== model.pins.length) issue(`Invalid footprint for ${key}`);
    if (model.footprint==='Custom'&&!model.footprintData)issue(`${key} needs custom pad coordinates`);
    if(model.footprintData!==undefined) {
      if(!Array.isArray(model.footprintData)||model.footprintData.length!==model.pins.length||model.footprintData.some(pad=>!plain(pad)||!finite(pad.x,-250,250)||!finite(pad.y,-250,250)||!finite(pad.diameter,.15,50)||!finite(pad.drill,0,pad.diameter-.1)))issue(`Invalid custom footprint pads for ${key}`);
      if(!model.footprint)model.footprint='Custom';
    }
    if(model.package!==undefined&&!string(model.package,70))issue(`Invalid package for ${key}`);
    if(model.datasheet!==undefined&&(!string(model.datasheet,350)||!/^https?:\/\/[^\s]+$/i.test(model.datasheet)))issue(`Invalid datasheet URL for ${key}`);
    if(model.appearance!==undefined) {
      const {shape,color,width,height,label}=model.appearance;
      if(!['rectangle','circle'].includes(shape)||!/^#[\da-f]{6}$/i.test(color)||!finite(width,8,400)||!finite(height,8,400)||(label!==undefined&&!string(label,35)))issue(`Invalid component artwork for ${key}`);
    }
    if (model.model === 'resistive' && (model.pins.length !== 2 || !finite(model.resistance, 0.001, 1e12))) issue(`${key} needs two pins and a resistance in ohms`);
    delete model.digital;delete model.analog;delete model.power;delete model.primitive;
    model.props = model.model==='resistive'?{resistance:{label:'Resistance',value:model.resistance,unit:'Ω',min:.001,max:1e12,kind:'number'}}:{};
    if(model.model==='digital') {
      const logic=model.logic;
      const profile=plain(logic)&&Object.hasOwn(digitalProfiles,logic.family)&&digitalProfiles[logic.family];
      const supply=logic?.supply;
      const pinOf=id=>model.pins.find(pin=>pin.id===id);
      const inputs=model.pins.filter(pin=>pin.role==='input').map(pin=>pin.id);
      const outputs=model.pins.filter(pin=>pin.role==='output').map(pin=>pin.id);
      if(!profile||!plain(supply)||pinOf(supply.positive)?.role!=='power'||pinOf(supply.negative)?.role!=='ground'||!finite(supply.min,.1,100)||!finite(supply.max,supply.min,100)||!outputs.length||!Array.isArray(logic.rows)||!logic.rows.length||logic.rows.length>512)issue(`Invalid truth-table supply or pin roles for ${key}`);
      for(const row of logic.rows) {
        if(!plain(row)||!plain(row.if)||!plain(row.then)||Object.entries(row.if).some(([pin,value])=>!inputs.includes(pin)||![0,1,'X'].includes(value))||Object.entries(row.then).some(([pin,value])=>!outputs.includes(pin)||![0,1,'X','Z'].includes(value)))issue(`Invalid truth-table row for ${key}`);
      }
      model.power={positive:supply.positive,negative:supply.negative,min:supply.min,max:supply.max};
      model.digital={family:logic.family,behavior:'custom',outputs,profile,rows:logic.rows};
      model.props={delay:{label:'Propagation delay',value:profile.delay,unit:'ns',min:0,max:1e8,kind:'number'}};
    }
    if(model.model==='spice') {
      const device=model.device;
      const type=device?.type;
      const required=type==='D'?['anode','cathode']:['e','b','c'];
      if(!['D','NPN','PNP'].includes(type)||model.pins.length!==required.length||required.some(pin=>!ids.has(pin))||!finite(device.is,1e-35,1e-3)||!finite(device.n,.1,20)||!finite(device.rs,0,1e6)||!finite(device.bf,1,10000))issue(`Invalid imported SPICE diode or BJT model ${key}`);
      model.analog={kind:type==='D'?'spiceDiode':'bjt',...(type==='D'?{}:{polarity:type}),spice:device};
      if(type!=='D')model.props.gain={label:'Nominal DC gain',value:device.bf,unit:'',min:1,max:10000,kind:'number'};
    }
  }
}

export function footprintPads(model, footprint=undefined) {
  const name=footprint??model.footprint;
  if(name==='Custom')return model.footprintData;
  return Object.hasOwn(footprints,name)?footprints[name].map(([x,y])=>({x,y})):undefined;
}

export function validateProject(input) {
  if (!plain(input) || input.version !== 1 || !string(input.name, 120)) issue('Expected a version 1 Ohmwork project with a name');
  const project = { ...emptyProject(input.name), ...copy(input) };
  if (typeof project.board !== 'boolean') issue('Board must be true or false');
  validateCustom(project.custom);
  if(plain(project.pcb))project.pcb={...emptyPCB(),...project.pcb,rules:{...defaultPcbRules,...project.pcb.rules}};
  const { parts, wires, probes, ports, boards, junctions, labels, groups, assertions, stimuli, files, schematic, schematicRoutes, simulation, pcb } = project;
  if (!Array.isArray(parts) || parts.length > 350 || !Array.isArray(wires) || wires.length > 2000 || !Array.isArray(probes) || probes.length > 100 || !Array.isArray(ports) || ports.length > 100) issue('Invalid component, wire, probe or port list');
  if (!Array.isArray(boards) || boards.length > 16 || !Array.isArray(junctions) || junctions.length > 500 || !Array.isArray(labels) || labels.length > 1000 || !plain(groups) || !Array.isArray(assertions) || assertions.length > 100 || !Array.isArray(stimuli) || stimuli.length > 1000) issue('Invalid prototyping, label or test list');
  const boardIds = new Set();
  for (const board of boards) {
    if (!plain(board) || !safeKey(board.id) || boardIds.has(board.id) || !Object.hasOwn(boardTypes,board.type) || !finite(board.x,-10000,10000) || !finite(board.y,-10000,10000) || ![0,90,180,270].includes(board.rotation ?? 0)) issue(`Invalid prototyping board ${board?.id ?? ''}`);
    board.rotation ??= 0;
    board.rails ??= defaultRails(board.type);
    board.cuts ??= [];
    if (!(defaultRails(board.type) === 'none' ? board.rails === 'none' : ['split','continuous'].includes(board.rails))) issue(`Invalid power rails for ${board.id}`);
    if (!Array.isArray(board.cuts) || board.cuts.length > 300 || board.cuts.some(cut => board.type !== 'stripboard' || typeof cut !== 'string' || !/^[A-N](?:[2-9]|1[0-9]|2[0-4])$/.test(cut))) issue(`Invalid stripboard cut on ${board.id}`);
    boardIds.add(board.id);
  }
  if (!plain(simulation) || !finite(simulation.duration, 0.000000001, 10000) || !finite(simulation.step, 0.000000001, simulation.duration) || simulation.duration / simulation.step > 10000.001) issue('Invalid simulation timing (maximum 10,001 samples)');
  if(simulation.adaptive!==undefined&&typeof simulation.adaptive!=='boolean')issue('The adaptive simulation setting must be true or false');
  if (!plain(files) || Object.keys(files).length > 50 || Object.entries(files).some(([name, content]) => !/^[\w-][\w.-]{0,60}\.(?:ino|cpp|c|h|hpp|py|txt|md)$/i.test(name) || typeof content !== 'string' || content.length > 100000)) issue('Invalid firmware or text files');
  const ids = new Set();
  const partEndpoints = new Set();
  const pinAliases = new Map();
  const endpoints = new Set(boardIndex(project).points.keys());
  for (const junction of junctions) {
    const endpoint = `&${junction?.id}`;
    if (!plain(junction) || !safeKey(junction.id) || endpoints.has(endpoint) || !finite(junction.x,-10000,10000) || !finite(junction.y,-10000,10000)) issue(`Invalid junction ${junction?.id ?? ''}`);
    endpoints.add(endpoint);
  }
  for (const part of parts) {
    const model = plain(part) && definition(project, part.type);
    if (!model || !safeKey(part.id) || ids.has(part.id)) issue(`Invalid or duplicate component ${part?.id ?? ''}`);
    if (!finite(part.x, -10000, 10000) || !finite(part.y, -10000, 10000) || ![0, 90, 180, 270].includes(part.rotation ?? 0)) issue(`Invalid position or rotation for ${part.id}`);
    if (part.note !== undefined && !string(part.note, 180)) issue(`Invalid annotation for ${part.id}`);
    if(part.locked!==undefined&&typeof part.locked!=='boolean')issue(`Invalid layout lock for ${part.id}`);
    if(part.locked===false)delete part.locked;
    part.rotation ??= 0;
    part.props ??= {};
    if (!plain(part.props)) issue(`Invalid properties for ${part.id}`);
    for (const key of Object.keys(part.props)) if (!Object.hasOwn(model.props, key)) issue(`Unknown property ${part.id}.${key}`);
    part.props = { ...defaultProps(model), ...part.props };
    for (const [key, field] of Object.entries(model.props)) {
      const value = field.kind === 'number' ? engineeringValue(part.props[key], field.unit) : part.props[key];
      const valid = field.kind === 'number' ? finite(value, field.min, field.max) : field.kind === 'boolean' ? typeof value === 'boolean' : field.options.includes(value);
      if (!valid) issue(`Invalid value for ${part.id}.${key}${field.kind === 'number' ? ` (${field.min}–${field.max})` : ''}`);
      part.props[key] = value;
    }
    ids.add(part.id);
    for (const pin of model.pins) {
      const endpoint = `${part.id}.${pin.id}`;
      endpoints.add(endpoint);partEndpoints.add(endpoint);
      if(pin.number)pinAliases.set(`${part.id}.${pin.number}`,endpoint);
    }
  }
  const canonical=pin=>pinAliases.get(pin)??pin;
  for(const [items,keys] of [[wires,['a','b']],[labels,['pin']],[ports,['pin']],[probes,['a','b']]])for(const item of items)if(plain(item))for(const key of keys)if(Object.hasOwn(item,key))item[key]=canonical(item[key]);
  for(const check of assertions)if(check?.kind==='pin')check.target=canonical(check.target);
  const grouped = new Set();
  for (const [group, members] of Object.entries(groups)) {
    if (!safeKey(group) || !Array.isArray(members) || members.length < 2 || new Set(members).size !== members.length || members.some(member => !ids.has(member) || grouped.has(member))) issue(`Invalid component group ${group}`);
    members.forEach(member => grouped.add(member));
  }
  for (const label of labels) if (!plain(label) || !safeKey(label.name) || /^N\d+$/i.test(label.name) || !endpoints.has(label.pin)) issue('Invalid net label. Use an endpoint and a name other than a generated N-number.');
  const wireIds = new Set();
  for (const wire of wires) {
    if (!plain(wire) || !safeKey(wire.id) || wireIds.has(wire.id) || !endpoints.has(wire.a) || !endpoints.has(wire.b) || wire.a === wire.b || !Object.hasOwn(wireColors, wire.color)) issue(`Invalid wire ${wire?.id ?? ''} (${wire?.a ?? '?'} to ${wire?.b ?? '?'})`);
    if(wire.kind!==undefined&&wire.kind!=='solder')issue(`Invalid connection style on ${wire.id}`);
    wire.points ??= [];
    if (!Array.isArray(wire.points) || wire.points.length > 80 || wire.points.some(point => !plain(point) || !finite(point.x, -10000, 10000) || !finite(point.y, -10000, 10000))) issue(`Invalid route on ${wire.id}`);
    wireIds.add(wire.id);
  }
  const probeNames = new Set();
  for (const probe of probes) {
    if (!plain(probe) || !string(probe.name, 80) || probeNames.has(probe.name) || !endpoints.has(probe.a) || (probe.b !== undefined && !endpoints.has(probe.b))) issue('Invalid or duplicate voltage probe');
    probeNames.add(probe.name);
  }
  const portNames = new Set();
  for (const port of ports) {
    if (!plain(port) || !string(port.name, 80) || portNames.has(port.name) || !['input', 'output'].includes(port.kind) || !endpoints.has(port.pin)) issue('Invalid or duplicate input or output port');
    portNames.add(port.name);
  }
  const netNames = new Set(labels.map(label => label.name.toUpperCase()));
  for (const assertion of assertions) {
    if (!plain(assertion) || !finite(assertion.time,0,simulation.duration) || !['net','pin','probe','component'].includes(assertion.kind) || !string(assertion.target,80)) issue('Invalid assertion');
    const [part,metric]=assertion.target.split('.');
    const target = assertion.kind === 'pin' ? endpoints.has(assertion.target) : assertion.kind === 'probe' ? probeNames.has(assertion.target) : assertion.kind==='component'?ids.has(part)&&['voltage','current','power'].includes(metric):netNames.has(assertion.target.toUpperCase()) || /^(GND|N\d+)$/i.test(assertion.target);
    const logic = Object.hasOwn(assertion,'logic');
    const bounded = Object.hasOwn(assertion,'min') || Object.hasOwn(assertion,'max');
    if (!target || logic === bounded || (logic && (assertion.kind==='component'||![0,1,'X','Z'].includes(assertion.logic))) || (assertion.min !== undefined && !finite(assertion.min,-1e9,1e9)) || (assertion.max !== undefined && !finite(assertion.max,-1e9,1e9)) || (assertion.min ?? -Infinity) > (assertion.max ?? Infinity)) issue(`Invalid bounds or target on assertion ${assertion.target}`);
  }
  for (const stimulus of stimuli) {
    const component = plain(stimulus) && parts.find(part => part.id === stimulus.part);
    const field = component && definition(project,component.type).props[stimulus.property];
    if (!component || !field || !finite(stimulus.time,0,simulation.duration)) issue('Invalid test stimulus');
    stimulus.value = field.kind === 'number' ? engineeringValue(stimulus.value,field.unit) : stimulus.value;
    const valid = field.kind === 'number' ? finite(stimulus.value,field.min,field.max) : field.kind === 'boolean' ? typeof stimulus.value === 'boolean' : field.options.includes(stimulus.value);
    if (!valid) issue(`Invalid stimulus value for ${stimulus.part}.${stimulus.property}`);
  }
  if (!plain(schematic)) issue('Invalid schematic placement');
  for (const [id, point] of Object.entries(schematic)) if (!ids.has(id) || !plain(point) || !finite(point.x, -10000, 10000) || !finite(point.y, -10000, 10000) || ![0, 90, 180, 270].includes(point.rotation ?? 0)) issue(`Invalid schematic placement for ${id}`);
  if(!plain(schematicRoutes)||Object.keys(schematicRoutes).length>2000)issue('Invalid schematic routes');
  const routePoint=(point,bound=10000)=>plain(point)&&finite(point.x,-bound,bound)&&finite(point.y,-bound,bound);
  for(const [id,route] of Object.entries(schematicRoutes)) {
    const [a,b,...extra]=id.split('|');
    if(extra.length||!(a<b)||!partEndpoints.has(a)||!partEndpoints.has(b)||!plain(route)||!routePoint(route.from,10200)||!routePoint(route.to,10200)||
      !Array.isArray(route.points)||route.points.length>80||route.points.some(point=>!routePoint(point,10200))||
      (route.color!==undefined&&!Object.hasOwn(wireColors,route.color)))issue('Invalid schematic route');
  }
  if (!plain(pcb) || !finite(pcb.width, 10, 500) || !finite(pcb.height, 10, 500) || !plain(pcb.placement) || !Array.isArray(pcb.traces) || !Array.isArray(pcb.holes) || pcb.traces.length > 3000 || pcb.holes.length > 100) issue('Invalid PCB settings');
  const {rules}=pcb;
  if(!plain(rules)||!finite(rules.clearance,.05,5)||!finite(rules.edge,.05,5)||!finite(rules.padDiameter,.5,12)||!finite(rules.drill,.2,rules.padDiameter-.15)||!finite(rules.traceWidth,.1,5)||!finite(rules.viaDiameter,.4,12)||!finite(rules.viaDrill,.15,rules.viaDiameter-.1))issue('Invalid PCB clearance, trace, pad or drill settings');
  if(!Array.isArray(pcb.vias)||pcb.vias.length>500||!Array.isArray(pcb.nodes)||pcb.nodes.length>1500||!Array.isArray(pcb.zones)||pcb.zones.length>8||!Array.isArray(pcb.silk)||pcb.silk.length>100)issue('Invalid PCB vias, routing nodes, copper zones or silkscreen');
  for (const [id, placement] of Object.entries(pcb.placement)) {
    const component = parts.find(part => part.id === id);
    if (!component || !plain(placement) || !finite(placement.x, -500, 1000) || !finite(placement.y, -500, 1000) || !finite(placement.rotation??0,-360,360)) issue(`Invalid PCB placement for ${id}`);
    if(placement.side!==undefined&&!['front','back'].includes(placement.side))issue(`Invalid PCB side for ${id}`);
    const model=definition(project,component.type);
    if(placement.pads!==undefined && (!Array.isArray(placement.pads)||placement.pads.length!==model.pins.length||placement.pads.some(pad=>!plain(pad)||!finite(pad.x,-250,250)||!finite(pad.y,-250,250)||!finite(pad.diameter,.15,50)||!finite(pad.drill,0,pad.diameter-.1))))issue(`Invalid imported pads for ${id}`);
    if (placement.footprint !== undefined && (typeof placement.footprint !== 'string' || placement.footprint.length > 120)) issue(`Invalid footprint name for ${id}`);
    if (placement.footprint && !placement.pads && footprintPads(model,placement.footprint)?.length !== model.pins.length) issue(`Incompatible footprint for ${id}`);
    const {x,y,rotation,side,footprint,pads}=placement;
    pcb.placement[id]={x,y,...(rotation===undefined?{}:{rotation}),...(side===undefined?{}:{side}),...(footprint===undefined?{}:{footprint}),
      ...(pads===undefined?{}:{pads:pads.map(({x,y,diameter,drill})=>({x,y,diameter,drill}))})};
  }
  const routingPoints=new Set(partEndpoints);
  for(const [records,via] of [[pcb.vias,true],[pcb.nodes,false]])for(const item of records) {
    const endpoint=`~${item?.id}`;
    if(!plain(item)||!safeKey(item.id)||routingPoints.has(endpoint)||!partEndpoints.has(item.anchor)||!finite(item.x,-500,1000)||!finite(item.y,-500,1000))issue('Invalid PCB routing point or via');
    if(via) {
      item.size??=rules.viaDiameter;item.drill??=rules.viaDrill;
      if(!finite(item.size,.4,12)||!finite(item.drill,.15,item.size-.1))issue(`Invalid via size for ${item.id}`);
    } else if(!['front','back'].includes(item.layer))issue(`Invalid layer for PCB junction ${item.id}`);
    routingPoints.add(endpoint);
  }
  for(const zone of pcb.zones)if(!plain(zone)||!partEndpoints.has(zone.anchor)||!['front','back'].includes(zone.layer)||!finite(zone.x,0,pcb.width)||!finite(zone.y,0,pcb.height)||!finite(zone.width,.5,pcb.width-zone.x+.001)||!finite(zone.height,.5,pcb.height-zone.y+.001))issue('Invalid copper pour rectangle or net');
  for(const label of pcb.silk)if(!plain(label)||!string(label.text,48)||!/^[a-z0-9 ./:_+\-]+$/i.test(label.text)||!finite(label.x,0,pcb.width)||!finite(label.y,0,pcb.height)||!finite(label.size,.5,10)||!['front','back'].includes(label.layer))issue('Invalid silkscreen label');
  for (const trace of pcb.traces) if (!plain(trace) || !routingPoints.has(trace.a) || !routingPoints.has(trace.b) || trace.a === trace.b || !['front','back'].includes(trace.layer) || !finite(trace.width, 0.1, 5) || !Array.isArray(trace.points) || trace.points.length > 80 || trace.points.some(point => !plain(point) || !finite(point.x, -500, 1000) || !finite(point.y, -500, 1000))) issue('Invalid PCB trace');
  for (const hole of pcb.holes) if (!plain(hole) || !finite(hole.x, -500, 1000) || !finite(hole.y, -500, 1000) || !finite(hole.diameter, 0.3, 20)) issue('Invalid PCB mounting hole');
  return project;
}

function scalar(token) {
  if (token.startsWith('"')) return JSON.parse(token);
  if (token === 'true' || token === 'false') return token === 'true';
  if (token !== '' && Number.isFinite(Number(token))) return Number(token);
  return token;
}

function options(tokens, line) {
  return Object.fromEntries(tokens.map(token => {
    const index = token.indexOf('=');
    if (index < 1 || !safeKey(token.slice(0, index))) issue(`Expected key=value, found ${token}`, line);
    return [token.slice(0, index), scalar(token.slice(index + 1))];
  }));
}

const valueToken = value => typeof value === 'string' && !/^[A-Za-z][\w-]*$/.test(value) ? JSON.stringify(value) : String(value);
const via = (value, line) => typeof value === 'string' ? value.split(';').map(pair => {
  const values = pair.split(',');
  if (values.length !== 2 || values.some(item => item === '' || !Number.isFinite(Number(item)))) issue('Use via=x,y;x,y for wire bends', line);
  return { x: Number(values[0]), y: Number(values[1]) };
}) : [];

function tokenize(line, index) {
  const regex = /\s*(#.*$|(?:[^\s"#]+|"(?:[^"\\]|\\.)*")+)/y;
  const tokens = [];
  let offset = 0;
  while (offset < line.length) {
    regex.lastIndex = offset;
    const match = regex.exec(line);
    if (!match) issue('Unclosed string or invalid token', index);
    if (match[1].startsWith('#')) break;
    tokens.push(match[1]);
    offset = regex.lastIndex;
  }
  return tokens;
}

export function parseCDL(source, { logical = false, placeOmitted = false } = {}) {
  if (typeof source !== 'string' || source.length > 1000000) issue('Circuit Description must be text under 1 MB');
  const project = emptyProject();
  if (logical) project.board = false;
  const lines = source.split(/\r?\n/).flatMap((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return [];
    if (line.startsWith('meta ')) return [{ command: 'meta', args: [line.slice(5)], line: index + 1 }];
    const tokens = tokenize(line, index + 1);
    return [{ command: tokens[0], args: tokens.slice(1), line: index + 1 }];
  });
  const modules = new Map();
  const entries = [];
  let active;
  for (const entry of lines) {
    if (entry.command === 'module') {
      if (active || !safeKey(entry.args[0]) || modules.has(entry.args[0])) issue('Invalid or nested module', entry.line);
      active = [];
      modules.set(entry.args[0], { entries: active, params: options(entry.args.slice(1), entry.line) });
    } else if (entry.command === 'end') {
      if (!active) issue('Unexpected end', entry.line);
      active = undefined;
    } else (active ?? entries).push(entry);
  }
  if (active) issue('Missing end for module');
  const globals = Object.create(null);
  let hasTitle = false;
  let hasBoardDirective = false, hasOmittedPose = false;
  const omitted = new Set();
  let instructionsLeft = 20000;
  let charactersLeft = 4000000;
  const emissionLimits = {boards:16,junctions:500,labels:1000,assertions:100,stimuli:1000,probes:100,ports:100};
  function emit(collection, record) {
    if (project[collection].length >= emissionLimits[collection]) issue(`Circuit exceeds the ${collection} limit`);
    project[collection].push(record);
  }
  function spendCharacters(count, line) {
    charactersLeft -= count;
    if (charactersLeft < 0) issue('Expanded CDL exceeds the text budget', line);
  }
  function execute(list, values, prefix = '', offset = { x: 0, y: 0 }, depth = 0, placeInstance = false) {
    if (depth > 8) issue('Circuit modules may nest up to eight levels');
    for (const { command, args: tokens, line } of list) {
      if (--instructionsLeft < 0) issue('Expanded CDL exceeds the instruction budget', line);
      try {
        const substitute = token => {
          spendCharacters(token.length, line);
          return token.replace(/"(?:[^"\\]|\\.)*"|\$([A-Za-z][\w-]*)/g, (match, key) => {
            if (!key) return match;
            if (!Object.hasOwn(values, key)) issue(`Undefined parameter ${key}`);
            const replacement = valueToken(values[key]);
            spendCharacters(replacement.length, line);
            return replacement;
          });
        };
        const args = command === 'meta' ? tokens : tokens.map(substitute);
        const [a, b, c, d, e, ...rest] = args;
        const endpoint = key => key?.startsWith('&') ? `&${prefix}${key.slice(1)}` : key && !key.startsWith('@') ? `${prefix}${key}` : key;
        if (command === 'param') Object.assign(values, options(args, line));
        else if (command === 'circuit' && !prefix && !hasTitle && args.length === 1) { project.name = scalar(a); hasTitle = true; }
        else if (command === 'board' && !prefix && ['on','off'].includes(a) && args.length === 1) {
          project.board = a === 'on';
          hasBoardDirective = true;
        }
        else if (command === 'breadboard' && !prefix && c === 'at' && d !== undefined && e !== undefined) {
          const { rotate = 0, rails = defaultRails(b), cuts = '', ...unknown } = options(rest,line);
          if (Object.keys(unknown).length || typeof cuts !== 'string') issue('Invalid breadboard option');
          emit('boards',{ id:a,type:b,x:Number(d),y:Number(e),rotation:rotate,rails,cuts:cuts?cuts.split(','):[] });
        } else if (command === 'junction' && (b === 'at' && args.length === 4 || logical && args.length === 1)) {
          if (b !== 'at') hasOmittedPose = true;
          emit('junctions',{ id:`${prefix}${a}`,x:b==='at'?Number(c)+offset.x:0,y:b==='at'?Number(d)+offset.y:0 });
          const junction = project.junctions.at(-1);
          if (placeOmitted && (b !== 'at' || placeInstance && finite(junction.x,-10000,10000) && finite(junction.y,-10000,10000))) omitted.add(junction);
        } else if (command === 'net' && args.length >= 2) {
          for (const pin of args.slice(1)) emit('labels',{ name:a,pin:endpoint(pin) });
        } else if (command === 'assert' && a === 'at' && args.length >= 5) {
          const checks = options(args.slice(4),line);
          if (Object.keys(checks).some(key=>!['min','max','logic'].includes(key))) issue('Unknown assertion option');
          const units={voltage:'V',current:'A',power:'W'};
          const unit=c==='component'?units[d.split('.').at(-1)]: 'V';
          for (const key of ['min','max']) if (Object.hasOwn(checks,key)) checks[key]=engineeringValue(checks[key],unit);
          emit('assertions',{ time:engineeringValue(scalar(b),'s'),kind:c,target:c==='pin'||c==='component'?endpoint(d):scalar(d),...checks });
        } else if (command === 'stimulus' && a === 'at' && args.length === 4) {
          const [part,property] = c.split('.');
          const keys=options([d],line);
          if (!Object.hasOwn(keys,'value')) issue('Stimulus needs value=');
          emit('stimuli',{ time:engineeringValue(scalar(b),'s'),part:`${prefix}${part}`,property,value:keys.value });
        } else if (command === 'group' && !prefix && safeKey(a) && args.length >= 3) {
          if (Object.hasOwn(project.groups,a)) issue(`Duplicate group ${a}`);
          project.groups[a]=args.slice(1);
        }
        else if (command === 'part' && safeKey(a) && b && (c === 'at' ? args.length >= 5 : logical)) {
          if (project.parts.length >= 350) issue('Circuit exceeds the component limit');
          const placed=c==='at';
          if (!placed) hasOmittedPose = true;
          const { rotate = 0, note, locked, ...props } = options(placed?rest:args.slice(2), line);
          project.parts.push({ id: `${prefix}${a}`, type: b, x: placed?Number(d)+offset.x:0, y: placed?Number(e)+offset.y:0, rotation: rotate, props, ...(note===undefined?{}:{note}),...(locked===undefined?{}:{locked}) });
          const part = project.parts.at(-1);
          if (placeOmitted && (!placed || placeInstance && finite(part.x,-10000,10000) && finite(part.y,-10000,10000))) omitted.add(part);
        } else if (command === 'wire' && a && b) {
          if (project.wires.length >= 2000) issue('Circuit exceeds the wire limit');
          const { id, color = 'green', via: route, kind, ...unknown } = options(args.slice(2), line);
          if (Object.keys(unknown).length) issue('Unknown wire option');
          project.wires.push({ id: id ? `${prefix}${id}` : `W${project.wires.length + 1}`, a: endpoint(a), b: endpoint(b), color, points: via(route, line).map(point => ({ x: point.x + offset.x, y: point.y + offset.y })),...(kind?{kind}:{}) });
        } else if (command === 'probe' && args.length >= 2 && args.length <= 3) emit('probes',{ name: scalar(a), a: endpoint(b), ...(c ? { b: endpoint(c) } : {}) });
        else if (command === 'port' && args.length === 3) emit('ports',{ kind: a, name: scalar(b), pin: endpoint(c) });
        else if (command === 'sim' && !prefix) {
          const settings = options(args, line);
          if (Object.keys(settings).some(key => !['duration', 'step','adaptive'].includes(key))) issue('Unknown simulation setting');
          for (const [key,value] of Object.entries(settings)) project.simulation[key]=engineeringValue(value,'s');
        } else if (command === 'use' && safeKey(b) && modules.has(a) &&
            (c === 'at' ? Number.isFinite(Number(d)) && Number.isFinite(Number(e)) : logical)) {
          const module = modules.get(a);
          const placed=c==='at';
          if (!placed) hasOmittedPose = true;
          execute(module.entries, { ...values, ...module.params, ...options(placed?rest:args.slice(2), line) }, `${prefix}${b}-`,
            placed?{ x: Number(d) + offset.x, y: Number(e) + offset.y }:offset, depth + 1, placeInstance || !placed);
        } else if (command === 'meta' && !prefix) {
          const data = JSON.parse(tokens[0]);
          if (!plain(data)) issue('Metadata must be an object');
          for (const key of ['custom','files','schematic','schematicRoutes','pcb']) if (Object.hasOwn(data, key)) project[key] = data[key];
        } else issue(`Invalid ${command ?? 'instruction'}`);
      } catch (error) {
        if (error.message.startsWith('Line ')) throw error;
        issue(error.message, line);
      }
    }
  }
  execute(entries, globals);
  if (!hasTitle) issue('Add a circuit "Name" declaration');
  if (logical && !hasBoardDirective && !hasOmittedPose) project.board = true;
  if (omitted.size) {
    if (project.board || project.boards.length) issue('Use board off for coordinate-free CDL, or add coordinates for the physical layout');
    const columns = 12;
    const cell = (x, y) => `${Math.round((x - 140) / 160)},${Math.round((y - 120) / 135)}`;
    const occupied = new Set([...project.parts, ...project.junctions].filter(item => !omitted.has(item)).map(({ x, y }) => cell(x, y)));
    let index = 0;
    for (const item of omitted) {
      while (occupied.has(`${index % columns},${Math.floor(index / columns)}`)) index++;
      item.x = 140 + (index % columns) * 160;
      item.y = 120 + Math.floor(index / columns) * 135;
      index++;
    }
  }
  return validateProject(project);
}

export function toCDL(project, { metadata = true } = {}) {
  const lines = [`circuit ${JSON.stringify(project.name)}`, `board ${project.board ? 'on' : 'off'}`];
  for (const board of project.boards) lines.push(`breadboard ${board.id} ${board.type} at ${board.x} ${board.y}${board.rotation ? ` rotate=${board.rotation}` : ''}${board.rails!==defaultRails(board.type)?` rails=${board.rails}`:''}${board.cuts.length?` cuts=${board.cuts.join(',')}`:''}`);
  lines.push('', '# Components');
  for (const part of project.parts) {
    const fields = definition(project, part.type).props;
    const entries = Object.entries(part.props).filter(([key, value]) => value !== fields[key].value || key === 'resistance' || key === 'voltage' || (part.type === 'led' && key === 'color'));
    const props = entries.map(([key, value]) => ` ${key}=${valueToken(value)}`).join('');
    lines.push(`part ${part.id} ${part.type} at ${part.x} ${part.y}${part.rotation ? ` rotate=${part.rotation}` : ''}${part.note ? ` note=${JSON.stringify(part.note)}` : ''}${part.locked?' locked=true':''}${props}`);
  }
  for (const [name,members] of Object.entries(project.groups)) lines.push(`group ${name} ${members.join(' ')}`);
  if (project.wires.length) lines.push('', '# Connections');
  for (const junction of project.junctions) lines.push(`junction ${junction.id} at ${junction.x} ${junction.y}`);
  project.wires.forEach((wire, index) => lines.push(`wire ${wire.a} ${wire.b} color=${wire.color}${wire.id === `W${index + 1}` ? '' : ` id=${wire.id}`}${wire.kind?` kind=${wire.kind}`:''}${wire.points.length ? ` via=${wire.points.map(point => `${point.x},${point.y}`).join(';')}` : ''}`));
  for (const label of project.labels) lines.push(`net ${label.name} ${label.pin}`);
  for (const probe of project.probes) lines.push(`probe ${JSON.stringify(probe.name)} ${probe.a}${probe.b ? ` ${probe.b}` : ''}`);
  for (const port of project.ports) lines.push(`port ${port.kind} ${JSON.stringify(port.name)} ${port.pin}`);
  lines.push('', `sim duration=${project.simulation.duration} step=${project.simulation.step}${project.simulation.adaptive===undefined?'':` adaptive=${project.simulation.adaptive}`}`);
  for (const event of project.stimuli) lines.push(`stimulus at ${event.time} ${event.part}.${event.property} value=${valueToken(event.value)}`);
  for (const check of project.assertions) {
    const {time,kind,target,...bounds}=check;
    lines.push(`assert at ${time} ${kind} ${kind==='pin'||kind==='component'?target:valueToken(target)} ${Object.entries(bounds).map(([key,value])=>`${key}=${valueToken(value)}`).join(' ')}`);
  }
  if (metadata) {
    const data = {};
    for (const key of ['custom','files','schematic','schematicRoutes']) if (Object.keys(project[key]??{}).length) data[key] = project[key];
    if (JSON.stringify(project.pcb) !== JSON.stringify(emptyProject().pcb)) data.pcb = project.pcb;
    if (Object.keys(data).length) lines.push(`meta ${JSON.stringify(data)}`);
  }
  return `${lines.join('\n')}\n`;
}

export function readProject(source) {
  const text = source.trim();
  return text.startsWith('{') ? validateProject(JSON.parse(text)) : parseCDL(text);
}

export function newWire(project, a, b, color = 'green', points = []) {
  if (a === b || project.wires.some(wire => (wire.a === a && wire.b === b) || (wire.a === b && wire.b === a))) return;
  const known = new Set(project.wires.map(wire => wire.id));
  let index = 1;
  while (known.has(`W${index}`)) index++;
  const wire={ id: `W${index}`, a, b, color, points };
  project.wires.push(wire);
  return wire;
}

export function removePart(project, id) {
  const belongs = endpoint => endpoint?.startsWith(`${id}.`);
  project.parts = project.parts.filter(part => part.id !== id);
  removeEndpoints(project,belongs);
  project.stimuli=project.stimuli.filter(event=>event.part!==id);
  for (const [name,members] of Object.entries(project.groups)) {
    project.groups[name]=members.filter(member=>member!==id);
    if (project.groups[name].length<2) delete project.groups[name];
  }
  const attached=new Set([...project.pcb.vias,...project.pcb.nodes].filter(item=>belongs(item.anchor)).map(item=>`~${item.id}`));
  project.pcb.vias=project.pcb.vias.filter(item=>!attached.has(`~${item.id}`));
  project.pcb.nodes=project.pcb.nodes.filter(item=>!attached.has(`~${item.id}`));
  project.pcb.zones=project.pcb.zones.filter(item=>!belongs(item.anchor));
  project.pcb.traces = project.pcb.traces.filter(trace => !belongs(trace.a) && !belongs(trace.b) && !attached.has(trace.a) && !attached.has(trace.b));
  delete project.pcb.placement[id];
  delete project.schematic[id];
}

export function buildNets(project) {
  const parent = new Map();
  const touching = new Map();
  const boardGeometry = boardIndex(project);
  const add = endpoint => parent.set(endpoint, endpoint);
  function root(endpoint) {
    let item = endpoint;
    while (parent.get(item) !== item) item = parent.get(item);
    while (endpoint !== item) {
      const next = parent.get(endpoint);
      parent.set(endpoint, item);
      endpoint = next;
    }
    return item;
  }
  const join = (a, b) => { if (parent.has(a) && parent.has(b)) parent.set(root(a), root(b)); };
  const strips = new Map();
  for (const hole of boardGeometry.all) {
    add(hole.id);
    if (strips.has(hole.strip)) join(hole.id, strips.get(hole.strip));
    else strips.set(hole.strip, hole.id);
  }
  for (const junction of project.junctions ?? []) add(`&${junction.id}`);
  for (const component of project.parts) for (const pin of definition(project, component.type).pins) {
    const endpoint = `${component.id}.${pin.id}`;
    add(endpoint);
    const hole = closestHole(boardGeometry,pinPoint(component, pin), 3.25);
    if (hole) { join(endpoint, hole.id); touching.set(endpoint, hole.id); }
  }
  for(const part of project.parts) {
    const model=definition(project,part.type);
    if(model.analog?.kind==='display')join(`${part.id}.com1`,`${part.id}.com2`);
    const links=Object.hasOwn(catalog,part.type)?model.terminalLinks:undefined;
    if(links)for(const [first,...others] of links)for(const pin of others)join(`${part.id}.${first}`,`${part.id}.${pin}`);
  }
  for (const wire of project.wires) join(wire.a, wire.b);
  const named = new Map();
  for (const label of project.labels ?? []) {
    const key=label.name.toUpperCase();
    if (named.has(key)) join(label.pin,named.get(key));
    else named.set(key,label.pin);
  }
  const grounds = project.parts.filter(part => part.type === 'ground').map(part => `${part.id}.gnd`);
  if (named.has('GND')) grounds.unshift(named.get('GND'));
  grounds.forEach(key => join(key, grounds[0]));
  const reference = grounds[0] ?? project.parts.find(part => ['voltage','pulse','clock','ac','sensor'].includes(part.type))?.id;
  const referencePin = grounds.length ? reference : reference ? `${reference}.neg` : undefined;
  const groupMap = new Map();
  for (const key of parent.keys()) {
    const rootId = root(key);
    if (!groupMap.has(rootId)) groupMap.set(rootId, []);
    groupMap.get(rootId).push(key);
  }
  const nets = [];
  const pinNet = new Map();
  const ground = referencePin && root(referencePin);
  const aliases=new Map();
  for (const [name,pin] of named) {
    const key=root(pin);
    if(!aliases.has(key))aliases.set(key,[]);
    aliases.get(key).push(name);
  }
  let nextNet = 1;
  for (const [rootId, members] of groupMap) {
    const pins = members.filter(key => !key.startsWith('@')&&!key.startsWith('&'));
    const index = rootId === ground ? 0 : pins.length ? nextNet++ : -1;
    const names=aliases.get(rootId)??[];
    const net = { index, id: index === 0 ? 'GND' : names[0] ?? (index > 0 ? `N${index}` : members[0]), members, pins, ...(names.length?{labels:names}:{}) };
    nets.push(net);
    members.forEach(key => pinNet.set(key, net));
  }
  return { nets, pinNet, touching, explicitGround: grounds.length > 0, referencePin };
}
