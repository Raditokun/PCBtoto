const ti = name => `https://www.ti.com/lit/ds/symlink/${name.toLowerCase()}.pdf`;
const number = (label,value,unit,min,max) => ({ label,value,unit,min,max,kind:'number' });
const choice = (label,value,options) => ({ label,value,options,kind:'select' });
const spec = (id,x,y,number,name=id) => ({ id,x,y,number,name });
const series = value => value.split(' ');
const modes = { TTL:{ min:4.75,max:5.25,low:.8,high:2,delay:18,setup:20,hold:5,source:.4,sink:16 }, LS:{ min:4.75,max:5.25,low:.8,high:2,delay:16,setup:20,hold:5,source:.4,sink:8 }, HC:{ min:2,max:6,low:.3,high:.7,ratio:true,lowVoltageBand:true,delay:14,setup:15,hold:3,source:4,sink:4 }, HCT:{ min:4.5,max:5.5,low:.8,high:2,delay:17,setup:15,hold:3,source:4,sink:4 }, CMOS:{ min:3,max:15,low:.3,high:.7,ratio:true,delay:120,setup:60,hold:20,source:1,sink:1 } };
const digitalProps = mode => ({ delay:number('Propagation delay',mode.delay,'ns',0,1e8), setup:number('Setup time',mode.setup,'ns',0,1e8), hold:number('Hold time',mode.hold,'ns',0,1e8) });

function pinName(id) {
  const negated = /^(?:\d*)(pre|clr|en|oe|lt|bi|rbi|mr|load)$/.test(id);
  const split = id.match(/^(\d)(.+)$/);
  return `${split ? `${split[1]}${split[2].toUpperCase()}` : id.toUpperCase()}${negated ? '̅' : ''}`;
}

function dipPins(names, outputs, power) {
  const half = names.length / 2;
  return names.map((id,i) => {
    const end = i >= half;
    const column = end ? names.length-1-i : i;
    const pin = spec(id,(column-(half-1)/2)*19,end?28.5:-28.5,i+1,pinName(id));
    pin.role = id === power?.positive ? 'power' : id === power?.negative ? 'ground' : id.startsWith('nc') ? 'nc' : outputs.includes(id) ? 'output' : 'input';
    return pin;
  });
}

function dip(name,pinout,{model='approximate',datasheet,outputs=[],power,category='ICs',digital,analog,props={}}) {
  const names=series(pinout);
  return { name, category, prefix:'U', pins:dipPins(names,outputs,power), props, model, footprint:`DIP-${names.length}`, package:`PDIP-${names.length}`, datasheet, ...(power?{power}:{}), ...(digital?{digital}:{}), ...(analog?{analog}:{}) };
}

function chip(name,pinout,family,behavior,outputs,details={}) {
  const profile={...modes[family],...details.ratings};
  const positive=details.positive??'vcc';
  const negative=details.negative??'gnd';
  const power={positive,negative,min:details.min??profile.min,max:details.max??profile.max};
  return dip(name,pinout,{outputs,power,datasheet:details.datasheet??ti(details.source??`sn${name}`),digital:{family,behavior,outputs,profile,...details.config},props:digitalProps(profile)});
}

const gateMaps={
  '00':['nand','1a 1b 1y 2a 2b 2y gnd 3y 3a 3b 4y 4a 4b vcc',4],
  '02':['nor','1y 1a 1b 2y 2a 2b gnd 3a 3b 3y 4a 4b 4y vcc',4],
  '04':['not','1a 1y 2a 2y 3a 3y gnd 4y 4a 5y 5a 6y 6a vcc',6],
  '08':['and','1a 1b 1y 2a 2b 2y gnd 3y 3a 3b 4y 4a 4b vcc',4],
  '32':['or','1a 1b 1y 2a 2b 2y gnd 3y 3a 3b 4y 4a 4b vcc',4],
  '86':['xor','1a 1b 1y 2a 2b 2y gnd 3y 3a 3b 4y 4a 4b vcc',4]
};
const physical={};
for (const [number,[operation,pinout,count]] of Object.entries(gateMaps)) {
  for (const family of ['TTL','LS','HC','HCT']) {
    const part=`74${family==='TTL'?'':family}${number}`;
    const source=number==='86'&&['TTL','LS'].includes(family)?`sn${part}a`:`sn${part}`;
    physical[part.toLowerCase()]=chip(part,pinout,family,'gate',Array.from({length:count},(_,i)=>`${i+1}y`),{source,config:{operation,count}});
  }
}

