import assert from 'node:assert/strict';
import test from 'node:test';
import { pcbGeometry, tracePoints, unrouted } from '../core/pcb.mjs';
import { buildNets, readProject, toCDL } from '../core/project.mjs';
import { readProjectFile } from '../core/project-file.mjs';

function board(signals) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.7.0"><drawing><board>
<plain>
  <wire x1="10" y1="20" x2="60" y2="20" layer="20"/>
  <wire x1="60" y1="20" x2="60" y2="50" layer="20"/>
  <wire x1="60" y1="50" x2="10" y2="50" layer="20"/>
  <wire x1="10" y1="50" x2="10" y2="20" layer="20"/>
  <hole x="14" y="44" drill="3"/>
  <text x="14" y="42" size="1.2" layer="21">R &amp; J</text>
</plain>
<libraries><library name="Example"><packages>
  <package name="RES-AXIAL">
    <pad name="2" x="1" y="0" drill=".8" diameter="1.6"/>
    <pad name="1" x="-1" y="0" drill=".8" diameter="1.6"/>
  </package>
  <package name="CONN">
    <smd name="&#43;" x="2" y="1" dx="1" dy="1.5" layer="1"/>
    <smd name="-" x="-2" y="1" dx="1" dy="1.5" layer="1"/>
  </package>
</packages></library></libraries>
<elements>
  <element name="R1" library="Example" package="RES-AXIAL" value="1k" x="20" y="30"/>
  <element name="J1" library="Example" package="CONN" value="Test connector" x="40" y="36" rot="MR90"/>
</elements>
<signals><signal name="OUT">
  <contactref element="R1" pad="2"/>
  <contactref element="J1" pad="+"/>
  ${signals}
</signal></signals>
</board></drawing></eagle>`;
}

test('EAGLE board import carries pad assignments, values and unrouted connections into PCB view',()=>{
  const source=board('<wire x1="21" y1="30" x2="41" y2="38" width="0" layer="19"/>');
  const {format,project}=readProjectFile(source,{filename:'Scope demo.BRD'});
  assert.equal(format,'eagle');
  assert.equal(readProjectFile(source).format,'eagle');
  assert.equal(project.name,'Scope demo');
  assert.equal(project.board,false);
  assert.deepEqual([project.pcb.width,project.pcb.height],[50,30]);
  assert.equal(project.parts.find(part=>part.id==='R1').props.resistance,1000);
  assert.equal(project.parts.find(part=>part.id==='J1').note,'Test connector');
  assert.deepEqual(project.pcb.holes,[{x:4,y:6,diameter:3}]);
  assert.equal(project.pcb.silk[0].text,'R J');
  const net=buildNets(project).pinNet.get('R1.p2');
  assert.deepEqual(net.pins,['R1.p2','J1.p1']);
  assert.deepEqual(project.pcb.traces,[]);
  assert.equal(unrouted(pcbGeometry(project),project.pcb.traces).length,1);
  assert.deepEqual(readProject(toCDL(project)),project);
});

test('EAGLE copper import connects mirrored SMD pads through vias and retains zones',()=>{
  const {project}=readProjectFile(board(`
    <wire x1="21" y1="30" x2="30" y2="34" width=".25" layer="1" curve="30"/>
    <via x="30" y="34" extent="1-16" drill=".3" diameter=".7"/>
    <wire x1="30" y1="34" x2="41" y2="38" width=".25" layer="16"/>
    <polygon width=".25" layer="1">
      <vertex x="15" y="25"/><vertex x="32" y="25"/><vertex x="32" y="38"/><vertex x="15" y="38"/>
    </polygon>`),{filename:'fixture.brd'});
  const geometry=pcbGeometry(project,{zones:false});
  const pad=geometry.pads.get('J1.p1');
  assert.deepEqual([pad.x,pad.y,pad.layers],[31,12,['back']]);
  assert.deepEqual(project.pcb.traces.map(({a,b,layer})=>[a,b,layer]),[
    ['R1.p2','~V1','front'],['~V1','J1.p1','back']
  ]);
  assert.equal(tracePoints(geometry,project.pcb.traces[0]).length,4);
  assert.equal(unrouted(geometry,project.pcb.traces).length,0);
  assert.deepEqual(project.pcb.zones,[{x:5,y:12,width:17,height:13,layer:'front',anchor:'R1.p2'}]);
});

test('BRD import reports unsupported board formats and malformed connections',()=>{
  assert.throws(()=>readProjectFile('Legacy board data',{filename:'legacy.brd'}),/EAGLE XML/);
  assert.throws(()=>readProjectFile(board('').replace('pad="+"','pad="missing"')),/unknown element or pad/);
  assert.throws(()=>readProjectFile(board('').replace('layer="20"','layer="20" curve="90"')),/rectangular board outlines/);
  assert.throws(()=>readProjectFile(board('').replace('SYSTEM "eagle.dtd"','[ ]')),/Unsupported declaration/);
});
