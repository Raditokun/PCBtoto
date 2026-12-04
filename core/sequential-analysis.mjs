import { asynchronousBit, clockedBit, limits as logicThresholds } from './digital.mjs';
import { characteristicBit, requiredExcitation } from './flip-flop-excitation.mjs';
import { binary, settleLogic } from './logic-evaluation.mjs';
import { sequentialFunctions } from './sequential-functions.mjs';
import { buildStateGraph, encoding, verifyStateGraph } from './state-graph.mjs';

const limits = { maxStateBits:[4,6],maxInputs:[8,10],maxVariables:[8,10],maxRows:[256,1024],
  maxNodes:[16,64],maxEdges:[256,1024],maxAsyncRows:[256,2048],maxWork:[500000,4000000],
  maxTimeMs:[2500,10000],maxReportBytes:[4000000,16000000] };
const plain = value => value && typeof value==='object' && !Array.isArray(value);
const supported = new Set(['dff','jk']);
const compare = (a,b) => a<b?-1:a>b?1:0;
const bitPattern = (value,width) => typeof value==='string' && value.length===width && /^[01]*$/.test(value);
const column = ({ pin,label,net }) => ({ pin,label,net:net.id });

class SequentialStopped extends Error {
  constructor(status,code,message) {
    super(message);
    this.status=status;
    this.code=code;
  }
}
const fail = (status,code,message) => { throw new SequentialStopped(status,code,message); };
const invalid = message => fail('invalid','invalid-sequential-request',message);
const blocked = (code,message) => fail('blocked',code,message);
const limited = key => fail('limited',key,`Sequential analysis reached ${key}. Select a smaller subsystem or increase the permitted limit.`);

function settings(request, outer) {
  const options = request===true ? {} : request;
  if (!plain(options) || Object.keys(options).some(key => ![
    'state','clock','edge','initialState','controls','asyncControls','reachability','allowedInputs','stateLabels',
    'excitation','minimize','limits','shouldCancel','signal'
  ].includes(key))) invalid('Use true or a sequential options object.');
  const config = options.limits ?? {};
  if (!plain(config) || Object.keys(config).some(key => !Object.hasOwn(limits,key))) invalid('Use supported sequential limits.');
  for (const key of ['asyncControls','reachability','excitation']) {
    if (options[key]!==undefined && typeof options[key]!=='boolean') invalid(`${key} must be true or false.`);
  }
  if (options.shouldCancel!==undefined && typeof options.shouldCancel!=='function') invalid('Use a cancellation callback or signal.');
  if (options.edge!==undefined && !['rising','falling'].includes(options.edge)) invalid('The clock edge must be rising or falling.');
  if (options.clock!==undefined && typeof options.clock!=='string') invalid('Select the clock by its port, net or endpoint.');
  const bounds = Object.fromEntries(Object.entries(limits).map(([key,[fallback,maximum]]) => {
    const value = config[key] ?? fallback;
    if (!Number.isInteger(value) || value<1 || value>maximum) invalid(`${key} must be an integer from 1 to ${maximum}.`);
    return [key,value];
  }));
  const deadline = performance.now()+bounds.maxTimeMs;
  let work = 0;
  function check() {
    if (options.signal?.aborted || outer.signal?.aborted || options.shouldCancel?.() || outer.shouldCancel?.()) {
      fail('cancelled','cancelled','Sequential analysis was cancelled.');
    }
    if (performance.now()>=deadline) limited('maxTimeMs');
  }
  return { options:{ reachability:true,excitation:true,minimize:true,...options },bounds,check,
    work(amount=1) {
      work += amount;
      if (work>bounds.maxWork) limited('maxWork');
      if (work%128<amount) check();
    },
    metrics:() => ({ work })
  };
}

function references(ref,net,cone) {
  return ref===net.id || net.members.includes(ref) || cone.inputs.some(signal => signal.net===net && signal.label===ref) ||
    cone.outputs.some(signal => signal.net===net && signal.label===ref);
}

