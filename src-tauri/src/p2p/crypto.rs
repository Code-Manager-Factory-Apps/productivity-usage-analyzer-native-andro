use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    ChaCha20Poly1305, Key, Nonce,
};
use hkdf::Hkdf;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt;

const ROOM_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const HKDF_INFO: &[u8] = b"cadencelens-p2p-aead-v1";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CryptoError {
    InvalidRoomCode,
    InvalidSalt,
    InvalidNonce,
    InvalidCiphertext,
    AuthenticationFailed,
}

impl fmt::Display for CryptoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CryptoError::InvalidRoomCode => write!(f, "Invalid room code"),
            CryptoError::InvalidSalt => write!(f, "Invalid salt hex"),
            CryptoError::InvalidNonce => write!(f, "Invalid AEAD nonce"),
            CryptoError::InvalidCiphertext => write!(f, "Invalid ciphertext encoding"),
            CryptoError::AuthenticationFailed => {
                write!(f, "AEAD authentication failed (tampered payload or wrong room key)")
            }
        }
    }
}

impl std::error::Error for CryptoError {}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedFrame {
    pub nonce_hex: String,
    pub ciphertext_hex: String,
}

/// Normalize a short room code by uppercasing and stripping non-alphanumeric characters.
pub fn normalize_room_code(room_code: &str) -> String {
    room_code
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// Format a 6-character room code as `XXX-XXX`.
pub fn format_room_code(room_code: &str) -> String {
    let norm = normalize_room_code(room_code);
    if norm.len() == 6 {
        format!("{}-{}", &norm[..3], &norm[3..])
    } else {
        norm
    }
}

/// Generate a random 6-character room code (`XXX-XXX`).
pub fn generate_room_code() -> String {
    let mut bytes = [0u8; 6];
    OsRng.fill_bytes(&mut bytes);
    let raw: String = bytes
        .iter()
        .map(|b| ROOM_ALPHABET[(*b as usize) % ROOM_ALPHABET.len()] as char)
        .collect();
    format_room_code(&raw)
}

/// Generate a random 16-byte (32-hex-char) salt.
pub fn generate_salt_hex() -> String {
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Derive a 256-bit ChaCha20-Poly1305 key from a short room code and hex salt via HKDF-SHA256.
pub fn derive_room_key(room_code: &str, salt_hex: &str) -> Result<[u8; 32], CryptoError> {
    let norm = normalize_room_code(room_code);
    if norm.len() < 4 || norm.len() > 16 {
        return Err(CryptoError::InvalidRoomCode);
    }
    let salt_bytes = hex::decode(salt_hex.trim()).map_err(|_| CryptoError::InvalidSalt)?;
    if salt_bytes.len() < 8 {
        return Err(CryptoError::InvalidSalt);
    }

    let hk = Hkdf::<Sha256>::new(Some(&salt_bytes), norm.as_bytes());
    let mut okm = [0u8; 32];
    hk.expand(HKDF_INFO, &mut okm)
        .map_err(|_| CryptoError::InvalidRoomCode)?;
    Ok(okm)
}

/// Derive a non-secret 16-byte room discovery tag so UDP beacons never broadcast the room code.
pub fn derive_room_beacon_tag(room_code: &str, salt_hex: &str) -> Result<String, CryptoError> {
    let norm = normalize_room_code(room_code);
    if norm.len() < 4 {
        return Err(CryptoError::InvalidRoomCode);
    }
    let salt_bytes = hex::decode(salt_hex.trim()).map_err(|_| CryptoError::InvalidSalt)?;
    if salt_bytes.len() < 8 {
        return Err(CryptoError::InvalidSalt);
    }

    let mut hasher = Sha256::new();
    hasher.update(b"cadencelens-beacon-v1:");
    hasher.update(norm.as_bytes());
    hasher.update(b":");
    hasher.update(&salt_bytes);
    let digest = hasher.finalize();
    Ok(hex::encode(&digest[..16]))
}

/// Encrypt plaintext with ChaCha20-Poly1305 AEAD and a fresh random 96-bit nonce.
pub fn encrypt_payload(
    key_bytes: &[u8; 32],
    aad: &[u8],
    plaintext: &[u8],
) -> Result<EncryptedFrame, CryptoError> {
    let cipher = ChaCha20Poly1305::new(Key::from_slice(key_bytes));
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| CryptoError::AuthenticationFailed)?;

    Ok(EncryptedFrame {
        nonce_hex: hex::encode(nonce_bytes),
        ciphertext_hex: hex::encode(ciphertext),
    })
}

/// Decrypt an AEAD-encrypted frame, rejecting any tampering or key/AAD mismatch.
pub fn decrypt_payload(
    key_bytes: &[u8; 32],
    aad: &[u8],
    frame: &EncryptedFrame,
) -> Result<Vec<u8>, CryptoError> {
    let nonce_bytes = hex::decode(&frame.nonce_hex).map_err(|_| CryptoError::InvalidNonce)?;
    if nonce_bytes.len() != 12 {
        return Err(CryptoError::InvalidNonce);
    }
    let ciphertext =
        hex::decode(&frame.ciphertext_hex).map_err(|_| CryptoError::InvalidCiphertext)?;

    let cipher = ChaCha20Poly1305::new(Key::from_slice(key_bytes));
    let nonce = Nonce::from_slice(&nonce_bytes);

    cipher
        .decrypt(
            nonce,
            Payload {
                msg: &ciphertext,
                aad,
            },
        )
        .map_err(|_| CryptoError::AuthenticationFailed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aead_round_trip_with_room_code_and_salt() {
        let room_code = "k7m 4px";
        let salt_hex = generate_salt_hex();
        let key_host = derive_room_key(room_code, &salt_hex).expect("derive host key");
        let key_peer = derive_room_key("K7M-4PX", &salt_hex).expect("derive peer key");
        assert_eq!(key_host, key_peer);

        let aad = b"K7M-4PX";
        let message = b"{\"packetId\":\"pkt-1\",\"focusScore\":84}";
        let frame = encrypt_payload(&key_host, aad, message).expect("encrypt");
        let decrypted = decrypt_payload(&key_peer, aad, &frame).expect("decrypt");
        assert_eq!(decrypted, message);
    }

    #[test]
    fn tamper_and_wrong_key_are_rejected() {
        let salt_hex = generate_salt_hex();
        let key = derive_room_key("ABC-DEF", &salt_hex).unwrap();
        let wrong_key = derive_room_key("XYZ-123", &salt_hex).unwrap();
        let aad = b"ABC-DEF";
        let frame = encrypt_payload(&key, aad, b"sensitive-report").unwrap();

        // Wrong room key must fail
        assert_eq!(
            decrypt_payload(&wrong_key, aad, &frame),
            Err(CryptoError::AuthenticationFailed)
        );

        // Wrong AAD must fail
        assert_eq!(
            decrypt_payload(&key, b"OTHER", &frame),
            Err(CryptoError::AuthenticationFailed)
        );

        // Tampered ciphertext byte must fail
        let mut tampered = frame.clone();
        let mut bytes = hex::decode(&tampered.ciphertext_hex).unwrap();
        bytes[0] ^= 0xff;
        tampered.ciphertext_hex = hex::encode(bytes);
        assert_eq!(
            decrypt_payload(&key, aad, &tampered),
            Err(CryptoError::AuthenticationFailed)
        );
    }
}
