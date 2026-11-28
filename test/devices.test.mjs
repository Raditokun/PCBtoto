import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import { catalog } from '../core/catalog.mjs';
import { parseCDL, validateProject } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';
import { importSpiceModel } from '../core/spice-model.mjs';

function run(source, options={}) { return simulate(parseCDL(source),options); }

test('physical ICs expose numbered package pins and keep the generic models',()=>{
  for(const type of ['7400','74ls02','74hc04','74hct08','7432','7486','7474','74hc74','74hct74','7476','74ls76','74hc112','cd4511','7447','7448','7490','7493','cd4017','74hc393','74151','74153','74157','74hc595','74hc165','ne555','tlc555','ne556','lm358','lm741','7805','7812','lm317','2n3904','2n3906','bc547b','bc557b','seven_ca','seven_cc']) {
    const entry=catalog[type];
    assert.ok(entry?.datasheet?.startsWith('https:'),type);
    assert.equal(new Set(entry.pins.map(pin=>pin.number)).size,entry.pins.length,type);
    assert.ok(entry.footprint,type);
  }
  assert.deepEqual(catalog['74hc74'].pins.map(pin=>pin.id),['1clr','1d','1clk','1pre','1q','1nq','gnd','2nq','2q','2pre','2clk','2d','2clr','vcc']);
  assert.equal(catalog['2n3904'].pins[0].id,'e');
  assert.equal(catalog.bc557b.pins[0].id,'c');
  assert.ok(catalog.jk&&catalog.and&&catalog.dff);
});

const supply=`board off
part V voltage at 100 110 voltage=5
net VCC V.pos
net GND V.neg
`;

test('HC gate resolves X and an unpowered IC goes high impedance',()=>{
  const result=run(`circuit "Logic supply response"
${supply}
part I voltage at 120 250 voltage=2.1
part U 74hc00 at 385 210
net VCC U.14 U.2
net GND U.7 I.neg
wire I.pos U.1
sim duration=2us step=100ns
stimulus at 500ns I.voltage value=5
stimulus at 1us V.voltage value=0
assert at 200ns pin U.3 logic=X
assert at 550ns pin U.3 logic=0
assert at 1.1us pin U.3 logic=Z
`);
  assert.ok(result.assertions.every(check=>check.passed),JSON.stringify(result.assertions));
  const fall=result.digitalEvents.find(event=>event.pin==='U.1y'&&event.value===0);
  assert.ok(Math.abs(fall.time-514e-9)<1e-12);
});

test('physical D flip-flop honors asynchronous controls and setup timing',()=>{
  const result=run(`circuit "D and async clear"
${supply}
part CLK voltage at 120 250 voltage=0
part D voltage at 180 250 voltage=0
part CLR voltage at 220 250 voltage=5
part U 74hc74 at 385 210
net VCC U.vcc U.1pre U.2clr U.2pre
net GND U.gnd CLK.neg D.neg CLR.neg U.2d U.2clk
wire D.pos U.1d
wire CLK.pos U.1clk
wire CLR.pos U.1clr
sim duration=1us step=100ns
stimulus at 100ns D.voltage value=5
stimulus at 200ns CLK.voltage value=5
stimulus at 300ns CLR.voltage value=0
stimulus at 400ns CLR.voltage value=5
stimulus at 500ns CLK.voltage value=0
stimulus at 599ns D.voltage value=0
stimulus at 600ns CLK.voltage value=5
assert at 250ns pin U.1q logic=1
assert at 350ns pin U.1q logic=0
assert at 650ns pin U.1q logic=X
`);
  assert.ok(result.assertions.every(check=>check.passed),JSON.stringify(result.assertions));
  assert.ok(result.warnings.some(item=>item.message.includes('violated setup time')));
});

test('decoder drives seven-segment loads and warns on mismatched polarity',()=>{
  const cdl=`circuit "BCD output"
${supply}
part U cd4511 at 350 150
part R resistor at 520 150 resistance=330
part DS seven_cc at 650 150
net VCC U.a U.lt U.bi U.vdd
net GND U.b U.c U.d U.le U.gnd DS.com1
wire U.sb R.p1
wire R.p2 DS.b
sim duration=200ns step=20ns
assert at 100ns pin U.sb logic=1
assert at 100ns pin U.sa logic=0
`;
  const correct=run(cdl);
  assert.ok(correct.assertions.every(item=>item.passed));
  assert.ok(correct.frames[0].components.DS.segments.b>.001);
  const incorrect=run(cdl.replace('seven_cc','seven_ca'));
  assert.ok(incorrect.warnings.some(item=>item.code==='display-polarity'&&item.suggestion));
});

