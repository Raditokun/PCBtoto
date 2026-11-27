import { footprints } from './catalog.mjs';
import { buildNets, definition, validateProject } from './project.mjs';

const padRadius = 0.85;
const clearance = 0.25;
const edge = 0.35;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const round = value => Math.round(value * 100) / 100;

export function pcbGeometry(project) {
  const { width, height, placement } = project.pcb;
  const topology = buildNets(project);
  const pads = new Map();
  const parts = project.parts.flatMap((part, index) => {
    const model = definition(project, part.type);
    const record = placement[part.id] ?? { x: 6 + (index % 4) * Math.max(11, (width - 18) / 4), y: 8 + Math.floor(index / 4) * 10, rotation: 0 };
    const footprint = record.footprint ?? model.footprint;
    const points = footprints[footprint];
    if (!points) return [];
    const rad = (record.rotation ?? 0) * Math.PI / 180;
    const pins = model.pins.map((pin, i) => {
      const [x, y] = points[i];
      const name = `${part.id}.${pin.id}`;
      const pad = { name, index: i + 1, x: round(record.x + x * Math.cos(rad) - y * Math.sin(rad)), y: round(record.y + x * Math.sin(rad) + y * Math.cos(rad)), net: topology.pinNet.get(name).id };
      pads.set(name, pad);
      return pad;
    });
    return [{ part, ...record, footprint, pins }];
  });
  return { width, height, pads, parts, nets: topology.nets };
}

const inside = (point, board, margin) => point.x >= margin && point.y >= margin && point.x <= board.width - margin && point.y <= board.height - margin;

function pointSegment(p, a, b) {
  const x = b.x - a.x;
  const y = b.y - a.y;
  if (!x && !y) return distance(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y)));
  return distance(p, { x: a.x + t * x, y: a.y + t * y });
}

