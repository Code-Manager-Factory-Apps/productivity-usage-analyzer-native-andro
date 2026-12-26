use crate::p2p::crypto::{
    decrypt_payload, derive_room_beacon_tag, derive_room_key, encrypt_payload, format_room_code,
    EncryptedFrame,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_FRAME_BYTES: usize = 2 * 1024 * 1024; // 2 MiB safety cap

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryBeacon {
    pub room_tag: String,
    pub device_id: String,
    pub display_name: String,
    pub tcp_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanPacketEnvelope {
    pub sender_device_id: String,
    pub sender_name: String,
    pub payload_json: String,
    pub sent_at_epoch_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDeviceRecord {
    pub device_id: String,
    pub display_name: String,
    pub room_code: String,
    pub tcp_addr: Option<String>,
    pub paired_at_epoch_ms: u64,
    pub last_sync_epoch_ms: Option<u64>,
}

#[derive(Debug)]
pub enum LanSyncError {
    Io(std::io::Error),
    Crypto(String),
    Serialization(String),
    DeviceRevoked(String),
    FrameTooLarge,
}

impl std::fmt::Display for LanSyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LanSyncError::Io(e) => write!(f, "LAN I/O error: {e}"),
            LanSyncError::Crypto(e) => write!(f, "LAN crypto error: {e}"),
            LanSyncError::Serialization(e) => write!(f, "LAN serialization error: {e}"),
            LanSyncError::DeviceRevoked(id) => write!(f, "Device {id} is unpaired/revoked"),
            LanSyncError::FrameTooLarge => write!(f, "Encrypted frame exceeds 2 MiB limit"),
        }
    }
}

impl std::error::Error for LanSyncError {}

impl From<std::io::Error> for LanSyncError {
    fn from(err: std::io::Error) -> Self {
        LanSyncError::Io(err)
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone)]
struct SharedNodeState {
    room_code: String,
    room_key: [u8; 32],
    beacon_tag: String,
    device_id: String,
    paired_devices: Arc<Mutex<HashMap<String, PairedDeviceRecord>>>,
    revoked_devices: Arc<Mutex<HashSet<String>>>,
    inbox: Arc<Mutex<Vec<LanPacketEnvelope>>>,
    shutdown: Arc<AtomicBool>,
}

/// Ephemeral local-LAN TCP + UDP beacon P2P sync node with AEAD encryption
/// and 1-tap device revocation.
pub struct LanSyncNode {
    state: SharedNodeState,
    display_name: String,
    local_addr: SocketAddr,
    accept_thread: Option<JoinHandle<()>>,
}

