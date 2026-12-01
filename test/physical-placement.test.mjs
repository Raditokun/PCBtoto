import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectPhysicalPlacement, validatePhysicalPlacement } from '../core/physical-placement.mjs';
import { boardIndex, rotatePoint } from '../core/prototyping.mjs';
import { buildNets, definition, newWire, parseCDL, toCDL } from '../core/project.mjs';
import { physicalDesigns, physicalSeeds, messyPhysicalVariant } from '../benchmarks/physical-placement/corpus.mjs';

const designs=physicalDesigns();
const fixture=id=>structuredClone(designs.find(item=>item.id===id).project);
const codes=result=>result.issues.map(issue=>issue.code);

function seat(project,id,holeId,rotation) {
  const part=project.parts.find(item=>item.id===id);
  const hole=boardIndex(project).points.get(holeId),pin=definition(project,part.type).pins[0];
  const angle=rotation??part.rotation,offset=rotatePoint(pin.x,pin.y,angle);
  Object.assign(part,{x:hole.x-offset.x,y:hole.y-offset.y,rotation:angle});
  return part;
}

test('physical model exposes rotated holes, terminal strips, gaps, split rails, and fixed footprints',()=>{
  const split=inspectPhysicalPlacement(fixture('split-rails'));
  assert.equal(split.holes.size,830);
  assert.equal(split.holes.get('@B.A12').strip,split.holes.get('@B.E12').strip);
  assert.notEqual(split.holes.get('@B.E12').strip,split.holes.get('@B.F12').strip);
  assert.notEqual(split.holes.get('@B.T+1').strip,split.holes.get('@B.T+50').strip);
  assert.equal(split.boards.get('B').strips.get(split.holes.get('@B.T+1').strip).kind,'rail');
  assert.deepEqual(split.occupants.get('@B.A12'),[{kind:'pin',endpoint:'R1.p1'}]);
  assert.equal(split.occupants.get('@B.T+2')[0].kind,'jumper');
  assert.equal(split.parts.get('V').fit,'external');
  assert.ok(split.metrics.occupiedArea>0);
  const dip=inspectPhysicalPlacement(fixture('dip-logic')),board=dip.boards.get('B'),chip=dip.parts.get('U1');
  assert.ok(board.boundary.left<0&&board.boundary.right===0);
  assert.equal(board.gap.lower-board.gap.upper,57);
  assert.equal(chip.footprint,'dip');
  assert.deepEqual(chip.orientations,[90,270]);
  assert.deepEqual(chip.pins[0].offset,{x:-57,y:-28.5});
  assert.deepEqual([...new Set(chip.pins.map(pin=>pin.hole.row))],['E','F']);
  assert.equal(chip.pins.at(-1).number,14);
  const unsupported=inspectPhysicalPlacement(fixture('unsupported-footprints'));
  assert.equal(unsupported.boards.get('P').supported,false);
  assert.equal(unsupported.parts.get('SMD').footprint,null);
  assert.equal(unsupported.parts.get('U').movable,false);
  assert.equal(unsupported.parts.get('RP').fit,'unsupported-board');
  assert.equal(unsupported.fixedJumpers.has(unsupported.occupants.get('@P.B6')[0].wire),true);
  assert.equal([...inspectPhysicalPlacement(fixture('no-feasible-move')).parts.values()].some(part=>part.movable),false);
});

test('seeded physical cases are reproducible and retain complete electrical membership',()=>{
  assert.equal(designs.length,14);
  for(const entry of designs)for(const seed of physicalSeeds) {
    const project=messyPhysicalVariant(entry,seed);
    assert.deepEqual(project,messyPhysicalVariant(entry,seed),entry.id);
    assert.notDeepEqual(project.wires,entry.project.wires,entry.id);
    const result=validatePhysicalPlacement(entry.project,project);
    assert.deepEqual(result.issues,[],entry.id);
    assert.equal(result.valid,true);
    assert.equal(result.equivalent,true);
    const normalized=input=>buildNets(input).nets.map(net=>net.members.slice().sort().join('|')).sort();
    assert.deepEqual(normalized(project),normalized(entry.project),entry.id);
  }
});

