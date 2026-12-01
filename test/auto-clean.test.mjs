import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { autoClean, measureAutoClean, normalizedNetlist } from '../core/auto-clean.mjs';
import { buildNets, endpointPoint, parseCDL, toCDL } from '../core/project.mjs';
import { electricalChecks, simulate } from '../core/simulate.mjs';
import { schematicLinks } from '../core/layout.mjs';
import { benchmarkCases, benchmarkDesigns, messyVariant } from '../benchmarks/auto-clean/corpus.mjs';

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

test('Strict regression caps retain the original when a detour needs more wire and bends',()=>{
  const original=parseCDL(obstacleCircuit);
  original.wires[0].points=[];
  const result=autoClean(original,{thresholds:{length:0,bends:0}});
  assert.equal(result.status,'unchanged');
  assert.deepEqual(result.project,original);
  assert.equal(result.after.bends,0);
  assert.throws(()=>autoClean(original,{thresholds:{length:101}}),/regression threshold for length/);
});

test('All four presets produce equivalent layouts and accept normalized weight overrides',()=>{
  const original=messy(example('rc-low-pass'));
  for(const preset of ['balanced','compact','readable','minimal']) {
    const result=autoClean(original,{preset,weights:{length:9}});
    assert.ok(result.changed,preset);
    assert.ok(result.after.length<result.before.length,preset);
    assert.deepEqual(result.project.parts,original.parts);
    assert.equal(normalizedNetlist(result.project),normalizedNetlist(original));
  }
  assert.throws(()=>autoClean(original,{preset:'constructor'}),/Invalid Auto Clean preset/);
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

test('Benchmark designs and both seeds reproduce the same electrical fixtures',()=>{
  const designs=benchmarkDesigns();
  const cases=benchmarkCases(designs);
  assert.ok(designs.length>=30);
  for(const size of [10,25,50,100,250])assert.equal(cases.filter(item=>item.components===size&&item.family!=='built-in').length,12);
  for(const item of cases) {
    const variant=messyVariant(item.reference,item.options,item.seed);
    assert.equal(normalizedNetlist(variant),normalizedNetlist(item.reference),item.id);
    assert.deepEqual(variant,messyVariant(item.reference,item.options,item.seed),item.id);
  }
});

test('Directional circuits can use flow, rail placement and passive orientation independently',()=>{
  const original=example('rc-low-pass');
  original.schematic={
    V1:{x:700,y:160},R1:{x:400,y:150,rotation:90},C1:{x:110,y:190},GND1:{x:400,y:50}
  };
  const options={mode:'arrange',view:'schematic',weights:{flow:12,rails:14,orientation:500}};
  const result=autoClean(original,options);
  const {V1,R1,C1,GND1}=result.project.schematic;
  assert.ok(V1.x<R1.x&&R1.x<C1.x);
  assert.ok(GND1.y>Math.max(V1.y,R1.y,C1.y));
  assert.equal(R1.rotation,0);
  assert.ok(result.after.flow<result.before.flow);
  assert.ok(result.after.rails<result.before.rails);
  assert.equal(normalizedNetlist(result.project),normalizedNetlist(original));
  const disabled={...options,conventions:{signalFlow:false,powerGround:false,orientation:false}};
  const metrics=measureAutoClean(original,disabled);
  assert.equal(metrics.flow+metrics.rails+metrics.orientation,0);
  const loop=benchmarkDesigns().find(item=>item.id==='feedback-loops-10');
  assert.equal(measureAutoClean(loop.project,loop.options).flow,0);
});

test('Matched parallel branches can align symmetrically within the placement movement limit',()=>{
  const detail=benchmarkDesigns().find(item=>item.id==='matched-bridges-10');
  const original=messyVariant(detail.project,detail.options,1931);
  const result=autoClean(original,{...detail.options,mode:'arrange',weights:{symmetry:12},conventions:{maxDisplacement:480}});
  assert.ok(result.after.symmetry<result.before.symmetry);
  for(const part of original.parts) {
    const old=original.schematic[part.id],next=result.project.schematic[part.id];
    assert.ok(Math.hypot(next.x-old.x,next.y-old.y)<=480);
  }
  assert.equal(normalizedNetlist(result.project),normalizedNetlist(original));
});

test('Parallel spacing penalizes tight runs and can be disabled',()=>{
  const original=parseCDL(`circuit "Close parallel jumpers"
board off
part R1 resistor at 120 160
part R2 resistor at 720 160
part R3 resistor at 120 260
part R4 resistor at 720 260
wire R1.p2 R2.p1
wire R3.p2 R4.p1 via=158,165;682,165
`);
  const options={conventions:{parallelSpacing:9}};
  assert.ok(measureAutoClean(original,options).parallel>0);
  assert.equal(measureAutoClean(original,{conventions:{parallelSpacing:0}}).parallel,0);
  const result=autoClean(original,options);
  assert.equal(result.after.parallel,0);
  assert.equal(normalizedNetlist(result.project),normalizedNetlist(original));
});

test('No-improvement, cancellation and deadline responses preserve the original project',()=>{
  const designs=benchmarkDesigns();
  const control=designs.find(item=>item.family==='control');
  const unchanged=autoClean(control.project,control.options);
  assert.equal(unchanged.status,'unchanged');
  assert.deepEqual(unchanged.project,control.project);
  const signal=AbortSignal.abort();
  const dense=designs.find(item=>item.id==='led-bank-250');
  const interrupted=autoClean(dense.project,{...dense.options,signal});
  assert.equal(interrupted.status,'cancelled');
  assert.deepEqual(interrupted.project,dense.project);
  let polls=0;
  const cooperative=autoClean(dense.project,{...dense.options,shouldCancel:()=>++polls>=80});
  assert.equal(cooperative.status,'cancelled');
  assert.equal(polls,80);
  assert.deepEqual(cooperative.project,dense.project);
  const deadline=autoClean(dense.project,{...dense.options,limits:{timeMs:1}});
  assert.equal(deadline.status,'limited');
  assert.deepEqual(deadline.project,dense.project);
  const bounded=autoClean(dense.project,{...dense.options,limits:{expansions:1,routeChecks:1}});
  assert.ok(bounded.search.expansions<=1&&bounded.search.routeChecks<=1);
  assert.ok(bounded.search.exhausted);
  assert.equal(normalizedNetlist(bounded.project),normalizedNetlist(dense.project));
});