const dualD='1clr 1d 1clk 1pre 1q 1nq gnd 2nq 2q 2pre 2clk 2d 2clr vcc';
const jk76='1clk 1pre 1clr 1j vcc 2clk 2pre 2clr 2j 2nq 2q 2k gnd 1nq 1q 1k';
const flipOutputs=series('1q 1nq 2q 2nq');
Object.assign(physical,{
  '7474':chip('7474',dualD,'TTL','dff',flipOutputs,{source:'sn7474'}),
  '74hc74':chip('74HC74',dualD,'HC','dff',flipOutputs),
  '74hct74':chip('74HCT74',dualD,'HCT','dff',flipOutputs),
  '7476':chip('7476',jk76,'TTL','jk',flipOutputs,{datasheet:'https://www.futurlec.com/Datasheet/74ls/74LS76.pdf'}),
  '74ls76':chip('74LS76A',jk76,'LS','jk',flipOutputs,{datasheet:'https://www.futurlec.com/Datasheet/74ls/74LS76.pdf'}),
  '74hc112':chip('74HC112','1clk 1k 1j 1pre 1q 1nq 2nq gnd 2q 2pre 2j 2k 2clk 2clr 1clr vcc','HC','jk',flipOutputs),
  'cd4511':chip('CD4511B','b c lt bi le d a gnd se sd sc sb sa sg sf vdd','CMOS','seg4511',series('sa sb sc sd se sf sg'),{source:'cd4511b',positive:'vdd',ratings:{source:8},config:{display:'cc'}}),
  '7447':chip('7447','b c lt bi rbi d a gnd se sd sc sb sa sg sf vcc','TTL','seg47',series('sa sb sc sd se sf sg bi'),{source:'sn74ls47',config:{display:'ca'}}),
  '7448':chip('7448','b c lt bi rbi d a gnd se sd sc sb sa sg sf vcc','TTL','seg48',series('sa sb sc sd se sf sg bi'),{datasheet:'https://www.futurlec.com/Datasheet/74ls/74LS48.pdf',config:{display:'cc'}}),
  '7490':chip('7490','clkb r01 r02 nc4 vcc r91 r92 qc qb gnd qd qa nc13 clka','TTL','ripple90',series('qa qb qc qd'),{source:'sn74ls90'}),
  '7493':chip('7493','clkb r01 r02 nc4 vcc nc6 nc7 qc qb gnd qd qa nc13 clka','TTL','ripple93',series('qa qb qc qd'),{source:'sn74ls93'}),
  'cd4017':chip('CD4017B','q5 q1 q0 q2 q6 q7 q3 gnd q8 q4 q9 carry inhibit clk reset vdd','CMOS','decade',Array.from({length:10},(_,i)=>`q${i}`).concat('carry'),{source:'cd4017b',positive:'vdd'}),
  '74hc393':chip('74HC393','1clk 1clr 1q0 1q1 1q2 1q3 gnd 2q3 2q2 2q1 2q0 2clr 2clk vcc','HC','dualCounter',series('1q0 1q1 1q2 1q3 2q0 2q1 2q2 2q3')),
  '74151':chip('74151','d3 d2 d1 d0 y w en gnd c b a d7 d6 d5 d4 vcc','TTL','mux151',series('y w'),{source:'sn74ls151'}),
  '74153':chip('74153','1en b 1d3 1d2 1d1 1d0 1y gnd 2y 2d0 2d1 2d2 2d3 a 2en vcc','TTL','mux153',series('1y 2y'),{source:'sn74ls153'}),
  '74157':chip('74157','sel 1a 1b 1y 2a 2b 2y gnd 3y 3b 3a 4y 4b 4a en vcc','TTL','mux157',series('1y 2y 3y 4y'),{source:'sn74ls157'}),
  '74hc595':chip('74HC595','qb qc qd qe qf qg qh gnd qh2 mr shclk stclk oe ds qa vcc','HC','shift595',series('qa qb qc qd qe qf qg qh qh2')),
  '74hc165':chip('74HC165','load clk e f g h nq gnd q ser a b c d inhibit vcc','HC','shift165',series('q nq'))
});

