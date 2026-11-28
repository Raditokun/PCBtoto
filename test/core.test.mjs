import assert from 'node:assert/strict';
import test from 'node:test';
import { autoRoute, drc, gerbers, addTrace, pcbGeometry } from '../core/pcb.mjs';
import { bom, projectDiff, resultsCSV, spice, zipFiles } from '../core/exports.mjs';
import { buildNets, copy, parseCDL, readProject, toCDL, validateProject } from '../core/project.mjs';
import { simulate, truthTable } from '../core/simulate.mjs';
import { fromTemplate } from '../core/templates.mjs';

test('CDL tracks cumulative work within a single source size limit',()=>{
  const source='circuit "Many parameter declarations"\n'+'param ohms=330\n'.repeat(20000);
  assert.throws(()=>parseCDL(source),/exceeds the instruction budget/);
});

test('BOM encodes free-form spreadsheet text and preserves signed simulation numbers',()=>{
  const project=fromTemplate('blink');
  project.pcb.placement.R1={x:14,y:15,footprint:'  +5V layout',
    pads:[{x:-3,y:0,diameter:1.7,drill:.8},{x:3,y:0,diameter:1.7,drill:.8}]};
  assert.ok(bom(project).includes(`"'  +5V layout"`));
  const results=resultsCSV({mode:'transient',frames:[{time:0,nets:{N1:-2},components:{}}]});
  assert.ok(results.includes('"-2"'));
});

const closeTo = (value, expected, tolerance) => assert.ok(Math.abs(value-expected)<tolerance,`${value} is within ${tolerance} of ${expected}`);

test('breadboard contacts and jumpers preserve the LED netlist through CDL and JSON exports',()=>{
  const original=fromTemplate('blink');
  const topology=buildNets(original);
  const net=pin=>topology.pinNet.get(pin);
  assert.equal(net('P1.pos'),net('R1.p1'));
  assert.equal(net('R1.p2'),net('D1.anode'));
  assert.equal(net('D1.cathode'),net('S1.p1'));
  assert.equal(net('S1.p2'),net('P1.neg'));
  assert.notEqual(net('@E6'),net('@F6'));
  assert.deepEqual(readProject(toCDL(original)),original);
  assert.deepEqual(readProject(JSON.stringify(original)),original);
});

test('CDL parameters and modules produce namespaced editable circuits',()=>{
  const project=parseCDL(`circuit "Cost $x #Demo" # inline comment
param ohms=330
board off
module Load r=220
part R resistor at 5 -10 resistance=$r
end
use Load A at 100 70 r=$ohms
use Load B at 180 70
wire A-R.p2 B-R.p1 color=amber via=140,60;160,70`);
  assert.equal(project.name,'Cost $x #Demo');
  assert.deepEqual(project.parts.map(part=>[part.id,part.x,part.y,part.props.resistance]),[['A-R',105,60,330],['B-R',185,60,220]]);
  assert.throws(()=>parseCDL('circuit "Incomplete'),/Line 1.*Unclosed/);
  assert.throws(()=>parseCDL('circuit "Foo"\npart R resistor at 5 5 resistance=-3'),/R.resistance/);
  assert.throws(()=>parseCDL('circuit "Foo"\nboard off\npart R resistor at 5 5\nwire R.p1 @A1'),/Invalid wire/);
});

test('transient LED current follows pulses, resistance and switch position',()=>{
  const project=fromTemplate('blink');
  const result=simulate(project);
  assert.equal(result.frames.length,201);
  closeTo(result.frames[0].components.D1.current,.01375,.00005);
  closeTo(result.frames[25].components.D1.current,0,1e-8);
  assert.equal(result.frames[0].components.R1.logic.p1,1);
  project.parts.find(part=>part.id==='R1').props.resistance=330;
  const higher=simulate(project).frames[0];
  closeTo(higher.components.D1.current,.009287,.00005);
  project.parts.find(part=>part.id==='S1').props.closed=false;
  closeTo(simulate(project).frames[0].components.D1.current,0,1e-7);
});

