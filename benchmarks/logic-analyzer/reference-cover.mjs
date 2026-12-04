// Deliberately enumerate every ternary cube and solve the remaining truth-row set.
// This reference does not generate primes or use the production chart or verifier.
const costs = (a,b) => a.terms - b.terms || a.literals - b.literals;
const tables = new Map();

function allCubes(width) {
  if (tables.has(width)) return tables.get(width);
  const rowCount = 2 ** width, cubes = [];
  for (let id = 0; id < 3 ** width; id++) {
    const digits = Array.from({ length:width }, (_,slot) => Math.floor(id / 3 ** (width - 1 - slot)) % 3);
    let rows = 0;
    for (let row = 0; row < rowCount; row++) {
      if (digits.every((digit,slot) => digit === 2 || digit === Math.floor(row / 2 ** (width - 1 - slot)) % 2)) {
        rows |= 2 ** row;
      }
    }
    cubes.push({ rows, literals:digits.filter(digit => digit !== 2).length });
  }
  tables.set(width,cubes);
  return cubes;
}

/** Reference minimum using every valid cube, including cubes that are not prime. */
export function referenceCost(values, target, dontCares = []) {
  const width = Math.log2(values.length);
  if (width > 4 || !Number.isInteger(width)) throw new Error('The exhaustive reference accepts up to four variables.');
  let needed = 0, forbidden = 0;
  const optional = new Set(dontCares);
  for (const [row,value] of values.entries()) {
    if (optional.has(row)) continue;
    if (value === target) needed |= 2 ** row;
    else forbidden |= 2 ** row;
  }
  const cubes = allCubes(width).filter(({ rows }) => !(rows & forbidden) && (rows & needed));
  const memo = new Map([[0,{ terms:0,literals:0 }]]);
  function solve(remaining) {
    if (memo.has(remaining)) return memo.get(remaining);
    const pivot = remaining & -remaining;
    let best = { terms:Infinity,literals:Infinity };
    for (const { rows,literals } of cubes) {
      if (!(rows & pivot)) continue;
      const suffix = solve(remaining & ~rows);
      const candidate = { terms:suffix.terms + 1,literals:suffix.literals + literals };
      if (costs(candidate,best) < 0) best = candidate;
    }
    memo.set(remaining,best);
    return best;
  }
  return solve(needed);
}

export const truthValues = (size, ones) => Array.from({ length:size }, (_,row) => Number(Boolean(ones & 2 ** row)));

export function* seededFunctions(count) {
  let state = 0x6bd851f7;
  const seen = new Set();
  while (seen.size < count) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const bits = state & 0xffff;
    if (seen.has(bits)) continue;
    seen.add(bits);
    yield truthValues(16,bits);
  }
}
