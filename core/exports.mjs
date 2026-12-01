import { buildNets, definition, validateProject } from './project.mjs';

function cell(value) {
  let text = String(value ?? '');
  if (typeof value === 'string' && (/^[\t\r\n]/.test(text) || /^[\s\u0000-\u001f\u007f-\u009f]*[=+\-@＝＋－＠]/u.test(text))) {
    text = `'${text}`;
  }
  return `"${text.replaceAll('"', '""')}"`;
}
const csv = rows => `${rows.map(row => row.map(cell).join(',')).join('\n')}\n`;

export function bom(input) {
  const project = validateProject(input);
  return csv([['Reference','Component','Value / configuration','Footprint','Model'], ...project.parts.filter(part => part.type !== 'ground').map(part => {
    const model = definition(project, part.type);
    return [part.id, model.name, Object.entries(part.props).map(([key, value]) => `${key}=${value}${model.props[key].unit ? ` ${model.props[key].unit}` : ''}`).join('; '), project.pcb.placement[part.id]?.footprint ?? model.footprint, model.model];
  })]);
}

export function resultsCSV(result) {
  const fields = Object.entries(result.mode === 'ac' ? { nets: 'V', probes: 'V', ports: 'V' } : { nets: 'V', probes: 'V', ports: 'V', digital: 'bit' });
  const entries = fields.flatMap(([group, unit]) => Object.keys(result.frames[0]?.[group] ?? {}).flatMap(name => result.mode === 'ac'
    ? [[`${group}.${name}.magnitude (${unit})`, frame => frame[group][name]?.magnitude], [`${group}.${name}.phase (deg)`, frame => frame[group][name]?.phase]]
    : [[`${group}.${name} (${unit})`, frame => frame[group][name]]]));
  for (const name of Object.keys(result.frames[0]?.components ?? {})) {
    for (const [key, unit] of [['voltage','V'],['current','A'],['power','W']]) entries.push([`${name}.${key} (${unit})`, frame => frame.components[name][key]]);
    for (const pin of Object.keys(result.frames[0].components[name].logic)) entries.push([`${name}.${pin} (bit)`, frame => frame.components[name].logic[pin]]);
  }
  const coordinate = result.mode === 'ac' ? 'frequency' : 'time';
  return csv([[`${coordinate} (${coordinate === 'time' ? 's' : 'Hz'})`, ...entries.map(([name]) => name)], ...result.frames.map(frame => [frame[coordinate], ...entries.map(([, get]) => get(frame))])]);
}

