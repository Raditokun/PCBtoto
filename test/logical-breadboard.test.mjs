import assert from 'node:assert/strict';
import test from 'node:test';
import { mappingCases, mappingReferences } from '../benchmarks/breadboard-mapping/corpus.mjs';
import { checkBreadboardFootprints, normalizeLogicalCircuit, validateLogicalBreadboard } from '../core/logical-breadboard.mjs';
import { addPart, buildNets, emptyProject, newWire, parseCDL, toCDL, validateProject } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const fixture = id => mappingReferences().find(reference => reference.id === id);

test('logical CDL supports modules, units and numeric pin aliases without weakening default syntax', () => {
  const cdl = `
circuit "Logical filter"
module stage R=10k
  part R resistor resistance=$R
  part C ceramic capacitance=100nF
  junction out
  net FILTERED R.p2 C.1 &out
  net GND C.2
end
use stage A
port output "Filtered" &A-out
probe "Output" &A-out A-C.2
  `;
  assert.throws(() => parseCDL(cdl), /Invalid use/);
  assert.throws(() => parseCDL(cdl.replace('use stage A', 'use stage A at 0 0')), /Invalid part/);
  const parsed = parseCDL(cdl, { logical: true });
  assert.equal(parsed.board, false);
  const logical = normalizeLogicalCircuit(cdl);
  assert.equal(logical.parts.find(part => part.id === 'A-R').props.resistance, 10000);
  assert.ok(Math.abs(logical.parts.find(part => part.id === 'A-C').props.capacitance - .1) < 1e-12);
  assert.deepEqual(logical.nets.find(net => net.labels.includes('FILTERED')).terminals, ['&A-out', 'A-C.p1', 'A-R.p2']);
  assert.deepEqual(logical.nets.find(net => net.labels.includes('GND')).terminals, ['A-C.p2']);
  assert.deepEqual(logical.ports, [{ name: 'Filtered', kind: 'output', pin: '&A-out' }]);
  assert.deepEqual(normalizeLogicalCircuit(toCDL(parsed)), logical);
});

test('normalization is independent of positions, cosmetics, component and net ordering', () => {
  const { source, candidate, options } = fixture('interconnected-ics');
  const reauthored = structuredClone(source);
  reauthored.parts.reverse().forEach((part, index) => Object.assign(part, { x: 500 + index, y: 660, rotation: 90 }));
  reauthored.wires.reverse().forEach(wire => { wire.points = [{ x: 1, y: 2 }]; });
  reauthored.labels.reverse();
  reauthored.schematic.U = { x: -120, y: -50, rotation: 180 };
  assert.deepEqual(normalizeLogicalCircuit(reauthored), normalizeLogicalCircuit(source));
  assert.equal(validateLogicalBreadboard(reauthored, parseCDL(toCDL(validateProject(candidate))), options).valid, true);
});

test('coordinate-free CDL validates directly against a hand-authored board', () => {
  const { candidate } = fixture('led-resistor');
  const source = `
circuit "LED and resistor"
part R resistor resistance=330
part D led
net VCC R.p1
net LIMITED R.p2 D.anode
net GND D.cathode
  `;
  assert.equal(checkBreadboardFootprints(source, { boardType: 'bb170' }).eligible, true);
  assert.equal(validateLogicalBreadboard(source, candidate).valid, true);
  candidate.labels.find(label => label.name === 'LIMITED').pin = '@B.C6';
  assert.equal(validateLogicalBreadboard(source, candidate).valid, true);
  candidate.labels.find(label => label.name === 'LIMITED').pin = '@B.C17';
  assert.ok(validateLogicalBreadboard(source, candidate).issues.some(issue => issue.code === 'net-labels-changed'));
});

test('seated legacy CDL sources are rejected even when they omit an explicit board directive', () => {
  const legacy = 'circuit "Old placement"\npart R resistor at 209 181';
  assert.equal(buildNets(parseCDL(legacy)).touching.size, 2);
  assert.throws(() => normalizeLogicalCircuit(legacy), /cannot use breadboard contacts/);
  assert.equal(normalizeLogicalCircuit(legacy.replace('209 181', '-209 -181')).nets.length, 2);
});

test('preflight flags unsupported footprints and hard capacity bounds independently of candidates', () => {
  const source = { ...emptyProject('Preflight'), board: false, parts: [
    { id: 'R', type: 'resistor_0603' }, { id: 'B', type: 'button' }, { id: 'U', type: '74hc00' },
    { id: 'T', type: '2n3906' }, { id: 'P', type: 'potentiometer' }, { id: 'D', type: '74hc595' }
  ] };
  const report = checkBreadboardFootprints(source, { boardType: 'bb170' });
  assert.equal(report.eligible, false);
  assert.deepEqual(report.issues.map(issue => issue.subject), ['B', 'R', 'U']);
  assert.deepEqual(report.components.find(part => part.id === 'T').pins,
    [{ id: 'e', number: 1 }, { id: 'b', number: 2 }, { id: 'c', number: 3 }]);
  assert.ok(report.components.find(part => part.id === 'D').boards.includes('bb170'));
  const crowded = mappingCases().find(item => item.id === 'too-large-for-bb170').source;
  assert.ok(checkBreadboardFootprints(crowded, { boardType: 'bb170' }).issues.some(issue => issue.code === 'insufficient-holes'));
  assert.equal(checkBreadboardFootprints(crowded, { boardType: 'bb830' }).eligible, false);
  assert.equal(checkBreadboardFootprints(fixture('ne555-timer').source, { boardType: 'bb170' }).eligible, true);
});

