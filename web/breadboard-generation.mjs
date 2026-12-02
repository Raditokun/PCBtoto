import { autoCleanPresets } from '../core/auto-clean-objectives.mjs';
import { catalog, smdFootprints } from '../core/catalog.mjs';
import { defaultRails } from '../core/prototyping.mjs';

export const generationBoards = ['bb170', 'bb400', 'bb830'];
export const generationModes = { none: 'Generate Only', wires: 'Optimize Wires', full: 'Full Auto Clean' };
export const generationEfforts = { quick: 'Quick', balanced: 'Balanced', deep: 'Deep' };
export const generationPhases = {
  generation: 'Generating the physical layout…', 'initial-validation': 'Checking the generated layout…',
  optimization: 'Optimizing the layout…', 'physical-validation': 'Checking physical placement…',
  'final-validation': 'Verifying connectivity and access points…'
};

export function generationSettings({ boardType, rails, mode, preset, effort }) {
  if (!generationBoards.includes(boardType)) throw new Error('Select a breadboard.');
  const railTypes = defaultRails(boardType) === 'none' ? ['none'] : ['continuous', 'split'];
  if (!railTypes.includes(rails)) throw new Error('Choose a rail configuration supported by this board.');
  if (!Object.hasOwn(generationModes, mode)) throw new Error('Choose a generation mode.');
  if (mode !== 'none' && !Object.hasOwn(autoCleanPresets, preset)) throw new Error('Choose a layout preset.');
  if (mode === 'full' && !Object.hasOwn(generationEfforts, effort)) throw new Error('Choose the Full Auto Clean effort.');
  return { boardType, rails, optimization: { mode, ...(mode !== 'none' ? { preset } : {}),
    ...(mode === 'full' ? { effort } : {}) } };
}

export const verifiedBreadboard = result => result?.valid === true && result.equivalent === true &&
  result.physicalValid === true && result.accessValid === true;

export async function sourceRevision(source) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function readBreadboardDerivation(value) {
  const mapping = (items, limit) => items && Object.getPrototypeOf(items) === Object.prototype &&
    Object.keys(items).length <= limit && Object.entries(items).every(([name, hole]) =>
      name.length > 0 && name.length <= 100 && typeof hole === 'string' && /^@B\.[A-J](?:[1-9]\d?)$|^@B\.[TB][+-](?:[1-9]\d?)$/.test(hole));
  if (!value || value.version !== 1 || typeof value.source !== 'string' || value.source.length > 5_000_000 ||
    typeof value.sourceId !== 'string' || !/^[\w-]{1,80}$/.test(value.sourceId) ||
    typeof value.sourceRevision !== 'string' || !/^[a-f\d]{64}$/.test(value.sourceRevision) ||
    !mapping(value.junctions, 2000) || !mapping(value.portHoles, 2000)) return null;
  try {
    const settings = generationSettings({ ...value.settings, ...value.settings?.optimization });
    return { version: 1, source: value.source, sourceId: value.sourceId, sourceRevision: value.sourceRevision,
      settings, junctions: value.junctions, portHoles: value.portHoles };
  } catch { return null; }
}

function footprintGuidance(type) {
  if (type === 'ground') return 'Join the return connections on a GND net in a copy of the schematic.';
  const model = Object.hasOwn(catalog, type) ? catalog[type] : null;
  if (model?.category === 'Sources') return 'In a copy of the schematic, replace the simulated source with input ports on the signal or supply net and its return.';
  if (model?.category === 'Instruments') return 'In a copy of the schematic, use probes or ports at the measurement points.';
  if (model?.category === 'Logic') return 'Choose a physical logic IC and wire its matching pins and power connections.';
  if (type === 'regulator') return 'Use the catalog 7805 part and reconnect input, ground, and output.';
  if (smdFootprints.has(model?.footprint)) return 'Use a through-hole equivalent with a supported footprint.';
  return 'Use a supported through-hole part.';
}

export function generationIssue(issue) {
  const { code, subject, type, required, available, net } = issue;
  switch (code) {
    case 'invalid-source': return subject === 'A logical source cannot use breadboard contacts' ?
      'The source already uses breadboard contacts. Open the original unseated schematic or remove the physical connections in a separate copy.' : subject;
    case 'empty-source': return 'Add at least one supported component to the logical circuit.';
    case 'physical-pcb-source': return 'The source contains a PCB layout. Generate from the logical schematic before PCB placement or routing.';
    case 'unsupported-footprint': return `${subject ?? 'A component'}${type ? ` (${type})` : ''} has no supported generation footprint. ${footprintGuidance(type)}`;
    case 'insufficient-holes': return 'The selected board has too few holes for the component leads or junctions. Choose a larger board.';
    case 'insufficient-strips': return 'The selected board has too few isolated strips for the logical nets. Choose a larger board.';
    case 'insufficient-compatible-strips': return `${required} terminal strips are required for component nets, but ${available} are available. Choose a larger board.`;
    case 'invalid-rails': return 'This rail configuration is incompatible with the selected board.';
    case 'no-legal-footprint-seat': return `${subject} has no legal seat on the selected board. Try a larger board or a compatible package.`;
    case 'unsupported-board': return 'Choose a 170-, 400-, or 830-tie-point breadboard.';
    case 'cancelled': return 'Breadboard generation cancelled.';
    default: return `${code.replaceAll('-', ' ')}${subject === undefined ? '' : ` (${subject})`}${net ? ` on ${net}` : ''}`;
  }
}

export function makeGenerationRunner(createWorker, { timeoutMs = 6500 } = {}) {
  let active;
  function cancel() {
    if (!active) return;
    const { worker, timer } = active;
    active = undefined;
    clearTimeout(timer);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
  }
  function start(request, { onPhase, done }) {
    cancel();
    let worker;
    try { worker = createWorker(); }
    catch { done(null, 'Unable to start the breadboard worker. Check that this browser supports module Web Workers.'); return; }
    const task = { worker };
    active = task;
    function finish(result, error) {
      if (task !== active) return;
      cancel();
      done(result, error);
    }
    task.timer = setTimeout(() => finish(null, 'The editor time limit was reached. Try a simpler circuit or Generate Only.'), timeoutMs);
    worker.onmessage = ({ data }) => {
      if (task !== active) return;
      if (data.phase) onPhase?.(data.phase);
      else finish(data.result, data.error);
    };
    worker.onerror = event => {
      event.preventDefault?.();
      finish(null, 'The breadboard worker could not finish. Try opening a new preview.');
    };
    worker.onmessageerror = () => finish(null, 'The breadboard worker returned unreadable data. Try again.');
    try { worker.postMessage(request); }
    catch { finish(null, 'Unable to send the circuit to the breadboard worker. Try opening a new preview.'); }
  }
  return { start, cancel };
}
