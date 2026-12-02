//! Encryption at rest primitives.
//!
//! Storage contract:
//! - text fields: XChaCha20-Poly1305 with a random 24-byte nonce, AAD bound to
//!   user, field, and record id;
//! - media files: magic `PPIPAC1` + 24-byte nonce + ciphertext;
//! - existing media is never re-encrypted in place; deletion is logical.
//!
//! This is encryption at rest, not end-to-end encryption. See docs/SECURITY.md.

#![allow(dead_code)]

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rand::RngCore;
use thiserror::Error;
use zeroize::Zeroizing;

pub const KEY_LEN: usize = 32;
pub const NONCE_LEN: usize = 24;
pub const MEDIA_MAGIC: &[u8; 7] = b"PPIPAC1";
pub const AAD_PREFIX: &str = "ppipac:v1";

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("invalid key length (expected 32 bytes)")]
    InvalidKey,
    #[error("ciphertext is malformed")]
    Malformed,
    #[error("decryption failed")]
    Decrypt,
}

/// A 32-byte data-encryption key that is wiped on drop.
pub type Dek = Zeroizing<[u8; KEY_LEN]>;

pub fn generate_dek() -> Dek {
    let mut key = [0_u8; KEY_LEN];
    rand::rngs::OsRng.fill_bytes(&mut key);
    Zeroizing::new(key)
}

/// AAD binds a ciphertext to its place in the data model.
pub fn aad(user: &str, field: &str, record_id: &str) -> Vec<u8> {
    format!("{AAD_PREFIX}:{user}:{field}:{record_id}").into_bytes()
}

/// Encrypt a field with a fresh random nonce. Output: nonce || ciphertext.
pub fn seal(key: &[u8], plaintext: &[u8], aad: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| CryptoError::InvalidKey)?;
    let mut nonce = [0_u8; NONCE_LEN];
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let ciphertext = cipher
        .encrypt(
            XNonce::from_slice(&nonce),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| CryptoError::Decrypt)?;

    let mut output = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    output.extend_from_slice(&nonce);
    output.extend_from_slice(&ciphertext);
    Ok(output)
}

/// Decrypt output produced by [`seal`].
pub fn open(key: &[u8], sealed: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    if sealed.len() < NONCE_LEN + 16 {
        return Err(CryptoError::Malformed);
    }
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| CryptoError::InvalidKey)?;
    let (nonce, ciphertext) = sealed.split_at(NONCE_LEN);
    cipher
        .decrypt(
            XNonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map(Zeroizing::new)
        .map_err(|_| CryptoError::Decrypt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_roundtrip_and_aad_binding() {
        let dek = generate_dek();
        let bound = aad("alice", "message.text", "msg-1");
        let sealed = seal(dek.as_slice(), b"hello", &bound).expect("seal");
        let opened = open(dek.as_slice(), &sealed, &bound).expect("open");
        assert_eq!(opened.as_slice(), b"hello");

        let wrong = aad("alice", "message.text", "msg-2");
        assert!(open(dek.as_slice(), &sealed, &wrong).is_err());
    }
}