test('DC divider and RC transient hold expected reference values',()=>{
  const divider=parseCDL(`circuit "Divider"
board off
part V voltage at 0 0 voltage=5
part R1 resistor at 100 0 resistance=1000
part R2 resistor at 180 0 resistance=1000
wire V.pos R1.p1
wire R1.p2 R2.p1
wire R2.p2 V.neg
probe "mid" R1.p2`);
  closeTo(simulate(divider,{mode:'dc'}).frames[0].probes.mid,2.5,.001);
  const rc=fromTemplate('rc');
  rc.parts[0]={...rc.parts[0],type:'voltage',props:{voltage:5}};
  const analysis=simulate(rc,{duration:.05,step:.0001});
  closeTo(analysis.frames[100].probes['Filter output'],5*(1-Math.exp(-1)),.015);
});

test('complex AC sweep captures RC attenuation and phase at cutoff',()=>{
  const project=fromTemplate('rc');
  project.parts[0].props.amplitude=1;
  const cutoff=1/(2*Math.PI*.01);
  const result=simulate(project,{mode:'ac',from:cutoff/10,to:cutoff*10,samples:3});
  const signal=result.frames[1].probes['Filter output'];
  closeTo(signal.magnitude,Math.SQRT1_2,.002);
  closeTo(signal.phase,-45,.02);
  assert.match(resultsCSV(result),/probes.Filter output.phase \(deg\)/);
});

test('four falling-edge JK stages count 0 to 15 and roll over',()=>{
  const result=simulate(fromTemplate('counter'));
  const count=frame=>[0,1,2,3].reduce((value,i)=>value+((frame.probes[`Q${i}`]>2.5?1:0)<<i),0);
  assert.equal(count(result.frames[0]),0);
  const observed=Array.from({length:16},(_,i)=>count(result.frames[15+20*i]));
  assert.deepEqual(observed,Array.from({length:16},(_,i)=>(i+1)%16));
  assert.deepEqual(truthTable('xor').map(row=>row.outputs.q),[0,1,1,0]);
});

test('ERC and model diagnostics flag shorts, overloaded LEDs and layout-only components',()=>{
  const project=fromTemplate('blink');
  project.parts.find(part=>part.id==='R1').props.resistance=10;
  assert.ok(simulate(project).warnings.some(item=>item.message.includes('exceeds its 20 mA')));
  project.wires.push({id:'W5',a:'P1.pos',b:'P1.neg',color:'red',points:[]});
  project.parts.push({id:'U1',type:'arduino',x:0,y:0,props:{}});
  const notes=simulate(project).warnings;
  assert.ok(notes.some(item=>item.level==='error'&&item.message.includes('shorted')));
  assert.ok(notes.some(item=>item.message.includes('layout-only')));
});

test('PCB checks enforce net and clearance rules before fabrication export',()=>{
  const project=fromTemplate('blink');
  const geometry=pcbGeometry(project);
  assert.equal(geometry.pads.size,8);
  assert.throws(()=>addTrace(project,'R1.p1','R1.p2'),/short different nets/);
  assert.ok(drc(project).unrouted>0);
  assert.throws(()=>gerbers(project),/Fix the PCB checks/);
  const routed=autoRoute(project);
  assert.deepEqual(routed,{added:4,unrouted:0});
  assert.deepEqual(drc(project).errors,[]);
  const artwork=gerbers(project);
  assert.match(artwork['F_Cu.gbr'],/%MOMM\*%/);
  assert.match(artwork['PTH.drl'],/^M48\nMETRIC/);
  const archive=zipFiles(artwork);
  assert.equal(new DataView(archive.buffer).getUint32(0,true),0x04034b50);
  assert.equal(new DataView(archive.buffer).getUint32(archive.length-22,true),0x06054b50);
  project.pcb.holes.push({x:6,y:8,diameter:2});
  assert.ok(drc(project).errors.some(message=>message.includes('mounting hole')));
});

test('exports preserve model metadata and show proposal changes',()=>{
  const baseline=fromTemplate('blink');
  const next=copy(baseline);
  next.parts[1].props.resistance=330;
  next.schematic.R1={x:120,y:180,rotation:90};
  next.files['sketch.ino']='void setup() {}\nvoid loop() {}\n';
  assert.deepEqual(parseCDL(toCDL(next)),validateProject(next));
  const diff=projectDiff(baseline,next);
  assert.deepEqual(diff.parts.changed.map(part=>part.id),['R1']);
  assert.deepEqual(diff.settings,['schematic','files']);
  assert.match(bom(next),/resistance=330 Ω/);
  assert.match(spice(next),/R_R1 N1 N2 330/);
  assert.match(spice(next),/\.tran 0\.01 2/);
  assert.match(resultsCSV(simulate(next)),/D1.current \(A\)/);
});
