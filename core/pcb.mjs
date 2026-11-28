import { smdFootprints } from './catalog.mjs';
import { buildNets, defaultPcbRules, definition, footprintPads, validateProject } from './project.mjs';
import { distance, inside, pointSegment, pourCopper, segmentGap, segments } from './copper.mjs';
import { silkStrokes } from './silkscreen.mjs';

export const copperLayers=['front','back'];
const round=(value,precision=1000)=>Math.round(value*precision)/precision;
const normalRules=project=>({...defaultPcbRules,...project.pcb.rules});
const sharesLayer=(a,b)=>a.layers.some(layer=>b.layers.includes(layer));
const turn=(x,y,angle)=>({x:x*Math.cos(angle)-y*Math.sin(angle),y:x*Math.sin(angle)+y*Math.cos(angle)});

function footprintBody(footprint,pins,part,side) {
  const xs=pins.map(pad=>pad.x),ys=pins.map(pad=>pad.y);
  const smd=smdFootprints.has(footprint);
  let margin=smd ? .18 : 1.0;
  if(footprint.startsWith('DIP')||footprint.includes('Socket')||footprint.includes('Display'))margin=1.35;
  if(footprint.startsWith('TO-220'))margin=1.95;
  return {part,side,x0:Math.min(...xs)-margin,y0:Math.min(...ys)-margin,x1:Math.max(...xs)+margin,y1:Math.max(...ys)+margin};
}

export function pcbGeometry(project,{zones=true}={}) {
  const {width,height,placement,traces,holes}=project.pcb;
  const rules=normalRules(project);
  const topology=buildNets(project);
  const pads=new Map();
  const parts=project.parts.flatMap((part,index)=>{
    const model=definition(project,part.type);
    const record=Object.hasOwn(placement,part.id)?placement[part.id]:{x:6+(index%4)*Math.max(11,(width-18)/4),y:8+Math.floor(index/4)*10,rotation:0};
    const footprint=record.footprint??model.footprint;
    const sites=record.pads??footprintPads(model,footprint);
    if(!sites)return [];
    const side=record.side??'front';
    const defaultSMDSizes={ 'SMD 0603':.87,'SMD 0805':1.12,'SOT-23':1.1,'SOIC-8':.85 };
    const defaultSmd=defaultSMDSizes[footprint];
    const pins=model.pins.map((pin,i)=>{
      const point=sites[i];
      const drill=point.drill??(defaultSmd?0:rules.drill);
      const diameter=point.diameter??defaultSmd??rules.padDiameter;
      const offset=turn(side==='back'?-point.x:point.x,point.y,(record.rotation??0)*Math.PI/180);
      const name=`${part.id}.${pin.id}`;
      const pad={name,index:pin.number??i+1,x:round(record.x+offset.x),y:round(record.y+offset.y),net:topology.pinNet.get(name).id,anchor:name,drill,diameter,radius:diameter/2,layers:drill?copperLayers:[side],local:point};
      pads.set(name,pad);
      return pad;
    });
    return [{part,x:record.x,y:record.y,rotation:record.rotation,side,footprint,pins,body:footprintBody(footprint,pins,part.id,side)}];
  });
  const points=new Map(pads);
  const vias=(project.pcb.vias??[]).map(via=>({ ...via,name:`~${via.id}`,net:topology.pinNet.get(via.anchor)?.id,radius:via.size/2,diameter:via.size,layers:copperLayers,via:true }));
  for(const record of vias)points.set(record.name,record);
  for(const node of project.pcb.nodes??[]) {
    const name=`~${node.id}`;
    points.set(name,{...node,name,net:topology.pinNet.get(node.anchor)?.id,layers:[node.layer],radius:0,junction:true});
  }
  const geometry={width,height,rules,pads,points,parts,vias,nets:topology.nets,zones:[]};
  if(zones) {
    const budget={remaining:20000000};
    for(const zone of project.pcb.zones??[])geometry.zones.push(pourCopper(geometry,zone,traces,holes,geometry.zones,budget));
  }
  return geometry;
}

export function tracePoints(geometry,trace) {
  const a=geometry.points.get(trace.a),b=geometry.points.get(trace.b);
  return a&&b?[a,...trace.points,b]:[];
}

