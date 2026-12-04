import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyzeLogic } from '../core/logic-analyzer.mjs';
import { addPart, newWire, parseCDL } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const source = text => `circuit "Digital test"\nboard off\n${text}`;
const read = name => readFileSync(new URL(`../examples/${name}.cdl`, import.meta.url), 'utf8');
const codes = report => report.diagnostics.map(item => item.code);

function assertCombinational(input, expected, options) {
  const report = analyzeLogic(input, options);
  assert.equal(report.status, 'verified', JSON.stringify(report.diagnostics));
  assert.equal(report.classification, 'combinational');
  for (const row of report.rows) {
    assert.equal(row.binary, row.inputs.join(''));
    assert.equal(row.index, row.inputs.length ? parseInt(row.binary, 2) : 0);
    assert.deepEqual(row.outputs, expected(...row.inputs), row.binary);
  }
  return report;
}

const gate = (type, output = 'G.q') => source(`part G ${type}
port input "A" G.a
${type === 'not' ? '' : 'port input "B" G.b'}
port output "Y" ${output}`);

test('every ideal gate evaluates over its connected inputs and extracts equivalent formulas', () => {
  for (const [type, fn] of Object.entries({
    not: a => 1-a, and: (a,b) => a&b, or: (a,b) => a|b, xor: (a,b) => a^b,
    nand: (a,b) => 1-(a&b), nor: (a,b) => 1-(a|b), xnor: (a,b) => 1-(a^b)
  })) {
    const report = assertCombinational(gate(type), (...args) => [fn(...args)]);
    assert.equal(report.rows.length, type === 'not' ? 2 : 4);
    assert.equal(report.structuralDefinitions.length, 1);
    const func = report.functions[0];
    assert.deepEqual(func.canonical.minterms, report.rows.filter(row => row.outputs[0] === 1).map(row => row.index));
    assert.deepEqual(func.canonical.maxterms, report.rows.filter(row => row.outputs[0] === 0).map(row => row.index));
    assert.equal(func.structural.ref, 'G.q');
  }
});

test('adders and subtractors match arithmetic and share the original project without editing it', () => {
  const halfAdder = source(`part S xor
part C and
wire S.a C.a
wire S.b C.b
port input "A" S.a
port input "B" S.b
port output "Sum" S.q
port output "Carry" C.q`);
  const halfSubtractor = halfAdder.replace('part C and', 'part N not\npart C and')
    .replace('wire S.a C.a', 'wire S.a N.a\nwire N.q C.a')
    .replace('"Sum"', '"Difference"').replace('"Carry"', '"Borrow"');
  assertCombinational(halfAdder, (a,b) => [(a+b)%2, Number(a+b>1)]);
  assertCombinational(halfSubtractor, (a,b) => [(a-b+2)%2, Number(a<b)]);
  const full = read('logic-full-adder');
  const project = parseCDL(full, { logical: true });
  const before = structuredClone(project);
  const result = assertCombinational(project, (a,b,c) => [(a+b+c)%2, Number(a+b+c>1)]);
  assert.deepEqual(project, before);
  assert.deepEqual(analyzeLogic(full), result);
  assert.deepEqual(result.functions[0].canonical.minterms, [1,2,4,7]);
  assert.deepEqual(result.functions[1].canonical.maxterms, [0,1,2,4]);

  const fullSubtractor = full.replace('part C or', 'part C or\npart NA not\npart NP not')
    .replace('net A P.a G.a', 'net A P.a NA.a\nwire NA.q G.a')
    .replace('wire P.q H.a', 'wire P.q NP.a\nwire NP.q H.a');
  assertCombinational(fullSubtractor, (a,b,c) => [(a-b-c+2)%2, Number(a<b+c)]);
});

test('canonical SOP and POS are exhaustive while intentional don’t-cares remain separate', () => {
  const report = assertCombinational(read('logic-full-adder'), (a,b,c) => [(a+b+c)%2, Number(a+b+c>1)],
    { dontCares: [{ output: 'Sum', rows: [7, 0] }] });
  const names = report.inputs.map(input => input.label);
  const op = (value, row) => {
    if (value.startsWith('NOT ')) return !op(value.slice(4), row);
    return Boolean(row[names.indexOf(value)]);
  };
  const value = (text, andForm, row) => {
    const outer = andForm ? ' OR ' : ' AND ';
    const inner = andForm ? ' AND ' : ' OR ';
    const groups = [...text.matchAll(/\(([^()]+)\)/g)].map(match => match[1]);
    assert.equal(text, groups.map(group => '(' + group + ')').join(outer));
    return groups[andForm ? 'some' : 'every'](group =>
      group.split(inner)[andForm ? 'every' : 'some'](term => op(term, row)));
  };
  for (const [index, func] of report.functions.entries()) for (const row of report.rows) {
    assert.equal(Number(value(func.canonical.sop,true,row.inputs)), row.outputs[index]);
    assert.equal(Number(value(func.canonical.pos,false,row.inputs)), row.outputs[index]);
  }
  assert.deepEqual(report.functions[0].notation, { minterms:[1,2,4], maxterms:[3,5,6], dontCares:[0,7] });
  assert.deepEqual(report.functions[0].canonical.minterms, [1,2,4,7]);
  assert.equal(analyzeLogic(read('logic-full-adder'), { dontCares: [{ output:'Sum',rows:[8] }] }).status, 'invalid');
});

