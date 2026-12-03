// NotaCAD for Windows: a window around the same offline page the browser version uses.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use tauri::{ipc::Response, State, WebviewWindowBuilder};

/// The file Windows asked us to open, if any. The page cannot ask for any other path.
struct Launch(Option<PathBuf>);

const MAX_BYTES: u64 = 1024 * 1024 * 1024;

#[tauri::command]
fn launch_name(launch: State<Launch>) -> Option<String> {
    let path = launch.0.as_ref()?;
    Some(path.file_name()?.to_string_lossy().into_owned())
}

#[tauri::command(async)]
fn launch_bytes(launch: State<Launch>) -> Result<Response, String> {
    let path = launch.0.as_ref().ok_or("No file was given.")?;
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_BYTES {
        return Err("The file is larger than 1 GB.".into());
    }
    std::fs::read(path).map(Response::new).map_err(|e| e.to_string())
}

fn main() {
    let file = std::env::args_os()
        .nth(1)
        .filter(|a| !a.to_string_lossy().starts_with('-'))
        .map(PathBuf::from);
    tauri::Builder::default()
        .manage(Launch(file))
        .invoke_handler(tauri::generate_handler![launch_name, launch_bytes])
        .setup(|app| {
            let config = app.config().app.windows[0].clone();
            WebviewWindowBuilder::from_config(app, &config)?
                // The window never leaves the built-in page.
                .on_navigation(|url| url.host_str() == Some("tauri.localhost"))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("NotaCAD could not start");
}
