import assert from 'node:assert/strict';
import test from 'node:test';
import { autoCleanBreadboard } from '../core/breadboard-auto-clean.mjs';
import { functionalGroups } from '../core/breadboard-coordination.mjs';
import { catalog, defaultProps } from '../core/catalog.mjs';
import { inspectPhysicalPlacement, validatePhysicalPlacement } from '../core/physical-placement.mjs';
import { buildNets } from '../core/project.mjs';
import { coordinationDesigns } from '../benchmarks/physical-placement/coordination-corpus.mjs';

const fixture=id=>coordinationDesigns().find(design=>design.id===id).project;
const part=(project,id)=>project.parts.find(item=>item.id===id);

test('an atomic swap exchanges two different footprints when neither individual move fits',()=>{
  const original=fixture('two-slot-swap');
  const quick=autoCleanBreadboard(original,{effort:'quick'});
  assert.deepEqual(quick.project,original);
  const balanced=autoCleanBreadboard(original);
  assert.ok(balanced.verified);
  assert.equal(balanced.search.coordinated.swaps.accepted,1);
  assert.equal(balanced.moved,2);
  assert.equal(part(balanced.project,'R1').x,part(original,'D1').x);
  assert.equal(part(balanced.project,'D1').x,part(original,'R1').x);
  assert.ok(balanced.after.length<balanced.before.length);
  assert.ok(validatePhysicalPlacement(original,balanced.project).valid);
  assert.deepEqual(balanced.project.wires,original.wires);

  for(const id of ['R1','D1']) {
    const partial=structuredClone(original),target=part(balanced.project,id);
    Object.assign(part(partial,id),{x:target.x,y:target.y});
    assert.ok(validatePhysicalPlacement(original,partial).issues.some(issue=>issue.code==='hole-conflict'));
  }
});

test('a swap seats packages with different pin pitches at their own offsets',()=>{
  const original=fixture('two-slot-swap'),diode=part(original,'D1');
  Object.assign(diode,{type:'diode_1n4148',x:diode.x-9.5,props:defaultProps(catalog.diode_1n4148)});
  original.probes=original.probes.filter(probe=>!['@B.E6','@B.E11'].includes(probe.a));
  assert.deepEqual(autoCleanBreadboard(original,{effort:'quick'}).project,original);
  const result=autoCleanBreadboard(original);
  const physical=inspectPhysicalPlacement(result.project);
  assert.equal(result.search.coordinated.swaps.accepted,1);
  assert.equal(physical.parts.get('R1').pins[1].hole.column-physical.parts.get('R1').pins[0].hole.column,4);
  assert.equal(physical.parts.get('D1').pins[1].hole.column-physical.parts.get('D1').pins[0].hole.column,3);
  assert.ok(validatePhysicalPlacement(original,result.project).valid);
});

test('a parallel circuit can translate together without adding jumpers or creating opens',()=>{
  for(const [name,size] of [['parallel-load-group',2],['three-part-load-bank',3],['dense-locked-group',2]]) {
    const original=fixture(name);
    assert.deepEqual(autoCleanBreadboard(original,{effort:'quick'}).project,original);
    const result=autoCleanBreadboard(original,{coordination:'groups'});
    assert.ok(result.verified,name);
    assert.equal(result.search.coordinated.operations.translation,1);
    assert.equal(result.search.coordinated.sizes[size],1);
    assert.equal(result.moved,size);
    assert.equal(result.jumpers.added,0);
    assert.ok(result.after.length<result.before.length);
    assert.ok(validatePhysicalPlacement(original,result.project).valid);
    for(const fixed of original.parts.filter(item=>item.locked))assert.deepEqual(part(result.project,fixed.id),fixed);

    const partial=structuredClone(original);
    part(partial,'R1').x=part(result.project,'R1').x;
    assert.ok(validatePhysicalPlacement(original,partial).issues.some(issue=>issue.code==='net-open'));
  }
});

