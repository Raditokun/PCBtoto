import { catalog } from './catalog.mjs';
import { boardIndex, boardLocal, boardPoint, closestHole, rotatePoint } from './prototyping.mjs';
import { buildNets, definition, pinPoint, validateProject } from './project.mjs';

const supportedBoards=new Set(['legacy','bb170','bb400','bb830']);
const exactFit=.01;
const seatingTolerance=3.25; // Match the tolerance used by buildNets for existing layouts.
const quarterTurns=Object.freeze([0,90,180,270]);
const twoPinTypes=new Set(['resistor','resistor_025w','resistor_1w','inductor','capacitor','electrolytic','ceramic','film',
  'led','led_3mm','led_5mm','diode','diode_1n4148','zener','button']);
const shapes=new Map([
  ['capacitor',[-15,-23,15,17]],['electrolytic',[-15,-46,15,-6]],['ceramic',[-13,-26,13,0]],['film',[-21,-28,21,0]],
  ['led',[-17,-18,17,10]],['button',[-25,-13,25,19]],['switch',[-25,-13,25,19]],['arduino',[-75,-37,71,40]]
]);

function rectangle([left,top,right,bottom],transform) {
  // All legal rotations are multiples of 90°, so two opposite corners suffice.
  const a=transform(left,top),b=transform(right,bottom);
  return {left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),right:Math.max(a.x,b.x),bottom:Math.max(a.y,b.y)};
}

function bodyShape(part,model) {
  const type=model.primitive??part.type;
  const px=Math.max(...model.pins.map(pin=>Math.abs(pin.x)));
  const py=Math.max(...model.pins.map(pin=>Math.abs(pin.y)));
  if(model.appearance) {
    const {width,height}=model.appearance;
    return [-width/2,-height/2,width/2,height/2];
  }
  if(shapes.has(part.type))return shapes.get(part.type);
  if(shapes.has(type))return shapes.get(type);
  if(type==='resistor'||type==='inductor'||type==='diode'||type==='zener') {
    const halfWidth=(type==='resistor'||type==='inductor'?28:22)*px/38;
    return [-halfWidth,-12,halfWidth,12];
  }
  if(model.package?.startsWith('PDIP-')&&model.pins.every(pin=>Math.abs(pin.y)===28.5))return [-px-8,-22,px+8,22];
  // Include the pin envelope for unsupported artwork to keep moves away from ambiguous bodies.
  const width=Math.max(31,px+5),height=Math.max(28,py+5);
  return [-width,-height,width,height];
}

function add(map,key,value) {
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(value);
}

function occupiedId(occupant) {
  return occupant.kind==='pin'?occupant.endpoint:'jumper:'+occupant.wire;
}

const intersects=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>exactFit&&
  Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>exactFit;

function fitsOn(board,body) {
  const local=rectangle([body.left,body.top,body.right,body.bottom],(x,y)=>boardLocal(board.layout,x,y));
  return local.left>=-exactFit&&local.top>=-exactFit&&local.right<=board.layout.width+exactFit&&local.bottom<=board.layout.height+exactFit;
}

function validDip(part,layout,pins) {
  if((part.rotation-layout.rotation)%180!==0||pins.some(pin=>pin.hole.row!=='E'&&pin.hole.row!=='F'))return false;
  const columns=new Map();
  for(const {hole} of pins)add(columns,hole.column,hole.row);
  return [...columns.values()].every(rows=>rows.length===2&&rows.includes('E')&&rows.includes('F'));
}

