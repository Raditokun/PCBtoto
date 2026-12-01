import { boardIndex, rotatePoint } from '../../core/prototyping.mjs';
import { addPart, definition, emptyProject, endpointPoint, newWire, validateProject } from '../../core/project.mjs';

export const physicalSeeds=[1931,20261128];
const pad=(id,board='B')=>'@'+board+'.'+id;

function prototype(name,type='bb400',rotation=0) {
  const project=emptyProject(name);
  project.board=false;
  project.boards.push({id:'B',type,x:0,y:0,rotation,rails:type==='bb830'?'split':type==='bb400'?'continuous':'none',cuts:[]});
  return project;
}

function placed(project,id,type,anchor,rotation,props={},board='B') {
  const index=boardIndex(project),hole=index.points.get(pad(anchor,board));
  const angle=rotation??index.layouts.find(layout=>layout.id===board).rotation;
  const part=addPart(project,type,hole.x,hole.y,props);
  const pin=definition(project,type).pins[0],offset=rotatePoint(pin.x,pin.y,angle);
  Object.assign(part,{id,x:hole.x-offset.x,y:hole.y-offset.y,rotation:angle});
  return part;
}

function external(project,id,type,x,y,props) {
  return Object.assign(addPart(project,type,x,y,props),{id});
}

function source(project) { return external(project,'V','voltage',-160,125,{voltage:5}); }
function connect(project,a,b,color) { return newWire(project,a,b,color); }
function probe(project,name,a,b) { project.probes.push({name,a,b}); }

function ledCircuit(project) {
  source(project);
  placed(project,'R','resistor','A2');
  placed(project,'D','led','D6');
  connect(project,'V.pos',pad('B2'),'red');
  connect(project,'V.neg',pad('E7'),'blue');
  probe(project,'LED voltage','D.anode','D.cathode');
}

function divider(project) {
  source(project);
  placed(project,'R1','resistor','A2',0,{resistance:1000});
  placed(project,'R2','resistor','B6',0,{resistance:2000});
  connect(project,'V.pos',pad('E2'),'red');
  connect(project,'V.neg',pad('E10'),'blue');
  probe(project,'Divider','R1.p2','V.neg');
}

function lowPass(project) {
  external(project,'P','pulse',-160,120,{voltage:5,frequency:10});
  placed(project,'R','resistor','A3',0,{resistance:1000});
  placed(project,'C','ceramic','D7',0,{capacitance:.1});
  connect(project,'P.pos',pad('E3'),'red');
  connect(project,'P.neg',pad('E8'),'blue');
  probe(project,'Filter output','C.p1','C.p2');
}

function pushbutton(project) {
  source(project);
  placed(project,'R','resistor','F2');
  placed(project,'SW','button','D5');
  placed(project,'D','led','A7');
  connect(project,'V.pos',pad('H2'),'red');
  connect(project,pad('I6'),pad('C5'));
  connect(project,'V.neg',pad('B8'),'blue');
  project.stimuli.push({time:.5,part:'SW',property:'closed',value:true});
}

function transistor(project) {
  source(project);
  external(project,'P','pulse',-160,230,{voltage:5});
  placed(project,'Q','2n3904','D10');
  placed(project,'RB','resistor','B15',0,{resistance:1000});
  placed(project,'RL','resistor','F2');
  placed(project,'D','led','F10');
  connect(project,'V.pos',pad('H2'),'red');
  connect(project,pad('H6'),pad('H10'));
  connect(project,pad('H11'),pad('C12'));
  connect(project,pad('C10'),'V.neg','blue');
  connect(project,'P.neg','V.neg','blue');
  connect(project,'P.pos',pad('C19'));
  connect(project,pad('C15'),pad('A11'));
}

function powerDips(project,ids) {
  connect(project,'V.pos',pad('T+1'),'red');
  connect(project,'V.neg',pad('B-1'),'blue');
  for(const [i,id] of ids.entries()) {
    connect(project,id+'.vcc',pad('T+'+(i+2)),'red');
    connect(project,id+'.gnd',pad('B-'+(i+2)),'blue');
  }
}

