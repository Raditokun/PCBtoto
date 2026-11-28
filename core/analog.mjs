import { powered } from './digital.mjs';

const leakage = 1e-10;
const voltage = (values,index) => values[index]??0;
const span = (values,a,b) => voltage(values,a)-voltage(values,b);
const resistor = (a,b,r) => ({a,b,g:1/r,offset:0});
const source = (a,b,target,r) => ({a,b,g:1/r,offset:-target/r});
const clamp = (x,min,max) => Math.max(min,Math.min(max,x));

function diode(a,b,values,knee,resistance) {
  const g=span(values,a,b)>=knee ? 1/resistance : leakage;
  return {a,b,g,offset:g===leakage?0:-knee*g};
}

function transistor(part,values) {
  const {b,c,e}=part.nodes;
  const reverse=part.model.analog.polarity==='PNP';
  const model=part.model.analog.spice;
  const knee=model?clamp(.02585*model.n*Math.log1p(.0001/model.is),.05,3):.67;
  const forward=reverse?diode(e,b,values,knee,50):diode(b,e,values,knee,50);
  const collector=reverse?diode(c,b,values,.67,8):diode(b,c,values,.67,8);
  const gain=part.props.gain;
  const mirror=(a,b,base,beta)=>({a,b,g:0,offset:base.offset*beta,control:{a:base.a,b:base.b,g:base.g*beta}});
  return [forward,collector,mirror(reverse?e:c,reverse?c:e,forward,gain),mirror(reverse?c:e,reverse?e:c,collector,1.5),resistor(c,e,1e10)];
}

function display(part,values) {
  const {style}=part.model.analog;
  const n=part.nodes;
  return ['a','b','c','d','e','f','g','dp'].map(pin=>({ ...diode(style==='ca'?n.com1:n[pin],style==='ca'?n[pin]:n.com1,values,part.props.forward,11),segment:pin }));
}

function timer(part,values,memory) {
  if (!powered(part,values)) return [];
  const {analog,power}=part.model;
  const n=part.nodes, vcc=n[power.positive], ground=n[power.negative];
  const bipolar=part.type!=='tlc555';
  const supply=span(values,vcc,ground);
  const channels=memory.timers??={};
  return Array.from({length:analog.channels},(_,index)=>{
    const channel=analog.channels===1?'':String(index+1);
    const pin=name=>n[`${channel}${name}`];
    const control=pin('ctrl');
    const ratio=bipolar?5000:100000;
    const high=channels[channel]??false;
    const drop=bipolar?Math.min(1.35,supply*.25):.1;
    const drive=high?source(pin('out'),vcc,-drop,22):source(pin('out'),ground,.13,15);
    return [drive,resistor(vcc,control,ratio),resistor(control,ground,ratio*2),...(high?[]:[resistor(pin('disch'),ground,13)])];
  }).flat();
}

export function updateAnalog(part,values,memory) {
  if (part.model.analog.kind !== 'timer') return false;
  const {analog,power}=part.model;
  const n=part.nodes;
  const outputs=memory.timers??={};
  const on=powered(part,values);
  const ground=n[power.negative];
  let changed=false;
  for(let i=1;i<=analog.channels;i++) {
    const key=analog.channels===1?'':String(i);
    const valuesAt=name=>span(values,n[`${key}${name}`],ground);
    const ctrl=valuesAt('ctrl');
    let high=outputs[key]??false;
    if(!on || part.connected[`${key}reset`] && valuesAt('reset')<.7) high=false;
    else if(part.connected[`${key}trig`] && ctrl>.01 && valuesAt('trig')<ctrl*.5) high=true;
    else if(part.connected[`${key}thresh`] && ctrl>.01 && valuesAt('thresh')>ctrl) high=false;
    changed=changed||high!==outputs[key];
    outputs[key]=high;
  }
  return changed;
}

function opamp(part,values,memory,round) {
  if (!powered(part,values)) return [];
  const {analog,power}=part.model;
  const n=part.nodes;
  const ground=n[power.negative];
  const vcc=n[power.positive];
  const supply=span(values,vcc,ground);
  const gain=25000;
  const upper=Math.max(.05,supply-analog.headroom);
  return analog.channels.map(([positive,negative,out])=>{
    const raw=span(values,n[positive],n[negative])*gain;
    const low=part.type==='lm741'?1.6:.02;
    if(round>1 && (raw>upper+1e-5 || raw<low-1e-5)) return raw>upper?source(n[out],vcc,upper-supply,35):source(n[out],ground,low,35);
    const g=1/35;
    return {a:n[out],b:ground,g,offset:0,control:{a:n[positive],b:n[negative],g:-gain*g},opamp:true};
  });
}

function regulator(part,values) {
  const n=part.nodes;
  const {adjustable,voltage:nominal}=part.model.analog;
  const ground=adjustable?-1:n.gnd;
  const input=span(values,n.in,ground);
  if(!part.connected.in || !adjustable&&!part.connected.gnd || input<1.6) return [];
  const target=adjustable?(part.connected.adj?voltage(values,n.adj)+1.25:part.props.voltage):nominal;
  const regulated=clamp(target,0,input-1.5);
  const out=source(n.out,n.in,regulated-input,.2);
  if(adjustable&&part.connected.adj&&regulated===target) out.control={a:n.adj,b:-1,g:-out.g};
  if(regulated===target) {
    out.offset=adjustable&&part.connected.adj?-1.25*out.g:-target*out.g;
    out.secondaryControl={a:n.in,b:ground,g:out.g};
  }
  return [out];
}

export function transformerAdmittance(props,scale) {
  const primary=props.magnetizing*.001;
  const secondary=primary*props.ratio**2;
  const mutual=.995*Math.sqrt(primary*secondary);
  const determinant=primary*secondary-mutual**2;
  return [scale*secondary/determinant,-scale*mutual/determinant,scale*primary/determinant];
}

function transformer(part,memory,step,dc) {
  const {p1,p2,s1,s2}=part.nodes;
  if(dc)return [resistor(p1,p2,.3),resistor(s1,s2,.3*part.props.ratio**2)];
  const [gp,mutual,gs]=transformerAdmittance(part.props,step);
  return [
    {a:p1,b:p2,g:gp,offset:memory.current??0,control:{a:s1,b:s2,g:mutual}},
    {a:s1,b:s2,g:gs,offset:memory.secondary??0,control:{a:p1,b:p2,g:mutual}}
  ];
}

export function analogBranches(part,values,memory,step,dc,round) {
  const {kind,positive,negative}=part.model.analog;
  if(kind==='bjt')return transistor(part,values);
  if(kind==='spiceDiode') {
    const {is,n,rs}=part.model.analog.spice;
    const threshold=clamp(n*.02585*Math.log1p(.001/is),.02,5);
    return [diode(part.nodes.anode,part.nodes.cathode,values,threshold,rs+n*25.85)];
  }
  if(kind==='display')return display(part,values);
  if(kind==='timer')return timer(part,values,memory);
  if(kind==='opamp')return opamp(part,values,memory,round);
  if(kind==='regulator')return regulator(part,values);
  if(kind==='transformer')return transformer(part,memory,step,dc);
  if(kind==='hd44780'||kind==='ssd1306') {
    const n=part.nodes;
    return [resistor(n[positive],n[negative],5000/part.props.current)];
  }
  return [];
}