test('parity generator and checker expose both the parity bit and the error output', () => {
  const circuit = source(`part P xor
part Q xor
part C xor
wire P.q Q.a
wire Q.q C.a
port input "A" P.a
port input "B" P.b
port input "C" Q.b
port input "Received parity" C.b
port output "Expected parity" Q.q
port output "Error" C.q`);
  assertCombinational(circuit, (a,b,c,received) => [a^b^c,a^b^c^received]);
});

test('mux, demux, decoder, and encoder preserve select bit order', () => {
  const input = source(`part M mux
port input "Select" M.sel
port input "Data 0" M.a
port input "Data 1" M.b
port output "Y" M.q`);
  assertCombinational(input, (s,a,b) => [s ? b : a]);
  const decoder = source(`part D decoder
port input "A" D.a
port input "B" D.b
${[0,1,2,3].map(i => `port output "Y${i}" D.q${i}`).join('\n')}`);
  assertCombinational(decoder, (a,b) => [0,1,2,3].map(i => Number(i===a+2*b)));
  const demux = source(`part N not
part A and
part B and
wire N.a B.a
wire N.q A.a
wire A.b B.b
port input "Select" N.a
port input "Data" A.b
port output "Low" A.q
port output "High" B.q`);
  assertCombinational(demux, (sel,input) => [input & (1-sel), input & sel]);
  const encoder = source(`part H or
part L or
part N not
part W and
wire H.q N.a
wire H.b L.b
wire N.q W.a
wire L.q W.b
part Z or
wire W.q Z.a
wire H.b Z.b
port input "Input 1" L.a
port input "Input 2" H.a
port input "Input 3" H.b
port output "MSB" H.q
port output "LSB" Z.q`);
  assertCombinational(encoder, (a,b,c) => [b|c,c|(a&(1-b))]);
});

test('physical gate results agree with DC simulation and unused chip channels stay outside the requested cone', () => {
  const nand = source(`part V voltage voltage=5
part U 74hc00
wire V.pos U.vcc
wire V.neg U.gnd
port input "A" U.1a
port input "B" U.1b
port output "Y" U.1y`);
  const report = assertCombinational(nand, (a,b) => [1-(a&b)]);
  assert.deepEqual(report.coverage.parts, ['U']);
  for (const row of report.rows) {
    const driven = parseCDL(nand, { logical: true });
    ['1a','1b'].forEach((pin, index) => {
      const supply = addPart(driven, 'voltage', 0, 0, { voltage: row.inputs[index]*5 });
      newWire(driven, supply.id + '.neg', 'V.neg');
      newWire(driven, supply.id + '.pos', 'U.' + pin);
    });
    assert.equal(simulate(driven,{ mode:'dc' }).frames[0].components.U.logic['1y'], row.outputs[0]);
  }
  assert.ok(codes(analyzeLogic(nand.replace('voltage=5','voltage=8'))).includes('unverified-power'));
  assert.ok(codes(analyzeLogic(nand.replace('wire V.neg U.gnd',''))).includes('unverified-power'));
  assert.ok(codes(analyzeLogic(nand + '\npart VAC ac\nwire VAC.pos V.pos\nwire VAC.neg V.neg')).includes('unsupported-supply-net'));

  const pattern = [0,1,1,0,1,0,0,1];
  const chipMux = source(`part V voltage voltage=5
part M 74151
wire V.pos M.vcc
wire V.neg M.gnd
wire M.en V.neg
${pattern.map((bit,i) => `wire M.d${i} V.${bit?'pos':'neg'}`).join('\n')}
port input "C" M.c
port input "B" M.b
port input "A" M.a
port output "Y" M.y
port output "W" M.w`);
  assertCombinational(chipMux, (c,b,a) => [pattern[a+2*b+4*c],1-pattern[a+2*b+4*c]]);
});

test('seven-segment model retains Z and downstream X while still checking an independent binary output', () => {
  const segment = source(`part V voltage voltage=5
part U 7447
wire V.neg U.gnd
wire V.pos U.vcc
wire V.pos U.lt
wire V.pos U.rbi
wire V.pos U.bi
part N not
wire U.sa N.a
part P xor
net A U.a P.a
net B U.b P.b
port input "D" U.d
port input "C" U.c
port input "B" U.b
port input "A" U.a
port output "Segment a" U.sa
port output "Inverted" N.q
port output "Parity" P.q`);
  const report = analyzeLogic(segment, { dontCares:[{ output:'Segment a', rows:[1] }] });
  assert.equal(report.status, 'partial', JSON.stringify(report.diagnostics));
  assert.deepEqual(report.rows.slice(0,10).map(row => row.outputs[0]), [0,'Z',0,0,'Z',0,0,0,0,0]);
  assert.deepEqual(report.rows[1].outputs, ['Z','X',1]);
  assert.equal(report.functions[0].verified, false);
  assert.equal(report.functions[1].canonical, undefined);
  assert.equal(report.functions[2].verified, true);
  assert.ok(report.functions[0].highImpedanceRows.includes(1));
  assert.ok(report.functions[1].unknownRows.includes(1));
  assert.deepEqual(report.functions[0].notation.dontCares,[1]);
  assert.ok(codes(analyzeLogic(segment.replace('wire V.pos U.rbi','wire V.neg U.rbi'))).includes('bidirectional-blanking'));
});

