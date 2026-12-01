import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const {autoClean,normalizedNetlist}=await import(pathToFileURL(process.argv[2]).href);
globalThis.gc?.();
const memoryIdle=process.memoryUsage();
const {project,options}=JSON.parse(readFileSync(0,'utf8'));
const inputNetlist=normalizedNetlist(project);
const peakRssBeforeKiB=process.resourceUsage().maxRSS||null;
const start=performance.now();
let result,error;
try { result=autoClean(project,options); }
catch(failure) { error=failure.message; }
const durationMs=performance.now()-start;
const peakRssAfterKiB=process.resourceUsage().maxRSS||null;
const equivalent=result?normalizedNetlist(result.project)===inputNetlist:null;

process.stdout.write(JSON.stringify({
  status:error?'error':result.status??(result.changed?'improved':'unchanged'),
  reason:error??result?.reason??null,
  changed:result?.changed??false,
  equivalent,
  before:result?.before??null,
  after:result?.after??null,
  kept:result?.kept??null,
  search:result?.search??null,
  durationMs,
  idleRssKiB:memoryIdle.rss/1024,
  idleHeapKiB:memoryIdle.heapUsed/1024,
  peakRssBeforeKiB,
  peakRssAfterKiB
}));
