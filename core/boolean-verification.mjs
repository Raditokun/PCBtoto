const exact = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const binary = value => value === 0 || value === 1;
const noop = () => {};

export function evaluateBooleanTerms(form,terms,bits,work=noop) {
  const value = ({ variable,negated }) => Boolean(bits[variable]) !== negated;
  const matches = term => {
    work();
    return form === 'sop' ? term.every(value) : term.some(value);
  };
  return Number(form === 'sop' ? terms.some(matches) : terms.every(matches));
}

const textLabel = label => /^[A-Za-z_]\w*(?:[.-][\w-]+)*$/.test(label) &&
  !['AND','OR','NOT','XOR'].includes(label) ? label : JSON.stringify(label);
const escapes = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '#': '\\#', '$': '\\$', '%': '\\%',
  '&': '\\&', '_': '\\_', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}'
};
const latexLabel = label => '\\text{' + label.replace(/[\\{}#$%&_~^]/g, token => escapes[token]).replace(/\s+/g, ' ') + '}';

export function formatTerm(literals, variables, form) {
  const sop = form === 'sop';
  if (!literals.length) return { text: sop ? '1' : '0', latex: sop ? '1' : '0' };
  const text = literals.map(({ variable, negated }) => (negated ? 'NOT ' : '') + textLabel(variables[variable].label));
  const latex = literals.map(({ variable, negated }) => (negated ? '\\lnot ' : '') + latexLabel(variables[variable].label));
  if (sop || literals.length === 1) return { text: text.join(' AND '), latex: latex.join(' \\land ') };
  return { text: '(' + text.join(' OR ') + ')', latex: '\\left(' + latex.join(' \\lor ') + '\\right)' };
}

export function formatEquation(terms, form) {
  const sop = form === 'sop';
  const constant = terms.find(item => item.literals.length === 0);
  if (constant || !terms.length) {
    const value = String(Number(sop === Boolean(constant)));
    return { text: value, latex: value };
  }
  return {
    text: terms.map(term => term.text).join(sop ? ' OR ' : ' AND '),
    latex: terms.map(term => term.latex).join(sop ? ' \\lor ' : ' \\land ')
  };
}

function inverseGray(bits) {
  let position = 0, parity = 0;
  for (const bit of bits) {
    parity ^= Number(bit);
    position = 2 * position + parity;
  }
  return position;
}

/** Verify address placement from the Gray codes, independently of the map generator. */
export function verifyKarnaughMap({ variables, values, dontCares }, map) {
  if (!map || variables.length > 4 || !Array.isArray(map.cells)) return false;
  const split = Math.floor(variables.length / 2);
  if (!exact(map.rowVariables, variables.slice(0, split).map(item => item.id)) ||
    !exact(map.columnVariables, variables.slice(split).map(item => item.id))) return false;
  const axes = [[map.rowCodes, split], [map.columnCodes, variables.length - split]];
  if (axes.some(([codes,width]) => !Array.isArray(codes) || codes.length !== 2 ** width ||
    codes.some((code,i) => typeof code !== 'string' || code.length !== width || /[^01]/.test(code) || inverseGray(code) !== i))) return false;
  const rows = new Set();
  if (map.cells.length !== values.length) return false;
  for (const [slot,cell] of map.cells.entries()) {
    const column = slot % map.columnCodes.length;
    const row = Math.floor(slot / map.columnCodes.length);
    const bits = map.rowCodes[row] + map.columnCodes[column];
    const index = bits ? Number.parseInt(bits,2) : 0;
    const masked = dontCares.has(index);
    if (cell.row !== row || cell.column !== column || cell.index !== index || cell.binary !== bits ||
      cell.value !== values[index] || cell.dontCare !== masked || cell.display !== (masked && binary(cell.value) ? '-' : cell.value) ||
      cell.minterm !== (cell.value === 1 ? index : null) || cell.maxterm !== (cell.value === 0 ? index : null) || rows.has(index)) return false;
    rows.add(index);
  }
  return true;
}

function expandPattern(pattern) {
  let included = [0];
  for (const symbol of pattern) {
    included = included.flatMap(prefix => symbol === '-' ? [prefix * 2, prefix * 2 + 1] : [prefix * 2 + Number(symbol)]);
  }
  return included;
}

function groupAxes(cells) {
  const rows = [...new Set(cells.map(cell => cell.row))].sort((a,b) => a-b);
  const columns = [...new Set(cells.map(cell => cell.column))].sort((a,b) => a-b);
  return { rows, columns, wrapsRows: rows.at(-1) - rows[0] + 1 > rows.length,
    wrapsColumns: columns.at(-1) - columns[0] + 1 > columns.length };
}

function expectedPrime(prime, variables, allowed, required, work) {
  if (typeof prime.pattern !== 'string' || prime.pattern.length !== variables.length || /[^01-]/.test(prime.pattern)) return;
  const included = expandPattern(prime.pattern);
  work(included.length);
  if (included.some(row => !allowed(row))) return;
  const covered = included.filter(required);
  if (!covered.length || !exact(prime.requiredRows, covered)) return;
  const fixed = [], eliminated = [];
  for (const [variable,symbol] of [...prime.pattern].entries()) {
    if (symbol === '-') {
      eliminated.push(variable);
      continue;
    }
    const weight = 2 ** (variables.length - 1 - variable);
    const delta = symbol === '1' ? -weight : weight;
    work(included.length);
    if (included.every(index => allowed(index + delta))) return;
    fixed.push({ variable, value: Number(symbol) });
  }
  if (prime.literalCount !== fixed.length) return;
  return { included, covered, fixed, eliminated };
}

/** Check emitted prime and group geometry, and evaluate the structured equation on all required rows. */
export function verifyMinimizedForm({ variables, values, dontCares }, result, map, work = noop) {
  const { form, primes, groups, alternatives, cost } = result;
  if (!['sop','pos'].includes(form) || !Array.isArray(primes) || !Array.isArray(groups) || !Array.isArray(alternatives)) return false;
  const target = form === 'sop' ? 1 : 0;
  const allowed = row => values[row] === target || dontCares.has(row);
  const required = row => values[row] === target && !dontCares.has(row);
  const literals = fixed => fixed.map(({ variable,value }) => ({ variable, negated: value !== target }));
  const candidates = new Map(), membership = new Uint16Array(values.length);
  for (const prime of primes) {
    if (prime.id !== form + ':' + prime.pattern || candidates.has(prime.id)) return false;
    const verified = expectedPrime(prime, variables, allowed, required, work);
    if (!verified) return false;
    for (const row of verified.covered) membership[row]++;
    candidates.set(prime.id, { ...verified, prime });
  }
  for (let row = 0; row < values.length; row++) if (required(row) && membership[row] === 0) return false;
  const essentials = new Set();
  for (const { prime,covered } of candidates.values()) {
    const essential = covered.some(row => membership[row] === 1);
    if (prime.essential !== essential) return false;
    if (essential) essentials.add(prime.id);
  }
  const cellByIndex = map ? new Map(map.cells.map(cell => [cell.index,cell])) : undefined;
  for (const group of groups) {
    const candidate = candidates.get(group.id);
    if (!candidate) return false;
    const { prime,included,fixed,eliminated } = candidate;
    const term = literals(fixed);
    const size = group.size;
    if (group.pattern !== prime.pattern || group.essential !== prime.essential || size !== included.length ||
      size <= 0 || (size & (size - 1)) !== 0 ||
      !exact(group.includedRows,included) || !exact(group.fixed,fixed) || !exact(group.eliminated,eliminated) ||
      !exact(group.requiredRows,candidate.covered) || !exact(group.dontCareRows,included.filter(row => dontCares.has(row))) ||
      !exact(group.term,{ literals:term,...formatTerm(term,variables,form) })) return false;
    if (cellByIndex) {
      const cells = included.map(index => {
        const { row,column } = cellByIndex.get(index);
        return { row,column,index };
      });
      if (!exact(group.cells,cells) || !exact(group.axes,groupAxes(cells))) return false;
    } else if (group.cells !== undefined || group.axes !== undefined) return false;
  }
  if (!exact(result.equation,formatEquation(groups.map(group => group.term),form))) return false;

  // Evaluate the selected literals as written. SOP applies OR to product terms, POS applies AND to sum terms.
  function evaluates(ids, terms) {
    const selected = new Set(ids);
    if (ids.length !== selected.size || cost?.terms !== ids.length ||
      cost?.literals !== terms.reduce((sum,term) => sum + term.length,0) ||
      [...essentials].some(id => !selected.has(id))) return false;
    for (const [index,expected] of values.entries()) {
      if (dontCares.has(index)) continue;
      const bits = Array.from({ length:variables.length }, (_,i) => Math.floor(index / 2 ** (variables.length - i - 1)) % 2);
      if (evaluateBooleanTerms(form,terms,bits,work) !== expected) return false;
    }
    return true;
  }
  const ids = groups.map(group => group.id);
  if (!evaluates(ids,groups.map(group => group.term.literals))) return false;
  const signatures = new Set([ids.slice().sort().join('|')]);
  for (const cover of alternatives) {
    if (!Array.isArray(cover) || cover.some(id => !candidates.has(id))) return false;
    const signature = cover.slice().sort().join('|');
    if (signatures.has(signature) || !evaluates(cover,cover.map(id => literals(candidates.get(id).fixed)))) return false;
    signatures.add(signature);
  }
  return true;
}
