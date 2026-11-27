import { catalog, defaultProps, ledColors, wireColors } from '../core/catalog.mjs';
import { board, buildNets, definition, endpointPoint, holes } from '../core/project.mjs';
import { pcbGeometry, unrouted } from '../core/pcb.mjs';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const r = (x,y,w,h,rx,attrs) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${attrs}/>`;
const c = (x,y,size,attrs) => `<circle cx="${x}" cy="${y}" r="${size}" ${attrs}/>`;
const p = (d,attrs) => `<path d="${d}" ${attrs}/>`;
const t = (x,y,text,attrs = '') => `<text x="${x}" y="${y}" ${attrs}>${esc(text)}</text>`;
const metal = 'stroke="#aeb6c5" stroke-width="3.3" stroke-linecap="round"';
const silver = 'fill="#929cab" stroke="#bbc5d0" stroke-width=".55"';
const darkPart = 'fill="#242730" stroke="#545c6b" stroke-width="1.1"';
const mono = 'font-family="Consolas,monospace"';

function defs(id) {
  return `<defs>
    <linearGradient id="${id}-body" x2="0" y2="100%"><stop stop-color="#ffe5ae"/><stop offset=".35" stop-color="#e3bb82"/><stop offset=".78" stop-color="#c58e57"/><stop offset="1" stop-color="#e0b47b"/></linearGradient>
    <linearGradient id="${id}-cap" x2="100%" y2="0"><stop stop-color="#223c77"/><stop offset=".24" stop-color="#416eab"/><stop offset=".52" stop-color="#3861a3"/><stop offset="1" stop-color="#151f40"/></linearGradient>
    <linearGradient id="${id}-board" x2="0" y2="100%"><stop stop-color="#fbfaf3"/><stop offset=".52" stop-color="#ebe9e0"/><stop offset="1" stop-color="#e6e3d9"/></linearGradient>
    <linearGradient id="${id}-trench" x2="0" y2="100%"><stop stop-color="#aca89e"/><stop offset=".9" stop-color="#d1cec3"/></linearGradient>
    <linearGradient id="${id}-module" x2="0" y2="100%"><stop stop-color="#347b8c"/><stop offset="1" stop-color="#194955"/></linearGradient>
    <linearGradient id="${id}-pcb" x2="100%" y2="100%"><stop stop-color="#1c5248"/><stop offset="1" stop-color="#13372f"/></linearGradient>
  </defs>`;
}

const resistorBands = ['#222429','#734123','#c43832','#ed8427','#ddba2f','#3e783d','#2d6fa7','#724d9d','#797d82','#e9e9d4'];
function resistorArt(id, value, type) {
  const exponent = Math.floor(Math.log10(value)) - 1;
  const digits = Math.round(value / 10 ** exponent) % 100;
  const bands = [resistorBands[Math.floor(digits / 10)], resistorBands[digits % 10], resistorBands[exponent] ?? (exponent === -1 ? '#b99a4d' : '#bcc0c2'), '#ad8649'];
  const profile = 'M-27 -8 Q-24 -12 -18 -11 L-11 -8 H11 L18 -11 Q25 -12 27 -8 V8 Q24 12 18 11 L11 8 H-11 L-18 11 Q-24 12 -27 8Z';
  return `${p('M-38 2H38','stroke="#303645" stroke-width="4"')}${p('M-38 0H38',metal)}${p(profile,`fill="${type === 'inductor' ? '#749276' : `url(#${id}-body)`}" stroke="#8b674a" stroke-width=".8"`)}${[-16,-8,1,18].map((x, i) => r(x,-9,i === 3 ? 3 : 4,18,1,`fill="${type === 'inductor' && i === 1 ? '#92352d' : bands[i]}" opacity=".91"`)).join('')}${p('M-22 -7Q-16 -7 -10 -5H10','fill="none" stroke="#fffbe0" stroke-opacity=".38" stroke-width="1.5"')}`;
}

export function artwork(type, props, id, energized = false, model = catalog[type]) {
  if (type === 'resistor' || type === 'inductor') return resistorArt(id, props.resistance ?? 1000, type);
  if (type === 'led' || type === 'buzzer') {
    const paint = ledColors[props.color] ?? '#5b616d';
    const dome = 'M-13 4V-4c0-8 5.8-13.5 13-13.5S13-12 13-4V4Z';
    return `${energized ? c(0,-3,24,`fill="${paint}" opacity=".12"`) + c(0,-3,19,`fill="${paint}" opacity=".25"`) : ''}${p('M-9.5 4v18m19-18v18',metal)}${type === 'buzzer' ? c(0,-4,15,darkPart)+c(0,-4,3,'fill="#646a76"') : `${p(dome,`fill="${paint}" stroke="#67272f" stroke-opacity=".7"`)}${p('M-10 0v-4a10 10 0 0 1 9-10','fill="none" stroke="#fff" stroke-opacity=".41" stroke-width="2.5" stroke-linecap="round"')}${p('M7 -12q6 4 6 12v3H3','fill="#1d0719" opacity=".23"')}${r(-16,3,32,6,2,`fill="${paint}" stroke="#792e37" stroke-width=".65"`)}${p('M-13 4h23','stroke="#fff" stroke-opacity=".32"')}`}`;
  }
  if (type === 'capacitor') return `${p('M-9.5 8v15m19-15v15',metal)}${r(-14,-19,28,35,4,`fill="url(#${id}-cap)" stroke="#708bab"`)}${r(5,-18,5,33,1,'fill="#a0b1c8" opacity=".7"')}${p('M6 -7h3m-3 8h3m-3 8h3','stroke="#33435d"') }<ellipse cx="0" cy="-18" rx="13.5" ry="4" fill="#c1c8d1" stroke="#7d879a"/>${p('m-6 -19 12 2m-6-3-1 4','stroke="#818b9c" stroke-width=".8"')}${t(-4,4,'µF','font-size="8" fill="#ecf0f4" text-anchor="middle"')}`;
  if (type === 'button' || type === 'switch') {
    const slide = type === 'switch';
    const y = slide ? 34 : 25;
    return `${p(`M-19 10v${y-10}m38-${y-10}v${y-10}`,metal)}${r(-24,-12,48,30,4,'fill="#8d96a2" stroke="#46505f"')}${r(-21,-12,42,26,3,'fill="#b1b7bf" stroke="#c8cbd0" stroke-width=".7"')}${[-1,1].flatMap(x => [-1,1].map(y => c(x*17,2+y*9,2.4,'fill="#5c6471"'))).join('')}${slide ? r(-12,-4,24,12,2,'fill="#454b57"') + r(props.closed ? 0 : -11,-5,11,13,1,'fill="#222631" stroke="#737b88"') + p(props.closed ? 'M3-3v8m3-8v8' : 'M-8-3v8m3-8v8','stroke="#626977" stroke-width="1"') : c(0,1,10,`fill="${props.closed ? '#495568' : '#2c303a'}" stroke="#6b778b"`) + c(-2,-1,6,'fill="#525b6a" opacity=".63"')}`;
  }
  if (type === 'voltage' || type === 'pulse' || type === 'clock' || type === 'ac' || type === 'sensor' || ['scope','voltmeter','ammeter','multimeter'].includes(type)) {
    return `${p('M24 -17h14m-14 37h14',metal)}${r(-36,-27,70,57,5,'fill="#142332" stroke="#3b6574" stroke-width="1.2"')}${r(-36,-29,68,56,5,`fill="url(#${id}-module)" stroke="#5b9dab" stroke-width="1.1"`)}${r(-29,-20,44,28,3,'fill="#142935" stroke="#579e9e" stroke-width="1"')}${p('M-26 -5h38m-28-12v22m12-22v22','stroke="#37515b" stroke-width=".55"')}${type === 'voltage' || type === 'sensor' || type.includes('meter') ? t(-7,-2,`${props.voltage ?? (type === 'ammeter' ? 'A' : 'V')}${props.voltage !== undefined ? 'V' : ''}`,`fill="#c5f2b8" ${mono} font-size="12" text-anchor="middle"`) : p(type === 'ac' ? 'M-25 -5Q-19 -22-13 -5T-1-5 11-5' : 'M-25 0h6v-12h10V0H0v-12h10', 'fill="none" stroke="#b6ef93" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"')}${t(-28,19,type === 'voltage' ? 'DC SUPPLY' : type === 'pulse' ? 'PULSE GEN' : type === 'clock' ? 'LOGIC CLK' : type.toUpperCase().slice(0,10),`fill="#caebea" ${mono} font-size="6.5" letter-spacing=".4"`)}${c(25,-17,3.8,'fill="#df7168" stroke="#f6ada1"')}${c(25,19,3.8,'fill="#294253" stroke="#a3bac6"')}${t(25,-6,'+','fill="#e7f4ed" text-anchor="middle" font-size="8"')}${t(25,9,'−','fill="#e7f4ed" text-anchor="middle" font-size="8"')}`;
  }
  if (type === 'diode' || type === 'zener') return `${p('M-38 0H38',metal)}${r(-21,-8,42,16,6,'fill="#363742" stroke="#626573"')}${r(13,-7.5,4,15,1,'fill="#cbd0d3"')}${p('M-16-3H11','stroke="#9199a4" stroke-width="1.25" opacity=".55"')}`;
  if (type === 'potentiometer') return `${p('M-19 12v14m19-14v14m19-14v14',metal)}${r(-23,-19,46,34,4,'fill="#317ba0" stroke="#659cb2"')}${c(0,-2,14,'fill="#294c68" stroke="#9bbcc1"')}${c(0,-3,9,'fill="#acb8bf" stroke="#dbe1dd"')}${p('m-5-5 10 4','stroke="#535861" stroke-width="2"')}`;
  if (type === 'ground') return `${p('M0-15V1M-13 1h26M-8 6H8M-4 11h8','fill="none" stroke="#85b5a0" stroke-width="2.6" stroke-linecap="round"')}`;
  if (model?.category === 'Boards' && type !== 'atmega') {
    const uno = type === 'arduino';
    const w = uno ? 139 : 123;
    const h = uno ? 66 : 43;
    return `${r(-w/2,-h/2,w,h,5,`fill="url(#${id}-module)" stroke="#68a5b4"`)}${model.pins.map(pin => r(pin.x-2.3,pin.y+(pin.y<0?2:-6),4.6,4.6,1,'fill="#d1b770" stroke="#222b33"')).join('')}${r(-w/2-4,-9,18,17,2,'fill="#bac4ca" stroke="#dce0e0"')}${r(-20,-10,42,20,2,darkPart)}${Array.from({length:8},(_,i)=>r(i*4.6-17,-13,2,3,0,silver)+r(i*4.6-17,10,2,3,0,silver)).join('')}${c(w/2-7,0,2.5,'fill="#bce876"')}${t(0,uno ? 23 : 17,uno ? 'UNO R3' : type.toUpperCase(),`fill="#d0f1ed" ${mono} font-size="8" text-anchor="middle" letter-spacing=".8"`)}`;
  }
  if (type === 'oled' || type === 'lcd' || type === 'seven' || type === 'analyzer') {
    const w = type === 'lcd' ? 118 : 69;
    return `${r(-w/2,-26,w,52,5,`fill="url(#${id}-module)" stroke="#60928d"`)}${r(-w/2+6,-18,w-12,35,3,'fill="#242d3d" stroke="#45665a"')}${t(0,7,type === 'seven' ? '8.8' : type === 'analyzer' ? '0101' : type.toUpperCase(),`fill="${type === 'seven' ? '#ee7770' : '#98deaf'}" ${mono} font-size="17" text-anchor="middle"`)}${model.pins.map(pin => c(pin.x,pin.y,2.3,silver)).join('')}`;
  }
  if (['mosfet','bjt','regulator'].includes(type)) return `${p('M-19 5v19m19-19v19m19-19v19',metal)}${r(-23,-17,46,30,4,darkPart)}${type === 'bjt' ? p('M-21 -8Q0-25 21-8','fill="none" stroke="#687484"') : c(0,-13,3,'fill="#a4aab0"')}${t(0,4,({mosfet:'MOS',bjt:'NPN',regulator:'7805'})[type],`fill="#b9c4d0" ${mono} font-size="9" text-anchor="middle"`)}`;
  if (type === 'header') return `${r(-27,-9,54,18,3,darkPart)}${model.pins.map(pin => r(pin.x-4,pin.y-4,8,8,1,'fill="#b89a62" stroke="#665337"')).join('')}`;
  if (type === 'motor') return `${p('M-38 0H38',metal)}${r(-24,-18,48,36,5,'fill="#8591a1" stroke="#aeb7bf"')}${c(0,0,13,'fill="#586473" stroke="#b0bac8"')}${c(0,0,4,silver)}`;
  const wide = Math.max(29, Math.max(...model.pins.map(pin => Math.abs(pin.x))) - 10);
  const tall = Math.max(18, Math.max(...model.pins.map(pin => Math.abs(pin.y))) - 3);
  const title = ({ jk:'JK', dff:'D FF', timer:'NE555', opamp:'LM358', '74hc00':'74HC00', transformer:'XFMR', counter:'CTR 4', register:'REG 4', decoder:'2 → 4' })[type] ?? type.toUpperCase().slice(0, 11);
  return `${model.pins.map(pin => p(`M${pin.x} ${pin.y}L${pin.x * .71} ${pin.y * .71}`,metal)).join('')}${r(-wide,-tall,wide*2,tall*2,3,darkPart)}${p(`M${-wide+5} ${-tall+4}H${wide-5}`, 'stroke="#677285" opacity=".55"')}${c(-wide+7,-tall+7,2.4,'fill="#bcbec0"')}${t(0,4,title,`fill="#c7d0db" ${mono} font-size="10" text-anchor="middle" letter-spacing=".5"`)}`;
}

let artCounter = 0;
export function thumbnail(type, model = catalog[type], props = defaultProps(model), energized = false) {
  const id = `thumbnail-${++artCounter}`;
  const box = model.category === 'Boards' ? '-80 -45 160 90' : '-54 -34 108 68';
  return `<svg viewBox="${box}" aria-hidden="true">${defs(id)}${artwork(type, props, id, energized, model)}</svg>`;
}

const holesDrawing = holes.map(hole => `<g><rect x="${hole.x - 3.1}" y="${hole.y - 3.1}" width="6.2" height="6.2" rx="1.17" fill="${hole.strip.length === 2 ? '#b5aea2' : '#c0bbb1'}"/><rect x="${hole.x - 2.1}" y="${hole.y - 2.2}" width="4.2" height="4.4" rx=".45" fill="#696964"/><path d="M${hole.x-1.65} ${hole.y+1.5}h3.3" stroke="#9a998e" stroke-width=".55"/></g>`).join('');
const holeTargets = start => holes.map(hole => `<circle data-pin="${hole.id}" cx="${hole.x}" cy="${hole.y}" r="7" class="hole-hit${hole.id===start?' source':''}"><title>${hole.id.slice(1)}</title></circle>`).join('');
const boardDrawing = (() => {
  const { x,y,width,height } = board;
  const labels = Array.from({length:30},(_,i) => t(171+i*19,172,String(i+1),'text-anchor="middle"') + t(171+i*19,351,String(i+1),'text-anchor="middle"')).join('');
  return `${r(x-3,y+10,width+6,height,11,'fill="#05060a" opacity=".36"')}${r(x-1,y+5,width+2,height,9,'fill="#aba79d" stroke="#aca79a"')}${r(x,y,width,height,8,'fill="url(#scene-board)" stroke="#fffdf2" stroke-width="1.3"')}${r(x+5,y+5,width-10,height-10,5,'fill="none" stroke="#c7c5b9" stroke-width=".7"')}${r(x+7,254,width-14,11,2,'fill="url(#scene-trench)" stroke="#bebcb0" stroke-width=".8"')}${p('M132 257h636','stroke="#a39f95" stroke-width=".55"')}
    ${[134,362].map(row => `${p(`M151 ${row-6}H749`,'stroke="#b9605e" stroke-width="1.2" opacity=".9"')}${p(`M151 ${row+28}H749`,'stroke="#547ba0" stroke-width="1.2" opacity=".9"')}${t(144,row+5,'+','fill="#bd565b" text-anchor="middle" font-size="12" font-weight="bold"')}${t(752,row+5,'+','fill="#bd565b" text-anchor="middle" font-size="12" font-weight="bold"')}${t(144,row+24,'−','fill="#527ba5" text-anchor="middle" font-size="12" font-weight="bold"')}${t(752,row+24,'−','fill="#527ba5" text-anchor="middle" font-size="12" font-weight="bold"')}`).join('')}
    <g ${mono} font-size="7.1" font-weight="600" fill="#807d74">${labels}${[181,198,215,232,249,269,286,303,320,337].map((y,i)=>t(154,y+2.7,'ABCDEFGHIJ'[i],'text-anchor="middle"')+t(744,y+2.7,'ABCDEFGHIJ'[i],'text-anchor="middle"')).join('')}</g>${holesDrawing}`;
})();

const bounds = { resistor:[-31,-15,62,30], inductor:[-31,-15,62,30], led:[-20,-22,40,34], capacitor:[-20,-25,40,45], switch:[-30,-17,60,40], button:[-30,-17,60,39], pulse:[-41,-34,77,66], voltage:[-41,-34,77,66], clock:[-41,-34,77,66], ac:[-41,-34,77,66], arduino:[-75,-38,150,76], diode:[-27,-14,54,28], potentiometer:[-28,-24,56,46], ground:[-18,-15,36,30] };
function physicalPart(project, part, state) {
  const model = definition(project, part.type);
  const selected = state.selection?.kind === 'part' && state.selection.id === part.id;
  const reading = state.frame?.components?.[part.id];
  const energized = state.transport !== 'stopped' && (reading?.current ?? 0) > .001;
  const frame = bounds[part.type] ?? [-47,-30,94,60];
  const label = selected || state.labels ? `<g pointer-events="none" transform="rotate(${-part.rotation})">${r(-17,frame[1]-18,34,15,3,`fill="${selected ? '#29382a' : '#242a30'}" stroke="${selected ? '#799b45' : '#646b65'}" stroke-width=".8"`)}${t(0,frame[1]-7,part.id.length > 9 ? `${part.id.slice(0,8)}…` : part.id,`text-anchor="middle" fill="${selected ? '#ddf8ae' : '#f0eee5'}" font-size="9" font-weight="700" ${mono}`)}</g>` : '';
  return `<g class="scene-part${selected ? ' selected' : ''}" data-part="${part.id}" transform="translate(${part.x} ${part.y}) rotate(${part.rotation})"><g tabindex="0" role="button" aria-label="${esc(part.id)} ${esc(model.name)}" data-part-key="${part.id}"><title>${esc(part.id)} · ${esc(model.name)}</title>${r(...frame,5,'class="part-frame"')}${artwork(part.type,part.props,'scene',energized,model)}</g>${model.pins.map(pin => `<circle cx="${pin.x}" cy="${pin.y}" r="5.4" tabindex="0" role="button" aria-label="${esc(`${part.id} ${pin.name}`)}" class="pin-hit${state.wireStart === `${part.id}.${pin.id}` ? ' source' : ''}" data-pin="${part.id}.${pin.id}"><title>${esc(`${part.id}.${pin.id} · ${pin.name}`)}</title></circle>`).join('')}${label}</g>`;
}

function rounded(points, radius = 11) {
  if (points.length < 2) return '';
  let d = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1], now = points[i], next = points[i + 1];
    const first = Math.hypot(now.x-prev.x,now.y-prev.y);
    const second = Math.hypot(next.x-now.x,next.y-now.y);
    if (!first || !second) continue;
    const n = Math.min(first/2,second/2,radius);
    d += `L${now.x+(prev.x-now.x)*n/first},${now.y+(prev.y-now.y)*n/first}Q${now.x},${now.y} ${now.x+(next.x-now.x)*n/second},${now.y+(next.y-now.y)*n/second}`;
  }
  return `${d}L${points.at(-1).x},${points.at(-1).y}`;
}

