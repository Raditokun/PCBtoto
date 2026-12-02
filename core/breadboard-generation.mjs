import { connectBreadboard, linkedStripGroups } from './breadboard-connections.mjs';
import { breadboardFootprint, footprintIssue, footprintOrientations } from './breadboard-footprints.mjs';
import { optimizeGeneratedBreadboard, readGenerationCleanup } from './generated-breadboard-cleanup.mjs';
import { prepareLogicalBreadboard, validateLogicalBreadboard } from './logical-breadboard.mjs';
import { physicalComponentBody } from './physical-placement.mjs';
import { buildNets, definition, emptyProject } from './project.mjs';
import { boardIndex, closestHole, defaultRails, rotatePoint } from './prototyping.mjs';

const supportedBoards = new Set(['bb170', 'bb400', 'bb830']);
const supportedDips = new Set([8, 14, 16]);
const orderings = new Set(['constrained', 'largest', 'existing']);
const tolerance = .01;
const limits = {
  maxTimeMs: [2500, 10000], candidateChecks: [450000, 3000000], placementAttempts: [4000, 20000],
  backtracks: [800, 4000], backtrackDepth: [12, 350], branchWidth: [16, 64],
  jumperAttempts: [48, 256], jumperChecks: [300000, 2500000]
};
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const inside = (point, box) => point.x > box.left + tolerance && point.x < box.right - tolerance &&
  point.y > box.top + tolerance && point.y < box.bottom - tolerance;
const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance;

class SearchStopped extends Error {
  constructor(status, code, subject) {
    super(code);
    this.status = status;
    this.issue = { code, ...(subject === undefined ? {} : { subject }) };
  }
}

function readLimits(overrides = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Expected a limits object');
  for (const key of Object.keys(overrides)) if (!Object.hasOwn(limits, key)) throw new Error('Unknown limit ' + key);
  return Object.fromEntries(Object.entries(limits).map(([key, [defaultValue, max]]) => {
    const value = overrides[key] ?? defaultValue;
    if (!Number.isInteger(value) || value < Number(key === 'branchWidth') || value > max) {
      throw new Error(`Invalid ${key} limit`);
    }
    return [key, value];
  }));
}

function searchControl(config, options, start) {
  const search = { candidateChecks: 0, placementAttempts: 0, backtracks: 0, jumperAttempts: 0, jumperChecks: 0,
    deepestPlacement: 0, placementRejections: { capacity: 0 } };
  let ticks = 0;
  function poll() {
    if (options.signal?.aborted || options.shouldCancel?.()) throw new SearchStopped('cancelled', 'cancelled');
    if (performance.now() - start >= config.maxTimeMs) throw new SearchStopped('search-budget-exhausted', 'time-limit');
  }
  function tick(key) {
    if (search[key] >= config[key]) throw new SearchStopped('search-budget-exhausted', 'work-limit', key);
    search[key]++;
    if (++ticks % 64 === 0) poll();
  }
  return { search, config, poll, tick };
}

function boardGeometry(project) {
  const grid = boardIndex(project), [board] = grid.layouts;
  const { holes } = board;
  const byId = new Map(), rows = new Map(), strips = [], stripIds = new Map();
  const stripOf = new Uint16Array(holes.length);
  for (const [index, hole] of holes.entries()) {
    byId.set(hole.id, index);
    if (!rows.has(hole.y)) rows.set(hole.y, new Map());
    rows.get(hole.y).set(hole.x, hole);
    if (!stripIds.has(hole.strip)) {
      stripIds.set(hole.strip, strips.length);
      strips.push({ rail: hole.rail ? hole.row.at(-1) : null, holes: [] });
    }
    const strip = stripIds.get(hole.strip);
    stripOf[index] = strip;
    strips[strip].holes.push(index);
  }
  return { grid, board, holes, byId, rows, strips, stripOf };
}

