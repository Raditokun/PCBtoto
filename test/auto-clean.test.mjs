import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { autoClean, normalizedNetlist } from '../core/auto-clean.mjs';
import { buildNets, endpointPoint, parseCDL, toCDL } from '../core/project.mjs';
import { electricalChecks, simulate } from '../core/simulate.mjs';
import { schematicLinks } from '../core/layout.mjs';

const example=name=>parseCDL(readFileSync(new URL(`../examples/${name}.cdl`,import.meta.url),'utf8'));

const obstacleCircuit=`circuit "Jumper around a module"
board off
part R1 resistor at 140 180
part R2 resistor at 650 180
part U1 arduino at 390 180
wire R1.p2 R2.p1 via=178,105;612,105
probe "Load" R2.p1 R2.p2
`;

function messy(project) {
  for(const [index,wire] of project.wires.entries()) {
    const lane=170+index*17;
    wire.points=[{x:lane,y:410},{x:850-index*13,y:55},{x:lane+36,y:340}];
  }
  return project;
}

function orthogonal(project,wire) {
  const route=[endpointPoint(project,wire.a),...wire.points,endpointPoint(project,wire.b)];
  return route.slice(1).every((p,i)=>Math.abs(p.x-route[i].x)<.00001||Math.abs(p.y-route[i].y)<.00001);
}

test('Wires Only cleans generated detours on built-in circuits with repeatable results',t=>{
  for(const name of ['rc-low-pass','led-blink','multi-board-logic','jk-ripple-counter']) {
    const original=messy(example(name)), snapshot=structuredClone(original);
    original.files['demo.ino']='void setup() {}\n';
    snapshot.files['demo.ino']=original.files['demo.ino'];
    const result=autoClean(original);
    assert.deepEqual(original,snapshot);
    assert.deepEqual(result.project,autoClean(original).project);
    assert.equal(normalizedNetlist(result.project),normalizedNetlist(original));
    assert.deepEqual(result.project.parts,original.parts);
    assert.deepEqual(result.project.files,original.files);
    assert.deepEqual(result.project.pcb,original.pcb);
    assert.deepEqual(result.project.probes,original.probes);
    assert.deepEqual(electricalChecks(result.project),electricalChecks(original));
    assert.deepEqual(result.project.wires.map(({id,a,b,color})=>({id,a,b,color})),
      original.wires.map(({id,a,b,color})=>({id,a,b,color})));
    assert.ok(result.after.length<result.before.length,name);
    assert.ok(result.after.crossings<=result.before.crossings,name);
    assert.ok(result.after.bends<=result.before.bends,name);
    assert.equal(result.after.collisions,result.before.collisions);
    assert.ok(Number.isFinite(result.elapsedMs)&&result.elapsedMs<4000);
    const change=key=>`${Math.round(result.before[key])} → ${Math.round(result.after[key])}`;
    t.diagnostic(`${name}: crossings ${change('crossings')}, length ${change('length')}, bends ${change('bends')}, collisions ${change('collisions')}, equivalent netlist, ${Math.round(result.elapsedMs)} ms`);
    for(const [index,wire] of result.project.wires.entries()) {
      if(JSON.stringify(wire.points)!==JSON.stringify(original.wires[index].points))assert.ok(orthogonal(result.project,wire));
    }
  }
});

test('Router finds an orthogonal detour around an unrelated body',()=>{
  const clean=parseCDL(obstacleCircuit);
  const original=messy(structuredClone(clean));
  original.wires[0].points=[];
  const result=autoClean(original);
  assert.equal(result.before.bodyHits,1);
  assert.equal(result.after.bodyHits,0);
  assert.equal(result.after.bends,2);
  assert.ok(orthogonal(result.project,result.project.wires[0]));
  assert.equal(normalizedNetlist(result.project),normalizedNetlist(clean));
  assert.deepEqual(parseCDL(toCDL(result.project)),result.project);
});

test('Optional wire colors preserve implicit contacts and simulation output',()=>{
  const original=messy(example('led-blink'));
  const result=autoClean(original,{standardColors:true});
  assert.deepEqual([...buildNets(result.project).touching],[...buildNets(original).touching]);
  assert.equal(result.project.wires[3].color,'black');
  assert.deepEqual(simulate(result.project).frames,simulate(original).frames);
  assert.throws(()=>autoClean(original,{weights:{crossings:-1}}),/weight for crossings/);
});

test('Arrange and Full repair collisions while keeping locked positions and footprints',()=>{
  const original=example('rc-low-pass');
  original.parts.find(part=>part.id==='R1').locked=true;
  Object.assign(original.parts.find(part=>part.id==='C1'),{x:421,y:201});
  original.pcb.placement.R1={x:15,y:20,side:'front',rotation:90};
  for(const mode of ['arrange','full']) {
    const result=autoClean(original,{mode});
    const {project,before,after}=result;
    assert.equal(before.collisions,1);
    assert.equal(after.collisions,0);
    assert.equal(after.alignment,0);
    assert.deepEqual(project.parts.find(part=>part.id==='R1'),original.parts.find(part=>part.id==='R1'));
    assert.deepEqual(project.pcb,original.pcb);
    assert.equal(normalizedNetlist(project),normalizedNetlist(original));
    if(mode==='arrange')assert.deepEqual(project.wires,original.wires);
    else assert.ok(project.wires.every(wire=>orthogonal(project,wire)));
    assert.deepEqual(parseCDL(toCDL(project)),project);
  }
});

test('Schematic Full cleanup keeps physical board geometry and round-trips display routes',()=>{
  const original=example('multi-board-logic');
  const result=autoClean(original,{mode:'full',view:'schematic',standardColors:true});
  assert.ok(result.changed);
  assert.deepEqual(result.project.parts,original.parts);
  assert.deepEqual(result.project.wires,original.wires);
  assert.deepEqual(result.project.boards,original.boards);
  assert.equal(normalizedNetlist(result.project),normalizedNetlist(original));
  assert.ok(Object.keys(result.project.schematicRoutes).length>0);
  assert.ok(result.after.crossings<result.before.crossings);
  assert.ok(result.after.length<result.before.length);
  assert.ok(schematicLinks(result.project).every(link=>link.color));
  assert.deepEqual(parseCDL(toCDL(result.project)),result.project);
  assert.throws(()=>autoClean(original,{mode:'full'}),/Use Wires Only on prototyping boards/);
});

test('Wires Only leaves explicit solder links and junction endpoints in place',()=>{
  const original=parseCDL(`circuit "Stripboard branch"
board off
breadboard B1 stripboard at 100 100 rotate=90 cuts=A5
part R1 resistor at 360 150 locked=true
junction J1 at 385 150
wire @B1.A1 @B1.A3 kind=solder color=amber
wire @B1.A3 &J1 via=200,260;340,280
wire &J1 R1.p1 via=385,205;280,205
`);
  const result=autoClean(original,{standardColors:true});
  assert.deepEqual(result.project.wires[0],original.wires[0]);
  assert.deepEqual(result.project.junctions,original.junctions);
  assert.deepEqual(result.project.boards,original.boards);
  assert.equal(normalizedNetlist(result.project),normalizedNetlist(original));
});
