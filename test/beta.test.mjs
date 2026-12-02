import assert from 'node:assert/strict';
import test from 'node:test';
import { betaCircuits, drivenCDL, drivenProject, measureChecks } from '../benchmarks/beta/circuits.mjs';
import { betaReference } from '../benchmarks/beta/reference.mjs';
import { generateBreadboard } from '../core/breadboard-generation.mjs';
import { normalizeLogicalCircuit, validateLogicalBreadboard } from '../core/logical-breadboard.mjs';
import { readProjectFile } from '../core/project-file.mjs';
import { parseCDL, toCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const circuits = betaCircuits();
const editorCDL = source => readProjectFile(source, { filename: 'circuit.cdl', positionlessCDL: true }).project;

test('editor imports coordinate-free CDL with separate symbols and preserves positioned legacy CDL', () => {
  const source = `
circuit "Positionless filter"
board off
part R resistor at 140 120 resistance=10k
module stage
part C ceramic at 30 0 capacitance=100nF
junction J
net INPUT C.p1 &J
net GND C.p2
end
use stage F
wire R.p2 &F-J
port output "Tap" &F-J
`;
  assert.throws(() => readProjectFile(source), /Invalid junction|Invalid use/);
  const project = editorCDL(source);
  assert.deepEqual([project.parts[0].x, project.parts[0].y], [140, 120]);
  const poses = [...project.parts, ...project.junctions].map(({ x, y }) => `${x},${y}`);
  assert.equal(new Set(poses).size, poses.length);
  assert.deepEqual(normalizeLogicalCircuit(project), normalizeLogicalCircuit(source));
  const legacy = 'circuit "Legacy"\npart R resistor at 10 20';
  assert.deepEqual(editorCDL(legacy), parseCDL(legacy));
  assert.throws(() => editorCDL(source.replace('board off', 'board on')), /add coordinates/);
  assert.throws(() => editorCDL(source.replace('R.p2 &F-J', 'R.missing &F-J')), /Invalid wire/);
});

test('each Beta cohort has valid physical references and editor-importable testbenches', () => {
  for (const category of new Set(circuits.map(item => item.category))) {
    const cases = circuits.filter(item => item.category === category);
    assert.deepEqual(cases.map(item => item.cohort), ['development', 'development', 'development', 'holdout', 'holdout']);
  }
  assert.equal(circuits.length, 30);
  for (const item of circuits) {
    const imported = editorCDL(item.source);
    assert.deepEqual(normalizeLogicalCircuit(imported), normalizeLogicalCircuit(item.source), item.id);
    assert.deepEqual(normalizeLogicalCircuit(editorCDL(drivenCDL(item))), normalizeLogicalCircuit(drivenProject(item)), item.id);
    for (const rails of ['continuous', 'split']) {
      const { validation } = betaReference(item.source, rails);
      assert.ok(validation.valid && validation.accessValid, `${item.id} ${rails}: ${JSON.stringify(validation.issues)}`);
    }
  }
});

test('a valid layout can reproduce an AI design whose resistor ratio fails the intended behavior', () => {
  const item = circuits.find(circuit => circuit.id === 'divider');
  const wrong = { ...item, source: item.source.replace('part RB resistor resistance=10k', 'part RB resistor resistance=1k') };
  const result = generateBreadboard(wrong.source, { boardType: 'bb170' });
  assert.ok(result.ok);
  assert.ok(validateLogicalBreadboard(wrong.source, result.project,
    { junctions: result.junctions, portHoles: result.portHoles }).valid);
  const [reading] = measureChecks(item.checks, simulate(drivenProject(wrong), wrong.analysis));
  assert.equal(reading.passed, false);
  assert.ok(reading.actual > .45 && reading.actual < .46);
});

for (const id of ['divider', 'rc-charge', 'rc-lowpass', 'forward-diode', 'common-emitter', 'biased-inverter', 'one-shot', 'divide-by-two']) {
  test(`Beta analytical and reopened copper checks for ${id}`, () => {
    const item = circuits.find(circuit => circuit.id === id);
    const source = editorCDL(item.source);
    const original = structuredClone(source);
    const checks = measureChecks(item.checks, simulate(drivenProject(item), item.analysis));
    assert.ok(checks.every(check => check.passed), JSON.stringify(checks));
    const result = generateBreadboard(source, { boardType: 'bb830' });
    assert.ok(result.ok, JSON.stringify(result.issues));
    const validation = validateLogicalBreadboard(item.source, parseCDL(toCDL(result.project)),
      { junctions: result.junctions, portHoles: result.portHoles });
    assert.ok(validation.valid && validation.accessValid, JSON.stringify(validation.issues));
    assert.deepEqual(source, original);
  });
}
