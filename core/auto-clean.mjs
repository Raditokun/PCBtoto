import { buildNets, definition, endpointPoint, validateProject } from './project.mjs';
import { boardIndex, boardPoint } from './prototyping.mjs';
import { connectedPlacement, schematicLinks } from './layout.mjs';

const epsilon=0.00001;
const grid=5;
const maxCoordinate=10000;
const near=(a,b)=>Math.abs(a-b)<epsilon;
const samePoint=(a,b)=>near(a.x,b.x)&&near(a.y,b.y);
const byId=(a,b)=>a<b?-1:a>b?1:0;
const componentId=endpoint=>endpoint.startsWith('@')||endpoint.startsWith('&')?'':endpoint.split('.')[0];
const rounded=value=>Number(value.toFixed(6))||0;
const point=({x,y})=>({x:rounded(x),y:rounded(y)});
const between=(a,b,x,y)=>Math.max(a,x)>Math.min(b,y)+epsilon;
const bboxOverlaps=(a,b)=>!between(a.x0,a.x1,b.x0,b.x1)&&!between(a.y0,a.y1,b.y0,b.y1);
const includes=(a,b)=>a.x0<=b.x0&&a.x1>=b.x1&&a.y0<=b.y0&&a.y1>=b.y1;
const boxesOverlap=(a,b)=>Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0)>epsilon&&Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0)>epsilon;
const modelBounds={resistor:[31,15],inductor:[31,15],led:[20,22],capacitor:[20,25],switch:[30,22],button:[30,22],
  pulse:[41,34],voltage:[41,34],clock:[41,34],ac:[41,34],arduino:[75,38],diode:[27,14],potentiometer:[28,24],ground:[18,15]};
export const autoCleanWeights=Object.freeze({crossings:160,overlaps:110,length:.3,bends:14,bodyHits:220,diagonal:90,alignment:3,displacement:.16,groupSpread:.18});

function compareMembers(net) {
  return {members:[...net.members].sort(byId),labels:[...(net.labels??[])].sort(byId),ground:net.index===0};
}

export function normalizedNetlist(project,topology=buildNets(project)) {
  const nets=topology.nets.map(compareMembers).sort((a,b)=>byId(a.members[0],b.members[0]));
  const touching=[...topology.touching].sort(([a],[b])=>byId(a,b));
  return JSON.stringify({nets,touching,reference:topology.referencePin??null,explicitGround:topology.explicitGround});
}

function bodies(project,positions,schematic=false) {
  return project.parts.map(part=>{
    const {x,y,rotation}=positions&&Object.hasOwn(positions,part.id)?{...part,...positions[part.id]}:part;
    const model=definition(project,part.type);
    const pinX=Math.max(20,...model.pins.map(pin=>Math.abs(pin.x)));
    const pinY=Math.max(20,...model.pins.map(pin=>Math.abs(pin.y)));
    const type=model.primitive??part.type;
    const physical=Object.hasOwn(modelBounds,type)?modelBounds[type]:undefined;
    const [width,height]=schematic
      ? [Math.max(22,Math.min(54,pinX-7)),Math.max(21,pinY-4)]
      : physical??[Math.max(27,pinX-6,model.appearance?.width/2||0),Math.max(24,pinY-5,model.appearance?.height/2||0)];
    const turned=rotation%180!==0;
    const w=turned?height:width,h=turned?width:height;
    return {id:part.id,x0:x-w,y0:y-h,x1:x+w,y1:y+h};
  });
}

function pairs(boxes) {
  const hits=new Set();
  for(const [i,a] of boxes.entries())for(let j=0;j<i;j++) {
    const b=boxes[j];
    if(boxesOverlap(a,b))hits.add([a.id,b.id].sort(byId).join('|'));
  }
  return hits;
}

