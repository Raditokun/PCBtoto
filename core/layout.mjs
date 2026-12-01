import { buildNets, definition, endpointPoint, pinPoint } from './project.mjs';

const samePoint=(a,b)=>Math.abs(a.x-b.x)<.00001&&Math.abs(a.y-b.y)<.00001;
const linkId=(a,b)=>a<b?`${a}|${b}`:`${b}|${a}`;

export function schematicLinks(project,positions=project.schematic,topology=buildNets(project)) {
  const byNet=new Map(), explicit=new Map(), endpoints=new Map();
  for(const part of project.parts) {
    const position=Object.hasOwn(positions,part.id)?{...part,...positions[part.id]}:part;
    for(const pin of definition(project,part.type).pins)endpoints.set(`${part.id}.${pin.id}`,pinPoint(position,pin));
  }
  for(const wire of project.wires) {
    const net=topology.pinNet.get(wire.a);
    if(!byNet.has(net))byNet.set(net,[]);
    byNet.get(net).push(wire);
    const id=linkId(wire.a,wire.b);
    if(!explicit.has(id))explicit.set(id,wire);
  }
  const links=[];
  for(const net of topology.nets) {
    const wires=byNet.get(net)??[];
    const pins=net.pins.slice().sort((a,b)=>endpoints.get(a).x-endpoints.get(b).x||endpoints.get(a).y-endpoints.get(b).y);
    for(let i=1;i<pins.length;i++) {
      const id=linkId(pins[i-1],pins[i]);
      const [a,b]=id.split('|');
      const from=endpoints.get(a),to=endpoints.get(b);
      const wire=explicit.get(id)??(wires.length===1?wires[0]:undefined);
      const mid=(from.x+to.x)/2;
      const saved=project.schematicRoutes?.[id];
      const points=saved&&samePoint(from,saved.from)&&samePoint(to,saved.to)?saved.points:[{x:mid,y:from.y},{x:mid,y:to.y}];
      links.push({id,a,b,from,to,points,wire,net,color:saved?.color??wire?.color});
    }
  }
  return links;
}

const grid = n=>Math.round(n/5)*5;

export function routeCircuitWire(project,a,b,positions) {
  const from=endpointPoint(project,a,positions), to=endpointPoint(project,b,positions);
  if(!from||!to)return [];
  const ids=new Set([a.split('.')[0],b.split('.')[0]]);
  const obstacles=project.parts.filter(part=>!ids.has(part.id)).map(item=>{
    const part=positions?.[item.id]??item;
    const pins=definition(project,item.type).pins;
    const turn=(part.rotation??item.rotation)%180!==0;
    const extentX=Math.max(13,...pins.map(pin=>Math.abs(turn?pin.y:pin.x)-8));
    const extentY=Math.max(12,...pins.map(pin=>Math.abs(turn?pin.x:pin.y)-5));
    return [part.x-extentX,part.y-extentY,part.x+extentX,part.y+extentY];
  });
  const crosses=(a,b,[x0,y0,x1,y1])=>a.x===b.x?a.x>x0&&a.x<x1&&Math.max(a.y,b.y)>y0&&Math.min(a.y,b.y)<y1:a.y>y0&&a.y<y1&&Math.max(a.x,b.x)>x0&&Math.min(a.x,b.x)<x1;
  const candidates=[[{x:from.x,y:to.y}],[{x:to.x,y:from.y}]];
  if(from.x===to.x||from.y===to.y)candidates.unshift([]);
  for(const delta of [0,15,-15,30,-30,55,-55]) {
    const x=grid((from.x+to.x)/2+delta), y=grid((from.y+to.y)/2+delta);
    candidates.push([{x,y:from.y},{x,y:to.y}],[{x:from.x,y},{x:to.x,y}]);
  }
  const score=bends=>{
    const path=[from,...bends,to];
    return path.slice(1).reduce((total,point,index)=>{
      const start=path[index];
      const distance=Math.abs(point.x-start.x)+Math.abs(point.y-start.y);
      return total+distance+(distance?obstacles.filter(box=>crosses(start,point,box)).length*210:0);
    },bends.length*4);
  };
  let route=candidates[0],best=score(route);
  for(const candidate of candidates.slice(1)){
    const value=score(candidate);
    if(value<best){best=value;route=candidate;}
  }
  return route.filter((point,index)=>{
    const prev=route[index-1]??from;
    return !(point.x===prev.x&&point.y===prev.y||point.x===to.x&&point.y===to.y);
  });
}

export function connectedPlacement(project,topology=buildNets(project)) {
  const neighbors=new Map(project.parts.map(part=>[part.id,new Set()]));
  for(const net of topology.nets) {
    const ids=[...new Set(net.pins.map(pin=>pin.split('.')[0]))];
    if(net.id==='GND'||ids.length>8)continue;
    for(const a of ids)for(const b of ids)if(a!==b)neighbors.get(a).add(b);
  }
  const remaining=new Set(project.parts.map(part=>part.id));
  const ordering=project.parts.slice().sort((a,b)=>Number(definition(project,b.type).category==='Sources')-Number(definition(project,a.type).category==='Sources')||neighbors.get(b.id).size-neighbors.get(a.id).size);
  const placements={};
  let nextRow=0;
  for(const root of ordering) {
    if(!remaining.delete(root.id))continue;
    const queue=[[root.id,0]];
    const rows=new Map();
    let height=1;
    for(let index=0;index<queue.length;index++) {
      const [id,depth]=queue[index];
      const column=depth%6;
      const row=(rows.get(depth)??0)+Math.floor(depth/6)*3;
      rows.set(depth,(rows.get(depth)??0)+1);
      height=Math.max(height,row+1);
      const lane=nextRow+row;
      placements[id]={x:160+Math.floor(lane/42)*940+column*130,y:112+(lane%42)*105,rotation:0};
      for(const neighbor of neighbors.get(id))if(remaining.delete(neighbor))queue.push([neighbor,depth+1]);
    }
    nextRow+=height;
  }
  return placements;
}
