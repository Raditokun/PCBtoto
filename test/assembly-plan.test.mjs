import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { generationCasesV42 } from '../benchmarks/breadboard-generation/corpus-v42.mjs';
import { createAssemblyPlan, validateAssemblyPlan } from '../core/assembly-plan.mjs';
import { generateBreadboard } from '../core/breadboard-generation.mjs';
import { addTrace, drc } from '../core/pcb.mjs';
import { buildNets, movePrototypingBoard, parseCDL } from '../core/project.mjs';
import { boardIndex } from '../core/prototyping.mjs';

const power = { kind: 'current-limited-dc', maxVoltage: 9, maxCurrentMa: 50 };
const cases = generationCasesV42();
const reference = id => cases.find(item => item.id === id);
const beta = id => readFileSync(new URL(`../benchmarks/beta/fixtures/${id}.cdl`, import.meta.url), 'utf8');
const operation = (plan, id) => plan.operations.find(op => op.id === id);
const issueCodes = result => result.issues.map(issue => issue.code);

function generated(source, boardType = 'bb400') {
  const result = generateBreadboard(source, { boardType });
  assert.equal(result.status, 'generated', JSON.stringify(result.issues));
  return { project: result.project, options: { source, power, junctions: result.junctions, portHoles: result.portHoles } };
}

function checked(project, options) {
  const result = createAssemblyPlan(project, options);
  assert.equal(result.valid, true, JSON.stringify(result.issues));
  assert.deepEqual(validateAssemblyPlan(project, JSON.parse(JSON.stringify(result.plan)), options), {
    valid: true, issues: [], connectivity: result.connectivity
  });
  return result.plan;
}

test('solderless plans cover resistor and LED, divider, RC, diode, transistor and interconnected IC layouts', () => {
  for (const id of ['latched-indicator', 'divider', 'rc-charge', 'rc-lowpass', 'forward-diode', 'npn-switch', 'trim-reference']) {
    const { project, options } = generated(beta(id));
    const before = structuredClone({ project, options });
    const plan = checked(project, options);
    assert.equal(plan.operations.length, 3 + project.parts.length * 3 + project.wires.length, id);
    assert.deepEqual({ project, options }, before, id);
    assert.equal(plan.mode, 'solderless-breadboard');
    assert.equal(plan.operations[0].kind, 'prepare-workspace');
    assert.equal(plan.operations.at(-1).kind, 'complete');
    const copper = buildNets(project);
    for (const part of project.parts) {
      assert.deepEqual(operation(plan, `identify-component:${part.id}`).target.properties, part.props, id);
      const insert = operation(plan, `insert-component:${part.id}`);
      assert.equal(insert.target.side, 'component');
      for (const { terminal, hole } of insert.target.leads) assert.equal(hole, copper.touching.get(terminal), id);
    }
    for (const wire of project.wires) assert.deepEqual(operation(plan, `connect-jumper:${wire.id}`).target, {
      wire: wire.id, a: wire.a, b: wire.b, color: wire.color
    }, id);
    assert.ok(plan.operations.every(op => !/solder|power/.test(op.kind)), id);
  }
});

test('catalog orientation preserves polarized leads and numbered DIP identities on a rotated board', () => {
  const source = beta('rc-charge').replace('C capacitor', 'C electrolytic');
  const { project, options } = generated(source);
  movePrototypingBoard(project, project.boards[0].id, { x: 80, y: 70, rotation: 90 });
  const plan = checked(project, options);
  const orientation = operation(plan, 'verify-orientation:C').target;
  assert.deepEqual([orientation.method, orientation.positive, orientation.negative], ['polarity', 'C.p1', 'C.p2']);
  assert.equal(orientation.rotation, project.parts.find(part => part.id === 'C').rotation);
  assert.notEqual(...operation(plan, 'insert-component:C').target.leads.map(lead => lead.hole));

  const { source: intent, reference: physical, referenceOptions } = reference('interconnected-ics/bb170');
  movePrototypingBoard(physical, 'B', { x: 80, y: 70, rotation: 180 });
  const dipPlan = checked(physical, { source: intent, ...referenceOptions, power });
  for (const id of ['U', 'V']) {
    const { target } = operation(dipPlan, `verify-orientation:${id}`);
    const { leads } = operation(dipPlan, `insert-component:${id}`).target;
    assert.equal(target.method, 'pin-one');
    assert.equal(target.pinOne, leads.find(lead => lead.number === 1).terminal);
    assert.equal(target.rotation, 180);
    assert.match(leads.find(lead => lead.number === 1).hole, /^@B\.E/);
  }

  const transistor = generated(beta('npn-switch'));
  const transistorPlan = checked(transistor.project, transistor.options);
  assert.equal(operation(transistorPlan, 'verify-orientation:Q').target.method, 'manufacturer-pinout');
  assert.deepEqual(operation(transistorPlan, 'insert-component:Q').target.leads.map(lead => lead.terminal),
    ['Q.e', 'Q.b', 'Q.c']);
});