const timerPower = (min,max) => ({positive:'vcc',negative:'gnd',min,max});
const timerPinout='gnd trig out reset ctrl thresh disch vcc';
const timer = (name,min,max) => dip(name,timerPinout,{outputs:['out','disch'],datasheet:ti(name),power:timerPower(min,max),analog:{kind:'timer',channels:1}});
Object.assign(physical,{
  ne555:timer('NE555',4.5,16),
  tlc555:timer('TLC555',2,15),
  ne556:dip('NE556','1disch 1thresh 1ctrl 1reset 1out 1trig gnd 2trig 2out 2reset 2ctrl 2thresh 2disch vcc',{outputs:['1out','2out','1disch','2disch'],datasheet:ti('ne556'),power:timerPower(4.5,16),analog:{kind:'timer',channels:2}}),
  lm358:dip('LM358','out1 in1n in1p vee in2p in2n out2 vcc',{outputs:['out1','out2'],datasheet:ti('lm358'),power:{positive:'vcc',negative:'vee',min:3,max:32},analog:{kind:'opamp',channels:[['in1p','in1n','out1'],['in2p','in2n','out2']],headroom:1.5}}),
  lm741:dip('LM741','offset1 inv noninv vee offset2 out vcc nc',{outputs:['out'],datasheet:ti('lm741'),power:{positive:'vcc',negative:'vee',min:10,max:36},analog:{kind:'opamp',channels:[['noninv','inv','out']],headroom:2}})
});

const inlinePins = (ids,pitch=19,y=0) => ids.map((id,i)=>spec(id,(i-(ids.length-1)/2)*pitch,y,i+1,pinName(id)));
function passive(name,prefix,category,pins,footprint,props,extra={}) {
  return { name,category,prefix,pins,footprint,package:footprint,props,model:'approximate',...extra };
}
const pinPair = spacing=>inlinePins(['p1','p2'],spacing);
const regulator=(name,voltage,adjustable=false)=>passive(name,'U','ICs',inlinePins(adjustable?['adj','out','in']:['in','gnd','out']),'TO-220-3',{
  current:number('Output current rating',1500,'mA',1,5000),
  ...(adjustable?{voltage:number('Target without feedback',5,'V',1.25,35)}:{})
},{datasheet:ti(adjustable?'lm317':'lm340'),analog:{kind:'regulator',voltage,adjustable},polarity:'Positive regulator'});

function bjt(name,polarity,pinout,datasheet,vce,current) {
  return passive(name,'Q','Semiconductors',inlinePins(series(pinout),19,19),'TO-92-3',{
    gain:number('Nominal DC gain',100,'',1,1000), voltageRating:number('Collector-emitter rating',vce,'V',1,1000), current:number('Collector current rating',current,'mA',1,5000), power:number('Power rating',.625,'W',.001,100)
  },{datasheet,analog:{kind:'bjt',polarity},polarity});
}

function display(name,style,datasheet) {
  return passive(name,'DS','Outputs',dipPins(series('e d com1 c dp b a com2 f g'),[],undefined),'Display-10',{
    color:choice('Segment color','red',['red','green','blue','amber','white']), current:number('Segment current rating',20,'mA',.1,80), forward:number('Nominal forward voltage',1.9,'V',1,5)
  },{datasheet,analog:{kind:'display',style},polarity:style==='ca'?'Common anode':'Common cathode'});
}

