import assert from 'node:assert/strict';
import test from 'node:test';
import { generationCasesV42 } from '../benchmarks/breadboard-generation/corpus-v42.mjs';
import { measureAutoClean } from '../core/auto-clean.mjs';
import { generateBreadboard } from '../core/breadboard-generation.mjs';
import { verifyGeneratedCleanup } from '../core/generated-breadboard-cleanup.mjs';
import { validateLogicalBreadboard } from '../core/logical-breadboard.mjs';
import { inspectPhysicalPlacement, validatePhysicalPlacement } from '../core/physical-placement.mjs';
import { addPart, newWire, parseCDL, toCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const cases = generationCasesV42();
const scenario = id => cases.find(item => item.id === id);
const proposal = (initial, project) => ({ project, before: measureAutoClean(initial.project), after: measureAutoClean(project) });
const withoutTime = ({ elapsedMs, ...result }) => result;

test('Generate Only is identical with or without an explicit none mode', () => {
  const { source, options } = scenario('timer-shift-split/bb830');
  assert.deepEqual(withoutTime(generateBreadboard(source, options)),
    withoutTime(generateBreadboard(source, { ...options, optimization: { mode: 'none' } })));
});

test('Wires Only keeps placements and verifies routed CDL after reopening', () => {
  const { source, options } = scenario('interconnected-ics/bb170');
  const initial = generateBreadboard(source, options);
  const result = generateBreadboard(source, { ...options, optimization: { mode: 'wires' } });
  assert.equal(result.optimization.status, 'accepted');
  assert.deepEqual(result.project.parts, initial.project.parts);
  assert.deepEqual(result.project.wires.map(w => [w.a, w.b]), initial.project.wires.map(w => [w.a, w.b]));
  const reopened = parseCDL(toCDL(result.project));
  assert.ok(validatePhysicalPlacement(initial.project, reopened).valid);
  assert.ok(validateLogicalBreadboard(source, reopened, result).valid);
  assert.ok(measureAutoClean(reopened).bodyHits < measureAutoClean(initial.project).bodyHits);
});

test('a moved component-pin port is rebound to a vacant socket on its real copper net', () => {
  const source = 'circuit "External access"\npart R resistor\nport input "Input" R.p1';
  const initial = generateBreadboard(source, { boardType: 'bb170' });
  const moved = structuredClone(initial.project);
  moved.parts[0].x += 19;
  const rejected = validateLogicalBreadboard(source, moved, initial);
  assert.equal(rejected.accessValid, false);
  assert.ok(rejected.issues.some(issue => issue.code === 'stale-port-hole'));
  const checked = verifyGeneratedCleanup(source, initial, proposal(initial, moved));
  assert.deepEqual(checked.reboundPorts, ['Input']);
  assert.notEqual(checked.value.portHoles.Input, initial.portHoles.Input);
  const { value } = checked;
  const model = inspectPhysicalPlacement(value.project);
  assert.ok(!model.occupants.has(value.portHoles.Input));
  assert.equal(model.topology.pinNet.get('R.p1'), model.topology.pinNet.get(value.portHoles.Input));
  assert.ok(validateLogicalBreadboard(source, moved, value).valid);
});

test('an unannotated logical junction stays mapped even when physical Auto Clean would allow an open', () => {
  const source = 'circuit "Hidden junction"\npart R resistor\njunction Tap\nwire R.p1 &Tap';
  const initial = generateBreadboard(source, { boardType: 'bb170' });
  const moved = structuredClone(initial.project);
  moved.parts[0].x += 19;
  assert.ok(validatePhysicalPlacement(initial.project, moved).valid);
  const checked = verifyGeneratedCleanup(source, initial, proposal(initial, moved));
  assert.equal(checked.reason, 'logical-validation');
  assert.ok(checked.issues.some(issue => issue.code === 'net-open'));
  assert.equal(checked.value, undefined);
});

test('a protected junction cannot be used as a jumper socket or rebound by cleanup', () => {
  const source = 'circuit "Protected tap"\npart R resistor\njunction Tap\nwire R.p1 &Tap\nport output "Tap" &Tap';
  const initial = generateBreadboard(source, { boardType: 'bb170' });
  const changed = structuredClone(initial.project);
  const model = inspectPhysicalPlacement(changed);
  const tap = model.holes.get(initial.junctions.Tap);
  const spare = [...model.holes.values()].find(hole => hole.strip === tap.strip && hole.id !== tap.id && !model.occupants.has(hole.id));
  newWire(changed, tap.id, spare.id);
  assert.ok(validateLogicalBreadboard(source, changed, { junctions: initial.junctions }).valid);
  const checked = verifyGeneratedCleanup(source, initial, proposal(initial, changed));
  assert.equal(checked.reason, 'protected-access');
  assert.deepEqual(checked.issues, [{ code: 'protected-junction-unavailable', subject: 'Tap', hole: tap.id }]);
});

test('the final gate rejects a candidate that shorts two logical nets', () => {
  const source = 'circuit "Independent leads"\npart R resistor';
  const initial = generateBreadboard(source, { boardType: 'bb170' });
  const changed = structuredClone(initial.project);
  const model = inspectPhysicalPlacement(changed);
  const sockets = model.parts.get('R').pins.map(({ hole }) =>
    [...model.holes.values()].find(candidate => candidate.strip === hole.strip && !model.occupants.has(candidate.id)).id);
  newWire(changed, ...sockets);
  const checked = verifyGeneratedCleanup(source, initial, proposal(initial, changed));
  assert.equal(checked.reason, 'physical-validation');
  assert.ok(checked.issues.some(issue => issue.code === 'net-short'));
  assert.equal(checked.value, undefined);
});

test('timeout and an already-clean circuit return the original verified project', () => {
  const { source, options } = scenario('rc-low-pass/bb400');
  const initial = generateBreadboard(source, options);
  for (const [limits, reason] of [[{}, 'no-improvement'], [{ timeMs: 1 }, 'time-budget']]) {
    const result = generateBreadboard(source, { ...options, optimization: { mode: 'wires', limits } });
    assert.ok(result.ok, JSON.stringify(result.issues));
    assert.equal(result.optimization.status, 'fallback');
    assert.equal(result.optimization.reason, reason);
    assert.deepEqual(result.project, initial.project);
    assert.deepEqual(result.junctions, initial.junctions);
    assert.deepEqual(result.portHoles, initial.portHoles);
  }
});

test('a real Full candidate that blocks a mapped junction falls back to the generated layout', () => {
  const { source, options } = scenario('rc-low-pass/bb400');
  const initial = generateBreadboard(source, options);
  const result = generateBreadboard(source, { ...options, optimization: { mode: 'full', effort: 'quick',
    weights: { overlaps: 20, bodyHits: 12, footprint: 5, diagonal: 2 } } });
  assert.equal(result.optimization.status, 'fallback');
  assert.equal(result.optimization.reason, 'protected-access');
  assert.deepEqual(result.project, initial.project);
  assert.deepEqual(result.portHoles, initial.portHoles);
  assert.ok(!result.optimization.attempts.some(item => Object.hasOwn(item, 'project')));
});

test('Full cleanup falls back when matching labels hide a proposed physical open', () => {
  const { source, options } = scenario('voltage-divider/bb400');
  const initial = generateBreadboard(source, options);
  // This regression needs the optimizer to reach logical validation even under parallel test load.
  const final = generateBreadboard(source, { ...options, limits: { ...options.limits, maxTimeMs: 4000 },
    optimization: { mode: 'full', limits: { timeMs: 3000 } } });
  assert.equal(final.optimization.status, 'fallback');
  assert.equal(final.optimization.reason, 'logical-validation');
  assert.ok(final.optimization.attempts[0].issues.some(issue => issue.code === 'net-open'));
  assert.deepEqual(final.project, initial.project);
  assert.ok(validateLogicalBreadboard(source, final.project, final).valid);
});

for (const [target, after] of [['generation', 100], ['initial-validation', 2], ['optimization', 3], ['final-validation', 2]]) {
  test(`explicit cancellation during ${target} omits all intermediate layouts`, () => {
    const { source, options } = scenario(target === 'generation' ? 'repeated-leds/bb400' : 'interconnected-ics/bb170');
    const snapshot = structuredClone(source);
    let polls = 0;
    const result = generateBreadboard(source, { ...options, optimization: { mode: 'wires' },
      shouldCancel: stage => stage === target && ++polls >= after });
    assert.equal(result.status, 'cancelled');
    assert.ok(!Object.hasOwn(result, 'project'));
    assert.ok(!Object.hasOwn(result, 'portHoles'));
    assert.deepEqual(source, snapshot);
    if (target === 'generation') assert.ok(result.search.deepestPlacement > 0);
    if (target === 'optimization' || target === 'final-validation') assert.equal(result.optimization.phase, target);
  });
}

test('driven tip-to-tip simulation agrees before generation and after all cleanup modes', () => {
  const { source, options } = scenario('timer-shift-split/bb830');
  const drive = input => {
    const circuit = structuredClone(input);
    for (const item of [...circuit.parts, ...circuit.junctions]) { item.x ??= 0; item.y ??= 0; }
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
  const before = drive(source);
  for (const optimization of [undefined, { mode: 'wires' }, { mode: 'full', effort: 'balanced' }]) {
    const result = generateBreadboard(source, { ...options, optimization });
    assert.ok(result.ok, JSON.stringify(result.issues));
    if (optimization?.mode === 'full') assert.equal(result.optimization.status, 'accepted');
    const after = drive(parseCDL(toCDL(result.project)));
    assert.equal(after.length, before.length);
    for (const [index, frame] of before.entries()) {
      assert.ok(Math.abs(frame.probes['Timer voltage'] - after[index].probes['Timer voltage']) < 1e-7);
      for (const port of ['Analog supply', 'Digital supply', 'Serial output']) {
        assert.ok(Math.abs(frame.ports[port] - after[index].ports[port]) < 1e-7);
      }
    }
  }
});

test('a generated and cleaned tactile switch still opens and closes under the original stimuli', () => {
  const { source, options } = scenario('pushbutton/bb400');
  function readings(input) {
    const circuit = structuredClone(input);
    for (const part of circuit.parts) { part.x ??= 0; part.y ??= 0; }
    const supply = addPart(circuit, 'voltage', -300, -300, { voltage: 5 });
    newWire(circuit, supply.id + '.pos', circuit.ports[0].pin);
    newWire(circuit, supply.id + '.neg', 'S.p1');
    return simulate(circuit).frames.map(frame => frame.probes['Switch output']);
  }
  const before = readings(source);
  for (const optimization of [undefined, { mode: 'full', effort: 'quick' }]) {
    const result = generateBreadboard(source, { ...options, optimization });
    assert.ok(result.ok, JSON.stringify(result.issues));
    const after = readings(parseCDL(toCDL(result.project)));
    assert.equal(after.length, before.length);
    assert.ok(after[0] > 4.9 && after[9] < .01 && after.at(-1) > 4.9);
    assert.ok(before.every((value, index) => Math.abs(value - after[index]) < 1e-7));
  }
});
