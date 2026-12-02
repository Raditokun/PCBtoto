import { catalog } from './catalog.mjs';

const axis=Object.freeze([0,180]),quarterTurns=Object.freeze([0,90,180,270]);
const breadboards=Object.freeze(['legacy','bb170','bb400','bb830']);
const twoPinTypes=new Set(['resistor','resistor_025w','resistor_1w','inductor','capacitor','electrolytic','ceramic','film',
  'led','led_3mm','led_5mm','diode','diode_1n4148','zener','button']);
const discrete=Object.freeze({kind:'two-pin',orientations:quarterTurns,boards:breadboards});
const inline=Object.freeze({kind:'multi-pin',orientations:axis,boards:breadboards,isolatedGroups:true});
const tactile=Object.freeze({...inline,body:Object.freeze([-15,-7,15,7]),clearance:1});
const regulator=Object.freeze({...inline,boards:Object.freeze(['bb170','bb400','bb830']),
  body:Object.freeze([-38,-31,38,-7]),clearance:1});
const dip=Object.freeze({kind:'dip',orientations:axis,boards:Object.freeze(['bb170','bb400','bb830']),centerGap:true});

export function breadboardFootprint(type,model) {
  if(!Object.hasOwn(catalog,type))return null;
  if(twoPinTypes.has(type)&&model.pins.length===2)return discrete;
  if(type==='tactile4')return {...tactile,terminalLinks:model.terminalLinks.map(group=>group.slice())};
  if(type==='potentiometer'||model.package==='TO-92-3'&&model.pins.length===3&&model.analog?.kind==='bjt')return inline;
  if(model.package==='TO-220-3'&&model.analog?.kind==='regulator'&&model.pins.length===3&&
    model.pins.every((pin,index)=>pin.x===(index-1)*19&&pin.y===0))return regulator;
  if(/^DIP-(8|14|16|20)$/.test(model.footprint??'')&&model.package===`P${model.footprint}`&&
    model.pins.length===Number(model.footprint.slice(4))&&model.pins.every(pin=>Math.abs(pin.y)===28.5))return dip;
  return null;
}

export function footprintOrientations(footprint,board) {
  if(!footprint?.boards.includes(board.type))return [];
  if(footprint===discrete)return quarterTurns.slice();
  return footprint.orientations.map(angle=>(angle+board.rotation)%360);
}

export function footprintIssue(footprint,board,rotation,holes,pins) {
  if(!footprint.boards.includes(board.type))return footprint.centerGap?'dip-gap':'incompatible-footprint';
  const angle=(rotation-board.rotation+360)%360;
  if(!footprint.orientations.includes(angle))return footprint.centerGap?'dip-gap':'footprint-orientation';
  if(footprint.centerGap) {
    const upper=new Set(),lower=new Set();
    for(const hole of holes) {
      if(hole.row==='E')upper.add(hole.column);
      else if(hole.row==='F')lower.add(hole.column);
      else return 'dip-gap';
    }
    if(upper.size!==holes.length/2||lower.size!==upper.size||[...upper].some(column=>!lower.has(column)))return 'dip-gap';
  }
  if(footprint.isolatedGroups) {
    const strips=new Map();
    for(const [i,hole] of holes.entries()) {
      const id=pins[i].id;
      const group=footprint.terminalLinks?.find(members=>members.includes(id))?.[0]??id;
      if(strips.has(hole.strip)&&strips.get(hole.strip)!==group)return 'footprint-terminal-short';
      strips.set(hole.strip,group);
    }
  }
  return null;
}
