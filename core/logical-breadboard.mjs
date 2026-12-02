import { electricalRoles } from './auto-clean-conventions.mjs';
import { verifyBreadboardAccess } from './breadboard-access.mjs';
import { breadboardFootprint } from './breadboard-footprints.mjs';
import { catalog } from './catalog.mjs';
import { inspectPhysicalPlacement } from './physical-placement.mjs';
import { boardIndex, defaultRails } from './prototyping.mjs';
import { buildNets, definition, parseCDL, validateProject } from './project.mjs';

const boardTypes = new Set(['bb170', 'bb400', 'bb830']);
const fitTolerance = .01;
const compareKeys = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const by = (key) => (a, b) => compareKeys(a[key], b[key]);
const pinFields = ['pin'];

function sourceProject(input) {
  if (typeof input === 'string') return parseCDL(input, { logical: true });
  const withPose = item => item && { ...item, x: item.x ?? 0, y: item.y ?? 0 };
  return validateProject({
    ...input,
    board: input?.board ?? false,
    parts: input?.parts?.map(withPose),
    junctions: (input?.junctions ?? []).map(withPose)
  });
}

function endpointRecords(project) {
  return [[project.labels, pinFields], [project.ports, pinFields], [project.probes, ['a', 'b']],
    [project.assertions.filter(check => check.kind === 'pin'), ['target']]];
}

function aliases(labels) {
  const pairs = labels.map(({ name, pin }) => [name.toUpperCase(), pin]);
  return [...new Map(pairs.map(pair => [JSON.stringify(pair), pair])).entries()]
    .sort(([a], [b]) => compareKeys(a, b)).map(([, pair]) => ({ name: pair[0], pin: pair[1] }));
}

function assertionNet(topology, target) {
  const name = target.toUpperCase();
  // Match the names exported by the simulator, including aliases on the reference net.
  return topology.nets.find(net => net.index >= 0 && (net.id === name || net.labels?.includes(name)));
}

function normalize(source) {
  const project = sourceProject(source);
  const topology = buildNets(project);
  const usesHoles = [[project.wires, ['a', 'b']], ...endpointRecords(project)].some(([records, fields]) =>
    records.some(record => fields.some(field => record[field]?.startsWith('@'))));
  if (topology.touching.size || usesHoles) throw new Error('A logical source cannot use breadboard contacts');

  const parts = project.parts.map(({ id, type, props, locked, note }) => {
    const model = definition(project, type);
    const terminalLinks = Object.hasOwn(catalog, type) ? model.terminalLinks ?? [] : [];
    return {
      id, type, props,
      ...(locked ? { locked } : {}), ...(note !== undefined ? { note } : {}),
      ...(model.package || model.footprint ? { package: model.package ?? model.footprint } : {}),
      pins: model.pins.map(({ id, number }) => ({ id, ...(number !== undefined ? { number } : {}) })),
      terminalLinks: (model.analog?.kind === 'display' ? [['com1', 'com2'], ...terminalLinks] : terminalLinks)
        .map(group => group.slice().sort())
    };
  }).sort(by('id'));
  const junctions = project.junctions.map(({ id }) => id).sort();
  const roles = electricalRoles(project, topology);
  const nets = new Map(topology.nets.map(net => [net, {
    terminals: net.members.filter(endpoint => !endpoint.startsWith('@')).sort(),
    labels: (net.labels ?? []).slice().sort(),
    role: roles.get(net),
    reference: net.index === 0
  }]));
  const assertions = project.assertions.map(check => {
    if (check.kind !== 'net') return check;
    const { target, ...condition } = check;
    const net = nets.get(assertionNet(topology, target));
    if (!net) throw new Error(`Assertion targets an unavailable net: ${target}`);
    return { ...condition, terminals: net.terminals };
  });

  return { project, logical: {
    parts, junctions,
    nets: [...nets.values()].filter(net => net.terminals.length)
      .sort((a, b) => compareKeys(a.terminals[0], b.terminals[0])),
    labels: aliases(project.labels), explicitGround: topology.explicitGround,
    ports: project.ports.slice().sort(by('name')), probes: project.probes.slice().sort(by('name')),
    assertions, stimuli: project.stimuli, simulation: project.simulation,
    groups: project.groups, files: project.files, custom: project.custom
  } };
}

