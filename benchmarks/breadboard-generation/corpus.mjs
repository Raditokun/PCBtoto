import { inspectPhysicalPlacement } from '../../core/physical-placement.mjs';
import { definition, emptyProject, newWire } from '../../core/project.mjs';
import { boardIndex, defaultRails, rotatePoint } from '../../core/prototyping.mjs';
import { mappingCases, mappingReferences } from '../breadboard-mapping/corpus.mjs';

const basicIds = new Set(['led-resistor', 'voltage-divider', 'rc-low-pass', 'diode-rectifier', 'lc-filter']);
const seeds = [1931, 20261128];
const boardTypes = ['bb170', 'bb400', 'bb830'];

function shuffled(items, seed) {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const other = seed % (index + 1);
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

export function atHole(project, part, seat, rotation) {
  const hole = boardIndex(project).points.get(seat);
  const pin = definition(project, part.type).pins[0];
  const offset = rotatePoint(pin.x, pin.y, rotation);
  return { ...part, x: hole.x - offset.x, y: hole.y - offset.y, rotation };
}

export function adaptReference(candidate, boardType) {
  const current = candidate.boards[0];
  if (current.type === boardType) return candidate;
  const layout = { ...candidate, boards: [{ ...current, type: boardType, rails: defaultRails(boardType) }] };
  const physical = inspectPhysicalPlacement(candidate);
  layout.parts = candidate.parts.map(part => atHole(layout, part, physical.parts.get(part.id).pins[0].hole.id, part.rotation));
  return layout;
}

function indexedReference(id, boardType, count, seed, pattern) {
  const source = { ...emptyProject(id), board: false };
  const reference = { ...emptyProject(id), board: false, boards: [
    { id: 'B', type: boardType, x: 0, y: 0, rotation: 0, rails: defaultRails(boardType), cuts: [] }
  ] };
  const [board] = boardIndex(reference).layouts;
  const possible = [];
  for (let column = 1; column <= board.columns - 3; column += 6) {
    for (const rows of ['ACE', 'FHJ']) for (const [lane, row] of [...rows].entries()) {
      if (column + lane + 3 <= board.columns) possible.push(`@B.${row}${column + lane}`);
    }
  }
  const seats = seed ? shuffled(possible, seed).slice(0, count) : possible.slice(0, count);
  if (seats.length !== count) throw new Error('Insufficient test fixture seats for ' + id);
  const topology = new Map();
  function link(net, pin) {
    if (!topology.has(net)) topology.set(net, []);
    topology.get(net).push(pin);
  }
  for (const [index, seat] of seats.entries()) {
    const id = `R${String(index + 1).padStart(2, '0')}`;
    const part = { id, type: 'resistor_025w', props: { resistance: 220 + 10 * index } };
    source.parts.push(part);
    reference.parts.push(atHole(reference, part, seat, 0));
    if (pattern === 'isolated') continue;
    const keys = pattern === 'parallel' ? ['VCC', 'GND'] : pattern === 'series' ? [`STEP_${index}`, `STEP_${index + 1}`] :
      [`BLOCK_${Math.floor(index / 5)}_${index % 5}`, `BLOCK_${Math.floor(index / 5)}_${index % 5 + 1}`];
    link(keys[0], `${id}.p1`);
    link(keys[1], `${id}.p2`);
  }
  const model = inspectPhysicalPlacement(reference);
  const used = new Set(model.occupants.keys());
  const blocked = [...model.parts.values()].map(part => part.body);
  const sockets = new Map([...model.boards.get('B').strips].map(([id, strip]) => [
    id, strip.holes.filter(hole => !used.has(hole.id) && !blocked.some(body =>
      body.left < hole.x && body.right > hole.x && body.top < hole.y && body.bottom > hole.y))
  ]));
  function available(strip) {
    const pad = sockets.get(strip).shift();
    if (!pad) throw new Error('Test fixture has no jumper socket for ' + strip);
    return pad.id;
  }
  for (const [net, endpoints] of topology) {
    for (const project of [source, reference]) project.labels.push({ name: net, pin: endpoints[0] });
    for (const endpoint of endpoints.slice(1)) newWire(source, endpoints[0], endpoint);
    const strips = [...new Set(endpoints.map(pin => model.holes.get(model.topology.touching.get(pin)).strip))];
    for (let i = 1; i < strips.length; i++) newWire(reference, available(strips[i - 1]), available(strips[i]));
  }
  if (seed) {
    source.parts = shuffled(source.parts, seed ^ 0x1421);
    source.wires = shuffled(source.wires, seed ^ 0x2431);
    source.labels = shuffled(source.labels, seed ^ 0x3541);
  }
  return { id, source, reference, options: { boardType }, knownFeasible: true, ...(seed ? { seed } : {}) };
}

export function generationCases() {
  const cases = [];
  const references = mappingReferences();
  for (const { id, source, candidate, options: referenceOptions } of references) {
    const original = candidate.boards[0].type;
    const sizes = basicIds.has(id) ? boardTypes : id === 'repeated-leds' ? ['bb400', 'bb830'] :
      id === 'split-rails-and-isolated-supplies' ? ['bb830'] : [];
    for (const boardType of sizes) cases.push({ id: `${id}/${boardType}`, source,
      reference: adaptReference(candidate, boardType), referenceOptions, options: { boardType }, knownFeasible: true });
    if (id === 'repeated-leds') {
      for (const seed of seeds) {
        const shuffledSource = { ...source, parts: shuffled(source.parts, seed), wires: shuffled(source.wires, seed ^ 33),
          labels: shuffled(source.labels, seed ^ 66) };
        cases.push({ id: `${id}/${original}/${seed}`, source: shuffledSource, reference: candidate, referenceOptions,
          options: { boardType: original }, knownFeasible: true, seed });
      }
    }
  }
  for (const boardType of boardTypes) {
    const single = indexedReference(`single-resistor/${boardType}`, boardType, 1, 0, 'isolated');
    single.source = 'circuit "Single resistor"\npart R01 resistor_025w resistance=220';
    cases.push(single);
  }
  cases.push(indexedReference('series/bb170', 'bb170', 6, 0, 'series'));
  cases.push(indexedReference('parallel/bb400', 'bb400', 10, 0, 'parallel'));
  cases.push(indexedReference('isolated-dense/bb170', 'bb170', 16, 0, 'isolated'));
  for (const [boardType, count] of [['bb170', 12], ['bb400', 24], ['bb830', 40]]) {
    for (const seed of seeds) cases.push(indexedReference(`seeded-blocks/${boardType}/${seed}`, boardType, count, seed, 'blocks'));
  }

  function negative(id, source, boardType, expected, issue) {
    cases.push({ id, source, options: { boardType }, expected, issue });
  }
  const failures = mappingCases();
  negative('unsupported-smd', failures.find(item => item.id === 'unsupported-smd').source, 'bb170', 'unsupported', 'unsupported-footprint');
  negative('unsupported-multi-pin', references.find(item => item.id === 'npn-switch').source, 'bb400', 'unsupported', 'unsupported-footprint');
  negative('insufficient-holes', failures.find(item => item.id === 'too-large-for-bb170').source, 'bb170', 'infeasible', 'insufficient-holes');
  const independent = { ...emptyProject('Independent leads'), board: false,
    parts: Array.from({ length: 31 }, (_, i) => ({ id: 'R' + i, type: 'resistor' })) };
  negative('insufficient-terminal-strips', independent, 'bb400', 'infeasible', 'insufficient-compatible-strips');
  negative('invalid-source', 'circuit "Invalid"\nwire R.p1 R.p2', 'bb170', 'invalid-source', 'invalid-source');
  const repeat = cases.find(item => item.id === 'repeated-leds/bb400');
  for (const [id, overrides, expected, issue] of [
    ['zero-backtracks', { limits: { backtracks: 0 } }, 'search-budget-exhausted', 'work-limit'],
    ['candidate-budget', { limits: { candidateChecks: 8 } }, 'search-budget-exhausted', 'work-limit'],
    ['zero-jumper-budget', { limits: { jumperAttempts: 0 } }, 'search-budget-exhausted', 'work-limit'],
    ['zero-time-budget', { limits: { maxTimeMs: 0 } }, 'search-budget-exhausted', 'time-limit'],
    ['cancel-during-placement', { cancelAfter: 100 }, 'cancelled', 'cancelled']
  ]) cases.push({ ...repeat, id, expected, issue, control: true, options: { ...repeat.options, ...overrides } });

  return cases;
}
