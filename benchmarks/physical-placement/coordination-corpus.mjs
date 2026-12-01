import { validateProject } from '../../core/project.mjs';
import { connect, external, pad, placed, probe, prototype } from './corpus.mjs';

function twoSlotSwap() {
  const project=prototype('two-slot-swap','bb170');
  const right=external(project,'Right','header',425,35);
  const left=external(project,'Left','header',-75,35);
  placed(project,'R1','resistor','A3');
  placed(project,'D1','diode','A8');
  connect(project,right.id+'.p1','R1.p1','red');
  connect(project,right.id+'.p2','R1.p2','blue');
  connect(project,left.id+'.p1','D1.anode','amber');
  connect(project,left.id+'.p2','D1.cathode','green');
  project.custom.Cover={name:'Fixed board cover',model:'visual',prefix:'BC',props:{},pins:[{id:'tab',name:'Tab',x:0,y:140}],
    appearance:{shape:'rectangle',color:'#524e47',width:400,height:232}};
  external(project,'Cover1','Cover',185,164).locked=true;
  for(let column=1;column<=17;column++) {
    if(![3,7,8,12].includes(column))probe(project,'Reserved upper '+column,pad('E'+column));
    probe(project,'Reserved lower '+column,pad('F'+column));
  }
  return project;
}

function sharedStripPair(name,dense=false) {
  const project=prototype(name,dense?'bb170':'bb400');
  external(project,'V','voltage',-135,dense?35:92,{voltage:5});
  placed(project,'R1','resistor','A10');
  placed(project,'R2','resistor','C10',0,{resistance:1000});
  connect(project,'V.pos','R1.p1','red');
  connect(project,'V.neg','R1.p2','blue');
  probe(project,'Parallel load','R2.p1','R2.p2');
  project.groups.Load=['R1','R2'];
  if(dense) {
    for(const [i,hole] of ['E2','E9','F4','F11','H3','H10','J2','J9'].entries()) {
      placed(project,'B'+(i+1),'resistor',hole).locked=true;
    }
    project.groups.Load.push('B1');
  }
  return project;
}

function ledMotifs() {
  const project=prototype('staggered-led-channels','bb400');
  external(project,'V','voltage',-135,130,{voltage:5});
  for(const [i,[r,d]] of [['A3','D7'],['B13','A17'],['A23','E27']].entries()) {
    placed(project,'R'+i,'resistor',r);
    placed(project,'D'+i,'led',d);
    connect(project,'V.pos','R'+i+'.p1','red');
    connect(project,'V.neg','D'+i+'.cathode','blue');
  }
  return project;
}

function linkedPackages() {
  const project=prototype('coupled-dips','bb400');
  external(project,'V','voltage',-120,185,{voltage:5});
  external(project,'P','clock',-145,270,{voltage:5,frequency:2});
  placed(project,'U1','74hc04','E12');
  placed(project,'U2','74hc74','E21');
  for(const [a,b] of [['V.pos','U1.vcc'],['V.pos','U2.vcc'],['V.neg','U1.gnd'],['V.neg','U2.gnd'],
    ['P.pos','U1.1a'],['P.neg','V.neg'],['U1.1y','U2.1d'],['U1.2y','U2.1clk'],['V.pos','U2.1pre'],['V.pos','U2.1clr']]) {
    connect(project,a,b);
  }
  return project;
}

function rotationPair() {
  const project=prototype('rotation-pair','bb400');
  external(project,'Left','header',-75,130);
  external(project,'Right','header',690,130);
  placed(project,'R1','resistor','C10');
  placed(project,'R2','resistor','E10',0,{resistance:1000});
  connect(project,'Right.p1','R1.p1','red');
  connect(project,'Left.p1','R1.p2','blue');
  project.groups.Load=['R1','R2'];
  return project;
}

export function coordinationDesigns() {
  const none=twoSlotSwap();
  none.name='protected-swap-control';
  probe(none,'Keep original upper strip',pad('E3'));
  const split=sharedStripPair('split-rail-group');
  split.boards[0].rails='split';
  connect(split,'V.pos',pad('T+1'),'red');
  connect(split,'V.neg',pad('B-1'),'blue');
  const bank=sharedStripPair('three-part-load-bank');
  placed(bank,'R3','resistor','E10',0,{resistance:2200});
  bank.groups.Load.push('R3');
  const tapped=sharedStripPair('anchored-group-rewire');
  connect(tapped,pad('D10'),pad('D2'));
  probe(tapped,'Supply tap',pad('D2'));
  return [twoSlotSwap(),sharedStripPair('parallel-load-group'),bank,tapped,sharedStripPair('dense-locked-group',true),
    ledMotifs(),linkedPackages(),split,rotationPair(),none].map(project=>({id:project.name,project:validateProject(project)}));
}

export function coordinationVariant(design,seed) {
  const project=structuredClone(design.project);
  const shift=seed===1931?0:19;
  for(const part of project.parts) {
    if(['Left','V'].includes(part.id))part.x-=shift;
  }
  return project;
}
