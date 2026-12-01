import { buildNets, definition, endpointPoint, validateProject } from './project.mjs';
import { boardIndex, boardPoint } from './prototyping.mjs';
import { connectedPlacement, schematicLinks } from './layout.mjs';
import { conventionalPlacement, conventionMetrics, electricalRoles, layoutContext, readConventions } from './auto-clean-conventions.mjs';
import { normalizeObjectives, readObjectives } from './auto-clean-objectives.mjs';
export { autoCleanWeights } from './auto-clean-objectives.mjs';

const epsilon=0.00001;
const grid=5;
const maxCoordinate=10000;
const standardMovement=480;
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
const searchLimits=Object.freeze({timeMs:4500,expansions:48000,routeChecks:1300000,geometryChecks:2000000});

class CleanupStopped extends Error {
  constructor(status,message) { super(message);this.status=status; }
}

function cleanupControl(limits,signal,shouldCancel,started) {
  const config={...searchLimits,...limits};
  for(const key of Object.keys(searchLimits)) {
    if(!Number.isInteger(config[key])||config[key]<1||config[key]>searchLimits[key])throw new Error('Invalid Auto Clean limit: '+key);
  }
  let checkpoints=0;
  const check=(force=false)=>{
    if(!force&&++checkpoints%64!==0)return;
    if(signal?.aborted||shouldCancel?.())throw new CleanupStopped('cancelled','Optimization cancelled.');
    if(performance.now()-started>=config.timeMs)throw new CleanupStopped('limited','Optimization reached its time limit.');
  };
  return {config,check};
}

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
    const position=positions&&Object.hasOwn(positions,part.id)?positions[part.id]:part;
    const {x,y}=position;
    const rotation=position.rotation??part.rotation;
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
  return {a,b,id,dx:b.x-a.x,dy:b.y-a.y,x0:Math.min(a.x,b.x),y0:Math.min(a.y,b.y),x1:Math.max(a.x,b.x),y1:Math.max(a.y,b.y)};
}

function segments(link,points=link.points) {
  if(link.cachedPoints===points&&link.edges)return link.edges;
  const edges=[];
  let previous=link.from;
  for(let i=0;i<=points.length;i++) {
    const next=i===points.length?link.to:points[i];
    if(samePoint(previous,next))continue;
    edges.push(segment(previous,next,link.id));
    previous=next;
  }
  if(points===link.points) {
    link.cachedPoints=points;
    link.edges=edges;
  }
  return edges;
}

const delta=(a,b)=>({x:a.x-b.x,y:a.y-b.y});

function interaction(first,second,links,classifyOnly=false) {
  if(first.id===second.id||!bboxOverlaps(first,second))return;
  const {dx:rx,dy:ry}=first,{dx:sx,dy:sy}=second;
  const x=second.a.x-first.a.x,y=second.a.y-first.a.y;
  const determinant=rx*sy-ry*sx;
  if(near(determinant,0)) {
    if(!near(x*ry-y*rx,0))return;
    const overlap=Math.abs(rx)>Math.abs(ry)
      ? Math.min(first.x1,second.x1)-Math.max(first.x0,second.x0)
      : Math.min(first.y1,second.y1)-Math.max(first.y0,second.y0);
    return overlap>epsilon?'overlap':undefined;
  }
  const t=(x*sy-y*sx)/determinant,u=(x*ry-y*rx)/determinant;
  if(t< -epsilon||t>1+epsilon||u< -epsilon||u>1+epsilon)return;
  const px=first.a.x+t*rx,py=first.a.y+t*ry;
  const a=links.get(first.id),b=links.get(second.id);
  if((a.a===b.a||a.a===b.b)&&near(px,a.from.x)&&near(py,a.from.y)||
     (a.b===b.a||a.b===b.b)&&near(px,a.to.x)&&near(py,a.to.y))return;
  return classifyOnly?'crossing':`${rounded(px)},${rounded(py)}`;
}

