import { addPart, definition, emptyProject, validateProject } from './project.mjs';
import { pcbGeometry, tracePoints } from './pcb.mjs';
import { segments } from './copper.mjs';

const layers={front:'F',back:'B'};
const physicalLayer=value=>value==='F.Cu'?'front':value==='B.Cu'?'back':undefined;
const print=JSON.stringify;
const n=value=>Number(value.toFixed(5));
const xy=point=>`${n(point.x)} ${n(point.y)}`;
const at=point=>`(at ${xy(point)}${point.rotation?` ${n(-point.rotation)}`:''})`;
const rectangle=(x,y,w,h)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
const outline='(stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts")';
const polygon=points=>`(pts ${points.map(point=>`(xy ${xy(point)})`).join(' ')})`;

export function toKiCad(input) {
  const project=validateProject(input);
  const geometry=pcbGeometry(project,{zones:false});
  const rows=['(kicad_pcb (version 20240108) (generator ohmwork)', '  (general (thickness 1.6)) (paper "A4")',
    '  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (34 "B.Paste" user) (35 "F.Paste" user) (36 "B.SilkS" user "B.Silkscreen") (37 "F.SilkS" user "F.Silkscreen") (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user))',
    '  (setup (pad_to_mask_clearance 0)) (net 0 "")'];
  const nets=new Map(geometry.nets.filter(net=>net.pins.length).map((net,index)=>[net.id,index+1]));
  const netToken=name=>`(net ${nets.get(name)} ${print(name)})`;
  for(const name of nets.keys())rows.push(`  ${netToken(name)}`);
  rows.push(`  (gr_rect (start 0 0) (end ${geometry.width} ${geometry.height}) ${outline})`);
  for(const item of geometry.parts) {
    const layer=layers[item.side];
    const key=`Ohmwork:${item.part.type}`;
    const makeText=(type,text,y)=>`    (fp_text ${type} ${print(text)} (at 0 ${y}) (layer "${layer}.SilkS") (effects (font (size 1 1) (thickness 0.15))${item.side==='back'?' (justify mirror)':''}))`;
    rows.push(`  (footprint ${print(key)} (layer "${layer}.Cu") ${at(item)}`,makeText('reference',item.part.id,-1.6),makeText('value',definition(project,item.part.type).name,2.8));
    for(const pad of item.pins) {
      const kind=pad.drill?'thru_hole':'smd';
      const padLayers=pad.drill?'"*.Cu" "*.Mask"':`"${layer}.Cu" "${layer}.Paste" "${layer}.Mask"`;
      rows.push(`    (pad ${print(String(pad.index))} ${kind} circle ${at(pad.local)} (size ${pad.diameter} ${pad.diameter})${pad.drill?` (drill ${pad.drill})`:''} (layers ${padLayers}) ${netToken(pad.net)})`);
    }
    rows.push('  )');
  }
  for(const hole of project.pcb.holes)rows.push(`  (footprint "Ohmwork:MountingHole" (layer "F.Cu") ${at(hole)} (pad "" np_thru_hole circle (at 0 0) (size ${hole.diameter} ${hole.diameter}) (drill ${hole.diameter}) (layers "*.Cu" "*.Mask")))`);
  for(const trace of project.pcb.traces) {
    const points=tracePoints(geometry,trace);
    const net=nets.get(points[0]?.net);
    for(const [a,b] of segments(points))rows.push(`  (segment (start ${xy(a)}) (end ${xy(b)}) (width ${trace.width}) (layer "${layers[trace.layer]}.Cu") (net ${net}))`);
  }
  for(const via of geometry.vias)rows.push(`  (via ${at(via)} (size ${via.size}) (drill ${via.drill}) (layers "F.Cu" "B.Cu") (net ${nets.get(via.net)}))`);
  for(const zone of project.pcb.zones) {
    const net=geometry.points.get(zone.anchor)?.net;
    if(!nets.has(net))throw new Error('A copper zone needs a connected anchor with a PCB footprint');
    const layer=`${layers[zone.layer]}.Cu`;
    const box=rectangle(zone.x,zone.y,zone.width,zone.height);
    rows.push(`  (zone (net ${nets.get(net)}) (net_name ${print(net)}) (layer "${layer}") (hatch edge 0.5) (connect_pads (clearance ${geometry.rules.clearance})) (min_thickness 0.2) (fill yes (thermal_gap 0.3) (thermal_bridge_width 0.3)) (polygon ${polygon(box)}))`);
  }
  for(const label of project.pcb.silk)rows.push(`  (gr_text ${print(label.text)} ${at(label)} (layer "${layers[label.layer]}.SilkS") (effects (font (size ${label.size} ${label.size}) (thickness 0.15)) (justify left bottom${label.layer==='back'?' mirror':''})))`);
  rows.push(')','');
  return rows.join('\n');
}

