import assert from 'node:assert/strict';
import { minimizeBoolean } from '../../core/boolean-minimization.mjs';
import { referenceCost, seededFunctions, truthValues } from './reference-cover.mjs';

const all = process.argv.includes('--all-four');
const started = performance.now();
function* allFunctions(width) {
  const rows = 2 ** width;
  for (let bits = 0; bits < 2 ** rows; bits++) yield truthValues(rows,bits);
}
const circuits = [[3,allFunctions(3)],[4,all ? allFunctions(4) : seededFunctions(1024)]];
const counts = {};
for (const [width,fixtures] of circuits) {
  const variables = ['A','B','C','D'].slice(0,width);
  let count = 0;
  for (const values of fixtures) {
    const { status,forms } = minimizeBoolean({ variables,values },{ maps:false,limits:{ maxAlternatives:0 } });
    assert.equal(status,'exact',JSON.stringify({ width,values }));
    for (const [form,target] of [['sop',1],['pos',0]]) {
      assert.deepEqual(forms[form].cost,referenceCost(values,target),JSON.stringify({ form,values }));
      assert.equal(forms[form].verification.equivalent,true);
    }
    count++;
  }
  counts[width] = count;
}
console.log(JSON.stringify({ allFourVariables:all,checked:counts,forms:['sop','pos'],elapsedMs:Math.round(performance.now()-started) },null,2));
