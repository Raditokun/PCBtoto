import { addPart, definition, emptyProject, engineeringValue, validateProject } from './project.mjs';
import { pcbGeometry } from './pcb.mjs';

const children = (node, tag) => node?.children.filter(child => child.tag === tag) ?? [];
const child = (node, tag) => node?.children.find(item => item.tag === tag);
const formatError = 'Choose an EAGLE XML .brd file, such as a Tinkercad Circuits export. Other .brd formats need conversion first.';
const entities = new Map([['amp','&'],['lt','<'],['gt','>'],['quot','"'],['apos',"'"]]);

function decode(text) {
  return text.replace(/&([^&;<\s]{1,20});|&/g,(_,entity)=>{
    if (entities.has(entity)) return entities.get(entity);
    const code = /^#\d+$/.test(entity) ? Number(entity.slice(1)) : /^#x[\da-f]+$/i.test(entity) ? Number.parseInt(entity.slice(2),16) : NaN;
    if (!(code===9 || code===10 || code===13 || code>=32&&code<=0xD7FF || code>=0xE000&&code<=0xFFFD || code>=0x10000&&code<=0x10FFFF)) {
      throw new Error('Unsupported character reference in EAGLE XML');
    }
    return String.fromCodePoint(code);
  });
}

function parseBoard(source) {
  if (typeof source !== 'string' || source.length > 5_000_000) throw new Error('Import an EAGLE board under 5 MB');
  if (!source.trimStart().startsWith('<')) throw new Error(formatError);
  // EAGLE names its DTD in exported files. Recognize it without loading a DTD or resolving entities.
  const doctype = /<!DOCTYPE\s+eagle\s+SYSTEM\s+(?:"eagle\.dtd"|'eagle\.dtd')\s*>/y;
  const tagName = /[a-zA-Z_][\w.:-]*/y;
  const attribute = /\s+([a-zA-Z_][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  const tagEnd = /\s*(\/?>)/y;
  const document = {children:[]};
  const stack = [document];
  let offset=0, tags=0, declared=false, hasDoctype=false;
  while (offset < source.length) {
    const node = stack.at(-1);
    if (source[offset] !== '<') {
      const next = source.indexOf('<',offset);
      const end = next === -1 ? source.length : next;
      const text = source.slice(offset,end);
      if (node===document && text.trim()) throw new Error(formatError);
      if (node.tag==='text') node.text+=decode(text);
      offset=end;
      continue;
    }
    const comment = source.startsWith('<!--',offset);
    const cdata = node!==document && source.startsWith('<![CDATA[',offset);
    if (comment || cdata) {
      const start = offset+(comment?4:9);
      const end = source.indexOf(comment?'-->':']]>',start);
      if (end < 0) throw new Error('Unclosed comment or CDATA in EAGLE XML');
      if (cdata && node.tag==='text') node.text+=source.slice(start,end);
      offset=end+3;
      continue;
    }
    if (source.startsWith('<?xml',offset) && /\s/.test(source[offset+5]??'') && node===document && !declared && !hasDoctype && !document.children.length) {
      const end = source.indexOf('?>',offset+6);
      if (end < 0) throw new Error('Unclosed EAGLE XML declaration');
      declared=true;
      offset=end+2;
      continue;
    }
    if (source.startsWith('<!',offset) || source.startsWith('<?',offset)) {
      doctype.lastIndex=offset;
      if (node!==document || hasDoctype || document.children.length || !doctype.test(source)) throw new Error('Unsupported declaration in EAGLE XML');
      hasDoctype=true;
      offset=doctype.lastIndex;
      continue;
    }
    const closing = source[offset+1]==='/';
    tagName.lastIndex=offset+(closing?2:1);
    const tag = tagName.exec(source)?.[0];
    if (!tag) throw new Error('Invalid EAGLE XML tag');
    offset=tagName.lastIndex;
    if (closing) {
      tagEnd.lastIndex=offset;
      if (node.tag!==tag || tagEnd.exec(source)?.[1]!=='>') throw new Error('Unbalanced EAGLE XML');
      stack.pop();
      offset=tagEnd.lastIndex;
      continue;
    }
    if (++tags > 100000 || stack.length > 48) throw new Error('EAGLE XML exceeds the import complexity limit');
    const item = {tag,attrs:Object.create(null),children:[],text:''};
    node.children.push(item);
    for (;;) {
      tagEnd.lastIndex=offset;
      const end = tagEnd.exec(source)?.[1];
      if (end) {
        offset=tagEnd.lastIndex;
        if (end==='>') stack.push(item);
        break;
      }
      attribute.lastIndex=offset;
      const match=attribute.exec(source);
      if (!match || Object.hasOwn(item.attrs,match[1])) throw new Error('Invalid EAGLE XML attribute');
      item.attrs[match[1]]=decode(match[2]??match[3]);
      offset=attribute.lastIndex;
    }
  }
  if (stack.length !== 1) throw new Error('Unbalanced EAGLE XML');
  if (document.children.length!==1 || document.children[0].tag!=='eagle') throw new Error(formatError);
  const board = child(child(document.children[0],'drawing'),'board');
  if (!board) throw new Error('This EAGLE document does not contain a board. Export the .brd file from Tinkercad.');
  return board;
}

const clean = (text,max) => (text??'').replace(/[\s\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max);
const near = (a,b) => Math.hypot(a.x-b.x,a.y-b.y) < .016;
const round = value => Number(value.toFixed(6));
const layer = number => number==='1'?'front':number==='16'?'back':undefined;

function number(attrs,key,fallback) {
  const raw = attrs[key]??fallback;
  const value = Number(raw);
  if ((typeof raw==='string'&&!raw.trim()) || !Number.isFinite(value)) throw new Error(`Invalid EAGLE measurement: ${key}`);
  return value;
}

const point = (attrs,suffix='') => ({x:number(attrs,'x'+suffix),y:number(attrs,'y'+suffix)});
const pair = attrs => [point(attrs,'1'),point(attrs,'2')];

function rectangle(edges,description) {
  if (edges.length !== 4) throw new Error(`EAGLE import needs a single rectangular ${description}`);
  const points=edges.flat();
  const left=Math.min(...points.map(p=>p.x)),right=Math.max(...points.map(p=>p.x));
  const bottom=Math.min(...points.map(p=>p.y)),top=Math.max(...points.map(p=>p.y));
  const sides=new Set();
  for(const [a,b] of edges) {
    const fullX=(Math.abs(a.x-left)<.016 && Math.abs(b.x-right)<.016)||(Math.abs(b.x-left)<.016 && Math.abs(a.x-right)<.016);
    const fullY=(Math.abs(a.y-bottom)<.016 && Math.abs(b.y-top)<.016)||(Math.abs(b.y-bottom)<.016 && Math.abs(a.y-top)<.016);
    if(fullX && Math.abs(a.y-b.y)<.016 && (Math.abs(a.y-bottom)<.016||Math.abs(a.y-top)<.016)) sides.add(Math.abs(a.y-bottom)<.016?'bottom':'top');
    if(fullY && Math.abs(a.x-b.x)<.016 && (Math.abs(a.x-left)<.016||Math.abs(a.x-right)<.016)) sides.add(Math.abs(a.x-left)<.016?'left':'right');
  }
  if(sides.size!==4 || right-left<.5 || top-bottom<.5) throw new Error(`EAGLE import needs a single rectangular ${description}`);
  return {left,top,width:round(right-left),height:round(top-bottom)};
}

function uniqueId(text,prefix,used,namesAreNets=false) {
  let stem=text.replace(/[^a-z0-9_-]/gi,'_').slice(0,40);
  if(!/^[a-z]/i.test(stem) || ['constructor','prototype'].includes(stem)) stem=`${prefix}_${stem}`;
  if(namesAreNets && /^N\d+$/i.test(stem)) stem=`EAGLE_${stem}`;
  let id=stem, suffix=1;
  while(used.has(id)) id=`${stem}_${++suffix}`;
  used.add(id);
  return id;
}

function readPackage(record) {
  const pads=record.children.filter(item=>item.tag==='pad'||item.tag==='smd').map(({tag,attrs})=>{
    if(!attrs.name)throw new Error('An EAGLE pad is missing its name');
    if(tag==='smd' && attrs.layer!=='1')throw new Error('EAGLE import supports top-defined surface-mount pads and mirrored footprints');
    const drill=tag==='pad'?number(attrs,'drill'):0;
    if(tag==='pad' && drill<=0)throw new Error('An EAGLE through-hole pad needs a positive drill size');
    const diameter=tag==='pad'?number(attrs,'diameter',0)||drill+.6:Math.max(number(attrs,'dx'),number(attrs,'dy'));
    return {name:attrs.name,x:number(attrs,'x'),y:0-number(attrs,'y'),diameter,drill};
  });
  if(pads.length>64||new Set(pads.map(pad=>pad.name)).size!==pads.length)throw new Error('An EAGLE package must have at most 64 uniquely named pads');
  return pads;
}

const passive = [
  {type:'resistor',match:/^RES|^R[-_]\d/i,key:'resistance',unit:'Ω',scale:1},
  {type:'capacitor',match:/^CAP|^C[-_]\d/i,key:'capacitance',unit:'F',scale:1e6},
  {type:'inductor',match:/^IND|^L[-_]\d/i,key:'inductance',unit:'H',scale:1e3}
];

function passiveModel(project,record,pads) {
  if(pads.length!==2 || !pads.some(pad=>pad.name==='1') || !pads.some(pad=>pad.name==='2'))return;
  const spec=passive.find(item=>item.match.test(record.package));
  if(!spec || !record.value)return;
  const valueText=clean(record.value,70);
  if(spec.scale!==1 && !/[a-zµμ]/i.test(valueText))return;
  const raw=engineeringValue(valueText,spec.unit);
  if(typeof raw!=='number')return;
  const value=Number((raw*spec.scale).toPrecision(12));
  const field=definition(project,spec.type).props[spec.key];
  if(value>=field.min && value<=field.max)return {type:spec.type,props:{[spec.key]:value}};
}

function arcPoints(a,b,curve) {
  if(!curve)return [];
  if(Math.abs(curve)>=360)throw new Error('Unsupported EAGLE trace arc');
  const sweep=-curve*Math.PI/180;
  const halfOffset=.5/Math.tan(sweep/2);
  const center={x:(a.x+b.x)/2-(b.y-a.y)*halfOffset,y:(a.y+b.y)/2+(b.x-a.x)*halfOffset};
  const radius=Math.hypot(a.x-center.x,a.y-center.y);
  const start=Math.atan2(a.y-center.y,a.x-center.x);
  const steps=Math.ceil(Math.abs(curve)/10);
  return Array.from({length:steps-1},(_,i)=>{
    const angle=start+sweep*(i+1)/steps;
    return {x:round(center.x+radius*Math.cos(angle)),y:round(center.y+radius*Math.sin(angle))};
  });
}

export function fromEagle(source,name='Imported EAGLE board') {
  const board=parseBoard(source);
  const plain=child(board,'plain');
  const outline=plain?.children.filter(item=>item.attrs.layer==='20')??[];
  if(outline.some(item=>item.tag!=='wire'||number(item.attrs,'curve',0)!==0))throw new Error('EAGLE import supports straight rectangular board outlines');
  const boundary=rectangle(outline.map(item=>pair(item.attrs)),'board outline on the Dimension layer');
  if(boundary.width<10||boundary.height<10||boundary.width>500||boundary.height>500)throw new Error('EAGLE board dimensions must be between 10 and 500 mm');
  const relative=({x,y})=>({x:round(x-boundary.left),y:round(boundary.top-y)});
  const project=emptyProject(clean(name,120)||'Imported EAGLE board');
  project.board=false;
  project.pcb.width=boundary.width;
  project.pcb.height=boundary.height;
  const packagesByName=new Map(), packagesByUrn=new Map();
  const packageKey=(library,name)=>JSON.stringify([library,name]);
  for(const library of children(child(board,'libraries'),'library')) {
    for(const item of children(child(library,'packages'),'package')) {
      const key=packageKey(library.attrs.name,item.attrs.name);
      packagesByName.set(key,packagesByName.has(key)?null:item);
      if(library.attrs.urn)packagesByUrn.set(packageKey(library.attrs.urn,item.attrs.name),item);
    }
  }

  const refs=new Set(), elements=new Map(), types=new Map(), parsedPackages=new Map();
  const records=children(child(board,'elements'),'element');
  if(records.length>350)throw new Error('EAGLE import supports up to 350 elements');
  for(const [index,{attrs}] of records.entries()) {
    if(!attrs.name || elements.has(attrs.name))throw new Error('Missing or duplicate EAGLE element reference');
    const record=packagesByUrn.get(packageKey(attrs.library_urn,attrs.package))??packagesByName.get(packageKey(attrs.library,attrs.package));
    if(!record)throw new Error(`Missing or ambiguous EAGLE package for ${attrs.name}`);
    const origin=relative(point(attrs));
    const orientation=/^(?:S)?(M)?R(-?(?:\d+(?:\.\d+)?|\.\d+))$/.exec(attrs.rot??'R0');
    if(!orientation)throw new Error('Unsupported EAGLE element rotation');
    const mirrored=Boolean(orientation[1]);
    // EAGLE flips in board coordinates. PCB geometry reflects the local pad before rotation.
    const rotation=(360+(mirrored?1:-1)*Number(orientation[2])%360)%360;
    const placement={...origin,rotation,side:mirrored?'back':'front'};
    const radians=rotation*Math.PI/180;
    for(const {attrs:hole} of children(record,'hole')) {
      const local=point(hole);
      const x=mirrored?-local.x:local.x,y=-local.y;
      project.pcb.holes.push({x:round(origin.x+x*Math.cos(radians)-y*Math.sin(radians)),y:round(origin.y+x*Math.sin(radians)+y*Math.cos(radians)),diameter:number(hole,'drill')});
      if(project.pcb.holes.length>100)throw new Error('EAGLE import supports up to 100 holes');
    }
    if(!parsedPackages.has(record))parsedPackages.set(record,readPackage(record));
    let pads=parsedPackages.get(record);
    const terminals=new Map();
    elements.set(attrs.name,terminals);
    if(!pads.length)continue;
    const model=passiveModel(project,attrs,pads);
    let type=model?.type??types.get(record);
    if(model) pads=pads.toSorted((a,b)=>Number(a.name)-Number(b.name));
    if(!type) {
      if(types.size>=80)throw new Error('EAGLE import supports up to 80 unique custom packages');
      type=`eagle_${types.size+1}`;
      types.set(record,type);
      const rows=Math.ceil(pads.length/2);
      const gap=Math.min(18,220/Math.max(1,rows-1));
      const pins=pads.map((pad,i)=>({id:`p${i+1}`,name:'Pad '+clean(pad.name,65),number:i+1,
        x:i<rows?-49:49,y:(i%rows-(rows-1)/2)*gap}));
      project.custom[type]={name:clean(attrs.package,70)||'EAGLE footprint',prefix:'U',model:'visual',pins,props:{}};
    }
    const id=uniqueId(attrs.name,'U',refs);
    const part=addPart(project,type,130+(index%6)*130,125+Math.floor(index/6)*115,model?.props);
    part.id=id;
    const note=clean([id===attrs.name?'':attrs.name,attrs.value].filter(Boolean).join(' · '),180);
    if(note)part.note=note;
    project.pcb.placement[id]={...placement,footprint:clean(attrs.package,120)||'EAGLE footprint',pads:pads.map(({x,y,diameter,drill})=>({x,y,diameter,drill}))};
    pads.forEach((pad,i)=>terminals.set(pad.name,`${id}.${definition(project,type).pins[i].id}`));
  }

  const netNames=new Set(), assigned=new Set();
  const signals=children(child(board,'signals'),'signal').map(signal=>{
    const name=uniqueId((signal.attrs.name??'').toUpperCase(),'NET',netNames,true);
    const terminals=children(signal,'contactref').map(({attrs})=>{
      const pin=elements.get(attrs.element)?.get(attrs.pad);
      if(!pin)throw new Error(`EAGLE signal ${name} references an unknown element or pad`);
      if(assigned.has(pin))throw new Error('An EAGLE pad is assigned to multiple signals');
      assigned.add(pin);
      project.labels.push({name,pin});
      if(project.labels.length>1000)throw new Error('EAGLE import supports up to 1,000 signal contacts');
      return pin;
    });
    return {signal,terminals};
  });
  const geometry=pcbGeometry(project,{zones:false});
  for(const {signal,terminals} of signals) {
    const anchor=terminals[0];
    const sites=terminals.map(pin=>geometry.pads.get(pin));
    const requireAnchor=()=>{
      if(!anchor)throw new Error('EAGLE copper needs a signal with at least one component pad');
      return anchor;
    };
    for(const {attrs} of children(signal,'via')) {
      if(attrs.extent!=='1-16')throw new Error('EAGLE import supports through vias between layers 1 and 16');
      if(project.pcb.vias.length>=500)throw new Error('EAGLE import supports up to 500 vias');
      const id=`V${project.pcb.vias.length+1}`;
      const drill=number(attrs,'drill');
      const via={...relative(point(attrs)),id,anchor:requireAnchor(),drill,size:number(attrs,'diameter',0)||drill+.4};
      project.pcb.vias.push(via);
      sites.push({...via,name:`~${id}`,layers:['front','back']});
    }
    const endpoint=(position,side)=>{
      const known=sites.find(site=>site.layers.includes(side)&&near(site,position));
      if(known)return known.name;
      if(project.pcb.nodes.length>=1500)throw new Error('EAGLE import supports up to 1,500 routing junctions');
      const id=`J${project.pcb.nodes.length+1}`;
      const node={...position,id,anchor:requireAnchor(),layer:side};
      project.pcb.nodes.push(node);
      sites.push({...node,name:`~${id}`,layers:[side]});
      return `~${id}`;
    };
    for(const {attrs} of children(signal,'wire')) {
      if(attrs.layer==='19')continue; // EAGLE airwires represent connectivity, not copper.
      const side=layer(attrs.layer);
      if(!side)throw new Error('EAGLE import supports copper layers 1 and 16');
      const [start,end]=pair(attrs).map(relative);
      const a=endpoint(start,side),b=endpoint(end,side);
      if(a===b)continue;
      if(project.pcb.traces.length>=3000)throw new Error('EAGLE import supports up to 3,000 tracks');
      project.pcb.traces.push({a,b,layer:side,width:number(attrs,'width'),points:arcPoints(start,end,number(attrs,'curve',0))});
    }
    for(const polygon of children(signal,'polygon')) {
      const side=layer(polygon.attrs.layer);
      const vertices=children(polygon,'vertex');
      if(!side||vertices.some(vertex=>number(vertex.attrs,'curve',0)!==0)||['cutout','hatch'].includes(polygon.attrs.pour))throw new Error('EAGLE import supports solid rectangular copper zones on layers 1 and 16');
      const points=vertices.map(vertex=>point(vertex.attrs));
      const box=rectangle(points.map((p,i)=>[p,points[(i+1)%points.length]]),'copper zone');
      project.pcb.zones.push({...relative({x:box.left,y:box.top}),width:box.width,height:box.height,layer:side,anchor:requireAnchor()});
      if(project.pcb.zones.length>8)throw new Error('EAGLE import supports up to eight copper zones');
    }
  }
  for(const {attrs} of children(plain,'hole')) {
    project.pcb.holes.push({...relative(point(attrs)),diameter:number(attrs,'drill')});
    if(project.pcb.holes.length>100)throw new Error('EAGLE import supports up to 100 holes');
  }
  for(const {attrs,text} of children(plain,'text')) {
    const side=attrs.layer==='21'?'front':attrs.layer==='22'?'back':undefined;
    const label=clean(text.replace(/[^a-z0-9 ./:_+-]+/gi,' '),48);
    if(!side||!label)continue;
    const position=relative(point(attrs));
    if(position.x<0||position.y<0||position.x>boundary.width||position.y>boundary.height)continue;
    project.pcb.silk.push({...position,text:label,size:number(attrs,'size'),layer:side});
    if(project.pcb.silk.length>100)throw new Error('EAGLE import supports up to 100 silkscreen labels');
  }
  return validateProject(project);
}
