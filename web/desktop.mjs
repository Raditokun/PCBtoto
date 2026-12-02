const tauri = globalThis.__TAURI__;

function desktopBridge() {
  const invoke = tauri.core.invoke;
  let pending;
  let writing;

  function save(library) {
    pending = library;
    if (!writing) {
      writing = Promise.resolve().then(async () => {
        while (pending) {
          const snapshot = JSON.stringify(pending);
          pending = null;
          await invoke('save_library', { json: snapshot });
        }
      }).finally(() => { writing = null; });
    }
    return writing;
  }

  return {
    load: () => invoke('load_library'),
    save,
    importFile: () => invoke('import_file'),
    exportFile: (filename, content) => invoke('export_file',
      typeof content === 'string' ? new TextEncoder().encode(content) : content,
      { headers: { 'x-ohmwork-filename': filename } }),
    startWorkspace: () => invoke('workspace_start'),
    stopWorkspace: () => invoke('workspace_stop'),
    workspaceConnection: () => invoke('workspace_connection'),
    workspaceRequest: (path, method, data) => invoke('workspace_request', { path, method, data }),
    async onClose(saveBeforeClose) {
      await tauri.event.listen('ohmwork-save-and-close', async () => {
        let proceed = true;
        try { await saveBeforeClose(); }
        catch (error) {
          proceed = globalThis.confirm(`Ohmwork could not save the project library. Close anyway?\n\n${error.message ?? error}`);
        }
        await invoke('finish_close', { proceed });
      });
      await invoke('ready_to_save');
    }
  };
}

export const desktop = tauri?.core?.invoke && globalThis.location?.hostname === 'tauri.localhost' ? desktopBridge() : null;
