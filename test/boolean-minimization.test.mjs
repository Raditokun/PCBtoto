import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { referenceCost, seededFunctions, truthValues } from '../benchmarks/logic-analyzer/reference-cover.mjs';
import { minimizeBoolean, minimizeLogicReport } from '../core/boolean-minimization.mjs';
import { verifyKarnaughMap, verifyMinimizedForm } from '../core/boolean-verification.mjs';
import { analyzeLogic } from '../core/logic-analyzer.mjs';

const letters = ['A','B','C','D'];
const rowsWith = (width,rows) => truthValues(2 ** width,rows.reduce((bits,row) => bits | 2 ** row,0));
const example = name => readFileSync(new URL(`../examples/logic-${name}.cdl`,import.meta.url),'utf8');
const circuit = body => 'circuit "Stage 2"\nboard off\n' + body;

function verifyCosts(variables, values, dontCares = [], request = true) {
  const result = minimizeBoolean({ variables,values,dontCares },request);
  assert.equal(result.status,'exact',JSON.stringify({ variables,values,dontCares,result }));
  for (const [name,target] of [['sop',1],['pos',0]]) {
    const form = result.forms[name];
    if (!form) continue;
    assert.deepEqual(form.cost,referenceCost(values,target,dontCares),JSON.stringify({ name,values,dontCares }));
    assert.deepEqual(form.verification,{ equivalent:true,minimality:'proven' });
    const problem = { variables:result.variables,values,dontCares:new Set(dontCares) };
    assert.equal(verifyMinimizedForm(problem,form,result.map),true);
  }
  return result;
}

test('every two- and three-variable function has minimum SOP and POS against an independent exact-cover reference', () => {
  for (const width of [2,3]) {
    const variables = letters.slice(0,width);
    const rows = 2 ** width;
    for (let bits = 0; bits < 2 ** rows; bits++) verifyCosts(variables,truthValues(rows,bits));
  }
});

test('a seeded four-variable corpus and adversarial masks match the independent exact-cover reference', () => {
  for (const [index,values] of [...seededFunctions(640)].entries()) {
    verifyCosts(letters,values);
    if (index % 5 === 0) verifyCosts(letters,values,[index % 16,(index + 4) % 16,(index + 9) % 16]);
  }
  for (const ones of [[0],[0,2,8,10],[1,3,5,7,8,9,10,11,14,15],
    [0,1,2,3,4,5,6,8,9,10,12,13,14],[0,3,5,6,9,10,12,15]]) {
    verifyCosts(letters,rowsWith(4,ones));
  }
});

test('constant and one-variable tables retain identities and literal costs', () => {
  for (const value of [0,1]) {
    const constant = verifyCosts([],[value]);
    assert.equal(constant.map.cells.length,1);
    assert.equal(constant.map.cells[0].binary,'');
    assert.equal(constant.forms.sop.equation.text,String(value));
    assert.equal(constant.forms.pos.equation.text,String(value));
    const full = verifyCosts(letters,Array(16).fill(value));
    const group = full.forms[value ? 'sop' : 'pos'].groups[0];
    assert.equal(group.size,16);
    assert.deepEqual(group.fixed,[]);
    assert.deepEqual(group.eliminated,[0,1,2,3]);
    assert.equal(group.axes.wrapsRows,false);
    assert.equal(group.axes.wrapsColumns,false);
  }
  const inverter = verifyCosts(['Input'],[1,0]);
  assert.deepEqual(inverter.map.columnCodes,['0','1']);
  assert.equal(inverter.forms.sop.equation.text,'NOT Input');
  assert.equal(inverter.forms.pos.equation.text,'NOT Input');
  const optional = verifyCosts(letters,[...Array(8).fill(0),...Array(8).fill(1)],Array.from({length:16},(_,i)=>i));
  assert.deepEqual(optional.forms.sop.cost, { terms:0,literals:0 });
  assert.deepEqual(optional.forms.pos.cost, { terms:0,literals:0 });
});

test('Gray codes, horizontal and vertical wrap and the four corners are mapped to the original rows', () => {
  const cases = [
    { rows:[0,2],pattern:'00-0',axes:[false,true] },
    { rows:[0,8],pattern:'-000',axes:[true,false] },
    { rows:[0,2,8,10],pattern:'-0-0',axes:[true,true] }
  ];
  // 00 and 10 lie at opposite ends of a Gray-code axis, and differ in its first bit.
  for (const { rows,pattern,axes } of cases) {
    const result = verifyCosts(letters,rowsWith(4,rows));
    assert.deepEqual(result.map.rowCodes,['00','01','11','10']);
    assert.deepEqual(result.map.columnCodes,['00','01','11','10']);
    assert.deepEqual(result.map.cells.map(cell => cell.index),[0,1,3,2,4,5,7,6,12,13,15,14,8,9,11,10]);
    const [group] = result.forms.sop.groups;
    assert.equal(group.pattern,pattern);
    assert.deepEqual(group.includedRows,rows);
    assert.deepEqual([group.axes.wrapsRows,group.axes.wrapsColumns],axes);
    assert.deepEqual(group.cells.map(cell => cell.index),rows);
  }
});

