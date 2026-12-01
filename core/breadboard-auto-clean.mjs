import { autoClean, measureAutoClean } from './auto-clean.mjs';
import { electricalRoles, readConventions } from './auto-clean-conventions.mjs';
import { normalizeObjectives, readObjectives } from './auto-clean-objectives.mjs';
import { footprintIssue } from './breadboard-footprints.mjs';
import { coordinatedProposals, functionalGroups, placementEfforts, repetitionPenalty } from './breadboard-coordination.mjs';
import { inspectPhysicalPlacement, preparePhysicalPlacementValidator, validatePhysicalPlacement } from './physical-placement.mjs';
import { closestHole, rotatePoint } from './prototyping.mjs';
import { buildNets, pinPoint, validateProject } from './project.mjs';

const fit=.01;
const pitch=19;
const coordinateLimit=10000;
const defaults=Object.freeze({timeMs:4500,candidates:3600,shortlist:96,passes:2});
const perPart=6;
const eligible=(seat,scope)=>seat.movable&&seat.part.type!=='button'&&
  (seat.footprint==='two-pin'||scope==='all'&&(seat.footprint==='multi-pin'||seat.footprint==='dip'&&seat.pins.length<=16));
const byId=(a,b)=>a<b?-1:a>b?1:0;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const inside=(p,b)=>p.x>b.left+fit&&p.x<b.right-fit&&p.y>b.top+fit&&p.y<b.bottom-fit;
const overlaps=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>fit&&
  Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>fit;
const contains=(a,b)=>a.left>=b.left-fit&&a.right<=b.right+fit&&a.top>=b.top-fit&&a.bottom<=b.bottom+fit;
const extent=(a,b)=>({left:Math.min(a.left,b.left),right:Math.max(a.right,b.right),top:Math.min(a.top,b.top),bottom:Math.max(a.bottom,b.bottom)});
const emptyExtent=()=>({left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity});
const area=b=>Math.max(0,b.right-b.left)*Math.max(0,b.bottom-b.top);
const belongs=(endpoint,id)=>endpoint.startsWith(id+'.');

class SearchStopped extends Error {
  constructor(kind) { super(kind);this.kind=kind; }
}

function poseBody(seat,pose) {
  const {part,body}=seat;
  const turn=pose.rotation-part.rotation;
  const a=rotatePoint(body.left-part.x,body.top-part.y,turn),b=rotatePoint(body.right-part.x,body.bottom-part.y,turn);
  return {left:pose.x+Math.min(a.x,b.x),right:pose.x+Math.max(a.x,b.x),
    top:pose.y+Math.min(a.y,b.y),bottom:pose.y+Math.max(a.y,b.y)};
}

function snapshot(project) {
  const model=inspectPhysicalPlacement(project),grid=model.holeIndex;
  const points=new Map(grid.points);
  for(const {pins} of model.parts.values())for(const pin of pins)points.set(pin.endpoint,pin.point);
  for(const junction of project.junctions)points.set('&'+junction.id,junction);
  const strips=new Map();
  for(const board of model.boards.values())for(const strip of board.strips.values()) {
    const owner=model.topology.pinNet.get(strip.holes[0].id);
    const anchors=strip.holes.some(hole=>model.anchors.has(hole.id));
    const occupants=strip.holes.flatMap(hole=>model.occupants.get(hole.id)??[]);
    strips.set(strip.id,{...strip,owner,anchors,occupants});
  }
  return {project,model,grid,points,strips};
}

function stripAvailable(strip,id,net) {
  return strip.owner===net||!strip.anchors&&strip.occupants.every(occupant=>occupant.kind==='pin'&&belongs(occupant.endpoint,id));
}

function nearbyHoles(grid,point,radius,board,visit) {
  for(let x=Math.floor((point.x-radius)/pitch);x<=Math.floor((point.x+radius)/pitch);x++) {
    for(let y=Math.floor((point.y-radius)/pitch);y<=Math.floor((point.y+radius)/pitch);y++) {
      for(const hole of grid.buckets.get(`${x},${y}`)??[]) {
        if(hole.board===board&&hole.row.length===1&&Math.abs(hole.x-point.x)<=radius&&Math.abs(hole.y-point.y)<=radius)visit(hole);
      }
    }
  }
}

