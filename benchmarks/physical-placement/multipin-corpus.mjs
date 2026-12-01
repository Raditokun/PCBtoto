import { validateProject } from '../../core/project.mjs';
import { connect, external, pad, placed, probe, prototype, source } from './corpus.mjs';

export function multipinDesigns() {
  const designs=[];
  const add=(id,build,type,rotation)=>{
    const project=prototype(id,type,rotation);
    build(project);
    designs.push({id,project:validateProject(project)});
  };
  add('to92-amplifier',project=>{
    source(project);
    external(project,'P','pulse',-150,245,{voltage:1,frequency:50});
    placed(project,'Q1','bc547b','D13');
    placed(project,'Q2','2n3904','I18');
    const load=placed(project,'R1','resistor','A3',0,{resistance:2200});
    load.locked=true;
    for(const [a,b] of [['V.pos','R1.p1'],['R1.p2','Q1.c'],['P.pos','Q1.b'],['Q1.e','V.neg'],
      ['P.neg','V.neg'],['Q1.c','Q2.b'],['Q2.c','V.pos'],['Q2.e','V.neg']])connect(project,a,b);
    probe(project,'Collector','Q1.c','V.neg');
  });
  add('three-pin-potentiometer',project=>{
    source(project);
    placed(project,'RV','potentiometer','D14',0,{position:.42});
    placed(project,'R','resistor','G4',0,{resistance:2000}).locked=true;
    for(const [a,b] of [['V.pos','RV.a'],['V.neg','RV.b'],['RV.w','R.p1'],['R.p2','V.neg']])connect(project,a,b);
    probe(project,'Wiper','RV.w','V.neg');
  });
  add('four-pin-tactile',project=>{
    source(project);
    placed(project,'SW','tactile4','C14');
    placed(project,'R','resistor','D4',0,{resistance:1000}).locked=true;
    for(const [a,b] of [['V.pos','SW.p1b'],['SW.p2b','R.p1'],['R.p2','V.neg']])connect(project,a,b);
    probe(project,'Load','R.p1','V.neg');
    project.simulation={duration:.1,step:.005};
    project.stimuli.push({time:.05,part:'SW',property:'closed',value:true});
    project.assertions.push({kind:'probe',target:'Load',time:.025,max:.01},{kind:'probe',target:'Load',time:.09,min:4.9});
  });
  add('dip8-op-amp',project=>{
    source(project);
    external(project,'P','pulse',-150,250,{voltage:2,frequency:5});
    placed(project,'U','lm358','E16');
    placed(project,'RL','resistor','B3',0,{resistance:10000}).locked=true;
    for(const [a,b] of [['V.pos','U.vcc'],['V.neg','U.vee'],['P.pos','U.in1p'],['P.neg','V.neg'],
      ['U.out1','U.in1n'],['U.out1','RL.p1'],['RL.p2','V.neg'],['U.in2p','V.neg'],['U.in2n','U.out2']])connect(project,a,b);
    probe(project,'Follower output','U.out1','U.vee');
  });
  add('dip8-anchored-timer',project=>{
    source(project);
    external(project,'P','pulse',-120,250,{voltage:5,frequency:5});
    placed(project,'U','ne555','E15');
    placed(project,'R','resistor','H3',0,{resistance:1000}).locked=true;
    for(const [a,b] of [['V.pos',pad('I15')],['V.neg',pad('C15')],['P.pos','U.trig'],['P.neg','V.neg'],
      ['U.reset','U.vcc'],['U.out','R.p1'],['R.p2','V.neg']])connect(project,a,b);
    probe(project,'Timer output','U.out','V.neg');
  });
  const register=(project,locked=false)=>{
    source(project);
    external(project,'P','pulse',-160,265,{voltage:5,frequency:10});
    const chip=placed(project,'U','74hc595','E18');
    if(locked)chip.locked=true;
    placed(project,'RL','resistor','B5',0,{resistance:1000}).locked=true;
    for(const [a,b] of [['V.pos',pad('T+2')],['V.neg',pad('B-2')],['U.vcc',pad('T+6')],
      ['U.gnd',pad('B-6')],['U.mr','V.pos'],['U.oe','V.neg'],['P.neg','V.neg'],['P.pos','U.shclk'],
      ['P.pos','U.stclk'],['V.pos','U.ds'],['U.qa','RL.p1'],['RL.p2','V.neg']])connect(project,a,b);
    probe(project,'Register output','U.qa','V.neg');
  };
  add('dip16-split-register',project=>register(project),'bb830');
  add('locked-dip16',project=>register(project,true),'bb830');
  add('interconnected-ics',project=>{
    source(project);
    external(project,'P','clock',-165,252,{voltage:5,frequency:2});
    placed(project,'U1','74hc393','E8');
    placed(project,'U2','74hc595','E21');
    for(const [a,b] of [['V.pos','U1.vcc'],['V.neg','U1.gnd'],['V.pos','U2.vcc'],['V.neg','U2.gnd'],
      ['U1.1clr','V.neg'],['U1.2clr','V.neg'],['U1.2clk','V.neg'],['P.pos','U1.1clk'],['P.neg','V.neg'],
      ['U1.1q0','U2.ds'],['U1.1q1','U2.shclk'],['U1.1q2','U2.stclk'],['U2.oe','V.neg'],['U2.mr','V.pos']])connect(project,a,b);
    probe(project,'Register clock','U2.shclk','V.neg');
  });
  add('dense-mixed-ic-board',project=>{
    source(project);
    placed(project,'U1','ne555','E2');
    placed(project,'U2','74hc04','E10');
    placed(project,'Q','bc547b','C3');
    placed(project,'SW','tactile4','C12');
    placed(project,'R','resistor','I5',0,{resistance:1000});
    for(const [a,b] of [['V.pos','U1.vcc'],['V.neg','U1.gnd'],['V.pos','U1.reset'],['U1.disch','U1.thresh'],
      ['V.pos','U2.vcc'],['V.neg','U2.gnd'],['U1.out','U2.1a'],['U2.1y','R.p1'],
      ['R.p2','Q.b'],['Q.e','V.neg'],['Q.c','SW.p1'],['SW.p2','V.pos']])connect(project,a,b);
  },'bb170');
  return designs;
}