test('overlapping groups and equal-cost covers retain stable identifiers', () => {
  const majority = verifyCosts(letters.slice(0,3),rowsWith(3,[3,5,6,7]));
  assert.equal(majority.forms.sop.groups.filter(group => group.includedRows.includes(7)).length,3);
  assert.ok(majority.forms.sop.groups.every(group => group.essential));
  const values = rowsWith(3,[0,1,2,5,6,7]);
  const result = verifyCosts(letters.slice(0,3),values);
  const { sop } = result.forms;
  assert.deepEqual(sop.cost,{ terms:3,literals:6 });
  assert.ok(sop.alternatives.length >= 1);
  assert.notDeepEqual(sop.groups.map(group => group.id),sop.alternatives[0]);
  const limited = verifyCosts(letters.slice(0,3),values,[],{ limits:{ maxAlternatives:0 } });
  assert.deepEqual(limited.forms.sop.groups,sop.groups);
  assert.deepEqual(limited.forms.sop.alternatives,[]);
  assert.deepEqual(minimizeBoolean({ variables:letters.slice(0,3),values }),result);
});

test('explicit masks help simplify without changing binary or nonbinary evidence', () => {
  const values = [0,1,1,0];
  const result = verifyCosts(['A','B'],values,[3]);
  assert.deepEqual(result.forms.sop.cost,{ terms:2,literals:2 });
  const cell = result.map.cells.find(item => item.index === 3);
  assert.deepEqual([cell.value,cell.display,cell.dontCare,cell.maxterm],[0,'-',true,3]);
  assert.ok(result.forms.sop.groups.some(group => group.dontCareRows.includes(3)));
  assert.match(result.forms.sop.groups[0].explanation,/Eliminates/);
  const nonbinary = minimizeBoolean({ variables:['A','B'],values:[0,'X','Z',1],dontCares:[1,2] });
  assert.equal(nonbinary.status,'unavailable');
  assert.equal(nonbinary.forms,undefined);
  assert.deepEqual(nonbinary.nonbinaryRows,[{index:1,value:'X'},{index:2,value:'Z'}]);
  assert.deepEqual(nonbinary.map.cells.map(item => item.display),[0,'X','Z',1]);
});

test('the independent checker rejects altered map cells, group geometry, literals, or equation text', () => {
  const values = rowsWith(4,[0,2,8,10]);
  const solution = verifyCosts(letters,values);
  const problem = { variables:solution.variables,values,dontCares:new Set() };
  const badMap = structuredClone(solution.map);
  [badMap.columnCodes[2],badMap.columnCodes[3]] = [badMap.columnCodes[3],badMap.columnCodes[2]];
  assert.equal(verifyKarnaughMap(problem,badMap),false);
  for (const change of [
    form => form.groups[0].axes.wrapsRows = false,
    form => form.groups[0].term.literals[0].negated = false,
    form => form.groups[0].includedRows.pop(),
    form => form.groups[0].size = 3,
    form => form.groups[0].requiredRows[0] = 1,
    form => form.equation.text = '0',
    form => form.groups = []
  ]) {
    const bad = structuredClone(solution.forms.sop);
    change(bad);
    assert.equal(verifyMinimizedForm(problem,bad,solution.map),false);
  }
});

test('arithmetic, mux, encoder, decoder and parity truth tables minimize as expected', () => {
  const tables = [
    [2,(a,b)=>(a+b)&1], [2,(a,b)=>a&b], [2,(a,b)=>(a-b)&1], [2,(a,b)=>Number(a<b)],
    [3,(a,b,c)=>(a+b+c)&1], [3,(a,b,c)=>Number(a+b+c>1)],
    [3,(a,b,c)=>(a-b-c)&1], [3,(a,b,c)=>Number(a<b+c)],
    [3,(s,a,b)=>s?b:a], [3,(a,b,c)=>c|(a&(1-b))],
    [2,(a,b)=>Number(a+2*b===2)], [4,(a,b,c,d)=>a^b^c^d]
  ];
  for (const [width,formula] of tables) {
    const values = Array.from({ length:2 ** width },(_,row) => formula(...Array.from({length:width},(_,bit)=>row>>(width-1-bit)&1)));
    verifyCosts(letters.slice(0,width),values);
  }
  for (const op of ['not','and','or','nand','nor','xor','xnor']) {
    const report = analyzeLogic(circuit(`part G ${op}\nport input "A" G.a\n${op==='not'?'':'port input "B" G.b\n'}port output "Y" G.q`),
      { minimize:true });
    assert.equal(report.minimization.status,'exact');
    verifyCosts(report.inputs.map(item => item.label),report.rows.map(row => row.outputs[0]));
  }
});

