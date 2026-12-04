import { describeLogic } from './logic-models.mjs';
import { buildNets, definition, parseCDL, validateProject } from './project.mjs';

const limits = { maxInputs: [8, 10], maxOutputs: [16, 32], maxRows: [256, 1024], maxDepth: [128, 512],
  maxWork: [100000, 500000], maxReportBytes: [4000000, 16000000], maxTimeMs: [1500, 10000] };
const binary = value => value === 0 || value === 1;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const partId = pin => pin.split('.')[0];
const segmentDevices = new Set(['seg47', 'seg48']);
const assumptions = [
  'Stage 1 evaluates settled, ideal logic levels using the project’s modeled connectivity.',
  'Physical logic models use checked DC supplies. Signals assume compatible drive levels without loading or timing effects.',
  'Results describe the simulated circuit under these assumptions. Reachability and hardware behavior require additional analysis.'
];

class AnalysisStopped extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function invalid(message) {
  throw new AnalysisStopped('invalid', 'invalid-request', message);
}

function limit(message) {
  throw new AnalysisStopped('limited', 'analysis-budget', message);
}

function runControls(options) {
  const selected = options.limits ?? {};
  if (!plain(selected) || Object.keys(selected).some(key => !Object.hasOwn(limits, key))) invalid('Use supported analysis limits.');
  const config = Object.fromEntries(Object.entries(limits).map(([key, [fallback, ceiling]]) => {
    const value = selected[key] ?? fallback;
    if (!Number.isInteger(value) || value < 1 || value > ceiling) invalid(`${key} must be an integer from 1 to ${ceiling}.`);
    return [key, value];
  }));
  const deadline = performance.now() + config.maxTimeMs;
  return { config, check() {
    if (options.signal?.aborted || options.shouldCancel?.()) {
      throw new AnalysisStopped('cancelled', 'cancelled', 'Analysis was cancelled.');
    }
    if (performance.now() >= deadline) limit('The time budget expired. Select a smaller output cone.');
  } };
}

function selectSignals(ports, pinNet, selected, kind) {
  if (!Array.isArray(selected) || selected.length > 350) invalid(`Select ${kind} ports or endpoints in an array.`);
  const nets = new Set();
  return selected.map(item => {
    const request = typeof item === 'string' ? { pin: item } : item;
    const ref = request?.pin;
    const port = ports.find(port => port.kind === kind && port.name === ref);
    const pin = port?.pin ?? ref;
    const net = pinNet.get(pin);
    const label = request?.label ?? port?.name ?? pin;
    if (!net || typeof label !== 'string' || !label.trim() || label.length > 80) invalid(`Unknown ${kind} signal or invalid label for ${String(ref)}.`);
    if (nets.has(net)) invalid(`Select one ${kind} per connected net. ${ref} shares a selected net.`);
    nets.add(net);
    return { pin, label, net };
  });
}

function defaultOutputs(inventory, pinNet, selectedParts) {
  const drivers = [], consumed = new Set();
  for (const { part, logic } of inventory.values()) {
    if (!logic || (selectedParts && !selectedParts.has(part.id))) continue;
    for (const cell of logic.cells) {
      const pin = `${part.id}.${cell.pin}`;
      drivers.push(pin);
      for (const input of cell.inputs) consumed.add(pinNet.get(`${part.id}.${input}`));
    }
  }
  const outputs = drivers.filter(pin => !consumed.has(pinNet.get(pin)));
  const unique = new Map();
  for (const pin of (outputs.length ? outputs : drivers).sort(compare)) {
    const net = pinNet.get(pin);
    if (!unique.has(net)) unique.set(net, pin);
  }
  return [...unique.values()];
}

