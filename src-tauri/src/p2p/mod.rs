pub mod crypto;
pub mod lan_sync;

use lan_sync::{LanPacketEnvelope, LanSyncNode, PairedDeviceRecord};
use serde::Serialize;
use std::net::SocketAddr;
use std::sync::Mutex;
use tauri::State;

#[derive(Default)]
pub struct P2pRuntimeState {
    node: Mutex<Option<LanSyncNode>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRoomResult {
    pub room_code: String,
    pub lan_host: String,
    pub lan_port: u16,
    pub beacon_tag: String,
}

#[tauri::command]
pub fn p2p_start_room(
    state: State<'_, P2pRuntimeState>,
    room_code: String,
    salt_hex: String,
    device_id: String,
    display_name: String,
) -> Result<StartRoomResult, String> {
    let node = LanSyncNode::start("0.0.0.0", &room_code, &salt_hex, &device_id, &display_name)
        .map_err(|e| e.to_string())?;
    let addr = node.local_addr();
    let result = StartRoomResult {
        room_code: crypto::format_room_code(&room_code),
        lan_host: addr.ip().to_string(),
        lan_port: addr.port(),
        beacon_tag: node.beacon_tag().to_string(),
    };
    let mut guard = state.node.lock().map_err(|_| "P2P state lock poisoned")?;
    *guard = Some(node);
    Ok(result)
}

#[tauri::command]
pub fn p2p_join_room(
    state: State<'_, P2pRuntimeState>,
    room_code: String,
    salt_hex: String,
    device_id: String,
    display_name: String,
    lan_host: Option<String>,
    lan_port: Option<u16>,
) -> Result<StartRoomResult, String> {
    let node = LanSyncNode::start("0.0.0.0", &room_code, &salt_hex, &device_id, &display_name)
        .map_err(|e| e.to_string())?;
    if let (Some(host), Some(port)) = (lan_host, lan_port) {
        if let Ok(addr) = format!("{host}:{port}").parse::<SocketAddr>() {
            let _ = node.send_discovery_beacon(addr);
        }
    }
    let addr = node.local_addr();
    let result = StartRoomResult {
        room_code: crypto::format_room_code(&room_code),
        lan_host: addr.ip().to_string(),
        lan_port: addr.port(),
        beacon_tag: node.beacon_tag().to_string(),
    };
    let mut guard = state.node.lock().map_err(|_| "P2P state lock poisoned")?;
    *guard = Some(node);
    Ok(result)
}

#[tauri::command]
pub fn p2p_broadcast_packet(
    state: State<'_, P2pRuntimeState>,
    packet: serde_json::Value,
) -> Result<usize, String> {
    let guard = state.node.lock().map_err(|_| "P2P state lock poisoned")?;
    let node = guard.as_ref().ok_or("No active P2P LAN node")?;
    let payload_json = serde_json::to_string(&packet).map_err(|e| e.to_string())?;
    let mut sent = 0usize;
    for peer in node.paired_devices() {
        if node.send_to_paired_device(&peer.device_id, &payload_json).is_ok() {
            sent += 1;
        }
    }
    Ok(sent)
}

#[tauri::command]
pub fn p2p_poll_inbox(state: State<'_, P2pRuntimeState>) -> Result<Vec<LanPacketEnvelope>, String> {
    let guard = state.node.lock().map_err(|_| "P2P state lock poisoned")?;
    let node = match guard.as_ref() {
        Some(n) => n,
        None => return Ok(Vec::new()),
    };
    Ok(node.drain_inbox())
}

#[tauri::command]
pub fn p2p_get_paired_devices(
    state: State<'_, P2pRuntimeState>,
) -> Result<Vec<PairedDeviceRecord>, String> {
    let guard = state.node.lock().map_err(|_| "P2P state lock poisoned")?;
    let node = match guard.as_ref() {
        Some(n) => n,
        None => return Ok(Vec::new()),
    };
    Ok(node.paired_devices())
}

#[tauri::command]
pub fn p2p_unpair_device(
    state: State<'_, P2pRuntimeState>,
    device_id: String,
) -> Result<(), String> {
    let guard = state.node.lock().map_err(|_| "P2P state lock poisoned")?;
    if let Some(node) = guard.as_ref() {
        node.unpair_device(&device_id);
    }
    Ok(())
}