function timer(project) {
  source(project);
  placed(project,'U','ne555','E4');
  placed(project,'RA','resistor','A12',0,{resistance:1000});
  placed(project,'RB','resistor','A19',0,{resistance:10000});
  placed(project,'C','electrolytic','I25',0,{capacitance:10});
  powerDips(project,['U']);
  for(const [a,b] of [['U.vcc','U.reset'],['U.vcc','RA.p1'],['U.disch','RA.p2'],['U.disch','RB.p1'],
    ['U.thresh','RB.p2'],['U.trig','U.thresh'],['C.p1','U.thresh'],['C.p2','U.gnd']])connect(project,a,b);
  probe(project,'Timer output','U.out','U.gnd');
}

function logic(project,multiple=false) {
  external(project,'V','voltage',420,-155,{voltage:5});
  external(project,'P','clock',300,-145,{voltage:5});
  placed(project,'U1','74hc04','E4');
  if(multiple)placed(project,'U2','74hct04','E16');
  const ids=multiple?['U1','U2']:['U1'];
  powerDips(project,ids);
  for(const id of ids)for(const pin of ['2a','3a','4a','5a','6a'])connect(project,id+'.'+pin,id+'.gnd','blue');
  connect(project,'P.pos','U1.1a');
  connect(project,'P.neg','V.neg','blue');
  if(multiple)connect(project,'U1.1y','U2.1a');
  probe(project,'Logic output',ids.at(-1)+'.1y','V.neg');
}

function arduino(project) {
  external(project,'MCU','arduino',-160,135,{});
  project.files['blink.ino']='void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); }\n';
  placed(project,'R','resistor','A2');
  placed(project,'D','led','D6');
  connect(project,'MCU.d13',pad('E2'));
  connect(project,'MCU.gnd',pad('E7'),'blue');
}

function dense(project) {
  source(project);
  for(const row of ['A','C','E','F','H','J'])for(const start of [2,7,12]) {
    const id=`R${row}${start}`;
    placed(project,id,'resistor',row+start);
    connect(project,'V.pos',id+'.p1','red');
    connect(project,'V.neg',id+'.p2','blue');
  }
}

function splitRails(project) {
  source(project);
  placed(project,'R1','resistor','A12');
  placed(project,'R2','resistor','A46');
  connect(project,'V.pos',pad('T+2'),'red');
  connect(project,pad('T+8'),pad('C12'),'red');
  connect(project,'V.neg',pad('B-3'),'blue');
  connect(project,pad('B-7'),pad('D16'),'blue');
  external(project,'P','pulse',-160,235,{voltage:3.3});
  connect(project,'P.pos',pad('T+35'),'red');
  connect(project,pad('T+38'),pad('B46'),'red');
  connect(project,'P.neg',pad('B-35'),'blue');
  connect(project,pad('B-40'),pad('D50'),'blue');
}

function unsupported(project) {
  lowPass(project);
  placed(project,'SMD','resistor_0603','D15');
  placed(project,'U','timer','C23');
  project.boards.push({id:'P',type:'perfboard',x:720,y:0,rotation:0,rails:'none',cuts:[]});
  placed(project,'RP','resistor','A2',0,{},'P');
  connect(project,pad('C7'),pad('D2','P'));
  connect(project,pad('B6','P'),pad('D8','P')).kind='solder';
}

