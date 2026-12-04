const UNKNOWN = 'X';
const HIGH_Z = 'Z';
const seconds = 1e-9;
const epsilon = 1e-13;
const enabled = value => value === 0;
const bit = (value, index) => (value >> index) & 1;
const invert = value => value === 0 ? 1 : value === 1 ? 0 : UNKNOWN;
const known = value => value === 0 || value === 1;
const word = values => values.every(known) ? values.reduce((sum,value,index)=>sum+(value<<index),0) : UNKNOWN;
const bits = (value,count) => Array.from({length:count},(_,index)=>Number.isInteger(value)?bit(value,index):value===HIGH_Z?HIGH_Z:UNKNOWN);
const fromBits = (pins,value) => Object.fromEntries(bits(value,pins.length).map((level,index)=>[pins[index],level]));
const lowAnd = (a,b) => a===0||b===0?0:a===1&&b===1?1:UNKNOWN;
const highOr = (a,b) => a===1||b===1?1:a===0&&b===0?0:UNKNOWN;
const xor = (a,b) => known(a)&&known(b)?a^b:UNKNOWN;
const gates = {not:invert,and:lowAnd,nand:(a,b)=>invert(lowAnd(a,b)),or:highOr,nor:(a,b)=>invert(highOr(a,b)),
  xor,xnor:(a,b)=>invert(xor(a,b))};
const segmentPatterns=['abcdef','bc','abdeg','abcdg','bcfg','acdfg','acdefg','abc','abcdefg','abcdfg','deg','cdg','bfg','adfg','defg',''];
const timeTolerance = time => Math.max(epsilon, Math.abs(time)*Number.EPSILON*8);

export function limits(profile,supply) {
  if(profile.lowVoltageBand&&supply<4.5) {
    const fraction=Math.max(0,Math.min(1,(supply-2)/2.5));
    return {low:.5+fraction*.85,high:1.5+fraction*1.65};
  }
  return profile.ratio ? {low:profile.low*supply,high:profile.high*supply} : {low:profile.low,high:profile.high};
}

export function powerVoltage(part,values) {
  const {positive,negative}=part.model.power;
  return voltage(values,part.nodes[positive])-voltage(values,part.nodes[negative]);
}

const voltage = (values,node) => values[node]??0;

export function powered(part,values) {
  const {positive,negative,min,max}=part.model.power;
  const supply=powerVoltage(part,values);
  return part.connected[positive] && part.connected[negative] && supply>=min-.001 && supply<=max+.001;
}

export function chipState(memory) {
  return memory.digital ??= { outputs:{},pending:{},inputs:{},changed:{},storage:{},violations:[],powered:false };
}

function readInputs(part,values,floatingNodes) {
  const {profile,family}=part.model.digital;
  const ground=voltage(values,part.nodes[part.model.power.negative]);
  const {low,high}=limits(profile,powerVoltage(part,values));
  return Object.fromEntries(part.model.pins.filter(pin=>pin.role==='input'||pin.id==='bi').map(pin=>{
    if (!part.connected[pin.id] || floatingNodes?.has(part.nodes[pin.id])) return [pin.id,['TTL','LS'].includes(family)?1:UNKNOWN];
    const level=voltage(values,part.nodes[pin.id])-ground;
    return [pin.id,level<=low?0:level>=high?1:UNKNOWN];
  }));
}

function sequentialCell(state,name) {
  return state.storage[name] ??= { value:0, clock:UNKNOWN, edgeTime:-Infinity };
}

function edge(cell,clock,active) {
  const fired=known(cell.clock)&&known(clock)&&cell.clock!==clock&&clock===active;
  cell.clock=clock;
  return fired;
}

/** A settled D or JK storage update on its active clock edge. */
export function clockedBit(behavior,present,data) {
  if (behavior==='dff') return known(data[0])?data[0]:UNKNOWN;
  const [j,k]=data;
  if (!known(j)||!known(k)) return UNKNOWN;
  if (j&&k) return invert(present);
  return j||k?j:present;
}

