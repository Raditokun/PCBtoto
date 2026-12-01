import { definition } from './project.mjs';
import { boardIndex } from './prototyping.mjs';

export const layoutConventions=Object.freeze({
  signalFlow:true,powerGround:true,grouping:true,symmetry:true,orientation:true,
  spacing:22,parallelSpacing:9,bodyClearance:6,maxDisplacement:null
});

export function readConventions(options={}) {
  const rules={...layoutConventions,...options};
  for(const key of ['signalFlow','powerGround','grouping','symmetry','orientation']) {
    if(typeof rules[key]!=='boolean')throw new Error('Invalid layout convention: '+key);
  }
  for(const [key,max] of [['spacing',100],['parallelSpacing',30],['bodyClearance',30]]) {
    if(!Number.isFinite(rules[key])||rules[key]<0||rules[key]>max)throw new Error('Invalid layout convention: '+key);
  }
  if(rules.maxDisplacement!==null&&(!Number.isFinite(rules.maxDisplacement)||rules.maxDisplacement<5||rules.maxDisplacement>1500))throw new Error('Invalid layout convention: maxDisplacement');
  return rules;
}

const partId=endpoint=>endpoint.split('.')[0];
const groundName=/^(GND|VSS|GROUND)(_|$)/;
const powerName=/^(VCC|VDD|VBAT|VPLUS|POWER)(_|$)/;

export function electricalRoles(project,topology) {
  const inputs=new Set(project.ports.filter(port=>port.kind==='input').map(port=>port.pin));
  const supply=new Set();
  for(const part of project.parts) {
    const positive=definition(project,part.type).power?.positive??(part.type==='voltage'?'pos':undefined);
    const pin=`${part.id}.${positive}`;
    if(positive&&!inputs.has(pin))supply.add(topology.pinNet.get(pin));
  }
  const {points}=boardIndex(project);
  return new Map(topology.nets.map(net=>{
    if(net.index===0||net.labels?.some(name=>groundName.test(name)))return [net,'ground'];
    if(supply.has(net)||net.labels?.some(name=>powerName.test(name))||net.members.some(pin=>points.get(pin)?.row.endsWith('+')))return [net,'power'];
    return [net,'signal'];
  }));
}

const logicalOutputs={not:'q',and:'q',or:'q',nand:'q',nor:'q',xor:'q',xnor:'q',mux:'q',pulse:'pos',clock:'pos',ac:'pos'};

function signalLinks(project,topology,roles,parts) {
  const inbound=new Set(project.ports.filter(port=>port.kind==='input').map(port=>port.pin));
  const outlets=new Set(project.ports.filter(port=>port.kind==='output').map(port=>partId(port.pin)));
  const edges=new Map(), neighbors=new Map();
  function add(a,b,from,to) {
    if(a!==b)edges.set(`${a}|${b}`,{a,b,from,to});
  }
  for(const net of topology.nets) {
    if(roles.get(net)!=='signal'||net.pins.length<2||net.pins.length>18)continue;
    const drivers=net.pins.filter(endpoint=>{
      const [id,pin]=endpoint.split('.');
      const part=parts.get(id), model=definition(project,part.type);
      return inbound.has(endpoint)||model.digital?.outputs.includes(pin)||logicalOutputs[part.type]===pin;
    });
    if(drivers.length===1) {
      const [driver]=drivers;
      for(const target of net.pins)if(target!==driver)add(partId(driver),partId(target),driver,target);
    }
    if(net.pins.length>6)continue;
    for(const from of net.pins) {
      const a=partId(from);
      if(!neighbors.has(a))neighbors.set(a,[]);
      for(const to of net.pins)if(from!==to&&a!==partId(to))neighbors.get(a).push({b:partId(to),from,to});
    }
  }
  if(inbound.size&&outlets.size) {
    // Port-to-port paths give undirected passive networks a direction only along their signal path.
    const origin=[...new Set([...inbound].map(partId))].filter(id=>parts.has(id));
    const queue=[...origin], previous=new Map(origin.map(id=>[id,null]));
    for(let index=0;index<queue.length;index++)for(const edge of neighbors.get(queue[index])??[]) {
      if(previous.has(edge.b))continue;
      previous.set(edge.b,{a:queue[index],...edge});
      queue.push(edge.b);
    }
    for(const target of outlets)for(let edge=previous.get(target);edge;edge=previous.get(edge.a)) {
      if(!edges.has(`${edge.b}|${edge.a}`))add(edge.a,edge.b,edge.from,edge.to);
    }
  }
  const outgoing=new Map(), indegree=new Map();
  for(const edge of edges.values()) {
    if(!outgoing.has(edge.a))outgoing.set(edge.a,[]);
    outgoing.get(edge.a).push(edge);
    if(!indegree.has(edge.a))indegree.set(edge.a,0);
    indegree.set(edge.b,(indegree.get(edge.b)??0)+1);
  }
  const queue=[...indegree].filter(([,count])=>count===0).map(([id])=>id);
  const ranks=new Map(queue.map(id=>[id,0]));
  for(let index=0;index<queue.length;index++)for(const {a,b} of outgoing.get(queue[index])??[]) {
    ranks.set(b,Math.max(ranks.get(b)??0,ranks.get(a)+1));
    indegree.set(b,indegree.get(b)-1);
    if(indegree.get(b)===0)queue.push(b);
  }
  const directed=new Set(queue);
  return {flows:[...edges.values()].filter(({a,b})=>directed.has(a)&&directed.has(b)),
    ranks:new Map([...ranks].filter(([id])=>directed.has(id)))};
}