test('selected parts can define an ideal boundary while original floating, mixed and contended nets are reported', () => {
  const mixed = source(`part R resistor
part G xnor
wire R.p1 G.a
port input "B" G.b
port output "Y" G.q`);
  assert.ok(codes(analyzeLogic(mixed)).includes('unsupported-net'));
  const selected = assertCombinational(mixed, (a,b) => [1-(a^b)], {
    parts: ['G'], inputs: [{ pin:'G.a',label:'Left input' }, { pin:'B',label:'Right input' }],
    outputs:[{ pin:'Y',label:'Result' }]
  });
  assert.deepEqual(selected.inputs.map(item => item.label), ['Left input','Right input']);
  assert.equal(selected.outputs[0].pin, 'G.q');
  assert.deepEqual(selected.coverage, {parts:['G'],scope:'selected-parts'});
  assert.match(selected.structuralDefinitions[0].text, /"Left input" XOR "Right input"/);
  assert.ok(codes(analyzeLogic(mixed.replace('wire R.p1 G.a',''))).includes('floating-input'));

  const contention = source(`part A not
part B not
wire A.q B.q
port output "Y" A.q`);
  assert.ok(codes(analyzeLogic(contention)).includes('conflicting-drivers'));
  const loop = source('part N not\nwire N.q N.a');
  assert.ok(codes(analyzeLogic(loop)).includes('combinational-cycle'));
  const cutoff = analyzeLogic(gate('and'), { inputs: ['A'] });
  assert.ok(codes(cutoff).includes('floating-input'));
});

test('sequential models report actual clocks and controls and do not create combinational tables', () => {
  const flip = source(`part Q dff
part K clock voltage=5
wire K.pos Q.clk
port input "Data" Q.d
port output "Q" Q.q`);
  const report = analyzeLogic(flip);
  assert.equal(report.status, 'classified', JSON.stringify(report.diagnostics));
  assert.equal(report.classification, 'sequential');
  assert.equal(report.rows, undefined);
  assert.deepEqual(report.clockDomains[0].clocks,[{pin:'Q.clk',edge:'rising'}]);
  assert.deepEqual(report.state[0].observableBits,['Q.q']);

  const feedback = flip.replace('port input "Data" Q.d', 'part N not\nwire Q.q N.a\nwire N.q Q.d');
  assert.equal(analyzeLogic(feedback).classification,'mixed');
  assert.ok(!codes(analyzeLogic(feedback)).includes('combinational-cycle'));

  const shift = source(`part U 74hc595
part V voltage voltage=5
wire V.pos U.vcc
wire V.neg U.gnd
wire V.neg U.oe
wire V.pos U.mr
port input "Data" U.ds
port input "Shift" U.shclk
port input "Latch" U.stclk
port output "Q0" U.qa`);
  const multi = analyzeLogic(shift);
  assert.equal(multi.status,'classified',JSON.stringify(multi.diagnostics));
  assert.equal(multi.clockDomains.length, 2);
  assert.ok(multi.state[0].controls.some(item => item.pin === 'U.mr' && item.role === 'clear' && item.active === 0));
});

test('analysis is bounded, deterministically ordered, and cancellable without a partial table', () => {
  const project = read('logic-full-adder');
  for (const limits of [{ maxInputs:2 }, { maxRows:3 }, { maxWork:3 }, { maxReportBytes:100 }, { maxDepth:1 }]) {
    const limited = analyzeLogic(project,{limits});
    assert.equal(limited.status,'limited',JSON.stringify(limited.diagnostics));
    assert.equal(limited.rows, undefined);
  }
  const controller = new AbortController();
  controller.abort();
  assert.equal(analyzeLogic(project,{signal:controller.signal}).status,'cancelled');
  let checks = 0;
  const report = analyzeLogic(project,{shouldCancel: () => ++checks > 8});
  assert.equal(report.status,'cancelled');
  assert.equal(report.rows,undefined);
  const first = analyzeLogic(project);
  assert.deepEqual(analyzeLogic(project),first);
  assert.deepEqual(analyzeLogic(source('part V ground\nport output "Zero" V.gnd')).rows,
    [{ index:0,binary:'',inputs:[],outputs:[0] }]);
});

test('logic CLI reads coordinate-free CDL and serializes the same report', () => {
  const input = read('logic-full-adder');
  const cli = spawnSync(process.execPath,['tools/cli.mjs','logic','-'],{ input,encoding:'utf8' });
  assert.equal(cli.status,0,cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout),analyzeLogic(input));
});
