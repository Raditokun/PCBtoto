import { binary } from './logic-evaluation.mjs';

export const excitationPins = Object.freeze({ dff:'d', jk:'jk', t:'t', sr:'sr' });

/** Conventional excitation requirements. A dash means either binary level is permissible. */
export function requiredExcitation(type,present,next) {
  if (!binary(present)||!binary(next)) return null;
  if (type==='dff') return [next];
  if (type==='t') return [present^next];
  if (type==='jk') return present ? ['-',1-next] : [next,'-'];
  if (type==='sr') {
    if (present===next) return present ? ['-',0] : [0,'-'];
    return [next,1-next];
  }
  throw new Error('Unknown excitation type.');
}

/** Mathematical reference, independent of the simulation storage-update branches. */
export function characteristicBit(type,present,values) {
  if (!Object.hasOwn(excitationPins,type)) throw new Error('Unknown excitation type.');
  if (!binary(present)||values.length!==excitationPins[type].length||!values.every(binary)) return 'X';
  const [a,b]=values;
  if (type==='dff') return a;
  if (type==='t') return present^a;
  if (type==='jk') return (a & (1-present)) | ((1-b) & present);
  return a&&b ? 'X' : a | ((1-b)&present);
}