function inspect(project, options, config, check) {
  const { pinNet, referencePin } = buildNets(project);
  const reference = pinNet.get(referencePin);
  const inventory = new Map(project.parts.map(part => {
    const model = definition(project, part.type);
    return [part.id, { part, model, logic: describeLogic(part.type, model) }];
  }));
  const selectedParts = options.parts === undefined ? null : new Set(options.parts);
  if (selectedParts && (!Array.isArray(options.parts) || !selectedParts.size ||
    [...selectedParts].some(id => !inventory.has(id)))) invalid('Select existing component IDs for the subsystem.');
  const touchesScope = port => !selectedParts || pinNet.get(port.pin).pins.some(pin => selectedParts.has(partId(pin)));
  const ports = project.ports;
  const defaults = kind => ports.filter(port => port.kind === kind && touchesScope(port)).map(port => port.name);
  const inputCandidates = selectSignals(ports, pinNet, options.inputs ?? defaults('input'), 'input');
  const preferred = defaults('output');
  const outputs = selectSignals(ports, pinNet, options.outputs ?? (preferred.length ? preferred :
    defaultOutputs(inventory, pinNet, selectedParts)), 'output');
  const inputByNet = new Map(inputCandidates.map(signal => [signal.net, signal]));

  const diagnostics = [], reported = new Set();
  function issue(code, pin, message) {
    const key = `${code}/${pin ?? ''}`;
    if (reported.has(key)) return;
    reported.add(key);
    diagnostics.push({ code, ...(pin ? { pin } : {}), message });
  }
  const timed = new Set(project.stimuli.map(item => item.part));
  const netFacts = new Map();
  function facts(net) {
    if (netFacts.has(net)) return netFacts.get(net);
    const result = { drivers: [], unsupported: [], supplies: [], waveforms: [], blanking: [] };
    for (const endpoint of net.pins) {
      const entry = inventory.get(partId(endpoint));
      const { part, logic } = entry;
      const pin = endpoint.slice(part.id.length + 1);
      if (part.type === 'voltage') {
        if (pin === 'pos') result.supplies.push(entry);
        else if (net !== reference && (!selectedParts || selectedParts.has(part.id))) result.unsupported.push(endpoint);
        continue;
      }
      if (part.type === 'ground' || (selectedParts && !selectedParts.has(part.id))) continue;
      if (part.type === 'clock' || part.type === 'pulse') {
        if (pin === 'pos') result.waveforms.push(endpoint);
        else if (net !== reference) result.unsupported.push(endpoint);
        continue;
      }
      if (!logic) {
        result.unsupported.push(endpoint);
        continue;
      }
      const cell = logic.outputs.get(pin);
      if (cell) result.drivers.push({ ...entry, cell, endpoint });
      if (pin === 'bi' && segmentDevices.has(entry.model.digital?.behavior)) result.blanking.push(entry);
    }
    netFacts.set(net, result);
    return result;
  }

  function voltageOn(net, endpoint) {
    const { drivers, supplies, waveforms, blanking } = facts(net);
    for (const entry of blanking) checkBlanking(entry);
    if (supplies.length + drivers.length + waveforms.length + Number(net === reference) > 1) {
      issue('conflicting-drivers', endpoint, `Multiple drivers share ${net.id}. Isolate the competing outputs or sources.`);
      return;
    }
    if (net === reference) return 0;
    if (!supplies.length) return;
    const { part } = supplies[0];
    if (pinNet.get(`${part.id}.neg`) !== reference || timed.has(part.id) || !(part.props.voltage > 0)) {
      issue('unsupported-supply', endpoint, `${part.id} must be a fixed positive DC source on the common reference.`);
      return;
    }
    return part.props.voltage;
  }

  const supplyChecked = new Set(), visiting = new Set(), resolved = new Map(), usedInputs = new Set(), timedDrivers = new Set();
  const order = [], stateGroups = new Map(), usedParts = new Set();
  function checkSupply(driver) {
    const { part, model } = driver;
    if (!model.power || supplyChecked.has(part.id)) return;
    supplyChecked.add(part.id);
    const { positive, negative, min, max } = model.power;
    const endpoint = `${part.id}.${positive}`;
    const positiveNet = pinNet.get(endpoint);
    const negativePin = `${part.id}.${negative}`;
    const negativeNet = pinNet.get(negativePin);
    const supply = voltageOn(positiveNet, endpoint);
    const grounded = negativeNet === reference && voltageOn(negativeNet, negativePin) === 0;
    const loads = [...facts(positiveNet).unsupported, ...facts(negativeNet).unsupported];
    if (loads.length) issue('unsupported-supply-net', endpoint, `${part.id} shares its supply with unsupported circuitry at ${loads.join(', ')}.`);
    if (!grounded || supply === undefined ||
      supply < min - .001 || supply > max + .001 ||
      inputByNet.has(positiveNet) || inputByNet.has(reference)) {
      issue('unverified-power', endpoint, `${part.id} needs a fixed ${min}–${max} V supply and the common reference.`);
    }
  }

  function checkBlanking({ part, model }) {
    checkSupply({ part, model });
    const high = pinNet.get(`${part.id}.${model.power.positive}`);
    if (pinNet.get(`${part.id}.rbi`) !== high) {
      issue('bidirectional-blanking', `${part.id}.bi`, 'Tie the 7447/7448 ripple blanking input (RBI) to its high rail for Boolean analysis.');
    }
  }

  function inputsOf(driver) {
    const { part, model, cell } = driver;
    const inputs = new Map(cell.inputs.map(pin => [pin, pinNet.get(`${part.id}.${pin}`)]));
    for (const [pin, net] of inputs) {
      const endpoint = `${part.id}.${pin}`;
      visit(net, endpoint);
      const value = resolved.get(net);
      if (value?.kind === 'constant' && value.volts > 0 &&
        (model.power ? net !== pinNet.get(`${part.id}.${model.power.positive}`) : value.volts < 2.5)) {
        issue('unsupported-logic-level', endpoint, `The DC connection at ${endpoint} is outside the supported logic rail assumptions.`);
      }
    }
    return inputs;
  }

  function visit(net, pin) {
    check();
    if (visiting.has(net)) {
      issue('combinational-cycle', pin, `A combinational feedback path reaches ${pin}.`);
      return;
    }
    if (resolved.has(net)) return;
    const { drivers, unsupported, supplies, waveforms, blanking } = facts(net);
    const input = inputByNet.get(net);
    const count = drivers.length + supplies.length + waveforms.length + Number(net === reference) + Number(Boolean(input));
    for (const entry of blanking) checkBlanking(entry);
    if (count > 1) issue('conflicting-drivers', pin, `Multiple drivers share ${net.id}. Choose an undriven input or separate the outputs.`);
    if (unsupported.length) issue('unsupported-net', pin, `This logic net connects to unsupported circuitry at ${unsupported.join(', ')}.`);
    if (count > 1 || unsupported.length) {
      resolved.set(net, { kind: 'blocked' });
      return;
    }
    if (input) {
      usedInputs.add(net);
      resolved.set(net, { kind: 'input', pin: input.pin });
      return;
    }
    if (supplies.length || net === reference) {
      const volts = voltageOn(net, pin);
      resolved.set(net, volts === undefined ? { kind: 'blocked' } : { kind: 'constant', volts, level: Number(volts !== 0) });
      return;
    }
    if (waveforms.length) {
      timedDrivers.add(waveforms[0]);
      resolved.set(net, { kind: 'timed' });
      return;
    }
    const driver = drivers[0];
    if (!driver) {
      issue('floating-input', pin, `${pin} has no supported driver. Declare an input or connect it to a driver.`);
      resolved.set(net, { kind: 'blocked' });
      return;
    }
    usedParts.add(driver.part.id);
    checkSupply(driver);
    if (driver.cell.kind === 'state') {
      const group = `${driver.part.id}:${driver.cell.group}`;
      if (!stateGroups.has(group)) stateGroups.set(group, driver);
      resolved.set(net, { kind: 'state' });
      return;
    }
    if (visiting.size >= config.maxDepth) limit('The logic cone is too deep. Select a smaller subsystem.');
    visiting.add(net);
    const inputs = inputsOf(driver);
    visiting.delete(net);
    const node = { kind: 'logic', driver, inputs };
    order.push({ net, ...node });
    resolved.set(net, node);
  }

  if (!outputs.length) issue('no-digital-outputs', undefined, 'Declare an output port on a supported digital circuit.');
  for (const { pin, net } of outputs) visit(net, pin);
  for (const driver of stateGroups.values()) inputsOf(driver);
  if (!stateGroups.size) for (const pin of timedDrivers) {
    issue('time-varying-input', pin, 'Use an independent input port or subsystem boundary for exhaustive combinations of this timed signal.');
  }
  for (const { pin, net } of outputs) {
    const value = resolved.get(net);
    if (value?.kind === 'constant' && value.volts > 0 && value.volts < 2.5) {
      issue('unsupported-logic-level', pin, `The DC voltage at ${pin} is outside the supported logic rail assumptions.`);
    }
  }
  const inputs = inputCandidates.filter(({ net }) => usedInputs.has(net));
  if (options.inputs !== undefined) {
    for (const { pin, net } of inputCandidates) if (!usedInputs.has(net)) {
      issue('unused-input', pin, `The selected input ${pin} cannot drive the selected output cone.`);
    }
  }
  const labels = [...inputs, ...outputs].map(item => item.label);
  if (new Set(labels).size !== labels.length) invalid('Use distinct display labels for each input and output.');
  const state = [...stateGroups.entries()].map(([id, { part, logic, model, cell }]) => {
    const outputs = logic.cells.filter(item => item.group === cell.group).map(item => `${part.id}.${item.pin}`);
    const behavior = model.digital?.behavior ?? part.type;
    const observableBits = ['counter','register','dualCounter','ripple90','ripple93'].includes(behavior) ? outputs :
      ['dff','jk'].includes(behavior) ? outputs.filter(pin => !pin.endsWith('nq')) : [];
    return { id, part: part.id, type: part.type, behavior, outputs, observableBits,
      controls: cell.controls.map(({ pin, ...details }) => ({
        pin: `${part.id}.${pin}`, net: pinNet.get(`${part.id}.${pin}`).id, ...details
      })) };
  });
  const clockNets = new Map();
  for (const group of state) for (const control of group.controls) {
    if (control.role !== 'clock') continue;
    const net = pinNet.get(control.pin);
    if (!clockNets.has(net)) clockNets.set(net, []);
    clockNets.get(net).push({ pin: control.pin, edge: control.edge });
  }
  const classification = state.length ? (order.length ? 'mixed' : 'sequential') :
    order.length || (outputs.length && !diagnostics.length) ? 'combinational' : 'unsupported';
  return { classification, diagnostics, inputs, outputs, order, resolved, state,
    clockDomains: [...clockNets].map(([net, clocks]) => ({ net: net.id, clocks })),
    coverage: { parts: [...usedParts].sort(compare), scope: selectedParts ? 'selected-parts' : 'output-cones' } };
}

