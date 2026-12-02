// Runs against both the browser build and the installed WebView.
export async function desktopWorkload({ cdl, testbench, expectDesktop, repetitions = 3 }) {
  const $ = selector => document.querySelector(selector);
  function click(action, value, scope = '') {
    const button = $(`${scope} [data-action="${action}"]${value ? `[data-value="${value}"]` : ''}`.trim());
    if (!button || button.disabled) throw new Error(`Unavailable action ${action}`);
    button.click();
  }
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(predicate, description) {
    const end = performance.now() + 8000;
    while (!predicate()) {
      if (performance.now() >= end) throw new Error(`${description}: ${$('#dialog-content')?.textContent.trim().slice(0,420)} ${$('#toasts')?.textContent.slice(-300)}`);
      await delay(10);
    }
  }
  async function setCode(source) {
    click('dock-tab', 'code');
    const input = $('#code-input');
    input.value = source;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (!$('#apply-code').hidden) click('apply-code');
    await wait(() => $('#code-state').textContent === 'In sync' && input.value === source, 'CDL did not apply');
  }
  await wait(() => $('#scene [data-part]'), 'The circuit editor did not render');
  if (Boolean(globalThis.__TAURI__) !== expectDesktop) throw new Error('The editor opened in the wrong environment');

  const NativeWorker = globalThis.Worker;
  const workers = [];
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      this.sample = { script: new URL(url,location.href).pathname.split('/').at(-1), started: performance.now() };
      workers.push(this.sample);
      this.addEventListener('message', ({ data }) => {
        if (data.result || data.error) this.sample.elapsedMs = performance.now() - this.sample.started;
      });
    }
    terminate() {
      this.sample.terminated = true;
      super.terminate();
    }
  };
  try {
    click('projects');
    click('new-project', undefined, '#popover');
    const form = $('[data-form="new"]');
    form.elements.name.value = 'Desktop packaging test';
    form.querySelector('[type=submit]').click();
    await setCode(testbench);
    click('projects');
    click('analysis-setup', undefined, '#popover');
    const analysis = $('[data-form="analysis"]');
    analysis.elements.mode.value = 'transient';
    const simulationStart = performance.now();
    analysis.querySelector('[type=submit]').click();
    await wait(() => !$('#dialog').open && $('#scope-time')?.textContent !== '—' &&
      $('#signal-select')?.value, 'Simulation results did not appear');
    const simulationMs = performance.now() - simulationStart;

    await setCode(cdl);
    const generation = [];
    for (const mode of ['none', 'full']) for (let i=0;i<repetitions;i++) {
      click('projects');
      click('generate-breadboard', undefined, '#popover');
      const settings = $('[data-form="generate-breadboard"]');
      for (const [field, value] of [['boardType', 'bb400'], ['mode', mode]]) {
        settings.elements[field].value = value;
        settings.elements[field].dispatchEvent(new Event('change', { bubbles:true }));
      }
      const start = settings.querySelector('[type=submit]');
      await wait(() => !start.disabled, 'Breadboard preflight did not pass');
      const began = performance.now();
      start.click();
      await wait(() => $('.generation-preview'), 'Verified breadboard preview did not appear');
      const previewMs = performance.now() - began;
      const fallback = $('.generation-preview').textContent.includes('Using the verified generated layout');
      generation.push({ mode, previewMs, fallback });
      if (mode==='full' && i===repetitions-1) {
        click('apply-generated-breadboard');
        await wait(() => !$('#dialog').open && $('#breadboard-verification').textContent.includes('Verified against source snapshot'),
          'Apply did not save a verified breadboard');
      } else {
        click('close-dialog', undefined, '#dialog');
      }
    }
    click('auto-clean');
    const startedClean = performance.now();
    $('#dialog form [type=submit]').click();
    await wait(() => $('#dialog-title')?.textContent === 'Auto Clean preview', 'Existing Auto Clean did not return a preview');
    const existingAutoCleanMs = performance.now() - startedClean;
    click('close-dialog', undefined, '#dialog');

    const serial = Boolean(navigator.serial);
    click('mode','pcb');
    click('autoroute');
    await wait(() => $('#toasts').textContent.includes('connection') && $('#save-state').textContent.includes('Saved locally'), 'PCB edit did not save');
    if (workers.some(worker => !worker.terminated)) throw new Error('A temporary worker survived its operation');
    return { origin: location.origin, secureContext: globalThis.isSecureContext, serial,
      simulationMs, generation, existingAutoCleanMs, workers };
  } finally {
    globalThis.Worker = NativeWorker;
  }
}
