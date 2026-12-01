import assert from 'node:assert/strict';
import test from 'node:test';
import { autoCleanBreadboard } from '../core/breadboard-auto-clean.mjs';
import { inspectPhysicalPlacement, validatePhysicalPlacement } from '../core/physical-placement.mjs';
import { boardIndex, rotatePoint } from '../core/prototyping.mjs';
import { buildNets, definition, newWire, parseCDL, toCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';
import { automaticPlacementDesigns, messyPhysicalVariant } from '../benchmarks/physical-placement/corpus.mjs';
import { multipinDesigns } from '../benchmarks/physical-placement/multipin-corpus.mjs';

const designs=[...automaticPlacementDesigns(),...multipinDesigns()];
const fixture=(id,seed=1931)=>messyPhysicalVariant(designs.find(design=>design.id===id),seed);
const position=(project,id)=>project.parts.find(part=>part.id===id);
const codes=result=>result.issues.map(issue=>issue.code);

function seat(project,id,holeId,rotation) {
  const part=position(project,id),hole=boardIndex(project).points.get(holeId);
  const pin=definition(project,part.type).pins[0];
  const offset=rotatePoint(pin.x,pin.y,rotation);
  Object.assign(part,{x:hole.x-offset.x,y:hole.y-offset.y,rotation});
}

function movedAndVerified(original,id) {
  const result=autoCleanBreadboard(original);
  assert.equal(result.verified,true,id);
  assert.notDeepEqual(position(result.project,id),position(original,id),id);
  const safety=validatePhysicalPlacement(original,result.project);
  assert.equal(safety.valid,true,JSON.stringify(safety.issues));
  assert.equal(safety.equivalent,true);
  assert.ok(result.after.collisions<=result.before.collisions);
  return result.project;
}

test('TO-92 pin order comes from each catalog part and real transistors can move',()=>{
  const switching=fixture('transistor-switch');
  movedAndVerified(switching,'Q');
  const amplifier=fixture('to92-amplifier'),model=inspectPhysicalPlacement(amplifier);
  assert.deepEqual(model.parts.get('Q1').pins.map(pin=>pin.id),['c','b','e']);
  assert.deepEqual(model.parts.get('Q2').pins.map(pin=>pin.id),['e','b','c']);
  const swapped=structuredClone(amplifier);
  const collector=swapped.wires.find(wire=>wire.b==='Q1.c');
  collector.b='Q1.e';
  assert.equal(validatePhysicalPlacement(amplifier,swapped).equivalent,false);
  const turned=structuredClone(amplifier);
  seat(turned,'Q1','@B.B13',90);
  assert.ok(codes(validatePhysicalPlacement(amplifier,turned)).includes('footprint-orientation'));
});

test('a potentiometer can move with its wiper, value, and three contacts preserved',()=>{
  const original=fixture('three-pin-potentiometer');
  const candidate=movedAndVerified(original,'RV');
  assert.deepEqual(position(original,'RV').props,position(candidate,'RV').props);
  assert.deepEqual(inspectPhysicalPlacement(candidate).parts.get('RV').pins.map(pin=>pin.id),['a','w','b']);
  assert.deepEqual(candidate.probes,original.probes);
});

test('a four-pin tactile switch moves without bypassing the momentary contact',()=>{
  const original=fixture('four-pin-tactile');
  const candidate=movedAndVerified(original,'SW');
  const nets=buildNets(candidate).pinNet;
  assert.equal(nets.get('SW.p1'),nets.get('SW.p1b'));
  assert.equal(nets.get('SW.p2'),nets.get('SW.p2b'));
  assert.notEqual(nets.get('SW.p1'),nets.get('SW.p2'));
  assert.deepEqual(simulate(candidate).assertions.map(check=>check.passed),[true,true]);
  assert.deepEqual(parseCDL(toCDL(candidate)),candidate);

  const wrongRotation=structuredClone(original);
  seat(wrongRotation,'SW','@B.B14',90);
  assert.ok(codes(validatePhysicalPlacement(original,wrongRotation)).includes('footprint-orientation'));
  const bypass=structuredClone(original);
  newWire(bypass,'SW.p1','SW.p2');
  assert.ok(codes(validatePhysicalPlacement(original,bypass)).includes('net-short'));
});

test('NE555 and LM358 packages move with both pin rows across the center gap',()=>{
  for(const [name,seed] of [['555-timer',1931],['dip8-op-amp',20261128]]) {
    const original=fixture(name,seed),candidate=movedAndVerified(original,'U');
    const chip=inspectPhysicalPlacement(candidate).parts.get('U');
    assert.equal(chip.pins.length,8);
    assert.deepEqual([...new Set(chip.pins.map(pin=>pin.hole.row))].sort(),['E','F']);
    const wrongSide=structuredClone(original);
    seat(wrongSide,'U','@B.A12',0);
    assert.ok(codes(validatePhysicalPlacement(original,wrongSide)).includes('dip-gap'));
  }
});

test('DIP relocation reconnects multiple nets atomically, and either missing bridge invalidates it',()=>{
  const original=fixture('dip8-anchored-timer'),result=autoCleanBreadboard(original);
  assert.ok(result.verified&&result.moved>0);
  const final=validatePhysicalPlacement(original,result.project);
  assert.equal(final.valid,true,JSON.stringify(final.issues));
  const added=result.project.wires.filter(wire=>!original.wires.some(previous=>previous.id===wire.id));
  assert.equal(added.length,2);
  for(const wire of added) {
    const partial={...result.project,wires:result.project.wires.filter(other=>other.id!==wire.id)};
    const safety=validatePhysicalPlacement(original,partial);
    assert.ok(!safety.valid&&!safety.equivalent);
    assert.ok(codes(safety).includes('net-open'));
  }
  for(const wire of inspectPhysicalPlacement(original).fixedJumpers.values()) {
    const retained=result.project.wires.find(other=>other.id===wire.id);
    assert.deepEqual([retained.a,retained.b],[wire.a,wire.b]);
  }
});

test('rotated DIP-14 and split-rail DIP-16 devices move while locks and incompatible footprints hold',()=>{
  const rotated=fixture('dip-logic'),logic=movedAndVerified(rotated,'U1');
  const chip=inspectPhysicalPlacement(logic).parts.get('U1');
  assert.equal(chip.pins.length,14);
  assert.ok([90,270].includes(chip.part.rotation));
  const register=fixture('dip16-split-register'),next=movedAndVerified(register,'U');
  const nets=buildNets(next).pinNet;
  assert.equal(nets.get('U.vcc'),nets.get('@B.T+2'));
  assert.notEqual(nets.get('U.vcc'),nets.get('@B.T+35'));
  const locked=fixture('locked-dip16');
  assert.deepEqual(autoCleanBreadboard(locked).project,locked);
  const mixed=fixture('unsupported-footprints'),cleaned=autoCleanBreadboard(mixed);
  assert.deepEqual(position(cleaned.project,'U'),position(mixed,'U'));
  assert.equal(inspectPhysicalPlacement(mixed).parts.get('U').movable,false);
});

test('a legal DIP footprint cannot be seated on top of another package',()=>{
  const original=fixture('interconnected-ics'),candidate=structuredClone(original);
  seat(candidate,'U2','@B.E8',0);
  const rejected=validatePhysicalPlacement(original,candidate);
  assert.equal(rejected.valid,false);
  assert.ok(codes(rejected).includes('component-collision'));
  assert.ok(codes(rejected).includes('hole-conflict'));
});