test('independent validation accepts a legal relocation and retargeted, added, and removed internal jumpers',()=>{
  const original=fixture('led-resistor');
  original.parts.find(part=>part.id==='R').note='Leave the LED facing the panel';
  original.files['board.txt']='Bench notes';
  const output=newWire(original,'@B.B6','@B.C6');
  const redundant=newWire(original,'@B.C2','@B.D2');
  const unchanged=structuredClone(original),candidate=structuredClone(original);
  seat(candidate,'R','@B.A4');
  candidate.wires.find(wire=>wire.id===output.id).a='@B.B8';
  newWire(candidate,'@B.C2','@B.B4');
  candidate.wires=candidate.wires.filter(wire=>wire.id!==redundant.id);
  const actual=validatePhysicalPlacement(original,parseCDL(toCDL(candidate)));
  assert.ok(actual.valid,JSON.stringify(actual.issues));
  assert.equal(actual.equivalent,true);
  assert.equal(actual.before.jumperCount,actual.after.jumperCount);
  assert.deepEqual(original,unchanged);
  assert.equal(buildNets(candidate).touching.get('R.p1'),'@B.A4');
  assert.equal(buildNets(original).touching.get('R.p1'),'@B.A2');
});

test('implicit opens, terminal-strip shorts and split-rail shorts are rejected',()=>{
  const original=fixture('led-resistor');
  let candidate=structuredClone(original);
  seat(candidate,'R','@B.A4');
  assert.ok(codes(validatePhysicalPlacement(original,candidate)).includes('net-open'));

  candidate=structuredClone(original);
  newWire(candidate,'@B.C2','@B.B7');
  const short=validatePhysicalPlacement(original,candidate);
  assert.equal(short.equivalent,false);
  assert.ok(codes(short).includes('net-short'));

  const split=fixture('split-rails'),bridged=structuredClone(split);
  newWire(bridged,'@B.T+9','@B.T+46');
  assert.ok(codes(validatePhysicalPlacement(split,bridged)).includes('net-short'));
});

test('strict seating rejects lifted, off-grid, wrong-board and ambiguous placements',()=>{
  const original=fixture('led-resistor');
  const offGrid=structuredClone(original);
  offGrid.parts.find(part=>part.id==='R').y+=.5;
  assert.ok(codes(validatePhysicalPlacement(original,offGrid)).includes('off-grid-pin'));
  const lifted=structuredClone(original);
  lifted.parts.find(part=>part.id==='R').y-=8;
  assert.ok(codes(validatePhysicalPlacement(original,lifted)).includes('external'));

  original.boards.push({id:'Next',type:'bb170',x:780,y:0,rotation:0,rails:'none'});
  let candidate=structuredClone(original);
  seat(candidate,'R','@Next.A2');
  assert.ok(codes(validatePhysicalPlacement(original,candidate)).includes('different-board'));

  original.boards[1].x=304;
  original.boards[1].y=57;
  candidate=structuredClone(original);
  seat(candidate,'R','@B.A20');
  assert.ok(codes(validatePhysicalPlacement(original,candidate)).includes('ambiguous-seating'));
});

test('a seated DIP still needs the central trench and an on-board body',()=>{
  const original=fixture('dip-logic'),candidate=structuredClone(original);
  seat(candidate,'U1','@B.A4');
  assert.ok(codes(validatePhysicalPlacement(original,candidate)).includes('dip-gap'));

  const edge=parseCDL(`circuit "Tall capacitor"
board off
breadboard B bb170 at 0 0
part C electrolytic at 85.5 73
`);
  const outside=structuredClone(edge);
  seat(outside,'C','@B.A3');
  assert.ok(codes(validatePhysicalPlacement(edge,outside)).includes('board-boundary'));
});

test('reversing the LED pin connections rejects the layout while preserving part identity',()=>{
  const original=fixture('led-resistor'),candidate=structuredClone(original);
  seat(candidate,'D','@B.D7',180);
  const result=validatePhysicalPlacement(original,candidate);
  assert.equal(result.valid,false);
  assert.equal(result.equivalent,false);
  assert.equal(buildNets(candidate).touching.get('D.anode'),'@B.D7');
});

