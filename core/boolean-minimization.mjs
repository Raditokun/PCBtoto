import { minimizeCover } from './boolean-cover.mjs';
import { formatEquation, formatTerm, verifyKarnaughMap, verifyMinimizedForm } from './boolean-verification.mjs';

const minimizationLimits = {
  maxPrimeImplicants: [4096, 12000], maxIntermediate: [12000, 40000], maxCoverNodes: [20000, 150000],
  maxAlternatives: [2, 12], maxWork: [4000000, 12000000], maxTimeMs: [1800, 10000],
  maxReportBytes: [4000000, 16000000]
};
const binary = value => value === 0 || value === 1;
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const compareNumber = (a,b) => a-b;
const byteLength = value => new TextEncoder().encode(JSON.stringify(value)).length;

class Stopped extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const invalid = message => { throw new Stopped('invalid','invalid-minimization-request',message); };
const failedVerification = subject => {
  throw new Stopped('unverified','minimization-verification',`Independent verification failed for ${subject}.`);
};

function settings(request) {
  const options = request === true ? {} : typeof request === 'string' ? { form:request } : request;
  if (!isObject(options) || Object.keys(options).some(key => !['form','maps','outputs','limits','signal','shouldCancel'].includes(key))) {
    invalid('Use true, sop, pos, both, or a minimization options object.');
  }
  const { form = 'both', maps = true, limits = {}, outputs } = options;
  if (!['sop','pos','both'].includes(form) || typeof maps !== 'boolean' ||
    !isObject(limits) || Object.keys(limits).some(key => !Object.hasOwn(minimizationLimits,key)) ||
    (options.shouldCancel !== undefined && typeof options.shouldCancel !== 'function')) invalid('Use supported forms, map settings and limits.');
  const config = Object.fromEntries(Object.entries(minimizationLimits).map(([key,[fallback,max]]) => {
    const minimum = key === 'maxAlternatives' ? 0 : key === 'maxReportBytes' ? 512 : 1;
    const value = limits[key] ?? fallback;
    if (!Number.isSafeInteger(value) || value < minimum || value > max) invalid(`${key} must be an integer from ${minimum} to ${max}.`);
    return [key,value];
  }));
  return { options, config, maps, outputs, forms: form === 'both' ? ['sop','pos'] : [form] };
}

function budget({ options, config }, cancellation) {
  const deadline = performance.now() + config.maxTimeMs;
  const stats = { work:0, peakIntermediate:0, primeCandidates:0, coverNodes:0 };
  let nextCheck = 256, reserved = 0;
  const limited = key => {
    checkCancellation();
    throw new Stopped('limited',key,`Boolean minimization reached ${key}. Try fewer outputs or a larger permitted budget.`);
  };
  function checkCancellation() {
    if (options.signal?.aborted || cancellation.signal?.aborted ||
      options.shouldCancel?.() || cancellation.shouldCancel?.()) {
      throw new Stopped('cancelled','cancelled','Boolean minimization was cancelled.');
    }
  }
  function check() {
    checkCancellation();
    if (performance.now() >= deadline) limited('maxTimeMs');
  }
  return {
    stats, check, coverSlots: config.maxAlternatives + 1,
    work(amount = 1) {
      stats.work += amount;
      if (stats.work > config.maxWork) limited('maxWork');
      if (stats.work >= nextCheck) {
        nextCheck = stats.work + 256;
        check();
      }
    },
    intermediate(size) {
      stats.peakIntermediate = Math.max(stats.peakIntermediate,size);
      if (size > config.maxIntermediate) limited('maxIntermediate');
    },
    prime() {
      if (++stats.primeCandidates > config.maxPrimeImplicants) limited('maxPrimeImplicants');
    },
    coverNode() {
      if (++stats.coverNodes > config.maxCoverNodes) limited('maxCoverNodes');
    },
    reserve(result) {
      reserved += byteLength(result);
      if (reserved > config.maxReportBytes) limited('maxReportBytes');
      check();
    },
    finish(result) {
      if (byteLength(result) > config.maxReportBytes) limited('maxReportBytes');
      check();
      return result;
    }
  };
}

function indices(items, size, name) {
  if (!Array.isArray(items) || items.length > size || Array.from(items).some(item => !Number.isInteger(item) || item < 0 || item >= size) ||
    new Set(items).size !== items.length) invalid(`${name} must be distinct truth-table row indices.`);
  return new Set(items);
}

