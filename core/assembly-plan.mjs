import { validateLogicalBreadboard } from './logical-breadboard.mjs';
import { buildNets, definition, validateProject } from './project.mjs';

const mode = 'solderless-breadboard';
const supportedBoards = new Set(['bb170', 'bb400', 'bb830']);
const maxVoltage = 24;
const maxCurrentMa = 100;
const maxStoredJoules = 1;
const defaults = { jumpersFirst: true, lowProfileFirst: true };
const axialPackages = new Set(['Axial resistor', 'Axial 7.62 mm', 'Axial 10.16 mm', 'DO-35', 'DO-41']);
const workspace = 'prepare-workspace';
const inspection = 'visual-inspection';
const completion = 'complete';
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const by = key => (a, b) => compare(a[key], b[key]);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = (code, subject) => ({ valid: false, issues: [{ code, ...(subject === undefined ? {} : { subject }) }] });

function sameData(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return (!Array.isArray(a) || a.length === b.length) && keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameData(a[key], b[key]));
}

function readPower(power) {
  if (!object(power)) return;
  if (sameData(power, { kind: 'unpowered' })) return { kind: 'unpowered' };
  const { kind, maxVoltage: volts, maxCurrentMa: milliamps } = power;
  if (kind === 'current-limited-dc' && Number.isFinite(volts) && volts > 0 && volts <= maxVoltage &&
    Number.isFinite(milliamps) && milliamps > 0 && milliamps <= maxCurrentMa && Object.keys(power).length === 3) {
    return { kind, maxVoltage: volts, maxCurrentMa: milliamps };
  }
}

function readRules(rules) {
  if (!object(rules) || Object.entries(rules).some(([key, value]) =>
    !Object.hasOwn(defaults, key) || typeof value !== 'boolean')) return;
  return { ...defaults, ...rules };
}

function storedEnergy(project, power) {
  const volts = power.maxVoltage ?? maxVoltage;
  const amps = (power.maxCurrentMa ?? maxCurrentMa) / 1000;
  return project.parts.reduce((total, { props }) => total +
    .5 * (props.capacitance ?? 0) * 1e-6 * volts ** 2 +
    .5 * (props.inductance ?? 0) * 1e-3 * amps ** 2, 0);
}

function prepare(input, { source, junctions, portHoles, power, rules = {} } = {}) {
  const declaredPower = readPower(power);
  if (!declaredPower) return fail('unsupported-power-envelope');
  const preferences = readRules(rules);
  if (!preferences) return fail('invalid-assembly-rules');
  let project;
  try { project = validateProject(input); }
  catch (error) { return fail('invalid-project', error.message); }
  const [selected] = project.boards;
  if (project.board || project.boards.length !== 1 || !supportedBoards.has(selected.type)) return fail('unsupported-board');
  if (!project.parts.length) return fail('empty-assembly');
  if (source == null) return fail('missing-logical-source');

  const result = validateLogicalBreadboard(source, project, { junctions, portHoles, rebuildAccess: portHoles === undefined });
  if (!result.valid) return { valid: false, issues: result.issues };
  if (storedEnergy(project, declaredPower) > maxStoredJoules) return fail('unsupported-stored-energy');

  const { id, type, x, y, rotation, rails } = selected;
  const board = { id, type, x, y, rotation, rails };
  const access = {
    ports: project.ports.slice().sort(by('name')).map(({ name, kind, pin }) =>
      ({ name, kind, terminal: pin, hole: result.portHoles[name] })),
    junctions: Object.keys(junctions ?? {}).sort().map(id => ({ id, hole: junctions[id] }))
  };
  const copper = buildNets({ ...project, labels: [] });
  return { valid: true, project, board, access, power: declaredPower, rules: preferences, copper };
}

function identification(part, model) {
  return { component: part.id, type: part.type, package: model.package ?? model.footprint, properties: part.props };
}

function orientation(part, model) {
  const target = { component: part.id, rotation: part.rotation, method: 'match-footprint' };
  const pin = id => `${part.id}.${id}`;
  if (model.package?.startsWith('PDIP-')) {
    target.method = 'pin-one';
    target.pinOne = pin(model.pins.find(pin => pin.number === 1).id);
  } else if (model.polar) {
    target.method = 'polarity';
    target.positive = pin('p1');
    target.negative = pin('p2');
  } else if (model.pins.some(({ id }) => id === 'anode') && model.pins.some(({ id }) => id === 'cathode')) {
    target.method = 'anode-cathode';
    target.anode = pin('anode');
    target.cathode = pin('cathode');
  } else if (['bjt', 'regulator'].includes(model.analog?.kind)) {
    target.method = 'manufacturer-pinout';
  }
  if (model.polarity) target.catalogPolarity = model.polarity;
  if (model.datasheet) target.datasheet = model.datasheet;
  return target;
}

function insertion(part, model, copper) {
  return { component: part.id, side: 'component', leads: model.pins.map(pin => {
    const terminal = `${part.id}.${pin.id}`;
    return { terminal, name: pin.name, ...(pin.number === undefined ? {} : { number: pin.number }), hole: copper.touching.get(terminal) };
  }) };
}

const jumper = wire => ({ wire: wire.id, a: wire.a, b: wire.b, color: wire.color });
const operationId = (kind, ref) => ref === undefined ? kind : `${kind}:${ref}`;