function parse(source) {
  if(source.length>5_000_000)throw new Error('Import a KiCad PCB under 5 MB');
  const syntax=/\s+|#[^\n]*|\(|\)|"(?:[^"\\]|\\.)*"|[^\s()"]+/gy;
  const root=[],stack=[root];
  let offset=0;
  while(offset<source.length) {
    syntax.lastIndex=offset;
    const token=syntax.exec(source)?.[0];
    if(!token)throw new Error('Invalid KiCad s-expression');
    offset=syntax.lastIndex;
    if(/^\s|^#/.test(token))continue;
    if(token==='(') {
      if(stack.length>=80)throw new Error('KiCad expression is nested too deeply');
      const item=[];
      stack.at(-1).push(item);stack.push(item);
    } else if(token===')') {
      if(stack.length===1)throw new Error('Unbalanced KiCad parentheses');
      stack.pop();
    } else stack.at(-1).push(token.startsWith('"')?JSON.parse(token):token);
  }
  if(stack.length!==1||root.length!==1||root[0][0]!=='kicad_pcb')throw new Error('Expected a KiCad PCB document');
  return root[0];
}

const children=(record,key)=>record.filter(item=>Array.isArray(item)&&item[0]===key);
const child=(record,key)=>children(record,key)[0]??[];
const sizeOf=(record,key)=>Number(child(record,key)[1]);
const layerOf=record=>child(record,'layer')[1];
const pointAt=(record,key='at')=>{
  const [,x,y,angle=0]=child(record,key);
  return {x:Number(x),y:Number(y),rotation:-Number(angle)};
};
const bbox=points=>({x:Math.min(...points.map(p=>p.x)),y:Math.min(...points.map(p=>p.y)),width:Math.max(...points.map(p=>p.x))-Math.min(...points.map(p=>p.x)),height:Math.max(...points.map(p=>p.y))-Math.min(...points.map(p=>p.y))});
const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<.016;
const qualified=(text,prefix)=>{
  const word=text.replace(/[^A-Za-z0-9_-]/g,'_').slice(0,40);
  return /^[A-Za-z]/.test(word)?word:`${prefix}_${word}`;
};
const tag=value=>({x:Number(value[1]),y:Number(value[2])});

function rectangularBoundary(root) {
  const rectangles=children(root,'gr_rect').filter(item=>layerOf(item)==='Edge.Cuts');
  const lines=children(root,'gr_line').filter(item=>layerOf(item)==='Edge.Cuts');
  const other=root.some(item=>Array.isArray(item)&&['gr_arc','gr_poly','gr_curve','gr_circle'].includes(item[0])&&layerOf(item)==='Edge.Cuts');
  if(other)throw new Error('KiCad import supports rectangular outlines.');
  if(rectangles.length===1&&!lines.length)return bbox([pointAt(rectangles[0],'start'),pointAt(rectangles[0],'end')]);
  if(!rectangles.length&&lines.length===4) {
    const pairs=lines.map(line=>[pointAt(line,'start'),pointAt(line,'end')]);
    const shape=bbox(pairs.flat());
    if(pairs.every(([a,b])=>a.x===b.x||a.y===b.y)&&rectangle(shape.x,shape.y,shape.width,shape.height).every(point=>pairs.flat().filter(end=>near(point,end)).length===2))return shape;
  }
  throw new Error('KiCad board must have one rectangular Edge.Cuts outline');
}

function parsePads(footprint) {
  return children(footprint,'pad').map(pad=>{
    const point=pointAt(pad);
    const size=child(pad,'size');
    const drill=child(pad,'drill');
    if(drill[1]==='oval')throw new Error('KiCad import requires round drill holes');
    return {...point,number:pad[1],kind:pad[2],shape:pad[3],diameter:Math.max(Number(size[1]),Number(size[2])),drill:Number(drill[1]??0),net:child(pad,'net')[1]};
  });
}

export function fromKiCad(source,name='Imported KiCad board') {
  const root=parse(source.trim());
  const stack=child(root,'layers').filter(Array.isArray).filter(item=>/\.Cu$/.test(item[1]));
  if(stack.some(item=>!physicalLayer(item[1])))throw new Error('KiCad import supports two-layer boards');
  if(children(root,'arc').length)throw new Error('KiCad import supports straight track segments');
  const shape=rectangularBoundary(root);
  const project=emptyProject(name.slice(0,120));
  project.board=false;
  project.pcb.width=shape.width;project.pcb.height=shape.height;
  const relative=p=>({x:n(p.x-shape.x),y:n(p.y-shape.y)});
  const pinsByNet=new Map();
  const sites=[];
  const names=new Set();
  const refNames=new Set();
  const netLabels=new Map();
  for(const [,index,label] of children(root,'net')) {
    if(index==='0')continue;
    let key=qualified(label,'NET').toUpperCase();
    if(/^N\d+$/i.test(key))key=`K_${key}`;
    if(names.has(key))key=`${key}_${index}`;
    names.add(key);netLabels.set(index,key);
  }

  const usedTypes=new Map();
  for(const [i,record] of [...children(root,'footprint'),...children(root,'module')].entries()) {
    const pcb=pointAt(record);
    const side=physicalLayer(layerOf(record))??'front';
    const placement={...relative(pcb),rotation:((pcb.rotation%360)+360)%360,side};
    const angle=placement.rotation*Math.PI/180;
    const transform=p=>{
      const x=side==='back'?-p.x:p.x;
      return {x:n(placement.x+x*Math.cos(angle)-p.y*Math.sin(angle)),y:n(placement.y+x*Math.sin(angle)+p.y*Math.cos(angle))};
    };
    const pads=parsePads(record);
    for(const pad of pads.filter(pad=>pad.kind==='np_thru_hole'))project.pcb.holes.push({...transform(pad),diameter:pad.drill});
    const physical=pads.filter(pad=>pad.kind!=='np_thru_hole');
    if(!physical.length)continue;
    if(physical.some(pad=>!['smd','thru_hole','connect'].includes(pad.kind)))throw new Error(`Unsupported pad type in KiCad footprint ${record[1]}`);
    const builtin=record[1].startsWith('Ohmwork:')?record[1].slice('Ohmwork:'.length):null;
    let type=builtin&&definition(project,builtin)?.pins.length===physical.length?builtin:null;
    let itemList=physical;
    if(type) {
      const pins=definition(project,type).pins;
      const sorted=pins.map((pin,i)=>physical.find(item=>item.number===String(pin.number??i+1)));
      if(sorted.every(Boolean))itemList=sorted;
      else type=null;
    }
    if(!type) {
      const pinKey=`${record[1]}:${physical.map(pad=>pad.number).join(',')}`;
      type=usedTypes.get(pinKey);
      if(!type) {
        type=`kicad_${i+1}`;
        const pins=physical.map((pad,index)=>({id:`p${index+1}`,name:`Pad ${pad.number||index+1}`,number:index+1,x:(index%10)*19-85.5,y:index<10?-28.5:28.5}));
        project.custom[type]={name:record[1].split(':').at(-1).slice(0,70)||'Imported footprint',prefix:'U',model:'visual',pins};
        usedTypes.set(pinKey,type);
      }
    }
    const reference=children(record,'property').find(item=>item[1]==='Reference')?.[2]??children(record,'fp_text').find(item=>item[1]==='reference')?.[2]??`U${i+1}`;
    let id=qualified(reference,'IC');
    if(refNames.has(id))id=`${id}_${i+1}`;
    refNames.add(id);
    const part=addPart(project,type,180+((i%6)*130),138+Math.floor(i/6)*110);
    part.id=id;
    const model=definition(project,type);
    project.pcb.placement[id]={...placement,footprint:model.footprint??'Imported',pads:itemList.map(({x,y,diameter,drill})=>({x,y,diameter,drill}))};
    itemList.forEach((pad,index)=>{
      const terminal=`${id}.${model.pins[index].id}`;
      const net=pad.net??'0';
      if(net!=='0') {
        if(!pinsByNet.has(net))pinsByNet.set(net,terminal);
        if(!netLabels.has(net))netLabels.set(net,`KICAD_${net}`);
        project.labels.push({name:netLabels.get(net),pin:terminal});
      }
      sites.push({name:terminal,point:transform(pad),net,layers:pad.drill?['front','back']:[side]});
    });
  }

  function requireAnchor(net) {
    const anchor=pinsByNet.get(net);
    if(!anchor)throw new Error('KiCad copper uses a net with no component pad');
    return anchor;
  }

  for(const via of children(root,'via')) {
    const point=relative(pointAt(via)), net=child(via,'net')[1],id=`V${project.pcb.vias.length+1}`;
    const layer=child(via,'layers');
    if(layer.length!==3||layer[1]!=='F.Cu'||layer[2]!=='B.Cu')throw new Error('KiCad import supports through vias between front and back copper');
    project.pcb.vias.push({...point,id,anchor:requireAnchor(net),size:sizeOf(via,'size'),drill:sizeOf(via,'drill')});
    sites.push({name:`~${id}`,point,net,layers:['front','back']});
  }

  const endpoint=(point,net,layer)=>{
    const present=sites.find(item=>item.net===net&&item.layers.includes(layer)&&near(item.point,point));
    if(present)return present.name;
    const id=`J${project.pcb.nodes.length+1}`;
    project.pcb.nodes.push({...point,id,anchor:requireAnchor(net),layer});
    sites.push({name:`~${id}`,point,net,layers:[layer]});
    return `~${id}`;
  };
  for(const segment of children(root,'segment')) {
    const net=child(segment,'net')[1],layer=physicalLayer(layerOf(segment));
    if(!layer)throw new Error('KiCad track is on an unsupported layer');
    const a=endpoint(relative(pointAt(segment,'start')),net,layer),b=endpoint(relative(pointAt(segment,'end')),net,layer);
    if(a!==b)project.pcb.traces.push({a,b,layer,width:sizeOf(segment,'width'),points:[]});
  }
  for(const zone of children(root,'zone')) {
    const layer=physicalLayer(layerOf(zone));
    const points=child(child(zone,'polygon'),'pts').slice(1).map(tag).map(relative);
    const bounds=bbox(points);
    if(!layer||points.length!==4||!rectangle(bounds.x,bounds.y,bounds.width,bounds.height).every(corner=>points.some(point=>near(corner,point))))throw new Error('KiCad import supports one rectangular outline per copper zone');
    project.pcb.zones.push({...bounds,anchor:requireAnchor(child(zone,'net')[1]),layer});
  }
  for(const text of children(root,'gr_text')) {
    const layer=layerOf(text)==='F.SilkS'?'front':layerOf(text)==='B.SilkS'?'back':null;
    const line=text[1]?.replace(/[^a-z0-9 ./:_+\-]/gi,' ').trim().slice(0,48);
    const position=relative(pointAt(text));
    if(layer&&line&&position.x>=0&&position.y>=0&&position.x<=shape.width&&position.y<=shape.height)project.pcb.silk.push({...position,text:line,size:Number(child(child(child(text,'effects'),'font'),'size')[1]??1),layer});
  }
  return validateProject(project);
}
