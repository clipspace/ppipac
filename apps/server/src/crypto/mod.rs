//! Encryption at rest primitives.
//!
//! Storage contract:
//! - text fields: XChaCha20-Poly1305 with a random 24-byte nonce, AAD bound to
//!   user, field, and record id;
//! - media files: magic `PPIPAC1` + 24-byte nonce + ciphertext;
//! - existing media is never re-encrypted in place; deletion is logical.
//!
//! This is encryption at rest, not end-to-end encryption. See docs/SECURITY.md.
//!
//! Base64 in this module is the standard alphabet **with padding** unless a
//! function name explicitly says `urlsafe_nopad` (session tokens).

#![allow(dead_code)]

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use thiserror::Error;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

pub const KEY_LEN: usize = 32;
pub const NONCE_LEN: usize = 24;
pub const TAG_LEN: usize = 16;
pub const MEDIA_MAGIC: &[u8; 7] = b"PPIPAC1";
pub const AAD_PREFIX: &str = "ppipac:v1";
pub const VERIFIER_PREFIX: &str = "ppipac:v1:verifier:";

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("invalid key length (expected 32 bytes)")]
    InvalidKey,
    #[error("ciphertext is malformed")]
    Malformed,
    #[error("decryption failed")]
    Decrypt,
    #[error("invalid base64")]
    Base64,
    #[error("plaintext is not valid UTF-8")]
    Utf8,
}

/// A 32-byte data-encryption key that is wiped on drop.
///
/// The `Debug` implementation never prints key material. Clone only where a
/// second in-memory copy is required (for example the unlock registry and an
/// open storage handle); drop zeroizes each copy.
#[derive(Clone)]
pub struct UserKey(Zeroizing<[u8; KEY_LEN]>);

impl UserKey {
    #[must_use]
    pub fn new(bytes: [u8; KEY_LEN]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    pub fn from_slice(bytes: &[u8]) -> Result<Self, CryptoError> {
        let bytes: [u8; KEY_LEN] = bytes.try_into().map_err(|_| CryptoError::InvalidKey)?;
        Ok(Self::new(bytes))
    }

    #[must_use]
    pub fn generate() -> Self {
        let mut key = [0_u8; KEY_LEN];
        rand::rngs::OsRng.fill_bytes(&mut key);
        Self::new(key)
    }

    #[must_use]
    pub fn as_bytes(&self) -> &[u8; KEY_LEN] {
        &self.0
    }
}

impl std::fmt::Debug for UserKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("UserKey").field(&"<redacted>").finish()
    }
}

/// `HMAC-SHA256(DEK, "ppipac:v1:verifier:" || username)`.
#[must_use]
pub fn verifier(key: &UserKey, username: &str) -> [u8; 32] {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key.as_bytes())
        .expect("HMAC accepts any 32-byte key length");
    mac.update(VERIFIER_PREFIX.as_bytes());
    mac.update(username.as_bytes());
    mac.finalize().into_bytes().into()
}

/// Constant-time byte comparison. Length is not secret for our fixed-size
/// verifier, but unequal lengths still return false.
#[must_use]
pub fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len() && bool::from(left.ct_eq(right))
}

/// AAD: `ppipac:v1:<username>:<field>:<record_id>`.
///
/// Examples: `ppipac:v1:alice:message.text:<uuid>`,
/// `ppipac:v1:alice:whatsapp.creds:<user_uuid>`,
/// `ppipac:v1:alice:media:<media_id>`.
#[must_use]
pub fn aad(username: &str, field: &str, record_id: &str) -> String {
    format!("{AAD_PREFIX}:{username}:{field}:{record_id}")
}

/// Encrypt a UTF-8 field. Output is standard base64 of `nonce || ciphertext+tag`.
///
/// Infallible for a `UserKey`: the only AEAD failure mode is an invalid key
/// length, which the type system rules out.
#[must_use]
pub fn encrypt_field(key: &UserKey, aad: &str, plaintext: &str) -> String {
    let sealed = seal(key.as_bytes(), plaintext.as_bytes(), aad.as_bytes())
        .expect("32-byte UserKey always constructs a valid cipher");
    b64_encode(&sealed)
}

/// Decrypt a field produced by [`encrypt_field`].
pub fn decrypt_field(key: &UserKey, aad: &str, encoded: &str) -> Result<String, CryptoError> {
    let sealed = b64_decode(encoded)?;
    let plaintext = open(key.as_bytes(), &sealed, aad.as_bytes())?;
    String::from_utf8(plaintext.to_vec()).map_err(|_| CryptoError::Utf8)
}

