import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { betaCircuits, drivenCDL, measureChecks } from '../benchmarks/beta/circuits.mjs';
import { betaBrowser } from './beta-browser-checks.mjs';

const [browsePath, url, output, only] = process.argv.slice(2);
if (!output) throw new Error('Usage: node tools/beta-browser-replay.mjs <browse executable> <disposable localhost URL> <report.json> [case]');
const target = new URL(url);
if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port) throw new Error('Use a disposable localhost origin');
const root = fileURLToPath(new URL('../', import.meta.url));
const browse = resolve(browsePath);
const command = (...args) => execFileSync(browse, args, { cwd: root, encoding: 'utf8', timeout: 95_000, maxBuffer: 4_000_000 }).trim();
const local = join(root, '.ohmwork');
mkdirSync(local, { recursive: true });
const temp = mkdtempSync(join(local, 'beta-browser-'));
function evaluate(request) {
  const script = join(temp, 'test.js');
  const raw = join(temp, 'response.json');
  writeFileSync(script, `return JSON.stringify(await (${betaBrowser})(${JSON.stringify(request)}, ${measureChecks}));`);
  command('eval', script, '--out', raw, '--raw');
  return JSON.parse(readFileSync(raw, 'utf8'));
}
const wanted = new Set(['Timestamp', 'TaskDuration', 'ScriptDuration', 'JSHeapUsedSize', 'JSEventListeners',
  'Nodes', 'WorkerGlobalScopes', 'DetachedScriptStates']);
function renderer(stage) {
  const { metrics } = JSON.parse(command('cdp', 'Performance.getMetrics'));
  return { stage, ...Object.fromEntries(metrics.filter(metric => wanted.has(metric.name)).map(({ name, value }) => [name, value])) };
}
function start() {
  command('goto', target.href);
  command('viewport', '1600x960');
  command('cdp', 'Performance.enable');
}

const cases = betaCircuits().map((item, index) => ({ id: item.id, source: item.source, testbench: drivenCDL(item),
  analysis: item.analysis, checks: item.checks, boardType: 'bb830', rails: index % 2 ? 'split' : 'continuous',
  mode: ['none', 'wires', 'full'][index % 3] }));
try {
  command('stop');
  start();
  const browser = command('js', 'navigator.userAgent');
  const samples = [renderer('idle-start')];
  command('js', 'await new Promise(resolve => setTimeout(resolve,1000))');
  samples.push(renderer('idle-end'));
  const creation = evaluate({ action: 'create', source: cases[0].source });
  const runs = [], workloads = [], simulationProfiles = [];
  let portable;
  const selected = only ? cases.filter(item => item.id === only) : cases;
  if (!selected.length) throw new Error(`Unknown Beta case ${only}`);
  for (const item of selected) {
    const { transfer, ...run } = evaluate({
      items: [only ? { ...item, mode: 'full' } : item], profile: Boolean(only)
    });
    runs.push(run);
    if (transfer) portable = transfer;
    console.log(`Editor replay ${runs.length}/${selected.length} · ${item.id}`);
  }
  if (!only) {
    for (const id of ['divider', 'dual-oscillator']) {
      const item = cases.find(candidate => candidate.id === id);
      evaluate({ action: 'simulation-load', item });
      const before = renderer(`${id}-simulation-before`);
      const result = evaluate({ action: 'simulation-run', item });
      const after = renderer(`${id}-simulation-after`);
      simulationProfiles.push({ id, before, result, after });
    }
    for (const id of ['divider', 'latched-indicator']) {
      const item = cases.find(candidate => candidate.id === id);
      samples.push(renderer(`${id}-before`));
      const { transfer, ...workload } = evaluate({ items: [{ ...item, mode: 'full' }], profile: true });
      workloads.push(workload);
      samples.push(renderer(`${id}-after`));
      command('js', 'await new Promise(resolve => setTimeout(resolve, 1000))');
      samples.push(renderer(`${id}-idle-after`));
    }
  }
  const consoleErrors = command('console', '--errors');
  let transfer;
  if (portable) {
    // The headless browser uses a disposable Chromium context. Restart it to verify an empty store on the same origin.
    command('stop');
    start();
    transfer = evaluate({ action: 'transfer', ...portable });
    command('reload');
    transfer.reloaded = evaluate({ action: 'reloaded' });
  }
  mkdirSync(dirname(resolve(output)), { recursive: true });
  writeFileSync(output, JSON.stringify({ browser, creation, runs, workloads, simulationProfiles,
    renderer: samples, consoleErrors, transfer }, null, 2) + '\n');
} finally {
  for (const file of ['test.js', 'response.json']) rmSync(join(temp, file), { force: true });
  rmdirSync(temp);
}