/** Active-low preset and clear for the modeled physical D and JK channels. */
export function asynchronousBit(clear,preset) {
  if (clear===0&&preset===0) return { value:UNKNOWN,q:1,nq:1 };
  if (clear===0||preset===0) {
    const value=Number(clear!==0);
    return { value,q:value,nq:1-value };
  }
  if (!known(clear)||!known(preset)) return { value:UNKNOWN,q:UNKNOWN,nq:UNKNOWN };
  return null;
}

function flip(part,state,read,time,dc) {
  const data = part.model.digital.behavior==='dff'?['d']:['j','k'];
  const falling = data.length===2;
  const output={};
  for (const i of [1,2]) {
    const store=state.storage[`ff${i}`]??={value:UNKNOWN,clock:UNKNOWN,edgeTime:-Infinity};
    const clock=read(`${i}clk`);
    const fired=edge(store,clock,falling?0:1);
    const pre=read(`${i}pre`),clear=read(`${i}clr`);
    const pins=data.map(key=>`${i}${key}`);
    const since=time-store.edgeTime;
    const asynchronous=asynchronousBit(clear,pre);
    if (asynchronous) {
      store.value=asynchronous.value;
      output[`${i}q`]=asynchronous.q;
      output[`${i}nq`]=asynchronous.nq;
      continue;
    }
    if (!dc && since>epsilon && since+epsilon<part.props.hold*seconds && pins.some(pin=>Math.abs((state.changed[pin]??-Infinity)-time)<=epsilon)) {
      store.value=UNKNOWN;
      state.violations.push(`${part.id} channel ${i} violated hold time. Keep ${pins.join('/')} stable after the active clock edge.`);
    } else if (fired&&!dc) {
      store.edgeTime=time;
      if (pins.some(pin=>time-(state.changed[pin]??-Infinity)+epsilon<part.props.setup*seconds)) {
        store.value=UNKNOWN;
        state.violations.push(`${part.id} channel ${i} violated setup time. Set ${pins.join('/')} before the active clock edge.`);
      } else store.value=clockedBit(part.model.digital.behavior,store.value,pins.map(read));
    }
    output[`${i}q`]=store.value;
    output[`${i}nq`]=invert(store.value);
  }
  return output;
}

function counters(behavior,state,read,dc) {
  const step=(name,clock,active,reset,max)=>{
    const cell=sequentialCell(state,name);
    const fired=edge(cell,clock,active);
    if(reset) cell.value=0;
    else if(fired&&!dc) cell.value=(cell.value+1)%max;
    return cell;
  };
  if (behavior==='dualCounter') return Object.fromEntries([1,2].flatMap(channel=>{
    const count=step(`count${channel}`,read(`${channel}clk`),0,read(`${channel}clr`)===1,16).value;
    return bits(count,4).map((value,index)=>[`${channel}q${index}`,value]);
  }));
  if (behavior==='decade') {
    const count=step('decade',lowAnd(read('clk'),invert(read('inhibit'))),1,read('reset')===1,10).value;
    return Object.fromEntries([...Array.from({length:10},(_,i)=>[`q${i}`,Number(i===count)]),['carry',Number(count<5)]]);
  }
  const reset=read('r01')===1&&read('r02')===1;
  const set9=behavior==='ripple90'&&read('r91')===1&&read('r92')===1;
  const half=step('half',read('clka'),0,reset,2);
  const upper=step('upper',read('clkb'),0,reset,behavior==='ripple90'?5:8);
  if(set9){half.value=1;upper.value=4;}
  return fromBits(['qa','qb','qc','qd'],half.value|(upper.value<<1));
}