function seatsFor(type, geometry, project, control) {
  const model = definition(project, type), footprint = breadboardFootprint(type, model);
  const { board, grid, holes, byId, rows, stripOf } = geometry;
  const permanent = model.terminalLinks?.map(group => group.map(id => model.pins.findIndex(pin => pin.id === id))) ?? [];
  const seats = [], pads = [];
  for (const rotation of footprintOrientations(footprint, board)) {
    const offsets = model.pins.map(pin => rotatePoint(pin.x, pin.y, rotation));
    const first = offsets[0];
    const envelope = physicalComponentBody({ type, x: 0, y: 0, rotation }, model, footprint);
    for (const hole of holes) {
      if (hole.rail || footprint.centerGap && hole.row !== (first.y < 0 ? 'E' : 'F')) continue;
      control.tick('candidateChecks');
      const x = hole.x - first.x, y = hole.y - first.y;
      pads.length = 1;
      pads[0] = hole;
      for (let i = 1; i < offsets.length; i++) {
        const offset = offsets[i];
        const px = x + offset.x, py = y + offset.y;
        const needsTolerance = !Number.isInteger(px) || !Number.isInteger(py);
        const pad = rows.get(py)?.get(px) ?? (needsTolerance ? closestHole(grid, { x: px, y: py }, tolerance, board.id) : undefined);
        if (!pad || pad.rail || pads.includes(pad)) break;
        pads.push(pad);
      }
      if (pads.length !== model.pins.length || footprintIssue(footprint, board, rotation, pads, model.pins)) continue;
      const body = { left: x + envelope.left, top: y + envelope.top, right: x + envelope.right, bottom: y + envelope.bottom };
      if (body.left < -tolerance || body.top < -tolerance || body.right > board.width + tolerance ||
          body.bottom > board.height + tolerance) continue;
      const blocked = [];
      // boardIndex buckets use the catalog's 19-unit pitch.
      for (let col = Math.floor(body.left / 19); col <= Math.floor(body.right / 19); col++) {
        for (let row = Math.floor(body.top / 19); row <= Math.floor(body.bottom / 19); row++) {
          for (const pad of grid.buckets.get(`${col},${row}`) ?? []) {
            if (!pads.includes(pad) && inside(pad, body)) blocked.push(byId.get(pad.id));
          }
        }
      }
      const pins = pads.map(pad => byId.get(pad.id));
      const seat = { pose: { x, y, rotation }, pins, blocked, body, cost: x * .07 + y * .09 + (rotation % 180 ? 7 : 0) };
      for (const [anchor, ...others] of permanent) {
        const a = stripOf[pins[anchor]];
        for (const other of others) {
          const b = stripOf[pins[other]];
          if (a !== b) (seat.links ??= []).push([anchor, a, b]);
        }
      }
      seats.push(seat);
    }
  }
  return seats;
}

function placementState(geometry, logical, tasks) {
  return {
    owners: new Int16Array(geometry.strips.length).fill(-1),
    claims: new Uint16Array(geometry.strips.length),
    free: Int16Array.from(geometry.strips, strip => strip.holes.length),
    unavailable: new Uint16Array(geometry.holes.length),
    occupied: new Uint8Array(geometry.holes.length),
    netStrips: logical.nets.map(() => new Set()),
    links: [],
    users: logical.nets.map(net => ({ x: 0, y: 0, count: 0,
      remaining: net.terminals.filter(pin => !pin.startsWith('&')).length })),
    groups: new Map(Object.keys(logical.groups).map(name => [name, { x: 0, y: 0, count: 0 }])),
    placed: new Array(tasks.length)
  };
}