export function spice(input) {
  const project = validateProject(input);
  const { pinNet } = buildNets(project);
  const rows = [project.name.replaceAll(/\r?\n/g, ' '), '* Ohmwork SPICE netlist. Unsupported models are listed below.'];
  const models = new Map();
  const mapping = Object.fromEntries(project.parts.map(part => [part.id, part.id.replaceAll('-', '_')]));
  for (const part of project.parts) {
    const model=definition(project,part.type);
    const type=model.primitive??part.type,p=part.props;
    const id = mapping[part.id];
    const nodes = (...pins) => pins.map(pin => { const n = pinNet.get(`${part.id}.${pin}`).index; return n === 0 ? '0' : `N${n}`; }).join(' ');
    if(model.analog?.spice) {
      const device=model.analog.spice;
      const isDiode=device.type==='D';
      rows.push(`${isDiode?'D':'Q'}_${id} ${isDiode?nodes('anode','cathode'):nodes('c','b','e')} MODEL_${id}`);
      models.set(id,`.model MODEL_${id} ${device.type}(IS=${device.is} N=${device.n}${isDiode?` RS=${device.rs}`:` BF=${p.gain}`})`);
    } else if (type === 'resistor') rows.push(`R_${id} ${nodes('p1','p2')} ${p.resistance}`);
    else if (type === 'capacitor') rows.push(`C_${id} ${nodes('p1','p2')} ${p.capacitance}u`);
    else if (type === 'inductor') rows.push(`L_${id} ${nodes('p1','p2')} ${p.inductance}m`);
    else if (type === 'potentiometer') rows.push(`R_${id}_A ${nodes('a','w')} ${Math.max(0.01, p.resistance * p.position)}`, `R_${id}_B ${nodes('w','b')} ${Math.max(0.01, p.resistance * (1 - p.position))}`);
    else if (type === 'voltage' || type === 'sensor') rows.push(`V_${id} ${nodes('pos','neg')} DC ${p.voltage}`);
    else if (type === 'pulse' || type === 'clock') rows.push(`V_${id} ${nodes('pos','neg')} PULSE(0 ${p.voltage} 0 1n 1n ${p.duty / p.frequency} ${1 / p.frequency})`);
    else if (type === 'ac') rows.push(`V_${id} ${nodes('pos','neg')} DC ${p.offset} AC ${p.amplitude} SIN(${p.offset} ${p.amplitude} ${p.frequency})`);
    else if (['led','diode','zener'].includes(type)) {
      rows.push(`D_${id} ${nodes('anode','cathode')} MODEL_${id}`);
      const param = type === 'led' ? `IS=1e-19 N=${({ red: 2, amber: 2.2, green: 2.3, blue: 3.1, white: 3.3 })[p.color]} RS=9` : `IS=1e-12 N=${Math.max(0.1, p.forward / 0.65)} RS=3${type === 'zener' ? ` BV=${p.breakdown} IBV=1m` : ''}`;
      models.set(id, `.model MODEL_${id} D(${param})`);
    } else if (type === 'switch' || type === 'button') rows.push(`R_${id} ${nodes('p1','p2')} ${p.closed ? '0.04' : '1e10'}`);
    else if (['ammeter','multimeter'].includes(type) && p.mode !== 'voltage') rows.push(`R_${id} ${nodes('pos','neg')} 0.01`);
    else if (type === 'motor') rows.push(`R_${id} ${nodes('p1','p2')} ${p.resistance}`);
    else if (definition(project, type).model === 'resistive') rows.push(`R_${id} ${nodes(...definition(project, type).pins.map(pin => pin.id))} ${p.resistance}`);
    else if (type !== 'ground') rows.push(`* ${part.id} (${type}) omitted from SPICE model.`);
  }
  rows.push(...models.values(), `.tran ${project.simulation.step} ${project.simulation.duration}`, '.end', '');
  return rows.join('\n');
}

export function projectDiff(base, next) {
  function diff(a, b) {
    const prior = new Map(a.map(item => [item.id, item]));
    const after = new Map(b.map(item => [item.id, item]));
    return { added: b.filter(item => !prior.has(item.id)), removed: a.filter(item => !after.has(item.id)), changed: b.filter(item => prior.has(item.id) && JSON.stringify(prior.get(item.id)) !== JSON.stringify(item)) };
  }
  return { parts: diff(base.parts, next.parts), wires: diff(base.wires, next.wires), settings: ['name','board','boards','junctions','labels','groups','probes','ports','simulation','assertions','stimuli','schematic','schematicRoutes','pcb','files','custom'].filter(key => JSON.stringify(base[key]) !== JSON.stringify(next[key])) };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1;
  return i;
});

export function zipFiles(files) {
  const encoder = new TextEncoder();
  const locals = [];
  const central = [];
  let offset = 0;
  let centralSize = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = encoder.encode(path);
    const data = typeof content === 'string' ? encoder.encode(content) : content;
    const crc = (data.reduce((value, byte) => (value >>> 8) ^ crcTable[(value ^ byte) & 255], 0xffffffff) ^ 0xffffffff) >>> 0;
    const local = new Uint8Array(30 + name.length);
    const header = new DataView(local.buffer);
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x800, true);
    header.setUint16(12, 0x21, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, name.length, true);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const index = new DataView(entry.buffer);
    index.setUint32(0, 0x02014b50, true);
    index.setUint16(4, 20, true);
    index.setUint16(6, 20, true);
    index.setUint16(8, 0x800, true);
    index.setUint16(14, 0x21, true);
    index.setUint32(16, crc, true);
    index.setUint32(20, data.length, true);
    index.setUint32(24, data.length, true);
    index.setUint16(28, name.length, true);
    index.setUint32(42, offset, true);
    entry.set(name, 46);
    locals.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
    centralSize += entry.length;
  }
  const end = new Uint8Array(22);
  const footer = new DataView(end.buffer);
  footer.setUint32(0, 0x06054b50, true);
  footer.setUint16(8, central.length, true);
  footer.setUint16(10, central.length, true);
  footer.setUint32(12, centralSize, true);
  footer.setUint32(16, offset, true);
  const zip = new Uint8Array(offset + centralSize + end.length);
  let cursor = 0;
  for (const block of [...locals, ...central, end]) { zip.set(block, cursor); cursor += block.length; }
  return zip;
}