function physicalLinks(project,topology) {
  const seats=new Map(), endpoints=new Map();
  for(const [pin,hole] of topology.touching) {
    if(!seats.has(hole))seats.set(hole,new Set());
    seats.get(hole).add(componentId(pin));
  }
  const location=id=>{
    if(!endpoints.has(id))endpoints.set(id,point(endpointPoint(project,id)));
    return endpoints.get(id);
  };
  return project.wires.map(wire=>{
    const owners=new Set([componentId(wire.a),componentId(wire.b),...seats.get(wire.a)??[],...seats.get(wire.b)??[]]);
    return {id:wire.id,a:wire.a,b:wire.b,from:location(wire.a),to:location(wire.b),points:wire.points,owners,fixed:wire.kind==='solder'};
  });
}

function path(link,points=link.points) {
  return [link.from,...points,link.to].filter((p,i,list)=>!i||!samePoint(p,list[i-1]));
}

function segment(a,b,id) {
  return {a,b,id,x0:Math.min(a.x,b.x),y0:Math.min(a.y,b.y),x1:Math.max(a.x,b.x),y1:Math.max(a.y,b.y)};
}

function segments(link,points=link.points) {
  const route=path(link,points);
  return route.slice(1).map((b,i)=>segment(route[i],b,link.id));
}

const cross=(a,b)=>a.x*b.y-a.y*b.x;
const delta=(a,b)=>({x:a.x-b.x,y:a.y-b.y});

function interaction(first,second,links) {
  if(first.id===second.id||!bboxOverlaps(first,second))return;
  const r=delta(first.b,first.a),s=delta(second.b,second.a),difference=delta(second.a,first.a);
  const determinant=cross(r,s);
  if(near(determinant,0)) {
    if(!near(cross(difference,r),0))return;
    const overlap=Math.abs(r.x)>Math.abs(r.y)
      ? Math.min(first.x1,second.x1)-Math.max(first.x0,second.x0)
      : Math.min(first.y1,second.y1)-Math.max(first.y0,second.y0);
    return overlap>epsilon?'overlap':undefined;
  }
  const t=cross(difference,s)/determinant,u=cross(difference,r)/determinant;
  if(t< -epsilon||t>1+epsilon||u< -epsilon||u>1+epsilon)return;
  const at={x:first.a.x+t*r.x,y:first.a.y+t*r.y};
  const a=links.get(first.id),b=links.get(second.id);
  if(a.a===b.a&&samePoint(at,a.from)||a.a===b.b&&samePoint(at,a.from)||a.b===b.a&&samePoint(at,a.to)||a.b===b.b&&samePoint(at,a.to))return;
  return `${rounded(at.x)},${rounded(at.y)}`;
}

function indexSegments() {
  const buckets=new Map(),wide=new Set(),byLink=new Map();
  function grids(box) {
    const x0=Math.floor(box.x0/64),x1=Math.floor(box.x1/64),y0=Math.floor(box.y0/64),y1=Math.floor(box.y1/64);
    if((x1-x0+1)*(y1-y0+1)>64)return null;
    const keys=[];
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)keys.push(`${x},${y}`);
    return keys;
  }
  return {
    set(link,list) {
      for(const item of byLink.get(link)??[]) {
        if(!item.keys)wide.delete(item);
        else for(const key of item.keys) {
          const bucket=buckets.get(key);
          bucket.delete(item);
          if(!bucket.size)buckets.delete(key);
        }
      }
      byLink.set(link,list);
      for(const item of list) {
        item.keys=grids(item);
        if(!item.keys)wide.add(item);
        else for(const key of item.keys) {
          if(!buckets.has(key))buckets.set(key,new Set());
          buckets.get(key).add(item);
        }
      }
    },
    search(segment) {
      const keys=grids(segment);
      if(!keys)return byLink.values().flatMap(list=>list);
      const found=new Set(wide);
      for(const key of keys)for(const item of buckets.get(key)??[])found.add(item);
      return found;
    }
  };
}

