import { simulate } from '../core/simulate.mjs';

self.addEventListener('message', ({ data }) => {
  try {
    self.postMessage({ id: data.id, type:data.type, result: simulate(data.project, data.options) });
  } catch (error) {
    self.postMessage({ id: data.id, type:data.type, error: error.message });
  }
});