test('separate supply domains and verified external socket mappings survive in a compact deterministic plan', () => {
  const { source, reference: project, referenceOptions } = reference('timer-shift-split/bb830');
  const options = { source, ...referenceOptions, power };
  const plan = checked(project, options);
  const supplies = plan.access.ports.filter(port => port.name.endsWith('supply'));
  assert.deepEqual(supplies.map(port => port.hole), ['@B.T+2', '@B.T+30']);
  const copper = buildNets({ ...project, labels: [] });
  assert.notEqual(copper.pinNet.get(supplies[0].hole), copper.pinNet.get(supplies[1].hole));
  assert.deepEqual(plan.access.junctions, [
    { id: 'Analog', hole: '@B.T+2' }, { id: 'Digital', hole: '@B.T+30' }, { id: 'Return', hole: '@B.T-2' }
  ]);
  const reordered = { ...project, parts: project.parts.slice().reverse(), wires: project.wires.slice().reverse() };
  assert.deepEqual(checked(reordered, options), plan);
  const badPorts = Object.fromEntries(plan.access.ports.map(port => [port.name, port.hole]));
  badPorts['Analog supply'] = badPorts['Digital supply'];
  assert.ok(issueCodes(createAssemblyPlan(project, { ...options, portHoles: badPorts })).includes('stale-port-hole'));
});

test('ordering preferences change only ready work and validation catches graph tampering', () => {
  const { source, reference: project, referenceOptions } = reference('timer-shift-split/bb830');
  const options = { source, ...referenceOptions, power };
  const plan = checked(project, options);
  const alternate = checked(project, { ...options, rules: { jumpersFirst: false, lowProfileFirst: false } });
  assert.equal(plan.operations[1].kind, 'connect-jumper');
  assert.equal(plan.operations.find(op => op.kind === 'insert-component').target.component, 'R1');
  assert.equal(alternate.operations[1].id, 'identify-component:C');
  assert.equal(alternate.operations.at(-3).kind, 'connect-jumper');

  function rejects(code, mutate) {
    const bad = structuredClone(plan);
    mutate(bad);
    assert.deepEqual(issueCodes(validateAssemblyPlan(project, bad, options)), [code]);
  }
  rejects('operation-dependency', bad => { operation(bad, 'insert-component:T').requires = []; });
  rejects('operation-dependency', bad => { operation(bad, 'prepare-workspace').requires = ['complete']; });
  rejects('operation-dependency', bad => { operation(bad, 'visual-inspection').requires.pop(); });
  rejects('operation-coverage', bad => { bad.operations.pop(); });
  rejects('duplicate-operation', bad => { bad.operations[2] = bad.operations[1]; });
  rejects('operation-target-changed', bad => { operation(bad, 'insert-component:T').target.leads[0].hole = '@B.A99'; });
  rejects('operation-target-changed', bad => { operation(bad, 'verify-orientation:T').target.pinOne = 'T.vcc'; });
  rejects('operation-target-changed', bad => { bad.operations[1].target.a = '@B.A99'; });
  rejects('unsupported-operation', bad => { bad.operations[1].kind = 'solder-joint'; });

  const moved = structuredClone(project);
  movePrototypingBoard(moved, 'B', { x: 50, y: 40, rotation: 180 });
  assert.deepEqual(issueCodes(validateAssemblyPlan(moved, plan, options)), ['stale-assembly-plan']);
});