function traceIssue(geometry,trace,traces,holes) {
  const path=tracePoints(geometry,trace);
  if(!path.length)return 'Trace references a component without a footprint.';
  const first=path[0],last=path.at(-1);
  const label=`Trace ${trace.a} → ${trace.b}`;
  if(first.net!==last.net)return `${label} would short different nets.`;
  if(!first.layers.includes(trace.layer)||!last.layers.includes(trace.layer))return `${label} needs a via to reach the selected layer.`;
  if(path.some(point=>!inside(point,geometry,geometry.rules.edge+trace.width/2)))return `${label} violates edge clearance.`;
  const copper=[...geometry.pads.values(),...geometry.vias];
  const margin=geometry.rules.clearance;
  for(const [a,b] of segments(path)) {
    for(const pad of copper)if(pad.net!==first.net&&pad.layers.includes(trace.layer)&&pointSegment(pad,a,b)<pad.radius+trace.width/2+margin-1e-8)return `${label} is too close to ${pad.name}.`;
    for(const hole of holes)if(pointSegment(hole,a,b)<hole.diameter/2+trace.width/2+margin)return `${label} is too close to a mounting hole.`;
    for(const other of traces) {
      if(other.layer!==trace.layer||geometry.points.get(other.a)?.net===first.net)continue;
      for(const [c,d] of segments(tracePoints(geometry,other)))if(segmentGap(a,b,c,d)<(trace.width+other.width)/2+margin-1e-8)return `${label} is too close to trace ${other.a} → ${other.b}.`;
    }
  }
  return '';
}

export function unrouted(geometry,traces) {
  const paths=[];
  for(const net of geometry.nets) {
    const pins=net.pins.map(pin=>geometry.pads.get(pin)).filter(Boolean);
    if(pins.length<2)continue;
    const identity=[...geometry.points.values()].filter(point=>point.net===net.id);
    const parents=new Map(identity.map(pin=>[pin.name,pin.name]));
    const root=pin=>{
      let node=pin;
      while(parents.get(node)!==node)node=parents.get(node);
      let current=pin;
      while(current!==node){const next=parents.get(current);parents.set(current,node);current=next;}
      return node;
    };
    const join=(a,b)=>{if(parents.has(a)&&parents.has(b))parents.set(root(a),root(b));};
    for(const trace of traces)join(trace.a,trace.b);
    for(const pour of geometry.zones.filter(pour=>pour.net===net.id))for(const group of pour.connected)for(const pin of group.slice(1))join(group[0],pin);
    const groups=new Map();
    for(const pin of pins) {
      const key=root(pin.name);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(pin);
    }
    let newest=groups.keys().next().value;
    const candidates=new Map();
    while(groups.size>1) {
      const active=groups.get(newest);
      groups.delete(newest);
      candidates.delete(newest);
      for(const [key,others] of groups) {
        let closest=candidates.get(key);
        for(const a of active)for(const b of others) {
          const gap=distance(a,b);
          if(!closest||gap<closest.gap)closest={a,b,gap};
        }
        candidates.set(key,closest);
      }
      const [key,pair]=[...candidates].reduce((a,b)=>b[1].gap<a[1].gap?b:a);
      newest=key;
      paths.push({a:pair.a,b:pair.b});
    }
  }
  return paths;
}

export function drc(input) {
  const project=validateProject(input);
  const geometry=pcbGeometry(project);
  const {traces,holes}=project.pcb;
  const {clearance,edge}=geometry.rules;
  const pads=[...geometry.pads.values(),...geometry.vias];
  const errors=[];
  for(const part of project.parts)if(part.type!=='ground'&&!geometry.parts.some(item=>item.part.id===part.id))errors.push(`${part.id} (${definition(project,part.type).name}) needs a footprint.`);
  for(let i=0;i<pads.length;i++) {
    const a=pads[i];
    if(!inside(a,geometry,a.radius+edge))errors.push(`${a.name} violates board edge clearance.`);
    for(const b of pads.slice(i+1))if(sharesLayer(a,b)&&distance(a,b)<a.radius+b.radius+(a.net===b.net?0:clearance)-1e-8)errors.push(`Pads ${a.name} and ${b.name} are too close.`);
    for(const hole of holes)if(distance(a,hole)<hole.diameter/2+a.radius+clearance)errors.push(`${a.name} is too close to a mounting hole.`);
  }
  for(const [i,hole] of holes.entries()) {
    if(!inside(hole,geometry,edge+hole.diameter/2))errors.push('A mounting hole violates edge clearance.');
    if(holes.slice(i+1).some(other=>distance(hole,other)<(hole.diameter+other.diameter)/2+clearance))errors.push('Mounting holes overlap or violate clearance.');
  }
  const bodies=geometry.parts.map(item=>item.body);
  for(const [i,a] of bodies.entries())for(const b of bodies.slice(i+1))if(a.side===b.side&&a.x0<b.x1&&a.x1>b.x0&&a.y0<b.y1&&a.y1>b.y0)errors.push(`Component bodies ${a.part} and ${b.part} overlap on ${a.side} side.`);
  traces.forEach((trace,i)=>{const warning=traceIssue(geometry,trace,traces.filter((_,j)=>j!==i),holes);if(warning)errors.push(warning);});
  for(const pour of geometry.zones) {
    if(pour.limited)errors.push(`Copper pour on ${pour.zone.layer} exceeds the fill complexity budget. Reduce the zone size or routing complexity.`);
    else if(!pour.rects.length)errors.push(`Copper pour on ${pour.zone.layer} has no connected copper for ${pour.net??pour.zone.anchor}.`);
  }
  const remaining=unrouted(geometry,traces);
  for(const {a,b} of remaining)errors.push(`Unrouted ${a.net}: ${a.name} → ${b.name}.`);
  return {errors:[...new Set(errors)],routed:traces.length,unrouted:remaining.length,pads:geometry.pads.size,...(geometry.vias.length?{vias:geometry.vias.length}:{})};
}

