import { buildNets, definition } from './project.mjs';
import { limits } from './digital.mjs';

const sources=new Set(['voltage','pulse','clock','ac','sensor']);
const ttl=family=>family==='TTL'||family==='LS';
const fields = endpoint => endpoint.split('.');

export function advancedChecks(project,topology=buildNets(project)) {
  const results=[];
  const partMap=new Map(project.parts.map(part=>[part.id,part]));
  const models=new Map(project.parts.map(part=>[part.id,definition(project,part.type)]));
  const {pinNet,touching}=topology;
  const add=(level,code,part,message,suggestion)=>results.push({level,code,part,message,suggestion});
  const netOf=(part,pin)=>pinNet.get(`${part.id}.${pin}`);
  const connected=(part,pin)=>netOf(part,pin)?.pins.length>1;
  const pinType=(part,pin)=>models.get(part.id).pins.find(item=>item.id===pin);
  const controllers=project.parts.filter(part=>models.get(part.id).power);
  const supplyCandidates=new Map();
  for(const part of project.parts.filter(part=>sources.has(part.type))) {
    const output=netOf(part,'pos');
    if(!supplyCandidates.has(output))supplyCandidates.set(output,[]);
    supplyCandidates.get(output).push(part);
  }
  function intendedSupply(part) {
    const {positive,negative}=models.get(part.id).power;
    const source=supplyCandidates.get(netOf(part,positive))?.find(item=>netOf(item,'neg')===netOf(part,negative));
    return source?.props.voltage ?? source?.props.offset;
  }

  const occupied=new Map();
  for(const [pin,hole] of touching) {
    if(!occupied.has(hole))occupied.set(hole,[]);
    occupied.get(hole).push(pin);
  }
  for(const [hole,seats] of occupied)if(seats.length>1) {
    const [part]=fields(seats[0]);
    const [a,b]=seats.map(endpoint=>partMap.get(fields(endpoint)[0]));
    const socketPair=seats.length===2&&Boolean(a.type.startsWith('socket'))!==Boolean(b.type.startsWith('socket'))&&models.get(a.id).pins.length===models.get(b.id).pins.length&&pinType(a,fields(seats[0])[1]).number===pinType(b,fields(seats[1])[1]).number;
    if(!socketPair)add('error','hole-conflict',part,`${hole} contains ${seats.join(', ')}.`, 'Move one part to a different hole on the same strip.');
  }

  for(const part of controllers) {
    const model=models.get(part.id);
    const {positive,negative,min,max}=model.power;
    const pos=netOf(part,positive),neg=netOf(part,negative);
    if(pos===neg)add('error','shorted-supply',part.id,`${part.id} has its power and ground pins on the same net.`, 'Move the power lead to the supply rail and the return lead to ground.');
    else if(!connected(part,positive)||!connected(part,negative))add('error','missing-supply',part.id,`${part.id} needs both ${positive.toUpperCase()} and ${negative.toUpperCase()} connected.`, `Provide ${min}–${max} V between the supply pins.`);
    else {
      const voltage=intendedSupply(part);
      if(Number.isFinite(voltage)&&(voltage<min||voltage>max))add('error','supply-range',part.id,`${part.id} is connected to ${voltage} V outside its ${min}–${max} V supply range.`, 'Use a supply that matches the part’s operating range.');
      if(!pos.pins.some(endpoint=>{
        const [id,pin]=fields(endpoint);
        const cap=partMap.get(id), capModel=models.get(id);
        return (capModel?.primitive??cap?.type)==='capacitor'&&cap.props.capacitance>=.01&&cap.props.capacitance<=1&&netOf(cap,pin==='p1'?'p2':'p1')===neg;
      }))add('warning','decoupling',part.id,`${part.id} has no local decoupling capacitor on its supply nets.`, 'Place a 100 nF capacitor close to the supply and ground pins.');
    }
    if(model.digital&&!ttl(model.digital.family)) {
      const open=model.pins.filter(pin=>pin.role==='input'&&!connected(part,pin.id));
      if(open.length)add('warning','floating-cmos',part.id,`${part.id} has floating CMOS inputs ${open.map(pin=>`${pin.number ?? pin.id} (${pin.name})`).join(', ')}.`, 'Tie unused inputs to a defined level or add a pull-up or pull-down resistor.');
    }
  }

  for(const net of topology.nets) {
    const inputs=[],outputs=[];
    for(const endpoint of net.pins) {
      const [id,pin]=fields(endpoint);
      const part=partMap.get(id),model=models.get(id);
      if(!model.digital)continue;
      const member={part,model,pin};
      if(pinType(part,pin)?.role==='input') inputs.push(member);
      if(model.digital.outputs.includes(pin) && !(model.digital.behavior==='seg47'||pin==='bi'))outputs.push(member);
    }
    for(const driver of outputs) {
      const mode=driver.model.digital;
      const outputRail=intendedSupply(driver.part)??5;
      const guaranteedHigh=mode.family==='TTL'?2.4:mode.family==='LS'?2.7:outputRail-.2;
      const ttlLoads=inputs.filter(receiver=>receiver.part.id!==driver.part.id&&ttl(receiver.model.digital.family));
      const lowDemand=ttlLoads.reduce((total,item)=>total+(item.model.digital.family==='LS'?.4:1.6),0);
      if(lowDemand>mode.profile.sink)add('warning','fan-out',driver.part.id,`${driver.part.id}.${driver.pin} has ${lowDemand.toFixed(1)} mA of estimated LOW-level input load.`, 'Split the load across buffers or choose a stronger driver.');
      for(const receiver of inputs) {
        if(receiver.part.id===driver.part.id)continue;
        const supply=intendedSupply(receiver.part)??5;
        const min=limits(receiver.model.digital.profile,supply).high;
        if(guaranteedHigh+.01<min||outputRail>supply+.3&&!ttl(mode.family)) {
          add('warning','level-mismatch',receiver.part.id,`${driver.part.id}.${driver.pin} may not meet the HIGH level or input voltage range of ${receiver.part.id}.${receiver.pin}.`, 'Use a level translator, an HCT input for 5 V TTL, or compatible supply voltages.');
        }
      }
    }
  }

  function throughResistor(net) {
    return net?.pins.some(endpoint=>{
      const [id]=fields(endpoint),part=partMap.get(id);
      return (models.get(id)?.primitive??part.type)==='resistor'&&part.props.resistance>=10&&net.pins.length===2;
    });
  }
  for(const display of project.parts) {
    const model=models.get(display.id);
    const led=(model.primitive??display.type)==='led';
    if(led) {
      const a=netOf(display,'anode'),c=netOf(display,'cathode');
      if(a!==c&&connected(display,'anode')&&connected(display,'cathode')&&!throughResistor(a)&&!throughResistor(c))add('warning','led-current-limit',display.id,`${display.id} has no recognizable series current-limiting resistor.`, 'Add a resistor in series with the LED and calculate it from the source voltage, forward voltage, and target current.');
    }
    if(model.analog?.kind!=='display')continue;
    const segments=[];
    const drivers=new Set();
    for(const pin of 'abcdefg') {
      const net=netOf(display,pin);
      if(!connected(display,pin))continue;
      if(!throughResistor(net))segments.push(pin);
      for(const endpoint of net.pins) {
        const [id]=fields(endpoint);
        if(models.get(id).digital?.display)drivers.add(id);
      }
      for(const endpoint of net.pins) {
        const [id,terminal]=fields(endpoint),part=partMap.get(id);
        if((models.get(id).primitive??part.type)!=='resistor')continue;
        for(const candidate of netOf(part,terminal==='p1'?'p2':'p1').pins) {
          const [ref]=fields(candidate);
          if(models.get(ref).digital?.display)drivers.add(ref);
        }
      }
    }
    if(segments.length)add('warning','segment-current-limit',display.id,`${display.id} has no recognizable series resistor on segments ${segments.join(', ')}.`, 'Use a separate current-limiting resistor for each connected segment.');
    for(const id of drivers)if(models.get(id).digital.display!==model.analog.style)add('error','display-polarity',display.id,`${id} requires a ${models.get(id).digital.display==='ca'?'common-anode':'common-cathode'} display and ${display.id} uses the other polarity.`, 'Replace the decoder or display with a matching type.');
  }
  return results;
}