function segmentDriver(behavior,state,read) {
  const raw=word(['a','b','c','d'].map(read));
  const output={};
  let value=raw;
  let pattern='';
  if(behavior==='seg4511') {
    if (read('le')===0) state.storage.latch=raw;
    value=state.storage.latch??UNKNOWN;
  }
  const rippleBlank=behavior!=='seg4511'&&value===0&&read('rbi')===0&&read('lt')!==0;
  if(read('bi')===0 || rippleBlank) pattern='';
  else if(read('lt')===0) pattern='abcdefg';
  else if(!Number.isInteger(value)) pattern=null;
  else if(behavior!=='seg4511'||value<10) pattern=segmentPatterns[value];
  for(const segment of 'abcdefg') {
    const active=pattern===null?UNKNOWN:Number(pattern.includes(segment));
    output[`s${segment}`]=behavior==='seg47'?(active===1?0:active===0?HIGH_Z:UNKNOWN):active;
  }
  if(behavior!=='seg4511')output.bi=rippleBlank?0:HIGH_Z;
  return output;
}

function shift(behavior,state,read,dc) {
  if (behavior==='shift165') {
    const cell=sequentialCell(state,'shift');
    const hasEdge=edge(cell,highOr(read('clk'),read('inhibit')),1);
    if(read('load')===0) cell.value=word('abcdefgh'.split('').map(read));
    else if(hasEdge&&!dc) cell.value=Number.isInteger(cell.value)&&known(read('ser'))?((cell.value<<1)|read('ser'))&255:UNKNOWN;
    const q=Number.isInteger(cell.value)?bit(cell.value,7):UNKNOWN;
    return {q,nq:invert(q)};
  }
  const sr=sequentialCell(state,'shift');
  const latch=sequentialCell(state,'latch');
  const old=sr.value;
  const hasShift=edge(sr,read('shclk'),1);
  const hasLatch=edge(latch,read('stclk'),1);
  if(read('mr')===0) sr.value=0;
  else if(hasShift&&!dc) sr.value=Number.isInteger(sr.value)&&known(read('ds'))?((sr.value<<1)|read('ds'))&255:UNKNOWN;
  if(hasLatch&&!dc) latch.value=old;
  return { ...fromBits(['qa','qb','qc','qd','qe','qf','qg','qh'],read('oe')===0?latch.value:read('oe')===1?HIGH_Z:UNKNOWN),qh2:Number.isInteger(sr.value)?bit(sr.value,7):UNKNOWN };
}

/** Shared 0/1/X behavior of the ideal schematic components. */
export function idealLogicOutputs(type,read) {
  if (type==='decoder') {
    const selected=word(['a','b'].map(read));
    return Object.fromEntries([0,1,2,3].map(i=>[`q${i}`,Number.isInteger(selected)?Number(i===selected):UNKNOWN]));
  }
  if (type==='mux') {
    const select=read('sel');
    return {q:known(select)?read(select?'b':'a'):UNKNOWN};
  }
  return {q:gates[type](read('a'),read('b'))};
}

/** Evaluate the stateless functions used by the chip simulator. */
export function staticChipOutputs(model,read) {
  const {behavior,operation,count}=model.digital;
  if (behavior==='custom') {
    const row=model.digital.rows.find(row=>Object.entries(row.if).every(([pin,value])=>read(pin)===value));
    return row?.then??{};
  }
  if (behavior==='gate') return Object.fromEntries(Array.from({length:count},(_,index)=>{
    const i=index+1;
    return [`${i}y`,gates[operation](read(`${i}a`),read(`${i}b`))];
  }));
  if (behavior==='seg47'||behavior==='seg48') return segmentDriver(behavior,undefined,read);
  if (behavior==='mux151') {
    const index=word(['a','b','c'].map(read));
    const y=read('en')===1?0:enabled(read('en'))&&Number.isInteger(index)?read(`d${index}`):UNKNOWN;
    return {y,w:invert(y)};
  }
  if (behavior==='mux153') {
    const index=word(['a','b'].map(read));
    return Object.fromEntries([1,2].map(i=>[`${i}y`,read(`${i}en`)===1?0:enabled(read(`${i}en`))&&Number.isInteger(index)?read(`${i}d${index}`):UNKNOWN]));
  }
  return Object.fromEntries([1,2,3,4].map(i=>[`${i}y`,read('en')===1?0:enabled(read('en'))&&known(read('sel'))?read(`${i}${read('sel')?'b':'a'}`):UNKNOWN]));
}

