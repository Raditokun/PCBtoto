import { inspectPhysicalPlacement } from '../../core/physical-placement.mjs';
import { emptyProject, newWire } from '../../core/project.mjs';
import { defaultRails } from '../../core/prototyping.mjs';
import { mappingReferences } from '../breadboard-mapping/corpus.mjs';
import { adaptReference, atHole, generationCases } from './corpus.mjs';

const boards = ['bb170', 'bb400', 'bb830'];
const basicTypes = new Map([
  ['npn-switch', ['TO-92', 'two-pin']], ['potentiometer', ['potentiometer']], ['pushbutton', ['tactile', 'two-pin']],
  ['ne555-timer', ['DIP-8', 'two-pin']], ['lm358-follower', ['DIP-8']], ['dip14-logic', ['DIP-14']],
  ['dip16-shift-register', ['DIP-16']], ['interconnected-ics', ['DIP-14', 'DIP-16']]
]);

function physicalReference(id, boardType, packages, parts, nets, { junctions = {}, ports = [], groups = {}, probes = [] } = {}) {
  const source = { ...emptyProject(id), board: false, groups, ports, probes };
  const reference = { ...emptyProject(id), board: false, groups, boards: [
    { id: 'B', type: boardType, x: 0, y: 0, rotation: 0, rails: defaultRails(boardType), cuts: [] }
  ] };
  for (const [id, type, pad, props = {}] of parts) {
    const part = { id, type, props };
    source.parts.push(part);
    reference.parts.push(atHole(reference, part, '@B.' + pad, 0));
  }
  const anchors = Object.fromEntries(Object.entries(junctions).map(([id, hole]) => [id, '@B.' + hole]));
  source.junctions = Object.keys(anchors).map(id => ({ id }));
  const endpoint = name => name.startsWith('&') ? anchors[name.slice(1)] : name;
  reference.ports = ports.map(port => ({ ...port, pin: endpoint(port.pin) }));
  reference.probes = probes.map(probe => ({ ...probe, a: endpoint(probe.a), ...(probe.b ? { b: endpoint(probe.b) } : {}) }));
  const model = inspectPhysicalPlacement(reference);
  const bodies = [...model.parts.values()].map(part => part.body);
  const reserved = new Set([...model.occupants.keys(), ...Object.values(anchors)]);
  const sockets = new Map([...model.boards.get('B').strips].map(([id, strip]) => [id, strip.holes.filter(hole =>
    !reserved.has(hole.id) && !bodies.some(body =>
      body.left < hole.x && body.right > hole.x && body.top < hole.y && body.bottom > hole.y))]));
  function available(strip) {
    const pad = sockets.get(strip).shift();
    if (!pad) throw new Error(`Reference ${id} ran out of sockets in ${strip}`);
    return pad.id;
  }
  for (const [name, first, ...others] of nets) {
    source.labels.push({ name, pin: first });
    reference.labels.push({ name, pin: endpoint(first) });
    for (const pin of others) newWire(source, first, pin);
    const strips = [...new Set([first, ...others].map(pin => {
      const point = endpoint(pin);
      return model.holes.get(point.startsWith('@') ? point : model.topology.touching.get(point)).strip;
    }))];
    // The fixtures specify seats and net membership independently of the generator.
    for (let i = 1; i < strips.length; i++) newWire(reference, available(strips[i - 1]), available(strips[i]));
  }
  return { id, source, reference, referenceOptions: { junctions: anchors }, packages,
    options: { boardType }, knownFeasible: true, multiPin: true };
}

function varied(item, seed) {
  let state = seed;
  function shuffle(items) {
    const shuffled = items.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const j = state % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }
  const source = structuredClone(item.source);
  source.parts = shuffle(source.parts).map((part, index) => ({ ...part, x: 400 + 37 * index, y: -280 + 29 * index,
    rotation: index % 4 * 90 }));
  source.labels = shuffle(source.labels);
  source.wires = shuffle(source.wires);
  return { ...item, id: item.id + '/' + seed, source, seed };
}

