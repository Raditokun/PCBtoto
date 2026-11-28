import { logicTypes } from './catalog.mjs';
import { buildNets, definition, validateProject } from './project.mjs';
import { analogBranches, transformerAdmittance, updateAnalog } from './analog.mjs';
import { digitalLevels, driverSpecs, nextDigitalEvent, powered, powerVoltage, updateChip } from './digital.mjs';
import { advancedChecks } from './erc.mjs';
import { displayReadout, stepDisplay } from './display-models.mjs';

const sourceTypes = new Set(['voltage', 'pulse', 'clock', 'ac', 'sensor']);
const sequenceTypes = new Set(['jk', 'dff', 'counter', 'register']);
const resistance = { source: 0.12, output: 22, switch: 0.04, meter: 0.01, diode: 3, led: 9 };
const knee = { red: 1.85, green: 2.15, blue: 2.9, amber: 2.05, white: 3.05 };
const open = 1e-10;
const outputPin = pin => /^n?q\d*$|^\dy$/i.test(pin);

function graph(project) {
  const { nets, pinNet, referencePin, explicitGround, touching } = buildNets(project);
  const parts = project.parts.map(component => ({ ...component, model: definition(project, component.type) })).filter(({ model }) => model.model !== 'visual');
  const indexes = [...new Set(parts.flatMap(part => part.model.pins.map(pin => pinNet.get(`${part.id}.${pin.id}`).index)))].filter(index => index > 0);
  if (indexes.length > 180) throw new Error('This solver supports up to 180 active non-ground nets. Split large designs into smaller circuits.');
  const indexMap = new Map(indexes.map((index, i) => [index, i]));
  for (const part of parts) {
    part.nodes=Object.fromEntries(part.model.pins.map(({id})=>[id,indexMap.get(pinNet.get(`${part.id}.${id}`).index)??-1]));
    part.connected=Object.fromEntries(part.model.pins.map(({id})=>[id,pinNet.get(`${part.id}.${id}`).pins.length>1]));
  }
  return { parts,nets,pinNet,indexes,indexMap,referencePin,explicitGround,touching };
}

function matrix(size) {
  return Array.from({ length: size }, (_, index) => {
    const row = new Float64Array(size + 1);
    row[index] = open;
    return row;
  });
}

function solve(rows) {
  const size = rows.length;
  for (let i = 0; i < size; i++) {
    let pivot = i;
    for (let j = i + 1; j < size; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[pivot][i])) pivot = j;
    [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
    if (Math.abs(rows[i][i]) < 1e-16) throw new Error('The circuit matrix is singular');
    for (let k = i + 1; k < size; k++) {
      if (!rows[k][i]) continue;
      const scale = rows[k][i] / rows[i][i];
      for (let j = i + 1; j <= size; j++) rows[k][j] -= scale * rows[i][j];
    }
  }
  const result = new Float64Array(size);
  for (let i = size - 1; i >= 0; i--) {
    let sum = rows[i][size];
    for (let j = i + 1; j < size; j++) sum -= rows[i][j] * result[j];
    result[i] = sum / rows[i][i];
  }
  return result;
}

function conductance(rows, a, b, value) {
  if (a === b) return;
  if (a >= 0) rows[a][a] += value;
  if (b >= 0) rows[b][b] += value;
  if (a >= 0 && b >= 0) { rows[a][b] -= value; rows[b][a] -= value; }
}

function inject(rows, a, b, value) {
  if (a === b) return;
  const rhs = rows.length;
  if (a >= 0) rows[a][rhs] -= value;
  if (b >= 0) rows[b][rhs] += value;
}

function stampControl(rows,a,b,control) {
  if(!control || a===b || control.a===control.b)return;
  if(a>=0) {
    if(control.a>=0)rows[a][control.a]+=control.g;
    if(control.b>=0)rows[a][control.b]-=control.g;
  }
  if(b>=0) {
    if(control.a>=0)rows[b][control.a]-=control.g;
    if(control.b>=0)rows[b][control.b]+=control.g;
  }
}

const at = (values, index) => values[index] ?? 0;
const span = (values, a, b) => at(values, a) - at(values, b);
const output = (a, b, volts, ohms) => ({ a, b, g: 1 / ohms, offset: -volts / ohms });
const branch = (a, b, ohms) => ({ a, b, g: 1 / ohms, offset: 0 });

