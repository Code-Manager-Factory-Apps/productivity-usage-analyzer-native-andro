pub mod p2p;

use serde::Serialize;

use commands::CaptureStateHandle;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(p2p::P2pRuntimeState::default())
        .invoke_handler(tauri::generate_handler![
            get_platform_capabilities,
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
