import { readFileSync } from 'node:fs';
import { addPart, emptyProject, endpointPoint, parseCDL, validateProject } from '../../core/project.mjs';
import { schematicLinks } from '../../core/layout.mjs';

const sizes=[10,25,50,100,250];
const seeds=[1931,20261128];
const pin=(part,name)=>`${part.id}.${name}`;

function design(name) {
  const project=emptyProject(name);
  project.board=false;
  const part=(type,column,row,props)=>{
    return addPart(project,type,120+column*145,120+row*100,props);
  };
  const wire=(a,b)=>{
    project.wires.push({id:`W${project.wires.length+1}`,a,b,color:'green',points:[]});
  };
  const port=(kind,name,pin)=>project.ports.push({kind,name,pin});
  return {project,part,wire,port};
}

function source(circuit,type) {
  const input=circuit.part(type,0,0);
  const ground=circuit.part('ground',0,4);
  const positive=pin(input,'pos'), reference=pin(ground,'gnd');
  circuit.wire(pin(input,'neg'),reference);
  return {positive,reference};
}

function filter(circuit,count) {
  const {positive,reference}=source(circuit,'ac');
  let previous=positive;
  circuit.port('input','Filter input',positive);
  for(let index=0;index<count-2;index++) {
    const stage=Math.floor(index/2);
    const column=1+stage%12,row=Math.floor(stage/12)*3;
    if(index%2===0) {
      const resistor=circuit.part('resistor',column,row,{resistance:1000});
      circuit.wire(previous,pin(resistor,'p1'));
      previous=pin(resistor,'p2');
    } else {
      const capacitor=circuit.part('capacitor',column,row+1,{capacitance:.1});
      circuit.wire(previous,pin(capacitor,'p1'));
      circuit.wire(pin(capacitor,'p2'),reference);
    }
  }
  circuit.port('output','Filter output',previous);
}

function divider(circuit,count) {
  const {positive,reference}=source(circuit,'voltage');
  let upper;
  for(let index=0;index<count-2;index++) {
    const branch=Math.floor(index/2);
    const resistor=circuit.part('resistor',1+branch%12,Math.floor(branch/12)*3+(index%2),{resistance:10000});
    if(index%2===0) {
      upper=resistor;
      circuit.wire(positive,pin(upper,'p1'));
    } else {
      circuit.wire(pin(upper,'p2'),pin(resistor,'p1'));
      circuit.wire(pin(resistor,'p2'),reference);
      circuit.project.groups[`Divider${branch+1}`]=[upper.id,resistor.id];
    }
  }
}

function fanout(circuit,count) {
  const {positive}=source(circuit,'clock');
  circuit.port('input','Clock input',positive);
  const stages=[];
  for(let index=0;index<count-2;index++) {
    const depth=Math.floor(Math.log2(index+1));
    const row=index-(2**depth-1);
    const gate=circuit.part('not',depth+1+Math.floor(row/32)*9,row%32);
    const upstream=index?pin(stages[Math.floor((index-1)/2)],'q'):positive;
    circuit.wire(upstream,pin(gate,'a'));
    stages.push(gate);
  }
  circuit.port('output','Clock output',pin(stages.at(-1),'q'));
}

function feedback(circuit,count) {
  const groups=Math.floor(count/3);
  let built=0;
  for(let group=0;group<groups;group++) {
    const remaining=count-built;
    const size=group===groups-1?remaining:3;
    const stage=Array.from({length:size},(_,i)=>circuit.part('not',1+i+(group%3)*5,Math.floor(group/3)));
    for(let index=0;index<stage.length;index++)circuit.wire(pin(stage[index],'q'),pin(stage[(index+1)%stage.length],'a'));
    circuit.project.groups[`Loop${group+1}`]=stage.map(part=>part.id);
    built+=size;
  }
}

function bridge(circuit,count) {
  const {positive,reference}=source(circuit,'voltage');
  for(let start=2;start<count;start+=4) {
    const bank=(start-2)/4;
    const row=Math.floor(bank/6)*3, column=1+bank%6*2;
    const legs=[];
    for(let offset=0;offset<Math.min(4,count-start);offset++) {
      legs.push(circuit.part('resistor',column+offset%2,row+Math.floor(offset/2),{resistance:4700}));
    }
    for(let arm=0;arm<Math.min(2,legs.length);arm++) {
      circuit.wire(positive,pin(legs[arm],'p1'));
      if(!legs[arm+2])continue;
      circuit.wire(pin(legs[arm],'p2'),pin(legs[arm+2],'p1'));
      circuit.wire(pin(legs[arm+2],'p2'),reference);
    }
    if(legs.length>=2)circuit.project.groups[`BridgeHigh${bank+1}`]=legs.slice(0,2).map(part=>part.id);
    if(legs.length===4)circuit.project.groups[`BridgeLow${bank+1}`]=legs.slice(2).map(part=>part.id);
  }
}