function digitalBranches(part,state,values) {
  const fire=driverSpecs(part,state).map(driver=>{
    const estimate=span(values,driver.a,driver.b);
    const current=(estimate-driver.target)/driver.ohms;
    const sign=driver.high?-1:1;
    if(sign*current<=driver.limit)return {...output(driver.a,driver.b,driver.target,driver.ohms),driver};
    const g=.03/driver.ohms;
    const knee=driver.target+sign*driver.limit*driver.ohms;
    return {a:driver.a,b:driver.b,g,offset:sign*driver.limit-knee*g,driver};
  });
  const {family}=part.model.digital;
  if((family==='TTL'||family==='LS')&&state.digital?.powered) {
    const n=part.nodes,power=part.model.power;
    for(const pin of part.model.pins.filter(pin=>pin.role==='input'&&part.connected[pin.id])) {
      const low=span(values,n[pin.id],n[power.negative])<1.15;
      fire.push(low?branch(n[power.positive],n[pin.id],family==='LS'?12500:3125):branch(n[pin.id],n[power.negative],250000));
    }
  }
  return fire;
}

function sourceVoltage({ type, props }, time, dc) {
  if (type === 'ac') return props.offset + (dc ? 0 : props.amplitude * Math.sin(2 * Math.PI * time * props.frequency));
  if (type === 'clock' || type === 'pulse') {
    if (dc) return 0;
    const cycles = time * props.frequency;
    return cycles - Math.floor(cycles + 1e-10) < props.duty - 1e-10 ? props.voltage : 0;
  }
  return props.voltage;
}

function diode(part, voltage) {
  const type=part.model.primitive??part.type;
  const {props}=part;
  const threshold = type === 'led' ? knee[props.color] : props.forward;
  const g = 1 / (type === 'led' ? resistance.led : resistance.diode);
  if (voltage >= threshold) return { g, offset: -threshold * g };
  if (type === 'zener' && voltage <= -props.breakdown) return { g, offset: props.breakdown * g };
  return { g: open, offset: 0 };
}

function logicOutput(part, values, state) {
  const n = part.nodes;
  const read = pin => span(values, n[pin], n.gnd ?? -1) >= 2.5;
  const drive = (pin, high, supply = 5) => output(n[pin], n.gnd ?? -1, high ? supply : 0, resistance.output);
  if (part.type === '74hc00') {
    const supply = span(values, n.vcc, n.gnd);
    return [1,2,3,4].map(i => drive(`${i}y`, supply >= 2 && !(span(values, n[`${i}a`], n.gnd) >= supply / 2 && span(values, n[`${i}b`], n.gnd) >= supply / 2), supply));
  }
  if (part.type === 'jk' || part.type === 'dff') return [drive('q', state.value & 1), drive('nq', !(state.value & 1))];
  if (['counter','register','decoder'].includes(part.type)) {
    const value = part.type === 'decoder' ? 1 << (Number(read('a')) + 2 * Number(read('b'))) : state.value;
    return [0,1,2,3].map(i => drive(`q${i}`, value & (1 << i)));
  }
  const a = read('a');
  const b = read('b');
  const truth = { not: !a, and: a && b, or: a || b, nand: !(a && b), nor: !(a || b), xor: a !== b, xnor: a === b, mux: read('sel') ? b : a };
  return [drive('q', truth[part.type])];
}

