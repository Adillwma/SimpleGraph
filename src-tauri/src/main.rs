#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;

use files::{Files, Handle};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Emitter, Manager, State, WebviewWindow, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

/// A file named on the command line, e.g. by "Open with" in the file manager.
#[tauri::command]
fn startup_file(files: State<Files>) -> Option<Handle> {
    let path = std::env::args_os().nth(1)?;
    let path = std::path::absolute(path).ok()?;
    path.is_file().then(|| files.grant(path))
}

#[tauri::command]
async fn pick_open(app: AppHandle, files: State<'_, Files>) -> Result<Option<Handle>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter(
            "Data and SimpleGraph projects",
            &["sgraph", "csv", "tsv", "txt", "dat", "xlsx"],
        )
        .add_filter("All files", &["*"])
        .blocking_pick_file();
    match picked {
        Some(p) => Ok(Some(files.grant(p.into_path().map_err(|e| e.to_string())?))),
        None => Ok(None),
    }
}

#[tauri::command]
async fn pick_save(
    app: AppHandle,
    files: State<'_, Files>,
    name: String,
    label: String,
    ext: String,
) -> Result<Option<Handle>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter(label, &[ext.as_str()])
        .set_file_name(name)
        .blocking_save_file();
    match picked {
        Some(p) => {
            let p = p.into_path().map_err(|e| e.to_string())?;
            Ok(Some(files.grant(files::with_extension(p, &ext))))
        }
        None => Ok(None),
    }
}

#[tauri::command]
async fn read_file(files: State<'_, Files>, id: u32) -> Result<Response, String> {
    let path = files.path(id)?;
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|e| format!("Couldn't read {}: {e}", path.display()))
}

/// Changes whenever the file does; used to follow a file an instrument is writing.
#[tauri::command]
fn file_stamp(files: State<Files>, id: u32) -> Result<String, String> {
    files::stamp(&files.path(id)?)
}

fn body<'a>(request: &'a Request<'_>) -> Result<(u32, &'a [u8]), String> {
    let id = request
        .headers()
        .get("x-file-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or("missing file id")?;
    match request.body() {
        InvokeBody::Raw(bytes) => Ok((id, bytes)),
        _ => Err("expected raw bytes".into()),
    }
}

#[tauri::command]
async fn write_file(files: State<'_, Files>, request: Request<'_>) -> Result<(), String> {
    let (id, bytes) = body(&request)?;
    files::write_atomic(&files.path(id)?, bytes)
}

/// Writes `<figure>.csv` beside an exported figure and never replaces an existing file.
/// Returns the name that was used.
#[tauri::command]
async fn write_data_beside(
    files: State<'_, Files>,
    request: Request<'_>,
) -> Result<String, String> {
    let (id, bytes) = body(&request)?;
    files::write_beside(&files.path(id)?, "csv", bytes)
}

#[tauri::command]
fn set_pinned(window: WebviewWindow, pinned: bool) -> Result<(), String> {
    window.set_always_on_top(pinned).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_title(window: WebviewWindow, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|e| e.to_string())
}

#[derive(Default)]
struct Closing {
    unsaved: AtomicBool,
    /// The interface was told about a close request and has not reacted yet.
    waiting: AtomicBool,
}

#[tauri::command]
fn set_unsaved(closing: State<Closing>, unsaved: bool) {
    closing.unsaved.store(unsaved, SeqCst);
}

#[tauri::command]
fn close_seen(closing: State<Closing>) {
    closing.waiting.store(false, SeqCst);
}

#[tauri::command]
fn close_window(window: WebviewWindow) -> Result<(), String> {
    window.destroy().map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Files::default())
        .manage(Closing::default())
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let closing = window.state::<Closing>();
                // If the interface never answered the last request it has hung, so a second
                // attempt closes the window rather than trapping the user.
                if closing.unsaved.load(SeqCst)
                    && !closing.waiting.swap(true, SeqCst)
                    && window.emit("close-requested", ()).is_ok()
                {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            startup_file,
            pick_open,
            pick_save,
            read_file,
            file_stamp,
            write_file,
            write_data_beside,
            set_pinned,
            set_title,
            set_unsaved,
            close_seen,
            close_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running SimpleGraph");
}
