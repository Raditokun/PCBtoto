// This function runs inside the studio via the gstack browse test driver.
export async function breadboardEditorBrowserTest(fixtures, screenshotView) {
  const $ = selector => document.querySelector(selector);
  const action = (name, scope = '') => $(`${scope} [data-action="${name}"]`);
  const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  async function wait(predicate, message, time = 7000) {
    const end = performance.now() + time;
    for (;;) {
      const result = predicate();
      if (result) return result;
      if (performance.now() >= end) throw new Error(`${message}. Dialog: ${$('#dialog')?.textContent.trim().slice(0,450)}`);
      await delay(12);
    }
  }
  const storageKey = 'ohmwork.project-library.v1';
  const library = () => JSON.parse(localStorage.getItem(storageKey));
  const selected = () => library().records[library().active];
  const form = () => $('form[data-form="generate-breadboard"]');
  const options = () => form().elements;
  const submit = () => form().querySelector('[type=submit]');
  const badge = () => $('#breadboard-verification').textContent;
  const scene = () => $('#scene').innerHTML;
  const checks = [];
  const log = name => checks.push(name);
  const actionClick = (name, scope) => {
    const button = action(name, scope);
    assert(button && !button.disabled, `Action ${name} unavailable`);
    button.click();
  };
  function change(name, value) {
    const input = options()[name];
    input.value = value;
    input.dispatchEvent(new Event('change',{ bubbles:true }));
  }
  function draft(source) {
    const input = $('#code-input');
    input.value = source;
    input.dispatchEvent(new Event('input',{ bubbles:true }));
  }
  async function upload(name, content) {
    const previous = library()?.active;
    const input = $('#import-input');
    const files = new DataTransfer();
    files.items.add(new File([content],name));
    input.files = files.files;
    input.dispatchEvent(new Event('change',{ bubbles:true }));
    await wait(() => library()?.active !== previous, `Import ${name} did not open`);
  }
  async function selectSaved(id) {
    actionClick('projects');
    actionClick('saved-projects');
    $(`[data-action="open-saved"][data-value="${id}"]`).click();
    await wait(() => library().active === id && !$('#dialog').open, 'Saved entry did not open');
  }
  const isGenerationPreview = () => $('#dialog-title')?.textContent === 'Breadboard preview';
  async function open(source, boardType, mode, rails, effort) {
    if (source) draft(source);
    actionClick('generate-breadboard', '.pane-header');
    assert(!options().boardType.value && options().mode.value === 'wires' && options().preset.value === 'readable', 'Opening defaults differ');
    if (boardType) change('boardType',boardType);
    if (rails) change('rails',rails);
    if (mode) change('mode',mode);
    if (mode === 'full') assert(options().effort.value === 'balanced', 'Full does not default to Balanced');
    if (effort) change('effort',effort);
    if (boardType) await wait(() => !submit().disabled, 'Eligible source did not pass preflight');
  }
  function close() { actionClick('close-dialog','#dialog'); }
  async function preview() {
    submit().click();
    await wait(isGenerationPreview, 'Verified preview did not open');
    assert($('#dialog svg[aria-label="Verified generated breadboard"]') && $('#dialog .generation-verified'), 'Verification and board are missing');
  }
  async function apply() {
    const previous = library().active;
    actionClick('apply-generated-breadboard');
    await wait(() => library().active !== previous && badge().includes('Verified against source snapshot'), 'Apply did not create a verified derived project');
    return library().active;
  }

  if (screenshotView) {
    if (screenshotView === 'memory') {
      await upload('voltage-divider.cdl',fixtures.divider);
      draft(fixtures.large);
      await wait(() => !$('#code-error').hidden, 'Positionless draft did not finish its ordinary parse');
      await delay(300);
      window.openMeasuredGeneration = () => open(null,'bb830','full',undefined,'deep');
      return JSON.stringify({ screenshotView });
    }
    const rename = code => code.replace('timer-shift-split/bb830','Timer and Shift Register');
    await upload('timer-and-shift-register.cdl',rename(fixtures.mappedSchematic));
    $('[data-action="mode"][data-value="schematic"]').click();
    await open(rename(fixtures.mapped),'bb830','full');
    if (screenshotView !== 'settings') await preview();
    if (screenshotView === 'preview') $('#dialog .generation-preview details').open = true;
    if (screenshotView === 'applied') await apply();
    return JSON.stringify({ screenshotView });
  }

  const phases = [], workers = [], active = new Set(), measurements = [], longTasks = [];
  const NativeWorker = window.Worker;
  const heap = () => performance.memory?.usedJSHeapSize ?? null;
  const snapshot = () => ({ heap:heap(), nodes:document.getElementsByTagName('*').length, workers:active.size });
  const readTasks = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(({ name,startTime,duration }) => ({ name,startTime,duration }))));
  const canObserve = PerformanceObserver.supportedEntryTypes.includes('longtask');
  if (canObserve) readTasks.observe({ type:'longtask' });
  let cancelAt;
  let cancelledCallback;
  let bounded = false;
  window.Worker = class extends NativeWorker {
    constructor(path, options) {
      super(path,options);
      if (!String(path).endsWith('/breadboard-generation-worker.mjs')) return;
      this.sample = { created:performance.now(), phases:[] };
      workers.push(this.sample);
      active.add(this);
      this.addEventListener('message',event => {
        const { data } = event;
        const now = performance.now();
        if (data.phase) {
          this.sample.phases.push({ phase:data.phase, ms:now-this.sample.created });
          phases.push(data.phase);
        } else {
          this.sample.resultMs = now-this.sample.created;
          this.sample.elapsedCoreMs = data.result?.elapsedMs;
          if (data.result?.project) {
            const observer = new MutationObserver(() => {
              if (!isGenerationPreview()) return;
              observer.disconnect();
              clearTimeout(expire);
              this.sample.previewDomMs = performance.now()-now;
              requestAnimationFrame(() => requestAnimationFrame(() => { this.sample.previewFrameMs = performance.now()-now; }));
            });
            observer.observe($('#dialog-content'),{ childList:true });
            const expire = setTimeout(() => observer.disconnect(),2500);
          }
        }
        if (cancelAt && data.phase === cancelAt && this.sample.operation === 'generate') {
          cancelAt = undefined;
          cancelledCallback = this.onmessage;
          actionClick('cancel-breadboard-generation');
        }
      });
    }
    postMessage(request) {
      if (this.sample) this.sample.operation = request.operation;
      if (bounded && request.operation === 'generate') request = { ...request, options:{ ...request.options, limits:{ candidateChecks:8 } } };
      return super.postMessage(request);
    }
    terminate() {
      super.terminate();
      if (active.delete(this)) this.sample.terminated = performance.now();
    }
  };

  try {
    await upload('voltage-divider.cdl',fixtures.divider);
    const sourceId = library().active;
    const initialRecord = JSON.stringify(selected());
    const idle = snapshot();
    assert(idle.workers === 0, 'Generation worker runs before opening');
    $('[data-action="mode"][data-value="schematic"]').click();
    actionClick('projects');
    actionClick('generate-breadboard','#popover');
    assert(!options().boardType.value && submit().disabled, 'The board must be chosen explicitly');
    change('boardType','bb170');
    assert(options().rails.parentElement.hidden && options().rails.value === 'none', '170-point board has no selectable rails');
    change('mode','none');
    assert(options().preset.parentElement.hidden && options().effort.parentElement.hidden, 'Generate Only shows inapplicable controls');
    await wait(() => !submit().disabled,'Schematic did not pass preflight');
    const originalDrawing = scene();
    await preview();
    assert(JSON.stringify(selected()) === initialRecord && scene() === originalDrawing, 'Preview mutated the schematic');
    close();
    assert(JSON.stringify(selected()) === initialRecord && active.size === 0, 'Closing preview changed source or retained a worker');
    log('Schematic menu, board selection, Generate Only, preview cancel');

    for (const [key, board, mode, rails, effort] of [['rc','bb400','wires','continuous'],['transistor','bb400','full','split','quick'],
      ['switch','bb170','wires'],['timer','bb830','full','continuous','balanced'],['counter','bb400','full','continuous','deep'],
      ['ics','bb830','wires','split'],['regulator','bb170','full',undefined,'balanced']]) {
      await open(fixtures[key],board,mode,rails,effort);
      assert(options().effort.parentElement.hidden === (mode !== 'full'), 'Full-only control visibility differs');
      const before = JSON.stringify(selected());
      await preview();
      assert(JSON.stringify(selected()) === before,'Preview changed coordinate-free CDL');
      assert(active.size === 0, 'Worker retained after producing a preview');
      if (key === 'regulator') {
        const text = $('#dialog .generation-preview').textContent;
        assert(text.includes('Access points (4)') && text.includes('Regulated output'), 'Regulator access mappings are missing');
        assert($('#dialog svg [data-part="U"]').textContent.includes('7805'), 'The regulator is missing from the drawing');
      }
      close();
      log(`Positionless ${key}, ${board}, ${mode}${effort ? `, ${effort}` : ''}${rails ? `, ${rails}` : ''}`);
    }

    for (const [code, board, diagnostics] of [[fixtures.unsupported,'bb400',['through-hole equivalent']],
      [fixtures.simulationRC,'bb170',['GND net','replace the simulated source with input ports']],
      [fixtures.capacity,'bb400',['terminal strips are required']],['circuit "Invalid"\nwire R.p1 R.p2','bb170',['Invalid wire']]]) {
      draft(code);
      actionClick('generate-breadboard','.pane-header');
      change('boardType',board);
      await wait(() => diagnostics.every(diagnostic => $('#generation-preflight').textContent.includes(diagnostic)),
        `Missing preflight diagnostics: ${diagnostics.join(', ')}`);
      assert(submit().disabled, 'Invalid preflight enabled the generation button');
      close();
    }
    log('Simulation source, unsupported footprint, capacity, and malformed CDL diagnostics');

    await open(fixtures.limited,'bb400','none');
    bounded = true;
    submit().click();
    await wait(() => $('#dialog').textContent.includes('bounded search could not find'), 'Budget exhaustion did not receive its own diagnostic');
    assert(!action('apply-generated-breadboard'), 'Bounded search exposes an Apply button');
    bounded = false;
    close();
    log('Real core search budget exhaustion, with a reduced test limit');

    await open(fixtures.tap,'bb170','wires');
    await preview();
    assert($('#dialog').textContent.includes('Using the verified generated layout'), 'Valid fallback was not identified');
    close();
    log('Valid fallback preview');

    for (const phase of ['generation','optimization']) {
      await open(fixtures.large,'bb830','full',undefined,'deep');
      const saved = localStorage.getItem(storageKey);
      cancelAt = phase;
      submit().click();
      await wait(() => !$('#dialog').open, `Cancellation at ${phase} did not close the dialog`);
      assert(active.size === 0, `Worker retained after cancelling ${phase}`);
      assert(cancelledCallback, 'Test could not retain a cancelled transport callback');
      cancelledCallback({ data:{ result:{ ok:true } } });
      cancelledCallback = null;
      assert(!$('#dialog').open && localStorage.getItem(storageKey) === saved, 'Cancellation or a late result mutated the current project');
      log(`Cancel during ${phase} and deliver a late response`);
    }

    for (const mode of ['wires','full']) {
      for (let repetition=0; repetition<4; repetition++) {
        const cycle = { mode, repetition, idle:snapshot(), samples:[] };
        const startTime = performance.now();
        const sample = setInterval(() => cycle.samples.push(heap()),10);
        try {
          await open(fixtures.large,'bb830',mode);
          const beforeWorker = workers.length;
          await preview();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          cycle.preview = snapshot();
          cycle.worker = workers[beforeWorker];
          close();
        } finally { clearInterval(sample); }
        await delay(120);
        cycle.after = snapshot();
        cycle.window = [startTime,performance.now()];
        const heapSamples = cycle.samples.filter(Number.isFinite);
        cycle.sampledHeapPeak = heapSamples.length ? Math.max(...heapSamples,cycle.preview.heap) : null;
        delete cycle.samples;
        assert(cycle.idle.workers === 0 && cycle.preview.workers === 0 && cycle.after.workers === 0 && !$('#dialog-content').childNodes.length,
          'Repeated previews retained a worker or dialog DOM');
        measurements.push(cycle);
      }
    }
    log('Eight repeated advanced generation runs with idle worker and DOM checks');

    await open(fixtures.mapped,'bb830','wires');
    const sourceRecord = JSON.stringify(selected());
    await preview();
    assert($('#dialog summary').textContent.startsWith('Access points'), 'Preview omitted access points');
    const derivedId = await apply();
    assert(JSON.stringify(library().records[sourceId]) === sourceRecord, 'Apply overwrote the source record');
    const savedMaps = selected().breadboardDerivation;
    assert(Object.keys(savedMaps.junctions).length === 3 && Object.keys(savedMaps.portHoles).length === 6,'Expected mappings were not saved');
    actionClick('run');
    await wait(() => !$('#stop-simulation').hidden, 'Generated circuit did not enter simulation');
    actionClick('reset');
    actionClick('auto-clean');
    $('#dialog form [type=submit]').click();
    await wait(() => $('#dialog-title')?.textContent === 'Auto Clean preview','Existing Auto Clean did not open a preview on the derived board');
    close();
    log('Apply, separate saved source, persisted access maps, simulation, and existing Auto Clean');

    const originalPhysical = selected().source;
    draft(originalPhysical.replace(/resistance=[\d.]+/,'resistance=1234'));
    actionClick('apply-code');
    await wait(() => selected().source.includes('resistance=1234') && badge().includes('Edited'),'Manual edit did not invalidate the status');
    actionClick('verify-breadboard');
    await wait(() => badge().includes('Does not match'),'Manual edit was incorrectly verified');
    actionClick('undo');
    await wait(() => selected().source === originalPhysical,'Undo did not restore the previous layout');
    actionClick('redo');
    await wait(() => selected().source.includes('resistance=1234'),'Redo did not restore the edit');
    actionClick('undo');
    actionClick('verify-breadboard');
    await wait(() => badge().includes('Verified against source snapshot'),'Undone edit did not reverify');
    await selectSaved(sourceId);
    draft(fixtures.mapped+'\n# source revision updated');
    await selectSaved(derivedId);
    await wait(() => badge().includes('Source changed') && badge().includes('Verified against source snapshot'), 'Stale source relationship was not distinguished from verified snapshot');
    log('Manual edit, verify, undo/redo, and separate stale source status');

    const originalBlob = URL.createObjectURL;
    let exported;
    URL.createObjectURL = blob => { exported = blob; return originalBlob.call(URL,blob); };
    try {
      actionClick('export');
      $('[data-action="download"][data-value="json"]').click();
      assert(exported,'Export did not use the normal download path');
      const json = await exported.text();
      const parsed = JSON.parse(json);
      assert(JSON.stringify(parsed.breadboardDerivation) === JSON.stringify(savedMaps),'JSON export lost access maps');
      await upload('timer-shift.ohm.json',json);
      await wait(() => badge().includes('Verified against source snapshot'), 'Imported derived JSON was not independently verified');
      assert(JSON.stringify(selected().breadboardDerivation) === JSON.stringify(savedMaps),'JSON import lost access maps');
    } finally { URL.createObjectURL = originalBlob; }
    actionClick('generate-breadboard','.pane-header');
    await wait(() => $('#generation-preflight').textContent.includes('already uses breadboard contacts'),'A seated board was allowed as a logical source');
    close();
    log('Actual JSON export, import and verification, saved access maps, and rejection of existing seating');

    assert(active.size === 0 && workers.every(worker => worker.terminated !== undefined),'At least one generation worker was retained');
    assert(phases.includes('physical-validation') && phases.includes('final-validation'),'Independent validation phases were never reported');
    return JSON.stringify({ checks, browser:navigator.userAgent, isolated:crossOriginIsolated,
      preciseMemoryAPI:typeof performance.measureUserAgentSpecificMemory === 'function', canObserveLongTasks:canObserve, idle,
      final:snapshot(), workerCount:workers.length, workerTerminations:workers.filter(worker => worker.terminated !== undefined).length,
      measuredGeneration:measurements, longTasks:longTasks.filter(task => measurements.some(cycle =>
        task.startTime >= cycle.window[0] && task.startTime <= cycle.window[1])) });
  } finally {
    window.Worker = NativeWorker;
    readTasks.disconnect();
  }
}