function linearize(part, values, state, time, step, dc, round=0) {
  const { nodes: n, props: p, model } = part;
  const type=model.primitive??part.type;
  if(model.digital)return digitalBranches(part,state,values);
  if(model.analog)return analogBranches(part,values,state,step,dc,round);
  if (sourceTypes.has(type)) return [output(n.pos, n.neg, sourceVoltage(part, time, dc), resistance.source)];
  if (type === 'resistor') return [branch(n.p1, n.p2, p.resistance)];
  if (model.model === 'resistive') return [branch(...model.pins.map(pin => n[pin.id]), p.resistance)];
  if (type === 'motor') return [branch(n.p1, n.p2, p.resistance)];
  if (type === 'potentiometer') return [branch(n.a, n.w, Math.max(0.01, p.resistance * p.position)), branch(n.w, n.b, Math.max(0.01, p.resistance * (1 - p.position)))];
  if (type === 'switch' || type === 'button') return [branch(n.p1, n.p2, p.closed ? resistance.switch : 1 / open)];
  if (type === 'capacitor') {
    const g = dc ? open : p.capacitance * 1e-6 / step;
    return [{ a: n.p1, b: n.p2, g, offset: dc ? 0 : -g * state.voltage }];
  }
  if (type === 'inductor') {
    const g = dc ? 100 : step / (p.inductance * 1e-3);
    return [{ a: n.p1, b: n.p2, g, offset: dc ? 0 : state.current }];
  }
  if (['led','diode','zener'].includes(type)) return [{ a: n.anode, b: n.cathode, ...diode(part, span(values, n.anode, n.cathode)) }];
  if (type === 'mosfet') return [branch(n.d, n.s, span(values, n.g, n.s) >= p.threshold ? p.onResistance : 1 / open)];
  if (type === 'relay') {
    const on = Math.abs(span(values, n.coil1, n.coil2)) >= p.threshold;
    return [branch(n.coil1, n.coil2, p.coil), branch(n.com, n.nc, on ? 1 / open : resistance.switch), branch(n.com, n.no, on ? resistance.switch : 1 / open)];
  }
  if (logicTypes.includes(type)) return logicOutput(part, values, state);
  if (type === 'ammeter' || (type === 'multimeter' && p.mode === 'current')) return [branch(n.pos, n.neg, resistance.meter)];
  return [];
}

function updateSequence(part, voltages, state) {
  const n = part.nodes;
  const read = pin => at(voltages, n[pin]) >= 2.5;
  const clock = read('clk');
  const previous = state.value;
  if (part.type === 'counter' && read('reset')) state.value = 0;
  else if (state.clock !== null && state.clock !== clock) {
    if (part.type === 'jk' && !clock) {
      const j = read('j');
      const k = read('k');
      if (j && k) state.value ^= 1;
      else if (j || k) state.value = Number(j);
    }
    if (clock && part.type === 'dff') state.value = Number(read('d'));
    if (clock && part.type === 'counter') state.value = (state.value + 1) % 16;
    if (clock && part.type === 'register') state.value = [0,1,2,3].reduce((value, i) => value | (Number(read(`d${i}`)) << i), 0);
  }
  state.clock = clock;
  return previous !== state.value;
}

function branchCurrent(voltages,item) {
  const dependent=branch=>branch?span(voltages,branch.a,branch.b)*branch.g:0;
  return span(voltages,item.a,item.b)*item.g+item.offset+dependent(item.control)+dependent(item.secondaryControl);
}

function measure(part, voltages, branches, memory) {
  const n = part.nodes;
  const bjt=part.model.analog?.kind==='bjt';
  const primary = bjt?branches[2]:branches[0];
  const relative = part.model.power ? powerVoltage(part,voltages) : primary ? span(voltages, primary.a, primary.b) : span(voltages, n.pos ?? n.gnd ?? -1, n.neg ?? -1);
  const current = item => branchCurrent(voltages,item);
  const amps = primary ? current(primary) : 0;
  const power = branches.reduce((sum, item) => sum + span(voltages, item.a, item.b) * current(item), 0);
  const logic=Object.fromEntries(Object.entries(n).map(([id,index])=>[id,Number(at(voltages,index)>=2.5)]));
  const driverCurrent=Object.fromEntries(branches.filter(item=>item.driver).map(item=>[item.driver.pin,current(item)]));
  const segments=Object.fromEntries(branches.filter(item=>item.segment).map(item=>[item.segment,Math.max(0,current(item))]));
  const display=displayReadout(memory);
  return { voltage: relative, current: amps, power, logic:{...logic,...digitalLevels(memory)},...(part.model.digital?{driverCurrent}:{}),...(Object.keys(segments).length?{segments}:{}),...(display?{display}:{}) };
}

