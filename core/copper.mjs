export const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
export const segments = points => points.slice(1).map((point,index)=>[points[index],point]);
export const inside = (point,board,margin) => point.x>=margin&&point.y>=margin&&point.x<=board.width-margin&&point.y<=board.height-margin;

export function pointSegment(p,a,b) {
  const x=b.x-a.x,y=b.y-a.y;
  if(!x&&!y)return distance(p,a);
  const t=Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/(x*x+y*y)));
  return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y);
}

const orientation=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
export function segmentGap(a,b,c,d) {
  if(orientation(a,b,c)*orientation(a,b,d)<0&&orientation(c,d,a)*orientation(c,d,b)<0)return 0;
  return Math.min(pointSegment(a,c,d),pointSegment(b,c,d),pointSegment(c,a,b),pointSegment(d,a,b));
}

export function pourCopper(geometry,zone,traces,holes,others,budget) {
  const net=geometry.points.get(zone.anchor)?.net;
  if(!net)return {zone,net,rects:[],connected:[]};
  const scale=Math.max(.35,Math.ceil(Math.sqrt(zone.width*zone.height/16000)*20)/20);
  const margin=geometry.rules.clearance;
  const edge=geometry.rules.edge;
  const cellsX=Math.floor(zone.width/scale),cellsY=Math.floor(zone.height/scale);
  const count=cellsX*cellsY;
  const cells=new Uint8Array(count);
  const clearance=Math.SQRT2*scale/2+margin;
  const padBounds=[];
  const traceBounds=[];
  const samePads=[],sameTraces=[];
  const overlapArea=(x,y,x1,y1)=>x1>=zone.x&&x<=zone.x+zone.width&&y1>=zone.y&&y<=zone.y+zone.height;
  for(const pad of [...geometry.pads.values(),...geometry.vias]) {
    if(!pad.layers.includes(zone.layer))continue;
    const keepout=pad.radius+clearance;
    if(!overlapArea(pad.x-keepout,pad.y-keepout,pad.x+keepout,pad.y+keepout))continue;
    if(pad.net===net)samePads.push(pad);
    else padBounds.push({...pad,keepout});
  }
  for(const hole of holes)padBounds.push({...hole,keepout:hole.diameter/2+clearance});
  for(const trace of traces.filter(item=>item.layer===zone.layer)) {
    const a=geometry.points.get(trace.a),b=geometry.points.get(trace.b);
    if(!a||!b)continue;
    const route=segments([a,...trace.points,b]);
    if(a.net===net){
      const radius=trace.width/2;
      const touch=radius+scale*.48;
      const inZone=route.filter(([from,to])=>overlapArea(Math.min(from.x,to.x)-touch,Math.min(from.y,to.y)-touch,Math.max(from.x,to.x)+touch,Math.max(from.y,to.y)+touch));
      if(inZone.length)sameTraces.push({names:[a.name,b.name],route:inZone,radius});
      continue;
    }
    for(const [from,to] of route) {
      const radius=trace.width/2+clearance;
      const x0=Math.min(from.x,to.x)-radius,y0=Math.min(from.y,to.y)-radius,x1=Math.max(from.x,to.x)+radius,y1=Math.max(from.y,to.y)+radius;
      if(overlapArea(x0,y0,x1,y1))traceBounds.push({from,to,radius,x0,y0,x1,y1});
    }
  }
  const earlier=others.filter(item=>item.zone.layer===zone.layer&&item.net!==net).flatMap(item=>item.rects)
    .filter(rect=>overlapArea(rect.x-clearance,rect.y-clearance,rect.x+rect.width+clearance,rect.y+rect.height+clearance));
  const candidates=1+padBounds.length+traceBounds.length+earlier.length+samePads.length+sameTraces.reduce((sum,trace)=>sum+trace.route.length,0);
  const work=count*candidates;
  const empty={zone,net,rects:[],connected:[]};
  if(work>budget.remaining || others.some(item=>item.limited && item.zone.layer===zone.layer && item.net!==net))return {...empty,limited:true};
  budget.remaining-=work;
  const center=index=>({x:zone.x+(index%cellsX+.5)*scale,y:zone.y+(Math.floor(index/cellsX)+.5)*scale});
  for(let index=0;index<count;index++) {
    const point=center(index);
    if(!inside(point,geometry,edge+scale/2))continue;
    if(padBounds.some(pad=>Math.abs(pad.x-point.x)<pad.keepout&&Math.abs(pad.y-point.y)<pad.keepout&&distance(pad,point)<pad.keepout))continue;
    if(traceBounds.some(({from,to,radius,x0,y0,x1,y1})=>point.x>x0&&point.x<x1&&point.y>y0&&point.y<y1&&pointSegment(point,from,to)<radius))continue;
    if(earlier.some(rect=>point.x>rect.x-clearance&&point.x<rect.x+rect.width+clearance&&point.y>rect.y-clearance&&point.y<rect.y+rect.height+clearance))continue;
    cells[index]=1;
  }
  const connected=[];
  for(let index=0;index<count;index++) {
    if(cells[index]!==1)continue;
    const seen=[index];
    const contacts=new Set();
    cells[index]=2;
    for(let i=0;i<seen.length;i++) {
      const item=seen[i],point=center(item);
      for(const pad of samePads) {
        const x=Math.max(0,Math.abs(pad.x-point.x)-scale/2),y=Math.max(0,Math.abs(pad.y-point.y)-scale/2);
        if(Math.hypot(x,y)<pad.radius-.005)contacts.add(pad.name);
      }
      for(const trace of sameTraces)if(trace.route.some(([a,b])=>pointSegment(point,a,b)<trace.radius+scale*.48))for(const endpoint of trace.names)contacts.add(endpoint);
      const moves=[item-cellsX,item+cellsX];
      if(item%cellsX>0)moves.push(item-1);
      if(item%cellsX<cellsX-1)moves.push(item+1);
      for(const neighbor of moves)if(cells[neighbor]===1){cells[neighbor]=2;seen.push(neighbor);}
    }
    for(const item of seen)cells[item]=contacts.size?3:0;
    if(contacts.size)connected.push([...contacts]);
  }
  const rects=[];
  for(let row=0;row<cellsY;row++)for(let col=0;col<cellsX;) {
    const first=col;
    while(col<cellsX&&cells[row*cellsX+col]===3)col++;
    if(col>first)rects.push({x:zone.x+first*scale,y:zone.y+row*scale,width:(col-first)*scale,height:scale});
    else col++;
  }
  return {zone,net,rects,connected};
}
