pub mod p2p;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformCapabilitiesPayload {
    pub platform: &'static str,
    pub capture_mode: &'static str,
    pub supports_system_wide_active_app: bool,
    pub supports_system_wide_typing_count: bool,
    pub supports_system_wide_pointer_count: bool,
    pub supports_system_wide_idle: bool,
    pub permission_granted: bool,
    pub degradation_reason: Option<&'static str>,
}

/// Reports truthful OS-level capture capabilities without faking unsupported metrics.
#[tauri::command]
fn get_platform_capabilities() -> PlatformCapabilitiesPayload {
    #[cfg(target_os = "macos")]
    {
        PlatformCapabilitiesPayload {
            platform: "macos",
            capture_mode: "system_wide",
            supports_system_wide_active_app: true,
            supports_system_wide_typing_count: true,
            supports_system_wide_pointer_count: true,
            supports_system_wide_idle: true,
            permission_granted: false,
            degradation_reason: None,
        }
    }
    #[cfg(target_os = "windows")]
    {
        PlatformCapabilitiesPayload {
            platform: "windows",
            capture_mode: "system_wide",
            supports_system_wide_active_app: true,
            supports_system_wide_typing_count: true,
            supports_system_wide_pointer_count: true,
            supports_system_wide_idle: true,
            permission_granted: true,
            degradation_reason: None,
        }
    }
    #[cfg(target_os = "ios")]
    {
        PlatformCapabilitiesPayload {
            platform: "ios",
            capture_mode: "in_app_degraded",
            supports_system_wide_active_app: false,
            supports_system_wide_typing_count: false,
            supports_system_wide_pointer_count: false,
            supports_system_wide_idle: false,
            permission_granted: true,
            degradation_reason: Some(
                "iOS does not allow background apps to observe other apps or system-wide input. CadenceLens uses in-app focus sessions and CSV/JSON log import.",
            ),
        }
    }
    #[cfg(target_os = "android")]
    {
        PlatformCapabilitiesPayload {
            platform: "android",
            capture_mode: "in_app_degraded",
            supports_system_wide_active_app: false,
            supports_system_wide_typing_count: false,
            supports_system_wide_pointer_count: false,
            supports_system_wide_idle: false,
            permission_granted: true,
            degradation_reason: Some(
                "Android sandboxing restricts system-wide input counters without special system access. CadenceLens uses in-app focus sessions and CSV/JSON log import.",
            ),
        }
    }
    #[cfg(not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "ios",
        target_os = "android"
    )))]
    {
        PlatformCapabilitiesPayload {
            platform: "linux",
            capture_mode: "in_app_degraded",
            supports_system_wide_active_app: false,
            supports_system_wide_typing_count: false,
            supports_system_wide_pointer_count: false,
            supports_system_wide_idle: false,
            permission_granted: true,
            degradation_reason: Some(
                "System-wide capture is unavailable in this environment; using in-app session tracking and CSV/JSON import.",
            ),
        }
    }
}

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
