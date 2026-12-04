import { analyzeLogic } from '../core/logic-analyzer.mjs';

self.addEventListener('message', ({ data }) => {
  try {
    self.postMessage({ result: analyzeLogic(data.source, data.options) });
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally {
    self.close();
  }
}, { once: true });
