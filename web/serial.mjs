import { action, byId } from './panels.mjs';

export function createSerialMonitor(desktop = false) {
  let port;
  let reader;
  let reading;
  let connecting = false;
  let log = '';
  let rate = 115200;
  const capabilities = navigator.serial;

  function update() {
    const button = byId('serial-connect');
    if (!button) return;
    button.disabled = !capabilities || connecting;
    button.querySelector('span').textContent = port ? 'Disconnect' : 'Connect device';
    byId('serial-baud').disabled = !!port || connecting;
    byId('serial-status').textContent = capabilities ? connecting ? 'Opening serial port…' : port ? `Connected at ${rate} baud` : 'No device connected' :
      desktop ? 'Web Serial is unavailable in this WebView. Open the browser version to use a device.' : 'This browser does not expose Web Serial.';
    const output = byId('serial-output');
    output.textContent = log;
    output.scrollTop = output.scrollHeight;
  }

  function render() {
    const panel = byId('console-pane');
    if (!byId('serial-connect')) panel.innerHTML = `<div class="serial-toolbar">${action('serial-connect','Connect device','link','','soft-button','id="serial-connect"')}<select id="serial-baud" aria-label="Serial baud rate">${[9600,19200,38400,57600,115200,230400].map(value=>`<option value="${value}"${value===rate?' selected':''}>${value} baud</option>`).join('')}</select>${action('serial-clear','Clear','trash')}<span id="serial-status" class="serial-status"></span></div><pre id="serial-output" class="serial-output" aria-label="Serial output" tabindex="0"></pre>`;
    update();
  }

  async function read(active) {
    const decoder = new TextDecoder();
    const stream = active.readable?.getReader();
    if (!stream) return;
    reader = stream;
    try {
      for (;;) {
        const { value, done } = await stream.read();
        if (done) break;
        log = `${log}${decoder.decode(value,{stream:true})}`.slice(-100000);
        update();
      }
    } catch (error) {
      log = `${log}\n[Serial connection ended: ${error.message}]\n`.slice(-100000);
    } finally {
      stream.releaseLock();
      if (reader===stream) reader=undefined;
      if (port===active) {
        port=undefined;
        try { await active.close(); } catch { /* The device may have disconnected. */ }
      }
      update();
    }
  }

  async function connect() {
    if (!capabilities || connecting) return;
    if (port) {
      if (reader) await reader.cancel();
      await reading;
      update();
      return;
    }
    connecting=true;
    update();
    try {
      const selected=await capabilities.requestPort();
      await selected.open({baudRate:rate});
      port=selected;
      reading=read(selected);
    } catch (error) {
      if (error.name!=='NotFoundError') throw error;
    } finally {
      connecting=false;
      update();
    }
  }

  return {render,connect,setRate(value){rate=value;},clear(){log='';update();}};
}
