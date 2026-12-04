import { minimizeLogicReport } from './boolean-minimization.mjs';
import { evaluateBooleanTerms } from './boolean-verification.mjs';
import { characteristicBit } from './flip-flop-excitation.mjs';
import { binary, canonicalBoolean, symbol } from './logic-evaluation.mjs';

/** Canonical functions and optional shared Stage 2 cover search for one complete sequential table. */
export function sequentialFunctions(rows, state, inputs, samples, options, control, fail) {
  const variables = [...state.map(({ pin,label }) => ({ pin,label })),...inputs];
  const descriptors = state.map(({ pin,label },bit) => ({
    pin:`next:${pin}`,label:`Next ${label}`,kind:'next-state',bit,slot:0
  }));
  if (options.excitation) for (const [bit, variable] of state.entries()) for (const [slot,pin] of variable.data.entries()) {
    descriptors.push({ pin:`excitation:${pin}`,label:`Required ${pin}`,kind:'required-excitation',bit,slot });
  }
  const table = rows.map((row,index) => {
    control.work(descriptors.length + variables.length);
    return {
      index,binary:row.presentId + row.inputId,inputs:[...row.present,...row.inputs],
      outputs:descriptors.map(({ kind,bit,slot }) => {
        if (kind==='next-state') return row.next[bit];
        const value = row.excitation[bit].required?.[slot] ?? 'X';
        return value==='-' ? 0 : value;
      }),
    };
  });
  const names = variables.map(item => symbol(item.label));
  const mismatch = () => fail('unverified','equation-verification','A canonical equation differs from its evaluated row.');
  const functions = descriptors.map(({ pin,kind,bit,slot },column) => {
    const result = canonicalBoolean(table,column,names,control.work,mismatch);
    const dontCares = kind==='required-excitation' ?
      rows.filter(row => row.excitation[bit].required?.[slot]==='-').map(row => row.index) : [];
    return { pin,verified:Boolean(result.canonical),...result,notation:{ dontCares } };
  });
  const actual = [];
  if (options.excitation) for (const [bit, variable] of state.entries()) {
    for (const [slot,pin] of variable.data.entries()) {
      const evaluated = table.map((row,index) => ({ ...row,outputs:[samples[index][bit][slot]] }));
      actual.push({ pin,...canonicalBoolean(evaluated,0,names,control.work,mismatch) });
    }
  }
  const base = { variables,functions:descriptors.map((descriptor,index) => ({...descriptor,...functions[index]})),
    ...(options.excitation ? { actualExcitation:actual } : {}) };
  if (options.minimize===false) return base;

  const report = { version:1,status:functions.every(item => item.verified) ? 'verified' : 'partial',
    inputs:variables,outputs:descriptors,rows:table,functions };
  const minimization = minimizeLogicReport(report,options.minimize,{ shouldCancel:() => { control.check();return false; } });
  if (['invalid','unverified','cancelled'].includes(minimization.status)) {
    fail(minimization.status,minimization.code,minimization.message);
  }
  return { ...base,minimization,combinedVerification:verifyCombined(rows,state,descriptors,minimization,options,control,fail) };
}

function verifyCombined(rows,state,descriptors,minimization,options,control,fail) {
  const available = new Map((minimization.outputs ?? []).map(output => [output.pin,output.forms]));
  const byBit = state.map((_,bit) => descriptors.filter(item => item.bit===bit));
  const verification = { status:'unavailable', nextEvaluations:0, excitationEvaluations:0 };
  let complete = minimization.status==='exact' && available.size===descriptors.length && rows.every(row => row.valid);
  for (const [bit,variable] of state.entries()) for (const form of ['sop','pos']) {
    const terms = byBit[bit].map(({ pin }) => available.get(pin)?.[form]?.groups.map(group => group.term.literals));
    if (terms.every(item => item===undefined)) continue;
    if (terms.some(item => item===undefined)) complete = false;
    for (const row of rows) {
      if (!binary(row.next[bit])) continue;
      const values = terms.map(item => item===undefined ? undefined :
        evaluateBooleanTerms(form,item,[...row.present,...row.inputs],control.work));
      if (values[0]!==undefined) {
        verification.nextEvaluations++;
        if (values[0]!==row.next[bit]) fail('unverified','next-equation-verification','A minimized next-state equation differs from its row.');
      }
      if (options.excitation && values.slice(1).every(binary)) {
        verification.excitationEvaluations++;
        if (characteristicBit(variable.behavior,row.present[bit],values.slice(1))!==row.next[bit]) {
          fail('unverified','combined-excitation-verification','The minimized excitations do not jointly reproduce the next state.');
        }
      }
    }
  }
  if (verification.nextEvaluations || verification.excitationEvaluations) verification.status = complete ? 'verified' : 'partial';
  return verification;
}
