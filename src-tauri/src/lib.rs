pub mod capture;
pub mod commands;

use commands::CaptureStateHandle;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(CaptureStateHandle::new())
        .invoke_handler(tauri::generate_handler![
            commands::get_platform_capabilities,
            commands::get_capture_status,
            commands::start_capture,
            commands::pause_capture,
            commands::resume_capture,
            commands::stop_capture,
            commands::update_capture_consent,
            commands::poll_capture_sample,
            commands::record_in_app_keystroke,
            commands::record_in_app_pointer,
            commands::set_in_app_activity,
            commands::get_captured_samples,
            commands::clear_captured_samples,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CadenceLens");
}