function neighbors(initial,movable,rules) {
  const links=new Map(movable.map(seat=>[seat.part.id,[]]));
  const wireById=new Map(),wiresByPin=new Map();
  for(const wire of initial.project.wires) {
    wireById.set(wire.id,wire);
    for(const endpoint of [wire.a,wire.b]) {
      if(!wiresByPin.has(endpoint))wiresByPin.set(endpoint,[]);
      wiresByPin.get(endpoint).push(wire);
    }
  }
  for(const seat of movable) {
    const id=seat.part.id, pairs=links.get(id);
    for(const pin of seat.pins) {
      const net=initial.model.topology.pinNet.get(pin.endpoint);
      if(rules.grouping&&net.pins.length<=8) {
        const other=net.pins.filter(endpoint=>!belongs(endpoint,id)).sort((a,b)=>
          distance(pin.point,initial.points.get(a))-distance(pin.point,initial.points.get(b))||byId(a,b))[0];
        if(other)pairs.push({from:pin.endpoint,to:other,kind:'group'});
      }
      for(const wire of (wiresByPin.get(pin.endpoint)??[]).slice(0,6)) {
        const other=wire.a===pin.endpoint?wire.b:wire.b===pin.endpoint?wire.a:null;
        if(other&&!belongs(other,id))pairs.push({from:pin.endpoint,to:other,kind:'wire'});
      }
      // Physical wiring often terminates on a strip and does not name the seated pin.
      const jumpers=initial.strips.get(pin.hole.strip).occupants.filter(occupant=>occupant.kind==='jumper');
      for(const occupant of jumpers.slice(0,4)) {
        const wire=wireById.get(occupant.wire);
        const other=wire.a===occupant.endpoint?wire.b:wire.a;
        if(!belongs(other,id))pairs.push({from:pin.endpoint,to:other,kind:'strip'});
      }
    }
    if(rules.grouping)for(const members of Object.values(initial.project.groups)) {
      if(!members.includes(id))continue;
      const other=members.find(member=>member!==id);
      if(other)pairs.push({from:seat.pins[0].endpoint,to:initial.model.parts.get(other).pins[0].endpoint,kind:'group'});
    }
  }
  return links;
}

function gapPenalty(body,others,gap) {
  let penalty=0;
  for(const other of others) {
    const dx=Math.max(0,body.left-other.right,other.left-body.right);
    const dy=Math.max(0,body.top-other.bottom,other.top-body.bottom);
    penalty+=Math.max(0,gap-Math.hypot(dx,dy));
  }
  return penalty;
}

function nearPlacements(state,seat,home,context,control) {
  const {model,grid,points,strips}=state,{body,part,pins,board}=seat;
  const layout=model.boards.get(board);
  const nets=pins.map(pin=>model.topology.pinNet.get(pin.endpoint));
  const otherBodies=[...model.parts.values()].filter(other=>other!==seat).map(other=>other.body);
  const localBodies=otherBodies.filter(other=>overlaps(other,{left:home.x-context.maxMove-160,right:home.x+context.maxMove+160,
    top:home.y-context.maxMove-160,bottom:home.y+context.maxMove+160}));
  let fixedBounds=emptyExtent();
  for(const other of model.parts.values())if(other!==seat&&other.board===board)fixedBounds=extent(fixedBounds,other.body);
  for(const [id,occupants] of model.occupants) {
    const hole=model.holes.get(id);
    if(hole.board===board&&occupants.some(item=>item.kind==='jumper'||!belongs(item.endpoint,part.id))) {
      fixedBounds=extent(fixedBounds,{left:hole.x-3,right:hole.x+3,top:hole.y-3,bottom:hole.y+3});
    }
  }
  const links=context.links.get(part.id);
  const pinIndices=new Map(pins.map((pin,i)=>[pin.endpoint,i]));
  const spots=new Map();
  const add=hole=>spots.set(hole.id,hole);
  for(const hole of strips.get(pins[0].hole.strip).holes)add(hole);
  nearbyHoles(grid,pins[0].hole,4*pitch,board,add);
  const targets=links.map(({from,to})=>{
    const target=points.get(to);
    if(!target||pins.length===2)return target;
    const pin=pins[pinIndices.get(from)];
    return {x:target.x-(pin.point.x-pins[0].point.x),y:target.y-(pin.point.y-pins[0].point.y)};
  }).filter(Boolean);
  targets.sort((a,b)=>distance(a,part)-distance(b,part));
  const nearby=targets.slice(0,4);
  for(const target of nearby)nearbyHoles(grid,target,2*pitch,board,add);
  const priority=hole=>strips.get(hole.strip)===strips.get(pins[0].hole.strip)?-1:
    Math.min(distance(hole,pins[0].hole),...nearby.map(target=>distance(hole,target)+pitch));
  const holes=[...spots.values()].filter(hole=>distance(hole,pins[0].hole)<=context.maxMove+100)
    .sort((a,b)=>priority(a)-priority(b)||byId(a.id,b.id)).slice(0,48);
  const candidates=[];
  const order=[part.rotation,...seat.orientations.filter(turn=>turn!==part.rotation)];
  const coherent=rotation=>context.rules.orientation&&(rotation-layout.layout.rotation)%180!==0?1:0;
  const clearance=Math.min(14,context.rules.spacing/2);
  const previousArea=area(extent(fixedBounds,body));
  const obstructed=hole=>model.occupants.get(hole.id)?.some(item=>item.kind==='jumper'||!belongs(item.endpoint,part.id));
  const claims=new Map(),uniqueHoles=new Set();
  for(const rotation of order) {
    const offsets=pins.map(pin=>rotatePoint(pin.offset.x,pin.offset.y,rotation));
    const [first]=offsets;
    for(const hole of holes) {
      control.check();
      if(control.search.evaluations>=control.limits.candidates) { control.search.exhausted=true;break; }
      const pose={x:hole.x-first.x,y:hole.y-first.y,rotation};
      if(pose.x===part.x&&pose.y===part.y&&rotation===part.rotation)continue;
      control.search.evaluations++;
      const movement=distance(home,pose);
      if(movement>context.maxMove||Math.abs(pose.x)>coordinateLimit||Math.abs(pose.y)>coordinateLimit) {
        control.reject('movement-limit');continue;
      }
      const seats=[hole];
      uniqueHoles.clear();
      uniqueHoles.add(hole.id);
      for(let index=1;index<offsets.length;index++) {
        const offset=offsets[index];
        const pad=closestHole(grid,{x:pose.x+offset.x,y:pose.y+offset.y},fit,board);
        if(!pad||pad.row.length!==1||uniqueHoles.has(pad.id))break;
        seats.push(pad);
        uniqueHoles.add(pad.id);
      }
      if(seats.length!==pins.length) { control.reject('pin-spacing');continue; }
      const issue=footprintIssue(seat.constraint,layout.layout,rotation,seats,pins);
      if(issue) { control.reject(issue);continue; }
      if(seats.some(obstructed)) { control.reject('occupied-hole');continue; }
      claims.clear();
      if(seats.some((pad,i)=>{
        if(claims.has(pad.strip)&&claims.get(pad.strip)!==nets[i]||!stripAvailable(strips.get(pad.strip),part.id,nets[i]))return true;
        claims.set(pad.strip,nets[i]);
        return false;
      })) {
        control.reject('strip-ownership');continue;
      }
      const envelope=poseBody(seat,pose);
      if(!contains(envelope,layout.boundary)||localBodies.some(box=>overlaps(box,envelope))) {
        control.reject('footprint');continue;
      }
      if(seats.some(pad=>localBodies.some(box=>inside(pad,box)))) { control.reject('blocked-hole');continue; }
      let span=0;
      const weights=context.objectives.weights;
      for(const {from,to,kind} of links) {
        const i=pinIndices.get(from);
        const target=points.get(to);
        if(target)span+=(distance(seats[i],target)-distance(pins[i].point,target))*(kind==='group'?.5:kind==='strip'?.65:1);
      }
      const reassign=seats.filter((pad,i)=>pad.strip!==pins[i].hole.strip).length;
      const cost=span*(weights.length/4+.25)+
        (area(extent(fixedBounds,envelope))-previousArea)*weights.footprint/160+
        (movement-distance(home,part))*weights.displacement*.35+
        coherent(rotation)*weights.orientation*14+
        gapPenalty(envelope,localBodies,clearance)*weights.spacing*.5+reassign*8;
      candidates.push({pose,seats,envelope,cost});
      candidates.sort((a,b)=>a.cost-b.cost);
      if(candidates.length>perPart)candidates.pop();
    }
    if(control.search.exhausted)break;
  }
  return candidates;
}

