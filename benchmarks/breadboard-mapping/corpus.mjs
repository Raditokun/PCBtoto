import { addPart, definition, emptyProject, newWire } from '../../core/project.mjs';
import { boardIndex, rotatePoint } from '../../core/prototyping.mjs';

const pad = name => `@B.${name}`;

// Logical connections are specified using named pins. Seats and jumper endpoints are
// authored separately below, so the expected topology never comes from the candidate.
function reference(id, { placements, nets, jumpers = [], type = 'bb400', rotation = 0, junctions = {}, metadata = {} }) {
  const source = { ...emptyProject(id), board: false, ...structuredClone(metadata) };
  const candidate = { ...emptyProject(id), board: false, ...structuredClone(metadata) };
  candidate.boards.push({ id: 'B', type, x: 90, y: 120, rotation,
    rails: type === 'bb830' ? 'split' : type === 'bb170' ? 'none' : 'continuous' });
  for (const [name, partType, seat, props = {}, angle = rotation] of placements) {
    source.parts.push({ id: name, type: partType, props });
    const hole = boardIndex(candidate).points.get(pad(seat));
    const [pin] = definition(candidate, partType).pins;
    const offset = rotatePoint(pin.x, pin.y, angle);
    const part = addPart(candidate, partType, hole.x - offset.x, hole.y - offset.y, props);
    Object.assign(part, { id: name, rotation: angle });
  }
  source.junctions = Object.keys(junctions).map(id => ({ id }));
  const endpoint = name => name.startsWith('&') ? pad(junctions[name.slice(1)]) : name;
  for (const [name, ...pins] of nets) {
    const [first, ...rest] = pins;
    // MID deliberately uses labels at both terminals to exercise independent copper checks.
    for (const pin of name === 'MID' ? pins : [first]) {
      source.labels.push({ name, pin });
      candidate.labels.push({ name, pin: endpoint(pin) });
    }
    if (name !== 'MID') for (const pin of rest) newWire(source, first, pin);
  }
  for (const [a, b] of jumpers) newWire(candidate, pad(a), pad(b));
  for (const item of [...candidate.ports, ...candidate.probes, ...candidate.assertions.filter(check => check.kind === 'pin')]) {
    for (const field of ['pin', 'a', 'b', 'target']) if (Object.hasOwn(item, field)) item[field] = endpoint(item[field]);
  }
  return { id, source, candidate,
    options: { junctions: Object.fromEntries(Object.entries(junctions).map(([key, value]) => [key, pad(value)])) },
    expected: 'valid' };
}