function obstacles(link,boxes) {
  return boxes.filter(box=>!link.owners.has(box.id));
}

function bodyHit(edge,box) {
  if(!bboxOverlaps(edge,box))return false;
  const {a,b}=edge;
  let start=0,end=1;
  for(const [key,low,high] of [['x',box.x0,box.x1],['y',box.y0,box.y1]]) {
    const span=b[key]-a[key];
    if(near(span,0)) {
      if(a[key]<=low+epsilon||a[key]>=high-epsilon)return false;
      continue;
    }
    const first=(low-a[key])/span,last=(high-a[key])/span;
    start=Math.max(start,Math.min(first,last));
    end=Math.min(end,Math.max(first,last));
    if(end-start<=epsilon)return false;
  }
  return true;
}

function analyze(link,points,boxes,index,links,budget,onlyPrevious=false) {
  const edges=segments(link,points), route=path(link,points);
  const stats={length:0,bends:0,diagonal:0,bodyHits:0,crossings:0,overlaps:0};
  const crossings=new Map();
  for(const [i,edge] of edges.entries()) {
    const direction=delta(edge.b,edge.a);
    stats.length+=Math.hypot(direction.x,direction.y);
    if(!near(edge.a.x,edge.b.x)&&!near(edge.a.y,edge.b.y))stats.diagonal++;
    if(i) {
      const last=delta(route[i],route[i-1]);
      if(!near(cross(last,direction),0)||last.x*direction.x+last.y*direction.y<0)stats.bends++;
    }
    for(const box of boxes)if(bodyHit(edge,box))stats.bodyHits++;
    for(const other of index.search(edge)) {
      if(other.id===edge.id||onlyPrevious&&byId(other.id,edge.id)>=0)continue;
      if(--budget.comparisons<0)throw new Error('Auto Clean reached its geometry budget. Try a smaller circuit.');
      const hit=interaction(edge,other,links);
      if(hit==='overlap')stats.overlaps++;
      else if(hit!==undefined) {
        if(!crossings.has(other.id))crossings.set(other.id,new Set());
        crossings.get(other.id).add(hit);
      }
    }
  }
  for(const set of crossings.values())stats.crossings+=set.size;
  return stats;
}

function buildIndex(links) {
  const index=indexSegments();
  let count=0;
  for(const link of links.values()) {
    const edges=segments(link);
    count+=edges.length;
    if(count>6000)throw new Error('Auto Clean supports up to 6,000 wire segments per preview.');
    index.set(link.id,edges);
  }
  return index;
}

function measure(links,boxes) {
  const totals={crossings:0,overlaps:0,length:0,bends:0,bodyHits:0,diagonal:0,collisions:pairs(boxes).size};
  const index=buildIndex(links), budget={comparisons:2000000};
  for(const link of links.values()) {
    const stats=analyze(link,link.points,obstacles(link,boxes),index,links,budget,true);
    for(const key of Object.keys(stats))totals[key]+=stats[key];
  }
  totals.length=rounded(totals.length);
  return totals;
}

function weightMetric(metrics,weights) {
  return Object.keys(weights).reduce((sum,key)=>sum+(metrics[key]??0)*weights[key],0);
}

class Queue {
  items=[];
  push(item) {
    const list=this.items;
    let i=list.length;
    while(i>0&&list[(i-1)>>1].priority>item.priority) {
      list[i]=list[(i-1)>>1];
      i=(i-1)>>1;
    }
    list[i]=item;
  }
  pop() {
    const list=this.items,root=list[0],last=list.pop();
    if(!list.length)return root;
    let i=0;
    while(i*2+1<list.length) {
      let next=i*2+1;
      if(next+1<list.length&&list[next+1].priority<list[next].priority)next++;
      if(list[next].priority>=last.priority)break;
      list[i]=list[next];i=next;
    }
    list[i]=last;
    return root;
  }
}

