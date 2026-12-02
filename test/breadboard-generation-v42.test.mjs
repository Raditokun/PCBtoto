import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { generationCases } from '../benchmarks/breadboard-generation/corpus.mjs';
import { generationCasesV42 } from '../benchmarks/breadboard-generation/corpus-v42.mjs';
import { mappingReferences } from '../benchmarks/breadboard-mapping/corpus.mjs';
import { connectBreadboard } from '../core/breadboard-connections.mjs';
import { generateBreadboard } from '../core/breadboard-generation.mjs';
import { validateLogicalBreadboard } from '../core/logical-breadboard.mjs';
import { inspectPhysicalPlacement } from '../core/physical-placement.mjs';
import { addPart, newWire, parseCDL, toCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const references = mappingReferences();
const reference = id => references.find(item => item.id === id);

function checked(source, boardType) {
  const result = generateBreadboard(source, { boardType });
  assert.equal(result.status, 'generated', JSON.stringify(result.issues));
  const project = parseCDL(toCDL(result.project));
  assert.ok(validateLogicalBreadboard(source, project, { junctions: result.junctions }).valid);
  return inspectPhysicalPlacement(project);
}

test('V4.2a generates the previously unsupported TO-92 source without changing its pinout', () => {
  const { source } = reference('npn-switch');
  for (const [type, order] of [['2n3904', ['e', 'b', 'c']], ['bc547b', ['c', 'b', 'e']], ['2n3906', ['e', 'b', 'c']]]) {
    const variant = structuredClone(source);
    variant.parts.find(part => part.id === 'Q').type = type;
    const model = checked(variant, 'bb400');
    assert.deepEqual(model.parts.get('Q').pins.map(pin => pin.id), order);
    assert.equal(model.topology.pinNet.get('Q.c'), model.topology.pinNet.get('D.cathode'));
    assert.notEqual(model.topology.pinNet.get('Q.e'), model.topology.pinNet.get('Q.c'));
  }
});

test('V4.2a seats a potentiometer with its original wiper and parameters', () => {
  const { source } = reference('potentiometer');
  const model = checked(source, 'bb170');
  const pot = model.parts.get('P');
  assert.equal(pot.part.props.position, .25);
  assert.deepEqual(pot.pins.map(pin => pin.id), ['a', 'w', 'b']);
  assert.equal(new Set(pot.pins.map(pin => pin.hole.strip)).size, 3);
});

test('V4.2a keeps the tactile switch contact dynamic and preserves fixed pairs', () => {
  const { source } = reference('pushbutton');
  const model = checked(source, 'bb400');
  assert.equal(model.topology.pinNet.get('S.p1'), model.topology.pinNet.get('S.p1b'));
  assert.equal(model.topology.pinNet.get('S.p2'), model.topology.pinNet.get('S.p2b'));
  assert.notEqual(model.topology.pinNet.get('S.p1'), model.topology.pinNet.get('S.p2'));
  assert.equal(model.topology.pinNet.get('S.p2'), model.topology.pinNet.get('R.p1'));
});

test('a permanent package bridge can connect strips through a jumper socket on either strip', () => {
  const strips = [{ holes: [0] }, { holes: [1] }, { holes: [2] }];
  const holes = [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 1, y: 0 }, { id: 'C', x: 10, y: 0 }];
  const result = connectBreadboard({
    geometry: { strips, holes }, logical: { nets: [{ role: 'signal' }], junctions: [], ports: [] },
    state: { owners: Int16Array.of(0, 0, 0), netStrips: [new Set([0, 1, 2])],
      unavailable: Uint8Array.of(1, 0, 0), links: [[[0, 1]]] }, check: () => {}
  });
  assert.deepEqual(result.wires.map(({ a, b }) => [a, b]), [['B', 'C']]);
});

