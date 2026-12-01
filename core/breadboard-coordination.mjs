import { electricalRoles } from './auto-clean-conventions.mjs';
import { boardLocal, boardPoint, rotatePoint } from './prototyping.mjs';

const pitch=19;
const byId=(a,b)=>a<b?-1:a>b?1:0;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const poseAt=(seat,location,rotation=seat.part.rotation)=>({id:seat.part.id,x:location.x,y:location.y,rotation});

export const placementEfforts=Object.freeze({
  quick:Object.freeze({rounds:0,probes:0,shortlist:0}),
  balanced:Object.freeze({rounds:1,probes:48,shortlist:9}),
  deep:Object.freeze({rounds:3,probes:132,shortlist:26})
});

export function* swapProposals(seats,maxMove,deep) {
  for(const [i,a] of seats.entries()) {
    const {part}=a;
    const partners=[];
    for(let j=i+1;j<seats.length;j++) {
      const b=seats[j];
      if(a.board!==b.board)continue;
      const gap=distance(part,b.part);
      if(gap<pitch/2||gap>Math.min(190,maxMove+pitch))continue;
      partners.push({seat:b,gap});
    }
    partners.sort((a,b)=>a.gap-b.gap||byId(a.seat.part.id,b.seat.part.id));
    for(const {seat:b} of partners.slice(0,deep?4:2)) {
      yield {kind:'swaps',operation:'swap',poses:[poseAt(a,b.part),poseAt(b,part)]};
      if(a.part.rotation!==b.part.rotation)yield {kind:'swaps',operation:'swap',poses:[
        poseAt(a,b.part,b.part.rotation),poseAt(b,part,part.rotation)
      ]};
    }
  }
}


export function functionalGroups(project,model,seats) {
  const eligible=new Map(seats.map(seat=>[seat.part.id,seat]));
  const byPart=new Map(seats.map(seat=>[seat.part.id,new Set()]));
  const roles=electricalRoles(project,model.topology),edges=[];
  const link=(a,b)=>{
    if(a!==b&&eligible.has(a)&&eligible.has(b)&&eligible.get(a).board===eligible.get(b).board) {
      byPart.get(a).add(b);
      byPart.get(b).add(a);
    }
  };
  for(const net of model.topology.nets) {
    if(net.pins.length<2||net.pins.length>8||roles.get(net)!=='signal')continue;
    const pins=net.pins.map(endpoint=>endpoint.split('.')).filter(([id])=>eligible.has(id));
    for(const [i,[a,pa]] of pins.entries())for(let j=0;j<i;j++) {
      const [b,pb]=pins[j];
      if(a===b||eligible.get(a).board!==eligible.get(b).board)continue;
      link(a,b);
      if(edges.length<2048)edges.push({a,pa,b,pb});
    }
  }
  const groups=new Map();
  const add=ids=>{
    if(ids.length<2||ids.length>4||groups.size>=24)return;
    const sorted=ids.slice().sort(byId);
    const key=sorted.join('|');
    if(!groups.has(key))groups.set(key,{ids:sorted,board:eligible.get(sorted[0]).board});
  };
  for(const members of Object.values(project.groups)) {
    const boards=new Map();
    for(const id of members)if(eligible.has(id)) {
      const board=eligible.get(id).board;
      if(!boards.has(board))boards.set(board,[]);
      boards.get(board).push(id);
    }
    for(const items of boards.values())add(items);
  }
  for(const id of byPart.keys()) {
    const selected=[id],seen=new Set(selected);
    for(let i=0;i<selected.length&&selected.length<4;i++) {
      const next=[...byPart.get(selected[i])].sort(byId);
      for(const neighbor of next.slice(0,12)) {
        if(seen.has(neighbor))continue;
        seen.add(neighbor);
        selected.push(neighbor);
        add(selected);
        if(selected.length>=4)break;
      }
    }
    if(groups.size>=24)break;
  }
  const motifs=new Map(),patterns=[];
  for(const {ids,board} of groups.values()) {
    const typed=ids.map(id=>[eligible.get(id).part.type,id]).sort(([a],[b])=>byId(a,b));
    // Identical part types within one motif can be ambiguous even when all pin names are known.
    if(new Set(typed.map(([type])=>type)).size!==ids.length)continue;
    const types=new Map(typed.map(([type,id])=>[id,type]));
    const signature=edges.filter(edge=>types.has(edge.a)&&types.has(edge.b)).map(({a,pa,b,pb})=>
      [types.get(a)+'.'+pa,types.get(b)+'.'+pb].sort(byId).join('~')).sort(byId);
    if(signature.length<ids.length-1)continue;
    const key=JSON.stringify([board,typed.map(([type])=>type),signature]);
    const ordered=typed.map(([,id])=>id);
    if(!motifs.has(key))motifs.set(key,[]);
    const matches=motifs.get(key);
    if(matches.some(match=>match.some(id=>ids.includes(id))))continue;
    matches.push(ordered);
  }
  for(const matches of motifs.values())if(matches.length>1)patterns.push(matches);
  return {groups:[...groups.values()],patterns:patterns.slice(0,8)};
}