function axes(low,high,features,from,to) {
  const step=Math.max(10,Math.ceil((high-low)/100)*5);
  const samples=[low,high,from,to,...features];
  for(let n=Math.ceil(low/step)*step;n<high;n+=step)samples.push(n);
  let values=[...new Set(samples.map(rounded))].filter(value=>value>=low-epsilon&&value<=high+epsilon).sort((a,b)=>a-b);
  if(values.length>44) {
    const stride=Math.ceil(values.length/41);
    values=[...new Set([from,to,...values.filter((_,i)=>i%stride===0)])].sort((a,b)=>a-b);
  }
  return values;
}

function searchRoute(link,boxes,index,links,weights,budget,margin,clearance) {
  if(samePoint(link.from,link.to))return [];
  const bounds={x0:Math.max(-maxCoordinate,Math.min(link.from.x,link.to.x)-margin),x1:Math.min(maxCoordinate,Math.max(link.from.x,link.to.x)+margin),
    y0:Math.max(-maxCoordinate,Math.min(link.from.y,link.to.y)-margin),y1:Math.min(maxCoordinate,Math.max(link.from.y,link.to.y)+margin)};
  if(!includes(bounds,segment(link.from,link.to,link.id)))return;
  const local=boxes.map(box=>({x0:box.x0-clearance,x1:box.x1+clearance,y0:box.y0-clearance,y1:box.y1+clearance})).filter(box=>bboxOverlaps(box,bounds));
  const xs=axes(bounds.x0,bounds.x1,local.flatMap(box=>[box.x0,box.x1]),link.from.x,link.to.x);
  const ys=axes(bounds.y0,bounds.y1,local.flatMap(box=>[box.y0,box.y1]),link.from.y,link.to.y);
  const width=xs.length,height=ys.length;
  const encode=(x,y,dir)=>(y*width+x)*3+dir;
  const start=encode(xs.indexOf(link.from.x),ys.indexOf(link.from.y),0);
  const finish=[xs.indexOf(link.to.x),ys.indexOf(link.to.y)];
  const costs=new Float64Array(width*height*3).fill(Infinity);
  const previous=new Int32Array(costs.length).fill(-1);
  const queue=new Queue();
  const xy=code=>({x:xs[Math.floor(code/3)%width],y:ys[Math.floor(code/3/width)]});
  const heuristic=(x,y)=>(Math.abs(link.to.x-xs[x])+Math.abs(link.to.y-ys[y]))*weights.length;
  costs[start]=0;queue.push({code:start,cost:0,priority:heuristic(xs.indexOf(link.from.x),ys.indexOf(link.from.y))});
  let expansions=0;
  while(queue.items.length&&expansions<2500&&budget.expansions>0&&budget.routing>0) {
    const {code,cost}=queue.pop();
    if(cost!==costs[code])continue;
    const cell=Math.floor(code/3),dir=code%3,x=cell%width,y=Math.floor(cell/width);
    if(x===finish[0]&&y===finish[1]) {
      const route=[];
      for(let current=code;current!==-1;current=previous[current])route.push(xy(current));
      route.reverse();
      return route.slice(1,-1).filter((p,i)=>!(near(route[i].x,p.x)&&near(p.x,route[i+2].x)||near(route[i].y,p.y)&&near(p.y,route[i+2].y)));
    }
    expansions++;budget.expansions--;
    for(const [nx,ny,nextDir] of [[x+1,y,1],[x,y+1,2],[x-1,y,1],[x,y-1,2]]) {
      if(nx<0||nx>=width||ny<0||ny>=height)continue;
      const edge=segment({x:xs[x],y:ys[y]},{x:xs[nx],y:ys[ny]},link.id);
      if(local.some(box=>bodyHit(edge,box)))continue;
      let penalty=0;
      for(const other of index.search(edge)) {
        if(other.id===edge.id)continue;
        if(--budget.routing<0)return;
        const hit=interaction(edge,other,links);
        if(hit!==undefined)penalty+=hit==='overlap'?weights.overlaps:weights.crossings;
      }
      const next=encode(nx,ny,nextDir);
      const total=cost+penalty+(edge.x1-edge.x0+edge.y1-edge.y0)*weights.length+(dir&&dir!==nextDir?weights.bends:0);
      if(total>=costs[next])continue;
      costs[next]=total;previous[next]=code;
      queue.push({code:next,cost:total,priority:total+heuristic(nx,ny)});
    }
  }
}