function physicalWire(project, wire, state) {
  const a = endpointPoint(project,wire.a,state.positions);
  const b = endpointPoint(project,wire.b,state.positions);
  if (!a || !b) return '';
  const d = rounded([a,...wire.points,b]);
  const paint = wireColors[wire.color];
  const joined = [a,b].map(end => c(end.x,end.y,4.2,`fill="${paint}" stroke="#252833" stroke-width="1.2" pointer-events="none"`)).join('');
  return `<g class="wire-group${state.selection?.kind === 'wire' && state.selection.id === wire.id ? ' selected' : ''}">${p(d,'fill="none" stroke="#171a22" stroke-opacity=".65" stroke-width="6.5" stroke-linecap="round" pointer-events="none"')}${p(d,`fill="none" stroke="${paint}" stroke-width="4.3" stroke-linecap="round" pointer-events="none"`)}${p(d,'class="wire-shine" fill="none" stroke="#fff" stroke-width="1.1" opacity=".28" pointer-events="none"')}${joined}<path d="${d}" class="wire-hit" data-wire="${wire.id}" tabindex="0" role="button" aria-label="Wire ${wire.a} to ${wire.b}"><title>${wire.a} → ${wire.b}</title></path></g>`;
}

function schematicSymbol(part, model) {
  const s = 'fill="none" stroke="#ccdaee" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round"';
  const f = 'fill="#1f2b41" stroke="#b9c9df" stroke-width="1.7"';
  if (part.type === 'resistor') return p('M-38 0H-23l4-7 7 14 8-14 8 14 8-14 8 14 4-7h14',s);
  if (part.type === 'inductor') return p('M-38 0h10q0-15 8-15t8 15q0-15 8-15T4 0q0-15 8-15T20 0q0-15 8-15T36 0h2',s);
  if (part.type === 'capacitor') return p('M-9.5 23V9H9.5v14M-20 4h40M-20-4h40M-9.5 9V4M9.5 9v14','fill="none" opacity="0"') + p('M-9.5 23V0h5m9 0h5v23m-14-34V11m9-22v22',s);
  if (['diode','zener','led'].includes(part.type)) {
    const led = part.type === 'led';
    return p(led ? 'M-9.5 22V1H-7M8 1h1.5v21M-7-8l15 9-15 9Z' : 'M-38 0h26m24 0h26M-12-10 10 0-12 10Z',f) + p((led ? 'M8-9v20m-4-22 7-8m1 10 8-8m-13-1 4-1v4m5-2 4-1v4' : part.type === 'zener' ? 'M5-9h5v18h5' : 'M10-12v24'),s);
  }
  if (part.type === 'ground') return p('M0-15V1m-13 0h26m-21 5H8m-12 5h8',s);
  if (part.type === 'button' || part.type === 'switch') return p(`M-19 ${model.pins[0].y}V4h6m26 0h6v${model.pins[1].y-4}M-13 4 12 ${part.props.closed ? 4 : -12}`,s) + c(-13,4,2.5,f)+c(13,4,2.5,f);
  if (['voltage','pulse','clock','ac','sensor','scope','voltmeter','ammeter','multimeter'].includes(part.type)) return p('M18-10h10v-7h10M38 20H28v-9H18',s) + c(0,0,22,f) + (['pulse','clock'].includes(part.type) ? p('M-12 5h5V-7h8V5h9',s) : part.type === 'ac' ? p('M-13 0Q-7-15 0 0t13 0',s) : p('M-5-7H5M0-12v10m-5 9H5',s));
  const w = Math.max(20, Math.min(54,Math.max(...model.pins.map(pin=>Math.abs(pin.x)))-7));
  const h = Math.max(21,Math.max(...model.pins.map(pin=>Math.abs(pin.y)))-4);
  return model.pins.map(pin => p(`M${pin.x} ${pin.y}L${pin.x*.74} ${pin.y*.74}`,s)).join('') + r(-w,-h,w*2,h*2,3,f) + t(0,4,part.type.toUpperCase(),`text-anchor="middle" fill="#c9d9ef" font-size="10" ${mono}`);
}