test('rejects a new footprint collision and a new occupant in an already seated hole',()=>{
  const original=fixture('led-resistor'),candidate=structuredClone(original);
  seat(candidate,'D','@B.C5');
  const collision=validatePhysicalPlacement(original,candidate);
  assert.ok(codes(collision).includes('component-collision'));
  assert.ok(!codes(collision).includes('hole-conflict'));

  const crowded=structuredClone(original);
  newWire(crowded,'@B.A2','@B.D2');
  const occupied=validatePhysicalPlacement(original,crowded);
  assert.equal(occupied.equivalent,true);
  assert.ok(codes(occupied).includes('hole-conflict'));

  const obstructed=structuredClone(original);
  newWire(obstructed,'@B.A4','@B.C2');
  const blocked=validatePhysicalPlacement(original,obstructed);
  assert.equal(blocked.equivalent,true);
  assert.ok(codes(blocked).includes('blocked-hole'));
});

test('protected hole probes and generated net assertions retain their electrical meaning',()=>{
  const original=fixture('led-resistor');
  original.probes.push({name:'Reserved test point',a:'@B.A9',b:'V.neg'});
  const short=structuredClone(original);
  newWire(short,'@B.C9','@B.C2');
  assert.ok(codes(validatePhysicalPlacement(original,short)).includes('net-short'));

  const numbered=parseCDL(`circuit "Generated net assertion"
board off
breadboard B bb400 at 0 0
part R1 resistor at 171 92
part R2 resistor at 285 92
assert at 0.1s net N1 min=0V
`);
  const reordered=structuredClone(numbered);
  seat(reordered,'R1','@B.A20');
  assert.equal(inspectPhysicalPlacement(numbered).topology.pinNet.get('R1.p1').id,'N1');
  assert.ok(codes(validatePhysicalPlacement(numbered,reordered)).includes('assertion-net-changed'));
});

test('legacy holes remain valid and custom packages cannot opt into DIP placement',()=>{
  const legacy=parseCDL(`circuit "Legacy resistor"
board on
part R resistor at 209 198
`);
  const moved=structuredClone(legacy);
  seat(moved,'R','@C1');
  assert.equal(validatePhysicalPlacement(legacy,moved).valid,true);
  const inspected=inspectPhysicalPlacement(legacy);
  inspected.holes.get('@C1').x+=8;
  assert.equal(validatePhysicalPlacement(legacy,moved).valid,true);

  const custom=fixture('555-timer');
  const originalChip=custom.parts.find(part=>part.id==='U');
  const pins=definition(custom,originalChip.type).pins.map((pin,i)=>({x:pin.x,y:pin.y,id:`p${i+1}`,name:`Pin ${i+1}`}));
  custom.custom.CustomDIP={name:'Custom DIP',prefix:'U',model:'visual',footprint:'DIP-8',package:'PDIP-8',pins};
  originalChip.type='CustomDIP';
  originalChip.props={};
  custom.wires=[];
  custom.probes=[];
  const uncertain=inspectPhysicalPlacement(custom).parts.get('U');
  assert.ok(uncertain.pins.every(pin=>pin.hole));
  assert.equal(uncertain.fit,'unsupported-footprint');
});

test('locks, external and unsupported parts, external hookups, and project data stay fixed',()=>{
  const original=fixture('locked-component'),candidate=structuredClone(original);
  seat(candidate,'R','@B.C2');
  candidate.parts.find(part=>part.id==='V').x+=15;
  candidate.wires.find(wire=>wire.a==='V.pos').b='@B.C2';
  assert.ok(codes(validatePhysicalPlacement(original,candidate)).includes('locked-component'));
  assert.ok(codes(validatePhysicalPlacement(original,candidate)).includes('fixed-component'));
  assert.ok(codes(validatePhysicalPlacement(original,candidate)).includes('fixed-jumper-changed'));
  assert.equal(validatePhysicalPlacement(original,{...original,files:{'test.txt':'changed'}}).issues[0].code,'project-metadata-changed');

  const mixed=fixture('unsupported-footprints'),shifted=structuredClone(mixed);
  seat(shifted,'RP','@P.B2');
  shifted.wires.find(wire=>wire.kind==='solder').points=[{x:736,y:100}];
  assert.ok(codes(validatePhysicalPlacement(mixed,shifted)).includes('fixed-component'));
  assert.ok(codes(validatePhysicalPlacement(mixed,shifted)).includes('fixed-jumper-changed'));
  shifted.parts.find(part=>part.id==='R').props.resistance=470;
  assert.equal(validatePhysicalPlacement(mixed,shifted).issues[0].code,'component-data-changed');
});
