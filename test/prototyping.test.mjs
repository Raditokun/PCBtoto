import assert from 'node:assert/strict';
import test from 'node:test';
import { boardIndex } from '../core/prototyping.mjs';
import { buildNets, movePrototypingBoard, parseCDL, toCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

test('multiple boards count tie points and isolate or connect their rails',()=>{
  const project=parseCDL(`circuit "Multi-board prototype"
board off
breadboard B1 bb400 at 0 0
breadboard B2 bb830 at 800 0 rails=split
breadboard B3 bb170 at 0 500
part R1 resistor at 76 92 resistance=10k
part R2 resistor at 876 92 resistance=1k
wire @B1.B1 @B2.E1 color=red
net CLOCK R1.p1
net CLOCK R2.p1
`);
  assert.deepEqual(boardIndex(project).layouts.map(item=>item.holes.length),[400,830,170]);
  const topology=buildNets(project);
  const net=key=>topology.pinNet.get(key);
  assert.equal(net('R1.p1'),net('R2.p1'));
  assert.equal(net('@B1.T+1'),net('@B1.T+25'));
  assert.notEqual(net('@B2.T+1'),net('@B2.T+50'));
  assert.equal(net('R1.p1').id,'CLOCK');
  assert.equal(project.parts[0].props.resistance,10000);
  movePrototypingBoard(project,'B1',{rotation:90,x:250,y:20});
  assert.equal(buildNets(project).touching.get('R1.p1'),'@B1.A1');
  assert.equal(project.parts[0].rotation,90);
  assert.deepEqual(parseCDL(toCDL(project)),project);
});

test('perfboard pads are isolated and stripboard pads split at a cut',()=>{
  const project=parseCDL(`circuit "Prototyping materials"
board off
breadboard P perfboard at 0 0
breadboard S stripboard at 600 0 cuts=A5
junction J1 at 520 120
wire @P.B1 &J1 kind=solder
wire &J1 @S.B1 kind=solder
`);
  const net=buildNets(project).pinNet;
  assert.notEqual(net.get('@P.A1'),net.get('@P.A2'));
  assert.equal(net.get('@S.A1'),net.get('@S.A4'));
  assert.notEqual(net.get('@S.A4'),net.get('@S.A5'));
  assert.equal(net.get('@S.B2'),net.get('@P.B1'));
  assert.equal(project.wires[0].kind,'solder');
  assert.deepEqual(parseCDL(toCDL(project)),project);
});

test('engineering units and timed assertions survive inputs and serialization',()=>{
  const project=parseCDL(`circuit "Timed LED"
board off
part V voltage at 50 50 voltage=5V
part R resistor at 100 100 resistance=220ohm
part D led at 200 100
part S button at 300 100
part C ceramic at 400 100 capacitance=100nF
wire V.pos R.p1
wire R.p2 D.anode
wire D.cathode S.p1
wire S.p2 V.neg
probe "LED voltage" D.anode D.cathode
sim duration=30ms step=10ms
stimulus at 7ms S.closed value=true
stimulus at 17ms S.closed value=false
assert at 5ms component D.current max=0.1mA
assert at 8ms probe "LED voltage" min=1.8V max=2.2V
assert at 18ms component D.current max=0.1mA
`);
  assert.equal(project.parts.find(part=>part.id==='C').props.capacitance,.1);
  const result=simulate(project);
  assert.deepEqual(result.assertions.map(assertion=>[assertion.time,assertion.passed]),[[.005,true],[.008,true],[.018,true]]);
  assert.deepEqual(parseCDL(toCDL(project)),project);
});

test('ERC identifies pins occupying the same hole',()=>{
  const project=parseCDL(`circuit "Pin conflict"
board off
breadboard B bb170 at 0 0
part R1 resistor at 76 35
part R2 resistor at 76 35
`);
  assert.equal(simulate(project,{mode:'dc'}).warnings.filter(item=>item.code==='hole-conflict').length,2);
});