test('a label cannot hide a missing jumper and copper cannot bridge distinct intended nets', () => {
  const { source, reference: project, referenceOptions } = reference('timer-shift-split/bb830');
  const options = { source, ...referenceOptions, power };
  const disconnected = structuredClone(project);
  disconnected.wires.pop();
  const intended = buildNets(project), reduced = buildNets({ ...disconnected, labels: [] });
  const link = intended.pinNet.get(project.wires.at(-1).a);
  assert.ok(link.labels.length > 0);
  disconnected.labels.push(...link.pins.map(pin => ({ name: link.labels[0], pin })));
  const labeled = buildNets(disconnected);
  assert.equal(new Set(link.pins.map(pin => labeled.pinNet.get(pin))).size, 1);
  assert.ok(new Set(link.pins.map(pin => reduced.pinNet.get(pin))).size > 1);
  assert.ok(issueCodes(createAssemblyPlan(disconnected, options)).includes('net-open'));

  const bridged = structuredClone(project);
  const free = j => boardIndex(bridged).all.find(hole => intended.pinNet.get(hole.id) === intended.pinNet.get(j) &&
    !bridged.wires.some(wire => [wire.a, wire.b].includes(hole.id)) && ![...intended.touching.values()].includes(hole.id) &&
    !Object.values(options.junctions).includes(hole.id) && hole.rail)?.id;
  bridged.wires.push({ id: 'Bridge', a: free('@B.T+2'), b: free('@B.T+30'), color: 'red', points: [] });
  assert.ok(issueCodes(createAssemblyPlan(bridged, options)).includes('net-short'));
});

test('perfboard with a solder link, stripboard with a cut, routed PCB and incomplete layouts refuse this assembly mode', () => {
  const options = { source: beta('divider'), power };
  const gridProject = type => parseCDL(`circuit "Manual board"
board off
breadboard B ${type} at 0 0${type === 'stripboard' ? ' cuts=A5' : ''}
part R resistor at 76 35
wire @B.B1 @B.B2 kind=solder`);
  for (const type of ['perfboard', 'stripboard']) {
    assert.deepEqual(issueCodes(createAssemblyPlan(gridProject(type), options)), ['unsupported-board']);
  }
  const pcb = parseCDL(`circuit "Through-hole PCB"
board off
part R1 resistor at 0 0
part R2 resistor at 0 0
wire R1.p2 R2.p1`);
  assert.equal(drc(pcb).unrouted, 1);
  pcb.pcb.placement = { R1: { x: 10, y: 10 }, R2: { x: 26, y: 10 } };
  addTrace(pcb, 'R1.p2', 'R2.p1', 'back');
  assert.deepEqual(drc(pcb).errors, []);
  assert.deepEqual(issueCodes(createAssemblyPlan(pcb, options)), ['unsupported-board']);

  const { project, options: verifiedOptions } = generated(options.source);
  assert.deepEqual(issueCodes(createAssemblyPlan(project, { power })), ['missing-logical-source']);
  project.parts[0].x += 2;
  assert.ok(issueCodes(createAssemblyPlan(project, verifiedOptions)).includes('off-grid-pin'));
});

test('the caller must declare a bounded power envelope and virtual high-voltage packages are rejected', () => {
  const { project, options } = generated(beta('divider'));
  for (const badPower of [undefined, { kind: 'mains' }, { ...power, maxVoltage: 120 }, { ...power, maxCurrentMa: 1000 }]) {
    assert.deepEqual(issueCodes(createAssemblyPlan(project, { ...options, power: badPower })), ['unsupported-power-envelope']);
  }
  checked(project, { ...options, power: { kind: 'unpowered' } });
  const source = 'circuit "High voltage"\nboard off\npart V voltage at 0 0 voltage=120';
  const layout = parseCDL(source);
  layout.boards.push({ id: 'B', type: 'bb170', x: 0, y: 0 });
  assert.ok(issueCodes(createAssemblyPlan(layout, { source, power })).includes('unsupported-footprint'));

  const highStorage = generated(beta('rc-charge').replace('1uF', '100000uF'));
  assert.deepEqual(issueCodes(createAssemblyPlan(highStorage.project, highStorage.options)), ['unsupported-stored-energy']);
  assert.deepEqual(issueCodes(createAssemblyPlan(highStorage.project, {
    ...highStorage.options, power: { kind: 'unpowered' }
  })), ['unsupported-stored-energy']);
});
