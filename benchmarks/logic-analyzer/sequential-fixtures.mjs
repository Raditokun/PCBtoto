export function counterCircuit(width,{ upDown=false }={}) {
  const parts=Array.from({ length:width },(_,i) => `Q${i}`);
  const lines=['circuit "Synchronous counter"','board off',...parts.map(id => `part ${id} dff`), 'part Inv not',
    'port input "Clock" Q0.clk',`wire ${parts.at(-1)}.q Inv.a`,`wire Inv.q ${parts.at(-1)}.d`];
  for (const id of parts.slice(1)) lines.push(`wire Q0.clk ${id}.clk`);
  const carries=parts.map(id => `${id}.q`);
  if (upDown && width>1) {
    for (let i=1;i<width;i++) {
      lines.push(`part S${i} xor`,`wire Q${i}.q S${i}.a`);
      if (i>1) lines.push(`wire S1.b S${i}.b`);
      carries[i]=`S${i}.q`;
    }
    lines.push('port input "Down" S1.b');
  }
  let lastCarry=carries.at(-1);
  for (let i=width-2;i>=0;i--) {
    lines.push(`part X${i} xor`,`wire Q${i}.q X${i}.a`,`wire ${lastCarry} X${i}.b`,`wire X${i}.q Q${i}.d`);
    if (i>0) {
      lines.push(`part A${i} and`,`wire ${lastCarry} A${i}.a`,`wire ${carries[i]} A${i}.b`);
      lastCarry=`A${i}.q`;
    }
  }
  for (const id of parts) lines.push(`port output "${id}" ${id}.q`);
  return lines.join('\n');
}