export function electricalChecks(input, topology) {
  const project = topology ? input : validateProject(input);
  const graph=topology??buildNets(project);
  const { pinNet, referencePin, explicitGround } = graph;
  const warnings = [];
  const add = (level, message, part) => warnings.push({ level, message, ...(part ? { part } : {}) });
  if (project.parts.length && !referencePin) add('warning', 'No ground reference or voltage source. Add a ground to establish a reference.');
  else if (referencePin && !explicitGround) add('info', `Using ${referencePin} as the ground reference.`);
  const sourceNets = new Map();
  for (const part of project.parts) {
    const model = definition(project, part.type);
    if (model.model === 'visual' && part.type !== 'header') add('info', `${part.id} (${model.name}) has a layout-only model.`, part.id);
    if (sourceTypes.has(part.type)) {
      const positive = pinNet.get(`${part.id}.pos`);
      const negative = pinNet.get(`${part.id}.neg`);
      if (positive === negative) add('error', `${part.id} has its source terminals shorted together.`, part.id);
      const name = [positive.index, negative.index].sort().join(':');
      if (sourceNets.has(name)) add('warning', `${part.id} and ${sourceNets.get(name)} share both source nets. Check for conflicting outputs.`, part.id);
      sourceNets.set(name, part.id);
    }
    if (model.model !== 'visual' && part.type !== 'ground') {
      const floating = model.pins.filter(pin => !model.digital && pin.role!=='nc' && pin.role!=='output' && !(logicTypes.includes(part.type) && outputPin(pin.id)) && pinNet.get(`${part.id}.${pin.id}`).pins.length === 1 && !project.ports.some(port => port.pin === `${part.id}.${pin.id}`));
      if (floating.length) add('warning', `${part.id} has unconnected ${floating.map(pin => pin.id).join(', ')}.`, part.id);
    }
  }
  return [...warnings,...advancedChecks(project,graph)];
}