function indexSegments() {
  const buckets=new Map(),wide=new Set(),byLink=new Map();
  let visitId=0,total=0;
  // The stride is wider than the supported workspace in 64-unit cells.
  const key=(x,y)=>x*1024+y;
  function update(item,add) {
    const x0=Math.floor(item.x0/64),x1=Math.floor(item.x1/64),y0=Math.floor(item.y0/64),y1=Math.floor(item.y1/64);
    if((x1-x0+1)*(y1-y0+1)>64) {
      if(add)wide.add(item);
      else wide.delete(item);
      return;
    }
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
      const id=key(x,y);
      let bucket=buckets.get(id);
      if(add) {
        if(!bucket)buckets.set(id,bucket=new Set());
        bucket.add(item);
      } else {
        bucket.delete(item);
        if(!bucket.size)buckets.delete(id);
      }
    }
  }
  return {
    set(link,list) {
      const previous=byLink.get(link);
      const size=total-(previous?.length??0)+list.length;
      if(size>6000)return false;
      if(previous)for(const item of previous)update(item,false);
      total=size;
      byLink.set(link,list);
      for(const item of list)update(item,true);
      return true;
    },
    visit(edge,margin,consume) {
      const x0=Math.floor((edge.x0-margin)/64),x1=Math.floor((edge.x1+margin)/64);
      const y0=Math.floor((edge.y0-margin)/64),y1=Math.floor((edge.y1+margin)/64);
      if((x1-x0+1)*(y1-y0+1)>64) {
        for(const list of byLink.values())for(const item of list)if(consume(item)===false)return;
        return;
      }
      const stamp=++visitId;
      for(const item of wide)if(consume(item)===false)return;
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
        const bucket=buckets.get(key(x,y));
        if(!bucket)continue;
        for(const item of bucket) {
          if(item.visitId===stamp)continue;
          item.visitId=stamp;
          if(consume(item)===false)return;
        }
      }
    }
  };
}

function obstacles(link,boxes) {
  return boxes.filter(box=>!link.owners.has(box.id));
}

const expanded=(box,margin)=>({x0:box.x0-margin,x1:box.x1+margin,y0:box.y0-margin,y1:box.y1+margin});

function parallelCrowding(a,b,gap) {
  if(!gap||a.id===b.id)return 0;
  const horizontal=near(a.y0,a.y1)&&near(b.y0,b.y1);
  const vertical=near(a.x0,a.x1)&&near(b.x0,b.x1);
  if(!horizontal&&!vertical)return 0;
  const distance=horizontal?Math.abs(a.y0-b.y0):Math.abs(a.x0-b.x0);
  if(distance<=epsilon||distance>=gap)return 0;
  const overlap=horizontal?Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0):Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0);
  return Math.max(0,overlap)*(gap-distance)/gap;
}

function bodyHit(edge,box) {
  if(!bboxOverlaps(edge,box))return false;
  const {a,dx,dy}=edge;
  if(near(dx,0))return a.x>box.x0+epsilon&&a.x<box.x1-epsilon&&
    (near(dy,0)?a.y>box.y0+epsilon&&a.y<box.y1-epsilon:Math.min(edge.y1,box.y1)-Math.max(edge.y0,box.y0)>Math.abs(dy)*epsilon);
  if(near(dy,0))return a.y>box.y0+epsilon&&a.y<box.y1-epsilon&&
    Math.min(edge.x1,box.x1)-Math.max(edge.x0,box.x0)>Math.abs(dx)*epsilon;
  const left=(box.x0-a.x)/dx,right=(box.x1-a.x)/dx,top=(box.y0-a.y)/dy,bottom=(box.y1-a.y)/dy;
  return Math.min(1,Math.max(left,right),Math.max(top,bottom))-Math.max(0,Math.min(left,right),Math.min(top,bottom))>epsilon;
}