test('fixed switch terminals, isolated singleton pins and distinct supply domains are explicit', () => {
  const button = normalizeLogicalCircuit(fixture('pushbutton').source);
  assert.deepEqual(button.parts.find(part => part.id === 'S').terminalLinks, [['p1', 'p1b'], ['p2', 'p2b']]);
  assert.deepEqual(button.nets.find(net => net.reference).terminals, ['S.p1', 'S.p1b']);
  assert.deepEqual(button.nets.find(net => net.labels.includes('SWITCHED')).terminals, ['R.p1', 'S.p2', 'S.p2b']);
  const chip = normalizeLogicalCircuit(fixture('dip16-shift-register').source);
  assert.ok(chip.nets.some(net => net.terminals.length === 1 && net.terminals[0] === 'U.qg'));
  const supplies = normalizeLogicalCircuit(fixture('split-rails-and-isolated-supplies').source).nets.filter(net => net.role === 'power');
  assert.deepEqual(supplies.map(net => net.labels), [['VCC_ANALOG'], ['VCC_DIGITAL']]);
});

for (const { id, source, candidate, options, expected, issue } of mappingCases()) {
  test(`breadboard mapping ${id}`, () => {
    const originals = structuredClone({ source, candidate, options });
    const result = validateLogicalBreadboard(source, candidate, options);
    assert.equal(result.status, expected, JSON.stringify(result.issues.slice(0, 4)));
    assert.deepEqual({ source, candidate, options }, originals);
    if (expected === 'valid') {
      assert.equal(result.physicalValid, true);
      assert.equal(result.equivalent, true);
    } else {
      assert.equal(result.valid, false);
      assert.ok(result.issues.some(item => item.code === issue), JSON.stringify(result.issues.slice(0, 4)));
    }
  });
}

test('renumbered assertions remain bound to the same logical partition', () => {
  const { source, candidate } = fixture('voltage-divider');
  source.parts.reverse();
  for (const project of [source, candidate]) project.labels = project.labels.filter(label => label.name !== 'VCC');
  source.assertions = [{ time: .01, kind: 'net', target: 'N2', min: 4.9 }];
  candidate.assertions = [{ ...source.assertions[0], target: 'N1' }];
  assert.equal(validateLogicalBreadboard(source, candidate).valid, true);
  candidate.assertions[0].target = 'N2';
  assert.ok(validateLogicalBreadboard(source, candidate).issues.some(issue => issue.code === 'assertion-changed'));
});

test('shorting an unused named pin, altering firmware, and losing a probe are rejected', () => {
  const chip = fixture('dip16-shift-register');
  newWire(chip.candidate, '@B.A6', '@B.A7'); // Unite two intentionally disconnected outputs.
  assert.ok(validateLogicalBreadboard(chip.source, chip.candidate).issues.some(issue => issue.code === 'net-short'));
  const filter = fixture('rc-low-pass');
  filter.source.files['program.ino'] = 'void setup() {}\nvoid loop() {}';
  filter.candidate.files['program.ino'] = 'void setup() {}';
  filter.candidate.probes.length = 0;
  const result = validateLogicalBreadboard(filter.source, filter.candidate, filter.options);
  assert.equal(result.valid, false);
  assert.deepEqual(result.issues.filter(issue => issue.code === 'metadata-changed').map(issue => issue.subject), ['probes', 'files']);
});

function simulateWithBenchSupply(input) {
  const project = structuredClone(input);
  for (const item of [...project.parts, ...project.junctions]) {
    item.x ??= 0;
    item.y ??= 0;
  }
  const supply = addPart(project, 'voltage', -200, -200, { voltage: 5 });
  newWire(project, `${supply.id}.pos`, project.ports.find(port => port.kind === 'input').pin);
  newWire(project, `${supply.id}.neg`, project.labels.find(label => label.name === 'GND').pin);
  return simulate(project);
}

for (const [id, probe] of [['voltage-divider', 'Output'], ['rc-low-pass', 'Capacitor voltage'], ['pushbutton', 'Switch output']]) {
  test(`driven simulation agrees after mapping ${id}`, () => {
    const { source, candidate, options } = fixture(id);
    assert.equal(validateLogicalBreadboard(source, candidate, options).valid, true);
    const logical = simulateWithBenchSupply(source), physical = simulateWithBenchSupply(candidate);
    const voltages = result => result.frames.map(frame => frame.probes[probe]);
    const before = voltages(logical), after = voltages(physical);
    assert.equal(before.length, after.length);
    before.forEach((voltage, index) => assert.ok(Number.isFinite(voltage) && Math.abs(voltage - after[index]) < 1e-7));
    assert.deepEqual(logical.assertions?.map(check => check.passed), physical.assertions?.map(check => check.passed));
    assert.ok(physical.assertions?.every(check => check.passed) ?? true);
    if (id === 'pushbutton') assert.ok(after[0] > 4.9 && after[9] < .01 && after.at(-1) > 4.9);
    if (id === 'rc-low-pass') assert.ok(after[0] < 4 && after.at(-1) > 4.9);
  });
}