export function layoutContext(project,topology,view,rules) {
  const parts=new Map(project.parts.map(part=>[part.id,part]));
  const roles=rules.signalFlow||rules.orientation||rules.powerGround?electricalRoles(project,topology):new Map();
  const {flows,ranks}=rules.signalFlow||rules.orientation?signalLinks(project,topology,roles,parts):{flows:[],ranks:new Map()};
  const groups=Object.values(project.groups);
  const symmetric=rules.symmetry?groups.filter(group=>{
    if(group.length!==2)return false;
    const [a,b]=group.map(id=>parts.get(id));
    if(a.type!==b.type)return false;
    return definition(project,a.type).pins.some(({id})=>{
      const net=topology.pinNet.get(`${a.id}.${id}`);
      return net.pins.length>2&&net===topology.pinNet.get(`${b.id}.${id}`);
    });
  }):[];
  const supplies=rules.powerGround&&view==='schematic'?project.parts.flatMap(part=>{
    const pin=part.type==='ground'?'gnd':part.type==='voltage'?'pos':null;
    if(!pin)return [];
    const net=topology.pinNet.get(`${part.id}.${pin}`);
    const role=net.pins.length>1?roles.get(net):null;
    return role==='ground'||role==='power'?[[part.id,role]]:[];
  }):[];
  const orientations=new Map();
  if(rules.orientation&&view==='schematic')for(const {b,to} of flows) {
    const part=parts.get(b), model=definition(project,part.type);
    if(!['resistor','inductor'].includes(model.primitive??part.type))continue;
    const pin=model.pins.find(pin=>pin.id===to.split('.')[1]);
    if(pin?.x)orientations.set(b,pin.x<0?0:180);
  }
  return {rules,flows:rules.signalFlow?flows:[],ranks:rules.signalFlow?ranks:new Map(),groups,symmetric,supplies,orientations};
}

function mean(values) {
  return values.reduce((sum,n)=>sum+n,0)/Math.max(1,values.length);
}

function railCenter(positions,supplies) {
  const reserved=new Set(supplies.map(([id])=>id));
  return mean([...positions].filter(([id])=>!reserved.has(id)).map(([,point])=>point.y));
}

export function conventionalPlacement(targets,original,context) {
  const next=new Map([...targets].map(([id,pose])=>[id,{...pose}]));
  const {ranks,groups,symmetric,supplies,orientations,rules}=context;
  const active=[...ranks].filter(([id])=>next.has(id));
  const depth=Math.max(0,...ranks.values());
  if(active.length>=2&&depth<=32) {
    const interval=Math.max(105,85+rules.spacing);
    const left=mean(active.map(([id,rank])=>original.get(id).x-rank*interval));
    for(const [id,rank] of active)next.get(id).x=left+rank*interval;
  }
  if(rules.grouping)for(const group of groups) {
    const movable=group.map(id=>next.get(id)).filter(Boolean);
    if(movable.length<2||movable.length>8)continue;
    const center=mean(movable.map(point=>point.y));
    movable.forEach((point,i)=>{point.y=center+(i-(movable.length-1)/2)*(65+rules.spacing);});
  }
  for(const [a,b] of symmetric)if(next.has(a)&&next.has(b)) {
    const first=next.get(a),second=next.get(b);
    first.x=second.x=(first.x+second.x)/2;
    const center=(first.y+second.y)/2;
    first.y=center-(60+rules.spacing)/2;second.y=center+(60+rules.spacing)/2;
  }
  const center=supplies.length?railCenter(original,supplies):0;
  for(const [id,role] of supplies)if(next.has(id))next.get(id).y=center+(role==='power'?-1:1)*(90+rules.spacing);
  for(const [id,rotation] of orientations)if(next.has(id))next.get(id).rotation=rotation;
  return next;
}

export function conventionMetrics(positions,boxes,context,check) {
  const {flows,symmetric,supplies,orientations,rules}=context;
  let flow=0,symmetry=0,rails=0,spacing=0,orientation=0;
  for(const {a,b} of flows)flow+=Math.max(0,50+positions.get(a).x-positions.get(b).x);
  for(const [a,b] of symmetric)symmetry+=Math.abs(positions.get(a).x-positions.get(b).x);
  const center=supplies.length?railCenter(positions,supplies):0;
  for(const [id,role] of supplies)rails+=Math.max(0,55-(positions.get(id).y-center)*(role==='power'?-1:1));
  for(const [id,angle] of orientations)if(positions.get(id).rotation!==angle)orientation++;
  if(rules.spacing)for(const [i,a] of boxes.entries()) {
    check();
    let closest=rules.spacing;
    for(let j=0;j<boxes.length;j++) {
      if(j===i)continue;
      const b=boxes[j],dx=Math.max(0,a.x0-b.x1,b.x0-a.x1),dy=Math.max(0,a.y0-b.y1,b.y0-a.y1);
      if(dx>=closest||dy>=closest)continue;
      closest=Math.min(closest,Math.hypot(dx,dy));
      if(!closest)break;
    }
    spacing+=rules.spacing-closest;
  }
  return {flow,symmetry,rails,spacing,orientation};
}
