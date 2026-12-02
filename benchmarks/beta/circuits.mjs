import { readFileSync } from 'node:fs';
import { addPart, newWire, parseCDL, toCDL } from '../../core/project.mjs';

export function betaCircuits() {
  const manifest = JSON.parse(readFileSync(new URL('./fixtures/cases.json', import.meta.url), 'utf8'));
  return manifest.map(item => ({ ...item,
    source: readFileSync(new URL(`./fixtures/${item.id}.cdl`, import.meta.url), 'utf8') }));
}

export function drivenProject(item) {
  const circuit = parseCDL(item.source, { logical: true });
  const ports = new Map(circuit.ports.filter(port => port.kind === 'input').map(port => [port.name, port.pin]));
  if (!ports.has('Return') || ports.size !== Object.keys(item.drive).length + 1) {
    throw new Error(`${item.id} must drive every input and share the Return port`);
  }
  for (const [port, drive] of Object.entries(item.drive)) {
    if (!ports.has(port) || port === 'Return') throw new Error(`Invalid input port ${port}`);
    const [value, ...events] = Array.isArray(drive) ? drive : [drive];
    const ac = typeof value === 'object';
    const source = addPart(circuit, ac ? 'ac' : 'voltage', 0, 0, ac ? value : { voltage: value });
    newWire(circuit, source.id + '.pos', ports.get(port));
    newWire(circuit, source.id + '.neg', ports.get('Return'));
    for (const [time, next] of events) circuit.stimuli.push({ time, part: source.id, property: 'voltage', value: next });
  }
  return circuit;
}

export function drivenCDL(item) {
  // Print the testbench with no coordinates so the same editor path accepts both files.
  return toCDL(drivenProject(item)).replace(/^(part \S+ \S+|junction \S+) at 0 0/gm, '$1');
}

export function measureChecks(checks, result) {
  function sample(time) {
    if (time === undefined) return result.frames[0];
    return result.frames.reduce((closest, frame) =>
      Math.abs(frame.time - time) < Math.abs(closest.time - time) ? frame : closest);
  }
  function transitions(name) {
    const changes = [];
    let high = result.frames[0].probes[name] > 2.5;
    for (const frame of result.frames.slice(1)) {
      const next = frame.probes[name] > 2.5;
      if (high !== next) changes.push({ high: next, time: frame.time });
      high = next;
    }
    return changes;
  }
  return checks.map(([kind, name, min, max, at, before]) => {
    let actual;
    switch (kind) {
      case 'probe': actual = sample(at).probes[name]; break;
      case 'current': actual = sample(at).components[name]?.current; break;
      case 'logic': actual = sample(at).digital[name]; break;
      case 'difference': actual = sample(at).probes[name] - sample(before).probes[name]; break;
      case 'magnitude':
      case 'phase': actual = result.frames[at].probes[name]?.[kind]; break;
      case 'edge': actual = result.digitalEvents?.find(event => event.pin === name && event.value === at)?.time; break;
      case 'period': {
        const rises = transitions(name).filter(event => event.high);
        if (rises.length >= 3) actual = (rises.at(-1).time - rises[0].time) / (rises.length - 1);
        break;
      }
      case 'pulse': {
        const changes = transitions(name);
        if (changes.length === 2 && changes[0].high && !changes[1].high) actual = changes[1].time - changes[0].time;
        break;
      }
      default: throw new Error(`Unknown check ${kind}`);
    }
    return { kind, name, min, max, ...(at === undefined ? {} : { at }),
      actual: actual ?? null, passed: Number.isFinite(actual) && actual >= min && actual <= max };
  });
}