test('timed transient state continues across a changed switch',()=>{
  const project=parseCDL(`circuit "Hold charge"
board off
part V voltage at 100 100
part R resistor at 250 100 resistance=1k
part S switch at 300 100
part C capacitor at 400 100 capacitance=100uF
wire V.pos S.p1
wire S.p2 R.p1
wire R.p2 C.p1
wire C.p2 V.neg
probe "Charge" C.p1 C.p2
sim duration=50ms step=1ms
`);
  const first=simulate(project,{captureState:true});
  project.parts.find(part=>part.id==='S').props.closed=false;
  const second=simulate(project,{continuation:first.checkpoint});
  assert.equal(second.frames[0].time,.05);
  assert.ok(second.frames.at(-1).probes.Charge>1.9);
  assert.ok(simulate(project).frames.at(-1).probes.Charge<.01);
});

test('custom truth tables and imported SPICE model parameters are usable',()=>{
  const project=parseCDL(`circuit "Custom inverter"
${supply}
part D voltage at 130 250 voltage=5
net GND D.neg
`);
  const pins=[{id:'a',name:'A',x:-35,y:0,role:'input'},{id:'y',name:'Y',x:35,y:0,role:'output'},{id:'vcc',name:'VCC',x:0,y:-35,role:'power'},{id:'gnd',name:'GND',x:0,y:35,role:'ground'}];
  project.custom.inverter={name:'Custom inverter',prefix:'U',model:'digital',pins,logic:{family:'HC',supply:{positive:'vcc',negative:'gnd',min:2,max:6},rows:[{if:{a:0},then:{y:1}},{if:{a:1},then:{y:0}}]}};
  project.parts.push({id:'U1',type:'inverter',x:320,y:270});
  project.labels.push({name:'VCC',pin:'U1.vcc'},{name:'GND',pin:'U1.gnd'});
  project.wires.push({id:'W1',a:'D.pos',b:'U1.a',color:'green',points:[]});
  assert.equal(simulate(validateProject(project),{mode:'dc'}).frames[0].digital['U1.y'],0);
  const model=importSpiceModel('.MODEL Example D (IS=14F N=1.8 RS=0.9)');
  assert.equal(model.is,1.4e-14);
  assert.equal(model.type,'D');
});

test('NE555 oscillates in astable mode and ends an externally triggered one-shot',()=>{
  const astable=run(readFileSync(new URL('../examples/ne555-astable.cdl',import.meta.url),'utf8'));
  assert.ok(astable.assertions.every(check=>check.passed),JSON.stringify(astable.assertions));
  const monostable=run(`circuit "555 one-shot"
${supply}
part T voltage at 240 150 voltage=5
part U ne555 at 400 170
part R resistor at 570 160 resistance=1k
part C capacitor at 680 250 capacitance=1uF
net VCC U.vcc U.reset R.p1
net GND U.gnd C.p2 T.neg
net TIMING U.thresh U.disch R.p2 C.p1
wire T.pos U.trig
probe "Output" U.out
sim duration=4ms step=20us
stimulus at 1ms T.voltage value=0
stimulus at 1.1ms T.voltage value=5
assert at 500us probe "Output" max=.5V
assert at 1.5ms probe "Output" min=2.5V
assert at 3ms probe "Output" max=.5V
`);
  assert.ok(monostable.assertions.every(check=>check.passed),JSON.stringify(monostable.assertions));
});

test('NPN and PNP switches drive loads in their expected polarity',()=>{
  const npn=run(`circuit "NPN low side"
${supply}
part Q 2n3904 at 430 250
part L resistor at 500 130 resistance=1k
part B resistor at 290 300 resistance=10k
net VCC L.p1 B.p1
net GND Q.e
wire L.p2 Q.c
wire B.p2 Q.b
probe "Collector" Q.c
`,{mode:'dc'});
  assert.ok(npn.frames[0].components.L.current>.0045,JSON.stringify(npn.frames[0]));
  const pnp=run(`circuit "PNP high side"
${supply}
part Q 2n3906 at 430 250
part L resistor at 500 130 resistance=1k
part B resistor at 290 300 resistance=10k
net VCC Q.e
net GND L.p2 B.p1
wire L.p1 Q.c
wire B.p2 Q.b
`,{mode:'dc'});
  assert.ok(pnp.frames[0].components.L.current>.0045,JSON.stringify(pnp.frames[0]));
});

