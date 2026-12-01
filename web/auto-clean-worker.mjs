import { autoClean } from '../core/auto-clean.mjs';
import { boardIndex } from '../core/prototyping.mjs';

self.addEventListener('message',async ({data:{project,options={}}})=>{
  try {
    const physical=options.view==='breadboard'&&(options.mode==='arrange'||options.mode==='full')&&
      boardIndex(project).layouts.some(layout=>!layout.grid);
    const optimize=physical?(await import('../core/breadboard-auto-clean.mjs')).autoCleanBreadboard:autoClean;
    self.postMessage({result:optimize(project,options)});
  }
  catch(error) { self.postMessage({error:error.message}); }
});