function schematicDrawing(project, state) {
  const { nets, pinNet } = buildNets(project);
  const parts = project.parts.map(part => ({ ...part, ...state.positions?.[part.id] }));
  const endpoints = new Map(parts.flatMap(part => definition(project,part.type).pins.map(pin => [`${part.id}.${pin.id}`,endpointPoint(project,`${part.id}.${pin.id}`,state.positions)])));
  const rendered = [];
  const netLinks = new Map();
  for (const wire of project.wires) {
    const net = pinNet.get(wire.a).id;
    if (!netLinks.has(net)) netLinks.set(net,[]);
    netLinks.get(net).push(wire);
  }
  for (const net of nets) {
    if (net.pins.length < 2) continue;
    const wires = netLinks.get(net.id) ?? [];
    const pins = [...net.pins].sort((a,b)=>endpoints.get(a).x-endpoints.get(b).x||endpoints.get(a).y-endpoints.get(b).y);
    for (let index=1;index<pins.length;index++) {
      const a=pins[index-1],b=pins[index],first=endpoints.get(a),last=endpoints.get(b);
      const explicit = wires.find(wire => (wire.a === a && wire.b === b) || (wire.a === b && wire.b === a));
      const wire = explicit ?? (wires.length === 1 ? wires[0] : undefined);
      const color = wire ? wireColors[wire.color] : net.index === 0 ? '#73a5ed' : '#9bbc77';
      const mid = (first.x+last.x)/2;
      const path = `M${first.x} ${first.y}H${mid}V${last.y}H${last.x}`;
      rendered.push(`<g class="wire-group${wire && state.selection?.id === wire.id ? ' selected' : ''}">${p(path,`fill="none" stroke="${color}" stroke-width="1.8"`)}${c(first.x,first.y,2.9,`fill="${color}"`)}${c(last.x,last.y,2.9,`fill="${color}"`)}${wire ? p(path,`class="wire-hit" data-wire="${wire.id}" tabindex="0" aria-label="Wire ${a} to ${b}"`) : ''}</g>`);
    }
  }
  for (const part of parts) {
    const model = definition(project,part.type);
    const focused = part.id === state.selection?.id;
    rendered.push(`<g class="scene-part${focused ? ' selected' : ''}" data-part="${part.id}" tabindex="0" role="button" aria-label="${esc(part.id)} ${esc(model.name)}" transform="translate(${part.x} ${part.y}) rotate(${part.rotation})">${r(-31,-23,62,46,4,'class="part-frame"')}${schematicSymbol(part,model)}${model.pins.map(pin=>`<circle cx="${pin.x}" cy="${pin.y}" r="5.2" data-pin="${part.id}.${pin.id}" tabindex="0" class="pin-hit${state.wireStart===`${part.id}.${pin.id}`?' source':''}"><title>${esc(pin.name)}</title></circle>`).join('')}<g transform="rotate(${-part.rotation})" pointer-events="none">${t(0,-29,part.id,`fill="${focused?'#d6f4a4':'#c2d0e5'}" text-anchor="middle" font-size="10" ${mono}`)}</g></g>`);
  }
  return rendered.join('');
}