test('opt-in analysis preserves Stage 1 content, display ordering and subsystem boundaries', () => {
  const full = example('full-adder');
  const base = analyzeLogic(full);
  const { minimization,...staged } = analyzeLogic(full,{ minimize:true });
  assert.deepEqual(staged,base);
  assert.equal(minimization.status,'exact');
  assert.deepEqual(minimization.outputs.map(item => item.label),['Sum','Carry']);
  assert.deepEqual(minimization.outputs[1].forms.sop.cost,{terms:3,literals:6});
  const requested = analyzeLogic(full,{
    inputs:['Cin','A',{pin:'B',label:'B_{%}\\'}], dontCares:[{output:'Carry',rows:[7]}],
    minimize:{ form:'pos',outputs:['Carry'],maps:false }
  });
  const [result] = requested.minimization.outputs;
  assert.deepEqual(requested.minimization.variables.map(item => item.label),['Cin','A','B_{%}\\']);
  assert.equal(result.mapUnavailable,'disabled');
  assert.deepEqual(Object.keys(result.forms),['pos']);
  assert.match(result.forms.pos.equation.latex,/\\text\{B\\_\\\{\\%\\\}\\textbackslash\{\}\}/);
  assert.equal(requested.rows[7].outputs[1],1);
  const scoped = analyzeLogic(circuit('part R resistor\npart G not\nwire R.p1 G.a\nport output "Y" G.q'),
    { parts:['G'],inputs:['G.a'],minimize:'sop' });
  assert.equal(scoped.minimization.outputs[0].forms.sop.equation.text,'NOT G.a');
});

test('multiplexer and modeled seven-segment functions generate per-output results through the CLI', () => {
  for (const name of ['multiplexer','seven-segment']) {
    const text = example(name);
    const cli = spawnSync(process.execPath,['tools/cli.mjs','logic','-','--minimize','both'],{ input:text,encoding:'utf8' });
    assert.equal(cli.status,0,cli.stderr);
    const result = JSON.parse(cli.stdout);
    assert.deepEqual(result,analyzeLogic(text,{ minimize:true }));
    assert.equal(result.minimization.status,'exact');
    for (const [index,output] of result.minimization.outputs.entries()) {
      assert.deepEqual(output.forms.sop.cost,referenceCost(result.rows.map(row => row.outputs[index]),1));
      assert.deepEqual(output.forms.pos.cost,referenceCost(result.rows.map(row => row.outputs[index]),0));
    }
  }
  const z = analyzeLogic(example('seven-segment').replace('7448','7447'),{ minimize:true });
  assert.equal(z.status,'partial');
  assert.equal(z.minimization.status,'unavailable');
  assert.ok(z.minimization.outputs[0].nonbinaryRows.some(row => row.value==='Z'));
});

test('symbolic minimization remains available above four variables', () => {
  const variables = ['A','B','C','D','E'];
  const values = Array.from({ length:32 },(_,row) => row>>4);
  const result = minimizeBoolean({ variables,values });
  assert.equal(result.status,'exact');
  assert.equal(result.mapUnavailable,'more-than-four-variables');
  assert.equal(result.forms.sop.equation.text,'A');
  assert.equal(result.forms.pos.equation.text,'A');
  assert.equal(result.forms.sop.groups[0].cells,undefined);
});

test('invalid inputs, aggregate budgets and cancellation preserve the original circuit report', t => {
  const variables = letters.slice(0,3), values = rowsWith(3,[0,1,2,5,6,7]);
  for (const [key,max] of Object.entries({ maxPrimeImplicants:1,maxIntermediate:2,maxCoverNodes:1,maxWork:1,maxReportBytes:512 })) {
    const result = minimizeBoolean({ variables,values },{ limits:{ [key]:max } });
    assert.equal(result.status,'limited',JSON.stringify(result));
    assert.equal(result.code,key);
    assert.equal(result.forms,undefined);
  }
  for (const request of [
    { variables,values:[0,1] },{ variables:['A','A','B'],values },{ variables,values,dontCares:[8] },
    { variables,values:[0,1,0,1,0,1,0,2] },{ variables,values,minterms:[0] }
  ]) assert.equal(minimizeBoolean(request).status,'invalid');
  const full = example('full-adder'), stage1 = analyzeLogic(full);
  let checks = 0;
  for (const [request,expected] of [
    [{ limits:{ maxPrimeImplicants:6 } },'limited'],
    [{ outputs:['unknown'] },'invalid'],
    [{ shouldCancel:()=>++checks>2 },'cancelled']
  ]) {
    const { minimization,...original } = analyzeLogic(full,{ minimize:request });
    assert.deepEqual(original,stage1);
    assert.equal(minimization.status,expected);
    assert.equal(minimization.outputs,undefined);
  }
  const controller = new AbortController();
  controller.abort();
  assert.equal(minimizeBoolean({ variables,values },{ signal:controller.signal }).status,'cancelled');
  const shuffled = { ...stage1,rows:stage1.rows.slice().reverse() };
  assert.equal(minimizeLogicReport(shuffled).status,'invalid');
  let ticks = 0;
  t.mock.method(performance,'now',()=> ++ticks > 4 ? 5 : 0);
  const timed = minimizeBoolean({ variables,values },{ limits:{ maxTimeMs:4 } });
  assert.equal(timed.code,'maxTimeMs');
  assert.equal(timed.forms,undefined);
});
