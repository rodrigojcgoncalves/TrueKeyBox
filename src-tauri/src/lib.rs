use rb_library::{LibrarySnapshot, RekordboxLibrary};

#[tauri::command]
fn load_library_summary() -> Result<LibrarySnapshot, String> {
    RekordboxLibrary::load_default().map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![load_library_summary])
        .run(tauri::generate_context!())
        .expect("erro ao arrancar aplicacao Keybox");
}
