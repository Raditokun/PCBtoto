import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { counterCircuit } from '../benchmarks/logic-analyzer/sequential-fixtures.mjs';
import { minimizeBoolean } from '../core/boolean-minimization.mjs';
import { evaluateBooleanTerms } from '../core/boolean-verification.mjs';
import { characteristicBit, requiredExcitation } from '../core/flip-flop-excitation.mjs';
import { analyzeLogic } from '../core/logic-analyzer.mjs';
import { addPart, newWire, parseCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const example = name => readFileSync(new URL(`../examples/logic-${name}.cdl`,import.meta.url),'utf8');
const circuit = body => 'circuit "Sequential fixture"\nboard off\n'+body;
const encode = (n,bits) => n.toString(2).padStart(bits,'0');
const physical = example('sequential-clear-preset');
const fixedControls = { Clear:1,Preset:1 };

function checked(source,options={},expected='verified',base={}) {
  const result=analyzeLogic(source,{ ...base,sequential:{ ...options } });
  assert.equal(result.sequential.status,expected,JSON.stringify(result.sequential.diagnostics??result.sequential.message));
  return result.sequential;
}

function checkEdges(report) {
  assert.equal(report.graph.edges.length,report.rows.filter(row=>row.valid).length);
  for (const edge of report.graph.edges) {
    const row=report.rows[edge.rows[0]];
    assert.deepEqual([edge.from,edge.to,edge.input,edge.outputsBefore,edge.outputsAfter],
      [row.presentId,row.nextId,row.inputId,row.outputsBefore,row.outputsAfter]);
  }
}

test('D tables preserve output sampling, true initial-state assumptions and a single bit for Q and Q bar', () => {
  const text=example('d-flip-flop');
  const base=analyzeLogic(text);
  const project=parseCDL(text,{ logical:true });
  const before=structuredClone(project);
  const result=checked(project);
  assert.deepEqual(project,before);
  assert.equal(base.sequential,undefined);
  assert.equal(base.status,'classified');
  assert.deepEqual(result.stateVariables.map(({ pin,complement,storage })=>[pin,complement,storage]),[['Q.q','Q.nq','value']]);
  assert.deepEqual(result.inputs.map(item=>item.label),['Data']);
  assert.equal(result.clock.edge,'rising');
  assert.deepEqual(result.rows.map(row=>[row.presentId,row.inputId,row.nextId,row.outputsBefore.join(''),row.outputsAfter.join('')]),[
    ['0','0','0','01','01'],['0','1','1','01','10'],['1','0','0','10','01'],['1','1','1','10','10']
  ]);
  assert.equal(result.graph.outputBehavior,'moore');
  assert.equal(result.reachability.status,'undetermined');
  assert.equal(result.reachability.initial,undefined);
  assert.equal(result.equations.combinedVerification.status,'verified');
  assert.ok(result.equations.combinedVerification.excitationEvaluations>0);
  checkEdges(result);

  const reach=checked(text,{initialState:'0',allowedInputs:['0'],stateLabels:{'0':'Wait','1':'On'}});
  assert.deepEqual(reach.reachability.reachable,['0']);
  assert.deepEqual(reach.reachability.unreachable,['1']);
  assert.equal(reach.rows.length,4);
  assert.ok(reach.graph.nodes.find(node=>node.id==='0').terminal);
  assert.equal(reach.graph.nodes.find(node=>node.id==='0').label,'Wait');
  assert.equal(reach.graph.edges.find(edge=>edge.input==='1').permitted,false);
  assert.ok(reach.equations.functions.every(item=>item.notation.dontCares.length===0));
});

test('JK transitions and jointly minimized excitations match an independent characteristic table', () => {
  const text=circuit(`part Q jk
port input "Clock" Q.clk
port input "J" Q.j
port input "K" Q.k
port output "Q" Q.q`);
  const result=checked(text,{clock:'Clock',edge:'falling',minimize:'pos'});
  assert.equal(result.clock.before,1);
  assert.equal(result.clock.after,0);
  assert.deepEqual(result.rows.map(row=>row.nextId),['0','0','1','1','1','0','1','0']);
  assert.deepEqual(result.rows.map(row=>row.excitation[0].required),
    [[0,'-'],[0,'-'],[1,'-'],[1,'-'],['-',0],['-',1],['-',0],['-',1]]);
  assert.equal(result.equations.combinedVerification.excitationEvaluations,8);
  assert.deepEqual(result.equations.functions[1].notation.dontCares,[4,5,6,7]);
  assert.deepEqual(result.equations.functions[2].notation.dontCares,[0,1,2,3]);
  assert.deepEqual(result.equations.actualExcitation.map(item=>item.pin),['Q.j','Q.k']);
});

test('conventional D, T, JK and SR rules cover all four transitions and respect forbidden SR input', () => {
  const expected={
    dff:[[0],[1],[0],[1]],t:[[0],[1],[1],[0]],jk:[[0,'-'],[1,'-'],['-',1],['-',0]],
    sr:[[0,'-'],[1,0],[0,1],['-',0]]
  };
  for (const [kind,table] of Object.entries(expected)) for (let q=0;q<=1;q++) for (let next=0;next<=1;next++) {
    const required=requiredExcitation(kind,q,next);
    assert.deepEqual(required,table[q*2+next]);
    for (let value=0;value<2**required.length;value++) {
      const bits=[...encode(value,required.length)].map(Number);
      if (required.every((entry,slot)=>entry==='-'||entry===bits[slot])) assert.equal(characteristicBit(kind,q,bits),next);
    }
  }
  assert.equal(characteristicBit('sr',1,[1,1]),'X');
  assert.equal(requiredExcitation('jk','X',0),null);
  // Check both minimized inputs together for every one-bit SR machine with one external input.
  for (let functionId=0;functionId<16;functionId++) {
    const next=Array.from({length:4},(_,row)=>(functionId>>row)&1);
    const requirements=next.map((value,row)=>requiredExcitation('sr',row>>1,value));
    const equations=[0,1].map(slot=>{
      const values=requirements.map(required=>required[slot]==='-'?0:required[slot]);
      const dontCares=requirements.flatMap((required,row)=>required[slot]==='-'?[row]:[]);
      const result=minimizeBoolean({variables:['Q','Input'],values,dontCares});
      assert.equal(result.status,'exact');
      return result.forms;
    });
    for (const form of ['sop','pos']) for (const [row,expectedNext] of next.entries()) {
      const bits=[row>>1,row&1];
      const inputs=equations.map(equation=>evaluateBooleanTerms(form,equation[form].groups.map(group=>group.term.literals),bits));
      assert.notDeepEqual(inputs,[1,1]);
      assert.equal(characteristicBit('sr',bits[0],inputs),expectedNext);
    }
  }
});

test('two- and three-bit counters update atomically and match arithmetic including up/down', () => {
  for (const width of [2,3]) for (const upDown of [false,true]) {
    const report=checked(counterCircuit(width,{ upDown }),{initialState:'0'.repeat(width),minimize:false});
    const count=2**width;
    assert.equal(report.rows.length,count*(upDown?2:1));
    for (const row of report.rows) {
      const q=parseInt(row.presentId,2),d=row.inputs[0]===1?-1:1;
      assert.equal(row.nextId,encode((q+d+count)%count,width));
    }
    assert.equal(report.graph.cycles[0].length,count);
    assert.equal(report.reachability.reachable.length,count);
    checkEdges(report);
  }
  const report=checked(example('synchronous-counter'),{initialState:'00'});
  assert.equal(report.equations.combinedVerification.status,'verified');
  assert.deepEqual(report.rows.map(row=>row.nextId),['01','10','11','00']);
});

test('shift, ring, and Johnson updates read every old storage value before committing any bit', () => {
  const chain=circuit(`part A dff
part B dff
part C dff
wire A.clk B.clk
wire A.clk C.clk
wire A.q B.d
wire B.q C.d
port input "Clock" A.clk
port input "Data" A.d
port output "Tail" C.q`);
  const data=checked(chain,{ state:[{pin:'A.q',label:'Stage A'},'B.q','C.q'],initialState:'000' });
  assert.equal(data.rows.find(row=>row.presentId==='010' && row.inputId==='1').nextId,'101');
  assert.deepEqual(data.stateVariables.map(item=>item.label),['Stage A','B.q','C.q']);
  assert.equal(data.reachability.reachable.length,8);
  const ring=checked(chain.replace('port input "Data" A.d','wire C.q A.d'),{initialState:'001'});
  assert.deepEqual(ring.reachability.reachable,['001','010','100']);
  assert.ok(ring.graph.cycles.some(group=>group.join(',')==='001,010,100'));
  const johnson=checked(chain.replace('port input "Data" A.d','wire C.nq A.d'),{initialState:'000'});
  assert.deepEqual(johnson.reachability.reachable,['000','001','011','100','110','111']);
  assert.deepEqual(johnson.reachability.unreachable,['010','101']);
  assert.ok(johnson.equations.functions.every(item=>item.notation.dontCares.length===0));
  assert.equal(checked(chain,{state:['A.q','C.q']},'invalid').code,'invalid-sequential-request');
});

test('modulo-3 recovery and enable logic are enumerated, and Mealy outputs use the pre-edge sample', () => {
  const counter=circuit(`part M dff
part L dff
part N not
part H and
part Z nor
wire M.clk L.clk
net High M.q N.a Z.a
net Low L.q H.b Z.b
wire N.q H.a
wire H.q M.d
wire Z.q L.d
port input "Clock" M.clk
port output "High" M.q
port output "Low" L.q`);
  const result=checked(counter,{state:['M.q','L.q'],initialState:'00'});
  assert.deepEqual(result.rows.map(row=>row.nextId),['01','10','00','00']);
  assert.deepEqual(result.reachability.unreachable,['11']);
  assert.equal(result.graph.edges.find(edge=>edge.from==='11').to,'00');
  const enabled=circuit(`part Q dff
part M mux
part X xor
wire Q.q M.a
wire Q.q X.a
wire M.b X.b
wire M.q Q.d
port input "Clock" Q.clk
port input "Enable" M.sel
port input "Data" M.b
port output "Parity" X.q`);
  const report=checked(enabled);
  assert.equal(report.graph.outputBehavior,'mealy');
  for(const row of report.rows) {
    const [en,data]=row.inputs, q=row.present[0];
    assert.equal(row.next[0],en?data:q);
    assert.equal(row.outputsBefore[0],q^data);
    assert.equal(row.outputsAfter[0],row.next[0]^data);
  }
});

test('physical active-low controls establish explicit initial states and report forbidden simultaneous assertion', () => {
  const options={ controls:fixedControls,initialState:'reset',asyncControls:true };
  const report=checked(physical,options);
  assert.deepEqual(report.stateVariables.map(item=>item.storage),['ff1']);
  assert.equal(report.reachability.initial.state,'0');
  assert.equal(report.reachability.initial.source,'reset');
  assert.equal(report.controls[0].active,0);
  const event=(name) => report.asynchronous.events.find(item => item.drives.length===1 && item.drives[0].pins.includes(name));
  assert.ok(event('U.1clr').rows.every(row=>row.nextId==='0' && row.levels[0].join('')==='01'));
  assert.ok(event('U.1pre').rows.every(row=>row.nextId==='1' && row.levels[0].join('')==='10'));
  const combined=report.asynchronous.events.find(item=>item.drives.length===2);
  assert.ok(combined.rows.every(row=>!row.valid && row.next[0]==='X' && row.levels[0].join('')==='11'));
  assert.equal(checked(physical,{ controls:fixedControls,initialState:'preset' }).reachability.initial.state,'1');
  assert.equal(checked(physical,{ controls:{Clear:0,Preset:1} },'blocked').code,'asynchronous-control-not-inactive');
  const tied=physical.replace('port input "Clear" U.1clr','wire V.pos U.1clr');
  assert.equal(checked(tied,{ controls:{Preset:1},initialState:'reset' },'blocked').code,'initial-control-unavailable');

  const jk=physical.replace('74hc74','74hc112').replace('port input "Data" U.1d','port input "J" U.1j\nport input "K" U.1k');
  const falling=checked(jk,options);
  assert.equal(falling.clock.edge,'falling');
  assert.deepEqual(falling.rows.map(row=>row.nextId),['0','0','1','1','1','0','1','0']);
});

test('multiple-clock, derived-clock, clock-data coupling, async feedback and unsupported catalog state are diagnosed', () => {
  const base=example('synchronous-counter');
  const multi=base.replace('wire Hi.clk Lo.clk','port input "Clock B" Lo.clk');
  assert.equal(checked(multi,{},'blocked').code,'multiple-clock-domains');
  const gated=example('d-flip-flop').replace('port input "Clock" Q.clk','part G not\nport input "Clock" G.a\nwire G.q Q.clk');
  assert.equal(checked(gated,{},'blocked').code,'unsupported-clock');
  const coupled=example('d-flip-flop').replace('port input "Data" Q.d','wire Q.clk Q.d');
  assert.equal(checked(coupled,{},'blocked').code,'clock-in-data-cone');
  const feedback=physical.replace('port input "Clear" U.1clr','wire U.1q U.1clr');
  assert.equal(checked(feedback,{controls:{Preset:1}},'blocked').code,'unsupported-asynchronous-feedback');
  const abstract=circuit('part C counter\nport input "Clock" C.clk\nport input "Reset" C.reset\nport output "Q" C.q0');
  assert.equal(checked(abstract,{},'blocked').code,'unsupported-storage-model');
  const floating=example('d-flip-flop').replace('port input "Data" Q.d','');
  assert.ok(checked(floating,{},'blocked').diagnostics.some(item=>item.code==='floating-input'));
  assert.equal(checked(base,{edge:'falling'},'blocked').code,'clock-selection-mismatch');
});

test('high impedance and unknown state transitions are explicit and never treated as excitation don’t-cares', () => {
  const text=circuit(`part V voltage voltage=5
part U 7447
part Q dff
wire V.pos U.vcc
wire V.neg U.gnd
wire V.pos U.lt
wire V.pos U.rbi
wire V.pos U.bi
wire V.neg U.b
wire V.neg U.c
wire V.neg U.d
wire U.sa Q.d
port input "Clock" Q.clk
port input "A" U.a
port output "Q" Q.q`);
  const result=checked(text,{initialState:'0'},'partial');
  const invalid=result.rows.find(row=>row.presentId==='0' && row.inputId==='1');
  assert.equal(invalid.nextId,null);
  assert.deepEqual(invalid.next,['X']);
  assert.deepEqual(invalid.excitation[0],{actual:['Z'],required:null,compatible:null});
  assert.equal(result.graph.status,'partial');
  assert.equal(result.reachability.status,'indeterminate');
  assert.equal(result.reachability.unreachable,undefined);
  assert.ok(result.equations.functions.every(item=>item.verified===false));
  assert.ok(result.equations.functions.every(item=>item.notation.dontCares.length===0));
});

test('budgets and cancellation omit incomplete tables, and Stage 2 limits retain the verified graph', t => {
  const text=counterCircuit(3,{upDown:true});
  for (const [key,value] of Object.entries({maxStateBits:2,maxVariables:3,maxRows:10,maxNodes:3,maxEdges:6,maxWork:1,maxReportBytes:500})) {
    const report=checked(text,{limits:{[key]:value}},'limited');
    assert.equal(report.code,key);
    assert.equal(report.graph,undefined);
  }
  let checks=0;
  const report=checked(text,{shouldCancel:()=>++checks>6},'cancelled');
  assert.equal(report.rows,undefined);
  const limited=checked(text,{minimize:{limits:{maxWork:1}}});
  assert.equal(limited.equations.minimization.status,'limited');
  assert.equal(limited.graph.status,'verified');
  assert.equal(checked(physical,{controls:fixedControls,asyncControls:true,limits:{maxAsyncRows:1}},'limited').code,'maxAsyncRows');
  let tick=0;
  t.mock.method(performance,'now',()=>tick);
  const timed=checked(text,{limits:{maxTimeMs:2},shouldCancel:()=>{ tick++;return false; }},'limited');
  assert.equal(timed.code,'maxTimeMs');
  assert.equal(timed.graph,undefined);
});

function drive(project,type,pin,props,reference) {
  const drive=addPart(project,type,0,0,props);
  newWire(project,drive.id+'.pos',pin);
  if (reference) newWire(project,drive.id+'.neg',reference);
  return drive.id;
}
function sample(result,time,pins) {
  const frame=result.frames.find(item=>Math.abs(item.time-time)<1e-10);
  assert.ok(frame,`Missing simulator frame at ${time}`);
  return pins.map(pin=>frame.digital[pin]).join('');
}

test('representative ideal counter and physical reset/preset transitions agree with transient simulation', () => {
  const source=example('synchronous-counter');
  const counter=parseCDL(source,{logical:true});
  drive(counter,'clock','Hi.clk',{voltage:5,frequency:500});
  const result=simulate(counter,{duration:.01,step:.0001});
  assert.deepEqual([.0022,.0042,.0062,.0082].map(time=>sample(result,time,['Hi.q','Lo.q'])),
    checked(source,{initialState:'00'}).rows.map(row=>row.nextId));

  const model=parseCDL(physical,{logical:true});
  drive(model,'clock','U.1clk',{voltage:5,frequency:500},'V.neg');
  drive(model,'voltage','U.1d',{voltage:5},'V.neg');
  const clear=drive(model,'voltage','U.1clr',{voltage:0},'V.neg');
  const preset=drive(model,'voltage','U.1pre',{voltage:5},'V.neg');
  model.stimuli.push({time:.0004,part:clear,property:'voltage',value:5},
    {time:.0028,part:clear,property:'voltage',value:0},{time:.0034,part:preset,property:'voltage',value:0});
  const physicalSim=simulate(model,{duration:.004,step:.0001});
  const physicalReport=checked(physical,{controls:fixedControls,asyncControls:true,initialState:'reset'});
  const clocked=physicalReport.rows.find(row=>row.presentId==='0' && row.inputId==='1').outputsAfter.join('');
  const forbidden=physicalReport.asynchronous.events.find(item=>item.drives.length===2).rows[0].levels[0].join('');
  assert.deepEqual([.0002,.0022,.003,.0036].map(time=>sample(physicalSim,time,['U.1q','U.1nq'])),['01',clocked,'01',forbidden]);

  const jkSource=physical.replace('74hc74','74hc112').replace('port input "Data" U.1d','port input "J" U.1j\nport input "K" U.1k');
  const jk=parseCDL(jkSource,{logical:true});
  drive(jk,'clock','U.1clk',{voltage:5,frequency:500},'V.neg');
  for (const pin of ['U.1j','U.1k','U.1pre']) drive(jk,'voltage',pin,{voltage:5},'V.neg');
  const jkClear=drive(jk,'voltage','U.1clr',{voltage:0},'V.neg');
  jk.stimuli.push({time:.0004,part:jkClear,property:'voltage',value:5});
  const jkSim=simulate(jk,{duration:.004,step:.0001});
  const toggle=checked(jkSource,{controls:fixedControls,initialState:'reset'}).rows.filter(row=>row.inputId==='11');
  assert.deepEqual([.0006,.0012,.0022,.0032].map(time=>sample(jkSim,time,['U.1q'])),
    ['0',toggle[0].nextId,toggle[0].nextId,toggle[1].nextId]);
});

test('the CLI emits sequential JSON and leaves combinational default reports compatible', () => {
  const input=example('d-flip-flop');
  const cli=spawnSync(process.execPath,['tools/cli.mjs','logic','-','--sequential','true','--initial-state','0','--minimize','sop'],
    {input,encoding:'utf8'});
  assert.equal(cli.status,0,cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout),analyzeLogic(input,{sequential:{initialState:'0',minimize:{form:'sop'}}}));
  const adder=example('full-adder');
  assert.deepEqual(analyzeLogic(adder,{minimize:true,sequential:false}),analyzeLogic(adder,{minimize:true}));
});