function stateVariables(cone,options,control) {
  const candidates = [...cone.stateGroups].map(([group,driver]) => {
    const { part, model, logic, cell } = driver;
    const behavior = model.digital?.behavior ?? part.type;
    if (!supported.has(behavior)) blocked('unsupported-storage-model',
      `${part.id} uses ${behavior}. Select a cone built from explicit D or JK flip-flops.`);
    const q = logic.cells.filter(item => item.group===cell.group && item.pin.endsWith('q'));
    const [primary] = q.filter(item => !item.pin.endsWith('nq'));
    const [complement] = q.filter(item => item.pin.endsWith('nq'));
    const pin = `${part.id}.${primary.pin}`;
    const data = cell.inputs.filter(name => !cell.controls.some(item => item.pin===name)).map(name => `${part.id}.${name}`);
    return { pin,label:pin,part:part.id,group,storage:model.digital ? `ff${cell.group}` : 'value',
      complement:`${part.id}.${complement.pin}`, behavior,data,
      controls:cell.controls.map(item => ({...item,pin:`${part.id}.${item.pin}`})) };
  }).sort((a,b) => compare(a.pin,b.pin));
  if (candidates.length>control.bounds.maxStateBits) limited('maxStateBits');
  if (options.state===undefined) return candidates.map((item,position) => ({ ...item,position }));
  if (!Array.isArray(options.state) || options.state.length!==candidates.length) {
    invalid('Select every participating state bit exactly once. Complementary outputs share the Q state bit.');
  }
  const seen = new Set();
  return options.state.map((entry,position) => {
    const pin = typeof entry==='string' ? entry : entry?.pin;
    const label = typeof entry==='string' ? entry : entry?.label ?? pin;
    const bit = candidates.find(item => item.pin===pin);
    if (!bit || seen.has(pin) || typeof label!=='string' || !label.trim() || label.length>80) {
      invalid('Select each participating Q pin once and use display labels of 1–80 characters.');
    }
    seen.add(pin);
    return { ...bit,label,position };
  });
}

function commonClock(cone,state,options) {
  const clocks = state.map(item => item.controls.find(control => control.role==='clock'));
  const clockNets = new Set(clocks.map(item => cone.pinNet.get(item.pin)));
  const edges = new Set(clocks.map(item => item.edge));
  if (clockNets.size!==1) blocked('multiple-clock-domains','The selected state bits must share one direct clock net.');
  if (edges.size!==1) blocked('mixed-clock-edges','The selected state bits use different active edges.');
  const [net] = clockNets, [edge] = edges;
  if ((options.clock!==undefined && !references(options.clock,net,cone)) || (options.edge && options.edge!==edge)) {
    blocked('clock-selection-mismatch','The requested clock or edge differs from the clock wired to these devices.');
  }
  const driver = cone.resolved.get(net);
  if (!['input','timed'].includes(driver?.kind)) {
    blocked('unsupported-clock','The clock must come directly from a declared input or clock/pulse source. Derived, gated, ripple and fixed clocks are unsupported.');
  }
  if (driver.kind==='timed') {
    const { part } = driver;
    const level=part.props.voltage;
    if (driver.changing || cone.pinNet.get(`${part.id}.neg`)!==cone.reference || state.some(variable => {
      const { model }=cone.stateGroups.get(variable.group);
      if (!model.digital) return level<2.5;
      const supply=cone.supplyVoltages.get(variable.part);
      return level<logicThresholds(model.digital.profile,supply).high || level>supply+.001;
    })) blocked('unsupported-clock-level','Use a fixed clock waveform with a common reference and compatible high logic level.');
  }
  for (const [other,value] of cone.resolved) {
    if (value.kind==='timed' && other!==net) blocked('time-varying-input','Only the selected clock may use a time-varying source.');
  }
  return { net,edge,source:driver.kind==='timed' ? driver.source : driver.pin,pins:clocks.map(item => item.pin),
    before:edge==='rising'?0:1,after:edge==='rising'?1:0 };
}

function validateDataClock(cone,state,clock,control) {
  const dependent = new Map([[clock.net,true]]);
  function depends(net) {
    control.work();
    if (!dependent.has(net)) {
      const value=cone.resolved.get(net);
      dependent.set(net,value?.kind==='logic' && [...value.inputs.values()].some(depends));
    }
    return dependent.get(net);
  }
  if (state.some(variable => variable.data.some(pin => depends(cone.pinNet.get(pin))))) {
    blocked('clock-in-data-cone','A data input depends on the active clock. The synchronous analysis requires stable data around the edge.');
  }
}