export function generationCasesV42() {
  const originals = generationCases().map(item => ({ ...item, v41: true, packages: ['two-pin'] }));
  const references = mappingReferences();
  const npn = references.find(item => item.id === 'npn-switch');
  const promoted = originals.find(item => item.id === 'unsupported-multi-pin');
  Object.assign(promoted, { expected: 'generated', issue: undefined, knownFeasible: true, multiPin: true,
    packages: basicTypes.get(npn.id), reference: npn.candidate, referenceOptions: npn.options });
  const cases = [];
  for (const { id, source, candidate, options } of references.filter(item => basicTypes.has(item.id))) {
    for (const boardType of boards) {
      if (id === 'interconnected-ics' && boardType === 'bb170') continue;
      cases.push({ id: `${id}/${boardType}`, source, reference: adaptReference(candidate, boardType),
        referenceOptions: options, options: { boardType }, packages: basicTypes.get(id), knownFeasible: true, multiPin: true });
    }
  }

  cases.push(physicalReference('interconnected-ics/bb170', 'bb170', ['DIP-14', 'DIP-16'],
    [['U', '74hc08', 'E1'], ['V', '74hc595', 'E9']],
    [['VCC', 'U.vcc', 'V.vcc'], ['GND', 'U.gnd', 'V.gnd'], ['DATA', 'U.1y', 'V.ds']]));
  cases.push(physicalReference('bc547-amplifier/bb400', 'bb400', ['TO-92', 'two-pin'],
    [['Q', 'bc547b', 'E12'], ['RC', 'resistor', 'A8', { resistance: 4700 }],
      ['RB', 'resistor', 'A13', { resistance: 100000 }], ['C', 'ceramic', 'J12', { capacitance: .1 }]],
    [['VCC', 'RC.p1'], ['GND', 'Q.e'], ['DRIVE', 'RB.p2'], ['BASE', 'Q.b', 'RB.p1'],
      ['COLLECTOR', 'Q.c', 'RC.p2', 'C.p1'], ['OUT', 'C.p2']],
    { ports: [{ name: 'Input', kind: 'input', pin: 'RB.p2' }, { name: 'Output', kind: 'output', pin: 'C.p2' }] }));
  cases.push(physicalReference('pnp-switch/bb170', 'bb170', ['TO-92', 'two-pin'],
    [['Q', '2n3906', 'E10'], ['R', 'resistor', 'A7'], ['D', 'led', 'J12']],
    [['VCC', 'Q.e'], ['DRIVE', 'R.p1'], ['BASE', 'Q.b', 'R.p2'], ['LOAD', 'Q.c', 'D.anode'], ['GND', 'D.cathode']]));

  const counterParts = [['U', '74hc393', 'E4']];
  const counterNets = [['VCC', 'U.vcc'], ['GND', 'U.gnd'], ['CLOCK', 'U.1clk'], ['RESET', 'U.1clr']];
  for (const [index, pad] of ['A12', 'C17', 'A22', 'C25'].entries()) {
    counterParts.push([`R${index}`, 'resistor', pad, { resistance: 470 }],
      [`D${index}`, 'led', `J${12 + 3 * index}`]);
    counterNets.push([`Q${index}`, `U.1q${index}`, `R${index}.p1`],
      [`LED_${index}`, `R${index}.p2`, `D${index}.anode`]);
    counterNets[1].push(`D${index}.cathode`);
  }
  cases.push(physicalReference('counter-leds/bb400', 'bb400', ['DIP-14', 'two-pin'], counterParts, counterNets,
    { ports: [{ name: 'Clock', kind: 'input', pin: 'U.1clk' }] }));

  const timerShift = physicalReference('timer-shift-split/bb830', 'bb830', ['DIP-8', 'DIP-16', 'two-pin'],
    [['T', 'ne555', 'E5'], ['U', '74hc595', 'E15'], ['R1', 'resistor', 'A10', { resistance: 10000 }],
      ['R2', 'resistor', 'A24', { resistance: 47000 }], ['C', 'ceramic', 'J10', { capacitance: .1 }]],
    [['VCC_ANALOG', '&Analog', 'T.vcc', 'T.reset', 'R1.p1'], ['VCC_DIGITAL', '&Digital', 'U.vcc', 'U.mr'],
      ['GND', '&Return', 'T.gnd', 'U.gnd', 'U.oe', 'C.p2'], ['DISCHARGE', 'T.disch', 'R1.p2', 'R2.p1'],
      ['TIMING', 'T.trig', 'T.thresh', 'R2.p2', 'C.p1'], ['CLOCK', 'T.out', 'U.shclk'],
      ['DATA', 'U.ds'], ['LATCH', 'U.stclk'], ['OUT', 'U.qa']],
    { junctions: { Analog: 'T+2', Digital: 'T+30', Return: 'T-2' },
      ports: [{ name: 'Analog supply', kind: 'input', pin: '&Analog' }, { name: 'Digital supply', kind: 'input', pin: '&Digital' },
        { name: 'Return', kind: 'input', pin: '&Return' }, { name: 'Latch', kind: 'input', pin: 'U.stclk' },
        { name: 'Data', kind: 'input', pin: 'U.ds' }, { name: 'Serial output', kind: 'output', pin: 'U.qa' }],
      probes: [{ name: 'Timer voltage', a: 'T.out' }], groups: { Timer: ['T', 'R1', 'R2', 'C'] } });
  cases.push(timerShift);
  const timer = cases.find(item => item.id === 'ne555-timer/bb170');
  const access = Array.from({ length: 6 }, (_, index) => ({ name: 'Supply access ' + (index + 1), kind: 'input', pin: 'U.vcc' }));
  cases.push({ ...timer, id: 'ne555-access-backtracking/bb170',
    source: { ...timer.source, ports: access }, reference: { ...timer.reference, ports: access } });
  for (const item of [timerShift, cases.find(item => item.id === 'interconnected-ics/bb170')]) {
    for (const seed of [1931, 20261128]) cases.push(varied(item, seed));
  }

  for (const [id, source, expected, issue, packages] of [
    ['legacy-dip-geometry', 'circuit "Incompatible geometry"\npart U 74hc00', 'unsupported', 'unsupported-footprint', ['incompatible DIP']],
    ['dip16-capacity', 'circuit "Independent DIP leads"\npart A 74hc595\npart B 74hc595\npart C 74hc595',
      'infeasible', 'insufficient-strips', ['DIP-16']]
  ]) cases.push({ id, source, options: { boardType: 'bb170' }, expected, issue, packages, multiPin: true });
  cases.push({ ...timerShift, id: 'cancel-multi-pin-placement', control: true,
    options: { ...timerShift.options, cancelAfter: 120 }, expected: 'cancelled', issue: 'cancelled' });
  return [...originals, ...cases];
}