function updateSeat(seat, task, state, geometry, change) {
  const { stripOf, holes } = geometry;
  function reserve(pin) {
    const before = state.unavailable[pin], after = before + change;
    state.unavailable[pin] = after;
    if (!before || !after) state.free[stripOf[pin]] -= change;
  }
  for (const [index, pin] of seat.pins.entries()) {
    const strip = stripOf[pin], net = task.nets[index];
    state.occupied[pin] += change;
    reserve(pin);
    const count = state.claims[strip] += change;
    if (count === 1 && change === 1) {
      state.owners[strip] = net;
      state.netStrips[net].add(strip);
    } else if (count === 0) {
      state.owners[strip] = -1;
      state.netStrips[net].delete(strip);
    }
    const user = state.users[net];
    user.x += change * holes[pin].x;
    user.y += change * holes[pin].y;
    user.count += change;
    user.remaining -= change;
  }
  for (const pin of seat.blocked) reserve(pin);
  if (seat.links) for (const [anchor, a, b] of seat.links) {
    const net = task.nets[anchor];
    if (change > 0) (state.links[net] ??= []).push([a, b]);
    else state.links[net].pop();
  }
  const group = state.groups.get(task.group);
  if (group) {
    group.x += change * seat.pose.x;
    group.y += change * seat.pose.y;
    group.count += change;
  }
}

function limitingNet(state) {
  for (const [net, strips] of state.netStrips.entries()) {
    const links = state.links[net];
    if (links?.length) {
      const groups = linkedStripGroups(strips, links);
      const counts = groups.map(group => group.reduce((total, strip) => total + state.free[strip], 0));
      if (counts.some(free => !free && (groups.length > 1 || state.users[net].remaining > 0)) ||
          counts.reduce((a, b) => a + b, 0) < 2 * (groups.length - 1)) return net;
      continue;
    }
    let seats = 0;
    for (const strip of strips) {
      const free = state.free[strip];
      if (!free && (strips.size > 1 || state.users[net].remaining > 0)) return net;
      seats += free;
    }
    if (seats < 2 * (strips.size - 1)) return net;
  }
}

function densePacking(tasks, logical, geometry) {
  const terminalStrips = geometry.strips.filter(strip => !strip.rail).length;
  if (terminalStrips - tasks.length * 2 > 4 || !tasks.every(task =>
    task.part.type === tasks[0]?.part.type && task.pins.length === 2 &&
    task.nets.every(net => logical.nets[net].terminals.length === 1))) return;
  if (logical.junctions.length || logical.ports.length) return;
  const unique = new Set();
  return tasks[0]?.seats.filter(({ pins: [a, b], body }) => {
    const key = `${Math.min(a, b)},${Math.max(a, b)}|${body.left},${body.top},${body.right},${body.bottom}`;
    if (unique.has(key)) return false;
    unique.add(key);
    return true;
  });
}

function rankPacking(choices, needed, stripOf, width) {
  const neighbors = new Map();
  for (const { seat: { pins: [a, b] } } of choices) {
    const left = stripOf[a], right = stripOf[b];
    if (!neighbors.has(left)) neighbors.set(left, new Set());
    if (!neighbors.has(right)) neighbors.set(right, new Set());
    neighbors.get(left).add(right);
    neighbors.get(right).add(left);
  }
  if (neighbors.size < needed) return [];
  let constrained;
  for (const [strip, partners] of neighbors) {
    if (constrained === undefined || partners.size < neighbors.get(constrained).size) constrained = strip;
  }
  return choices.filter(choice => {
    const [a, b] = choice.seat.pins.map(pin => stripOf[pin]);
    const left = neighbors.get(a), right = neighbors.get(b);
    let lost = 0;
    for (const neighbor of left) {
      if (neighbor !== b && neighbors.get(neighbor).size === 1 + Number(right.has(neighbor))) lost++;
    }
    for (const neighbor of right) {
      if (neighbor !== a && !left.has(neighbor) && neighbors.get(neighbor).size === 1) lost++;
    }
    if (neighbors.size - lost < needed) return false;
    choice.score += lost * 25 + (a === constrained || b === constrained ? -200 : 0);
    return true;
  }).sort((a, b) => a.score - b.score).slice(0, width);
}