const rated=(volts,tol=5)=>({voltageRating:number('Voltage rating',volts,'V',.1,5000),tolerance:number('Tolerance',tol,'%',.1,100)});
const cap=(name,footprint,spacing,uf,volts,polar=false)=>passive(name,'C','Passive',pinPair(spacing),footprint,{
  capacitance:number('Capacitance',uf,'µF',.000001,1e9), ...rated(volts,polar?20:10)
},{model:'electrical',primitive:'capacitor',...(polar?{polarity:'Pin 1 positive, pin 2 negative',polar:true}:{polarity:'Non-polarized'})});
const resistor=(name,footprint,spacing,watts,volts)=>passive(name,'R','Passive',pinPair(spacing),footprint,{
  resistance:number('Resistance',220,'Ω',.001,1e12),power:number('Power rating',watts,'W',.001,100), ...rated(volts,1)
},{model:'electrical',primitive:'resistor'});
const diode=(name,volts,amps,datasheet)=>passive(name,'D','Semiconductors',inlinePins(['anode','cathode'],57),'DO-35',{
  forward:number('Forward knee',.7,'V',.01,20),voltageRating:number('Reverse voltage rating',volts,'V',.1,2000),current:number('Forward current rating',amps,'mA',.1,10000)
},{primitive:'diode',datasheet,polarity:'Band marks cathode'});
const led=(name,footprint)=>passive(name,'D','Semiconductors',inlinePins(['anode','cathode'],19,22),footprint,{
  color:choice('LED color','red',['red','green','blue','amber','white']),current:number('Max current',20,'mA',.1,10000),voltageRating:number('Reverse voltage rating',5,'V',.1,100)
},{primitive:'led',polarity:'Anode (+), cathode (−)'});

Object.assign(physical,{
  '7805':regulator('7805',5), '7812':regulator('7812',12), lm317:regulator('LM317',null,true),
  '2n3904':bjt('2N3904','NPN','e b c','https://www.onsemi.com/pdf/datasheet/2n3904-d.pdf',40,200),
  '2n3906':bjt('2N3906','PNP','e b c','https://www.onsemi.com/pdf/datasheet/2n3906-d.pdf',40,200),
  bc547b:bjt('BC547B','NPN','c b e','https://www.onsemi.com/pdf/datasheet/bc546-d.pdf',45,100),
  bc557b:bjt('BC557B','PNP','c b e','https://www.onsemi.com/pdf/datasheet/bc556b-d.pdf',45,100),
  seven_cc:display('SC56-11EWA common cathode','cc','https://www.kingbrightusa.com/images/catalog/SPEC/SC56-11EWA.pdf'),
  seven_ca:display('SA56-11EWA common anode','ca','https://www.kingbrightusa.com/images/catalog/SPEC/SA56-11EWA.pdf'),
  electrolytic:cap('Electrolytic capacitor','Radial 2.50 mm',19,100,25,true),
  ceramic:cap('Ceramic capacitor','Radial 2.50 mm',19,.1,50),
  film:cap('Film / Mylar capacitor','Radial 5.00 mm',38,.1,100),
  resistor_025w:resistor('Axial resistor · ¼ W','Axial 7.62 mm',57,.25,250),
  resistor_1w:resistor('Axial resistor · 1 W','Axial 10.16 mm',76,1,350),
  resistor_0603:resistor('SMD resistor · 0603','SMD 0603',12.7,.1,75),
  diode_1n4148:diode('1N4148 switching diode',100,150,'https://assets.nexperia.com/documents/data-sheet/1N4148_1N4448.pdf'),
  diode_1n4007:{...diode('1N4007 rectifier diode',1000,1000,'https://www.vishay.com/docs/88503/1n4001.pdf'),footprint:'DO-41',package:'DO-41'},
  led_3mm:led('LED · 3 mm','LED 3 mm'),led_5mm:led('LED · 5 mm','LED 5 mm'),
  socket8:{...dip('IC socket · 8-pin','p1 p2 p3 p4 p5 p6 p7 p8',{model:'visual',category:'Prototyping'}),footprint:'Socket DIP-8'},
  socket14:{...dip('IC socket · 14-pin','p1 p2 p3 p4 p5 p6 p7 p8 p9 p10 p11 p12 p13 p14',{model:'visual',category:'Prototyping'}),footprint:'Socket DIP-14'},
  socket16:{...dip('IC socket · 16-pin','p1 p2 p3 p4 p5 p6 p7 p8 p9 p10 p11 p12 p13 p14 p15 p16',{model:'visual',category:'Prototyping'}),footprint:'Socket DIP-16'}
});

export const physicalCatalog=physical;
export const digitalProfiles=modes;
