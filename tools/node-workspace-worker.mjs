import { parentPort, workerData } from 'node:worker_threads';
import { bom, spice } from '../core/exports.mjs';
import { toKiCad } from '../core/kicad.mjs';
import { readProject, toCDL, validateProject } from '../core/project.mjs';
import { simulate } from '../core/simulate.mjs';

const exports = { cdl:toCDL, bom, spice, kicad:toKiCad };

function requestData(body) {
  let data;
  try { data = JSON.parse(body); }
  catch { throw new Error('Invalid JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a JSON object');
  return data;
}

function submitted(data,fallback) {
  if (typeof data.source === 'string') return readProject(data.source);
  if (Object.hasOwn(data,'project') || fallback === undefined) return validateProject(data.project);
  if (Object.hasOwn(data,'source')) throw new Error('Expected CDL source text');
  return fallback;
}

function processRequest({action,body,published}) {
  const data = requestData(body);
  switch (action) {
    case 'publish': return {project:submitted(data),revision:data.revision};
    case 'propose': {
      if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 160) throw new Error('Provide a proposal title of at most 160 characters');
      return {project:submitted(data),revision:data.revision,title:data.title.trim()};
    }
    case 'resolve': return {id:data.id,accept:data.accept===true};
    case 'validate': {
      const project = submitted(data);
      return {project,source:toCDL(project)};
    }
    case 'simulate': return simulate(submitted(data,published),data.options ?? {});
    case 'export': {
      if (typeof data.format !== 'string' || !Object.hasOwn(exports,data.format)) throw new Error('Choose cdl, bom, spice or kicad');
      return {content:exports[data.format](submitted(data,published))};
    }
    default: throw new Error('Unknown workspace operation');
  }
}

try { parentPort.postMessage({result:processRequest(workerData)}); }
catch (error) { parentPort.postMessage({error:error.message}); }