impl LanSyncNode {
    /// Start an ephemeral TCP listener bound to `bind_ip` (e.g. `"127.0.0.1"` or `"0.0.0.0"`).
    pub fn start(
        bind_ip: &str,
        room_code: &str,
        salt_hex: &str,
        device_id: &str,
        display_name: &str,
    ) -> Result<Self, LanSyncError> {
        let formatted_room = format_room_code(room_code);
        let room_key = derive_room_key(&formatted_room, salt_hex)
            .map_err(|e| LanSyncError::Crypto(e.to_string()))?;
        let beacon_tag = derive_room_beacon_tag(&formatted_room, salt_hex)
            .map_err(|e| LanSyncError::Crypto(e.to_string()))?;

        let listener = TcpListener::bind((bind_ip, 0))?;
        listener.set_nonblocking(true)?;
        let local_addr = listener.local_addr()?;

        let state = SharedNodeState {
            room_code: formatted_room,
            room_key,
            beacon_tag,
            device_id: device_id.to_string(),
            paired_devices: Arc::new(Mutex::new(HashMap::new())),
            revoked_devices: Arc::new(Mutex::new(HashSet::new())),
            inbox: Arc::new(Mutex::new(Vec::new())),
            shutdown: Arc::new(AtomicBool::new(false)),
        };

        let thread_state = state.clone();
        let accept_thread = thread::spawn(move || {
            while !thread_state.shutdown.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, peer_addr)) => {
                        let _ = handle_incoming_tcp(stream, peer_addr, &thread_state);
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(15));
                    }
                    Err(_) => break,
                }
            }
        });

        Ok(Self {
            state,
            display_name: display_name.to_string(),
            local_addr,
            accept_thread: Some(accept_thread),
        })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.local_addr
    }

    pub fn beacon_tag(&self) -> &str {
        &self.state.beacon_tag
    }

    /// Broadcast or send a UDP discovery beacon containing only the non-secret room tag.
    pub fn send_discovery_beacon(&self, target: SocketAddr) -> Result<(), LanSyncError> {
        let udp = UdpSocket::bind("0.0.0.0:0")?;
        let _ = udp.set_broadcast(true);
        let beacon = DiscoveryBeacon {
            room_tag: self.state.beacon_tag.clone(),
            device_id: self.state.device_id.clone(),
            display_name: self.display_name.clone(),
            tcp_port: self.local_addr.port(),
        };
        let bytes =
            serde_json::to_vec(&beacon).map_err(|e| LanSyncError::Serialization(e.to_string()))?;
        udp.send_to(&bytes, target)?;
        Ok(())
    }

    /// Validate a received UDP discovery beacon against this room's tag and revocation list.
    pub fn accept_discovery_beacon(
        &self,
        raw_bytes: &[u8],
        source_ip: std::net::IpAddr,
    ) -> Option<PairedDeviceRecord> {
        let beacon: DiscoveryBeacon = serde_json::from_slice(raw_bytes).ok()?;
        if beacon.room_tag != self.state.beacon_tag || beacon.device_id == self.state.device_id {
            return None;
        }
        if self
            .state
            .revoked_devices
            .lock()
            .ok()?
            .contains(&beacon.device_id)
        {
            return None;
        }
        let peer_addr = SocketAddr::new(source_ip, beacon.tcp_port).to_string();
        let record = PairedDeviceRecord {
            device_id: beacon.device_id.clone(),
            display_name: beacon.display_name,
            room_code: self.state.room_code.clone(),
            tcp_addr: Some(peer_addr),
            paired_at_epoch_ms: now_epoch_ms(),
            last_sync_epoch_ms: None,
        };
        if let Ok(mut map) = self.state.paired_devices.lock() {
            map.entry(beacon.device_id).or_insert_with(|| record.clone());
        }
        Some(record)
    }

    /// Encrypt and send a JSON payload to a peer's TCP address using ChaCha20-Poly1305 AEAD.
    pub fn send_encrypted_packet(
        &self,
        peer_addr: SocketAddr,
        payload_json: &str,
    ) -> Result<(), LanSyncError> {
        let envelope = LanPacketEnvelope {
            sender_device_id: self.state.device_id.clone(),
            sender_name: self.display_name.clone(),
            payload_json: payload_json.to_string(),
            sent_at_epoch_ms: now_epoch_ms(),
        };
        let plaintext = serde_json::to_vec(&envelope)
            .map_err(|e| LanSyncError::Serialization(e.to_string()))?;
        let frame = encrypt_payload(
            &self.state.room_key,
            self.state.room_code.as_bytes(),
            &plaintext,
        )
        .map_err(|e| LanSyncError::Crypto(e.to_string()))?;
        let frame_bytes =
            serde_json::to_vec(&frame).map_err(|e| LanSyncError::Serialization(e.to_string()))?;
        if frame_bytes.len() > MAX_FRAME_BYTES {
            return Err(LanSyncError::FrameTooLarge);
        }

        let mut stream = TcpStream::connect_timeout(&peer_addr, Duration::from_secs(3))?;
        let len_prefix = (frame_bytes.len() as u32).to_be_bytes();
        stream.write_all(&len_prefix)?;
        stream.write_all(&frame_bytes)?;
        stream.flush()?;
        Ok(())
    }

    /// Send an encrypted packet to a specific paired device, blocking if it has been revoked.
    pub fn send_to_paired_device(
        &self,
        target_device_id: &str,
        payload_json: &str,
    ) -> Result<(), LanSyncError> {
        if self.is_device_revoked(target_device_id) {
            return Err(LanSyncError::DeviceRevoked(target_device_id.to_string()));
        }
        let addr_str = self
            .state
            .paired_devices
            .lock()
            .ok()
            .and_then(|m| m.get(target_device_id).and_then(|d| d.tcp_addr.clone()))
            .ok_or_else(|| {
                LanSyncError::Io(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "Paired device has no known LAN address",
                ))
            })?;
        let addr: SocketAddr = addr_str
            .parse()
            .map_err(|_| LanSyncError::Serialization("Invalid peer socket address".into()))?;
        self.send_encrypted_packet(addr, payload_json)
    }

    /// 1-tap unpair: removes the device and revokes its ID so all future sync is blocked.
    pub fn unpair_device(&self, device_id: &str) {
        if let Ok(mut map) = self.state.paired_devices.lock() {
            map.remove(device_id);
        }
        if let Ok(mut revoked) = self.state.revoked_devices.lock() {
            revoked.insert(device_id.to_string());
        }
    }

    pub fn is_device_revoked(&self, device_id: &str) -> bool {
        self.state
            .revoked_devices
            .lock()
            .map(|r| r.contains(device_id))
            .unwrap_or(false)
    }

    pub fn paired_devices(&self) -> Vec<PairedDeviceRecord> {
        self.state
            .paired_devices
            .lock()
            .map(|m| m.values().cloned().collect())
            .unwrap_or_default()
    }

    pub fn drain_inbox(&self) -> Vec<LanPacketEnvelope> {
        self.state
            .inbox
            .lock()
            .map(|mut q| std::mem::take(&mut *q))
            .unwrap_or_default()
    }
}