export function addTrace(project,a,b,layer='front',points=[],width=normalRules(project).traceWidth) {
  const trace={a,b,layer,width,points};
  const geometry=pcbGeometry(project,{zones:false});
  if(a===b||project.pcb.traces.some(item=>item.layer===layer&&((item.a===a&&item.b===b)||(item.a===b&&item.b===a))))throw new Error('These pads are already connected by a trace on this layer');
  const problem=traceIssue(geometry,trace,project.pcb.traces,project.pcb.holes);
  if(problem)throw new Error(problem);
  project.pcb.traces.push(trace);
  return trace;
}

export function placeVia(project,endpoint,point) {
  const geometry=pcbGeometry(project,{zones:false});
  const start=geometry.points.get(endpoint);
  if(!start)throw new Error('Select a connected pad to assign the via net');
  const {rules}=geometry;
  const via={id:'',anchor:start.anchor,x:round(point.x),y:round(point.y),size:rules.viaDiameter,drill:rules.viaDrill};
  if(!inside(via,geometry,rules.edge+via.size/2))throw new Error('Via violates board edge clearance');
  const other=[...geometry.pads.values(),...geometry.vias];
  for (const pad of other)if(distance(via,pad)<via.size/2+pad.radius+(pad.net===start.net?0:rules.clearance))throw new Error(`Via is too close to ${pad.name}`);
  for (const hole of project.pcb.holes)if(distance(via,hole)<(via.size+hole.diameter)/2+rules.clearance)throw new Error('Via is too close to a mounting hole');
  for(const trace of project.pcb.traces)if(geometry.points.get(trace.a)?.net!==start.net&&segments(tracePoints(geometry,trace)).some(([a,b])=>pointSegment(via,a,b)<via.size/2+trace.width/2+rules.clearance))throw new Error('Via is too close to an existing track');
  let index=1;
  while(geometry.points.has(`~V${index}`))index++;
  via.id=`V${index}`;
  project.pcb.vias.push(via);
  return `~${via.id}`;
}

export function routeVia(project,start,point,layer,points=[]) {
  const via=placeVia(project,start,point);
  try {addTrace(project,start,via,layer,points);}
  catch(error){project.pcb.vias.pop();throw error;}
  return via;
}

export function autoRoute(project) {
  let geometry=pcbGeometry(project);
  const missing=unrouted(geometry,project.pcb.traces);
  let added=0;
  for(const {a,b} of missing) {
    const routes=[[],[{x:a.x,y:b.y}],[{x:b.x,y:a.y}]];
    for(const delta of [0,2,-2,4,-4,8,-8,13,-13]) {
      const x=round((a.x+b.x)/2+delta),y=round((a.y+b.y)/2+delta);
      routes.push([{x,y:a.y},{x,y:b.y}],[{x:a.x,y},{x:b.x,y}]);
    }
    const candidates=routes.map(route=>route.filter((point,index)=>distance(point,route[index-1]??a)>1e-6&&distance(point,b)>1e-6));
    const layers=a.layers.filter(layer=>b.layers.includes(layer));
    const trace=candidates.flatMap(points=>layers.map(layer=>({a:a.name,b:b.name,layer,width:geometry.rules.traceWidth,points}))).find(candidate=>!traceIssue(geometry,candidate,project.pcb.traces,project.pcb.holes));
    if(trace){project.pcb.traces.push(trace);added++;continue;}
    if(layers.length)continue;
    for(const delta of [0,2,-2,4,-4,6,-6]) {
      const before=[project.pcb.traces.length,project.pcb.vias.length];
      try {
        const via=routeVia(project,a.name,{x:(a.x+b.x)/2,y:(a.y+b.y)/2+delta},a.layers[0]);
        addTrace(project,via,b.name,b.layers[0]);
        geometry=pcbGeometry(project,{zones:false});
        added+=2;
        break;
      } catch {project.pcb.traces.length=before[0];project.pcb.vias.length=before[1];}
    }
  }
  return {added,unrouted:unrouted(pcbGeometry(project),project.pcb.traces).length};
}