/** Return a version 1 project's electrical contents without schematic or breadboard geometry. */
export function normalizeLogicalCircuit(source) {
  return normalize(source).logical;
}

function assessFootprints(project, logical) {
  return logical.parts.map(({ id, type, pins, package: name }) => {
    const footprint = breadboardFootprint(type, definition(project, type));
    // V3 can move these parts in legacy layouts, but they are outside V4's initial support.
    const supported = Boolean(footprint && type !== 'button' && name !== 'PDIP-20');
    return { id, type, ...(name ? { package: name } : {}), pins, kind: supported ? footprint.kind : null,
      boards: supported ? footprint.boards.filter(type => boardTypes.has(type)) : [] };
  });
}

function boardCapacity(logical, components, layout) {
  const terminalHoles = layout.holes.filter(hole => !hole.rail).length;
  const strips = new Set(layout.holes.map(hole => hole.strip)).size;
  const leads = components.reduce((total, component) => total + component.pins.length, 0);
  const issues = [];
  if (leads > terminalHoles || logical.junctions.length > layout.holes.length) {
    issues.push({ code: 'insufficient-holes', subject: layout.type });
  }
  if (logical.nets.length > strips) issues.push({ code: 'insufficient-strips', subject: layout.type });
  return issues;
}

/** Component nets need terminal strips even when power rails are available. */
export function terminalStripIssue(logical, boardType, available) {
  const required = logical.nets.filter(net => net.terminals.some(pin => !pin.startsWith('&'))).length;
  if (required > available) return { code: 'insufficient-compatible-strips', subject: boardType, required, available };
}

/** Normalize once for a caller that needs the logical circuit and its preflight report. */
export function prepareLogicalBreadboard(source, { boardType, rails, rejectPCBLayout = false } = {}) {
  const { project, logical } = normalize(source);
  const components = assessFootprints(project, logical);
  const issues = components.filter(part => !part.kind).map(({ id, type }) =>
    ({ code: 'unsupported-footprint', subject: id, type }));
  if (rejectPCBLayout) {
    const { pcb } = project;
    if (Object.keys(pcb.placement).length || pcb.traces.length || pcb.holes.length ||
      pcb.vias.length || pcb.nodes.length || pcb.zones.length || pcb.silk.length) issues.push({ code: 'physical-pcb-source' });
  }
  if (boardType !== undefined) {
    if (!boardTypes.has(boardType)) issues.push({ code: 'unsupported-board', subject: boardType });
    else {
      const railType = defaultRails(boardType);
      if (rails !== undefined && !(railType === 'none' ? rails === 'none' : ['continuous', 'split'].includes(rails))) {
        issues.push({ code: 'invalid-rails', subject: boardType });
      } else if (issues.length === 0) {
        const board = { id: 'B', type: boardType, x: 0, y: 0, rotation: 0, rails: rails ?? railType };
        issues.push(...boardCapacity(logical, components, boardIndex({ boards: [board] }).layouts[0]));
      }
    }
  }
  return { logical, name: project.name, eligible: issues.length === 0, components, issues };
}

/** Check the supported package set and, optionally, hard lower bounds for a selected board. */
export function checkBreadboardFootprints(source, options) {
  const { eligible, components, issues } = prepareLogicalBreadboard(source, options);
  return { eligible, components, issues };
}

function equalData(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equalData(a[key], b[key]));
}

function mapJunctions(logical, model, board, junctions, addIssue) {
  if (!junctions || typeof junctions !== 'object' || Array.isArray(junctions)) {
    addIssue('invalid-junction-mapping');
    return new Map();
  }
  const mapping = new Map(), used = new Set();
  const expected = new Set(logical.junctions);
  for (const id of Object.keys(junctions).sort()) {
    const target = junctions[id];
    if (!expected.has(id)) addIssue('unknown-logical-junction', id);
    else if (model.holes.get(target)?.board !== board.layout.id || used.has(target)) addIssue('invalid-junction-hole', id);
    else {
      used.add(target);
      mapping.set('&' + id, target);
    }
  }
  for (const id of expected) if (!Object.hasOwn(junctions, id)) addIssue('missing-junction-mapping', id);
  return mapping;
}