function buildPhysicalModel(project) {
  const geometry=boardIndex(project),topology=buildNets(project);
  const boards=new Map();
  for(const layout of geometry.layouts) {
    const strips=new Map();
    let upper,lower;
    for(const hole of layout.holes) {
      const rail=hole.row.length===2;
      if(!strips.has(hole.strip))strips.set(hole.strip,{id:hole.strip,kind:rail?'rail':'terminal',holes:[]});
      strips.get(hole.strip).holes.push(hole);
      if(hole.row==='E')upper=boardLocal(layout,hole.x,hole.y).y;
      if(hole.row==='F')lower=boardLocal(layout,hole.x,hole.y).y;
    }
    const supported=supportedBoards.has(layout.type);
    const boundary=rectangle([0,0,layout.width,layout.height],(x,y)=>boardPoint(layout,x,y));
    boards.set(layout.id,{layout,supported,strips,boundary,gap:supported?{upper,lower}:null});
  }

  const occupants=new Map(),parts=new Map();
  for(const part of project.parts) {
    const model=definition(project,part.type);
    const supportedDip=Object.hasOwn(catalog,part.type)&&/^DIP-(8|14|16|20)$/.test(model.footprint??'')&&model.package===`P${model.footprint}`&&
      model.pins.length===Number(model.footprint.slice(4))&&model.pins.every(pin=>Math.abs(pin.y)===28.5);
    const footprint=supportedDip?'dip':twoPinTypes.has(part.type)&&model.pins.length===2?'two-pin':null;
    const body=rectangle(bodyShape(part,model),(x,y)=>{
      const p=rotatePoint(x,y,part.rotation);
      return {x:part.x+p.x,y:part.y+p.y};
    });
    const pins=model.pins.map(pin=>{
      const endpoint=`${part.id}.${pin.id}`,point=pinPoint(part,pin);
      const hole=geometry.points.get(topology.touching.get(endpoint));
      const ambiguous=Boolean(hole&&geometry.layouts.some(layout=>layout.id!==hole.board&&
        closestHole(geometry,point,seatingTolerance,layout.id)));
      if(hole)add(occupants,hole.id,{kind:'pin',endpoint});
      return {endpoint,point,hole,ambiguous,number:pin.number,offset:{x:pin.x,y:pin.y}};
    });
    const firstHole=pins[0]?.hole;
    const board=firstHole&&boards.get(firstHole.board);
    const seats=pins.filter(pin=>pin.hole);
    const fullySeated=Boolean(board&&seats.length===pins.length&&seats.every(pin=>pin.hole.board===firstHole.board)&&
      new Set(seats.map(pin=>pin.hole.id)).size===pins.length);
    let fit='supported';
    if(!seats.length)fit='external';
    else if(seats.some(pin=>pin.ambiguous))fit='ambiguous-seating';
    else if(!fullySeated)fit='partial-seating';
    else if(!board.supported)fit='unsupported-board';
    else if(!footprint)fit='unsupported-footprint';
    else if(seats.some(pin=>pin.hole.row.length===2))fit='rail-seating';
    else if(!fitsOn(board,body))fit='board-boundary';
    else if(supportedDip&&!validDip(part,board.layout,pins))fit='dip-gap';
    const orientations=fit!=='supported'?[]:supportedDip?[board.layout.rotation,(board.layout.rotation+180)%360]:quarterTurns;
    parts.set(part.id,{part,board:fullySeated?board.layout.id:null,footprint,
      package:model.package??model.footprint,body,pins,orientations,fit,movable:fit==='supported'&&!part.locked});
  }
  for(const wire of project.wires) {
    for(const endpoint of [wire.a,wire.b]) {
      if(geometry.points.has(endpoint))add(occupants,endpoint,{kind:'jumper',wire:wire.id,endpoint,solder:wire.kind==='solder'});
    }
  }
  const collisions=new Map();
  const ordered=[...parts.values()];
  for(const [i,a] of ordered.entries())for(let j=0;j<i;j++) {
    const b=ordered[j];
    if(intersects(a.body,b.body)) {
      const ids=[a.part.id,b.part.id].sort();
      collisions.set(ids.join('|'),ids);
    }
  }
  let occupiedArea=0;
  for(const board of boards.values()) {
    if(!board.supported)continue;
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    const include=(x0,y0,x1,y1)=>{
      left=Math.min(left,x0);top=Math.min(top,y0);right=Math.max(right,x1);bottom=Math.max(bottom,y1);
    };
    for(const {x,y,id} of board.layout.holes)if(occupants.has(id))include(x-3,y-3,x+3,y+3);
    for(const {body,board:id} of parts.values())if(id===board.layout.id)include(body.left,body.top,body.right,body.bottom);
    const {boundary}=board;
    occupiedArea+=Math.max(0,Math.min(right,boundary.right)-Math.max(left,boundary.left))*
      Math.max(0,Math.min(bottom,boundary.bottom)-Math.max(top,boundary.top));
  }
  const model={boards,parts,holes:geometry.points,holeIndex:geometry,occupants,collisions,topology,metrics:{occupiedArea,
    componentCollisions:collisions.size,occupiedHoles:occupants.size,jumperCount:project.wires.filter(wire=>wire.kind!=='solder').length}};
  model.fixedJumpers=protectedWires(project,model);
  model.anchors=new Set(projectAnchors(project,model));
  return model;
}