export function physicalDesigns() {
  const designs=[
    ['led-resistor',ledCircuit],['voltage-divider',divider],['rc-low-pass',lowPass],
    ['pushbutton',pushbutton],['transistor-switch',transistor],['555-timer',timer],
    ['dip-logic',logic,'bb400',90],['multiple-ics',project=>logic(project,true),'bb830'],
    ['arduino-external',arduino,'bb170'],['dense-170',dense,'bb170'],
    ['split-rails',splitRails,'bb830'],
    ['locked-component',project=>{ ledCircuit(project);project.parts.find(part=>part.id==='R').locked=true; }],
    ['unsupported-footprints',unsupported],
    ['no-feasible-move',project=>{ divider(project);for(const part of project.parts)part.locked=true; }]
  ];
  return designs.map(([id,build,type,rotation])=>{
    const project=prototype(id,type,rotation);
    build(project);
    return {id,project:validateProject(project)};
  });
}

export function automaticPlacementDesigns() {
  const design=(id,type,make)=>{
    const project=prototype(id,type);
    make(project);
    return {id,project:validateProject(project)};
  };
  const scattered=design('scattered-divider','bb400',project=>{
    source(project);
    placed(project,'R1','resistor','A7',0,{resistance:1000});
    placed(project,'R2','resistor','J6',0,{resistance:2200});
    connect(project,'V.pos','R1.p1','red');
    connect(project,pad('E11'),pad('F6'),'amber');
    connect(project,'V.neg','R2.p2','black');
    probe(project,'Divider output','R2.p1','V.neg');
  });
  const repeated=design('repeated-led-chains','bb400',project=>{
    source(project);
    for(const [index,col] of [3,12,21].entries()) {
      const i=index+1;
      placed(project,'R'+i,'resistor','A'+col);
      placed(project,'D'+i,'led','J'+(col+4));
      connect(project,'V.pos','R'+i+'.p1','red');
      connect(project,pad('E'+(col+4)),pad('F'+(col+4)),'amber');
      connect(project,'V.neg','D'+i+'.cathode','black');
    }
  });
  const mixed=design('mixed-polarity','bb400',project=>{
    source(project);
    placed(project,'R','resistor','A8');
    placed(project,'D','diode_1n4148','D12');
    placed(project,'L','inductor','F7',0,{inductance:1});
    placed(project,'C','electrolytic','I11');
    connect(project,'V.pos','R.p1','red');
    connect(project,pad('E15'),pad('H7'),'amber');
    connect(project,'V.neg',pad('J12'),'black');
    probe(project,'Capacitor polarity','C.p1','C.p2');
  });
  const multi=design('rotated-multiple-boards','bb400',project=>{
    divider(project);
    project.boards.push({id:'Out',type:'bb170',x:1000,y:50,rotation:90,rails:'none',cuts:[]});
    placed(project,'R3','resistor','A4',90,{},'Out');
    placed(project,'LED','led','J8',90,{},'Out');
    connect(project,pad('C6'),pad('E4','Out'),'amber');
    connect(project,pad('E8','Out'),pad('F8','Out'));
    connect(project,'V.neg',pad('H9','Out'),'black');
  });
  return [...physicalDesigns(),scattered,repeated,mixed,multi];
}

export function messyPhysicalVariant({id,project},seed) {
  const variant=structuredClone(project);
  let state=seed>>>0;
  const offset=()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return (state%141)-70;
  };
  // These fixtures have free rows on both original terminal strips.
  const earlier=seed===physicalSeeds[0];
  const shift={
    'voltage-divider':['R1',earlier?38:57],
    'led-resistor':['R',76],
    'rc-low-pass':['C',-19],
    'pushbutton':['R',earlier?19:76],
    'split-rails':['R1',earlier?19:76]
  }[id];
  if(shift)variant.parts.find(part=>part.id===shift[0]).y+=shift[1];
  for(const wire of variant.wires) {
    if(wire.kind==='solder')continue;
    const a=endpointPoint(variant,wire.a),b=endpointPoint(variant,wire.b);
    wire.points=[{x:Math.round((a.x+b.x)/2)+offset(),y:Math.round(a.y)+offset()},
      {x:Math.round(b.x)+offset(),y:Math.round((a.y+b.y)/2)+offset()}];
  }
  return variant;
}

export {connect,external,pad,placed,probe,prototype,source};