const column = ({ pin, label, net }) => ({ pin, label, net: net.id });
const symbol = label => /^[A-Za-z_]\w*(?:[.-][\w-]+)*$/.test(label) && !['AND','OR','XOR','NOT'].includes(label) ?
  label : JSON.stringify(label);

function mapExpression(expression, resolve) {
  if (Array.isArray(expression)) return [expression[0], ...expression.slice(1).map(term => mapExpression(term, resolve))];
  return resolve(expression);
}

function expressionValue(expression, lookup) {
  if (!Array.isArray(expression)) return lookup(expression);
  const args = expression.slice(1).map(term => expressionValue(term, lookup));
  if (!args.every(binary)) return;
  if (expression[0] === 'NOT') return 1 - args[0];
  if (expression[0] === 'AND') return Number(args.every(value => value === 1));
  if (expression[0] === 'OR') return Number(args.some(value => value === 1));
  return args.reduce((previous, value) => previous ^ value, 0);
}

function formatExpression(expression, name) {
  if (!Array.isArray(expression)) return String(name(expression));
  const args = expression.slice(1).map(term => formatExpression(term, name));
  return expression[0] === 'NOT' ? `NOT ${args[0]}` : `(${args.join(` ${expression[0]} `)})`;
}

function dontCareRows(request, outputs, rowCount) {
  const masks = new Map();
  if (request === undefined) return masks;
  if (!Array.isArray(request) || request.length > outputs.length) invalid('Use an array of output and row-index selections for don’t-cares.');
  for (const record of request) {
    const matches = outputs.filter(item => item.pin === record?.output || item.label === record?.output);
    const pin = matches[0]?.pin;
    if (matches.length !== 1 || masks.has(pin) || !Array.isArray(record.rows) || record.rows.length > rowCount ||
      record.rows.some(i => !Number.isInteger(i) || i < 0 || i >= rowCount) ||
      new Set(record.rows).size !== record.rows.length) invalid('Each don’t-care selection needs a distinct output and valid row indices.');
    masks.set(pin, record.rows.slice().sort((a,b) => a-b));
  }
  return masks;
}