export function pcbViewport(project) {
  const scale = Math.min(585/project.pcb.width, 320/project.pcb.height);
  return { x: 450 - project.pcb.width*scale/2, y: 240 - project.pcb.height*scale/2, scale };
}

function pcbDrawing(project, state) {
  const geometry = pcbGeometry(project);
  const { x,y,scale } = pcbViewport(project);
  const list = [];
  if (state.pcb3d) {
    const centerX = geometry.width/2, centerY = geometry.height/2;
    const angle = state.orbit * Math.PI / 180;
    const iso = (x,y,z = 0) => ({ x: 450 + ((x-centerX)*Math.cos(angle)-(y-centerY)*Math.sin(angle))*scale*.9, y: 246+((x-centerX)*Math.sin(angle)+(y-centerY)*Math.cos(angle))*scale*.47-z*scale });
    const polygon = (points,color) => `<polygon points="${points.map(point=>`${point.x},${point.y}`).join(' ')}" fill="${color}" stroke="#487567" stroke-width="1"/>`;
    const edgePoints = [[0,0],[geometry.width,0],[geometry.width,geometry.height],[0,geometry.height]];
    list.push(polygon(edgePoints.map(([x,y])=>iso(x,y,-1.6)),'#25443f'));
    for (let i=0;i<4;i++) {const [a,b]=[edgePoints[i],edgePoints[(i+1)%4]];if(iso(...b).x<iso(...a).x) list.push(polygon([iso(...a),iso(...b),iso(...b,-1.6),iso(...a,-1.6)],'#43514e'));}
    list.push(polygon(edgePoints.map(([x,y])=>iso(x,y)),'#246355'));
    for (const trace of project.pcb.traces.filter(trace=>trace.layer==='front')) if (geometry.pads.has(trace.a) && geometry.pads.has(trace.b)) list.push(p(rounded([geometry.pads.get(trace.a),...trace.points,geometry.pads.get(trace.b)].map(point=>iso(point.x,point.y)),0),`fill="none" stroke="#9ac080" stroke-width="${Math.max(1,trace.width*scale*.65)}" opacity=".62"`));
    for (const hole of project.pcb.holes) {const point=iso(hole.x,hole.y);list.push(`<ellipse cx="${point.x}" cy="${point.y}" rx="${hole.diameter*scale*.45}" ry="${hole.diameter*scale*.235}" fill="#182027" stroke="#6e938a"/>`);}
    for (const item of geometry.parts.sort((a,b)=>iso(a.x,a.y).y-iso(b.x,b.y).y)) {
      for (const pad of item.pins) {const point=iso(pad.x,pad.y);list.push(`<ellipse cx="${point.x}" cy="${point.y}" rx="${Math.max(2,scale*.71)}" ry="${Math.max(1.4,scale*.4)}" fill="#d9b971" stroke="#d9c28b"/>`);}
      const center = item.pins.reduce((sum,pad)=>({x:sum.x+pad.x/item.pins.length,y:sum.y+pad.y/item.pins.length}),{x:0,y:0});
      const top=iso(center.x,center.y,1.1);
      const model = definition(project,item.part.type);
      list.push(`<g transform="translate(${top.x} ${top.y}) scale(.73 .62)">${artwork(item.part.type,item.part.props,'scene',false,model)}${t(0,-31,item.part.id,'fill="#d4eae3" font-size="10" text-anchor="middle"')}</g>`);
    }
    return list.join('');
  }
  list.push(`<g transform="translate(${x} ${y}) scale(${scale})">${r(-.5,.7,geometry.width+1,geometry.height,1.6,'fill="#0b1c20" opacity=".8"')}${r(0,0,geometry.width,geometry.height,1.2,'fill="url(#scene-pcb)" stroke="#639987" stroke-width=".18"')}`);
  for (let bx = 2.5; bx < geometry.width; bx += 2.5) for (let by = 2.5; by < geometry.height; by += 2.5) if (geometry.width*geometry.height < 12000) list.push(c(bx,by,.055,'fill="#92ba8d" opacity=".32" pointer-events="none"'));
  for (const {a,b} of unrouted(geometry,project.pcb.traces)) list.push(p(`M${a.x} ${a.y}L${b.x} ${b.y}`,'stroke="#bddde8" stroke-width=".15" opacity=".58" stroke-dasharray=".5 .37" pointer-events="none"'));
  const paint = { front:'#ef856a',back:'#6d9cf8' };
  project.pcb.traces.forEach((trace,index) => { if (!geometry.pads.has(trace.a) || !geometry.pads.has(trace.b)) return;
    const d = rounded([geometry.pads.get(trace.a),...trace.points,geometry.pads.get(trace.b)],0);
    list.push(p(d,`fill="none" stroke="${paint[trace.layer]}" stroke-width="${trace.width}" stroke-linecap="round" opacity="${trace.layer===state.pcbLayer ? '.92':'.55'}" data-trace="${index}" class="pad-hit"`));
  });
  project.pcb.holes.forEach((hole,index)=>list.push(c(hole.x,hole.y,hole.diameter/2,`fill="#182229" stroke="#8ea8a3" stroke-width=".16" data-hole="${index}" class="pad-hit"`)));
  for (const item of geometry.parts) {
    const xs = item.pins.map(pad=>pad.x);
    const ys = item.pins.map(pad=>pad.y);
    const minX = Math.min(...xs)-1.4, minY=Math.min(...ys)-1.4;
    list.push(`<g data-part="${item.part.id}" class="scene-part" tabindex="0" role="button" aria-label="${esc(`${item.part.id} ${item.footprint}`)}"><title>${esc(item.footprint)}</title>${r(minX,minY,Math.max(...xs)-minX+1.4,Math.max(...ys)-minY+1.4,.45,`fill="#6ca28719" stroke="${state.selection?.id===item.part.id?'#c5f279':'#88ad9a'}" stroke-width=".18"`)}${t(minX,minY-.4,item.part.id,`font-size="1.08" fill="#c6e2d0" ${mono} pointer-events="none"`)}${item.pins.map(pad=>`<g data-pad="${pad.name}" class="pad-hit" tabindex="0" role="button" aria-label="${pad.name} (${pad.net})"><title>${pad.name} · ${pad.net}</title>${c(pad.x,pad.y,.85,`fill="${state.wireStart===pad.name?'#e4ff9a':'#d1a960'}" stroke="#e1c684" stroke-width=".11"`)}${c(pad.x,pad.y,.4,'fill="#283a3d" pointer-events="none"')}</g>`).join('')}</g>`);
  }
  if (state.wireStart) list.push(p(wirePreviewPath(project,state),`id="active-wire-preview" fill="none" stroke="${paint[state.pcbLayer]}" stroke-width=".32" stroke-dasharray=".5 .3" pointer-events="none"`));
  list.push('</g>');
  return list.join('');
}

