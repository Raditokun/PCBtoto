import { fromKiCad } from '../core/kicad.mjs';
import { parseCDL, readProject } from '../core/project.mjs';

self.addEventListener('message',({data})=>{
  try {
    const {source,kicadName,cdlOnly} = data;
    const project = cdlOnly?parseCDL(source):kicadName===undefined?readProject(source):fromKiCad(source,kicadName);
    self.postMessage({project});
  } catch (error) {
    self.postMessage({error:error.message});
  }
});