function readProblem(input) {
  const { variables, values, minterms, maxterms, dontCares = [] } = input ?? {};
  if (!Array.isArray(variables) || variables.length > 10 || !Array.isArray(values) || values.length !== 2 ** variables.length ||
    Array.from(values).some(value => ![0,1,'X','Z'].includes(value))) invalid('Supply up to ten ordered variables and one 0, 1, X or Z value per row.');
  const columns = Array.from(variables, item => {
    const label = typeof item === 'string' ? item : item?.label;
    const id = typeof item === 'string' ? item : item?.id;
    if (typeof label !== 'string' || typeof id !== 'string' || !label.trim() || label.length > 80 || !id.trim() || id.length > 80) {
      invalid('Each input variable needs a stable identifier and a display label.');
    }
    return { id,label };
  });
  if (new Set(columns.map(item => item.id)).size !== columns.length ||
      new Set(columns.map(item => item.label)).size !== columns.length) invalid('Input variable identifiers and labels must be unique.');
  for (const [items,target,name] of [[minterms,1,'Minterms'],[maxterms,0,'Maxterms']]) {
    if (items === undefined) continue;
    const seen = indices(items,values.length,name);
    if (values.some((value,index) => seen.has(index) !== (value === target))) {
      invalid(`${name} must agree with every evaluated row before masking don't-cares.`);
    }
  }
  return { variables:columns, values, dontCares:indices(dontCares,values.length,'Don’t-cares') };
}

function grayCodes(width) {
  return Array.from({ length: 2 ** width }, (_,i) => width ? (i ^ (i >> 1)).toString(2).padStart(width,'0') : '');
}

function karnaughMap(problem) {
  const { variables, values, dontCares } = problem;
  const split = Math.floor(variables.length / 2);
  const rowCodes = grayCodes(split), columnCodes = grayCodes(variables.length - split);
  const cells = rowCodes.flatMap((first,row) => columnCodes.map((second,column) => {
    const bits = first + second;
    const index = Number.parseInt(bits || '0',2);
    const value = values[index], dontCare = dontCares.has(index);
    return { row,column,index,binary:bits,value,dontCare,display:dontCare && binary(value) ? '-' : value,
      minterm:value === 1 ? index : null, maxterm:value === 0 ? index : null };
  }));
  const map = { rowVariables:variables.slice(0,split).map(item => item.id), columnVariables:variables.slice(split).map(item => item.id),
    rowCodes,columnCodes,cells };
  if (!verifyKarnaughMap(problem,map)) failedVerification('the Karnaugh map');
  return map;
}

function selectedGroup(prime, problem, cells, form, control) {
  const { pattern } = prime;
  const fixed = [], eliminated = [];
  for (const [variable,symbol] of [...pattern].entries()) {
    if (symbol === '-') eliminated.push(variable);
    else fixed.push({ variable,value:Number(symbol) });
  }
  const includedRows = [];
  const anchor = fixed.reduce((row, { variable,value }) => row | (value << (pattern.length - 1 - variable)),0);
  const free = eliminated.reduce((mask,variable) => mask | (1 << (pattern.length - 1 - variable)),0);
  for (let bits = free; ; bits = (bits - 1) & free) {
    control.work();
    includedRows.push(anchor | bits);
    if (!bits) break;
  }
  includedRows.reverse();
  const dontCareRows = includedRows.filter(row => problem.dontCares.has(row));
  const literals = fixed.map(({ variable,value }) => ({ variable,negated:value !== (form === 'sop' ? 1 : 0) }));
  const term = { literals,...formatTerm(literals,problem.variables,form) };
  const constant = fixed.map(({ variable,value }) => `${JSON.stringify(problem.variables[variable].label)} = ${value}`).join(', ');
  const changing = eliminated.map(i => JSON.stringify(problem.variables[i].label)).join(', ');
  const noun = form === 'sop' ? 'minterm' : 'maxterm';
  const explanation = [
    `Covers ${noun}${prime.requiredRows.length === 1 ? '' : 's'} ${prime.requiredRows.join(', ')}.`,
    ...(dontCareRows.length ? [`Uses don't-care rows ${dontCareRows.join(', ')}.`] : []),
    ...(constant ? [`Fixed variables are ${constant}.`] : ['All input assignments are included.']),
    ...(changing ? [`Eliminates ${changing} because both values occur within the group.`] : []),
    `The resulting term is ${term.text}.`
  ].join(' ');
  const group = { id:prime.id,pattern,essential:prime.essential,size:includedRows.length,includedRows,
    fixed,eliminated,requiredRows:prime.requiredRows,dontCareRows,term,explanation };
  if (cells) {
    group.cells = includedRows.map(index => {
      const { row,column } = cells.get(index);
      return { row,column,index };
    });
    const rows = [...new Set(group.cells.map(cell => cell.row))].sort(compareNumber);
    const columns = [...new Set(group.cells.map(cell => cell.column))].sort(compareNumber);
    group.axes = { rows,columns,wrapsRows:rows.at(-1)-rows[0]+1>rows.length,wrapsColumns:columns.at(-1)-columns[0]+1>columns.length };
  }
  return group;
}