const orientation = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
function segmentGap(a, b, c, d) {
  if (orientation(a, b, c) * orientation(a, b, d) < 0 && orientation(c, d, a) * orientation(c, d, b) < 0) return 0;
  return Math.min(pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
}

function routePoints(geometry, trace) {
  const a = geometry.pads.get(trace.a);
  const b = geometry.pads.get(trace.b);
  return a && b ? [a, ...trace.points, b] : [];
}

const segments = points => points.slice(1).map((point, i) => [points[i], point]);

function traceIssues(geometry, trace, traces, holes) {
  const points = routePoints(geometry, trace);
  if (!points.length) return ['Trace references a component without a footprint.'];
  const first = points[0];
  const last = points.at(-1);
  if (first.net !== last.net) return [`Trace ${trace.a} → ${trace.b} would short different nets.`];
  if (points.some(point => !inside(point, geometry, edge + trace.width / 2))) return [`Trace ${trace.a} → ${trace.b} violates edge clearance.`];
  for (const [a, b] of segments(points)) {
    for (const pad of geometry.pads.values()) if (pad.net !== first.net && pointSegment(pad, a, b) < padRadius + trace.width / 2 + clearance - 1e-8) return [`Trace ${trace.a} → ${trace.b} is too close to ${pad.name}.`];
    for (const hole of holes) if (pointSegment(hole, a, b) < hole.diameter / 2 + trace.width / 2 + clearance) return [`Trace ${trace.a} → ${trace.b} is too close to a mounting hole.`];
    for (const other of traces) {
      if (other.layer !== trace.layer || geometry.pads.get(other.a)?.net === first.net) continue;
      for (const [c, d] of segments(routePoints(geometry, other))) if (segmentGap(a, b, c, d) < (trace.width + other.width) / 2 + clearance - 1e-8) return [`Trace ${trace.a} → ${trace.b} is too close to trace ${other.a} → ${other.b}.`];
    }
  }
  return [];
}

export function unrouted(geometry, traces) {
  const paths = [];
  for (const net of geometry.nets) {
    const pins = net.pins.map(pin => geometry.pads.get(pin)).filter(Boolean);
    if (pins.length < 2) continue;
    const groups = new Map(pins.map(pin => [pin.name, pin.name]));
    const join = (a, b) => {
      const first = groups.get(a);
      const last = groups.get(b);
      for (const [key, value] of groups) if (value === last) groups.set(key, first);
    };
    for (const trace of traces) if (groups.has(trace.a) && groups.has(trace.b)) join(trace.a, trace.b);
    while (new Set(groups.values()).size > 1) {
      let nearest;
      let best = Infinity;
      for (const a of pins) for (const b of pins) {
        if (groups.get(a.name) === groups.get(b.name)) continue;
        const gap = distance(a, b);
        if (gap < best) { nearest = { a, b }; best = gap; }
      }
      paths.push(nearest);
      join(nearest.a.name, nearest.b.name);
    }
  }
  return paths;
}

export function drc(input) {
  const project = validateProject(input);
  const geometry = pcbGeometry(project);
  const { traces, holes } = project.pcb;
  const pads = [...geometry.pads.values()];
  const errors = [];
  const unplaced = project.parts.filter(part => !geometry.parts.some(item => item.part.id === part.id) && part.type !== 'ground');
  unplaced.forEach(part => errors.push(`${part.id} (${definition(project, part.type).name}) needs a footprint.`));
  for (let i = 0; i < pads.length; i++) {
    const a = pads[i];
    if (!inside(a, geometry, padRadius + edge)) errors.push(`${a.name} violates board edge clearance.`);
    for (const b of pads.slice(i + 1)) if (distance(a, b) < padRadius * 2 + (a.net === b.net ? 0 : clearance)) errors.push(`Pads ${a.name} and ${b.name} are too close.`);
    for (const hole of holes) if (distance(a, hole) < hole.diameter / 2 + padRadius + clearance) errors.push(`${a.name} is too close to a mounting hole.`);
  }
  for (let i = 0; i < holes.length; i++) {
    const hole = holes[i];
    if (!inside(hole, geometry, edge + hole.diameter / 2)) errors.push('A mounting hole violates edge clearance.');
    if (holes.slice(i + 1).some(other => distance(hole, other) < (hole.diameter + other.diameter) / 2 + clearance)) errors.push('Mounting holes overlap or violate clearance.');
  }
  traces.forEach((trace, i) => errors.push(...traceIssues(geometry, trace, traces.filter((_, j) => j !== i), holes)));
  const remaining = unrouted(geometry, traces);
  remaining.forEach(({ a, b }) => errors.push(`Unrouted ${a.net}: ${a.name} → ${b.name}.`));
  return { errors: [...new Set(errors)], routed: traces.length, unrouted: remaining.length, pads: pads.length };
}

export function addTrace(project, a, b, layer = 'front', points = [], width = 0.32) {
  const trace = { a, b, layer, width, points };
  const geometry = pcbGeometry(project);
  if (a === b || project.pcb.traces.some(trace => (trace.a === a && trace.b === b) || (trace.a === b && trace.b === a))) throw new Error('These pads are already connected by a trace');
  const problems = traceIssues(geometry, trace, project.pcb.traces, project.pcb.holes);
  if (problems.length) throw new Error(problems[0]);
  project.pcb.traces.push(trace);
}

export function autoRoute(project) {
  const geometry = pcbGeometry(project);
  const missing = unrouted(geometry, project.pcb.traces);
  let added = 0;
  for (const { a, b } of missing) {
    const routes = [[], [{ x: a.x, y: b.y }], [{ x: b.x, y: a.y }]];
    for (const delta of [0, 2, -2, 4, -4, 8, -8, 13, -13]) {
      const x = round((a.x + b.x) / 2 + delta);
      const y = round((a.y + b.y) / 2 + delta);
      routes.push([{ x, y: a.y }, { x, y: b.y }], [{ x: a.x, y }, { x: b.x, y }]);
    }
    const candidates = routes.map(route => route.filter((point, i) => distance(point, route[i - 1] ?? a) > 1e-6 && distance(point, b) > 1e-6));
    const layers = ['front', 'back'];
    const trace = candidates.flatMap(points => layers.map(layer => ({ a: a.name, b: b.name, layer, width: 0.32, points }))).find(candidate => !traceIssues(geometry, candidate, project.pcb.traces, project.pcb.holes).length);
    if (trace) { project.pcb.traces.push(trace); added++; }
  }
  return { added, unrouted: unrouted(geometry, project.pcb.traces).length };
}

export function gerbers(project) {
  const report = drc(project);
  if (!report.pads) throw new Error('Place at least one footprint before exporting fabrication files.');
  if (report.errors.length) throw new Error(`Fix the PCB checks before export. ${report.errors[0]}`);
  const geometry = pcbGeometry(project);
  const xy = point => `X${Math.round(point.x * 1e6)}Y${Math.round((geometry.height - point.y) * 1e6)}`;
  const head = 'G04 Ohmwork artwork*\n%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n';
  const raw = {};
  for (const [layer, prefix] of [['front','F'],['back','B']]) {
    const traces = project.pcb.traces.filter(trace => trace.layer === layer);
    const widths = [...new Set(traces.map(trace => trace.width))];
    const definitions = widths.map((width, i) => `%ADD${11 + i}C,${width}*%\n`).join('');
    const flash = [...geometry.pads.values()].map(pad => `${xy(pad)}D03*\n`).join('');
    raw[`${prefix}_Cu.gbr`] = `${head}%ADD10C,1.7*%\n${definitions}D10*\n${flash}${traces.map(trace => {
      const [first, ...points] = routePoints(geometry, trace);
      return `D${11 + widths.indexOf(trace.width)}*\n${xy(first)}D02*\n${points.map(point => `${xy(point)}D01*\n`).join('')}`;
    }).join('')}M02*\n`;
    raw[`${prefix}_Mask.gbr`] = `${head}%ADD10C,1.9*%\nD10*\n${flash}M02*\n`;
  }
  const corners = [{ x: 0, y: 0 }, { x: geometry.width, y: 0 }, { x: geometry.width, y: geometry.height }, { x: 0, y: geometry.height }, { x: 0, y: 0 }];
  raw['Edge_Cuts.gbr'] = `${head}%ADD10C,0.10*%\nD10*\n${corners.map((point, i) => `${xy(point)}D0${i ? 1 : 2}*\n`).join('')}M02*\n`;
  function drill(points) {
    const diameters = [...new Set(points.map(point => point.diameter))];
    const tool = i => `T${String(i + 1).padStart(2, '0')}`;
    const position = point => `X${point.x.toFixed(4)}Y${(geometry.height - point.y).toFixed(4)}`;
    return `M48\nMETRIC\n${diameters.map((diameter, i) => `${tool(i)}C${diameter.toFixed(3)}\n`).join('')}%\nG90\n${diameters.map((diameter, i) => `${tool(i)}\n${points.filter(point => point.diameter === diameter).map(position).join('\n')}\n`).join('')}M30\n`;
  }
  raw['PTH.drl'] = drill([...geometry.pads.values()].map(pad => ({ ...pad, diameter: 0.8 })));
  if (project.pcb.holes.length) raw['NPTH.drl'] = drill(project.pcb.holes);
  return raw;
}