function analyze(link,points,boxes,index,links,budget,rules,onlyPrevious=false) {
  const edges=segments(link,points);
  const stats={length:0,bends:0,diagonal:0,bodyHits:0,crossings:0,overlaps:0,parallel:0,clearance:0};
  const crossings=new Map();
  for(const [i,edge] of edges.entries()) {
    budget.check();
    const {dx,dy}=edge;
    stats.length+=Math.hypot(dx,dy);
    if(!near(dx,0)&&!near(dy,0))stats.diagonal++;
    if(i) {
      const last=edges[i-1];
      if(!near(last.dx*dy-last.dy*dx,0)||last.dx*dx+last.dy*dy<0)stats.bends++;
    }
    for(const box of boxes) {
      if(link.owners.has(box.id))continue;
      if(bodyHit(edge,box))stats.bodyHits++;
      else if(box.clearance&&bodyHit(edge,box.clearance))stats.clearance++;
    }
    index?.visit(edge,rules.parallelSpacing,other=>{
      if(other.id===edge.id||onlyPrevious&&byId(other.id,edge.id)>=0)return;
      if(--budget.comparisons<0)throw new CleanupStopped('limited','Optimization reached its geometry budget.');
      if((budget.comparisons&255)===0)budget.check(true);
      stats.parallel+=parallelCrowding(edge,other,rules.parallelSpacing);
      const hit=interaction(edge,other,links);
      if(hit==='overlap')stats.overlaps++;
      else if(hit!==undefined) {
        if(!crossings.has(other.id))crossings.set(other.id,new Set());
        crossings.get(other.id).add(hit);
      }
    });
  }
  for(const set of crossings.values())stats.crossings+=set.size;
  return stats;
}

function buildIndex(links,check) {
  const index=indexSegments();
  for(const link of links.values()) {
    check();
    if(!index.set(link.id,segments(link)))throw new CleanupStopped('limited','The layout exceeds 6,000 wire segments.');
  }
  return index;
}

function measure(links,boxes,rules,{check,config},index=buildIndex(links,check)) {
  const totals={crossings:0,overlaps:0,length:0,bends:0,bodyHits:0,diagonal:0,parallel:0,clearance:0,collisions:pairs(boxes).size};
  const budget={comparisons:config.geometryChecks,check};
  prepareClearance(boxes,rules);
  for(const link of links.values()) {
    const stats=analyze(link,link.points,boxes,index,links,budget,rules,true);
    for(const key of Object.keys(stats))totals[key]+=stats[key];
  }
  totals.length=rounded(totals.length);
  return totals;
}

function prepareClearance(boxes,rules) {
  if(rules.bodyClearance)for(const box of boxes)if(!box.clearance)box.clearance=expanded(box,rules.bodyClearance);
}