function minimizeOutput(problem, requested, control) {
  control.check();
  const { variables, values, dontCares } = problem;
  const map = requested.maps && variables.length <= 4 ? karnaughMap(problem) : undefined;
  const view = map ? { map } : { mapUnavailable:requested.maps ? 'more-than-four-variables' : 'disabled' };
  const nonbinaryRows = values.flatMap((value,index) => binary(value) ? [] : [{ index,value }]);
  if (nonbinaryRows.length) return { status:'unavailable',code:'nonbinary-output',nonbinaryRows,...view };
  const cells = map ? new Map(map.cells.map(cell => [cell.index,cell])) : undefined;
  const forms = {};
  for (const form of requested.forms) {
    control.check();
    const cover = minimizeCover(values,dontCares,variables.length,form === 'sop' ? 1 : 0,control);
    const primes = cover.primes.map(({ pattern,literals,covered,essential }) => ({
      id:form+':'+pattern,pattern,literalCount:literals,requiredRows:covered,essential
    }));
    const groups = cover.cover.map(index => selectedGroup(primes[index],problem,cells,form,control));
    const solved = { form,status:'exact',cost:cover.cost,primes,groups,
      alternatives:cover.alternatives.map(indices => indices.map(i => primes[i].id)),
      equation:formatEquation(groups.map(group => group.term),form) };
    if (!verifyMinimizedForm(problem,solved,map,control.work)) failedVerification(form.toUpperCase());
    forms[form] = { ...solved,verification:{ equivalent:true,minimality:'proven' } };
  }
  return { status:'exact',...view,forms };
}

function stopped(error, control) {
  if (!(error instanceof Stopped)) throw error;
  return { version:1,status:error.status,code:error.code,message:error.message,
    ...(control ? { metrics:control.stats } : {}) };
}

/** Minimize one complete truth table. Minterms and maxterms are optional checks of the unmasked values. */
export function minimizeBoolean(input, request = true) {
  let control;
  try {
    const parsed = settings(request);
    if (parsed.outputs !== undefined) invalid('Output selection applies to circuit analysis reports.');
    control = budget(parsed,{});
    control.check();
    const problem = readProblem(input);
    const result = minimizeOutput(problem,parsed,control);
    return control.finish({ version:1,variables:problem.variables,...result,metrics:control.stats });
  } catch (error) {
    return stopped(error,control);
  }
}

/** Add an optional report section based only on the evaluated Stage 1 truth table. */
export function minimizeLogicReport(report, request = true, cancellation = {}) {
  let control;
  try {
    const parsed = settings(request);
    if (!isObject(cancellation) || (cancellation.shouldCancel !== undefined && typeof cancellation.shouldCancel !== 'function')) {
      invalid('Use an abort signal or a cancellation callback.');
    }
    control = budget(parsed,cancellation);
    control.check();
    if (report?.version !== 1 || !['verified','partial'].includes(report.status) || !report.rows?.length) {
      return { version:1,status:'unavailable',code:'truth-table-required',message:'Minimization needs an evaluated combinational truth table.' };
    }
    const { inputs,outputs,rows,functions } = report;
    if (![inputs,outputs,rows,functions].every(Array.isArray) || !outputs.length || outputs.length !== functions.length ||
      Array.from(outputs).some(output => typeof output?.pin !== 'string' || typeof output.label !== 'string') ||
      rows.length !== 2 ** inputs.length || inputs.length > 10 || outputs.length > 32 ||
      Array.from(rows).some((row,index) => row?.index !== index || row.binary !== (inputs.length ? index.toString(2).padStart(inputs.length,'0') : '') ||
        !Array.isArray(row.outputs) || row.outputs.length !== outputs.length)) {
      invalid('The Stage 1 report must keep every truth-table row and output in its original order.');
    }
    const selected = new Set();
    if (parsed.outputs !== undefined) {
      if (!Array.isArray(parsed.outputs) || !parsed.outputs.length || parsed.outputs.length > outputs.length) invalid('Select at least one evaluated output.');
      for (const ref of parsed.outputs) {
        const matches = outputs.filter(output => output.pin === ref || output.label === ref);
        if (matches.length !== 1 || selected.has(matches[0])) invalid(`Unknown, duplicate or ambiguous minimization output ${String(ref)}.`);
        selected.add(matches[0]);
      }
    } else outputs.forEach(output => selected.add(output));
    const variables = inputs.map(({ pin,label }) => ({ id:pin,label }));
    const results = [];
    for (const [index,output] of outputs.entries()) {
      if (!selected.has(output)) continue;
      const metadata = functions[index];
      if (metadata?.pin !== output.pin || !Array.isArray(metadata?.notation?.dontCares)) invalid('Each selected output needs its Stage 1 function metadata.');
      const { canonical,notation } = metadata;
      const problem = readProblem({ variables,values:rows.map(row => row.outputs[index]),
        minterms:canonical?.minterms,maxterms:canonical?.maxterms,dontCares:notation.dontCares });
      const result = { pin:output.pin,label:output.label,...minimizeOutput(problem,parsed,control) };
      control.reserve(result);
      results.push(result);
    }
    const count = results.filter(output => output.status === 'exact').length;
    const status = count === results.length ? 'exact' : count ? 'partial' : 'unavailable';
    return control.finish({ version:1,status,variables,outputs:results,metrics:control.stats });
  } catch (error) {
    return stopped(error,control);
  }
}