function rankedSeats(task, depth, state, geometry, roles, control, packing, signalGrouping) {
  const choices = [];
  const { stripOf, holes } = geometry;
  const group = state.groups.get(task.group);
  for (const seat of packing ?? task.seats) {
    control.tick('candidateChecks');
    let unavailable = false;
    for (let i = 0; i < seat.pins.length; i++) {
      const pin = seat.pins[i], owner = state.owners[stripOf[pin]];
      if (state.unavailable[pin] || owner >= 0 && owner !== task.nets[i]) { unavailable = true; break; }
    }
    if (unavailable) continue;
    if (seat.blocked.some(pin => state.occupied[pin])) continue;
    let collision = false;
    for (let i = 0; i < depth; i++) {
      if (overlaps(seat.body, state.placed[i].body)) { collision = true; break; }
    }
    if (collision) continue;
    let score = seat.cost;
    for (let i = 0; i < seat.pins.length; i++) {
      const pin = seat.pins[i];
      const net = task.nets[i], strip = stripOf[pin], user = state.users[net], hole = holes[pin];
      if (state.owners[strip] === net) score -= 180;
      else if (user.count && (!signalGrouping || roles[net] === 'signal')) {
        const span = Math.abs(hole.x - user.x / user.count) + Math.abs(hole.y - user.y / user.count);
        score += Math.min(span, 300) * (roles[net] === 'signal' ? .28 : .08);
      }
      score -= Math.min(state.free[strip], 4) * 3;
    }
    if (group?.count) score += (Math.abs(seat.pose.x - group.x / group.count) +
      Math.abs(seat.pose.y - group.y / group.count)) * .12;
    if (packing) { choices.push({ seat, score }); continue; }
    if (choices.length === control.config.branchWidth && score >= choices.at(-1).score) continue;
    const index = choices.findIndex(choice => choice.score > score);
    choices.splice(index < 0 ? choices.length : index, 0, { seat, score });
    if (choices.length > control.config.branchWidth) choices.pop();
  }
  return packing ? rankPacking(choices, 2 * (state.placed.length - depth), stripOf, control.config.branchWidth) : choices;
}

function createTasks(logical, geometry, project, netFor, control, ordering) {
  const cache = new Map(), { stripOf } = geometry;
  const groupFor = new Map(Object.entries(logical.groups).flatMap(([group, ids]) => ids.map(id => [id, group])));
  const multiPin = logical.parts.some(part => part.pins.length > 2);
  const tasks = logical.parts.map(part => {
    if (!cache.has(part.type)) {
      const all = seatsFor(part.type, geometry, project, control);
      cache.set(part.type, { all, domains: new Map() });
    }
    const pins = part.pins.map(pin => `${part.id}.${pin.id}`);
    const nets = pins.map(pin => netFor.get(pin));
    const { all, domains } = cache.get(part.type);
    const positions = new Map();
    const partition = nets.map(net => {
      if (!positions.has(net)) positions.set(net, positions.size);
      return positions.get(net);
    });
    const key = partition.join(',');
    if (!domains.has(key)) {
      const compatible = partition.length === 2 ? (partition[0] === partition[1] ? all :
        all.filter(({ pins: [a, b] }) => stripOf[a] !== stripOf[b])) : all.filter(({ pins }) => {
        for (const [index, pin] of pins.entries()) for (let j = 0; j < index; j++) {
          if (stripOf[pin] === stripOf[pins[j]] && partition[index] !== partition[j]) return false;
        }
        return true;
      });
      domains.set(key, compatible);
    }
    const body = all[0]?.body;
    const connectivity = nets.reduce((sum, index) => {
      const net = logical.nets[index];
      return sum + (!multiPin || ordering === 'existing' || net.role === 'signal' ? net.terminals.length : 0);
    }, 0);
    return { part, pins, nets, group: groupFor.get(part.id), seats: domains.get(key), connectivity,
      area: body ? (body.right - body.left) * (body.bottom - body.top) : 0 };
  });
  return tasks.sort((a, b) => (ordering === 'largest' ? b.area - a.area : 0) ||
    a.seats.length - b.seats.length || (multiPin && ordering === 'constrained' ? b.pins.length - a.pins.length : 0) ||
    b.connectivity - a.connectivity || compare(a.part.id, b.part.id));
}