function optimizeRoutes(links,boxes,weights) {
  const index=buildIndex(links);
  const budget={expansions:48000,routing:1300000,comparisons:1300000};
  const changed=new Map();
  let kept=0;
  const ordered=[...links.values()].sort((a,b)=>byId(a.id,b.id));
  for(const link of ordered) {
    if(link.fixed)continue;
    if(!budget.expansions||budget.routing<=0) { kept++;continue; }
    const blocked=obstacles(link,boxes);
    const points=searchRoute(link,blocked,index,links,weights,budget,35,4)??searchRoute(link,blocked,index,links,weights,budget,95,0);
    if(!points||points.length>80) { kept++;continue; }
    const before=analyze(link,link.points,blocked,index,links,budget);
    const after=analyze(link,points,blocked,index,links,budget);
    if(after.bodyHits||weightMetric(after,weights)>weightMetric(before,weights)+epsilon) { kept++;continue; }
    if(JSON.stringify(link.points)===JSON.stringify(points))continue;
    link.points=points;
    index.set(link.id,segments(link));
    changed.set(link.id,points);
  }
  return {changed,kept};
}

function netColors(project,topology) {
  const power=new Set();
  for(const part of project.parts) {
    const pin=definition(project,part.type).power?.positive??(part.type==='voltage'?'pos':undefined);
    if(pin)power.add(topology.pinNet.get(`${part.id}.${pin}`));
  }
  const {points}=boardIndex(project);
  return new Map(topology.nets.map(net=>{
    const ground=net.index===0||net.labels?.some(name=>/^(GND|VSS|GROUND)(_|$)/.test(name));
    const supply=power.has(net)||net.labels?.some(name=>/^(VCC|VDD|VBAT|VPLUS|POWER)(_|$)/.test(name))||
      net.members.some(member=>points.get(member)?.row.endsWith('+'));
    return [net,ground?'black':supply?'red':'green'];
  }));
}

function viewLinks(project,view,topology) {
  const list=view==='schematic'
    ? schematicLinks(project,project.schematic,topology).map(link=>({...link,from:point(link.from),to:point(link.to),owners:new Set([componentId(link.a),componentId(link.b)])}))
    : physicalLinks(project,topology);
  return new Map(list.map(link=>[link.id,link]));
}

const onGrid=value=>Math.round(value/grid)*grid;
const positionsOf=(project,view)=>new Map(project.parts.map(part=>{
  const position=view==='schematic'&&Object.hasOwn(project.schematic,part.id)?{...part,...project.schematic[part.id]}:part;
  return [part.id,{x:position.x,y:position.y,rotation:position.rotation}];
}));

function relatedParts(project,topology) {
  const pairs=new Map();
  const groups=[...Object.values(project.groups),...topology.nets.filter(net=>net.index>0&&net.pins.length<=8)
    .map(net=>[...new Set(net.pins.map(componentId))])];
  for(const group of groups)for(let i=1;i<group.length;i++) {
    const pair=[group[i-1],group[i]].sort(byId);
    pairs.set(pair.join('|'),pair);
  }
  return [...pairs.values()];
}