function canonical(rows, index, names, check) {
  const ones = [], zeros = [], unknownRows = [], highImpedanceRows = [];
  for (const row of rows) {
    const value = row.outputs[index];
    (value === 1 ? ones : value === 0 ? zeros : value === 'Z' ? highImpedanceRows : unknownRows).push(row.index);
  }
  if (unknownRows.length || highImpedanceRows.length) return { unknownRows, highImpedanceRows };
  const high = new Set(ones), low = new Set(zeros);
  for (const { inputs, outputs } of rows) {
    check();
    const address = inputs.reduce((value, level) => value * 2 + level, 0);
    if (Number(high.has(address)) !== outputs[index] || Number(!low.has(address)) !== outputs[index]) {
      throw new AnalysisStopped('blocked', 'equation-verification', 'A canonical equation disagreed with the evaluated truth table.');
    }
  }
  function form(indices, sop) {
    if (!indices.length) return sop ? '0' : '1';
    if (!names.length) return sop ? '1' : '0';
    return indices.map(i => {
      const terms = rows[i].inputs.map((value, slot) => Boolean(value) === sop ? names[slot] : `NOT ${names[slot]}`);
      return terms.length === 1 ? terms[0] : `(${terms.join(sop ? ' AND ' : ' OR ')})`;
    }).join(sop ? ' OR ' : ' AND ');
  }
  return { canonical: { minterms: ones, maxterms: zeros, sop: form(ones, true), pos: form(zeros, false) } };
}