function findLayout(project, logical, geometry, tasks, netFor, control, ordering) {
  const state = placementState(geometry, logical, tasks);
  const roles = logical.nets.map(net => net.role);
  const packing = ordering === 'constrained' ? densePacking(tasks, logical, geometry) : undefined;
  const signalGrouping = ordering !== 'existing' && tasks.some(task => task.pins.length > 2);
  let latestIssue;

  function search(depth) {
    control.poll();
    if (depth === tasks.length) {
      control.tick('jumperAttempts');
      const pinHoles = new Map(tasks.flatMap(({ pins }, i) => pins.map((pin, index) => [pin, state.placed[i].pins[index]])));
      const connections = connectBreadboard({ geometry, logical, state, pinHoles, netFor, check: () => control.tick('jumperChecks') });
      if (!connections.issue) return connections;
      latestIssue = connections.issue;
      return;
    }
    const task = tasks[depth], choices = rankedSeats(task, depth, state, geometry, roles, control, packing, signalGrouping);
    if (!choices.length) latestIssue = { code: 'no-remaining-seat', subject: task.part.id };
    for (const { seat } of choices) {
      control.tick('placementAttempts');
      updateSeat(seat, task, state, geometry, 1);
      const constrained = limitingNet(state);
      if (constrained === undefined) {
        state.placed[depth] = seat;
        control.search.deepestPlacement = Math.max(control.search.deepestPlacement, depth + 1);
        const result = search(depth + 1);
        if (result) return result;
      } else {
        latestIssue = { code: 'jumper-capacity-reserved', subject: task.part.id, net: constrained };
        control.search.placementRejections.capacity++;
      }
      updateSeat(seat, task, state, geometry, -1);
      control.tick('backtracks');
      if (control.search.deepestPlacement - depth > control.config.backtrackDepth) {
        throw new SearchStopped('search-budget-exhausted', 'backtrack-depth-limit', task.part.id);
      }
    }
  }

  const result = search(0);
  if (!result) return { issue: latestIssue ?? { code: 'no-layout-within-search' } };
  project.parts = tasks.map(({ part }, i) => {
    const { id, type, props, locked, note } = part;
    return { id, type, props, ...state.placed[i].pose, ...(locked ? { locked } : {}), ...(note === undefined ? {} : { note }) };
  }).sort((a, b) => compare(a.id, b.id));
  return result;
}

function materialize(project, logical, { junctions, wires }) {
  const endpoint = value => value?.startsWith('&') ? junctions[value.slice(1)] : value;
  const remap = (record, fields) => {
    const result = { ...record };
    for (const key of fields) if (Object.hasOwn(record, key)) result[key] = endpoint(record[key]);
    return result;
  };
  Object.assign(project, {
    wires, labels: logical.labels.map(label => remap(label, ['pin'])),
    ports: logical.ports.map(port => remap(port, ['pin'])),
    probes: logical.probes.map(probe => remap(probe, ['a', 'b'])),
    stimuli: logical.stimuli, files: logical.files, custom: logical.custom,
    simulation: logical.simulation, groups: logical.groups
  });
  const topology = logical.assertions.some(check => check.kind === 'net') ? buildNets(project) : null;
  project.assertions = logical.assertions.map(check => {
    if (check.kind !== 'net') return remap(check, check.kind === 'pin' ? ['target'] : []);
    const { terminals, ...rule } = check;
    return { ...rule, target: topology.pinNet.get(endpoint(terminals[0]))?.id };
  });
}