export function simulate(input, options = {}) {
  const project = validateProject(input);
  const mode = options.mode ?? 'transient';
  if (mode === 'ac') return simulateAC(project, options);
  if (mode !== 'dc' && mode !== 'transient') throw new Error('Choose dc, transient or ac analysis');
  const dc = mode === 'dc';
  const duration = Number(options.duration ?? project.simulation.duration);
  const nominalStep = Number(options.step ?? project.simulation.step);
  if (!dc && (!Number.isFinite(duration) || !Number.isFinite(nominalStep) || duration <= 0 || duration > 10000 || nominalStep < 1e-9 || nominalStep > duration || duration / nominalStep > 10000.0001)) throw new Error('Transient timing must produce 2–10,001 samples');
  const topology = graph(project);
  const { parts, indexes, pinNet, indexMap } = topology;
  const samples = dc ? 1 : Math.ceil(duration / nominalStep - 1e-10) + 1;
  if (samples * Math.max(1, indexes.length ** 2, parts.length * 18) > 45_000_000) throw new Error('Limit the analysis duration or increase the sample interval for this circuit');
  const signature=JSON.stringify([parts.map(part=>[part.id,part.type,part.nodes]),topology.nets.filter(net=>net.index>=0).map(net=>[net.index,net.pins])]);
  const previous=!dc&&options.continuation?.signature===signature?options.continuation:null;
  const start=previous?.time??0;
  const end=start+(dc?0:duration);
  const currentState = new Map(parts.map(part => [part.id, structuredClone(previous?.memory?.[part.id]??{ value: 0, clock: null, voltage: 0, current: 0 })]));
  const sequential = parts.filter(part => sequenceTypes.has(part.type));
  const chips=parts.filter(part=>part.model.digital);
  const timers=parts.filter(part=>part.model.analog?.kind==='timer');
  const displays=parts.filter(part=>['ssd1306','hd44780'].includes(part.model.analog?.kind));
  const reactive=new Set(parts.filter(part=>['capacitor','inductor'].includes(part.model.primitive??part.type)||part.model.analog?.kind==='transformer'));
  const pulseSources=parts.filter(part=>part.type==='clock'||part.type==='pulse');
  const adaptive=options.adaptive??project.simulation.adaptive??(timers.length>0||[...reactive].some(part=>part.model.analog?.kind==='transformer'));
  const nodeRoles=new Map();
  for(const part of parts)for(const pin of part.model.pins) {
    const node=part.nodes[pin.id];
    if(node<0)continue;
    if(!nodeRoles.has(node))nodeRoles.set(node,{analog:false,drivers:[]});
    const role=nodeRoles.get(node);
    if(!part.model.digital)role.analog=true;
    else if(part.model.digital.outputs.includes(pin.id))role.drivers.push([part.id,pin.id]);
  }
  const digitalOnly=[...nodeRoles.entries()].filter(([,role])=>!role.analog&&role.drivers.length);
  const diagnostics = electricalChecks(project, topology);
  if (!dc) for (const part of parts.filter(part=>['clock','pulse','ac'].includes(part.type))) {
    if (nominalStep * part.props.frequency > .2) diagnostics.push({level:'warning',part:part.id,message:`${part.id} is sampled fewer than five times per cycle. Reduce the sample interval for a clearer plot.`});
  }
  const digitalSources = parts.flatMap(part => {
    if (part.type === 'analyzer') return [0,1,2,3].map(i=>({part,pin:`d${i}`,ground:part.nodes.gnd}));
    if (part.type === 'clock') return [{part,pin:'pos',ground:part.nodes.neg}];
    if (part.model.digital) return part.model.digital.outputs.map(pin=>({part,pin,ground:part.nodes[part.model.power.negative]}));
    if (part.model.analog?.kind==='timer') return (part.model.analog.channels===1?['out']:['1out','2out']).map(pin=>({part,pin,ground:part.nodes.gnd}));
    if (logicTypes.includes(part.type)) return part.model.pins.filter(pin=>outputPin(pin.id)).map(({id})=>({part,pin:id,ground:part.nodes.gnd??-1}));
    return [];
  });
  const problems = new Set();
  const flag = (level, message, part) => {
    if (!problems.has(message)) { diagnostics.push({ level, message, ...(part ? { part } : {}) }); problems.add(message); }
  };
  const frames = [];
  const assertionResults=[];
  const digitalEvents=[];
  const checkpoints=[];
  const lastLogic=new Map();
  const isFiniteArray=value=>Array.isArray(value)&&value.length===indexes.length&&value.every(Number.isFinite);
  let estimate = new Float64Array(isFiniteArray(previous?.estimate)?previous.estimate:indexes.length);
  let branchSets=[];
  let now=start;
  let adaptiveStep=nominalStep/8;
  let points=0;
  const stimuli=dc?[]:[...project.stimuli].sort((a,b)=>a.time-b.time);
  const assertAt=dc?[]:[...project.assertions].sort((a,b)=>a.time-b.time);
  const tolerance = time => Math.max(1e-13,Math.abs(time)*Number.EPSILON*8);
  const partsById=new Map(parts.map(part=>[part.id,part]));
  const partIndexes=new Map(parts.map((part,index)=>[part.id,index]));
  let stimulusIndex=0;
  while(stimulusIndex<stimuli.length&&stimuli[stimulusIndex].time<start-tolerance(start)) {
    const event=stimuli[stimulusIndex++];
    const part=partsById.get(event.part);
    if(part)part.props[event.property]=event.value;
  }
  let assertionIndex=assertAt.findIndex(check=>check.time>=start-tolerance(start));
  if(assertionIndex<0)assertionIndex=assertAt.length;
  const checkpointAt=time=>({signature,time,estimate:[...estimate],memory:structuredClone(Object.fromEntries(currentState))});

  function eventAfter(time) {
    let event=nextDigitalEvent(currentState,time);
    for(const part of pulseSources) {
      const {frequency,duty}=part.props;
      const cycle=Math.floor(time*frequency+1e-10);
      const fall=(cycle+duty)/frequency;
      const rise=(cycle+1)/frequency;
      event=Math.min(event,fall>time+tolerance(time)?fall:rise);
    }
    return Math.min(event,stimuli[stimulusIndex]?.time??Infinity,assertAt[assertionIndex]?.time??Infinity);
  }

  function solvePoint(time,step) {
    if(++points>60000)throw new Error('Analysis reached the internal event limit. Reduce the duration or clock frequency.');
    while(stimulusIndex<stimuli.length&&stimuli[stimulusIndex].time<=time+tolerance(time)) {
      const change=stimuli[stimulusIndex++];
      const part=partsById.get(change.part);
      if(part)part.props[change.property]=change.value;
    }
    let stable = false;
    for (let round = 0; round < 64; round++) {
      const rows = matrix(indexes.length);
      branchSets = parts.map(part => linearize(part, estimate, currentState.get(part.id), time, step, dc,round));
      for (const branches of branchSets) for (const { a, b, g, offset, control, secondaryControl } of branches) {
        conductance(rows,a,b,g);
        inject(rows,a,b,offset);
        stampControl(rows,a,b,control);
        stampControl(rows,a,b,secondaryControl);
      }
      const next = solve(rows);
      stable = next.every((value, index) => Math.abs(value - estimate[index]) < 1e-7);
      estimate = next;
      if (stable) {
        let changed = false;
        for (const part of sequential) changed = updateSequence(part, estimate, currentState.get(part.id)) || changed;
        for (const part of timers) changed=updateAnalog(part,estimate,currentState.get(part.id))||changed;
        const floating=new Set(digitalOnly.filter(([,role])=>role.drivers.every(([part,pin])=>!['0','1'].includes(String(currentState.get(part)?.digital?.outputs[pin])))).map(([node])=>node));
        for (const part of chips) changed=updateChip(part,estimate,currentState.get(part.id),time,dc,floating)||changed;
        if (!changed) break;
        stable = false;
      }
    }
    if (!stable) flag('warning', 'The solver reached its iteration limit. Check oscillating logic or nonlinear feedback.');
    for(const part of displays)stepDisplay(part,estimate,currentState.get(part.id));
    let movement=0;
    for(const [j,part] of parts.entries()) {
      const branches=branchSets[j];
      const memory = currentState.get(part.id);
      if(branches[0]) {
        const voltage=span(estimate,branches[0].a,branches[0].b);
        const current=branchCurrent(estimate,branches[0]);
        if(adaptive&&reactive.has(part))movement=Math.max(movement,Math.abs(voltage-memory.voltage)/.25,Math.abs(current-memory.current)/.025);
        memory.voltage=voltage;
        memory.current=current;
      }
      if(part.model.analog?.kind==='transformer')memory.secondary=branchCurrent(estimate,branches[1]);
      if(part.model.digital) {
        for(const warning of memory.digital.violations.splice(0))flag('warning',warning,part.id);
        if(digitalEvents.length<50000)for(const [pin,value] of Object.entries(memory.digital.outputs)) {
          const key=`${part.id}.${pin}`;
          if(lastLogic.get(key)!==value){digitalEvents.push({time,pin:key,value});lastLogic.set(key,value);}
        }
      }
    }
    if(adaptive&&step>=adaptiveStep*.75) {
      if(movement>1)adaptiveStep=Math.max(nominalStep/128,adaptiveStep*.5);
      else if(movement<.2)adaptiveStep=Math.min(nominalStep,adaptiveStep*1.6);
    }
  }

  function capture(time,withReadings=true) {
    const volts = endpoint => {
      const index = pinNet.get(endpoint)?.index;
      return index === 0 ? 0 : indexMap.has(index) ? at(estimate, indexMap.get(index)) : null;
    };
    const analyzed = Object.fromEntries(topology.nets.filter(net => net.index >= 0).flatMap(net => [...new Set([net.id,...net.labels??[]])].map(name=>[name,volts(net.members[0])])));
    const probes = Object.fromEntries(project.probes.map(probe => {
      const a = volts(probe.a);
      const b = probe.b ? volts(probe.b) : 0;
      return [probe.name, a === null || b === null ? null : a - b];
    }));
    const ports = Object.fromEntries(project.ports.map(port => [port.name, volts(port.pin)]));
    const digital = Object.fromEntries(digitalSources.map(({part,pin,ground})=>[`${part.id}.${pin}`,digitalLevels(currentState.get(part.id))[pin]??Number(span(estimate,part.nodes[pin],ground)>=2.5)]));
    while(assertionIndex<assertAt.length&&assertAt[assertionIndex].time<=time+tolerance(time)) {
      const check=assertAt[assertionIndex++];
      const [id,pin]=check.target.split('.');
      const value=check.kind==='probe'?probes[check.target]:check.kind==='pin'?volts(check.target):check.kind==='component'&&partsById.has(id)?measure(partsById.get(id),estimate,branchSets[partIndexes.get(id)],currentState.get(id))[pin]:analyzed[check.target.toUpperCase()];
      const raw=check.logic===undefined?value:check.kind==='pin'?digital[check.target]??digitalLevels(currentState.get(id)??{})[pin]:undefined;
      const actual=check.logic===undefined?value:raw??(Number.isFinite(value)?Number(value>=2.5):'X');
      const passed=check.logic!==undefined?actual===check.logic:Number.isFinite(actual)&&actual>=(check.min??-Infinity)&&actual<=(check.max??Infinity);
      assertionResults.push({...check,actual:actual??null,passed});
      if(!passed)flag('error',`Assertion failed at ${check.time} s for ${check.target}. Measured ${actual??'unavailable'}.`);
    }
    if(!withReadings)return;
    const readings=Object.fromEntries(parts.map((part,index)=>{
      const result=measure(part,estimate,branchSets[index],currentState.get(part.id));
      const type=part.model.primitive??part.type;
      if(type==='led'&&result.current*1000>part.props.current+.01)flag('warning',`${part.id} exceeds its ${part.props.current} mA LED rating. Use a larger current-limiting resistor.`,part.id);
      if(type==='resistor'&&result.power>part.props.power)flag('warning',`${part.id} exceeds its ${part.props.power} W power rating.`,part.id);
      if(part.props.voltageRating&&Math.abs(result.voltage)>part.props.voltageRating)flag('warning',`${part.id} exceeds its ${part.props.voltageRating} V rating.`,part.id);
      if(part.model.polar&&result.voltage<-.1)flag('warning',`${part.id} is reverse-biased. Check the positive terminal.`,part.id);
      if(sourceTypes.has(type)&&Math.abs(result.current)>2) {
        if(dc||time>0)flag('warning',`${part.id} is delivering or absorbing more than 2 A. Check for a short or overload.`,part.id);
        else flag('info',`${part.id} has more than 2 A of modeled startup inrush.`,part.id);
      }
      if((dc||time>0)&&part.model.power&&part.connected[part.model.power.positive]&&part.connected[part.model.power.negative]&&!powered(part,estimate))flag('warning',`${part.id} is outside its ${part.model.power.min}–${part.model.power.max} V supply range. Check power and ground.`,part.id);
      for(const item of branchSets[index])if(item.driver&&Math.abs(branchCurrent(estimate,item))>item.driver.rating*1.01)flag('warning',`${part.id}.${item.driver.pin} exceeds its ${item.driver.rating*1000} mA modeled driver rating. Use a buffer or reduce the load.`,part.id);
      return [part.id,result];
    }));
    frames.push({time,nets:analyzed,components:readings,probes,ports,digital});
    if(options.trackState && checkpoints.length<128)checkpoints.push(checkpointAt(time));
  }

  solvePoint(start,Math.max(1e-12,nominalStep*1e-4));
  capture(start);
  for(let i=1;i<samples;i++) {
    const sample=Math.min(start+i*nominalStep,end);
    while(now<sample-tolerance(sample)) {
      const fast=adaptive&&reactive.size ? adaptiveStep : Infinity;
      const pending=eventAfter(now);
      const next=Math.min(sample,now+fast,pending);
      if(next<=now)throw new Error('Analysis could not advance at the requested time resolution.');
      solvePoint(next,next-now);
      now=next;
      if(assertAt[assertionIndex]?.time<=now+tolerance(now) && now<sample-tolerance(sample))capture(now,false);
    }
    capture(sample);
  }
  const checkpoint=options.captureState&&!dc?checkpointAt(end):undefined;
  return {mode,duration:dc?0:duration,step:dc?0:nominalStep,reference:topology.referencePin??null,nets:topology.nets.filter(net=>net.pins.length),warnings:diagnostics,frames,...(project.assertions.length?{assertions:assertionResults}:{}),...(digitalEvents.length?{digitalEvents}:{}),...(checkpoint?{checkpoint}:{}),...(options.trackState?{checkpoints}:{})};
}