export function mappingReferences() {
  const leds = [];
  const channels = [];
  const common = [['VCC'], ['GND']];
  const jumpers = [];
  for (let i = 0; i < 4; i++) {
    const column = 2 + i * 7;
    leds.push([`R${i}`, 'resistor', `A${column}`, { resistance: 330 }], [`D${i}`, 'led', `D${column + 4}`]);
    channels.push([`CH_${i}`, `R${i}.p2`, `D${i}.anode`]);
    common[0].push(`R${i}.p1`);
    common[1].push(`D${i}.cathode`);
    jumpers.push([`B${column}`, `T+${i + 1}`], [`E${column + 5}`, `T-${i + 1}`]);
  }
  return [
    reference('led-resistor', {
      type: 'bb170', rotation: 90,
      placements: [['R', 'resistor', 'A2', { resistance: 330 }], ['D', 'led', 'D6']],
      nets: [['VCC', 'R.p1'], ['LIMITED', 'R.p2', 'D.anode'], ['GND', 'D.cathode']]
    }),
    reference('voltage-divider', {
      placements: [['R1', 'resistor', 'A2', { resistance: 1000 }], ['R2', 'resistor', 'H6', { resistance: 2200 }]],
      nets: [['VCC', 'R1.p1'], ['MID', 'R1.p2', 'R2.p1'], ['GND', 'R2.p2']],
      jumpers: [['B6', 'I6']],
      metadata: { ports: [{ kind: 'input', name: 'Supply', pin: 'R1.p1' }],
        probes: [{ name: 'Output', a: 'R1.p2', b: 'R2.p2' }],
        assertions: [{ time: .01, kind: 'probe', target: 'Output', min: 3.3, max: 3.6 }],
        simulation: { duration: .02, step: .001 } }
    }),
    reference('rc-low-pass', {
      placements: [['R', 'resistor', 'A2', { resistance: 10000 }], ['C', 'ceramic', 'D6', { capacitance: .1 }]],
      nets: [['INPUT', 'R.p1'], ['FILTERED', 'R.p2', 'C.p1', '&OUT'], ['GND', 'C.p2']],
      junctions: { OUT: 'E6' },
      metadata: { ports: [{ kind: 'input', name: 'Drive', pin: 'R.p1' }, { kind: 'output', name: 'Filtered', pin: '&OUT' }],
        probes: [{ name: 'Capacitor voltage', a: '&OUT', b: 'C.p2' }],
        assertions: [{ time: .02, kind: 'pin', target: '&OUT', min: 4.8, max: 5.1 }],
        files: { 'notes.txt': 'Filter specifications.' },
        simulation: { duration: .02, step: .001 } }
    }),
    reference('diode-rectifier', {
      placements: [['D', 'diode_1n4148', 'A2'], ['R', 'resistor', 'D5']],
      nets: [['INPUT', 'D.anode'], ['RECTIFIED', 'D.cathode', 'R.p1'], ['GND', 'R.p2']]
    }),
    reference('lc-filter', {
      placements: [['L', 'inductor', 'A2'], ['C', 'film', 'D6']],
      nets: [['INPUT', 'L.p1'], ['OUTPUT', 'L.p2', 'C.p1'], ['GND', 'C.p2']]
    }),
    reference('npn-switch', {
      placements: [['R', 'resistor', 'A2'], ['Q', '2n3904', 'D8'], ['D', 'led', 'J10']],
      nets: [['VCC', 'D.anode'], ['LOAD_RETURN', 'Q.c', 'D.cathode'], ['BASE', 'Q.b', 'R.p2'],
        ['DRIVE', 'R.p1'], ['GND', 'Q.e']],
      jumpers: [['E10', 'F11'], ['B6', 'E9']]
    }),
    reference('potentiometer', {
      placements: [['P', 'potentiometer', 'E6', { position: .25 }]],
      nets: [['VCC', 'P.a'], ['DIVIDED', 'P.w'], ['GND', 'P.b']]
    }),
    reference('pushbutton', {
      placements: [['S', 'tactile4', 'C4'], ['R', 'resistor', 'A6', { resistance: 1000 }]],
      nets: [['GND', 'S.p1'], ['SWITCHED', 'S.p2', 'R.p1'], ['VCC', 'R.p2']],
      metadata: { ports: [{ kind: 'input', name: 'Supply', pin: 'R.p2' }],
        probes: [{ name: 'Switch output', a: 'S.p2b', b: 'S.p1b' }],
        stimuli: [{ time: .005, part: 'S', property: 'closed', value: true },
          { time: .015, part: 'S', property: 'closed', value: false }],
        simulation: { duration: .02, step: .001 } }
    }),
    reference('ne555-timer', {
      placements: [['U', 'ne555', 'E6'], ['R', 'resistor', 'A10'], ['C', 'ceramic', 'J15']],
      nets: [['VCC', 'U.vcc', 'R.p1', 'U.reset'], ['TIMING', 'U.disch', 'U.thresh', 'R.p2', 'C.p1'],
        ['GND', 'U.gnd', 'C.p2'], ['TRIGGER', 'U.trig'], ['OUTPUT', 'U.out']],
      jumpers: [['B10', 'J6'], ['D9', 'G6'], ['B14', 'H7'], ['I8', 'I7'], ['H8', 'F15'], ['D6', 'G16']]
    }),
    reference('lm358-follower', {
      placements: [['U', 'lm358', 'E6']],
      nets: [['VCC', 'U.vcc'], ['GND', 'U.vee'], ['INPUT', 'U.in1p'], ['OUTPUT', 'U.out1', 'U.in1n']],
      jumpers: [['A6', 'A7']]
    }),
    reference('dip14-logic', {
      placements: [['U', '74hc08', 'E5']],
      nets: [['VCC', 'U.vcc'], ['GND', 'U.gnd'], ['INPUT', 'U.1a', 'U.1b'], ['OUTPUT', 'U.1y']],
      jumpers: [['A5', 'A6']]
    }),
    reference('dip16-shift-register', {
      placements: [['U', '74hc595', 'E6']],
      nets: [['VCC', 'U.vcc', 'U.mr'], ['GND', 'U.gnd', 'U.oe'], ['DATA', 'U.ds'],
        ['SHIFT', 'U.shclk'], ['LATCH', 'U.stclk'], ['OUT', 'U.qa']],
      jumpers: [['H6', 'H12'], ['G9', 'A13']]
    }),
    reference('interconnected-ics', {
      placements: [['U', '74hc08', 'E5'], ['V', '74hc595', 'E17']],
      nets: [['VCC', 'U.vcc', 'V.vcc'], ['GND', 'U.gnd', 'V.gnd'], ['DATA', 'U.1y', 'V.ds']],
      jumpers: [['H5', 'H17'], ['A11', 'A24'], ['A7', 'H19']]
    }),
    reference('repeated-leds', { placements: leds, nets: [...common, ...channels], jumpers }),
    reference('split-rails-and-isolated-supplies', {
      type: 'bb830',
      placements: [['R1', 'resistor', 'A2'], ['R2', 'resistor', 'A24']],
      nets: [['VCC_ANALOG', 'R1.p1', '&ANALOG'], ['VCC_DIGITAL', 'R2.p1', '&DIGITAL'], ['GND', 'R1.p2', 'R2.p2']],
      junctions: { ANALOG: 'T+2', DIGITAL: 'T+30' },
      jumpers: [['B2', 'T+2'], ['B24', 'T+30'], ['B6', 'T-5'], ['B28', 'T-24']],
      metadata: { ports: [{ kind: 'input', name: 'Analog supply', pin: '&ANALOG' },
        { kind: 'input', name: 'Digital supply', pin: '&DIGITAL' }] }
    })
  ];
}

