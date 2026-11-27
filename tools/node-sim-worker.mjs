import { parentPort, workerData } from 'node:worker_threads';
import { simulate } from '../core/simulate.mjs';

try { parentPort.postMessage({result:simulate(workerData.project,workerData.options)}); }
catch (error) { parentPort.postMessage({error:error.message}); }