function configureControls(cone,state,clock,options) {
  const controls = state.flatMap(variable => variable.controls.filter(item => item.role!=='clock').map(item => ({
    ...item,bit:variable.position,net:cone.pinNet.get(item.pin)
  })));
  const selected = options.controls ?? {};
  if (!plain(selected)) invalid('Set asynchronous controls with port or endpoint keys and binary levels.');
  const fixed = new Map();
  for (const [ref,value] of Object.entries(selected)) {
    const matches = new Set(controls.filter(item => references(ref,item.net,cone)).map(item => item.net));
    if (matches.size!==1 || !binary(value)) invalid(`Use one binary level on an actual control net for ${ref}.`);
    const [net] = matches;
    if (fixed.has(net)) invalid(`Select each control net once. ${ref} aliases a selected signal.`);
    const driver = cone.resolved.get(net);
    if (driver?.kind!=='input') invalid(`Control ${ref} needs an independently driven input port.`);
    fixed.set(net,value);
  }
  for (const item of controls) {
    const source = cone.resolved.get(item.net);
    if (item.net===clock.net || !['input','constant'].includes(source?.kind)) {
      blocked('unsupported-asynchronous-feedback',`${item.pin} needs an inactive rail or a direct external control driven inactive.`);
    }
    const level = source.kind==='constant' ? source.level : fixed.get(item.net);
    if (level!==1-item.active) {
      blocked('asynchronous-control-not-inactive',`Hold ${item.pin} at ${1-item.active} for normal clocked analysis.`);
    }
    item.level=level;
    item.source=source.kind==='constant'?'rail':'external';
  }
  return { controls,fixed };
}

function asyncResult(present, state, controls, drives) {
  const read = item => drives.get(item?.net) ?? item?.level ?? 1;
  const results=state.map((_,bit) => {
    const related=controls.filter(item => item.bit===bit);
    const clear=read(related.find(item => item.role==='clear'));
    const preset=read(related.find(item => item.role==='preset'));
    const now=present[bit];
    const actual=asynchronousBit(clear,preset) ?? { value:now,q:now,nq:1-now };
    const expected=clear===preset ? (clear===0?'X':now) : Number(clear>preset);
    const forbidden=expected==='X';
    if (actual.value!==expected || actual.q!==(forbidden?1:expected) || actual.nq!==(forbidden?1:1-expected)) {
      fail('unverified','asynchronous-verification','The modeled clear or preset disagreed with its reference.');
    }
    return actual;
  });
  return { next:results.map(item => item.value),levels:results.map(({ q,nq }) => [q,nq]) };
}

const eventDescription = (drives,controls) => [...drives].map(([net,level]) => ({
  net:net.id,level,pins:controls.filter(item => item.net===net).map(item => item.pin)
}));

function initialAssumption(request,state,controls) {
  if (request===undefined) return;
  if (bitPattern(request,state.length)) return { state:request,source:'explicit' };
  if (!['reset','preset'].includes(request)) invalid('Use an initial-state bit string in state order, reset, or preset.');
  const role = request==='reset'?'clear':'preset', level=request==='reset'?0:1;
  const selected = controls.filter(item => item.role===role && item.source==='external');
  const drives = new Map(selected.map(item => [item.net,item.active]));
  if (new Set(selected.map(item => item.bit)).size!==state.length) {
    blocked('initial-control-unavailable',`An external ${role} event must establish every encoded bit.`);
  }
  const zero=asyncResult(state.map(() => 0),state,controls,drives);
  const one=asyncResult(state.map(() => 1),state,controls,drives);
  if (zero.next.some(value => value!==level) || one.next.some(value => value!==level)) {
    blocked('invalid-initial-control','The selected control event cannot establish a single valid initial state.');
  }
  return { state:String(level).repeat(state.length),source:request,drives:eventDescription(drives,controls) };
}

function asyncEvents(state,controls,options,control) {
  if (!options.asyncControls) return;
  const external = controls.filter(item => item.source==='external');
  const actions = new Map();
  function add(items) {
    const drives=new Map(items.map(item => [item.net,item.active]));
    const key=JSON.stringify([...drives].map(([net,value]) => [net.id,value]).sort(([a],[b]) => compare(a,b)));
    if (drives.size) actions.set(key,drives);
  }
  for (const item of external) add([item]);
  for (const bit of state) {
    const pair=external.filter(item => item.bit===bit.position);
    if (pair.length===2) add(pair);
  }
  for (const role of ['clear','preset']) add(external.filter(item => item.role===role));
  if (actions.size*2**state.length>control.bounds.maxAsyncRows) limited('maxAsyncRows');
  return { status:actions.size?'verified':'unavailable', scope:'storage-before-release',
    events:[...actions.values()].map((drives,index) => ({
      id:`async-${index+1}`,drives:eventDescription(drives,controls),
      rows:Array.from({ length:2**state.length },(_,address) => {
        control.work(state.length);
        const presentId=encoding(address,state.length);
        const { next,levels }=asyncResult([...presentId].map(Number),state,controls,drives);
        const valid=next.every(binary);
        return { presentId,next,nextId:valid?next.join(''):null,levels,valid,
          ...(valid?{}:{ diagnostic:'simultaneous-clear-and-preset' }) };
      })
    })) };
}