function enumerate(cone, options, config, check) {
  const { inputs, outputs, order, resolved } = cone;
  const rowCount = 2 ** inputs.length;
  if (inputs.length > config.maxInputs || rowCount > config.maxRows || outputs.length > config.maxOutputs) {
    limit('Too many signals or rows. Select fewer independent inputs or output cones.');
  }
  const size = expr => Array.isArray(expr) ? 1 + expr.slice(1).reduce((total, item) => total + size(item), 0) : 1;
  const cost = order.reduce((sum, node) => sum + 1 + node.inputs.size + size(node.driver.cell.expression), 0);
  if (rowCount * (cost + inputs.length + outputs.length * (inputs.length + 1)) > config.maxWork) {
    limit('The Boolean work budget was exceeded. Select a smaller output cone.');
  }
  const width = inputs.reduce((total, { label }) => total + symbol(label).length * 3 + 10, 0);
  if (rowCount * (48 + inputs.length * 4 + outputs.length * (60 + width)) > config.maxReportBytes) {
    limit('The estimated report would exceed the size budget. Select fewer signals or shorter display labels.');
  }
  const masks = dontCareRows(options.dontCares, outputs, rowCount);
  const constants = [...resolved].filter(([, value]) => value.kind === 'constant').map(([net, value]) => [net, value.level]);
  const rows = [], badStructure = new Set();
  for (let index = 0; index < rowCount; index++) {
    check();
    const digits = inputs.map((_, slot) => (index >> (inputs.length - 1 - slot)) & 1);
    const values = new Map(constants);
    inputs.forEach(({ net }, slot) => values.set(net, digits[slot]));
    const algebra = new Map(values);
    const modeled = new Map();
    for (const { net, driver, inputs: operands } of order) {
      const { cell, logic, part } = driver;
      // Reuse evaluation across channels only when the same active input subset was read.
      const key = part.id + '/' + cell.inputs.join(',');
      if (!modeled.has(key)) modeled.set(key, logic.evaluate(pin => {
        const value = values.get(operands.get(pin));
        return binary(value) ? value : 'X';
      }));
      const level = modeled.get(key)[cell.pin] ?? 'X';
      values.set(net, level);
      const computed = cell.expression && expressionValue(cell.expression, pin => algebra.get(operands.get(pin)));
      if (binary(computed) && binary(level) && computed !== level) {
        throw new AnalysisStopped('blocked', 'equation-verification', `The structure extracted for ${driver.endpoint} disagreed with the simulation model.`);
      }
      if (binary(computed) && computed === level) algebra.set(net, computed);
      else badStructure.add(net);
    }
    rows.push({ index, binary: digits.join(''), inputs: digits, outputs: outputs.map(({ net }) => values.get(net)) });
  }
  const terminals = new Map(inputs.map(item => [item.net, item.pin]));
  const names = new Map(inputs.map(item => [item.pin, symbol(item.label)]));
  const definitions = [];
  const term = net => resolved.get(net).kind === 'constant' ? resolved.get(net).level : terminals.get(net);
  for (const { net, driver, inputs: operands } of order) {
    if (badStructure.has(net) || [...operands.values()].some(value => term(value) === undefined)) continue;
    const expression = mapExpression(driver.cell.expression, pin => term(operands.get(pin)));
    terminals.set(net, driver.endpoint);
    definitions.push({ pin: driver.endpoint, expression, text: formatExpression(expression, ref => names.get(ref) ?? ref) });
  }
  const functions = outputs.map(({ net, pin }, index) => {
    const result = canonical(rows, index, inputs.map(({ label }) => symbol(label)), check);
    const dontCares = masks.get(pin) ?? [];
    const excluded = new Set(dontCares);
    const minterms = [], maxterms = [];
    for (const row of rows) {
      if (excluded.has(row.index)) continue;
      if (row.outputs[index] === 1) minterms.push(row.index);
      else if (row.outputs[index] === 0) maxterms.push(row.index);
    }
    const ref = term(net);
    return { pin, verified: Boolean(result.canonical), ...result, notation: { minterms, maxterms, dontCares },
      ...(ref === undefined ? {} : { structural: { ref, text: names.get(ref) ?? String(ref) } }) };
  });
  return { rows, functions, structuralDefinitions: definitions };
}