test('LM358 follower and 7805 produce stable DC voltages',()=>{
  const follower=run(`circuit "LM358 follower"
${supply}
part I voltage at 140 310 voltage=2
part U lm358 at 390 200
part R resistor at 600 200 resistance=10k
net VCC U.vcc
net GND U.vee I.neg R.p2 U.in2p
wire I.pos U.in1p
wire U.out1 U.in1n
wire U.out2 U.in2n
wire U.out1 R.p1
probe "Output" U.out1
`,{mode:'dc'});
  assert.ok(Math.abs(follower.frames[0].probes.Output-2)<.03,JSON.stringify(follower.frames[0]));
  const regulator=run(`circuit "7805 circuit"
board off
part V voltage at 100 100 voltage=9
part U 7805 at 200 200
part R resistor at 350 200 resistance=1k
wire V.pos U.in
wire V.neg U.gnd
wire U.out R.p1
wire R.p2 U.gnd
probe "Regulated" U.out U.gnd
`,{mode:'dc'});
  assert.ok(Math.abs(regulator.frames[0].probes.Regulated-5)<.03,JSON.stringify(regulator.frames[0]));
});

test('74HC595 stores data on separate edges and tri-states the parallel bus',()=>{
  const result=run(`circuit "Parallel shift output"
${supply}
part SH voltage at 200 240 voltage=0
part ST voltage at 240 240 voltage=0
part EN voltage at 280 240 voltage=5
part U 74hc595 at 430 210
net VCC U.vcc U.mr U.ds
net GND U.gnd SH.neg ST.neg EN.neg
wire SH.pos U.shclk
wire ST.pos U.stclk
wire EN.pos U.oe
sim duration=1us step=100ns
stimulus at 100ns SH.voltage value=5
stimulus at 200ns ST.voltage value=5
stimulus at 300ns EN.voltage value=0
stimulus at 500ns EN.voltage value=5
assert at 250ns pin U.qa logic=Z
assert at 350ns pin U.qa logic=1
assert at 550ns pin U.qa logic=Z
`);
  assert.ok(result.assertions.every(item=>item.passed),JSON.stringify(result.assertions));
});

test('LCD character writes update display RAM',()=>{
  const inputs=['rs','e',...Array.from({length:8},(_,i)=>`d${i}`)];
  const devices=inputs.map((pin,i)=>`part I${i} voltage at ${120+i*25} 375 voltage=0\nnet GND I${i}.neg\nwire I${i}.pos U.${pin}`).join('\n');
  const time=(at,pin,value)=>`stimulus at ${at}us I${inputs.indexOf(pin)}.voltage value=${value}`;
  const write=(at,value,data)=>[
    time(at,'rs',data?5:0),...Array.from({length:8},(_,i)=>time(at,`d${i}`,(value&(1<<i))?5:0)),time(at+1,'e',5),time(at+2,'e',0)
  ].join('\n');
  const result=run(`circuit "LCD character write"
${supply}
part U lcd at 490 180
net VCC U.vdd
net GND U.vss U.rw
${devices}
sim duration=30us step=1us
${write(3,0x0c,false)}
${write(9,0x41,true)}
${write(15,0x42,true)}
`);
  const display=result.frames.at(-1).components.U.display;
  assert.equal(display.on,true);
  assert.equal(display.lines[0].slice(0,2),'AB');
});

test('OLED accepts I²C display enable and bitmap writes',()=>{
  let time=1;
  const steps=[];
  const set=(part,value)=>steps.push(`stimulus at ${time++}us ${part}.voltage value=${value?3.3:0}`);
  const byte=value=>{
    for(let i=7;i>=0;i--){set('SCL',false);set('SDA',value&(1<<i));set('SCL',true);}
    set('SCL',false);set('SDA',true);set('SCL',true);set('SCL',false);
  };
  const message=contents=>{
    set('SDA',false);
    for(const data of [0x78,...contents])byte(data);
    set('SDA',false);set('SCL',true);set('SDA',true);
  };
  message([0,0xaf]);
  message([0x40,0x81]);
  const result=run(`circuit "OLED bitmap"
board off
part V voltage at 100 100 voltage=3.3
part SDA voltage at 180 220 voltage=3.3
part SCL voltage at 240 220 voltage=3.3
part U oled at 430 240
wire V.pos U.vcc
net GND U.gnd V.neg SDA.neg SCL.neg
wire SDA.pos U.sda
wire SCL.pos U.scl
sim duration=${time+2}us step=5us
${steps.join('\n')}
`);
  const display=result.frames.at(-1).components.U.display;
  assert.equal(display.on,true);
  assert.equal(display.pixels.slice(0,2),'81');
});
