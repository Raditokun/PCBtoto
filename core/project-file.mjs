import { fromEagle } from './eagle.mjs';
import { fromKiCad } from './kicad.mjs';
import { parseCDL, readProject } from './project.mjs';

export function readProjectFile(source,{filename='',cdlOnly=false,positionlessCDL=false}={}) {
  const parse = () => ({format:'cdl',project:parseCDL(source,{logical:positionlessCDL,placeOmitted:positionlessCDL})});
  if (cdlOnly) return parse();
  const name=filename.split(/[\\/]/).at(-1);
  const prefix=source.trimStart().slice(0,1024);
  if (/\.brd$/i.test(name) || /^(?:<\?xml\b[^?]*\?>\s*)?(?:<!DOCTYPE\s+eagle\b|<eagle(?=[\s>]))/.test(prefix)) {
    return {format:'eagle',project:fromEagle(source,name.replace(/\.brd$/i,'')||undefined)};
  }
  if (/\.kicad_pcb$/i.test(name) || prefix.startsWith('(kicad_pcb')) {
    return {format:'kicad',project:fromKiCad(source,name.replace(/\.kicad_pcb$/i,'')||undefined)};
  }
  if (prefix.startsWith('{')) return {format:'json',project:readProject(source)};
  return parse();
}
