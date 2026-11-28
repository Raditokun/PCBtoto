import { engineeringValue } from './project.mjs';

const engineering=value=>{
  const femto=value.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)f$/i);
  if(femto)return Number((Number(femto[1])*1e-15).toPrecision(14));
  const suffixes={M:'m',K:'k',G:'G',T:'T',U:'u',N:'n',P:'p'};
  return engineeringValue(value.replace(/([\d.])([KMGUNPT])$/i,(_,digit,prefix)=>`${digit}${suffixes[prefix.toUpperCase()]}`).replace(/meg$/i,'meg'));
};

export function importSpiceModel(source) {
  if(typeof source!=='string'||source.length>100000)throw new Error('Provide a SPICE .MODEL statement under 100 KB');
  const cleaned=source.replace(/^[\t ]*\*[^\r\n]*/gm,'').replace(/\r?\n\s*\+/g,' ');
  const match=cleaned.match(/^[\t ]*\.model\s+([A-Za-z][\w-]*)\s+(D|NPN|PNP)\b([^\r\n]*)/im);
  if(!match)throw new Error('Supply a diode, NPN, or PNP .MODEL statement. .SUBCKT files need an external SPICE engine.');
  const [,name,rawType,data]=match;
  const type=rawType.toUpperCase();
  const parameters=Object.create(null);
  for(const [,key,value] of data.matchAll(/\b([A-Z]\w*)\s*=\s*([^\s,)]+)/ig)) {
    const name=key.toUpperCase();
    if(['IS','N','RS','BF'].includes(name))parameters[name]=engineering(value);
  }
  for(const key of ['IS','N','RS','BF']) if(Object.hasOwn(parameters,key)&&!Number.isFinite(parameters[key]))throw new Error(`Invalid ${key} value in the SPICE model`);
  const is=parameters.IS??1e-14, n=parameters.N??1, rs=parameters.RS??0, bf=parameters.BF??100;
  return {name,type,is,n,rs,bf};
}