function placeMetrics(positions,start,related) {
  let alignment=0,displacement=0,groupSpread=0;
  for(const [id,position] of positions) {
    const old=start.get(id);
    alignment+=Math.abs(position.x-onGrid(position.x))+Math.abs(position.y-onGrid(position.y));
    displacement+=Math.hypot(position.x-old.x,position.y-old.y);
  }
  for(const [a,b] of related) {
    const from=positions.get(a),to=positions.get(b);
    groupSpread+=Math.abs(from.x-to.x)+Math.abs(from.y-to.y);
  }
  return {alignment:rounded(alignment),displacement:rounded(displacement),groupSpread:rounded(groupSpread)};
}

const placementOffsets=[0,5,-5,10,-10,20,-20,35,-35,55,-55,80,-80];
const offsets=placementOffsets.flatMap(x=>placementOffsets.map(y=>({x,y})))
  .sort((a,b)=>Math.abs(a.x)+Math.abs(a.y)-Math.abs(b.x)-Math.abs(b.y));

function proposePositions(project,view,start,boxes,targets) {
  const parts=project.parts.slice().sort((a,b)=>byId(a.id,b.id));
  const occupied=[], originalBoxes=new Map(boxes.map(box=>[box.id,box]));
  const proposed=new Map(start);
  for(const part of parts)if(part.locked)occupied.push(originalBoxes.get(part.id));
  for(const part of parts) {
    if(part.locked)continue;
    const before=start.get(part.id), box=originalBoxes.get(part.id), target=targets.get(part.id);
    let placed=false;
    for(const offset of offsets) {
      const x=onGrid(target.x)+offset.x,y=onGrid(target.y)+offset.y;
      if(Math.abs(x)>maxCoordinate||Math.abs(y)>maxCoordinate)continue;
      const dx=x-before.x,dy=y-before.y;
      const moved={...box,x0:box.x0+dx,x1:box.x1+dx,y0:box.y0+dy,y1:box.y1+dy};
      if(occupied.some(other=>boxesOverlap(other,moved)))continue;
      occupied.push(moved);
      proposed.set(part.id,{x,y,rotation:before.rotation});
      placed=true;
      break;
    }
    if(!placed)return;
  }
  const draft={...project};
  if(view==='schematic') {
    draft.schematic={...project.schematic};
    for(const part of parts)if(!part.locked&&!samePoint(proposed.get(part.id),start.get(part.id)))draft.schematic[part.id]=proposed.get(part.id);
  } else {
    draft.parts=project.parts.map(part=>part.locked?part:{...part,...proposed.get(part.id)});
  }
  return draft;
}

function optimizePlacement(project,view,topology,bounds,start,related,weights,before,signature) {
  const layout=connectedPlacement(project);
  const movable=project.parts.filter(part=>!part.locked);
  if(!movable.length)return project;
  const shift=movable.reduce((sum,{id})=>({x:sum.x+start.get(id).x-layout[id].x,y:sum.y+start.get(id).y-layout[id].y}),{x:0,y:0});
  const clustered=new Map(movable.map(({id})=>[id,{x:layout[id].x+shift.x/movable.length,y:layout[id].y+shift.y/movable.length}]));
  const oldCollisions=pairs(bounds);
  const locked=new Set(project.parts.filter(part=>part.locked).map(part=>part.id));
  const canRepair=[...oldCollisions].some(pair=>pair.split('|').some(id=>!locked.has(id)));
  let best=project,bestScore=canRepair?Infinity:weightMetric(before,weights);
  for(const targets of [start,clustered]) {
    const draft=proposePositions(project,view,start,bounds,targets);
    if(!draft)continue;
    const boxes=bodies(draft,view==='schematic'?draft.schematic:null,view==='schematic');
    if([...pairs(boxes)].some(key=>!oldCollisions.has(key)))continue;
    const graph=buildNets(draft);
    if(normalizedNetlist(draft,graph)!==signature)continue;
    const metrics={...measure(viewLinks(draft,view,graph),boxes),...placeMetrics(positionsOf(draft,view),start,related)};
    const score=weightMetric(metrics,weights);
    if(score<bestScore-epsilon) { best=draft;bestScore=score; }
  }
  return best;
}

