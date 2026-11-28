import assert from 'node:assert/strict';
import test from 'node:test';
import { addTrace, autoRoute, drc, gerbers, pcbGeometry, routeVia } from '../core/pcb.mjs';
import { fromKiCad, toKiCad } from '../core/kicad.mjs';
import { fromTemplate } from '../core/templates.mjs';
import { parseCDL, validateProject } from '../core/project.mjs';

test('PCB geometry preserves canonical component identity and accepts imported pads',()=>{
  const project=fromTemplate('blink');
  project.pcb.placement.R1={x:14,y:15,rotation:90,footprint:'Imported',part:{id:'WrongReference'},
    pads:[{x:-3,y:0,diameter:1.7,drill:.8},{x:3,y:0,diameter:1.7,drill:.8}]};
  assert.equal(pcbGeometry(project).parts.find(item=>item.part.id==='R1').footprint,'Imported');
  const checked=validateProject(project);
  assert.equal(Object.hasOwn(checked.pcb.placement.R1,'part'),false);
  assert.equal(checked.pcb.placement.R1.pads.length,2);
});

test('vias join different PCB layers and export plated drill and silkscreen',()=>{
  const project=parseCDL(`circuit "Layer swap"
board off
part R1 resistor_0603 at 130 120
part R2 resistor_0603 at 330 120
wire R1.p2 R2.p1
`);
  project.pcb.placement.R1={x:12,y:13,rotation:0,side:'front'};
  project.pcb.placement.R2={x:27,y:18,rotation:0,side:'back'};
  assert.throws(()=>addTrace(project,'R1.p2','R2.p1','front'),/via/);
  const via=routeVia(project,'R1.p2',{x:22,y:15},'front');
  addTrace(project,via,'R2.p1','back',[{x:27,y:15}]);
  project.pcb.silk.push({text:'LAYER 2',x:32,y:9,size:1.5,layer:'front'});
  assert.deepEqual(drc(project).errors,[]);
  const files=gerbers(project);
  assert.match(files['PTH.drl'],/C0\.350/);
  assert.match(files['F_Silk.gbr'],/D01/);
  assert.match(files['B_Cu.gbr'],/D03/);
});

test('copper pour connects pads on its net and respects copper clearance',()=>{
  const project=fromTemplate('blink');
  autoRoute(project);
  project.pcb.traces=project.pcb.traces.filter(trace=>trace.a!=='P1.neg'&&trace.b!=='P1.neg');
  assert.equal(drc(project).unrouted,1);
  project.pcb.zones.push({anchor:'P1.neg',layer:'back',x:1,y:1,width:57,height:37});
  assert.equal(drc(project).unrouted,0);
  assert.ok(pcbGeometry(project).zones[0].rects.length>0);
  assert.match(gerbers(project)['B_Cu.gbr'],/G36\*/);
  const imported=fromKiCad(toKiCad(project));
  assert.equal(imported.pcb.zones.length,1);
  assert.equal(imported.pcb.zones[0].width,57);
  project.pcb.placement.D1={x:16.5,y:8,rotation:0};
  assert.ok(drc(project).errors.some(message=>message.includes('bodies')));
});

test('KiCad PCB round-trip keeps routed connectivity and compatible board geometry',()=>{
  const project=fromTemplate('blink');
  autoRoute(project);
  project.pcb.holes.push({x:40,y:23,diameter:3.2});
  project.pcb.silk.push({x:10,y:15,text:'LED DRIVER',size:1,layer:'front'});
  const text=toKiCad(project);
  assert.match(text,/\(kicad_pcb \(version 20240108\)/);
  const imported=fromKiCad(text);
  assert.equal(imported.pcb.width,60);
  assert.equal(imported.pcb.height,40);
  assert.equal(imported.parts.find(part=>part.id==='R1').type,'resistor');
  assert.equal(imported.pcb.holes[0].diameter,3.2);
  assert.equal(imported.pcb.silk[0].text,'LED DRIVER');
  assert.equal(drc(imported).unrouted,0);
  assert.deepEqual(drc(imported).errors,[]);
});
