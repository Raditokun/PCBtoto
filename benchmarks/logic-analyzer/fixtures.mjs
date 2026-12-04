export function parity(count) {
  const lines = ['circuit "Parity chain"', 'board off', 'part P1 xor', 'port input "A1" P1.a', 'port input "A2" P1.b'];
  for (let i = 2; i < count; i++) {
    lines.push(`part P${i} xor`, `wire P${i-1}.q P${i}.a`, `port input "A${i+1}" P${i}.b`);
  }
  lines.push(`port output "Parity" P${count-1}.q`);
  return lines.join('\n');
}

export const complexQuartet = `circuit "Differences and products"
board off
part P xor
part Q xor
part AC and
part BD and
part T xor
part U and
part F or
net A P.a AC.a
net B P.b BD.a
net C Q.a AC.b
net D Q.b BD.b
wire AC.q T.a
wire BD.q T.b
wire P.q U.a
wire Q.q U.b
wire T.q F.a
wire U.q F.b
port input "A" P.a
port input "B" P.b
port input "C" Q.a
port input "D" Q.b
port output "Pairs" F.q
port output "Joint difference" U.q
`;

export const denseQuartet = `circuit "Any or either pair"
board off
part P or
part Q or
part F or
part G and
wire P.q F.a
wire Q.q F.b
wire P.q G.a
wire Q.q G.b
port input "A" P.a
port input "B" P.b
port input "C" Q.a
port input "D" Q.b
port output "Any" F.q
port output "Both pairs" G.q
`;