/** Classify and, where supported, exhaustively analyze the selected outputs of a version 1 project or CDL circuit. */
export function analyzeLogic(source, options = {}) {
  let summary;
  try {
    if (!plain(options) || (options.shouldCancel !== undefined && typeof options.shouldCancel !== 'function') ||
      (options.parts !== undefined && !Array.isArray(options.parts))) invalid('Use an analysis options object and a list of component IDs.');
    const { config, check } = runControls(options);
    check();
    let project;
    try {
      project = typeof source === 'string' ? parseCDL(source, { logical: true, placeOmitted: true }) : validateProject(source);
    } catch (error) {
      throw new AnalysisStopped('invalid', 'invalid-project', error.message);
    }
    const cone = inspect(project, options, config, check);
    const { classification, inputs, outputs, coverage, state, clockDomains, diagnostics } = cone;
    summary = { version: 1, project: project.name, classification, coverage, inputs: inputs.map(column), outputs: outputs.map(column),
      state, clockDomains, assumptions, diagnostics };
    check();
    if (diagnostics.length) return { ...summary, status: 'blocked' };
    if (state.length) return { ...summary, status: 'classified', diagnostics: [{
      code: 'sequential-analysis-pending', message: 'Use state transitions for these clocked or latched outputs. Stage 1 classifies them.'
    }] };
    const table = enumerate(cone, options, config, check);
    const complete = table.functions.every(item => item.verified);
    return { ...summary, status: complete ? 'verified' : 'partial', ...table };
  } catch (error) {
    if (!(error instanceof AnalysisStopped)) throw error;
    return { version: 1, classification: 'unsupported', ...summary, status: error.status,
      diagnostics: [...(summary?.diagnostics ?? []), { code: error.code, message: error.message }] };
  }
}