const groupShifts=[[-1,0],[1,0],[0,-1],[0,1],[-2,0],[2,0],[0,-2],[0,2],[-1,-1],[1,1]];

function* translatedGroups(groups,model,deep) {
  const shifts=deep?[...groupShifts,[-3,0],[3,0],[0,-3],[0,3],[-1,1],[1,-1]]:groupShifts;
  for(const [dx,dy] of shifts)for(const {ids,board} of groups) {
    const offset=rotatePoint(dx*pitch,dy*pitch,model.boards.get(board).layout.rotation);
    yield {kind:'groups',operation:'translation',poses:ids.map(id=>{
      const seat=model.parts.get(id);
      return poseAt(seat,{x:seat.part.x+offset.x,y:seat.part.y+offset.y});
    })};
  }
}

function* rotatedGroups(groups,model,deep) {
  for(const turn of deep?[180,90,270]:[180])for(const {ids} of groups) {
    const seats=ids.map(id=>model.parts.get(id)),center=seats[0].part;
    yield {kind:'groups',operation:'rotation',poses:seats.map(seat=>{
      const delta=rotatePoint(seat.part.x-center.x,seat.part.y-center.y,turn);
      return poseAt(seat,{x:center.x+delta.x,y:center.y+delta.y},(seat.part.rotation+turn)%360);
    })};
  }
}

function* rearrangedGroups(groups,model) {
  for(const {ids} of groups)if(ids.length>2) {
    const seats=ids.map(id=>model.parts.get(id));
    yield {kind:'groups',operation:'rearrangement',
      poses:seats.map((seat,i)=>poseAt(seat,seats[(i+1)%seats.length].part))};
  }
}

export function* repeatedProposals(patterns,model) {
  for(const pattern of patterns) {
    const reference=pattern[0].map(id=>model.parts.get(id));
    const board=model.boards.get(reference[0].board).layout;
    const local=({part})=>boardLocal(board,part.x,part.y);
    const origin=local(reference[0]),end=local(model.parts.get(pattern.at(-1)[0]));
    const horizontal=Math.abs(end.x-origin.x)>=Math.abs(end.y-origin.y);
    for(const ids of pattern.slice(1)) {
      const seats=ids.map(id=>model.parts.get(id)),start=local(seats[0]);
      const poses=seats.map((seat,i)=>{
        const template=local(reference[i]);
        return poseAt(seat,boardPoint(board,horizontal?start.x+template.x-origin.x:template.x,
          horizontal?template.y:start.y+template.y-origin.y),reference[i].part.rotation);
      });
      const changed=items=>items.filter((pose,i)=>
        pose.x!==seats[i].part.x||pose.y!==seats[i].part.y||pose.rotation!==seats[i].part.rotation);
      const aligned=changed(poses);
      if(aligned.length>=2)yield {kind:'repeated',operation:'alignment',poses:aligned};
      if(aligned.length===1)for(const shift of [-pitch,pitch]) {
        const offset=rotatePoint(horizontal?shift:0,horizontal?0:shift,board.rotation);
        const shifted=changed(poses.map(pose=>({...pose,x:pose.x+offset.x,y:pose.y+offset.y})));
        if(shifted.length>=2)yield {kind:'repeated',operation:'alignment',poses:shifted};
      }
    }
  }
}

export function repetitionPenalty(patterns,parts) {
  let penalty=0;
  for(const [first,...rest] of patterns) {
    const reference=first.map(id=>parts.get(id)),origin=reference[0];
    for(const match of rest) {
      const candidate=match.map(id=>parts.get(id)),offset=candidate[0];
      penalty+=Math.min(Math.abs(offset.x-origin.x),Math.abs(offset.y-origin.y));
      for(const [i,part] of candidate.entries()) {
        const {x,y,rotation}=reference[i];
        penalty+=Math.abs(part.x-offset.x-x+origin.x)+Math.abs(part.y-offset.y-y+origin.y);
        if(part.rotation!==rotation)penalty+=pitch;
      }
    }
  }
  return penalty;
}

function* interleave(sources) {
  while(sources.length) {
    for(let i=0;i<sources.length;) {
      const item=sources[i].next();
      if(item.done)sources.splice(i,1);
      else { i++;yield item.value; }
    }
  }
}

export function* coordinatedProposals(state,seats,graph,maxMove,deep,strategies) {
  const sources=[];
  if(strategies.includes('swaps'))sources.push(swapProposals(seats,maxMove,deep));
  if(strategies.includes('groups'))sources.push(interleave([
    translatedGroups(graph.groups,state.model,deep),rotatedGroups(graph.groups,state.model,deep),rearrangedGroups(graph.groups,state.model)
  ]));
  if(strategies.includes('repeated'))sources.push(repeatedProposals(graph.patterns,state.model));
  yield* interleave(sources);
}
