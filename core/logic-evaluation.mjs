export const binary = value => value === 0 || value === 1;
export const symbol = label => /^[A-Za-z_]\w*(?:[.-][\w-]+)*$/.test(label) && !['AND','OR','XOR','NOT'].includes(label) ?
  label : JSON.stringify(label);

/** Settle the shared Stage 1/3 topological plan from externally seeded net values. */
export function settleLogic(order, values, observe = () => {}) {
  const modeled = new Map();
  for (const { net, driver, inputs } of order) {
    const { cell, logic, part } = driver;
    // Reuse evaluation across channels only when the same active input subset was read.
    const key = part.id + '/' + cell.inputs.join(',');
    if (!modeled.has(key)) modeled.set(key,logic.evaluate(pin => {
      const value = values.get(inputs.get(pin));
      return binary(value) ? value : 'X';
    }));
    const level = modeled.get(key)[cell.pin] ?? 'X';
    values.set(net,level);
    observe(net,driver,inputs,level);
  }
  return values;
}

export function canonicalBoolean(rows,index,names,check,onMismatch) {
  const ones = [], zeros = [], unknownRows = [], highImpedanceRows = [];
  for (const row of rows) {
    const value = row.outputs[index];
    (value === 1 ? ones : value === 0 ? zeros : value === 'Z' ? highImpedanceRows : unknownRows).push(row.index);
  }
  if (unknownRows.length || highImpedanceRows.length) return { unknownRows, highImpedanceRows };
  const high = new Set(ones), low = new Set(zeros);
  for (const { inputs,outputs } of rows) {
    check();
    const address = inputs.reduce((value,level) => value * 2 + level,0);
    if (Number(high.has(address)) !== outputs[index] || Number(!low.has(address)) !== outputs[index]) onMismatch();
  }
  function form(indices,sop) {
    if (!indices.length) return sop ? '0' : '1';
    if (!names.length) return sop ? '1' : '0';
    return indices.map(i => {
      const terms = rows[i].inputs.map((value,slot) => Boolean(value) === sop ? names[slot] : `NOT ${names[slot]}`);
      return terms.length === 1 ? terms[0] : `(${terms.join(sop ? ' AND ' : ' OR ')})`;
    }).join(sop ? ' OR ' : ' AND ');
  }
  return { canonical: { minterms:ones,maxterms:zeros,sop:form(ones,true),pos:form(zeros,false) } };
}
