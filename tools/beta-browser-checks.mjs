// Run by gstack in the disposable editor page.
export async function betaBrowser(request, measureChecks) {
  const $ = selector => document.querySelector(selector);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const click = (name, value, scope = '') => {
    const selector = `${scope} [data-action="${name}"]${value === undefined ? '' : `[data-value="${CSS.escape(value)}"]`}`.trim();
    const target = $(selector);
    assert(target && !target.disabled && !target.classList.contains('disabled'), `Unavailable editor action ${name}`);
    target.click();
  };
  async function until(predicate, description) {
    const limit = performance.now() + 8000;
    while (!predicate()) {
      assert(performance.now() < limit, `${description}: ${$('#dialog-content')?.textContent.slice(0, 400)} ${$('#toasts')?.textContent.slice(-250)}`);
      await delay(15);
    }
  }
  const storage = () => JSON.parse(localStorage.getItem('ohmwork.project-library.v1'));
  const record = () => storage()?.records[storage().active];
  const circuitSnapshot = ({ project, source, draft }) => JSON.stringify({ project, source, draft });
  const badge = () => $('#breadboard-verification').textContent;
  const verified = () => badge().includes('Verified against source snapshot');

  async function upload(name, source) {
    const previous = storage()?.active;
    const files = new DataTransfer();
    files.items.add(new File([source], name));
    const input = $('#import-input');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => storage()?.active !== previous, `Import ${name} did not open a project`);
    return storage().active;
  }
  async function openSaved(id) {
    const start = performance.now();
    click('projects');
    click('saved-projects');
    click('open-saved', id);
    await until(() => storage().active === id, 'Saved project did not open');
    return start;
  }
  async function exportText(kind, value) {
    let exported;
    const original = URL.createObjectURL;
    URL.createObjectURL = blob => {
      exported = blob;
      return original(blob);
    };
    try {
      click('export');
      click(kind, value);
      assert(exported, `No blob exported by ${kind}`);
      return exported.text();
    } finally { URL.createObjectURL = original; }
  }
  async function runSimulation(item) {
    click('projects');
    click('analysis-setup', undefined, '#popover');
    const analysis = $('[data-form="analysis"]');
    for (const [field, value] of Object.entries(item.analysis)) analysis.elements[field].value = value;
    analysis.elements.mode.dispatchEvent(new Event('change', { bubbles: true }));
    const start = performance.now();
    analysis.querySelector('[type=submit]').click();
    await until(() => !$('#dialog').open && $('#scope-time')?.textContent !== '—' &&
      $('#signal-select')?.value, 'Simulation results did not become available');
    const readyMs = performance.now() - start;
    const result = JSON.parse(await exportText('results-json'));
    assert(result.mode === item.analysis.mode, 'Wrong simulation mode');
    return { readyMs, frames: result.frames.length, checks: measureChecks(item.checks, result) };
  }
  function change(form, name, value) {
    form.elements[name].value = value;
    form.elements[name].dispatchEvent(new Event('change', { bubbles: true }));
  }
  async function generationSettings(item) {
    click('projects');
    click('generate-breadboard', undefined, '#popover');
    const form = $('[data-form="generate-breadboard"]');
    const submit = form.querySelector('[type=submit]');
    change(form, 'boardType', item.boardType);
    if (item.rails) change(form, 'rails', item.rails);
    change(form, 'mode', item.mode);
    await until(() => !submit.disabled, 'Generation preflight blocked');
    return submit;
  }

  if (request.action === 'transfer') {
    const fresh = !Object.values(storage()?.records ?? {}).some(item => item.project.name === request.name);
    assert(fresh, 'Transfer target already contains this project');
    const start = performance.now();
    await upload('beta-transfer.ohm.json', request.json);
    await until(verified, 'Imported derivation did not reverify');
    const imported = record().breadboardDerivation;
    const original = JSON.parse(request.json).breadboardDerivation;
    assert(JSON.stringify(imported) === JSON.stringify(original), 'Transferred mappings changed');
    return { fresh, ms: performance.now() - start, badge: badge(), ports: Object.keys(imported.portHoles).length,
      junctions: Object.keys(imported.junctions).length };
  }

  if (request.action === 'reloaded') {
    await until(verified, 'Transferred layout did not reverify after reload');
    return { badge: badge(), source: record().project.name };
  }

  if (request.action === 'simulation-load') {
    await upload(`${request.item.id}-profile.cdl`, request.item.testbench);
    await delay(300);
    return true;
  }

  if (request.action === 'simulation-run') return runSimulation(request.item);

  if (request.action === 'create') {
    click('projects');
    click('new-project');
    const form = $('[data-form="new"]');
    form.elements.name.value = 'Beta schematic creation';
    form.querySelector('[type=submit]').click();
    click('mode', 'schematic');
    const input = $('#code-input');
    input.value = request.source;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    click('apply-code');
    await until(() => record().source === request.source && $('#scene [data-part]'), 'CDL did not create a schematic');
    const edited = request.source.replace('resistance=10k', 'resistance=12k');
    input.value = edited;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    click('apply-code');
    await until(() => record().project.parts.some(part => part.props.resistance === 12000), 'Parameter edit did not persist');
    click('undo');
    await until(() => record().source === request.source, 'Undo did not restore source');
    click('redo');
    await until(() => record().source === edited, 'Redo did not restore the parameter edit');
    return { created: true, parameterEdit: true, undoRedo: true };
  }

  const NativeWorker = window.Worker;
  const workers = [];
  let cancelPhase;
  window.Worker = class extends NativeWorker {
    constructor(path, options) {
      super(path, options);
      if (!String(path).endsWith('/breadboard-generation-worker.mjs')) return;
      this.sample = { created: performance.now(), phases: [] };
      workers.push(this.sample);
      this.addEventListener('message', ({ data }) => {
        if (data.phase) this.sample.phases.push(data.phase);
        if (data.result?.project) this.sample.result = performance.now();
        if (cancelPhase && cancelPhase === data.phase) {
          cancelPhase = null;
          this.sample.cancelled = data.phase;
          click('cancel-breadboard-generation');
        }
      });
    }
    postMessage(data) {
      if (this.sample) this.sample.operation = data.operation;
      super.postMessage(data);
    }
    terminate() {
      if (this.sample) this.sample.terminated = performance.now();
      super.terminate();
    }
  };
  const longTasks = [];
  const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(({ startTime, duration }) => ({ startTime, duration }))));
  const canObserveLongTasks = PerformanceObserver.supportedEntryTypes.includes('longtask');
  if (canObserveLongTasks) observer.observe({ type: 'longtask' });
  const snapshot = () => ({ nodes: document.getElementsByTagName('*').length,
    rendererHeapEstimate: performance.memory?.usedJSHeapSize ?? null,
    activeGenerationWorkers: workers.filter(sample => sample.terminated === undefined).length });
  const idle = snapshot();
  const rows = [];
  const stages = [];
  const writes = [];
  const mark = stage => { if (request.profile) stages.push({ stage, start: performance.now() }); };
  const markup = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  const setItem = Storage.prototype.setItem;
  if (request.profile) {
    Object.defineProperty(Element.prototype, 'innerHTML', { ...markup, set(value) {
      const start = performance.now();
      markup.set.call(this, value);
      if (['scene', 'dialog-content', 'chart-wrap'].includes(this.id)) {
        writes.push({ target: this.id, start, end: performance.now(), characters: value.length });
      }
    } });
    Storage.prototype.setItem = function (key, value) {
      const start = performance.now();
      setItem.call(this, key, value);
      if (key === 'ohmwork.project-library.v1') writes.push({ target: 'project-library', start,
        end: performance.now(), characters: value.length });
    };
  }
  let transfer;
  try {
    for (const item of request.items) {
      mark('logical-import');
      const id = await upload(`${item.id}.cdl`, item.source);
      assert(record().source === item.source, 'Logical import changed the source');
      click('mode', 'schematic');
      assert($('#scene [data-part]'), 'Schematic has no symbols');
      const original = circuitSnapshot(record());
      mark('testbench-and-simulation');
      await upload(`${item.id}-simulation.cdl`, item.testbench);
      const simulation = await runSimulation(item);
      mark('switch-to-source');
      const switchStart = await openSaved(id);
      const switchMs = performance.now() - switchStart;
      const profile = [];
      if (request.profile) {
        mark('repeated-cancellation');
        for (const phase of ['generation', 'optimization', 'generation', 'optimization']) {
          const submit = await generationSettings(item);
          cancelPhase = phase;
          const start = performance.now();
          submit.click();
          await until(() => !$('#dialog').open && !cancelPhase, 'Cancellation did not terminate generation');
          assert(storage().active === id && snapshot().activeGenerationWorkers === 0, 'Cancellation changed the project or left a worker');
          profile.push({ cancelPhase: phase, ms: performance.now() - start, ...snapshot() });
        }
        mark('repeated-preview');
        for (let cycle = 0; cycle < 3; cycle++) {
          const submit = await generationSettings(item);
          const start = performance.now();
          submit.click();
          await until(() => $('.generation-preview'), 'Repeated preview did not appear');
          const previewMs = performance.now() - start;
          click('close-dialog');
          await delay(200);
          assert(!$('.generation-preview') && snapshot().activeGenerationWorkers === 0, 'Preview close retained its dialog or worker');
          profile.push({ cycle, previewMs, ...snapshot() });
        }
      }
      mark('apply-preview');
      const submit = await generationSettings(item);
      const start = performance.now();
      submit.click();
      await until(() => $('.generation-preview'), 'Verified preview did not appear');
      const previewMs = performance.now() - start;
      const fallback = $('.generation-preview').textContent.includes('Using the verified generated layout');
      assert(circuitSnapshot(record()) === original, 'Preview changed its logical source');
      mark('apply-verified-board');
      click('apply-generated-breadboard');
      await until(() => storage().active !== id && verified(), 'Apply did not save and verify a derived project');
      const applyMs = performance.now() - start - previewMs;
      const target = storage().active;
      const { portHoles, junctions } = record().breadboardDerivation;
      assert(circuitSnapshot(storage().records[id]) === original, 'Apply changed its logical source');
      mark('reopen-and-verify');
      await openSaved(id);
      const reopenStart = await openSaved(target);
      await until(verified, 'Reopened layout did not verify');
      const reopenMs = performance.now() - reopenStart;
      assert(JSON.stringify(record().breadboardDerivation.portHoles) === JSON.stringify(portHoles), 'Reopen changed the port holes');
      assert(snapshot().activeGenerationWorkers === 0, 'Generation worker remained active');
      rows.push({ id: item.id, mode: item.mode, simulation, switchMs, previewMs, applyMs, reopenMs, fallback, profile,
        ports: Object.keys(portHoles).length, junctions: Object.keys(junctions).length });
      if (item.id === 'divider') transfer = { name: record().project.name, json: await exportText('download', 'json') };
    }
    mark('idle-after');
    await delay(300);
    return { rows, transfer, idle, final: snapshot(), canObserveLongTasks, longTasks, workers,
      ...(request.profile ? { stages, writes } : {}) };
  } finally {
    if (request.profile) {
      Object.defineProperty(Element.prototype, 'innerHTML', markup);
      Storage.prototype.setItem = setItem;
    }
    observer.disconnect();
    window.Worker = NativeWorker;
  }
}