function provisionallyConnected(topology,original,anchors) {
  const parent=new Map(),owners=new Map();
  for(const endpoint of anchors) {
    const net=topology.pinNet.get(endpoint),owner=original.pinNet.get(endpoint);
    if(owners.has(net)&&owners.get(net)!==owner)return;
    owners.set(net,owner);
  }
  const root=net=>{
    while(parent.has(net))net=parent.get(net);
    return net;
  };
  const group=endpoint=>root(topology.pinNet.get(endpoint));
  return {group,connect(a,b,owner) {
    const x=group(a),y=group(b);
    if(owners.has(x)&&owners.get(x)!==owner||owners.has(y)&&owners.get(y)!==owner)return false;
    if(x!==y)parent.set(y,x);
    owners.set(x,owner);
    return true;
  }};
}

function reconstruct(state,moves,control) {
  const {project,model,strips,points}=state;
  const board=moves[0].seat.board,coordinated=moves.length>1;
  const byPart=new Map(),destinations=new Map(),pins=[];
  for(const {seat,candidate} of moves) {
    byPart.set(seat.part.id,candidate);
    for(const [i,pin] of seat.pins.entries()) {
      pins.push(pin);
      destinations.set(pin.endpoint,candidate.seats[i]);
    }
  }
  const seats=[...destinations.values()];
  const scopes=new Set([...pins.map(pin=>pin.hole.strip),...seats.map(hole=>hole.strip)]);
  const parts=project.parts.map(item=>byPart.has(item.id)?{...item,...byPart.get(item.id).pose}:item);
  const touches=endpoint=>destinations.has(endpoint)||scopes.has(model.holes.get(endpoint)?.strip);
  const editable=project.wires.filter(wire=>!model.fixedJumpers.has(wire.id)&&(touches(wire.a)||touches(wire.b)))
    .slice(0,Math.min(64,Math.max(32,pins.length*3)));
  const removed=new Set(editable.map(wire=>wire.id));
  const retained=project.wires.filter(wire=>!removed.has(wire.id));
  if(!removed.size&&pins.every((pin,i)=>pin.hole.strip===seats[i].strip))return {...project,parts};

  const bodies=[...model.parts.values()].map(other=>byPart.get(other.part.id)?.envelope??other.body);
  const occupied=new Set(seats.map(hole=>hole.id));
  for(const [id,occupants] of model.occupants)if(occupants.some(item=>
    item.kind==='pin'?!destinations.has(item.endpoint):!removed.has(item.wire)))occupied.add(id);
  const free=hole=>!occupied.has(hole.id)&&!bodies.some(body=>inside(hole,body));
  const replacements=new Map();
  const keptStrips=new Set(seats.map(hole=>hole.strip)),ambiguous=new Set();
  const destinationNets=coordinated?new Map(pins.map((pin,i)=>[seats[i].strip,model.topology.pinNet.get(pin.endpoint)])):null;
  for(const [i,pin] of pins.entries()) {
    const previous=strips.get(pin.hole.strip);
    const keepsOwner=keptStrips.has(previous.id)&&(!coordinated||destinationNets.get(previous.id)===previous.owner);
    if(keepsOwner||previous.anchors||previous.occupants.some(item=>
      item.kind==='pin'?!destinations.has(item.endpoint):!removed.has(item.wire)))continue;
    const target=strips.get(seats[i].strip);
    if(replacements.has(previous.id)&&replacements.get(previous.id)!==target)ambiguous.add(previous.id);
    replacements.set(previous.id,target);
  }
  for(const id of ambiguous)replacements.delete(id);

  const draft={...project,parts,wires:retained};
  const connected=provisionallyConnected(buildNets(draft),model.topology,model.anchors);
  if(!connected)return;
  const endpointLocation=endpoint=>destinations.get(endpoint)??points.get(endpoint);
  const retarget=(endpoint,other)=>{
    const strip=replacements.get(model.holes.get(endpoint)?.strip);
    if(!strip)return endpoint;
    const target=endpointLocation(other);
    let best,min=Infinity;
    for(const hole of strip.holes)if(hole.id!==other&&free(hole)) {
      const value=distance(hole,target);
      if(value<min) { best=hole;min=value; }
    }
    return best?.id??endpoint;
  };
  const changes=new Map();
  for(const wire of editable) {
    control.check(true);
    const a=retarget(wire.a,wire.b),b=retarget(wire.b,a);
    if(connected.group(a)===connected.group(b))continue;
    if(!connected.connect(a,b,model.topology.pinNet.get(wire.a)))return;
    changes.set(wire.id,a===wire.a&&b===wire.b?wire:{...wire,a,b,points:[]});
    for(const endpoint of [wire.a,wire.b,a,b]) {
      const hole=model.holes.get(endpoint)??model.holes.get(model.topology.touching.get(endpoint));
      if(hole?.board===board)scopes.add(hole.strip);
    }
    occupied.add(a);
    occupied.add(b);
  }
  draft.wires=project.wires.flatMap(wire=>!removed.has(wire.id)?[wire]:changes.has(wire.id)?[changes.get(wire.id)]:[]);
  const affected=new Set(pins.map(pin=>model.topology.pinNet.get(pin.endpoint)));
  for(const wire of editable)affected.add(model.topology.pinNet.get(wire.a));
  const local=[...scopes].flatMap(strip=>strips.get(strip).holes);
  const known=new Set(project.wires.map(wire=>wire.id));
  let sequence=1,bridges=0;
  for(const net of affected) {
    const anchors=net.members.filter(endpoint=>model.anchors.has(endpoint));
    while(new Set(anchors.map(connected.group)).size>1) {
      control.check(true);
      if(bridges>=Math.min(24,Math.max(4,pins.length))||draft.wires.length>=2000)return;
      const groups=new Set(anchors.map(connected.group));
      const choices=[];
      for(const hole of local) {
        const group=connected.group(hole.id);
        if(groups.has(group)&&free(hole))choices.push({hole,group});
      }
      let pair,min=Infinity;
      for(const [i,a] of choices.entries()) {
        control.check();
        for(let j=0;j<i;j++) {
          const b=choices[j];
          if(a.group===b.group)continue;
          const value=distance(a.hole,b.hole);
          if(value<min) { pair=[a.hole,b.hole];min=value; }
        }
      }
      if(!pair)return;
      const [a,b]=pair.map(hole=>hole.id);
      if(!connected.connect(a,b,net))return;
      while(known.has('W'+sequence))sequence++;
      const id='W'+sequence++;
      const color=project.wires.find(wire=>model.topology.pinNet.get(wire.a)===net)?.color??'green';
      draft.wires.push({id,a,b,color,points:[]});
      occupied.add(a);
      occupied.add(b);
      bridges++;
    }
  }
  return draft;
}