function prepare(cone,control) {
  const { options,bounds }=control;
  const variables=stateVariables(cone,options,control);
  const clock=commonClock(cone,variables,options);
  validateDataClock(cone,variables,clock,control);
  const { fixed,controls }=configureControls(cone,variables,clock,options);
  const inputs=cone.inputs.filter(({ net }) => net!==clock.net && !fixed.has(net));
  const names=[...variables,...inputs].map(item => item.label);
  if (new Set(names).size!==names.length) invalid('State variables and input labels must be distinct.');
  const width=variables.length + inputs.length;
  for (const [key,count] of [['maxInputs',inputs.length],['maxVariables',width],['maxRows',2**width],
    ['maxNodes',2**variables.length],['maxEdges',2**width]]) if (count>bounds[key]) limited(key);
  const labels=options.stateLabels ?? {};
  if (!plain(labels) || Object.entries(labels).some(([id,label]) =>
    !bitPattern(id,variables.length) || typeof label!=='string' || !label.trim() || label.length>80)) {
    invalid('State labels need a bit-string key in the current state order and a label of 1–80 characters.');
  }
  let allowed;
  if (options.allowedInputs!==undefined) {
    const patterns=options.allowedInputs;
    if (!Array.isArray(patterns) || !patterns.length || patterns.length>2**inputs.length ||
      Array.from(patterns).some(pattern => !bitPattern(pattern,inputs.length)) || new Set(patterns).size!==patterns.length) {
      invalid('Allowed inputs must be distinct binary strings in the external input order.');
    }
    allowed=new Set(patterns.slice().sort());
  }
  const initial=initialAssumption(options.initialState,variables,controls);
  return { variables,clock,inputs,controls,fixed,initial,labels,allowed };
}

function enumerate(cone,settings,control) {
  const { variables,clock,inputs,fixed }=settings;
  const constants=new Map([...cone.resolved].filter(([,item]) => item.kind==='constant').map(([net,item]) => [net,item.level]));
  for (const [net,value] of fixed) constants.set(net,value);
  const indexByGroup=new Map(variables.map((variable,index) => [variable.group,index]));
  const stateNets=[...cone.resolved].flatMap(([net,item]) => {
    if (item.kind!=='state') return [];
    const position=indexByGroup.get(item.group);
    return [{ net,position,inverted:item.driver.endpoint===variables[position].complement }];
  });
  const dataNets=variables.map(item => item.data.map(pin => cone.pinNet.get(pin)));
  const rowCount=2**(variables.length+inputs.length);
  const rows=[], samples=[];
  function run(state,digits,level) {
    control.work(cone.order.length + stateNets.length + inputs.length + 1);
    const seed=new Map(constants);
    seed.set(clock.net,level);
    for (const [index,item] of inputs.entries()) seed.set(item.net,digits[index]);
    for (const { net,position,inverted } of stateNets) {
      const value=state[position];
      seed.set(net,binary(value) && inverted?1-value:value);
    }
    return settleLogic(cone.order,seed);
  }
  const outputs=values => cone.outputs.map(({ net }) => values.get(net) ?? 'X');
  for (let index=0;index<rowCount;index++) {
    control.check();
    const bits=encoding(index,variables.length+inputs.length);
    const presentId=bits.slice(0,variables.length), inputId=bits.slice(variables.length);
    const present=[...presentId].map(Number), digits=[...inputId].map(Number);
    // Sample all excitation terminals from one settled present-state snapshot before updating any bit.
    const before=run(present,digits,clock.before);
    const sampled=dataNets.map(nets => nets.map(net => before.get(net) ?? 'X'));
    const next=variables.map((variable,bit) => clockedBit(variable.behavior,present[bit],sampled[bit]));
    const after=run(next,digits,clock.after);
    const valid=next.every(binary);
    const row={ index,presentId,present,inputId,inputs:digits,nextId:valid?next.join(''):null,next,
      outputsBefore:outputs(before),outputsAfter:outputs(after),valid,
      ...(valid ? {} : { diagnostic:'nonbinary-excitation' }) };
    if (control.options.excitation) row.excitation=variables.map((variable,bit) => ({
      actual:sampled[bit],required:requiredExcitation(variable.behavior,present[bit],next[bit]),
      compatible:binary(next[bit]) ? characteristicBit(variable.behavior,present[bit],sampled[bit])===next[bit] : null
    }));
    rows.push(row);
    samples.push(sampled);
  }
  return { rows,samples };
}