/// Encrypt a file as `PPIPAC1 || nonce || ciphertext+tag`.
#[must_use]
pub fn encrypt_file(key: &UserKey, aad: &str, bytes: &[u8]) -> Vec<u8> {
    let sealed = seal(key.as_bytes(), bytes, aad.as_bytes())
        .expect("32-byte UserKey always constructs a valid cipher");
    let mut output = Vec::with_capacity(MEDIA_MAGIC.len() + sealed.len());
    output.extend_from_slice(MEDIA_MAGIC);
    output.extend_from_slice(&sealed);
    output
}

/// Decrypt a file produced by [`encrypt_file`].
pub fn decrypt_file(key: &UserKey, aad: &str, bytes: &[u8]) -> Result<Vec<u8>, CryptoError> {
    if bytes.len() < MEDIA_MAGIC.len() + NONCE_LEN + TAG_LEN {
        return Err(CryptoError::Malformed);
    }
    let (magic, sealed) = bytes.split_at(MEDIA_MAGIC.len());
    if magic != MEDIA_MAGIC {
        return Err(CryptoError::Malformed);
    }
    Ok(open(key.as_bytes(), sealed, aad.as_bytes())?.to_vec())
}

/// Raw SHA-256 digest, used for session-token hashing.
#[must_use]
pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

/// Lowercase hex SHA-256, used for media integrity metadata.
#[must_use]
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = sha256(bytes);
    let mut output = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        write!(&mut output, "{byte:02x}").expect("writing to String cannot fail");
    }
    output
}

#[must_use]
pub fn b64_encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

pub fn b64_decode(encoded: &str) -> Result<Vec<u8>, CryptoError> {
    STANDARD.decode(encoded).map_err(|_| CryptoError::Base64)
}

/// Session tokens use base64url without padding so they are URL/header safe.
#[must_use]
pub fn b64url_encode_nopad(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn b64url_decode_nopad(encoded: &str) -> Result<Vec<u8>, CryptoError> {
    URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| CryptoError::Base64)
}

/// Low-level AEAD seal: `nonce || ciphertext+tag`.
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