export function inspectPhysicalPlacement(input) {
  const project=validateProject(input),model=buildPhysicalModel(project);
  // The legacy layout uses shared hole records. Keep them private to the board geometry module.
  return project.board?structuredClone(model):model;
}

function equalData(a,b,except=[]) {
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const aKeys=Object.keys(a).filter(key=>!except.includes(key)),bKeys=Object.keys(b).filter(key=>!except.includes(key));
  return aKeys.length===bKeys.length&&aKeys.every(key=>Object.hasOwn(b,key)&&equalData(a[key],b[key]));
}

function boardOfEndpoint(model,endpoint) {
  const hole=model.holes.get(endpoint);
  if(hole)return model.boards.get(hole.board).supported?hole.board:null;
  const part=model.parts.get(endpoint.split('.')[0]);
  return part?.movable?part.board:null;
}

function protectedWires(project,model) {
  return new Map(project.wires.filter(wire=>{
    const a=boardOfEndpoint(model,wire.a),b=boardOfEndpoint(model,wire.b);
    return wire.kind==='solder'||a===null||a!==b||!model.topology.pinNet.get(wire.a).pins.length||
      Object.keys(wire).some(key=>!['a','b','id','kind','color','points'].includes(key));
  }).map(wire=>[wire.id,wire]));
}

function verifyConnectivity(original,baseline,proposal,addIssue) {
  const before=baseline.topology,after=proposal.topology;
  const forward=new Map(),reverse=new Map();
  for(const endpoint of baseline.anchors) {
    const oldNet=before.pinNet.get(endpoint),newNet=after.pinNet.get(endpoint);
    if(!newNet)return addIssue('missing-anchor',endpoint);
    if(forward.has(oldNet)&&forward.get(oldNet)!==newNet)return addIssue('net-open',endpoint);
    if(reverse.has(newNet)&&reverse.get(newNet)!==oldNet)return addIssue('net-short',endpoint);
    forward.set(oldNet,newNet);
    reverse.set(newNet,oldNet);
  }
  if(before.referencePin!==after.referencePin||before.explicitGround!==after.explicitGround)addIssue('ground-reference-changed');
  for(const {kind,target} of original.assertions) {
    if(kind!=='net'||!/^N\d+$/i.test(target))continue;
    const id=target.toUpperCase();
    const a=before.nets.find(net=>net.id===id),b=after.nets.find(net=>net.id===id);
    if(a?forward.get(a)!==b:Boolean(b))addIssue('assertion-net-changed',target);
  }
}

function* projectAnchors(project,model) {
  for(const part of model.parts.values())for(const pin of part.pins)yield pin.endpoint;
  for(const {id} of project.junctions)yield '&'+id;
  for(const board of model.boards.values())for(const strip of board.strips.values()) {
    if(strip.kind==='rail')yield strip.holes[0].id;
  }
  for(const {pin} of [...project.labels,...project.ports])yield pin;
  for(const {a,b} of project.probes) { yield a;if(b)yield b; }
  for(const {kind,target} of project.assertions)if(kind==='pin')yield target;
  for(const {a,b} of model.fixedJumpers.values()) { yield a;yield b; }
}