function indicators(circuit,count) {
  const {positive,reference}=source(circuit,'pulse');
  for(let start=2;start<count;start+=2) {
    const branch=(start-2)/2;
    const column=1+(branch%8)*2,row=Math.floor(branch/8);
    const resistor=circuit.part('resistor',column,row,{resistance:330});
    circuit.wire(positive,pin(resistor,'p1'));
    if(start+1<count) {
      const led=circuit.part('led',column+1,row,{color:['red','green','amber'][branch%3]});
      circuit.wire(pin(resistor,'p2'),pin(led,'anode'));
      circuit.wire(pin(led,'cathode'),reference);
      circuit.project.groups[`Lamp${branch+1}`]=[resistor.id,led.id];
    }
  }
}

export function benchmarkDesigns() {
  const designs=[
    ['led-blink','breadboard','wires'],['rc-low-pass','schematic','full'],['multi-board-logic','breadboard','wires'],
    ['ne555-astable','schematic','full'],['jk-ripple-counter','schematic','full']
  ].map(([id,view,mode])=>({
    id,family:'built-in',options:{view,mode},
    project:parseCDL(readFileSync(new URL(`../../examples/${id}.cdl`,import.meta.url),'utf8'))
  }));
  const families=[
    ['rc-ladder',filter,'schematic','full'],['divider-banks',divider,'breadboard','full'],
    ['clock-fanout',fanout,'schematic','full'],['feedback-loops',feedback,'schematic','full'],
    ['matched-bridges',bridge,'schematic','full'],['led-bank',indicators,'breadboard','wires']
  ];
  for(const [family,build,view,mode] of families)for(const count of sizes) {
    const id=`${family}-${count}`,circuit=design(id);
    build(circuit,count);
    designs.push({id,family,options:{view,mode},project:validateProject(circuit.project)});
  }
  const control=design('locked-straight-control');
  const first=control.part('resistor',1,1),last=control.part('resistor',2,1);
  first.locked=last.locked=true;
  control.wire(pin(first,'p2'),pin(last,'p1'));
  designs.push({id:control.project.name,family:'control',project:validateProject(control.project),options:{view:'breadboard',mode:'full'}});
  return designs;
}

function generator(seed) {
  let value=seed>>>0;
  return ()=>{
    value^=value<<13;value^=value>>>17;value^=value<<5;
    return (value>>>0)/4294967296;
  };
}

export function messyVariant(reference,options,seed) {
  const project=structuredClone(reference);
  if(seed===null)return project;
  const random=generator(seed);
  const shift=amount=>Math.round((random()*2-1)*amount);
  const intensity=seed===seeds[0]?75:135;
  const schematic=options.view==='schematic';
  const canMove=schematic||(!project.board&&!project.boards.length);
  for(const component of project.parts) {
    if(!canMove||component.locked)continue;
    const pose=schematic?(project.schematic[component.id]??component):component;
    const offset={x:pose.x+shift(intensity),y:pose.y+shift(intensity),rotation:pose.rotation??component.rotation};
    if(random()<.16)offset.rotation=(offset.rotation+90)%360;
    if(schematic)project.schematic[component.id]=offset;
    else Object.assign(component,offset);
  }
  function detour(a,b) {
    if(random()<.16)return [];
    const x=Math.round((a.x+b.x)/2)+shift(intensity*2);
    const y=Math.round((a.y+b.y)/2)+shift(intensity*2);
    return [{x,y:Math.round(a.y)+shift(intensity)},{x:Math.round(b.x)+shift(intensity),y}];
  }
  if(schematic) {
    for(const {id,from,to} of schematicLinks(project)) {
      project.schematicRoutes[id]={from,to,points:detour(from,to)};
    }
  } else for(const wire of project.wires) {
    if(wire.kind!=='solder')wire.points=detour(endpointPoint(project,wire.a),endpointPoint(project,wire.b));
  }
  return validateProject(project);
}

export function benchmarkCases(designs=benchmarkDesigns()) {
  return designs.flatMap(({id,family,project,options})=>(family==='control'?[null]:seeds).map(seed=>({
    id:seed===null?id:`${id}/${seed}`,design:id,family,components:project.parts.length,seed,options,reference:project
  })));
}