function weightMetric(metrics,weights) {
  let score=0;
  for(const key in weights)score+=(metrics[key]??0)*weights[key];
  return score;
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

function interactionCost(edge,index,links,weights,budget,rules) {
  let cost=0;
  index.visit(edge,rules.parallelSpacing,other=>{
    if(other.id===edge.id)return;
    if(budget.routing<=0||budget.routing<=budget.routeFloor) { cost=Infinity;return false; }
    budget.routing--;
    const hit=interaction(edge,other,links,true);
    if(hit!==undefined)cost+=hit==='overlap'?weights.overlaps:weights.crossings;
    cost+=parallelCrowding(edge,other,rules.parallelSpacing)*weights.parallel;
  });
  return cost;
}

function searchRoute(link,boxes,index,links,weights,budget,rules,margin,clearance,scratch) {
  if(samePoint(link.from,link.to))return [];
  const bounds={x0:Math.max(-maxCoordinate,Math.min(link.from.x,link.to.x)-margin),x1:Math.min(maxCoordinate,Math.max(link.from.x,link.to.x)+margin),
    y0:Math.max(-maxCoordinate,Math.min(link.from.y,link.to.y)-margin),y1:Math.min(maxCoordinate,Math.max(link.from.y,link.to.y)+margin)};
  if(!includes(bounds,segment(link.from,link.to,link.id)))return;
  const area=expanded(bounds,clearance);
  const local=boxes.filter(box=>bboxOverlaps(box,area)).map(box=>expanded(box,clearance));
  if(budget.routing<=budget.routeFloor)return;
  const xs=axes(bounds.x0,bounds.x1,local.flatMap(box=>[box.x0,box.x1]),link.from.x,link.to.x);
  const ys=axes(bounds.y0,bounds.y1,local.flatMap(box=>[box.y0,box.y1]),link.from.y,link.to.y);
  const width=xs.length,height=ys.length;
  const encode=(x,y,dir)=>(y*width+x)*3+dir;
  const start=encode(xs.indexOf(link.from.x),ys.indexOf(link.from.y),0);
  const finish=[xs.indexOf(link.to.x),ys.indexOf(link.to.y)];
  const {costs,previous,edgeCosts,queue}=scratch;
  costs.fill(Infinity,0,width*height*3);
  previous.fill(-1,0,width*height*3);
  edgeCosts.fill(NaN,0,width*height*2);
  queue.items.length=0;
  const xy=code=>({x:xs[Math.floor(code/3)%width],y:ys[Math.floor(code/3/width)]});
  const heuristic=(x,y)=>(Math.abs(link.to.x-xs[x])+Math.abs(link.to.y-ys[y]))*weights.length;
  costs[start]=0;queue.push({code:start,cost:0,priority:heuristic(xs.indexOf(link.from.x),ys.indexOf(link.from.y))});
  let expansions=0;
  while(queue.items.length&&expansions<2500&&budget.expansions>0&&budget.routing>budget.routeFloor) {
    budget.check();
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
    for(let step=0;step<4;step++) {
      const nextDir=step%2+1;
      const nx=x+(step===0?1:step===2?-1:0),ny=y+(step===1?1:step===3?-1:0);
      if(nx<0||nx>=width||ny<0||ny>=height)continue;
      const cacheKey=(Math.min(y,ny)*width+Math.min(x,nx))*2+nextDir-1;
      let edgeCost=edgeCosts[cacheKey];
      if(Number.isNaN(edgeCost)) {
        const edge=segment({x:xs[x],y:ys[y]},{x:xs[nx],y:ys[ny]},link.id);
        edgeCost=Infinity;
        if(!local.some(box=>bodyHit(edge,box))) {
          edgeCost=(edge.x1-edge.x0+edge.y1-edge.y0)*weights.length+interactionCost(edge,index,links,weights,budget,rules);
          if(budget.routing<=budget.routeFloor)return;
        }
        edgeCosts[cacheKey]=edgeCost;
      }
      const next=encode(nx,ny,nextDir);
      const total=cost+edgeCost+(dir&&dir!==nextDir?weights.bends:0);
      if(total>=costs[next])continue;
      costs[next]=total;previous[next]=code;
      queue.push({code:next,cost:total,priority:total+heuristic(nx,ny)});
    }
  }
}

function quickRoutes({from,to},blocked,rules) {
  const aligned=near(from.x,to.x)||near(from.y,to.y);
  const routes=aligned?[[]]:[[{x:to.x,y:from.y}],[{x:from.x,y:to.y}]];
  if(aligned) {
    // For a straight obstruction, try running just outside the bodies on either side.
    const vertical=near(from.x,to.x),straight=segment(from,to,'');
    let low=Infinity,high=-Infinity;
    for(const box of blocked)if(bodyHit(straight,box)) {
      low=Math.min(low,vertical?box.x0:box.y0);
      high=Math.max(high,vertical?box.x1:box.y1);
    }
    const gap=Math.max(grid,rules.bodyClearance);
    if(low!==Infinity) {
      for(const lane of [low-gap,high+gap])routes.push(vertical?[{x:lane,y:from.y},{x:lane,y:to.y}]:
        [{x:from.x,y:lane},{x:to.x,y:lane}]);
    }
  } else {
    const x=onGrid((from.x+to.x)/2),y=onGrid((from.y+to.y)/2);
    if(!near(x,from.x)&&!near(x,to.x))routes.push([{x,y:from.y},{x,y:to.y}]);
    if(!near(y,from.y)&&!near(y,to.y))routes.push([{x:from.x,y},{x:to.x,y}]);
  }
  return routes;
}

function optimizeRoutes(links,boxes,weights,rules,index,budget,geometryChecks) {
  const {check}=budget;
  prepareClearance(boxes,rules);
  budget.comparisons=geometryChecks;
  const changed=new Map();
  const ordered=[...links.values()].sort((a,b)=>byId(a.id,b.id));
  let scratch;
  for(const detailed of [false,true])for(const link of ordered) {
    check();
    if(link.fixed)continue;
    if(budget.comparisons<=0||detailed&&(!budget.expansions||budget.routing<=0))break;
    const blocked=obstacles(link,boxes);
    let best=link.points;
    try {
      const before=analyze(link,link.points,blocked,index,links,budget,rules);
      let score=weightMetric(before,weights),bestMetrics=before;
      function consider(points) {
        if(!points||points.length>80||points.some(p=>Math.abs(p.x)>maxCoordinate||Math.abs(p.y)>maxCoordinate))return;
        if(points.length===link.points.length&&points.every((p,i)=>samePoint(p,link.points[i])))return;
        const stats=analyze(link,points,blocked,index,links,budget,rules);
        if(stats.bodyHits||stats.overlaps>before.overlaps)return;
        const value=weightMetric(stats,weights);
        if(value<score-epsilon) { best=points;bestMetrics=stats;score=value; }
      }
      if(!detailed)for(const points of quickRoutes(link,blocked,rules))consider(points);
      // Reserve detailed search for obstructed or interacting paths. Large layouts get a per-wire cap.
      const manhattan=Math.abs(link.to.x-link.from.x)+Math.abs(link.to.y-link.from.y);
      const worthSearching=bestMetrics.bodyHits||bestMetrics.overlaps||bestMetrics.crossings||bestMetrics.parallel||
        bestMetrics.diagonal||bestMetrics.length>manhattan+epsilon;
      if(detailed&&worthSearching) {
        budget.routeFloor=Math.max(0,budget.routing-(links.size>100?9000:22000));
        scratch??={costs:new Float64Array(44*44*3),previous:new Int32Array(44*44*3),
          edgeCosts:new Float64Array(44*44*2),queue:new Queue()};
        consider(searchRoute(link,blocked,index,links,weights,budget,rules,35,rules.bodyClearance,scratch));
        if(bestMetrics.bodyHits)consider(searchRoute(link,blocked,index,links,weights,budget,rules,95,0,scratch));
      }
    } catch(error) {
      if(budget.comparisons>=0||!(error instanceof CleanupStopped)||error.status!=='limited')throw error;
    }
    if(best===link.points)continue;
    const edges=segments(link,best);
    if(!index.set(link.id,edges))continue;
    link.points=best;
    link.cachedPoints=best;
    link.edges=edges;
    changed.set(link.id,best);
  }
  return changed;
}

function netColors(project,topology) {
  return new Map([...electricalRoles(project,topology)].map(([net,role])=>[net,{ground:'black',power:'red',signal:'green'}[role]]));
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
  let alignment=0,displacement=0,groupSpread=0,excessDisplacement=0;
  for(const [id,position] of positions) {
    const old=start.get(id);
    alignment+=Math.abs(position.x-onGrid(position.x))+Math.abs(position.y-onGrid(position.y));
    const movement=Math.hypot(position.x-old.x,position.y-old.y);
    displacement+=movement;
    excessDisplacement+=Math.max(0,movement-standardMovement);
  }
  for(const [a,b] of related) {
    const from=positions.get(a),to=positions.get(b);
    groupSpread+=Math.abs(from.x-to.x)+Math.abs(from.y-to.y);
  }
  return {alignment:rounded(alignment),displacement:rounded(displacement),groupSpread:rounded(groupSpread),excessDisplacement:rounded(excessDisplacement)};
}

const placementOffsets=[0,5,-5,10,-10,20,-20,35,-35,55,-55,80,-80];
const offsets=placementOffsets.flatMap(x=>placementOffsets.map(y=>({x,y})))
  .sort((a,b)=>Math.abs(a.x)+Math.abs(a.y)-Math.abs(b.x)-Math.abs(b.y));

function proposePositions(project,view,start,boxes,targets,spacing,maxMove,check) {
  const parts=project.parts.slice().sort((a,b)=>byId(a.id,b.id));
  const occupied=[], originalBoxes=new Map(boxes.map(box=>[box.id,box]));
  const proposed=new Map(start);
  for(const part of parts)if(part.locked)occupied.push(originalBoxes.get(part.id));
  for(const part of parts) {
    check();
    if(part.locked)continue;
    const before=start.get(part.id), box=originalBoxes.get(part.id), requested=targets.get(part.id);
    const shift=delta(requested,before);
    const scale=Math.min(1,Math.max(0,maxMove-grid)/Math.max(1,Math.hypot(shift.x,shift.y)));
    const target={x:before.x+shift.x*scale,y:before.y+shift.y*scale,rotation:requested.rotation};
    const rotation=target.rotation??before.rotation;
    const swapped=(rotation-before.rotation)%180!==0;
    const width=(swapped?box.y1-box.y0:box.x1-box.x0)/2;
    const height=(swapped?box.x1-box.x0:box.y1-box.y0)/2;
    let placed=false;
    for(const gap of spacing?[spacing,0]:[0]) {
      for(const offset of offsets) {
        check();
        const x=onGrid(target.x)+offset.x,y=onGrid(target.y)+offset.y;
        if(Math.abs(x)>maxCoordinate||Math.abs(y)>maxCoordinate||Math.hypot(x-before.x,y-before.y)>maxMove)continue;
        const moved={id:box.id,x0:x-width,x1:x+width,y0:y-height,y1:y+height};
        const clearance=gap?expanded(moved,gap):moved;
        if(occupied.some(other=>boxesOverlap(other,clearance)))continue;
        occupied.push(moved);
        proposed.set(part.id,{x,y,rotation});
        placed=true;
        break;
      }
      if(placed)break;
    }
    if(!placed)return;
  }
  const draft={...project};
  if(view==='schematic') {
    draft.schematic={...project.schematic};
    for(const part of parts) {
      const next=proposed.get(part.id),old=start.get(part.id);
      if(!part.locked&&(!samePoint(next,old)||next.rotation!==old.rotation))draft.schematic[part.id]=next;
    }
  } else {
    draft.parts=project.parts.map(part=>part.locked?part:{...part,...proposed.get(part.id)});
  }
  return draft;
}

function placementMetrics(boxes,positions,start,related,context,control) {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const box of boxes) {
    left=Math.min(left,box.x0);top=Math.min(top,box.y0);
    right=Math.max(right,box.x1);bottom=Math.max(bottom,box.y1);
  }
  return {...placeMetrics(positions,start,related),footprint:boxes.length?(right-left)*(bottom-top):0,
    ...conventionMetrics(positions,boxes,context,control.check)};
}