function orderedOperations(prepared) {
  const { project, board, rules, copper } = prepared;
  const operations = new Map(), priorities = new Map(), installs = [];
  function add(kind, ref, target, requires, priority) {
    const id = operationId(kind, ref);
    operations.set(id, { id, kind, target, requires });
    priorities.set(id, priority);
    return id;
  }

  const boardTarget = { board: board.id };
  add(workspace, undefined, boardTarget, [], 0);
  for (const part of project.parts.slice().sort(by('id'))) {
    const model = definition(project, part.type);
    const low = rules.lowProfileFirst && axialPackages.has(model.package ?? model.footprint);
    const priority = low ? 2 : 3;
    const identify = add('identify-component', part.id, identification(part, model), [workspace], priority);
    const orient = add('verify-orientation', part.id, orientation(part, model), [identify], priority);
    installs.push(add('insert-component', part.id, insertion(part, model, copper), [orient], priority));
  }
  for (const wire of project.wires.slice().sort(by('id'))) {
    installs.push(add('connect-jumper', wire.id, jumper(wire), [workspace], rules.jumpersFirst ? 1 : 4));
  }
  add(inspection, undefined, boardTarget, installs.sort(), 5);
  add(completion, undefined, boardTarget, [inspection], 6);

  // Visit prerequisites first, then prefer earlier priorities and stable project IDs.
  const result = [], seen = new Set();
  function visit(op) {
    if (seen.has(op.id)) return;
    for (const dependency of op.requires) visit(operations.get(dependency));
    seen.add(op.id);
    result.push(op);
  }
  const preferred = [...operations.values()].sort((a, b) => priorities.get(a.id) - priorities.get(b.id));
  preferred.forEach(visit);
  return result;
}

function compareCopper(expected, actual) {
  if (expected.pinNet.size !== actual.pinNet.size) return false;
  const forward = new Map(), reverse = new Map();
  for (const [terminal, net] of expected.pinNet) {
    const rebuilt = actual.pinNet.get(terminal);
    if (!rebuilt || (forward.has(net) && forward.get(net) !== rebuilt) ||
      (reverse.has(rebuilt) && reverse.get(rebuilt) !== net)) return false;
    forward.set(net, rebuilt);
    reverse.set(rebuilt, net);
  }
  return true;
}

function verify(prepared, plan) {
  const { project, board, access, power, rules, copper } = prepared;
  if (plan?.version !== 1 || plan.mode !== mode || !Array.isArray(plan.operations)) return fail('invalid-assembly-plan');
  if (!sameData(plan.board, board) || !sameData(plan.access, access) ||
    !sameData(plan.power, power) || !sameData(plan.rules, rules)) return fail('stale-assembly-plan');
  const { operations } = plan;
  if (operations.length !== 3 + project.parts.length * 3 + project.wires.length) return fail('operation-coverage');

  const parts = new Map(project.parts.map(part => [part.id, part]));
  const wires = new Map(project.wires.map(wire => [wire.id, wire]));
  const builtParts = [], builtWires = [], builtIds = new Set(), seen = new Set();
  for (const op of operations) {
    if (!object(op?.target) || typeof op.id !== 'string' || !Array.isArray(op.requires)) return fail('invalid-operation');
    const { id, kind, target, requires } = op;
    if (seen.has(id)) return fail('duplicate-operation', id);
    let ref, expectedTarget, mandatory;
    switch (kind) {
      case workspace:
      case inspection:
      case completion:
        if (kind === inspection && builtIds.size !== parts.size + wires.size) return fail('incomplete-inspection', id);
        expectedTarget = { board: board.id };
        mandatory = kind === workspace ? [] : kind === inspection ? builtIds : [inspection];
        break;
      case 'identify-component':
      case 'verify-orientation':
      case 'insert-component': {
        ref = target.component;
        const part = parts.get(ref);
        if (!part) return fail('unknown-component', id);
        const model = definition(project, part.type);
        if (kind === 'identify-component') {
          expectedTarget = identification(part, model);
          mandatory = [workspace];
        } else if (kind === 'verify-orientation') {
          expectedTarget = orientation(part, model);
          mandatory = [operationId('identify-component', ref)];
        } else {
          expectedTarget = insertion(part, model, copper);
          mandatory = [operationId('verify-orientation', ref)];
          builtParts.push(part);
          builtIds.add(id);
        }
        break;
      }
      case 'connect-jumper': {
        ref = target.wire;
        const wire = wires.get(ref);
        if (!wire) return fail('unknown-wire', id);
        expectedTarget = jumper(wire);
        mandatory = [workspace];
        builtWires.push({ id: ref, a: target.a, b: target.b });
        builtIds.add(id);
        break;
      }
      default: return fail('unsupported-operation', id);
    }
    if (id !== operationId(kind, ref) || !sameData(target, expectedTarget)) return fail('operation-target-changed', id);
    const dependencies = new Set(requires);
    if (dependencies.size !== requires.length || [...mandatory].some(dep => !dependencies.has(dep)) ||
      requires.some(dep => !seen.has(dep))) return fail('operation-dependency', id);
    seen.add(id);
  }
  if (!seen.has(completion)) return fail('operation-coverage');
  const assembled = buildNets({ ...project, parts: builtParts, wires: builtWires, labels: [] });
  if (!compareCopper(copper, assembled)) return fail('assembly-connectivity');
  return { valid: true, issues: [], connectivity: { terminals: assembled.pinNet.size, nets: assembled.nets.length } };
}

/** Derive an unpowered plan from one verified layout and its separately supplied logical intent. */
export function createAssemblyPlan(project, options) {
  const prepared = prepare(project, options);
  if (!prepared.valid) return prepared;
  const { board, access, power, rules } = prepared;
  const plan = { version: 1, mode, board, access, power, rules, operations: orderedOperations(prepared) };
  const result = verify(prepared, plan);
  return result.valid ? { ...result, plan } : result;
}

/** Check an ordered plan without regenerating it or trusting its metadata, operations, or dependency order. */
export function validateAssemblyPlan(project, plan, options) {
  const prepared = prepare(project, options);
  return prepared.valid ? verify(prepared, plan) : prepared;
}
