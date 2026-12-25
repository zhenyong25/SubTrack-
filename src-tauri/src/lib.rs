// A thin native window around the deployed SubTrack site. The page itself is remote and gets no
// access to Tauri's IPC (capabilities/default.json grants nothing to remote origins), so the shell
// adds no attack surface beyond what the browser already has.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running SubTrack");
}