function inspectCandidate(candidate, model, board, addIssue) {
  for (const { part, pins, fit } of model.parts.values()) {
    if (fit !== 'supported') addIssue(fit, part.id);
    else if (pins.some(({ hole, point }) => Math.hypot(point.x - hole.x, point.y - hole.y) > fitTolerance)) {
      addIssue('off-grid-pin', part.id);
    }
  }
  for (const key of model.collisions.keys()) addIssue('component-collision', key);
  for (const wire of candidate.wires) {
    if (wire.kind === 'solder' || [wire.a, wire.b].some(endpoint => model.holes.get(endpoint)?.board !== board.layout.id)) {
      addIssue('invalid-jumper', wire.id);
    }
  }
  for (const [id, occupants] of model.occupants) {
    if (occupants.length > 1) addIssue('hole-conflict', id);
    const { x, y } = model.holes.get(id);
    for (const { part, body } of model.parts.values()) {
      if (x <= body.left + fitTolerance || x >= body.right - fitTolerance ||
          y <= body.top + fitTolerance || y >= body.bottom - fitTolerance) continue;
      if (occupants.some(item => item.kind === 'jumper' || !item.endpoint.startsWith(part.id + '.'))) {
        addIssue('blocked-hole', `${part.id}|${id}`);
      }
    }
  }
}

function compareElectrical(logical, candidate, model, endpoint, addIssue) {
  // Labels remain in the candidate for simulation, but cannot replace copper or jumpers.
  const copper = candidate.labels.length ? buildNets({ ...candidate, labels: [] }) : model.topology;
  const physicalNets = new Map();
  const labeledNets = new Map();
  for (const net of logical.nets) {
    const matched = new Set();
    for (const terminal of net.terminals) {
      const pin = endpoint(terminal);
      const actual = copper.pinNet.get(pin);
      if (!actual) { addIssue('missing-terminal', terminal); continue; }
      if (!matched.has(actual)) {
        if (physicalNets.has(actual) && physicalNets.get(actual) !== net) addIssue('net-short', terminal);
        else physicalNets.set(actual, net);
        matched.add(actual);
      }
      const labeled = model.topology.pinNet.get(pin);
      if (!labeledNets.has(net)) labeledNets.set(net, labeled);
      if (Boolean(labeled?.index === 0) !== net.reference) addIssue('ground-reference-changed', terminal);
    }
    if (matched.size > 1) addIssue('net-open', net.terminals[0]);
  }
  if (logical.explicitGround !== model.topology.explicitGround) addIssue('ground-reference-changed');
  for (const wire of candidate.wires) {
    if (!physicalNets.has(copper.pinNet.get(wire.a))) addIssue('orphan-jumper', wire.id);
  }
  // A name can be printed anywhere on its electrically verified net.
  const expectedLabels = new Map(logical.nets.flatMap(net => net.labels.map(name => [name, net])));
  const seenLabels = new Set();
  for (const { name, pin } of candidate.labels) {
    const key = name.toUpperCase();
    if (!expectedLabels.has(key) || expectedLabels.get(key) !== physicalNets.get(copper.pinNet.get(pin))) {
      addIssue('net-labels-changed', key);
    }
    seenLabels.add(key);
  }
  for (const name of expectedLabels.keys()) if (!seenLabels.has(name)) addIssue('net-labels-changed', name);
  return { labeledNets, copper };
}

