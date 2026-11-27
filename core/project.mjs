import { catalog, defaultProps, footprints, wireColors } from './catalog.mjs';

export const board = { x: 125, y: 112, width: 650, height: 294, pitch: 19, columns: 30 };
const rows = { A: 181, B: 198, C: 215, D: 232, E: 249, F: 269, G: 286, H: 303, I: 320, J: 337, 'T+': 136, 'T-': 154, 'B+': 365, 'B-': 383 };
export const holes = Object.entries(rows).flatMap(([row, y]) => Array.from({ length: 30 }, (_, i) => ({ id: `@${row}${i + 1}`, x: 171 + i * board.pitch, y, strip: row.length === 2 ? row : `${row < 'F' ? 'upper' : 'lower'}${i + 1}` })));
const holeMap = new Map(holes.map(hole => [hole.id, hole]));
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

export function emptyProject(name = 'Untitled Circuit') {
  return { version: 1, name, board: true, parts: [], wires: [], probes: [], ports: [], custom: {}, files: {}, schematic: {}, simulation: { duration: 2, step: 0.01 }, pcb: { width: 60, height: 40, placement: {}, traces: [], holes: [] } };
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

export function nearestHole(point, tolerance = 4.6) {
  const col = Math.round((point.x - 171) / board.pitch);
  if (col < 0 || col >= board.columns) return undefined;
  for (const [row, y] of Object.entries(rows)) {
    const hole = holeMap.get(`@${row}${col + 1}`);
    if (Math.hypot(hole.x - point.x, y - point.y) <= tolerance) return hole;
  }
  return undefined;
}

export function snapComponent(project, component) {
  const candidates = [{ x: Math.round(component.x / 5) * 5, y: Math.round(component.y / 5) * 5 }];
  if (!project.board) return candidates[0];
  const pins = definition(project, component.type).pins;
  for (const pin of pins) {
    const point = pinPoint(component, pin);
    const hole = nearestHole(point, 8);
    if (hole) candidates.push({ x: component.x + hole.x - point.x, y: component.y + hole.y - point.y });
  }
  const score = candidate => pins.filter(pin => nearestHole(pinPoint({ ...component, ...candidate }, pin), 3.25)).length;
  return candidates.reduce((best, candidate) => score(candidate) > score(best) ? candidate : best);
}

export function endpointPoint(project, endpoint, positions) {
  if (endpoint.startsWith('@')) return holeMap.get(endpoint);
  const [id, terminal] = endpoint.split('.');
  const component = project.parts.find(part => part.id === id);
  const pin = component && definition(project, component.type).pins.find(item => item.id === terminal);
  return pin && pinPoint(positions?.[id] ? { ...component, ...positions[id] } : component, pin);
}

function validateCustom(custom) {
  if (!plain(custom) || Object.keys(custom).length > 80) issue('Custom models must be an object with at most 80 definitions');
  for (const [key, model] of Object.entries(custom)) {
    if (!safeKey(key) || Object.hasOwn(catalog, key) || !plain(model) || !string(model.name, 70) || !safeKey(model.prefix) || !['visual', 'resistive'].includes(model.model)) issue(`Invalid custom model ${key}`);
    if (!Array.isArray(model.pins) || model.pins.length < 1 || model.pins.length > 64) issue(`${key} needs 1–64 pins`);
    const ids = new Set();
    for (const pin of model.pins) {
      if (!plain(pin) || !safeKey(pin.id) || ids.has(pin.id) || !finite(pin.x, -200, 200) || !finite(pin.y, -200, 200) || !string(pin.name, 70)) issue(`Invalid pin in ${key}`);
      ids.add(pin.id);
    }
    model.category = 'Custom';
    model.footprint = model.footprint ?? '';
    if (model.footprint && footprints[model.footprint]?.length !== model.pins.length) issue(`Invalid footprint for ${key}`);
    if (model.model === 'resistive' && (model.pins.length !== 2 || !finite(model.resistance, 0.001, 1e12))) issue(`${key} needs two pins and a resistance in ohms`);
    model.props = model.model === 'visual' ? {} : { resistance: { label: 'Resistance', value: model.resistance, unit: 'Ω', min: 0.001, max: 1e12, kind: 'number' } };
  }
}

export function validateProject(input) {
  if (!plain(input) || input.version !== 1 || !string(input.name, 120)) issue('Expected a version 1 Ohmwork project with a name');
  const project = { ...emptyProject(input.name), ...copy(input) };
  if (typeof project.board !== 'boolean') issue('Board must be true or false');
  validateCustom(project.custom);
  const { parts, wires, probes, ports, files, schematic, simulation, pcb } = project;
  if (!Array.isArray(parts) || parts.length > 350 || !Array.isArray(wires) || wires.length > 2000 || !Array.isArray(probes) || probes.length > 100 || !Array.isArray(ports) || ports.length > 100) issue('Invalid component, wire, probe or port list');
  if (!plain(simulation) || !finite(simulation.duration, 0.000001, 10000) || !finite(simulation.step, 0.000000001, simulation.duration) || simulation.duration / simulation.step > 10000.001) issue('Invalid simulation timing (maximum 10,001 samples)');
  if (!plain(files) || Object.keys(files).length > 50 || Object.entries(files).some(([name, content]) => !/^[\w-][\w.-]{0,60}\.(?:ino|cpp|c|h|hpp|py|txt|md)$/i.test(name) || typeof content !== 'string' || content.length > 100000)) issue('Invalid firmware or text files');
  const ids = new Set();
  const endpoints = new Set(project.board ? holes.map(hole => hole.id) : []);
  for (const part of parts) {
    const model = plain(part) && definition(project, part.type);
    if (!model || !safeKey(part.id) || ids.has(part.id)) issue(`Invalid or duplicate component ${part?.id ?? ''}`);
    if (!finite(part.x, -10000, 10000) || !finite(part.y, -10000, 10000) || ![0, 90, 180, 270].includes(part.rotation ?? 0)) issue(`Invalid position or rotation for ${part.id}`);
    part.rotation ??= 0;
    part.props ??= {};
    if (!plain(part.props)) issue(`Invalid properties for ${part.id}`);
    for (const key of Object.keys(part.props)) if (!Object.hasOwn(model.props, key)) issue(`Unknown property ${part.id}.${key}`);
    part.props = { ...defaultProps(model), ...part.props };
    for (const [key, field] of Object.entries(model.props)) {
      const value = part.props[key];
      const valid = field.kind === 'number' ? finite(value, field.min, field.max) : field.kind === 'boolean' ? typeof value === 'boolean' : field.options.includes(value);
      if (!valid) issue(`Invalid value for ${part.id}.${key}${field.kind === 'number' ? ` (${field.min}–${field.max})` : ''}`);
    }
    ids.add(part.id);
    for (const pin of model.pins) endpoints.add(`${part.id}.${pin.id}`);
  }
  const wireIds = new Set();
  for (const wire of wires) {
    if (!plain(wire) || !safeKey(wire.id) || wireIds.has(wire.id) || !endpoints.has(wire.a) || !endpoints.has(wire.b) || wire.a === wire.b || !Object.hasOwn(wireColors, wire.color)) issue(`Invalid wire ${wire?.id ?? ''} (${wire?.a ?? '?'} to ${wire?.b ?? '?'})`);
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
  if (!plain(schematic)) issue('Invalid schematic placement');
  for (const [id, point] of Object.entries(schematic)) if (!ids.has(id) || !plain(point) || !finite(point.x, -10000, 10000) || !finite(point.y, -10000, 10000) || ![0, 90, 180, 270].includes(point.rotation ?? 0)) issue(`Invalid schematic placement for ${id}`);
  if (!plain(pcb) || !finite(pcb.width, 10, 500) || !finite(pcb.height, 10, 500) || !plain(pcb.placement) || !Array.isArray(pcb.traces) || !Array.isArray(pcb.holes) || pcb.traces.length > 3000 || pcb.holes.length > 100) issue('Invalid PCB settings');
  for (const [id, placement] of Object.entries(pcb.placement)) {
    const component = parts.find(part => part.id === id);
    if (!component || !plain(placement) || !finite(placement.x, -500, 1000) || !finite(placement.y, -500, 1000) || ![0, 90, 180, 270].includes(placement.rotation ?? 0)) issue(`Invalid PCB placement for ${id}`);
    if (placement.footprint && footprints[placement.footprint]?.length !== definition(project, component.type).pins.length) issue(`Incompatible footprint for ${id}`);
  }
  for (const trace of pcb.traces) if (!plain(trace) || !endpoints.has(trace.a) || !endpoints.has(trace.b) || trace.a.startsWith('@') || trace.b.startsWith('@') || trace.a === trace.b || !['front','back'].includes(trace.layer) || !finite(trace.width, 0.1, 5) || !Array.isArray(trace.points) || trace.points.length > 80 || trace.points.some(point => !plain(point) || !finite(point.x, -500, 1000) || !finite(point.y, -500, 1000))) issue('Invalid PCB trace');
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

export function parseCDL(source) {
  if (typeof source !== 'string' || source.length > 1000000) issue('Circuit Description must be text under 1 MB');
  const project = emptyProject();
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
  function execute(list, values, prefix = '', offset = { x: 0, y: 0 }, depth = 0) {
    if (depth > 8) issue('Circuit modules may nest up to eight levels');
    for (const { command, args: tokens, line } of list) {
      try {
        const substitute = token => token.replace(/"(?:[^"\\]|\\.)*"|\$([A-Za-z][\w-]*)/g, (match, key) => {
          if (!key) return match;
          if (!Object.hasOwn(values, key)) issue(`Undefined parameter ${key}`);
          return valueToken(values[key]);
        });
        const args = command === 'meta' ? tokens : tokens.map(substitute);
        const [a, b, c, d, e, ...rest] = args;
        const endpoint = key => key && !key.startsWith('@') ? `${prefix}${key}` : key;
        if (command === 'param') Object.assign(values, options(args, line));
        else if (command === 'circuit' && !prefix && !hasTitle && args.length === 1) { project.name = scalar(a); hasTitle = true; }
        else if (command === 'board' && !prefix && ['on','off'].includes(a) && args.length === 1) project.board = a === 'on';
        else if (command === 'part' && c === 'at' && args.length >= 5 && safeKey(a)) {
          if (project.parts.length >= 350) issue('Circuit exceeds the component limit');
          const { rotate = 0, ...props } = options(rest, line);
          project.parts.push({ id: `${prefix}${a}`, type: b, x: Number(d) + offset.x, y: Number(e) + offset.y, rotation: rotate, props });
        } else if (command === 'wire' && a && b) {
          if (project.wires.length >= 2000) issue('Circuit exceeds the wire limit');
          const { id, color = 'green', via: route, ...unknown } = options(args.slice(2), line);
          if (Object.keys(unknown).length) issue('Unknown wire option');
          project.wires.push({ id: id ? `${prefix}${id}` : `W${project.wires.length + 1}`, a: endpoint(a), b: endpoint(b), color, points: via(route, line).map(point => ({ x: point.x + offset.x, y: point.y + offset.y })) });
        } else if (command === 'probe' && args.length >= 2 && args.length <= 3) project.probes.push({ name: scalar(a), a: endpoint(b), ...(c ? { b: endpoint(c) } : {}) });
        else if (command === 'port' && args.length === 3) project.ports.push({ kind: a, name: scalar(b), pin: endpoint(c) });
        else if (command === 'sim' && !prefix) {
          const settings = options(args, line);
          if (Object.keys(settings).some(key => !['duration', 'step'].includes(key))) issue('Unknown simulation setting');
          Object.assign(project.simulation, settings);
        } else if (command === 'use' && safeKey(b) && c === 'at' && Number.isFinite(Number(d)) && Number.isFinite(Number(e)) && modules.has(a)) {
          const module = modules.get(a);
          execute(module.entries, { ...values, ...module.params, ...options(rest, line) }, `${prefix}${b}-`, { x: Number(d) + offset.x, y: Number(e) + offset.y }, depth + 1);
        } else if (command === 'meta' && !prefix) {
          const data = JSON.parse(tokens[0]);
          if (!plain(data)) issue('Metadata must be an object');
          for (const key of ['custom','files','schematic','pcb']) if (Object.hasOwn(data, key)) project[key] = data[key];
        } else issue(`Invalid ${command ?? 'instruction'}`);
      } catch (error) {
        if (error.message.startsWith('Line ')) throw error;
        issue(error.message, line);
      }
    }
  }
  execute(entries, globals);
  if (!hasTitle) issue('Add a circuit "Name" declaration');
  return validateProject(project);
}