/** Generate and independently verify a separate version 1 project on the explicitly selected board. */
export function generateBreadboard(source, options = {}) {
  const start = performance.now();
  const boardType = options?.boardType, rails = options?.rails, ordering = options?.ordering ?? 'constrained';
  const board = { id: 'B', type: boardType, rails: rails ?? defaultRails(boardType), x: 0, y: 0, rotation: 0, cuts: [] };
  let config, control, optimization;
  let phase = 'generation';
  const outcome = (status, issues = [], extra = {}) => ({
    status, ok: status === 'generated', board: { id: board.id, type: boardType, rails: board.rails },
    issues, search: control?.search ?? null, elapsedMs: performance.now() - start, ...extra
  });
  if (!supportedBoards.has(boardType)) {
    return outcome('invalid-options', [{ code: boardType === undefined ? 'board-required' : 'unsupported-board', subject: boardType }]);
  }
  try {
    config = readLimits(options.limits);
    optimization = readGenerationCleanup(options.optimization);
    if (!orderings.has(ordering)) throw new Error('Invalid component ordering');
    if (options.shouldCancel !== undefined && typeof options.shouldCancel !== 'function') throw new Error('Invalid cancellation callback');
  } catch (error) { return outcome('invalid-options', [{ code: 'invalid-options', subject: error.message }]); }
  control = searchControl(config, optimization ? { ...options, shouldCancel: () => options.shouldCancel?.(phase) } : options, start);

  try {
    control.poll();
    let prepared;
    try { prepared = prepareLogicalBreadboard(source, { boardType, rails }); }
    catch (error) { return outcome('invalid-source', [{ code: 'invalid-source', subject: error.message }]); }
    control.poll();
    const { logical, components, issues, name } = prepared;
    const unsupported = components.filter(part => !['two-pin', 'multi-pin'].includes(part.kind) &&
      !(part.kind === 'dip' && supportedDips.has(part.pins.length))).map(part =>
      ({ code: 'unsupported-footprint', subject: part.id, type: part.type, kind: part.kind }));
    if (unsupported.length) return outcome('unsupported', unsupported);
    if (issues.length) return outcome(issues.some(issue => issue.code === 'invalid-rails') ? 'invalid-options' : 'infeasible', issues);
    const project = { ...emptyProject(name), board: false, boards: [board] };
    const geometry = boardGeometry(project);
    const terminalStrips = geometry.strips.filter(strip => !strip.rail).length;
    const componentNets = logical.nets.filter(net => net.terminals.some(pin => !pin.startsWith('&'))).length;
    if (componentNets > terminalStrips) return outcome('infeasible',
      [{ code: 'insufficient-compatible-strips', subject: boardType, required: componentNets, available: terminalStrips }]);

    const netFor = new Map(logical.nets.flatMap((net, i) => net.terminals.map(pin => [pin, i])));
    const tasks = createTasks(logical, geometry, project, netFor, control, ordering);
    const unseatable = tasks.find(task => !task.seats.length);
    if (unseatable) return outcome('infeasible', [{ code: 'no-legal-footprint-seat', subject: unseatable.part.id }]);
    const result = findLayout(project, logical, geometry, tasks, netFor, control, ordering);
    if (result.issue) {
      const { net, ...issue } = result.issue;
      return outcome('search-budget-exhausted', [{ ...issue, ...(net === undefined ? {} : {
        net: logical.nets[net].labels[0] ?? logical.nets[net].terminals[0]
      }) }]);
    }
    control.poll();
    materialize(project, logical, result);
    const validationStart = optimization ? performance.now() : 0;
    if (optimization) {
      phase = 'initial-validation';
      control.poll();
    }
    let validation;
    try { validation = validateLogicalBreadboard(source, project, { junctions: result.junctions,
      ...(optimization ? { portHoles: result.portHoles } : {}) }); }
    catch (error) {
      return outcome('internal-validation-failure', [{ code: 'validator-error', subject: error.message }]);
    }
    control.poll();
    if (!validation.valid) return outcome('internal-validation-failure', validation.issues);
    const initial = { project, junctions: result.junctions, portHoles: result.portHoles, validation };
    if (!optimization) return outcome('generated', [], initial);
    const { portHoles, reboundPorts, ...checked } = validation;
    initial.validation = checked;
    const cleanup = optimizeGeneratedBreadboard(source, initial, optimization, {
      deadline: start + config.maxTimeMs, signal: options.signal, shouldCancel: options.shouldCancel,
      stages: { generationMs: validationStart - start, initialValidationMs: performance.now() - validationStart }
    });
    if (cleanup.cancelled) return outcome('cancelled', [{ code: 'cancelled' }], { optimization: cleanup.optimization });
    return outcome('generated', [], { ...cleanup.value, optimization: cleanup.optimization });
  } catch (error) {
    if (error instanceof SearchStopped) return outcome(error.status, [error.issue]);
    throw error;
  }
}