function verifyOccupancy(previous,next,moved,addIssue) {
  const parts=[...next.parts.values()];
  for(const [id,occupants] of next.occupants) {
    const oldOccupants=new Set((previous.occupants.get(id)??[]).map(occupiedId));
    const added=occupants.filter(occupant=>!oldOccupants.has(occupiedId(occupant)));
    if(occupants.length>1&&added.length)addIssue('hole-conflict',id);
    if(!added.length&&!moved.size)continue;
    const {x,y}=next.holes.get(id);
    for(const {body,part} of parts) {
      const affected=moved.has(part.id)?occupants:added;
      if(x<=body.left+exactFit||x>=body.right-exactFit||y<=body.top+exactFit||y>=body.bottom-exactFit)continue;
      if(affected.some(occupant=>occupant.kind==='jumper'||!occupant.endpoint.startsWith(part.id+'.'))) {
        addIssue('blocked-hole',`${part.id}|${id}`);
      }
    }
  }
}

function comparePhysicalPlacement(original,candidate,originalModel) {
  const issues=[];
  const addIssue=(code,subject)=>issues.push({code,...(subject===undefined?{}:{subject})});
  let proposed;
  try { proposed=validateProject(candidate); }
  catch(error) { return {valid:false,equivalent:false,issues:[{code:'invalid-project',subject:error.message}]}; }
  if(!equalData(original,proposed,['parts','wires'])) {
    return {valid:false,equivalent:false,issues:[{code:'project-metadata-changed'}]};
  }
  const pose=['x','y','rotation'];
  if(original.parts.length!==proposed.parts.length||original.parts.some((part,i)=>!equalData(part,proposed.parts[i],pose))) {
    return {valid:false,equivalent:false,issues:[{code:'component-data-changed'}]};
  }

  const baseline=originalModel??buildPhysicalModel(original),proposal=buildPhysicalModel(proposed);
  if(![...baseline.boards.values()].some(board=>board.supported))addIssue('unsupported-board');
  const moved=new Set();
  for(const [id,after] of proposal.parts) {
    const before=baseline.parts.get(id);
    if(pose.every(key=>before.part[key]===after.part[key]))continue;
    moved.add(id);
    if(!before.movable) { addIssue(before.part.locked?'locked-component':'fixed-component',id);continue; }
    if(after.fit!=='supported') { addIssue(after.fit,id);continue; }
    if(before.board!==after.board) { addIssue('different-board',id);continue; }
    if(after.pins.some(({point,hole})=>Math.hypot(point.x-hole.x,point.y-hole.y)>exactFit))addIssue('off-grid-pin',id);
    for(const [key,board] of proposal.boards) {
      if(key!==after.board&&intersects(board.boundary,after.body)) { addIssue('overlapping-board',id);break; }
    }
  }
  for(const [key,ids] of proposal.collisions)if(!baseline.collisions.has(key)||ids.some(id=>moved.has(id)))addIssue('component-collision',key);
  verifyOccupancy(baseline,proposal,moved,addIssue);

  const oldWires=new Map(original.wires.map(wire=>[wire.id,wire]));
  const newWires=new Map(proposed.wires.map(wire=>[wire.id,wire]));
  for(const id of new Set([...baseline.fixedJumpers.keys(),...proposal.fixedJumpers.keys()])) {
    const before=oldWires.get(id),after=newWires.get(id);
    if(!equalData(before,after,before?.kind==='solder'?[]:['color','points']))addIssue('fixed-jumper-changed',id);
  }
  const beforeElectrical=issues.length;
  verifyConnectivity(original,baseline,proposal,addIssue);
  return {valid:issues.length===0,equivalent:issues.length===beforeElectrical,issues,
    before:{...baseline.metrics},after:proposal.metrics};
}

export function validatePhysicalPlacement(input,candidate) {
  let original;
  try { original=validateProject(input); }
  catch(error) { return {valid:false,equivalent:false,issues:[{code:'invalid-original',subject:error.message}]}; }
  return comparePhysicalPlacement(original,candidate);
}

export function preparePhysicalPlacementValidator(input) {
  // Keep a private snapshot so repeated checks cannot mutate or substitute the baseline.
  const original=validateProject(input),model=buildPhysicalModel(original);
  return candidate=>comparePhysicalPlacement(original,candidate,model);
}