impl Drop for LanSyncNode {
    fn drop(&mut self) {
        self.state.shutdown.store(true, Ordering::Relaxed);
        if let Some(handle) = self.accept_thread.take() {
            let _ = handle.join();
        }
    }
}

fn handle_incoming_tcp(
    mut stream: TcpStream,
    peer_addr: SocketAddr,
    state: &SharedNodeState,
) -> Result<(), LanSyncError> {
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;

    let mut len_buf = [0u8; 4];
    stream.read_exact(&mut len_buf)?;
    let frame_len = u32::from_be_bytes(len_buf) as usize;
    if frame_len == 0 || frame_len > MAX_FRAME_BYTES {
        return Err(LanSyncError::FrameTooLarge);
    }

    let mut frame_buf = vec![0u8; frame_len];
    stream.read_exact(&mut frame_buf)?;
    let frame: EncryptedFrame =
        serde_json::from_slice(&frame_buf).map_err(|e| LanSyncError::Serialization(e.to_string()))?;

    let plaintext = decrypt_payload(&state.room_key, state.room_code.as_bytes(), &frame)
        .map_err(|e| LanSyncError::Crypto(e.to_string()))?;
    let envelope: LanPacketEnvelope =
        serde_json::from_slice(&plaintext).map_err(|e| LanSyncError::Serialization(e.to_string()))?;

    if envelope.sender_device_id == state.device_id {
        return Ok(());
    }

    // Immediate revocation check
    if state
        .revoked_devices
        .lock()
        .map(|r| r.contains(&envelope.sender_device_id))
        .unwrap_or(false)
    {
        return Err(LanSyncError::DeviceRevoked(envelope.sender_device_id));
    }

    let now = now_epoch_ms();
    if let Ok(mut map) = state.paired_devices.lock() {
        let entry = map
            .entry(envelope.sender_device_id.clone())
            .or_insert_with(|| PairedDeviceRecord {
                device_id: envelope.sender_device_id.clone(),
                display_name: envelope.sender_name.clone(),
                room_code: state.room_code.clone(),
                tcp_addr: Some(peer_addr.to_string()),
                paired_at_epoch_ms: now,
                last_sync_epoch_ms: Some(now),
            });
        entry.last_sync_epoch_ms = Some(now);
        entry.display_name = envelope.sender_name.clone();
    }

    if let Ok(mut inbox) = state.inbox.lock() {
        inbox.push(envelope);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::p2p::crypto::{generate_room_code, generate_salt_hex};

    #[test]
    fn two_peers_discover_and_sync_encrypted_report_over_tcp() {
        let room_code = generate_room_code();
        let salt_hex = generate_salt_hex();

        let peer_a = LanSyncNode::start("127.0.0.1", &room_code, &salt_hex, "dev-a", "Alice")
            .expect("start peer A");
        let peer_b = LanSyncNode::start("127.0.0.1", &room_code, &salt_hex, "dev-b", "Bob")
            .expect("start peer B");

        // UDP discovery beacon round-trip
        let udp_rx = UdpSocket::bind("127.0.0.1:0").expect("bind udp rx");
        udp_rx
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        peer_a
            .send_discovery_beacon(udp_rx.local_addr().unwrap())
            .expect("send beacon");
        let mut buf = [0u8; 1024];
        let (n, src) = udp_rx.recv_from(&mut buf).expect("recv beacon");
        let discovered = peer_b
            .accept_discovery_beacon(&buf[..n], src.ip())
            .expect("peer B should accept matching room beacon");
        assert_eq!(discovered.device_id, "dev-a");

        // Encrypted TCP report sync from A -> B
        let report_payload = r#"{"sessionId":"s-1","focusScore":88,"switchesPerHour":12}"#;
        peer_a
            .send_encrypted_packet(peer_b.local_addr(), report_payload)
            .expect("send encrypted packet");

        let mut received = Vec::new();
        for _ in 0..40 {
            received = peer_b.drain_inbox();
            if !received.is_empty() {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(received.len(), 1);
        assert_eq!(received[0].sender_device_id, "dev-a");
        assert_eq!(received[0].payload_json, report_payload);

        // Unpair immediately blocks further sync from dev-a
        peer_b.unpair_device("dev-a");
        assert!(peer_b.is_device_revoked("dev-a"));
        assert!(peer_b.paired_devices().is_empty());

        peer_a
            .send_encrypted_packet(peer_b.local_addr(), r#"{"sessionId":"s-2"}"#)
            .expect("tcp send completes at socket layer");
        thread::sleep(Duration::from_millis(60));
        assert!(
            peer_b.drain_inbox().is_empty(),
            "revoked peer packet must be blocked"
        );
    }
}
