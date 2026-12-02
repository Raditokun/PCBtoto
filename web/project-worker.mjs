import { readProjectFile } from '../core/project-file.mjs';

self.addEventListener('message',({data})=>{
  try {
    const {source,filename,cdlOnly} = data;
    self.postMessage(readProjectFile(source,{filename,cdlOnly,positionlessCDL:true}));
  } catch (error) {
    self.postMessage({error:error.message});
  }
});