function assessPlacement(links,boxes,positions,start,related,context,control,index) {
  return {...measure(links,boxes,context.rules,control,index),...placementMetrics(boxes,positions,start,related,context,control)};
}

function placementCandidates(project,view,topology,bounds,start,related,weights,baseline,context,control) {
  const movable=project.parts.filter(part=>!part.locked);
  if(!movable.length)return [];
  const layout=connectedPlacement(project,topology);
  const shift=movable.reduce((sum,{id})=>({x:sum.x+start.get(id).x-layout[id].x,y:sum.y+start.get(id).y-layout[id].y}),{x:0,y:0});
  const clustered=new Map(movable.map(({id})=>[id,{x:layout[id].x+shift.x/movable.length,y:layout[id].y+shift.y/movable.length}]));
  const shortlist=[];
  const moveLimit=context.rules.maxDisplacement;
  const existingLimit=moveLimit??maxCoordinate*3;
  const attempts=[[start,0,existingLimit],[clustered,0,existingLimit]];
  if(context.rules.spacing||context.ranks.size||context.symmetric.length||context.supplies.length||context.orientations.size||context.rules.grouping&&context.groups.length) {
    attempts.push([conventionalPlacement(clustered,start,context),context.rules.spacing,moveLimit??standardMovement]);
  }
  for(const [targets,spacing,maxMove] of attempts) {
    control.check(true);
    const draft=proposePositions(project,view,start,bounds,targets,spacing,maxMove,control.check);
    if(!draft)continue;
    const positions=positionsOf(draft,view);
    if([...positions].every(([id,p])=>samePoint(p,start.get(id))&&p.rotation===start.get(id).rotation))continue;
    if(shortlist.some(candidate=>[...positions].every(([id,p])=>samePoint(p,candidate.positions.get(id))&&p.rotation===candidate.positions.get(id).rotation)))continue;
    const boxes=bodies(draft,view==='schematic'?draft.schematic:null,view==='schematic');
    const collisions=pairs(boxes);
    if([...collisions].some(key=>!baseline.has(key)))continue;
    const links=viewLinks(draft,view,topology);
    const metrics=placementMetrics(boxes,positions,start,related,context,control);
    // Rank drafts by endpoint separation and placement conventions before spending an intersection pass.
    metrics.length=0;
    for(const link of links.values())metrics.length+=Math.hypot(link.from.x-link.to.x,link.from.y-link.to.y);
    const score=weightMetric(metrics,weights);
    shortlist.push({draft,boxes,links,positions,score,span:metrics.length,collisions:collisions.size});
  }
  shortlist.sort((a,b)=>a.collisions-b.collisions||a.score-b.score);
  const preferred=shortlist[0];
  if(!preferred||!baseline.size)return shortlist;
  // A repair with much shorter pin separation can avoid hundreds of long detours.
  const compact=shortlist.reduce((best,candidate)=>candidate.collisions===best.collisions&&candidate.span<best.span?candidate:best,preferred);
  if(compact.span<preferred.span*.6)return [compact,...shortlist.filter(candidate=>candidate!==compact)];
  return shortlist;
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

function contextFor(project,topology,view,rules,mode) {
  // Routing alone cannot affect placement conventions.
  const selected=mode==='wires'?{...rules,signalFlow:false,powerGround:false,grouping:false,symmetry:false,orientation:false,spacing:0}:rules;
  return layoutContext(project,topology,view,selected);
}

export function measureAutoClean(input,{view='breadboard',mode='wires',conventions}={}) {
  const project=validateProject(input),topology=buildNets(project);
  const context=contextFor(project,topology,view,readConventions(conventions),mode);
  const positions=positionsOf(project,view);
  return assessPlacement(viewLinks(project,view,topology),bodies(project,view==='schematic'?project.schematic:null,view==='schematic'),
    positions,positions,context.rules.grouping?relatedParts(project,topology):[],context,{check:()=>{},config:searchLimits});
}

const guardedMetrics=['crossings','overlaps','length','bends','bodyHits','diagonal','displacement','footprint'];
function dominates(a,b) {
  return guardedMetrics.every(key=>a[key]<=b[key]+epsilon)&&guardedMetrics.some(key=>a[key]<b[key]-epsilon);
}

function materialize(draft,links,changed,schematic,palette,topology) {
  let recolored=false;
  if(schematic) {
    const schematicRoutes={...draft.schematicRoutes};
    for(const link of links.values()) {
      const color=palette?.get(topology.pinNet.get(link.a))??link.color;
      if(color!==link.color)recolored=true;
      if(!changed.has(link.id)&&color===link.color)continue;
      schematicRoutes[link.id]={from:link.from,to:link.to,points:link.points,...(color?{color}:{})};
    }
    return {project:{...draft,schematicRoutes},recolored};
  }
  const wires=draft.wires.map(wire=>{
    const color=wire.kind==='solder'?wire.color:palette?.get(topology.pinNet.get(wire.a))??wire.color;
    if(color!==wire.color)recolored=true;
    if(!changed.has(wire.id)&&color===wire.color)return wire;
    return {...wire,points:changed.get(wire.id)??wire.points,color};
  });
  return {project:{...draft,wires},recolored};
}

export function autoClean(input,{mode='wires',view='breadboard',standardColors=false,preset='balanced',weights={},thresholds={},conventions,limits,signal,shouldCancel}={}) {
  const started=performance.now();
  if(!['wires','arrange','full'].includes(mode)||!['breadboard','schematic'].includes(view))throw new Error('This cleanup mode is unavailable for the current view.');
  const objectives=readObjectives(preset,weights,thresholds);
  const rules=readConventions(conventions),control=cleanupControl(limits,signal,shouldCancel,started);
  const {config,check}=control;
  const snapshot=validateProject(input);
  if(mode!=='wires'&&view==='breadboard'&&boardIndex(snapshot).layouts.length)throw new Error('Use Wires Only on prototyping boards, or switch to Schematic to arrange symbols.');
  const schematic=view==='schematic';
  let before=null,initialBounds=[0,0,900,483],search=null,best;
  const unchanged=(status,reason)=>({project:snapshot,changed:false,status,reason,before,after:before,
    bounds:initialBounds,kept:0,search,elapsedMs:performance.now()-started});
  const improved=reason=>({...best,changed:true,before,status:'improved',reason,search,elapsedMs:performance.now()-started});
  try {
    check(true);
    const topology=buildNets(snapshot),signature=normalizedNetlist(snapshot,topology);
    const context=contextFor(snapshot,topology,view,rules,mode);
    const initial=bodies(snapshot,schematic?snapshot.schematic:null,schematic);
    const original=positionsOf(snapshot,view),related=context.rules.grouping?relatedParts(snapshot,topology):[];
    const oldLinks=viewLinks(snapshot,view,topology);
    initialBounds=previewBounds(snapshot,view,initial,oldLinks);
    const initialIndex=buildIndex(oldLinks,check);
    before=assessPlacement(oldLinks,initial,original,original,related,context,control,initialIndex);
    const {weights:scoring,withinThresholds}=normalizeObjectives(objectives,before,snapshot.parts.length,oldLinks.size);
    before.score=weightMetric(before,scoring);
    const oldCollisions=pairs(initial);
    const palette=standardColors?netColors(snapshot,topology):null;
    const originalCandidate={draft:snapshot,boxes:initial,links:oldLinks,positions:original,index:initialIndex};
    const candidates=mode==='wires'?[originalCandidate]:
      placementCandidates(snapshot,view,topology,initial,original,related,scoring,oldCollisions,context,control)
        .slice(0,mode==='arrange'||before.collisions>0?2:1);
    if(mode==='full'||mode==='arrange'&&palette)candidates.push(originalCandidate);
    const routeWeights=Object.fromEntries(['crossings','overlaps','length','bends','diagonal','bodyHits','parallel','clearance']
      .map(key=>[key,scoring[key]]));
    let remainingExpansions=config.expansions,remainingChecks=config.routeChecks,rejection;
    for(const [number,{draft,boxes,links,positions,index:cachedIndex}] of candidates.entries()) {
      check(true);
      if(draft===snapshot&&best&&best.after.collisions<before.collisions)break;
      if(mode==='full'&&number>0&&draft!==snapshot&&best&&best.after.collisions===0)continue;
      const index=cachedIndex??buildIndex(links,check);
      const allocate=limit=>number===candidates.length-1||before.collisions>0?limit:Math.ceil(limit*.65);
      const expansions=allocate(remainingExpansions),routing=allocate(remainingChecks);
      const budget={expansions,routing,check};
      const changes=mode==='arrange'?new Map():optimizeRoutes(links,boxes,routeWeights,rules,index,budget,config.geometryChecks);
      if(mode!=='arrange') {
        remainingExpansions-=expansions-budget.expansions;
        remainingChecks-=routing-budget.routing;
        search={expansions:config.expansions-remainingExpansions,routeChecks:config.routeChecks-remainingChecks,
          exhausted:!remainingExpansions||!remainingChecks||budget.comparisons<=0};
      }
      if(draft===snapshot&&!changes.size&&!palette)continue;
      const after=assessPlacement(links,boxes,positions,original,related,context,control,index);
      after.score=weightMetric(after,scoring);
      const incumbent=best?.after??before;
      const repair=after.collisions<incumbent.collisions;
      const better=after.collisions===incumbent.collisions&&!dominates(incumbent,after)&&
        (after.score<incumbent.score-epsilon||near(after.score,incumbent.score)&&dominates(after,incumbent));
      const colorsOnly=palette&&draft===snapshot&&!changes.size&&!best;
      if(!withinThresholds(after)||!repair&&!better&&!colorsOnly)continue;
      const {project,recolored}=materialize(draft,links,changes,schematic,palette,topology);
      if(!repair&&!better&&!recolored)continue;
      let result;
      try { result=validateProject(project); }
      catch(error) { rejection='Invalid layout candidate. '+error.message;continue; }
      if(normalizedNetlist(result)!==signature) { rejection='The candidate changed circuit connectivity.';continue; }
      if([...pairs(boxes)].some(key=>!oldCollisions.has(key)))continue;
      const verified=positionsOf(result,view);
      if(result.parts.some(part=>part.locked&&(!samePoint(original.get(part.id),verified.get(part.id))||
        original.get(part.id).rotation!==verified.get(part.id).rotation)))continue;
      const bounds=previewBounds(result,view,boxes,links);
      check(true);
      best={project:result,after,bounds,kept:mode==='arrange'?0:[...links.values()].filter(link=>!link.fixed).length-changes.size};
    }
    if(best)return improved(search?.exhausted?'Search budget reached. Kept the validated improvement.':null);
    if(rejection)return unchanged('rejected',rejection);
    return unchanged(search?.exhausted?'limited':'unchanged',search?.exhausted?
      'The search budget ended before finding a better layout.':'No candidate improved the layout within the regression limits.');
  } catch(error) {
    if(error instanceof CleanupStopped)return error.status==='limited'&&best?improved(error.message+' Kept the validated improvement.'):
      unchanged(error.status,error.message);
    throw error;
  }
}
