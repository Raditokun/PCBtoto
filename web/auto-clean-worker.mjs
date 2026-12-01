import { autoClean } from '../core/auto-clean.mjs';

self.addEventListener('message',({data})=>{
  try { self.postMessage({result:autoClean(data.project,data.options)}); }
  catch(error) { self.postMessage({error:error.message}); }
});