function previewBounds(project,view,boxes,links) {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  const include=({x,y})=>{
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
  };
  for(const box of boxes) {
    include({x:box.x0,y:box.y0});
    include({x:box.x1,y:box.y1});
  }
  if(view==='breadboard')for(const board of boardIndex(project).layouts) {
    for(const x of [0,board.width])for(const y of [0,board.height])include(boardPoint(board,x,y));
  }
  for(const link of links.values())for(const position of path(link))include(position);
  if(!Number.isFinite(left))return [0,0,900,483];
  return [left-42,top-42,Math.max(120,right-left+84),Math.max(100,bottom-top+84)];
}

export function autoClean(input,{mode='wires',view='breadboard',standardColors=false,weights={}}={}) {
  const started=performance.now();
  if(!['wires','arrange','full'].includes(mode)||!['breadboard','schematic'].includes(view))throw new Error('This cleanup mode is unavailable for the current view.');
  const scoring={...autoCleanWeights};
  for(const key of Object.keys(scoring)) {
    if(!Object.hasOwn(weights,key))continue;
    const value=weights[key];
    if(!Number.isFinite(value)||value<0||value>10000)throw new Error(`Invalid Auto Clean weight for ${key}`);
    scoring[key]=value;
  }
  let project=validateProject(input);
  const source=JSON.stringify(project);
  if(mode!=='wires'&&view==='breadboard'&&boardIndex(project).layouts.length)throw new Error('Use Wires Only on prototyping boards, or switch to Schematic to arrange symbols.');
  const topology=buildNets(project), signature=normalizedNetlist(project,topology);
  const initial=bodies(project,view==='schematic'?project.schematic:null,view==='schematic');
  const original=positionsOf(project,view), related=relatedParts(project,topology);
  const before={...measure(viewLinks(project,view,topology),initial),...placeMetrics(original,original,related)};
  if(mode!=='wires')project=optimizePlacement(project,view,topology,initial,original,related,scoring,before,signature);
  const graph=buildNets(project);
  const boxes=bodies(project,view==='schematic'?project.schematic:null,view==='schematic');
  const links=viewLinks(project,view,graph);
  const {changed,kept}=mode==='arrange'?{changed:new Map(),kept:0}:optimizeRoutes(links,boxes,scoring);
  const palette=standardColors?netColors(project,graph):null;
  if(view==='schematic') {
    for(const link of links.values()) {
      if(!changed.has(link.id)&&!palette)continue;
      const color=palette?.get(graph.pinNet.get(link.a))??link.color;
      project.schematicRoutes[link.id]={from:link.from,to:link.to,points:link.points,...(color?{color}:{})};
    }
  } else {
    for(const wire of project.wires) {
      if(changed.has(wire.id))wire.points=changed.get(wire.id);
      if(palette&&wire.kind!=='solder')wire.color=palette.get(graph.pinNet.get(wire.a));
    }
  }
  const result=validateProject(project);
  if(normalizedNetlist(result)!==signature)throw new Error('Auto Clean rejected a change to circuit connectivity.');
  const oldCollisions=pairs(initial);
  if([...pairs(boxes)].some(key=>!oldCollisions.has(key)))throw new Error('Auto Clean rejected a component collision.');
  const positions=positionsOf(result,view);
  for(const part of result.parts)if(part.locked) {
    const before=original.get(part.id),after=positions.get(part.id);
    if(!samePoint(before,after)||before.rotation!==after.rotation)throw new Error('Auto Clean rejected movement of a locked component.');
  }
  const after={...measure(links,boxes),...placeMetrics(positions,original,related)};
  return {project:result,changed:JSON.stringify(result)!==source,
    before:{...before,score:weightMetric(before,scoring)},after:{...after,score:weightMetric(after,scoring)},
    bounds:previewBounds(result,view,boxes,links),kept,elapsedMs:performance.now()-started};
}