export function toCDL(project, { metadata = true } = {}) {
  const lines = [`circuit ${JSON.stringify(project.name)}`, `board ${project.board ? 'on' : 'off'}`, '', '# Components'];
  for (const part of project.parts) {
    const fields = definition(project, part.type).props;
    const entries = Object.entries(part.props).filter(([key, value]) => value !== fields[key].value || key === 'resistance' || key === 'voltage' || (part.type === 'led' && key === 'color'));
    const props = entries.map(([key, value]) => ` ${key}=${valueToken(value)}`).join('');
    lines.push(`part ${part.id} ${part.type} at ${part.x} ${part.y}${part.rotation ? ` rotate=${part.rotation}` : ''}${props}`);
  }
  if (project.wires.length) lines.push('', '# Connections');
  project.wires.forEach((wire, index) => lines.push(`wire ${wire.a} ${wire.b} color=${wire.color}${wire.id === `W${index + 1}` ? '' : ` id=${wire.id}`}${wire.points.length ? ` via=${wire.points.map(point => `${point.x},${point.y}`).join(';')}` : ''}`));
  for (const probe of project.probes) lines.push(`probe ${JSON.stringify(probe.name)} ${probe.a}${probe.b ? ` ${probe.b}` : ''}`);
  for (const port of project.ports) lines.push(`port ${port.kind} ${JSON.stringify(port.name)} ${port.pin}`);
  lines.push('', `sim duration=${project.simulation.duration} step=${project.simulation.step}`);
  if (metadata) {
    const data = {};
    for (const key of ['custom','files','schematic']) if (Object.keys(project[key]).length) data[key] = project[key];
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
  project.wires.push({ id: `W${index}`, a, b, color, points });
}

export function removePart(project, id) {
  const belongs = endpoint => endpoint?.startsWith(`${id}.`);
  project.parts = project.parts.filter(part => part.id !== id);
  project.wires = project.wires.filter(wire => !belongs(wire.a) && !belongs(wire.b));
  project.probes = project.probes.filter(probe => !belongs(probe.a) && !belongs(probe.b));
  project.ports = project.ports.filter(port => !belongs(port.pin));
  project.pcb.traces = project.pcb.traces.filter(trace => !belongs(trace.a) && !belongs(trace.b));
  delete project.pcb.placement[id];
  delete project.schematic[id];
}

export function buildNets(project) {
  const parent = new Map();
  const touching = new Map();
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
  if (project.board) for (const hole of holes) {
    add(hole.id);
    if (strips.has(hole.strip)) join(hole.id, strips.get(hole.strip));
    else strips.set(hole.strip, hole.id);
  }
  for (const component of project.parts) for (const pin of definition(project, component.type).pins) {
    const endpoint = `${component.id}.${pin.id}`;
    add(endpoint);
    const hole = project.board && nearestHole(pinPoint(component, pin), 3.25);
    if (hole) { join(endpoint, hole.id); touching.set(endpoint, hole.id); }
  }
  for (const wire of project.wires) join(wire.a, wire.b);
  const grounds = project.parts.filter(part => part.type === 'ground').map(part => `${part.id}.gnd`);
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
  let nextNet = 1;
  for (const [rootId, members] of groupMap) {
    const pins = members.filter(key => !key.startsWith('@'));
    const index = rootId === ground ? 0 : pins.length ? nextNet++ : -1;
    const net = { index, id: index === 0 ? 'GND' : index > 0 ? `N${index}` : members[0], members, pins };
    nets.push(net);
    members.forEach(key => pinNet.set(key, net));
  }
  return { nets, pinNet, touching, explicitGround: grounds.length > 0, referencePin };
}
