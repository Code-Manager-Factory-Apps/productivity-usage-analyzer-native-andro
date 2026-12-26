pub mod capture;
pub mod commands;
pub mod p2p;
pub mod storage_cmd;

use commands::CaptureStateHandle;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(CaptureStateHandle::default())
        .manage(p2p::P2pRuntimeState::default())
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
            storage_cmd::read_storage_file,
            storage_cmd::write_storage_file,
            storage_cmd::delete_storage_file,
            storage_cmd::write_export_file,
            storage_cmd::write_export_bytes,
            p2p::p2p_start_room,
            p2p::p2p_join_room,
            p2p::p2p_broadcast_packet,
            p2p::p2p_poll_inbox,
            p2p::p2p_get_paired_devices,
            p2p::p2p_unpair_device,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CadenceLens");
}