/// Low-level AEAD open for [`seal`] output.
pub fn open(key: &[u8], sealed: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    if sealed.len() < NONCE_LEN + TAG_LEN {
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

/// Length of an inbox public key and of the ephemeral key in front of a sealed
/// inbox item.
pub const INBOX_KEY_LEN: usize = 32;

fn hmac_parts(key: &[u8], parts: &[&[u8]]) -> Zeroizing<[u8; 32]> {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("HMAC accepts any key length");
    for part in parts {
        mac.update(part);
    }
    Zeroizing::new(mac.finalize().into_bytes().into())
}

/// The X25519 secret of a vault's inbox. Derived from the DEK, so it exists
/// only while the vault is open and survives a password or PIN change.
fn inbox_secret(key: &UserKey) -> StaticSecret {
    StaticSecret::from(*hmac_parts(key.as_bytes(), &[b"ppipac:v1:inbox-secret"]))
}

/// Public half of the inbox key. Safe to store in the clear: it can only seal.
#[must_use]
pub fn inbox_public_key(key: &UserKey) -> [u8; INBOX_KEY_LEN] {
    PublicKey::from(&inbox_secret(key)).to_bytes()
}

fn inbox_item_key(
    secret: &StaticSecret,
    peer: &[u8; INBOX_KEY_LEN],
    ephemeral: &[u8; INBOX_KEY_LEN],
    recipient: &[u8; INBOX_KEY_LEN],
) -> Result<Zeroizing<[u8; 32]>, CryptoError> {
    let shared = secret.diffie_hellman(&PublicKey::from(*peer));
    // A low-order public key would give everyone the same shared secret.
    if !shared.was_contributory() {
        return Err(CryptoError::InvalidKey);
    }
    Ok(hmac_parts(
        shared.as_bytes(),
        &[b"ppipac:v1:inbox-item", ephemeral, recipient],
    ))
}

/// Seal bytes for a locked vault: `ephemeral public key || nonce || ciphertext`.
///
/// The server keeps nothing that could open the result; only the recipient's
/// DEK can (see [`open_inbox`]).
pub fn seal_inbox(
    recipient: &[u8; INBOX_KEY_LEN],
    plaintext: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, CryptoError> {
    let mut seed = Zeroizing::new([0_u8; 32]);
    rand::rngs::OsRng.fill_bytes(seed.as_mut());
    let secret = StaticSecret::from(*seed);
    let ephemeral = PublicKey::from(&secret).to_bytes();
    let key = inbox_item_key(&secret, recipient, &ephemeral, recipient)?;
    let sealed = seal(key.as_ref(), plaintext, aad)?;
    let mut output = Vec::with_capacity(INBOX_KEY_LEN + sealed.len());
    output.extend_from_slice(&ephemeral);
    output.extend_from_slice(&sealed);
    Ok(output)
}

/// Open an item produced by [`seal_inbox`] with the recipient's DEK.
pub fn open_inbox(
    key: &UserKey,
    sealed: &[u8],
    aad: &[u8],
) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    let (ephemeral, sealed) = sealed
        .split_first_chunk::<INBOX_KEY_LEN>()
        .ok_or(CryptoError::Malformed)?;
    let secret = inbox_secret(key);
    let recipient = PublicKey::from(&secret).to_bytes();
    let item_key = inbox_item_key(&secret, ephemeral, ephemeral, &recipient)?;
    open(item_key.as_ref(), sealed, aad)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_key(byte: u8) -> UserKey {
        UserKey::new([byte; KEY_LEN])
    }

    #[test]
    fn field_roundtrip_and_binding() {
        let key = test_key(7);
        let bound = aad("alice", "message.text", "msg-1");
        let sealed = encrypt_field(&key, &bound, "hello");
        assert_eq!(decrypt_field(&key, &bound, &sealed).expect("open"), "hello");

        let wrong_aad = aad("alice", "message.text", "msg-2");
        assert!(decrypt_field(&key, &wrong_aad, &sealed).is_err());
        assert!(decrypt_field(&test_key(8), &bound, &sealed).is_err());
    }

    #[test]
    fn file_roundtrip_and_tamper() {
        let key = test_key(9);
        let bound = aad("alice", "media", "media-1");
        let plaintext = b"not a real image, but enough to test".to_vec();
        let sealed = encrypt_file(&key, &bound, &plaintext);
        assert_eq!(&sealed[..MEDIA_MAGIC.len()], MEDIA_MAGIC);
        assert_eq!(
            decrypt_file(&key, &bound, &sealed).expect("open"),
            plaintext
        );

        let mut tampered = sealed.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xff;
        assert!(decrypt_file(&key, &bound, &tampered).is_err());

        let mut bad_magic = sealed;
        bad_magic[0] = b'X';
        assert!(decrypt_file(&key, &bound, &bad_magic).is_err());
    }

    #[test]
    fn verifier_is_stable_and_user_bound() {
        let key = test_key(3);
        assert_eq!(verifier(&key, "alice"), verifier(&key, "alice"));
        assert_ne!(verifier(&key, "alice"), verifier(&key, "bob"));
        assert_ne!(verifier(&key, "alice"), verifier(&test_key(4), "alice"));
    }

    #[test]
    fn constant_time_comparison() {
        assert!(constant_time_eq(b"same", b"same"));
        assert!(!constant_time_eq(b"same", b"diff"));
        assert!(!constant_time_eq(b"short", b"longer"));
    }

    #[test]
    fn base64_helpers_roundtrip() {
        let bytes = b"\x00\x01\xfe\xff hello";
        assert_eq!(b64_decode(&b64_encode(bytes)).expect("decode"), bytes);
        assert_eq!(
            b64url_decode_nopad(&b64url_encode_nopad(bytes)).expect("decode"),
            bytes
        );
        assert!(b64_decode("not base64!").is_err());
    }

    #[test]
    fn sha256_known_vector_and_hex() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(sha256_hex(b"abc").len(), 64);
    }

    #[test]
    fn inbox_items_open_only_with_the_recipients_key() {
        let key = test_key(5);
        let public = inbox_public_key(&key);
        assert_eq!(public, inbox_public_key(&key));
        let sealed = seal_inbox(&public, b"hello while locked", b"user:copy").expect("seal");
        assert!(!sealed.windows(5).any(|window| window == b"hello"));
        assert_eq!(
            open_inbox(&key, &sealed, b"user:copy")
                .expect("open")
                .as_slice(),
            b"hello while locked"
        );
        assert!(open_inbox(&test_key(6), &sealed, b"user:copy").is_err());
        assert!(open_inbox(&key, &sealed, b"other:copy").is_err());
        let mut tampered = sealed.clone();
        tampered[0] ^= 1;
        assert!(open_inbox(&key, &tampered, b"user:copy").is_err());
        assert!(open_inbox(&key, &sealed[..20], b"user:copy").is_err());
        assert!(seal_inbox(&[0; 32], b"x", b"").is_err());
    }

    #[test]
    fn user_key_debug_redacts_and_validates_length() {
        let key = test_key(1);
        let debug = format!("{key:?}");
        assert!(debug.contains("redacted"));
        assert!(!debug.contains('1'));
        assert!(UserKey::from_slice(&[0_u8; 31]).is_err());
        assert!(UserKey::from_slice(&[0_u8; 32]).is_ok());
    }
}