test('repeated LED channels pair by signal pins, with shared supplies excluded from grouping',()=>{
  const original=fixture('staggered-led-channels'),model=inspectPhysicalPlacement(original);
  const graph=functionalGroups(original,model,[...model.parts.values()].filter(seat=>seat.movable));
  assert.deepEqual(graph.groups.map(group=>group.ids).sort(),[['D0','R0'],['D1','R1'],['D2','R2']]);
  assert.equal(graph.patterns.length,1);
  const result=autoCleanBreadboard(original);
  assert.ok(result.after.repetition<result.before.repetition);
  assert.ok(validatePhysicalPlacement(original,result.project).valid);
  assert.deepEqual(result.project.parts.map(item=>item.id),original.parts.map(item=>item.id));
});

test('coordinated rotation swaps strip ownership without permuting the named pins',()=>{
  const original=fixture('rotation-pair'),result=autoCleanBreadboard(original,{coordination:'groups'});
  assert.equal(result.search.coordinated.operations.rotation,1);
  assert.equal(part(result.project,'R1').rotation,180);
  assert.equal(part(result.project,'R2').rotation,180);
  const topology=buildNets(result.project);
  assert.equal(topology.pinNet.get('Right.p1'),topology.pinNet.get('R2.p1'));
  assert.notEqual(topology.pinNet.get('Right.p1'),topology.pinNet.get('Left.p1'));
  assert.ok(validatePhysicalPlacement(original,result.project).valid);
});

test('split rails and fixed anchors remain isolated and an anchored swap stays unchanged',()=>{
  const original=fixture('split-rail-group'),result=autoCleanBreadboard(original,{effort:'deep'});
  assert.ok(result.search.coordinated.groups.accepted>0);
  const nets=buildNets(result.project).pinNet;
  assert.equal(nets.get('V.pos'),nets.get('@B.T+1'));
  assert.notEqual(nets.get('@B.T+1'),nets.get('@B.T+25'));
  assert.ok(validatePhysicalPlacement(original,result.project).valid);

  const protectedSwap=fixture('protected-swap-control');
  const rejected=autoCleanBreadboard(protectedSwap,{effort:'deep'});
  assert.deepEqual(rejected.project,protectedSwap);
  assert.ok(rejected.search.rejected['coordinated-strip-ownership']>0);
});

test('coordinated reconstruction retargets a jumper and keeps the observed strip connected',()=>{
  const original=fixture('anchored-group-rewire');
  assert.deepEqual(autoCleanBreadboard(original,{effort:'quick'}).project,original);
  const result=autoCleanBreadboard(original);
  assert.equal(result.jumpers.retargeted,1);
  const target=result.project.wires.find(wire=>wire.b==='@B.D2');
  assert.notEqual(target.a,'@B.D10');
  assert.ok(validatePhysicalPlacement(original,result.project).valid);
  const incomplete={...result.project,wires:result.project.wires.filter(wire=>wire.id!==target.id)};
  assert.ok(validatePhysicalPlacement(original,incomplete).issues.some(issue=>issue.code==='net-open'));
});

test('Deep can continue from verified group layouts and cancellation returns the original',()=>{
  const original=fixture('parallel-load-group');
  const balanced=autoCleanBreadboard(original),deep=autoCleanBreadboard(original,{effort:'deep'});
  assert.ok(deep.search.coordinated.groups.accepted>balanced.search.coordinated.groups.accepted);
  assert.ok(deep.after.length<balanced.after.length);
  assert.ok(validatePhysicalPlacement(original,deep.project).valid);
  let quickPolls=0;
  autoCleanBreadboard(original,{effort:'quick',shouldCancel:()=>{ quickPolls++;return false; }});
  let polls=0;
  const cancelled=autoCleanBreadboard(original,{effort:'deep',shouldCancel:()=>++polls>quickPolls+2});
  assert.equal(cancelled.status,'cancelled');
  assert.ok(cancelled.search.coordinated.probes>0);
  assert.deepEqual(cancelled.project,original);
});

test('grouping disabled and explicit limits leave no unsafe partial results',()=>{
  const original=fixture('parallel-load-group');
  const disabled=autoCleanBreadboard(original,{effort:'deep',conventions:{grouping:false}});
  assert.equal(disabled.search.coordinated.groups.probes,0);
  assert.equal(disabled.moved,0);
  const limited=autoCleanBreadboard(original,{effort:'deep',limits:{candidates:1,shortlist:1}});
  assert.equal(limited.search.coordinated.probes,0);
  assert.ok(limited.search.evaluations<=1&&limited.search.shortlisted<=1);
  assert.deepEqual(limited.project,original);
});