export function mappingCases() {
  const cases = mappingReferences();
  const reject = (basis, id, issue, edit, expected = 'invalid-candidate') => {
    const item = structuredClone(cases.find(item => item.id === basis));
    Object.assign(item, { id, expected, issue });
    edit(item);
    cases.push(item);
  };
  reject('led-resistor', 'unsupported-smd', 'unsupported-footprint', ({ source }) => {
    source.parts.push({ id: 'SMD', type: 'resistor_0603' });
  }, 'unsupported');
  reject('dip14-logic', 'unsupported-legacy-dip-geometry', 'unsupported-footprint', ({ source }) => {
    source.parts[0].type = '74hc00';
  }, 'unsupported');
  reject('led-resistor', 'too-large-for-bb170', 'insufficient-holes', ({ source }) => {
    for (let n = 0; n < 90; n++) source.parts.push({ id: `X${n}`, type: 'resistor' });
  }, 'infeasible');
  reject('led-resistor', 'insufficient-isolated-strips', 'insufficient-strips', ({ source }) => {
    for (let n = 0; n < 20; n++) source.parts.push({ id: `X${n}`, type: 'resistor' });
  }, 'infeasible');
  reject('voltage-divider', 'labels-hide-physical-open', 'net-open', ({ candidate }) => { candidate.wires.length = 0; });
  reject('split-rails-and-isolated-supplies', 'continuous-rail-shorts-domains', 'net-short',
    ({ candidate }) => { candidate.boards[0].rails = 'continuous'; });
  reject('rc-low-pass', 'missing-junction-map', 'missing-junction-mapping', ({ options }) => { options.junctions = {}; });
  reject('led-resistor', 'same-hole-jumper-and-lead', 'hole-conflict', ({ candidate }) => {
    newWire(candidate, pad('A2'), pad('B2'));
  });
  reject('led-resistor', 'unseated-lead', 'off-grid-pin', ({ candidate }) => { candidate.parts[0].x += 1; });
  reject('dip14-logic', 'dip-off-the-gap', 'partial-seating', ({ candidate }) => { candidate.parts[0].y -= 19; });
  reject('voltage-divider', 'changed-component-value', 'component-data-changed',
    ({ candidate }) => { candidate.parts[0].props.resistance = 5000; });
  reject('rc-low-pass', 'orphan-physical-jumper', 'orphan-jumper', ({ candidate }) => {
    newWire(candidate, pad('A22'), pad('A23'));
  });
  reject('lm358-follower', 'jumper-attached-to-symbolic-pin', 'invalid-jumper', ({ candidate }) => {
    newWire(candidate, 'U.vee', pad('D9'));
  });
  reject('potentiometer', 'blocked-jumper-under-pot', 'blocked-hole', ({ candidate }) => {
    newWire(candidate, pad('D6'), pad('B6'));
  });
  reject('voltage-divider', 'overlapping-component-bodies', 'component-collision', ({ candidate }) => {
    const [r1, r2] = candidate.parts;
    Object.assign(r2, { x: r1.x, y: r1.y + 19 });
  });
  reject('led-resistor', 'already-physical-source', 'invalid-source', item => {
    item.source = structuredClone(item.candidate);
  }, 'invalid-source');
  reject('led-resistor', 'illegal-perfboard', 'unsupported-board',
    ({ candidate }) => { candidate.boards[0] = { ...candidate.boards[0], type: 'perfboard' }; });
  return cases;
}