for (const id of ['ne555-timer', 'lm358-follower']) test(`V4.2b generates ${id} across the center gap`, () => {
  const { source } = reference(id);
  for (const board of ['bb170', 'bb400']) {
    const model = checked(source, board);
    const { pins, fit } = model.parts.get('U');
    assert.equal(fit, 'supported');
    assert.deepEqual(pins.map(pin => pin.number), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual([...new Set(pins.map(pin => pin.hole.row))].sort(), ['E', 'F']);
    assert.equal(new Set(pins.map(pin => pin.hole.strip)).size, 8);
  }
});

test('V4.2c preserves connected and unused named pins on a DIP-14 and DIP-16 pair', () => {
  const { source } = reference('interconnected-ics');
  const model = checked(source, 'bb170');
  for (const [id, count] of [['U', 14], ['V', 16]]) {
    const chip = model.parts.get(id);
    assert.equal(chip.pins.length, count);
    assert.equal(chip.pins.filter(pin => pin.hole.row === 'E').length, count / 2);
    assert.equal(chip.pins.filter(pin => pin.hole.row === 'F').length, count / 2);
  }
  assert.equal(model.topology.pinNet.get('U.1y'), model.topology.pinNet.get('V.ds'));
  assert.equal(model.topology.pinNet.get('U.vcc'), model.topology.pinNet.get('V.vcc'));
  assert.deepEqual(model.topology.pinNet.get('V.qg').pins, ['V.qg']);
  assert.deepEqual(model.topology.pinNet.get('U.4b').pins, ['U.4b']);
});

test('a DIP physical part can be generated from numbered logical CDL pins', () => {
  const model = checked(`
circuit "Physical shift register"
part U 74hc595
net VCC U.16 U.10
net GND U.8 U.13
port input "Clock" U.11
  `, 'bb170');
  assert.equal(model.parts.get('U').part.type, '74hc595');
  assert.equal(model.topology.pinNet.get('U.vcc'), model.topology.pinNet.get('U.mr'));
  assert.notEqual(model.topology.pinNet.get('U.qa'), model.topology.pinNet.get('U.shclk'));
});

test('catalog TO-220 regulators seat numbered leads on isolated terminal strips', () => {
  for (const [type, expected] of [['7805', ['in', 'gnd', 'out']], ['7812', ['in', 'gnd', 'out']],
    ['lm317', ['adj', 'out', 'in']]]) {
    const source = `circuit "Regulator pinout"\npart U ${type}\nport input "Input" U.${expected.indexOf('in') + 1}\nport output "Output" U.${expected.indexOf('out') + 1}`;
    for (const boardType of ['bb170', 'bb400', 'bb830']) {
      const result = generateBreadboard(source, { boardType });
      assert.ok(result.ok, JSON.stringify(result.issues));
      const project = parseCDL(toCDL(result.project));
      const model = inspectPhysicalPlacement(project);
      const { pins, fit } = model.parts.get('U');
      assert.equal(fit, 'supported');
      assert.deepEqual(pins.map(pin => [pin.number, pin.id]), expected.map((id, index) => [index + 1, id]));
      assert.equal(new Set(pins.map(pin => pin.hole.row)).size, 1);
      assert.equal(new Set(pins.map(pin => pin.hole.strip)).size, 3);
      assert.deepEqual(project.ports.map(({ pin }) => pin).sort(), ['U.in', 'U.out']);
      assert.ok(validateLogicalBreadboard(source, project, { portHoles: result.portHoles }).accessValid);
    }
  }
});

test('the 7805 supply needs copper connections, legal seating, and clear access sockets', () => {
  const source = readFileSync(new URL('../benchmarks/breadboard-generation/fixtures/7805-supply.cdl', import.meta.url), 'utf8');
  const result = generateBreadboard(source, { boardType: 'bb170' });
  assert.ok(result.ok, JSON.stringify(result.issues));
  const { junctions, portHoles } = result;
  const project = parseCDL(toCDL(result.project));
  const verify = (candidate, ports = portHoles) => validateLogicalBreadboard(source, candidate, { junctions, portHoles: ports });
  assert.ok(verify(project).accessValid);
  assert.equal(portHoles['Regulated output'], junctions.Tap);

  const wrongAccess = verify(project, { ...portHoles, 'DC supply': portHoles.Return });
  assert.equal(wrongAccess.physicalValid, true);
  assert.equal(wrongAccess.equivalent, true);
  assert.equal(wrongAccess.accessValid, false);
  assert.ok(wrongAccess.issues.some(issue => issue.code === 'stale-port-hole' && issue.subject === 'DC supply'));

  const model = inspectPhysicalPlacement(project);
  const open = structuredClone(project);
  const inputNet = model.topology.pinNet.get('U.in');
  open.wires = open.wires.filter(wire => model.topology.pinNet.get(wire.a) !== inputNet);
  assert.ok(open.wires.length < project.wires.length);
  assert.ok(verify(open).issues.some(issue => issue.code === 'net-open' && issue.subject === 'Cin.p1'));

  const rotated = structuredClone(project);
  const { x, y } = model.holes.get('@B.C2');
  Object.assign(rotated.parts.find(part => part.id === 'U'), { x, y, rotation: 90 });
  assert.ok(verify(rotated).issues.some(issue => issue.code === 'footprint-orientation' && issue.subject === 'U'));
});

test('V4.2 recovers the known-feasible dense packing with the existing default budget', () => {
  const { source, options } = generationCases().find(item => item.id === 'isolated-dense/bb170');
  const result = generateBreadboard(source, options);
  assert.equal(result.status, 'generated', JSON.stringify(result.issues));
  assert.equal(result.project.parts.length, 16);
  assert.ok(result.search.candidateChecks < 4000);
  assert.equal(result.project.wires.length, 0);
  assert.equal(generateBreadboard(source, { ...options, ordering: 'existing' }).status, 'search-budget-exhausted');
});

test('incompatible DIP geometry and packages outside the catalog scope stay unsupported', () => {
  for (const type of ['74hc00', 'resistor_0603', 'button', 'regulator']) {
    const result = generateBreadboard(`circuit "Unsupported"\npart U ${type}`, { boardType: 'bb400' });
    assert.equal(result.status, 'unsupported');
    assert.equal(result.issues[0].subject, 'U');
    assert.ok(!Object.hasOwn(result, 'project'));
  }
});

const expanded = generationCasesV42();
const scenario = id => expanded.find(item => item.id === id);

test('multi-pin seating backtracks to leave six free access sockets on the required net', () => {
  const { source, options } = scenario('ne555-access-backtracking/bb170');
  const result = generateBreadboard(source, options);
  assert.ok(result.ok, JSON.stringify(result.issues));
  assert.ok(result.search.backtracks > 0 && result.search.jumperAttempts > 1);
  const model = inspectPhysicalPlacement(result.project);
  const holes = Object.values(result.portHoles);
  assert.equal(new Set(holes).size, 6);
  for (const hole of holes) {
    assert.ok(!model.occupants.has(hole));
    assert.equal(model.topology.pinNet.get(hole), model.topology.pinNet.get('U.vcc'));
  }
  const limited = generateBreadboard(source, { ...options, limits: { backtracks: 0 } });
  assert.equal(limited.status, 'search-budget-exhausted');
  assert.ok(!Object.hasOwn(limited, 'project'));
});

test('seeds and schematic positions do not change the multi-IC physical project', () => {
  const { source, options } = scenario('timer-shift-split/bb830');
  const { project, junctions } = generateBreadboard(source, options);
  assert.ok(project);
  const model = inspectPhysicalPlacement(project);
  assert.notEqual(model.topology.pinNet.get(junctions.Analog), model.topology.pinNet.get(junctions.Digital));
  for (const seed of [1931, 20261128]) {
    const variant = scenario('timer-shift-split/bb830/' + seed);
    const actual = generateBreadboard(variant.source, variant.options);
    assert.deepEqual(actual.project, project);
    assert.deepEqual(actual.junctions, junctions);
  }
});

test('the generated timer and shift register preserve the clock waveform and separate driven supplies', () => {
  const { source, options } = scenario('timer-shift-split/bb830');
  const { project } = generateBreadboard(source, options);
  const drive = input => {
    const circuit = structuredClone(input);
    for (const item of [...circuit.parts, ...circuit.junctions]) {
      item.x ??= 0;
      item.y ??= 0;
    }
    const pin = name => circuit.ports.find(port => port.name === name).pin;
    for (const [name, voltage] of [['Analog supply', 5], ['Digital supply', 4.5]]) {
      const supply = addPart(circuit, 'voltage', -500, -500, { voltage });
      newWire(circuit, supply.id + '.pos', pin(name));
      newWire(circuit, supply.id + '.neg', pin('Return'));
    }
    newWire(circuit, pin('Data'), pin('Digital supply'));
    newWire(circuit, pin('Latch'), 'T.out');
    return simulate(circuit, { duration: .025, step: .0001 }).frames;
  };
  const before = drive(source), after = drive(project);
  assert.equal(before.length, after.length);
  const samples = after.map(frame => frame.probes['Timer voltage']);
  assert.ok(Math.min(...samples) < .2 && Math.max(...samples) > 3.5);
  for (const [index, step] of before.entries()) {
    assert.ok(Math.abs(step.probes['Timer voltage'] - samples[index]) < 1e-7);
    for (const name of ['Analog supply', 'Digital supply', 'Serial output']) {
      assert.ok(Math.abs(step.ports[name] - after[index].ports[name]) < 1e-7);
    }
  }
  assert.ok(after.at(-1).ports['Analog supply'] - after.at(-1).ports['Digital supply'] > .4);
});

test('multi-pin search cancellation omits all partial placement and keeps the source intact', () => {
  const { source, options } = scenario('cancel-multi-pin-placement');
  const original = structuredClone(source);
  let polls = 0;
  const result = generateBreadboard(source, { boardType: options.boardType, shouldCancel: () => ++polls >= options.cancelAfter });
  assert.equal(result.status, 'cancelled');
  assert.ok(result.search.deepestPlacement > 0);
  assert.ok(!Object.hasOwn(result, 'project'));
  assert.deepEqual(source, original);
});
