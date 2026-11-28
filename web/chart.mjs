import { esc } from './drawing.mjs';

export function availableSignals(result) {
  const frame = result?.frames[0];
  if (!frame) return [];
  const signals = [];
  function signal(group,name,label) {
    signals.push({id:`${group}|${name}`,label,unit:'V',get:frame=>frame[group][name]});
    if(result.mode==='ac')signals.push({id:`phase|${group}|${name}`,label:`${label} · Phase`,unit:'°',get:frame=>frame[group][name]?.phase??null});
  }
  for (const name of Object.keys(frame.probes)) signal('probes',name,name);
  for (const [name, net] of Object.entries(frame.nets)) if (net !== null) signal('nets',name,`${name} · Voltage`);
  for (const [name, value] of Object.entries(frame.ports)) if (value !== null) signal('ports',name,name);
  for (const name of Object.keys(frame.components ?? {})) {
    signals.push({ id:`voltage|${name}`, label:`${name} · Voltage`, unit:'V', get:frame=>frame.components[name].voltage });
    signals.push({ id:`current|${name}`, label:`${name} · Current`, unit:'mA', get:frame=>frame.components[name].current*1000 });
  }
  const channels=Object.keys(frame.digital??{});
  if(channels.length>1)signals.push({id:'timing',label:'Digital timing diagram',channels:channels.slice(0,12)});
  for (const name of channels) signals.push({ id:`digital|${name}`, label:`${name} · Logic`, unit:'bit', get:frame=>frame.digital[name] });
  return signals;
}

const label = value => Math.abs(value) < 1e-15 ? '0' : Number(value.toPrecision(4)).toString();
const compact = value => value >= 1000 ? `${label(value/1000)}k` : label(value);

