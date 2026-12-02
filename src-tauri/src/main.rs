#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod workspace;

use serde::Serialize;
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{ipc::{InvokeBody, Request}, Emitter, Manager, RunEvent, State, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use workspace::{Connection, Workspace};

const IMPORT_LIMIT: u64 = 5_000_000;
const LIBRARY_LIMIT: u64 = 64 * 1024 * 1024;
const CLOSE_EVENT: &str = "ohmwork-save-and-close";

#[derive(Default)]
struct CloseState {
    ready: AtomicBool,
    closing: AtomicBool,
}

fn require_editor(window: &WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|e| e.to_string())?;
    if window.label() == "main" && url.scheme() == "https" && url.host_str() == Some("tauri.localhost") && url.port().is_none() {
        Ok(())
    } else {
        Err("This command is available only to the bundled editor".into())
    }
}

fn data_dir(window: &WebviewWindow) -> Result<PathBuf, String> {
    window.path().app_local_data_dir().map_err(|e| e.to_string())
}

fn service_dir(window: &WebviewWindow) -> Result<PathBuf, String> {
    Ok(window.path().resource_dir().map_err(|e| e.to_string())?.join("service"))
}

fn read_text(file: File, limit: u64) -> Result<String, String> {
    let mut text = String::new();
    file.take(limit + 1).read_to_string(&mut text).map_err(|e| e.to_string())?;
    if text.len() as u64 > limit {
        return Err(format!("The file exceeds the {limit}-byte limit"));
    }
    Ok(text)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("The file must have a parent directory")?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temporary.write_all(bytes).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

#[tauri::command]
async fn load_library(window: WebviewWindow) -> Result<Option<String>, String> {
    require_editor(&window)?;
    match File::open(data_dir(&window)?.join("projects.json")) {
        Ok(file) => read_text(file, LIBRARY_LIMIT).map(Some),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
async fn save_library(window: WebviewWindow, json: String) -> Result<(), String> {
    require_editor(&window)?;
    if json.len() as u64 > LIBRARY_LIMIT {
        return Err("The local project library exceeds 64 MiB. Export projects before adding more.".into());
    }
    let data = data_dir(&window)?;
    fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    atomic_write(&data.join("projects.json"), json.as_bytes())
}

#[derive(Serialize)]
struct ImportedFile {
    filename: String,
    source: String,
}

#[tauri::command]
async fn import_file(window: WebviewWindow) -> Result<Option<ImportedFile>, String> {
    require_editor(&window)?;
    let Some(selection) = window.dialog().file().set_parent(&window)
        .add_filter("Circuit and PCB files", &["json", "cdl", "brd", "kicad_pcb"])
        .blocking_pick_file() else { return Ok(None) };
    let path = selection.into_path().map_err(|e| e.to_string())?;
    let filename = path.file_name().ok_or("The selected file has no name")?.to_string_lossy().into_owned();
    let source = read_text(File::open(path).map_err(|e| e.to_string())?, IMPORT_LIMIT)?;
    Ok(Some(ImportedFile { filename, source }))
}

#[tauri::command]
async fn export_file(window: WebviewWindow, request: Request<'_>) -> Result<bool, String> {
    require_editor(&window)?;
    let name = request.headers().get("x-ohmwork-filename").and_then(|header| header.to_str().ok())
        .ok_or("The export file name is missing")?;
    if name.is_empty() || name.len() > 200 || name.contains(['/', '\\', ':']) {
        return Err("The export file name is invalid".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected export bytes".into()) };
    let extension = Path::new(name).extension().and_then(|ext| ext.to_str()).unwrap_or("txt");
    let Some(selection) = window.dialog().file().set_parent(&window).set_file_name(name)
        .add_filter("Ohmwork export", &[extension]).blocking_save_file() else { return Ok(false) };
    let path = selection.into_path().map_err(|e| e.to_string())?;
    atomic_write(&path, bytes)?;
    Ok(true)
}

#[tauri::command]
async fn workspace_start(window: WebviewWindow, workspace: State<'_, Workspace>) -> Result<(), String> {
    require_editor(&window)?;
    workspace.start(&service_dir(&window)?, &data_dir(&window)?.join("workspace"))
}

#[tauri::command]
async fn workspace_stop(window: WebviewWindow, workspace: State<'_, Workspace>) -> Result<(), String> {
    require_editor(&window)?;
    workspace.stop()
}

#[tauri::command]
async fn workspace_connection(window: WebviewWindow, workspace: State<'_, Workspace>) -> Result<Connection, String> {
    require_editor(&window)?;
    workspace.connection(&service_dir(&window)?)
}

#[tauri::command]
async fn workspace_request(window: WebviewWindow, workspace: State<'_, Workspace>, path: String, method: String, data: Option<Value>) -> Result<Value, String> {
    require_editor(&window)?;
    workspace.request(&path, &method, data)
}

#[tauri::command]
fn ready_to_save(window: WebviewWindow, close: State<'_, CloseState>) -> Result<(), String> {
    require_editor(&window)?;
    close.ready.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
fn finish_close(window: WebviewWindow, close: State<'_, CloseState>, proceed: bool) -> Result<(), String> {
    require_editor(&window)?;
    if close.closing.swap(false, Ordering::SeqCst) && proceed {
        window.app_handle().exit(0);
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(Workspace::default())
        .manage(CloseState::default())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title(&format!("Ohmwork Circuit Studio {}", app.package_info().version));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let close = window.state::<CloseState>();
                if window.label() == "main" && close.ready.load(Ordering::SeqCst) {
                    api.prevent_close();
                    if !close.closing.swap(true, Ordering::SeqCst) && window.emit(CLOSE_EVENT, ()).is_err() {
                        window.app_handle().exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![load_library, save_library, import_file, export_file,
            workspace_start, workspace_stop, workspace_connection, workspace_request, ready_to_save, finish_close])
        .build(tauri::generate_context!())
        .expect("could not create the Ohmwork desktop application")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                let _ = app.state::<Workspace>().stop();
            }
        });
}
