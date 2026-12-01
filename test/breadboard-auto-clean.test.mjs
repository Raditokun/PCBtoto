import assert from 'node:assert/strict';
import test from 'node:test';
import { autoCleanBreadboard } from '../core/breadboard-auto-clean.mjs';
import { inspectPhysicalPlacement, validatePhysicalPlacement } from '../core/physical-placement.mjs';
import { parseCDL, toCDL } from '../core/project.mjs';
import { automaticPlacementDesigns, messyPhysicalVariant, physicalSeeds } from '../benchmarks/physical-placement/corpus.mjs';

const designs=automaticPlacementDesigns();
const fixture=(id,seed=physicalSeeds[0])=>messyPhysicalVariant(designs.find(item=>item.id===id),seed);
const verify=(original,result)=>{
  const independently=validatePhysicalPlacement(original,result.project);
  assert.ok(independently.valid,JSON.stringify(independently.issues));
  assert.ok(independently.equivalent);
  assert.ok(result.after.collisions<=result.before.collisions);
  if(result.changed)assert.ok(result.verified);
};

test('Arrange makes deterministic physical improvements with a fixed external source',()=>{
  const original=fixture('scattered-divider'),input=structuredClone(original);
  const arranged=autoCleanBreadboard(original);
  verify(original,arranged);
  assert.equal(arranged.moved,2);
  assert.ok(arranged.after.occupiedArea<arranged.before.occupiedArea);
  assert.ok(arranged.after.length<arranged.before.length);
  assert.deepEqual(arranged.project.parts.find(part=>part.id==='V'),input.parts.find(part=>part.id==='V'));
  assert.deepEqual(original,input);
  assert.deepEqual(arranged.project,autoCleanBreadboard(original).project);
  assert.deepEqual(parseCDL(toCDL(arranged.project)),arranged.project);
});

test('internal jumpers can be retargeted, added, and removed without moving DIP or transistor packages',()=>{
  for(const [name,kind,fixed] of [
    ['pushbutton','retargeted','SW'],['transistor-switch','added','Q'],['555-timer','removed','U']
  ]) {
    const original=fixture(name);
    const result=autoCleanBreadboard(original,{placementScope:'two-pin'});
    verify(original,result);
    assert.ok(result.moved>0,name);
    assert.ok(result.jumpers[kind]>0,name);
    assert.deepEqual(result.project.parts.find(part=>part.id===fixed),original.parts.find(part=>part.id===fixed));
    assert.equal(result.before.jumperCount+result.jumpers.added-result.jumpers.removed,result.after.jumperCount);
  }
});

test('Full reuses the router on the selected placement and tracks the final verified metrics',()=>{
  const original=fixture('scattered-divider');
  const arranged=autoCleanBreadboard(original,{effort:'quick'}),full=autoCleanBreadboard(original,{mode:'full',effort:'quick'});
  verify(original,full);
  assert.deepEqual(full.project.parts,arranged.project.parts);
  assert.ok(full.after.crossings<full.before.crossings);
  assert.ok(full.after.length<arranged.after.length);
  assert.ok(full.moved>0);
  const leds=fixture('repeated-led-chains');
  const repeated=autoCleanBreadboard(leds,{mode:'full'});
  verify(leds,repeated);
  assert.ok(repeated.after.crossings<repeated.before.crossings);
});

test('mixed polarity, inductors, and split rails retain named pin connectivity',()=>{
  const original=fixture('mixed-polarity',physicalSeeds[1]);
  const result=autoCleanBreadboard(original);
  verify(original,result);
  assert.ok(result.moved>0);
  const physical=inspectPhysicalPlacement(result.project);
  assert.equal(physical.parts.get('L').footprint,'two-pin');
  assert.ok(physical.parts.get('D').pins.every(pin=>pin.hole));
  assert.deepEqual(result.project.probes,original.probes);

  const split=fixture('split-rails');
  const cleaned=autoCleanBreadboard(split);
  verify(split,cleaned);
  assert.ok(cleaned.moved>0);
  assert.ok(cleaned.search.rejected['strip-ownership']>0);
  const nets=inspectPhysicalPlacement(cleaned.project).topology.pinNet;
  assert.notEqual(nets.get('@B.T+2'),nets.get('@B.T+35'));
  assert.equal(nets.get('V.pos'),nets.get('@B.T+2'));
  assert.equal(nets.get('P.pos'),nets.get('@B.T+35'));
});

test('rotated and mixed boards preserve protected jumpers, fixed seats, and firmware',()=>{
  const original=fixture('rotated-multiple-boards',physicalSeeds[1]);
  const result=autoCleanBreadboard(original,{mode:'full'});
  verify(original,result);
  assert.ok(result.moved>0);
  assert.deepEqual(result.project.boards,original.boards);
  assert.equal(result.project.wires.find(wire=>wire.b==='@Out.E4').a,'@B.C6');
  for(const seat of inspectPhysicalPlacement(result.project).parts.values()) {
    if(seat.part.id==='V')continue;
    assert.ok(seat.pins.every(pin=>pin.hole.board===seat.board));
  }
  const mixed=fixture('unsupported-footprints');
  const improved=autoCleanBreadboard(mixed,{mode:'full'});
  verify(mixed,improved);
  assert.deepEqual(improved.project.wires.find(wire=>wire.kind==='solder'),mixed.wires.find(wire=>wire.kind==='solder'));
  for(const fixed of ['SMD','U','RP'])assert.deepEqual(
    improved.project.parts.find(part=>part.id===fixed),mixed.parts.find(part=>part.id===fixed));
  const arduino=fixture('arduino-external');
  assert.deepEqual(autoCleanBreadboard(arduino,{mode:'full'}).project.files,arduino.files);
});

test('locks, strict movement limits, cancellation and exhausted searches keep safe snapshots',()=>{
  const locked=fixture('no-feasible-move');
  const unchanged=autoCleanBreadboard(locked);
  assert.equal(unchanged.changed,false);
  assert.equal(unchanged.movable,0);
  assert.deepEqual(unchanged.project,locked);
  const original=fixture('dense-170');
  let checks=0;
  for(const options of [{signal:AbortSignal.abort()},{shouldCancel:()=>++checks>=10}]) {
    const stopped=autoCleanBreadboard(original,options);
    assert.equal(stopped.status,'cancelled');
    assert.deepEqual(stopped.project,original);
  }
  const bounded=autoCleanBreadboard(original,{limits:{candidates:30,shortlist:1,passes:1}});
  assert.ok(bounded.search.evaluations<=30&&bounded.search.shortlisted<=1&&bounded.search.exhausted);
  verify(original,bounded);
  const deadline=autoCleanBreadboard(original,{limits:{timeMs:1}});
  assert.equal(deadline.status,'limited');
  assert.deepEqual(deadline.project,original);
  const strict=autoCleanBreadboard(original,{preset:'minimal',conventions:{maxDisplacement:20}});
  verify(original,strict);
  for(const [i,part] of strict.project.parts.entries()) {
    assert.ok(Math.hypot(part.x-original.parts[i].x,part.y-original.parts[i].y)<=20.01);
  }
  const stripboard=parseCDL('circuit "Strip"\nboard off\nbreadboard S stripboard at 0 0\n');
  assert.throws(()=>autoCleanBreadboard(stripboard),/Use Wires Only/);
});