export function draw(project, state) {
  const parts = project.parts.map(part => ({...part,...state.positions?.[part.id]}));
  let layers;
  if (state.mode === 'pcb') layers = pcbDrawing(project,state);
  else if (state.mode === 'schematic') layers = schematicDrawing(project,state);
  else {
    const base = project.board ? boardDrawing : '';
    layers = base + project.wires.map(wire=>physicalWire(project,wire,state)).join('') + (project.board&&state.tool==='wire'?holeTargets(state.wireStart):'') + parts.map(part=>physicalPart(project,part,state)).join('');
  }
  if (state.mode !== 'pcb' && state.wireStart) layers+=p(wirePreviewPath(project,state),`id="active-wire-preview" fill="none" stroke="${wireColors[state.wireColor]}" stroke-width="3" stroke-dasharray="5 4" pointer-events="none"`);
  if (state.mode !== 'pcb' && !parts.length && (!project.board || state.mode==='schematic')) layers += t(450,245,'Drag a component here to start', 'text-anchor="middle" font-size="17" fill="#9ba7bc"');
  return `${defs('scene')}<g transform="translate(${state.transform.x} ${state.transform.y}) scale(${state.transform.scale})">${layers}</g>`;
}

export function wirePreviewPath(project,state) {
  if (!state.wireStart || !state.pointer) return '';
  if (state.mode === 'pcb') {
    const first=pcbGeometry(project).pads.get(state.wireStart);
    const {x,y,scale}=pcbViewport(project);
    return first ? rounded([first,...state.bends,{x:(state.pointer.x-x)/scale,y:(state.pointer.y-y)/scale}],0) : '';
  }
  const first=endpointPoint(project,state.wireStart,state.positions);
  return first ? rounded([first,...state.bends,state.pointer]) : '';
}