function activeOutputs(part,state,read,time,dc) {
  const {behavior}=part.model.digital;
  if (behavior==='dff'||behavior==='jk') return flip(part,state,read,time,dc);
  if (['ripple90','ripple93','dualCounter','decade'].includes(behavior)) return counters(behavior,state,read,dc);
  if (behavior==='seg4511') return segmentDriver(behavior,state,read);
  if (behavior.startsWith('shift')) return shift(behavior,state,read,dc);
  return staticChipOutputs(part.model,read);
}

export function updateChip(part,values,memory,time,dc,floatingNodes) {
  const state=chipState(memory);
  let changed=false;
  const on=powered(part,values);
  if(!on) {
    if(state.powered)state.storage={};
    state.powered=false;
    state.inputs={};
    state.changed={};
    state.pending={};
    for(const pin of part.model.digital.outputs){changed=state.outputs[pin]!==HIGH_Z||changed;state.outputs[pin]=HIGH_Z;}
    return changed;
  }
  state.powered=true;
  const inputs=readInputs(part,values,floatingNodes);
  for(const [pin,value] of Object.entries(inputs)) if(Object.hasOwn(state.inputs,pin)&&state.inputs[pin]!==value)state.changed[pin]=time;
  state.inputs=inputs;
  const next=activeOutputs(part,state,pin=>inputs[pin]??UNKNOWN,time,dc);
  for(const pin of part.model.digital.outputs) {
    const value=next[pin]??UNKNOWN;
    const current=state.outputs[pin];
    const pending=state.pending[pin];
    if(value===current){delete state.pending[pin];continue;}
    if(dc || current===undefined || part.props.delay===0 || value===pending?.value&&pending.time<=time+timeTolerance(time)) {
      state.outputs[pin]=value;
      delete state.pending[pin];
      changed=true;
      continue;
    }
    if(value!==pending?.value) {
      const behavior=part.model.digital.behavior;
      const ripple=behavior==='dualCounter' ? 1+Number(pin.at(-1)) : behavior.startsWith('ripple') ? 'abcd'.indexOf(pin[1])+1 : 1;
      state.pending[pin]={value,time:time+Math.max(1,ripple)*part.props.delay*seconds};
    }
  }
  return changed;
}

export function nextDigitalEvent(state,time) {
  let next=Infinity;
  for(const memory of state.values()) for(const item of Object.values(memory.digital?.pending??{})) if(item.time>time+timeTolerance(time))next=Math.min(next,item.time);
  return next;
}

export function driverSpecs(part,memory) {
  const state=chipState(memory);
  const { profile,family,behavior }=part.model.digital;
  const ground=part.nodes[part.model.power.negative], supply=part.nodes[part.model.power.positive];
  const ttl=family==='TTL'||family==='LS';
  const pullup=behavior==='seg48';
  return Object.entries(state.outputs).flatMap(([pin,level])=>{
    if(!known(level)||!part.model.digital.outputs.includes(pin))return [];
    const n=part.nodes[pin];
    const high=level===1;
    const rating=(high?profile.source:profile.sink)/1000;
    return [{ pin,high,a:n,b:high?supply:ground,target:high?(ttl&&!pullup?-1.35:0):(ttl ? .12 : 0),ohms:high?(pullup?2000:ttl?160:40):(ttl?18:35),rating,limit:rating*(ttl&&high?8:4) }];
  });
}

export function digitalLevels(memory) {
  return { ...(memory.digital?.inputs??{}), ...(memory.digital?.outputs??{}) };
}
