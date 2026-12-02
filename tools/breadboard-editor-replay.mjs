import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generationCasesV42 } from '../benchmarks/breadboard-generation/corpus-v42.mjs';
import { toCDL, validateProject } from '../core/project.mjs';
import { templates } from '../core/templates.mjs';
import { breadboardEditorBrowserTest } from './breadboard-editor-browser.mjs';

const [browse, url, output, screenshotDir] = process.argv.slice(2);
if (!browse || !url || !output) {
  console.error('Usage: node tools/breadboard-editor-replay.mjs <browse executable> <disposable localhost URL> <report.json> [screenshot folder]');
  process.exit(1);
}
const target = new URL(url);
if (target.hostname !== '127.0.0.1' || !target.port) throw new Error('Use a dedicated localhost port with a disposable project library.');
const cases = generationCasesV42();
function fixture(id, positionless = false) {
  const { source } = cases.find(item => item.id === id);
  if (typeof source === 'string') return source;
  const circuit = validateProject({ ...source,
    parts:source.parts.map((part, index) => ({ x:90 + index%8*95,y:120 + Math.floor(index/8)*60,...part })),
    junctions:source.junctions.map((junction,index) => ({ x:140 + index*105,y:210,...junction })) });
  const code = toCDL(circuit);
  return positionless ? code.replace(/^(part \S+ \S+|junction \S+) at -?[\d.]+ -?[\d.]+/gm, '$1') : code;
}
const fixtures = {
  divider:fixture('voltage-divider/bb170'), rc:fixture('rc-low-pass/bb400',true),
  transistor:fixture('npn-switch/bb400',true), switch:fixture('pushbutton/bb170',true),
  timer:fixture('ne555-timer/bb830',true), counter:fixture('counter-leds/bb400',true),
  ics:fixture('interconnected-ics/bb830',true), mapped:fixture('timer-shift-split/bb830',true), mappedSchematic:fixture('timer-shift-split/bb830'),
  capacity:fixture('insufficient-terminal-strips',true), unsupported:fixture('unsupported-smd',true),
  limited:fixture('candidate-budget',true), large:fixture('seeded-blocks/bb830/20261128',true),
  simulationRC:templates.rc.source,
  regulator:readFileSync(new URL('../benchmarks/breadboard-generation/fixtures/7805-supply.cdl', import.meta.url), 'utf8'),
  tap:'circuit "Protected tap"\npart R resistor resistance=10k\njunction Tap\nwire R.p1 &Tap\nport output "Tap" &Tap'
};
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const local = join(root,'.ohmwork');
mkdirSync(local,{ recursive:true });
const temp = mkdtempSync(join(local,'v44-browser-'));
const command = (...args) => execFileSync(browse, args, { cwd:root,encoding:'utf8',timeout:90_000,maxBuffer:4_000_000 });
const chain = commands => execFileSync(browse,['chain'],{ cwd:root,encoding:'utf8',input:JSON.stringify(commands),timeout:60_000 });
function evaluate(code) {
  const script = join(temp,'editor.js');
  const raw = join(temp,'result.json');
  writeFileSync(script, `return await ${code};`);
  command('eval',script,'--out',raw,'--raw');
  return JSON.parse(readFileSync(raw,'utf8'));
}
const runBrowser = view => evaluate(`(${breadboardEditorBrowserTest.toString()})(${JSON.stringify(fixtures)}, ${JSON.stringify(view)})`);

function measureRenderer() {
  runBrowser('memory');
  const read = ['cdp','Performance.getMetrics'];
  const stages = ['idle','active-early','active-later','preview','closed'];
  const values = chain([
    ['cdp','Performance.enable'], read,
    ['js','return await window.openMeasuredGeneration()'],
    ['js',`document.querySelector('form[data-form="generate-breadboard"] [type=submit]').click()`],
    ['js','await new Promise(resolve => setTimeout(resolve,50))'], read,
    ['js','await new Promise(resolve => setTimeout(resolve,95))'], read,
    ['wait','.generation-preview'], read,
    ['click','.generation-preview [data-action="close-dialog"]'],
    ['js','await new Promise(resolve => setTimeout(resolve,250))'], read,
    ['cdp','Performance.disable']
  ]).split(/^\[[\w-]+\] /m).filter(text => text.startsWith('{\n  "metrics":')).map(text => JSON.parse(text));
  const wanted = ['JSHeapUsedSize','JSHeapTotalSize','JSEventListeners','Nodes','WorkerGlobalScopes','DetachedScriptStates'];
  if (values.length !== stages.length) throw new Error(`Missing CDP memory samples: ${JSON.stringify(values)}`);
  return Object.fromEntries(values.map((item,index) => [stages[index],Object.fromEntries(
    item.metrics.filter(metric => wanted.includes(metric.name)).map(({ name,value }) => [name,value]))]));
}

try {
  command('goto',target.href);
  command('viewport','1600x960');
  const lifecycle = runBrowser('');
  command('reload');
  const reopened = evaluate(`(async()=>{
    for(let i=0;i<100;i++) { if(document.querySelector('#breadboard-verification')?.textContent.includes('Verified against source snapshot')) break; await new Promise(r=>setTimeout(r,30)); }
    const record=JSON.parse(localStorage.getItem('ohmwork.project-library.v1'));
    const item=record.records[record.active];
    return JSON.stringify({status:document.querySelector('#breadboard-verification').textContent, ports:item.breadboardDerivation?.portHoles,junctions:item.breadboardDerivation?.junctions});
  })()`);
  if (!reopened.status.includes('Verified against source snapshot') || !reopened.ports || !reopened.junctions) {
    throw new Error(`Failed to verify the derived project after reload: ${JSON.stringify(reopened)}`);
  }
  const rendererMemory = measureRenderer();
  mkdirSync(dirname(resolve(output)),{recursive:true});
  writeFileSync(output,JSON.stringify({ ...lifecycle, reopened, rendererMemory },null,2)+'\n');
  if (screenshotDir) {
    mkdirSync(screenshotDir,{recursive:true});
    for (const view of ['settings','preview','applied']) {
      command('reload');
      runBrowser(view);
      command('screenshot','--viewport',resolve(screenshotDir,`breadboard-v44-${view}.png`));
    }
  }
  console.log(`Browser checks passed. Report saved to ${resolve(output)}`);
} finally {
  for (const file of readdirSync(temp)) unlinkSync(join(temp,file));
  rmdirSync(temp);
}
