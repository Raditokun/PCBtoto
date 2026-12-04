import { idealLogicOutputs, staticChipOutputs } from './digital.mjs';

const gateTypes = new Set(['not', 'and', 'or', 'nand', 'nor', 'xor', 'xnor']);
const combinational = (pin, expression, inputs) => ({ pin, kind: 'logic', expression, inputs: inputs ?? terminals(expression) });
const operation = (name, ...args) => [name, ...args];
const negate = value => operation('NOT', value);
const combine = (name, list) => list.length === 1 ? list[0] : operation(name, ...list);
const bit = (index, place) => (index >> place) & 1;

function terminals(expression) {
  if (typeof expression === 'string') return [expression];
  return Array.isArray(expression) ? [...new Set(expression.slice(1).flatMap(terminals))] : [];
}

function gate(type, a, b) {
  if (type === 'not') return negate(a);
  if (type === 'nand' || type === 'nor' || type === 'xnor') return negate(gate(type === 'xnor' ? 'xor' : type.slice(1), a, b));
  return operation(type.toUpperCase(), a, b);
}

function selectPattern(selectors, index) {
  return selectors.map((pin, place) => bit(index, place) ? pin : negate(pin));
}

function mux(selectors, data, enable) {
  const sum = combine('OR', data.map((pin, index) => operation('AND', ...selectPattern(selectors, index), pin)));
  return enable ? operation('AND', negate(enable), sum) : sum;
}

const clock = (pin, edge) => ({ pin, role: 'clock', edge });
const control = (pin, role, active) => ({ pin, role, active });
function stateCells(outputs, group, data, controls) {
  const inputs = [...data, ...controls.map(item => item.pin)];
  return outputs.map(pin => ({ pin, kind: 'state', group, inputs, controls }));
}

function stateOutputs(type, model) {
  const behavior = model.digital?.behavior ?? type;
  if (behavior === 'dff' || behavior === 'jk') {
    const data = behavior === 'dff' ? ['d'] : ['j', 'k'];
    const edge = behavior === 'dff' ? 'rising' : 'falling';
    if (!model.digital) return stateCells(['q', 'nq'], '1', data, [clock('clk', edge)]);
    return ['1', '2'].flatMap(i => stateCells([`${i}q`, `${i}nq`], i, data.map(pin => i + pin),
      [clock(i + 'clk', edge), control(i + 'clr', 'clear', 0), control(i + 'pre', 'preset', 0)]));
  }
  if (behavior === 'counter' || behavior === 'register') {
    const controls = [clock('clk', 'rising')];
    if (behavior === 'counter') controls.push(control('reset', 'reset', 1));
    return stateCells(['q0', 'q1', 'q2', 'q3'], '1', behavior === 'register' ? ['d0', 'd1', 'd2', 'd3'] : [], controls);
  }
  if (behavior === 'dualCounter') return ['1', '2'].flatMap(i =>
    stateCells([0, 1, 2, 3].map(n => `${i}q${n}`), i, [], [clock(i + 'clk', 'falling'), control(i + 'clr', 'clear', 1)]));
  const outputs = model.digital?.outputs;
  switch (behavior) {
    case 'ripple90':
    case 'ripple93': {
      const controls = [control('r01', 'reset', 1), control('r02', 'reset', 1)];
      if (behavior === 'ripple90') controls.push(control('r91', 'preset', 1), control('r92', 'preset', 1));
      return [...stateCells(['qa'], 'low', [], [clock('clka', 'falling'), ...controls]),
        ...stateCells(['qb', 'qc', 'qd'], 'high', [], [clock('clkb', 'falling'), ...controls])];
    }
    case 'decade':
      return stateCells(outputs, '1', ['inhibit'], [clock('clk', 'rising'), control('reset', 'reset', 1)]);
    case 'shift595':
      return stateCells(outputs, '1', ['ds', 'oe'], [clock('shclk', 'rising'), clock('stclk', 'rising'), control('mr', 'clear', 0)]);
    case 'shift165':
      return stateCells(outputs, '1', [...'abcdefgh', 'ser', 'inhibit'], [clock('clk', 'rising'), control('load', 'load', 0)]);
    case 'seg4511':
      return stateCells(outputs, '1', [...'abcd', 'bi', 'lt'], [control('le', 'latch-enable', 0)]);
    default:
      return null;
  }
}

/** Describe each output's dependencies without including unused channels of the same package. */
export function describeLogic(type, model) {
  const digital = model.digital;
  let cells, evaluate;
  if (gateTypes.has(type) || type === 'mux' || type === 'decoder') {
    evaluate = read => idealLogicOutputs(type, read);
    if (type === 'decoder') cells = [0, 1, 2, 3].map(index =>
      combinational(`q${index}`, operation('AND', ...selectPattern(['a', 'b'], index))));
    else cells = [combinational('q', type === 'mux' ? mux(['sel'], ['a', 'b']) : gate(type, 'a', 'b'))];
  } else if (digital?.behavior === 'gate') {
    evaluate = read => staticChipOutputs(model, read);
    cells = digital.outputs.map(pin => combinational(pin, gate(digital.operation, pin[0] + 'a', pin[0] + 'b')));
  } else if (digital?.behavior === 'mux151') {
    evaluate = read => staticChipOutputs(model, read);
    const expression = mux(['a', 'b', 'c'], Array.from({ length: 8 }, (_, i) => `d${i}`), 'en');
    cells = [combinational('y', expression), combinational('w', negate(expression))];
  } else if (digital?.behavior === 'mux153' || digital?.behavior === 'mux157') {
    evaluate = read => staticChipOutputs(model, read);
    cells = digital.outputs.map(pin => {
      const i = pin[0];
      return combinational(pin, digital.behavior === 'mux153' ?
        mux(['a', 'b'], [0, 1, 2, 3].map(n => `${i}d${n}`), i + 'en') : mux(['sel'], [i + 'a', i + 'b'], 'en'));
    });
  } else if (digital?.behavior === 'seg47' || digital?.behavior === 'seg48') {
    evaluate = read => staticChipOutputs(model, read);
    cells = digital.outputs.filter(pin => pin !== 'bi').map(pin => combinational(pin, null, [...'abcd', 'bi', 'lt', 'rbi']));
  } else {
    cells = stateOutputs(type, model);
  }
  if (!cells) return null;
  return { evaluate, cells, outputs: new Map(cells.map(cell => [cell.pin, cell])) };
}