function verifyMetadata(logical, candidate, model, endpoint, labeledNets, addIssue) {
  const parts = new Map(candidate.parts.map(part => [part.id, part]));
  for (const { id, type, props, locked, note } of logical.parts) {
    const part = parts.get(id);
    if (!part) addIssue('missing-component', id);
    else if (part.type !== type || !equalData(props, part.props) || part.locked !== locked || part.note !== note) {
      addIssue('component-data-changed', id);
    }
    parts.delete(id);
  }
  for (const id of parts.keys()) addIssue('extra-component', id);

  const mapEndpoints = (records, fields) => records.map(record => {
    const mapped = { ...record };
    for (const field of fields) if (Object.hasOwn(mapped, field)) mapped[field] = endpoint(mapped[field]);
    return mapped;
  });
  for (const [key, fields] of [['ports', pinFields], ['probes', ['a', 'b']]]) {
    if (!equalData(mapEndpoints(logical[key], fields), candidate[key].slice().sort(by('name')))) addIssue('metadata-changed', key);
  }
  for (const key of ['groups', 'files', 'custom', 'stimuli', 'simulation']) {
    if (!equalData(logical[key], candidate[key])) addIssue('metadata-changed', key);
  }

  const netsByTerminal = new Map(logical.nets.map(net => [net.terminals[0], net]));
  if (logical.assertions.length !== candidate.assertions.length) addIssue('metadata-changed', 'assertions');
  else for (const [index, check] of logical.assertions.entries()) {
    const actual = candidate.assertions[index];
    if (check.kind === 'net' && actual.kind === 'net') {
      const { terminals, ...condition } = check;
      const { target, ...actualCondition } = actual;
      const expectedNet = labeledNets.get(netsByTerminal.get(terminals[0]));
      if (expectedNet && assertionNet(model.topology, target) === expectedNet && equalData(condition, actualCondition)) continue;
    } else if (equalData(check.kind === 'pin' ? { ...check, target: endpoint(check.target) } : check, actual)) continue;
    addIssue('assertion-changed', String(index + 1));
  }
}

/** Independently verify one hand-authored physical project. Junction mappings use bare source IDs as keys. */
export function validateLogicalBreadboard(source, input, { junctions = {}, portHoles, rebuildAccess = false } = {}) {
  let baseline;
  try { baseline = normalize(source); }
  catch (error) {
    return { status: 'invalid-source', valid: false, physicalValid: null, equivalent: null,
      issues: [{ code: 'invalid-source', subject: error.message }] };
  }
  const { project, logical } = baseline;
  const components = assessFootprints(project, logical);
  const unsupported = components.filter(part => !part.kind);
  if (unsupported.length) {
    return { status: 'unsupported', valid: false, physicalValid: null, equivalent: null,
      issues: unsupported.map(({ id, type }) => ({ code: 'unsupported-footprint', subject: id, type })) };
  }
  let candidate;
  try { candidate = validateProject(input); }
  catch (error) {
    return { status: 'invalid-candidate', valid: false, physicalValid: false, equivalent: null,
      issues: [{ code: 'invalid-project', subject: error.message }] };
  }
  const [selected] = candidate.boards;
  if (candidate.board || candidate.boards.length !== 1 || !boardTypes.has(selected.type)) {
    return { status: 'invalid-candidate', valid: false, physicalValid: false, equivalent: null,
      issues: [{ code: 'unsupported-board' }] };
  }

  const capacityIssues = boardCapacity(logical, components, boardIndex(candidate).layouts[0]);
  if (capacityIssues.length) {
    return { status: 'infeasible', valid: false, physicalValid: false, equivalent: null, issues: capacityIssues };
  }
  const model = inspectPhysicalPlacement(candidate);
  const board = model.boards.get(selected.id);
  const issues = [];
  const addIssue = (code, subject) => issues.push({ code, ...(subject === undefined ? {} : { subject }) });
  if (candidate.junctions.length) addIssue('physical-junction');
  inspectCandidate(candidate, model, board, addIssue);
  const physicalValid = issues.length === 0;
  const physicalIssueCount = issues.length;

  const mapping = mapJunctions(logical, model, board, junctions, addIssue);
  const endpoint = pin => pin?.startsWith('&') ? mapping.get(pin) ?? pin : pin;
  const { labeledNets, copper } = compareElectrical(logical, candidate, model, endpoint, addIssue);
  verifyMetadata(logical, candidate, model, endpoint, labeledNets, addIssue);
  const equivalent = issues.length === physicalIssueCount;
  const valid = physicalValid && equivalent;
  if (valid && (portHoles !== undefined || rebuildAccess)) {
    const access = verifyBreadboardAccess(logical, model, copper, mapping, portHoles, rebuildAccess);
    const accessValid = access.issues.length === 0;
    return { status: accessValid ? 'valid' : 'invalid-candidate', valid: accessValid, physicalValid, equivalent, accessValid,
      issues: access.issues, metrics: model.metrics,
      ...(accessValid ? { portHoles: access.portHoles, reboundPorts: access.reboundPorts } : {}) };
  }
  return { status: valid ? 'valid' : 'invalid-candidate', valid, physicalValid, equivalent, issues, metrics: model.metrics };
}