function simulateAC(project, options) {
  const from = Number(options.from ?? 10);
  const to = Number(options.to ?? 100000);
  const samples = Number(options.samples ?? 100);
  if (!(from >= 0.001 && to > from && to <= 1e9 && Number.isInteger(samples) && samples >= 2 && samples <= 1000)) throw new Error('AC sweep expects 2–1000 logarithmic points between 0.001 Hz and 1 GHz');
  const topology = graph(project);
  const { parts, indexMap, indexes, pinNet } = topology;
  const size = indexes.length;
  if (samples * size ** 2 > 10_000_000) throw new Error('Reduce the number of AC points for this circuit');
  const bias = simulate(project, { mode: 'dc' });
  const netIds=new Map(topology.nets.map(net=>[net.index,net.id]));
  const biasNodes = new Float64Array(indexes.map(index => bias.frames[0].nets[netIds.get(index)] ?? 0));
  const result = { mode: 'ac', nets: bias.nets, reference: bias.reference, warnings: [...bias.warnings], frames: [] };
  if (!parts.some(part => part.type === 'ac')) result.warnings.push({ level: 'warning', message: 'Place an AC voltage source to excite the sweep.' });
  if (parts.some(part => logicTypes.includes(part.type)||part.model.digital||part.model.analog?.kind==='timer')) result.warnings.push({ level: 'info', message: 'Active digital and timer states are held at their DC bias during AC analysis.' });
  const imag = index => index < 0 ? -1 : index + size;
  const point = (re, im) => ({ magnitude: Math.hypot(re, im), phase: Math.atan2(im, re) * 180 / Math.PI });
  for (let i = 0; i < samples; i++) {
    const frequency = from * (to / from) ** (i / (samples - 1));
    const omega = 2 * Math.PI * frequency;
    const rows = matrix(size * 2);
    function cross(a, b, phase, c=a, d=b) {
      for (const [target, sign] of [[a, 1], [b, -1]]) {
        if (target < 0) continue;
        if (c >= 0) { rows[target][imag(c)] -= sign * phase; rows[imag(target)][c] += sign * phase; }
        if (d >= 0) { rows[target][imag(d)] += sign * phase; rows[imag(target)][d] -= sign * phase; }
      }
    }
    for (const part of parts) {
      const { nodes: n, props: p, model } = part;
      const type=model.primitive??part.type;
      if (type === 'capacitor') cross(n.p1, n.p2, omega * p.capacitance * 1e-6);
      else if (type === 'inductor') cross(n.p1, n.p2, -1 / (omega * p.inductance * 1e-3));
      else if(model.analog?.kind==='transformer') {
        const [primary,mutual,secondary]=transformerAdmittance(p,-1/omega);
        cross(n.p1,n.p2,primary);cross(n.s1,n.s2,secondary);
        cross(n.p1,n.p2,mutual,n.s1,n.s2);cross(n.s1,n.s2,mutual,n.p1,n.p2);
      }
      else {
        const memory={value:0};
        if(model.digital)memory.digital={outputs:bias.frames[0].components[part.id]?.logic??{}};
        if(model.analog?.kind==='timer') memory.timers=Object.fromEntries((model.analog.channels===1?['']:['1','2']).map(key=>[key,Boolean(bias.frames[0].components[part.id]?.logic[`${key}out`])]));
        const branches = linearize(part, biasNodes, memory, 0, 1, true, 2);
        for (const { a, b, g,control,secondaryControl } of branches) {
          conductance(rows, a, b, g);conductance(rows, imag(a), imag(b), g);
          for(const dependent of [control,secondaryControl]) if(dependent) {
            stampControl(rows,a,b,dependent);
            stampControl(rows,imag(a),imag(b),{a:imag(dependent.a),b:imag(dependent.b),g:dependent.g});
          }
        }
        if (type === 'ac') inject(rows, n.pos, n.neg, -p.amplitude / resistance.source);
      }
    }
    const values = solve(rows);
    const node = endpoint => indexMap.get(pinNet.get(endpoint)?.index) ?? -1;
    const nets = Object.fromEntries(result.nets.map(net => {
      const index = indexMap.get(net.index) ?? -1;
      return [net.id, net.index !== 0 && index < 0 ? null : point(at(values, index), at(values, imag(index)))];
    }));
    const probes = Object.fromEntries(project.probes.map(({ name, a, b }) => [name, point(span(values, node(a), node(b)), span(values, imag(node(a)), imag(node(b))))]));
    const ports = Object.fromEntries(project.ports.map(({ name, pin }) => [name, point(at(values, node(pin)), at(values, imag(node(pin))))]));
    result.frames.push({ frequency, nets, probes, ports });
  }
  return result;
}

export function truthTable(type) {
  const inputs = type === 'not' ? ['a'] : type === 'mux' ? ['a','b','sel'] : ['a','b'];
  if (!['not','and','or','nand','nor','xor','xnor','mux','decoder'].includes(type)) throw new Error('Truth tables are available for combinational gates and the 2-to-4 decoder');
  const nodes = Object.fromEntries(inputs.map((key, index) => [key, index]));
  const part = { type, nodes: { ...nodes, q: 10, q0: 11, q1: 12, q2: 13, q3: 14 } };
  return Array.from({ length: 2 ** inputs.length }, (_, i) => {
    const values = inputs.map((_, bit) => (i >> (inputs.length - 1 - bit) & 1) * 5);
    return { inputs: Object.fromEntries(inputs.map((key, index) => [key, values[index] ? 1 : 0])), outputs: Object.fromEntries(logicOutput(part, values).map(({ a, offset }) => [a === 10 ? 'q' : `q${a - 11}`, Number(offset < 0)])) };
  });
}