function verifyRows(rows,samples,variables,inputCount,control) {
  const width=variables.length+inputCount;
  if (rows.length!==2**width) return false;
  for (const [index,row] of rows.entries()) {
    const address=[...row.present,...row.inputs].reduce((value,bit) => value*2+bit,0);
    if (index!==row.index || address!==index || row.presentId!==row.present.join('') ||
      row.inputId!==row.inputs.join('') || row.valid!==row.next.every(binary) ||
      row.nextId!==(row.valid?row.next.join(''):null)) return false;
    for (const [bit,variable] of variables.entries()) {
      control.work();
      const present=row.present[bit],next=row.next[bit],actual=samples[index][bit];
      if (characteristicBit(variable.behavior,present,actual)!==next) return false;
      if (!row.excitation || !binary(next)) continue;
      const { required,compatible }=row.excitation[bit];
      if (!compatible || !required.every((value,slot) => value==='-' || value===actual[slot])) return false;
      for (let n=0;n<2**required.length;n++) {
        const candidate=[...encoding(n,required.length)].map(Number);
        if (required.every((value,slot) => value==='-' || value===candidate[slot]) &&
          characteristicBit(variable.behavior,present,candidate)!==next) return false;
      }
    }
  }
  return true;
}

export function sequentialUnavailable() {
  return { version:1,status:'unavailable',code:'stateful-circuit-required',message:'Select a circuit cone with supported clocked storage.' };
}

export function analyzeSequential(cone,outer) {
  let control;
  try {
    control=settings(outer.sequential,outer);
    control.check();
    if (cone.diagnostics.length) return { version:1,status:'blocked',code:'unverified-circuit-cone',diagnostics:cone.diagnostics };
    if (!cone.state.length) return sequentialUnavailable();
    const context=prepare(cone,control);
    const { variables,clock,inputs,controls,initial,allowed,labels }=context;
    const { rows,samples }=enumerate(cone,context,control);
    if (!verifyRows(rows,samples,variables,inputs.length,control)) {
      fail('unverified','transition-verification','A state transition disagreed with the characteristic reference.');
    }
    const graphData=buildStateGraph(rows,variables.length,clock,initial,allowed,labels,control.options.reachability,control.work);
    if (!verifyStateGraph(rows,graphData.graph,graphData.reachability,variables.length,clock,allowed,control.work)) {
      fail('unverified','state-graph-verification','A state diagram or reachability result disagreed with the table.');
    }
    const asynchronous=asyncEvents(variables,controls,control.options,control);
    const observed=inputs.map(column);
    const functions=sequentialFunctions(rows,variables,observed,samples,control.options,control,fail);
    const partial=rows.some(row => !row.valid || [...row.outputsBefore,...row.outputsAfter].some(level => !binary(level)));
    const report={ version:1,status:partial?'partial':'verified',stateVariables:variables.map(({ controls,...variable }) => variable),
      clock:{ ...clock,net:clock.net.id },controls:controls.map(item => ({...item,net:item.net.id})),
      inputs:observed,outputs:cone.outputs.map(column),rows,...graphData,...(asynchronous?{asynchronous}:{}),equations:functions,
      assumptions:['Every row starts with the shown encoded state and settled binary controls.',
        'All storage samples the same pre-edge snapshot. External inputs hold their levels across the edge.',
        'Physical clear and preset are inactive during clocked rows. Asynchronous events describe storage before release.',
        'Moore and Mealy classification uses the observed pre-edge outputs. Reachability uses the explicit initialization and permitted normal clock edges.'],
      verification:{ encoding:true,transitions:true,graph:true,excitation:control.options.excitation?'checked':'disabled' },
      metrics:{ states:graphData.graph.nodes.length,rows:rows.length,verifiedTransitions:rows.filter(row => row.valid).length,...control.metrics() } };
    if (new TextEncoder().encode(JSON.stringify(report)).length>control.bounds.maxReportBytes) limited('maxReportBytes');
    control.check();
    return report;
  } catch (error) {
    if (!(error instanceof SequentialStopped)) throw error;
    return { version:1,status:error.status,code:error.code,message:error.message,
      ...(control ? { metrics:control.metrics() } : {}) };
  }
}