function layoutMetrics(project,physical,initial,context,spacing) {
  const metrics=measureAutoClean(project,{conventions:context.rules});
  const parts=new Map(project.parts.map(part=>[part.id,part]));
  let displacement=0,groupSpread=0,alignment=0,orientation=0;
  const positions=new Map();
  for(const [id,seat] of initial.model.parts) {
    const part=parts.get(id);
    displacement+=distance(part,seat.part);
    for(const {endpoint,offset} of seat.pins) {
      positions.set(endpoint,pinPoint(part,offset));
    }
    if(context.links.has(id)&&context.rules.orientation&&(part.rotation-initial.model.boards.get(seat.board).layout.rotation)%180!==0)orientation++;
  }
  for(const links of context.links.values())for(const {from,to,kind} of links)if(kind==='group') {
    const a=positions.get(from),b=positions.get(to);
    groupSpread+=distance(a,b);
    alignment+=Math.min(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
  }
  return {...metrics,displacement,groupSpread,alignment,orientation,spacing,
    repetition:repetitionPenalty(context.graph.patterns,parts),
    collisions:physical.componentCollisions,footprint:physical.occupiedArea,occupiedArea:physical.occupiedArea,
    jumperCount:physical.jumperCount,occupiedHoles:physical.occupiedHoles};
}

function boardBounds(project,initial) {
  let bounds=emptyExtent();
  for(const board of initial.model.boards.values())bounds=extent(bounds,board.boundary);
  for(const {id,x,y,rotation} of project.parts) {
    bounds=extent(bounds,poseBody(initial.model.parts.get(id),{x,y,rotation}));
  }
  for(const wire of project.wires)for(const {x,y} of wire.points) {
    bounds=extent(bounds,{left:x,right:x,top:y,bottom:y});
  }
  return [bounds.left-42,bounds.top-42,Math.max(120,bounds.right-bounds.left+84),Math.max(100,bounds.bottom-bounds.top+84)];
}

function jumperChanges(before,after) {
  const old=new Map(before.wires.map(wire=>[wire.id,wire]));
  let added=0,retargeted=0;
  for(const wire of after.wires) {
    const previous=old.get(wire.id);
    if(!previous)added++;
    else if(previous.a!==wire.a||previous.b!==wire.b)retargeted++;
    old.delete(wire.id);
  }
  return {added,removed:old.size,retargeted};
}

function standardize(project) {
  const topology=buildNets(project),roles=electricalRoles(project,topology);
  const colors={signal:'green',power:'red',ground:'black'};
  return {...project,wires:project.wires.map(wire=>wire.kind==='solder'?wire:{
    ...wire,color:colors[roles.get(topology.pinNet.get(wire.a))]
  })};
}

function trimMovedWirePaths(project,ids) {
  const moving=new Set(ids);
  const onMovedPart=endpoint=>moving.has(endpoint.split('.')[0]);
  let changed=false;
  const wires=project.wires.map(wire=>{
    if(wire.kind==='solder'||!wire.points.length||(!onMovedPart(wire.a)&&!onMovedPart(wire.b)))return wire;
    changed=true;
    return {...wire,points:[]};
  });
  return changed?{...project,wires}:null;
}

function prepareCoordinated(state,proposal,initial,context,control) {
  const {model,grid,strips}=state;
  const moving=new Set(proposal.poses.map(pose=>pose.id));
  const first=model.parts.get(proposal.poses[0].id),board=model.boards.get(first.board);
  const fixedBodies=[];
  for(const seat of model.parts.values())if(!moving.has(seat.part.id))fixedBodies.push(seat.body);
  const padClaims=new Set(),stripClaims=new Map(),moves=[];
  const released=occupant=>occupant.kind==='pin'?moving.has(occupant.endpoint.split('.')[0]):!model.fixedJumpers.has(occupant.wire);
  const rigid=proposal.operation==='translation'||proposal.operation==='rotation';
  let offset;
  for(const {id,...target} of proposal.poses) {
    const seat=model.parts.get(id),{pins}=seat;
    if(seat.board!==first.board||!seat.orientations.includes(target.rotation))return control.reject('coordinated-orientation');
    const offsets=pins.map(pin=>rotatePoint(pin.offset.x,pin.offset.y,target.rotation));
    const anchor=closestHole(grid,{x:target.x+offsets[0].x,y:target.y+offsets[0].y},pitch/2,seat.board);
    if(!anchor)return control.reject('coordinated-pin-spacing');
    const pose={x:anchor.x-offsets[0].x,y:anchor.y-offsets[0].y,rotation:target.rotation};
    if(rigid) {
      const snap={x:pose.x-target.x,y:pose.y-target.y};
      offset??=snap;
      if(distance(offset,snap)>fit)return control.reject('coordinated-pin-spacing');
    }
    if(distance(initial.model.parts.get(id).part,pose)>context.maxMove||
        Math.abs(pose.x)>coordinateLimit||Math.abs(pose.y)>coordinateLimit)return control.reject('coordinated-movement-limit');
    if(pose.x===seat.part.x&&pose.y===seat.part.y&&pose.rotation===seat.part.rotation)return control.reject('coordinated-no-motion');
    const seats=[];
    for(const [i,offset] of offsets.entries()) {
      const hole=closestHole(grid,{x:pose.x+offset.x,y:pose.y+offset.y},fit,seat.board);
      if(!hole||hole.row.length!==1)return control.reject('coordinated-pin-spacing');
      if(padClaims.has(hole.id)||model.occupants.get(hole.id)?.some(occupant=>!released(occupant))) {
        return control.reject('coordinated-occupied-hole');
      }
      const strip=strips.get(hole.strip),net=model.topology.pinNet.get(pins[i].endpoint);
      if(stripClaims.has(strip.id)&&stripClaims.get(strip.id)!==net||
        strip.owner!==net&&(strip.anchors||strip.occupants.some(occupant=>!released(occupant)))) {
        return control.reject('coordinated-strip-ownership');
      }
      padClaims.add(hole.id);
      stripClaims.set(strip.id,net);
      seats.push(hole);
    }
    const issue=footprintIssue(seat.constraint,board.layout,pose.rotation,seats,pins);
    if(issue)return control.reject(issue);
    const envelope=poseBody(seat,pose);
    if(!contains(envelope,board.boundary)||fixedBodies.some(body=>overlaps(body,envelope))||
      moves.some(other=>overlaps(other.candidate.envelope,envelope)))return control.reject('coordinated-footprint');
    if(seats.some(hole=>fixedBodies.some(body=>inside(hole,body))))return control.reject('coordinated-blocked-hole');
    moves.push({seat,candidate:{pose,seats,envelope}});
  }
  const nextPins=new Map();
  for(const {seat,candidate} of moves)for(const [i,pin] of seat.pins.entries())nextPins.set(pin.endpoint,candidate.seats[i]);
  let cost=0;
  for(const {seat,candidate} of moves) {
    for(const {from,to,kind} of context.links.get(seat.part.id)) {
      cost+=(distance(nextPins.get(from),nextPins.get(to)??state.points.get(to))-
        distance(state.points.get(from),state.points.get(to)))*(kind==='group'?.5:1);
    }
    const home=initial.model.parts.get(seat.part.id).part;
    cost+=(distance(home,candidate.pose)-distance(home,seat.part))*.05*context.objectives.weights.displacement;
  }
  if(proposal.kind==='repeated') {
    const before=new Map(),after=new Map();
    for(const {part} of model.parts.values())before.set(part.id,part);
    for(const {seat,candidate} of moves)after.set(seat.part.id,candidate.pose);
    for(const [id,part] of before)if(!after.has(id))after.set(id,part);
    cost+=(repetitionPenalty(context.graph.patterns,after)-repetitionPenalty(context.graph.patterns,before))*.35;
  }
  const gap=Math.min(14,context.rules.spacing/2);
  let spacingDelta=0;
  for(const [i,{seat,candidate}] of moves.entries()) {
    spacingDelta+=gapPenalty(candidate.envelope,fixedBodies,gap)-gapPenalty(seat.body,fixedBodies,gap);
    for(let j=0;j<i;j++)spacingDelta+=gapPenalty(candidate.envelope,[moves[j].candidate.envelope],gap)-gapPenalty(seat.body,[moves[j].seat.body],gap);
  }
  return {moves,cost,spacingDelta,kind:proposal.kind,operation:proposal.operation};
}

function coordinatedPass(state,seats,initial,context,control,effort,searchEnd,searchStarted,evaluate,metrics) {
  const plan=placementEfforts[effort],search=control.search,stats=search.coordinated;
  const alternatives=[];
  const limit=Math.min(Math.ceil(plan.shortlist/Math.min(2,plan.rounds)),plan.shortlist-stats.shortlisted,
    control.limits.shortlist-search.shortlisted);
  const probeLimit=Math.min(plan.probes,stats.probes+Math.ceil(plan.probes/Math.min(2,plan.rounds)));
  if(limit<=0)return;
  for(const proposal of coordinatedProposals(state,seats,context.graph,context.maxMove,effort==='deep',context.strategies)) {
    control.check();
    if(stats.probes>=probeLimit||search.evaluations>=control.limits.candidates||performance.now()-searchStarted>searchEnd) {
      stats.exhausted=true;
      if(search.evaluations>=control.limits.candidates||performance.now()-searchStarted>searchEnd)search.exhausted=true;
      break;
    }
    if(proposal.poses.length<2)continue;
    search.evaluations++;
    stats.probes++;
    stats[proposal.kind].probes++;
    const prepared=prepareCoordinated(state,proposal,initial,context,control);
    if(!prepared)continue;
    if(prepared.cost>=-fit) { control.reject('coordinated-low-potential');continue; }
    alternatives.push(prepared);
    alternatives.sort((a,b)=>a.cost-b.cost);
    if(alternatives.length>limit)alternatives.pop();
  }
  let winner;
  for(const candidate of alternatives) {
    control.check(true);
    if(performance.now()-searchStarted>searchEnd) {
      stats.exhausted=true;
      search.exhausted=true;
      break;
    }
    search.shortlisted++;
    stats.shortlisted++;
    stats[candidate.kind].shortlisted++;
    const draft=reconstruct(state,candidate.moves,control);
    if(!draft) { control.reject('coordinated-jumper-reconstruction');continue; }
    const penalty=metrics.spacing+candidate.spacingDelta;
    if(evaluate(draft,penalty,false,metrics))winner=candidate;
    else {
      const trimmed=trimMovedWirePaths(draft,candidate.moves.map(move=>move.seat.part.id));
      if(trimmed) {
        search.pathAlternatives++;
        if(evaluate(trimmed,penalty,false,metrics))winner=candidate;
      }
    }
  }
  if(winner) {
    stats[winner.kind].accepted++;
    stats.sizes[winner.moves.length]=(stats.sizes[winner.moves.length]??0)+1;
    stats.operations[winner.operation]=(stats.operations[winner.operation]??0)+1;
  }
  return winner;
}

export function autoCleanBreadboard(input,{mode='arrange',preset='balanced',weights={},thresholds={},conventions,
  standardColors=false,placementScope='all',placementOrder='existing',effort='balanced',coordination='all',limits={},signal,shouldCancel}={}) {
  const started=performance.now();
  if(mode!=='arrange'&&mode!=='full')throw new Error('Physical placement requires Arrange Components or Full Auto Clean.');
  if(!['all','two-pin'].includes(placementScope)||!['existing','largest-first'].includes(placementOrder))throw new Error('Invalid physical placement configuration.');
  if(!Object.hasOwn(placementEfforts,effort))throw new Error('Invalid Auto Clean effort.');
  if(!['all','swaps','groups','repeated'].includes(coordination))throw new Error('Invalid Auto Clean coordination strategy.');
  const budget={...defaults,...limits};
  for(const key of Object.keys(defaults)) {
    if(!Number.isInteger(budget[key])||budget[key]<1||budget[key]>defaults[key])throw new Error('Invalid physical Auto Clean limit: '+key);
  }
  const project=validateProject(input);
  const rules=readConventions(conventions),objectives=readObjectives(preset,weights,thresholds);
  const strategies=['swaps','groups','repeated'];
  const search={evaluations:0,shortlisted:0,pathAlternatives:0,validated:0,passes:0,singleMoves:0,rejected:{},exhausted:false,
    coordinated:{probes:0,shortlisted:0,exhausted:false,sizes:{},operations:{},
      ...Object.fromEntries(strategies.map(name=>[name,{probes:0,shortlisted:0,accepted:0}]))}};
  const control={search,limits:budget,reject(code) { search.rejected[code]=(search.rejected[code]??0)+1; }};
  let ticks=0;
  const cancelled=()=>signal?.aborted||shouldCancel?.();
  const timeLeft=()=>budget.timeMs-(performance.now()-started);
  control.check=(force=false)=>{
    if(!force&&++ticks%32!==0)return;
    if(cancelled())throw new SearchStopped('cancelled');
    if(timeLeft()<=0)throw new SearchStopped('limited');
  };
  let initial,before,best,movable=[];
  function result(status,reason) {
    const active=status==='improved'&&best?.project!==project?best:null;
    const output=active?.project??project;
    const changed=Boolean(active);
    const moved=changed?output.parts.filter((part,i)=>['x','y','rotation'].some(key=>part[key]!==project.parts[i][key])).length:0;
    return {project:output,status,reason,changed,physical:true,before,after:active?.metrics??before,
      verified:changed,bounds:initial?boardBounds(output,initial):[0,0,900,483],elapsedMs:performance.now()-started,
      movable:movable.length,stationary:project.parts.length-movable.length,moved,effort,search,jumpers:jumperChanges(project,output)};
  }
  function finishImprovement() {
    if(cancelled())return result('cancelled','Physical layout search cancelled.');
    const final=validatePhysicalPlacement(project,best.project);
    if(!final.valid||!final.equivalent) {
      control.reject('final-validation');
      return result('unchanged','The final physical layout could not be verified.');
    }
    return result('improved',search.exhausted?'Search limit reached. Showing the best verified layout.':null);
  }
  try {
    control.check(true);
    initial=snapshot(project);
    if(![...initial.model.boards.values()].some(board=>board.supported))throw new Error('Use Wires Only on perfboard and stripboard.');
    movable=[...initial.model.parts.values()].filter(seat=>eligible(seat,placementScope)).sort((a,b)=>
      (placementOrder==='largest-first'?area(b.body)-area(a.body):0)||byId(a.part.id,b.part.id));
    const context={rules,objectives,maxMove:rules.maxDisplacement??152,links:neighbors(initial,movable,rules),graph:{groups:[],patterns:[]},
      strategies:coordination==='all'?['swaps','groups']:[coordination]};
    const clearance=Math.min(14,rules.spacing/2),bodies=[...initial.model.parts.values()].map(seat=>seat.body);
    const spacing=bodies.reduce((sum,body,i)=>sum+gapPenalty(body,bodies.slice(0,i),clearance),0);
    before=layoutMetrics(project,initial.model.metrics,initial,context,spacing);
    const {weights:scoring,withinThresholds}=normalizeObjectives(objectives,before,project.parts.length,project.wires.length);
    const score=metrics=>{
      let value=2*metrics.jumperCount/Math.max(2,before.jumperCount);
      for(const [key,weight] of Object.entries(scoring))value+=(metrics[key]??0)*weight;
      return value;
    };
    before.score=score(before);
    best={project,metrics:before};
    let state=initial;
    let validate;
    const evaluate=(candidate,spacingPenalty,colorsOnly=false,incumbent)=>{
      control.check(true);
      validate??=preparePhysicalPlacementValidator(project);
      const verification=validate(candidate);
      search.validated++;
      if(!verification.valid||!verification.equivalent) {
        for(const code of new Set(verification.issues.map(issue=>issue.code)))control.reject(code);
        return;
      }
      const metrics=layoutMetrics(candidate,verification.after,initial,context,spacingPenalty);
      control.check(true);
      metrics.score=score(metrics);
      if(!withinThresholds(metrics)) { control.reject('regression-limit');return; }
      if(incumbent&&(metrics.occupiedArea>Math.max(incumbent.occupiedArea,before.occupiedArea*1.12)+fit||
        metrics.jumperCount>Math.max(incumbent.jumperCount,before.jumperCount+Math.min(4,Math.max(1,Math.ceil(before.jumperCount*.08)))))) {
        control.reject('coordinated-resource-regression');return;
      }
      const fewer=metrics.collisions<best.metrics.collisions;
      const repetitionWeight=incumbent?0.5*scoring.groupSpread:0;
      if(!fewer&&metrics.score+metrics.repetition*repetitionWeight>=best.metrics.score+best.metrics.repetition*repetitionWeight-1e-6&&
        !(colorsOnly&&metrics.score<=best.metrics.score+1e-6)) {
        control.reject('no-score-improvement');return;
      }
      best={project:candidate,metrics};
      return true;
    };
    // Reserve time for the router in Full mode and leave enough time to finish a validation.
    const searchEnd=budget.timeMs*(mode==='full'?.62:.94);
    for(let pass=0;movable.length&&pass<budget.passes;pass++) {
      search.passes++;
      let changed=false;
      for(const {part:home} of movable) {
        control.check(true);
        if(search.exhausted||search.shortlisted>=budget.shortlist||performance.now()-started>searchEnd) {
          search.exhausted=true;break;
        }
        const seat=state.model.parts.get(home.id);
        const others=[...state.model.parts.values()].filter(other=>other!==seat).map(other=>other.body);
        for(const candidate of nearPlacements(state,seat,home,context,control)) {
          control.check(true);
          if(search.shortlisted>=budget.shortlist||performance.now()-started>searchEnd) { search.exhausted=true;break; }
          search.shortlisted++;
          const draft=reconstruct(state,[{seat,candidate}],control);
          if(!draft) { control.reject('jumper-reconstruction');continue; }
          const penalty=best.metrics.spacing-gapPenalty(seat.body,others,clearance)+gapPenalty(candidate.envelope,others,clearance);
          let accepted=evaluate(draft,penalty);
          if(!accepted&&seat.pins.length>2) {
            // A moved pin can make authored bends into a detour. Score this alternative without changing any endpoints.
            const trimmed=trimMovedWirePaths(draft,[home.id]);
            if(trimmed) {
              search.pathAlternatives++;
              accepted=evaluate(trimmed,penalty);
            }
          }
          if(accepted) {
            state=snapshot(best.project);
            search.singleMoves++;
            changed=true;
            break;
          }
        }
      }
      if(!changed||search.exhausted)break;
    }
    const canCoordinate=effort!=='quick'&&!search.exhausted&&movable.length>1&&search.shortlisted<budget.shortlist;
    if(canCoordinate&&rules.grouping&&coordination!=='swaps') {
      context.graph=functionalGroups(project,initial.model,movable);
      const repeat=layout=>repetitionPenalty(context.graph.patterns,new Map(layout.parts.map(part=>[part.id,part])));
      before.repetition=repeat(project);
      if(best.metrics!==before)best.metrics.repetition=repeat(best.project);
    }
    for(let round=0;canCoordinate&&round<placementEfforts[effort].rounds&&!search.exhausted;round++) {
      const seats=movable.map(({part})=>state.model.parts.get(part.id));
      if(!coordinatedPass(state,seats,initial,context,control,effort,searchEnd,started,evaluate,best.metrics))break;
      state=snapshot(best.project);
    }
    if(mode==='full'&&timeLeft()>25) {
      control.check(true);
      const routed=autoClean(best.project,{mode:'wires',preset,weights,thresholds,conventions,standardColors,
        signal,shouldCancel,limits:{timeMs:Math.min(4500,Math.max(1,Math.floor(timeLeft()-20)))}});
      if(routed.status==='cancelled')throw new SearchStopped('cancelled');
      if(routed.search?.exhausted||routed.status==='limited')search.exhausted=true;
      if(routed.changed&&timeLeft()>0) {
        const colorsOnly=standardColors&&routed.project.wires.every((wire,i)=>
          JSON.stringify(wire.points)===JSON.stringify(best.project.wires[i]?.points));
        evaluate(routed.project,best.metrics.spacing,colorsOnly);
      }
    }
    if(mode==='arrange'&&standardColors&&best.project!==project&&timeLeft()>20) {
      evaluate(standardize(best.project),best.metrics.spacing,true);
    }
    control.check(true);
    if(best.project!==project)return finishImprovement();
    return result(search.exhausted?'limited':'unchanged',!movable.length?'No eligible fully seated components could be moved.':
      search.exhausted?'The search limit was reached before finding a verified improvement.':'No physically and electrically valid improvement was found.');
  } catch(error) {
    if(!(error instanceof SearchStopped)) {
      if(error.status!=='limited')throw error;
      error=new SearchStopped('limited');
    }
    if(error.kind==='cancelled')return result('cancelled','Physical layout search cancelled.');
    search.exhausted=true;
    if(best&&best.project!==project)return finishImprovement();
    return result('limited','The search limit was reached before finding a verified improvement.');
  }
}
