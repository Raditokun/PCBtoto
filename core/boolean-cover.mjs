const keyFor = (mask, bits) => (mask << 10) | bits;
const bitCount = value => {
  let count = 0;
  for (; value; value &= value - 1) count++;
  return count;
};
const pattern = (mask, bits, width) => Array.from({ length: width }, (_, i) => {
  const bit = 1 << (width - 1 - i);
  return mask & bit ? Number(Boolean(bits & bit)) : '-';
}).join('');

function primeCubes(allowed, required, control) {
  if (!required.length) return [];
  if (allowed.length === allowed.filter(Boolean).length) {
    control.prime();
    return [{ mask: 0, bits: 0 }];
  }
  const mask = allowed.length - 1;
  let round = new Map();
  for (let bits = 0; bits < allowed.length; bits++) if (allowed[bits]) round.set(keyFor(mask,bits), { mask,bits });
  const primes = [];
  while (round.size) {
    control.intermediate(round.size);
    const next = new Map(), combined = new Set();
    for (const [key, cube] of round) {
      const freeToJoin = cube.mask & ~cube.bits;
      for (let left = freeToJoin; left; left &= left - 1) {
        control.work();
        const bit = left & -left;
        const pair = keyFor(cube.mask, cube.bits | bit);
        if (!round.has(pair)) continue;
        combined.add(key);
        combined.add(pair);
        const reduced = cube.mask ^ bit;
        next.set(keyFor(reduced, cube.bits), { mask: reduced, bits: cube.bits });
        control.intermediate(round.size + next.size);
      }
    }
    for (const [key, cube] of round) {
      if (combined.has(key)) continue;
      control.prime();
      primes.push(cube);
    }
    round = next;
  }
  return primes;
}

function makeChart(cubes, required, width, control) {
  const chart = new Map(required.map(row => [row, []]));
  const primes = cubes.map(({ mask, bits }) => {
    const covered = [];
    for (const row of required) {
      control.work();
      if ((row & mask) === bits) covered.push(row);
    }
    return { pattern: pattern(mask, bits, width), literals: bitCount(mask), covered, essential: false };
  }).filter(prime => prime.covered.length).sort((a,b) => a.pattern < b.pattern ? -1 : a.pattern > b.pattern ? 1 : 0);
  for (const [index, prime] of primes.entries()) for (const row of prime.covered) {
    control.work();
    chart.get(row).push(index);
  }
  for (const choices of chart.values()) {
    if (choices.length === 1) primes[choices[0]].essential = true;
  }
  return { primes, chart };
}

const compareCost = (a,b) => a.terms - b.terms || a.literals - b.literals;
const compareCover = (a,b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

function coverChart(primes, chart, rowCount, control) {
  const chosen = [], excluded = new Set(), hits = new Uint16Array(rowCount);
  let literalCount = 0, best = { terms: Infinity, literals: Infinity }, covers = [];
  function change(index, delta) {
    const prime = primes[index];
    literalCount += delta * prime.literals;
    for (const row of prime.covered) {
      control.work();
      hits[row] += delta;
    }
  }
  for (const [index, prime] of primes.entries()) if (prime.essential) {
    chosen.push(index);
    change(index, 1);
  }
  // Each branch takes the first included option at its pivot. Later branches exclude earlier options.
  function visit() {
    control.coverNode();
    if (chosen.length > best.terms || (chosen.length === best.terms && literalCount > best.literals)) return;
    let pivot;
    for (const [row, choices] of chart) {
      control.work();
      if (hits[row]) continue;
      if (chosen.length === best.terms) return;
      const possible = [];
      for (const index of choices) {
        control.work();
        if (!excluded.has(index)) possible.push(index);
      }
      if (!possible.length) return;
      if (!pivot || possible.length < pivot.length) pivot = possible;
    }
    if (!pivot) {
      const cost = { terms: chosen.length, literals: literalCount };
      const comparison = compareCost(cost,best);
      if (comparison < 0) {
        best = cost;
        covers = [];
      }
      if (comparison <= 0) {
        covers.push(chosen.slice().sort((a,b) => a-b));
        covers.sort(compareCover);
        if (covers.length > control.coverSlots) covers.pop();
      }
      return;
    }
    for (const index of pivot) {
      chosen.push(index);
      change(index,1);
      visit();
      change(index,-1);
      chosen.pop();
      excluded.add(index);
    }
    for (const index of pivot) excluded.delete(index);
  }
  visit();
  return { covers, cost: best };
}

export function minimizeCover(values, dontCares, width, target, control) {
  const required = [], allowed = values.map((value,row) => {
    const optional = dontCares.has(row);
    if (value === target && !optional) required.push(row);
    return value === target || optional;
  });
  const { primes, chart } = makeChart(primeCubes(allowed, required, control), required, width, control);
  const { covers, cost } = coverChart(primes, chart, values.length, control);
  if (!covers.length) throw new Error('The prime implicant chart did not cover the binary function.');
  return { primes, cover: covers[0], alternatives: covers.slice(1), cost };
}