export function chart(result, signal, width, height, showCursor = false, index = 0) {
  if (!result || !signal || !result.frames.length) return '<div class="chart-empty">Run a circuit to see its signals.</div>';
  if (signal.channels) return timingChart(result,signal.channels,width,height,showCursor,index);
  if(signal.unit==='bit')return timingChart(result,[signal.id.slice('digital|'.length)],width,height,showCursor,index);
  const frames = result.frames;
  const ac = result.mode === 'ac';
  const points = frames.map(frame => {
    const value = signal.get(frame);
    return ac && typeof value !== 'number' ? value?.magnitude ?? null : value;
  });
  const w = Math.max(170, width), h = Math.max(95, height);
  const left = 38, right = w - 12, top = 13, bottom = h - 21;
  const valid = points.filter(value => Number.isFinite(value));
  const maximum = Math.max(0,...valid), minimum = Math.min(0,...valid);
  const amplitude = maximum - minimum;
  const step = amplitude ? 10 ** Math.floor(Math.log10(amplitude / 3)) : .25;
  const multiple = amplitude / (step*3);
  const tick = step * (multiple <= 1 ? 1 : multiple <= 2 ? 2 : multiple <= 2.5 ? 2.5 : multiple <= 5 ? 5 : 10);
  const low = Math.floor(minimum/tick + 1e-9) * tick;
  const high = Math.max(low+tick*2,Math.ceil(maximum/tick-1e-9)*tick);
  const start = ac ? frames[0].frequency : frames[0].time;
  const end = ac ? frames.at(-1).frequency : Math.max(frames.at(-1).time,start+(frames.length===1?1:0));
  const toX = coordinate => left+(right-left)*(ac ? Math.log(coordinate/start)/Math.log(end/start) : (coordinate-start)/(end-start));
  const toY = value => bottom-(bottom-top)*(value-low)/(high-low);
  const rows = Array.from({length:Math.min(8,Math.round((high-low)/tick)+1)},(_,i)=>low+i*tick);
  const columnCount = w < 260 ? 4 : 5;
  const columns = Array.from({length:columnCount},(_,i)=>i/(columnCount-1));
  const guides = rows.map(value=>`<line class="chart-guide" x1="${left}" x2="${right}" y1="${toY(value)}" y2="${toY(value)}"/><text class="chart-text" x="${left-5}" y="${toY(value)+3}" text-anchor="end">${esc(label(value))}</text>`).join('');
  const xAxis = columns.map(fraction=>{const x=left+fraction*(right-left);return `<line class="chart-guide" x1="${x}" x2="${x}" y1="${top}" y2="${bottom}"/><text class="chart-text" x="${x}" y="${bottom+15}" text-anchor="middle">${esc(ac?`${compact(start*(end/start)**fraction)}`:label(start+fraction*(end-start)))}</text>`;}).join('');
  let d = '';
  let previous;
  for (let i = 0; i < frames.length; i++) {
    if (i && i < frames.length-1 && frames.length > w*4 && points[i]===points[i-1] && points[i]===points[i+1]) continue;
    if (!Number.isFinite(points[i])) { previous = undefined; continue; }
    const x = toX(ac?frames[i].frequency:frames[i].time);
    const y = toY(points[i]);
    d += `${previous === undefined ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    previous = y;
  }
  if (frames.length === 1 && valid.length) d += `H${right}`;
  const fill = (d && valid.length === frames.length) ? `<path class="chart-fill" d="${d}L${right},${toY(0)}H${left}Z" fill="url(#signal-gradient)"/>` : '';
  const cursorFrame = frames[Math.max(0,Math.min(frames.length-1,index))];
  const cursor = toX(ac?cursorFrame.frequency:cursorFrame.time);
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(signal.label)} over ${ac?'frequency':'time'}" data-left="${left}" data-right="${right}"><defs><linearGradient id="signal-gradient" x2="0" y2="100%"><stop offset="0" stop-color="#b2ec68"/><stop offset="1" stop-color="#b2ec68" stop-opacity=".08"/></linearGradient></defs>${guides}${xAxis}<text x="9" y="${top+2}" class="chart-text">${signal.unit}</text><text x="${right+2}" y="${bottom+15}" class="chart-text">${ac?'':'s'}</text>${fill}<path class="chart-series" d="${d}"/>${showCursor?`<line class="chart-cursor" x1="${cursor}" x2="${cursor}" y1="${top}" y2="${bottom}"/>`:''}</svg>`;
}

function timingChart(result,channels,width,height,showCursor,index) {
  const shades=['#c3f275','#84c9f6','#ddb2fa','#f3bf77','#73dcc7','#f1a5ae'];
  const w=Math.max(180,width),h=Math.max(94,height);
  const left=75,right=w-12,top=6,bottom=h-22;
  const lane=(bottom-top)/channels.length;
  const frames=result.frames;
  const start=frames[0].time;
  const end=Math.max(frames.at(-1).time,start+(frames.length===1?1:0));
  const x=time=>left+(right-left)*(time-start)/(end-start);
  const columns=Array.from({length:5},(_,i)=>i/4).map(fraction=>{
    const tick=start+(end-start)*fraction;
    return `<line class="chart-guide" x1="${x(tick)}" x2="${x(tick)}" y1="${top}" y2="${bottom}"/><text class="chart-text" x="${x(tick)}" y="${bottom+15}" text-anchor="middle">${label(tick)}</text>`;
  });
  const lines=channels.map((channel,laneIndex)=>{
    const y=top+laneIndex*lane;
    const level=value=>y+(value===1?.23:value===0?.77:.5)*lane;
    let last=frames[0].digital[channel];
    let position=start;
    const changes=(result.digitalEvents??[]).filter(event=>event.pin===channel);
    const edges=changes.length?changes:frames.slice(1).map(frame=>({time:frame.time,value:frame.digital[channel]}));
    const color=shades[laneIndex%shades.length];
    const strokes=[];
    for(const {value,time} of [...edges,{time:end,value:null}]){
      if(value===last||time<position)continue;
      const unknown=last==='X'||last==='Z';
      strokes.push(`<path class="chart-series" style="stroke:${last==='X'?'#f0aa87':color};stroke-width:1.45${unknown?';stroke-dasharray:4 2':''}" d="M${x(position)} ${level(last)}H${x(time)}${value!==null?`V${level(value)}`:''}"/>`);
      if(unknown&&x(time)-x(position)>15)strokes.push(`<text class="chart-text" x="${x(position)+4}" y="${level(last)-3}">${last}</text>`);
      last=value;position=time;
    }
    return `<line class="chart-guide" x1="${left}" x2="${right}" y1="${y+lane}" y2="${y+lane}"/><text class="chart-text" x="${left-5}" y="${y+lane*.5+2}" style="font-size:${Math.min(10,lane*.75)}px" text-anchor="end">${esc(channel.length>12?`${channel.slice(0,11)}…`:channel)}</text>${strokes.join('')}`;
  });
  const cursor=x(frames[index]?.time??0);
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Digital timing diagram" data-left="${left}" data-right="${right}">${columns.join('')}${lines.join('')}${showCursor?`<line class="chart-cursor" x1="${cursor}" x2="${cursor}" y1="${top}" y2="${bottom}"/>`:''}</svg>`;
}