function silkPaths(geometry,project,layer) {
  const labels=[...project.pcb.silk.filter(label=>label.layer===layer),...geometry.parts.filter(item=>item.side===layer).map(item=>({text:item.part.id,x:item.body.x0,y:item.body.y0-.45,size:1,layer}))];
  const pads=[...geometry.pads.values()].filter(pad=>pad.layers.includes(layer));
  return labels.flatMap(label=>silkStrokes(label)).filter(([a,b])=>inside(a,geometry,.15)&&inside(b,geometry,.15)&&!pads.some(pad=>pointSegment(pad,a,b)<pad.radius+.22)&&!project.pcb.holes.some(hole=>pointSegment(hole,a,b)<hole.diameter/2+.2));
}

export function gerbers(project) {
  const report=drc(project);
  if(!report.pads)throw new Error('Place at least one footprint before exporting fabrication files.');
  if(report.errors.length)throw new Error(`Fix the PCB checks before export. ${report.errors[0]}`);
  project=validateProject(project);
  const geometry=pcbGeometry(project);
  const xy=point=>`X${Math.round(point.x*1e6)}Y${Math.round((geometry.height-point.y)*1e6)}`;
  const head='G04 Ohmwork artwork*\n%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n';
  const draw=points=>`${xy(points[0])}D02*\n${points.slice(1).map(point=>`${xy(point)}D01*\n`).join('')}`;
  const box=rect=>[{x:rect.x,y:rect.y},{x:rect.x+rect.width,y:rect.y},{x:rect.x+rect.width,y:rect.y+rect.height},{x:rect.x,y:rect.y+rect.height},{x:rect.x,y:rect.y}];
  const raw={};
  for(const [layer,prefix] of [['front','F'],['back','B']]) {
    const traces=project.pcb.traces.filter(trace=>trace.layer===layer);
    const copper=[...geometry.pads.values(),...geometry.vias].filter(pad=>pad.layers.includes(layer));
    const diameters=[...new Set([.1,...copper.map(pad=>pad.diameter),...traces.map(trace=>trace.width)])];
    const defs=diameters.map((diameter,index)=>`%ADD${10+index}C,${round(diameter,10000)}*%\n`).join('');
    const choose=diameter=>`D${10+diameters.indexOf(diameter)}*\n`;
    const regions=geometry.zones.filter(pour=>pour.zone.layer===layer).flatMap(pour=>pour.rects).map(rect=>`G36*\n${draw(box(rect))}G37*\n`).join('');
    const flashes=copper.map(pad=>`${choose(pad.diameter)}${xy(pad)}D03*\n`).join('');
    raw[`${prefix}_Cu.gbr`]=`${head}${defs}D10*\n${regions}${flashes}${traces.map(trace=>choose(trace.width)+draw(tracePoints(geometry,trace))).join('')}M02*\n`;
    const exposed=[...geometry.pads.values()].filter(pad=>pad.layers.includes(layer));
    const masks=[...new Set(exposed.map(pad=>pad.diameter))];
    const maskDefs=(masks.length?masks:[1.7]).map((diameter,index)=>`%ADD${10+index}C,${round(diameter+.2,10000)}*%\n`).join('');
    raw[`${prefix}_Mask.gbr`]=`${head}${maskDefs}${exposed.map(pad=>`D${10+masks.indexOf(pad.diameter)}*\n${xy(pad)}D03*\n`).join('')}M02*\n`;
    raw[`${prefix}_Silk.gbr`]=`${head}%ADD10C,0.15*%\nD10*\n${silkPaths(geometry,project,layer).map(draw).join('')}M02*\n`;
  }
  raw['Edge_Cuts.gbr']=`${head}%ADD10C,0.10*%\nD10*\n${draw(box({x:0,y:0,width:geometry.width,height:geometry.height}))}M02*\n`;
  function drill(points) {
    const diameters=[...new Set(points.map(point=>point.diameter))];
    const tool=index=>`T${String(index+1).padStart(2,'0')}`;
    const position=point=>`X${point.x.toFixed(4)}Y${(geometry.height-point.y).toFixed(4)}`;
    return `M48\nMETRIC\nG90\n${diameters.map((diameter,index)=>`${tool(index)}C${diameter.toFixed(3)}\n`).join('')}%\n${diameters.map((diameter,index)=>`${tool(index)}\n${points.filter(point=>point.diameter===diameter).map(position).join('\n')}\n`).join('')}M30\n`;
  }
  const plated=[...geometry.pads.values(),...geometry.vias].filter(pad=>pad.drill).map(pad=>({...pad,diameter:pad.drill}));
  if(plated.length)raw['PTH.drl']=drill(plated);
  if(project.pcb.holes.length)raw['NPTH.drl']=drill(project.pcb.holes);
  return raw;
}
