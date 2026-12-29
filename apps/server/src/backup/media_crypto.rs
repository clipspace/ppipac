//! Encryption of single media files for Google Drive.
//!
//! Layout of one file (all integers big-endian):
//!
//! ```text
//! header, 144 bytes:
//!    0   8  magic "PPIPACMF"
//!    8   1  format version (1)
//!    9   3  zero
//!   12   4  chunk size (plaintext bytes per chunk, 65536)
//!   16  32  salt, random per upload
//!   48  24  nonce of the sealed description
//!   72  72  sealed description: media id (16) | content length (8) |
//!           SHA-256 of the content (32) | tag (16)
//! chunks: XChaCha20-Poly1305 of chunk-size bytes each + 16-byte tag,
//!         the last one may be shorter
//! ```
//!
//! Keys, `H` being HMAC-SHA256:
//!
//! ```text
//! enc  = H(DEK, "ppipac:drive-media:v1:encrypt")
//! name = H(DEK, "ppipac:drive-media:v1:name")
//! description key   = H(enc, "description" | salt)
//! description nonce = H(enc, "description-nonce" | salt | user | description)[..24]
//! file key          = H(enc, "file" | salt | user | media id | SHA-256(content))
//! ```
//!
//! (Every field is length-prefixed.) The file key depends on the content, so
//! different content can never meet the same key and nonce, and the same input
//! always gives the same bytes: an upload can continue in the middle after a
//! restart. The chunk nonce is the chunk number plus a last-chunk marker; the
//! chunk AAD is `ppipac:v1:<user>:drive-media:<media id>:<SHA-256(header)>:`
//! `<chunk number>:<0|1>`. Cutting, reordering or swapping therefore fails.
//!
//! `user` is the username, as in the vault archive: it is the identity that
//! exists again on a fresh server, while the numeric/uuid user id does not.
//!
//! The content is padded with zeros before encryption (Padmé, at most 12 %,
//! about 1 % for large files), so Google sees an approximate size only.
//!
//! Any chunk can be fetched and opened alone: chunk `i` starts at byte
//! `HEADER_LEN + i * (chunk size + 16)`. Restoring needs the DEK, the username
//! and the file; id, length and digest come from the sealed description.

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use md5::{Digest as _, Md5};
use rand::RngCore;
use sha2::Sha256;
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::crypto::{self, UserKey, KEY_LEN, NONCE_LEN, TAG_LEN};

pub const MAGIC: &[u8; 8] = b"PPIPACMF";
pub const FORMAT_VERSION: u8 = 1;
pub const CHUNK_SIZE: usize = 64 * 1024;
pub const SALT_LEN: usize = 32;
const DESCRIPTION_LEN: usize = 16 + 8 + 32;
pub const HEADER_LEN: usize = 16 + SALT_LEN + NONCE_LEN + DESCRIPTION_LEN + TAG_LEN;
const RECORD_LEN: usize = CHUNK_SIZE + TAG_LEN;
const MIN_PADDED_LEN: u64 = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum MediaCryptoError {
    #[error("not a ppipac media file")]
    Malformed,
    #[error("unsupported media file version")]
    Unsupported,
    #[error("media file failed authentication")]
    Decrypt,
}

fn keyed(key: &[u8; KEY_LEN], fields: &[&[u8]]) -> Zeroizing<[u8; KEY_LEN]> {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC accepts any key length");
    for field in fields {
        mac.update(&(field.len() as u64).to_be_bytes());
        mac.update(field);
    }
    Zeroizing::new(mac.finalize().into_bytes().into())
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::new(), |mut out, byte| {
        let _ = write!(out, "{byte:02x}");
        out
    })
}

/// Per-user keys for the media backup, derived from the vault key.
#[derive(Clone)]
pub struct MediaKeys {
    username: String,
    encrypt: Zeroizing<[u8; KEY_LEN]>,
    name: Zeroizing<[u8; KEY_LEN]>,
}

impl MediaKeys {
    #[must_use]
    pub fn new(dek: &UserKey, username: &str) -> Self {
        Self {
            username: username.to_owned(),
            encrypt: keyed(dek.as_bytes(), &[b"ppipac:drive-media:v1:encrypt"]),
            name: keyed(dek.as_bytes(), &[b"ppipac:drive-media:v1:name"]),
        }
    }

    /// File name on Drive. Reveals nothing, but is always the same for the same
    /// file, so a copy can be found again.
    #[must_use]
    pub fn drive_name(&self, media_id: Uuid) -> String {
        hex(&*keyed(
            &self.name,
            &[b"file", self.username.as_bytes(), media_id.as_bytes()],
        ))
    }

    /// Opaque mark on every file of this account: several ppipac accounts or
    /// servers may share one Google account.
    #[must_use]
    pub fn owner_tag(&self) -> String {
        hex(&keyed(&self.name, &[b"owner", self.username.as_bytes()])[..16])
    }

    /// Opaque commitment to the content, to tell without a download whether a
    /// copy is current.
    #[must_use]
    pub fn content_tag(&self, media_id: Uuid, sha256: &[u8; 32]) -> String {
        let user = self.username.as_bytes();
        hex(&keyed(&self.name, &[b"content", user, media_id.as_bytes(), sha256])[..16])
    }

    fn description_key(&self, salt: &[u8]) -> Zeroizing<[u8; KEY_LEN]> {
        keyed(&self.encrypt, &[b"description", salt])
    }

    fn description_aad(&self) -> String {
        format!(
            "{}:{}:drive-media:description",
            crypto::AAD_PREFIX,
            self.username
        )
    }

    fn file_key(&self, salt: &[u8], media_id: Uuid, sha256: &[u8; 32]) -> Zeroizing<[u8; KEY_LEN]> {
        let user = self.username.as_bytes();
        keyed(
            &self.encrypt,
            &[b"file", salt, user, media_id.as_bytes(), sha256],
        )
    }
}

#[must_use]
pub fn new_salt() -> [u8; SALT_LEN] {
    let mut salt = [0_u8; SALT_LEN];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    salt
}

/// Padmé: round up so that only the top bits of the size stay visible.
#[must_use]
pub fn padded_len(len: u64) -> u64 {
    if len <= MIN_PADDED_LEN {
        return MIN_PADDED_LEN;
    }
    let exponent = len.ilog2();
    let kept_bits = exponent.ilog2() + 1;
    let mask = (1_u64 << (exponent - kept_bits)) - 1;
    len.saturating_add(mask) & !mask
}

/// Size on Drive of a file with `len` content bytes.
#[must_use]
pub fn encrypted_len(len: u64) -> u64 {
    let padded = padded_len(len);
    HEADER_LEN as u64 + padded + padded.div_ceil(CHUNK_SIZE as u64) * TAG_LEN as u64
}

struct Chunks {
    cipher: XChaCha20Poly1305,
    aad_prefix: String,
}

impl Chunks {
    fn new(key: &[u8; KEY_LEN], username: &str, media_id: Uuid, header: &[u8]) -> Self {
        Self {
            cipher: XChaCha20Poly1305::new(key.into()),
            aad_prefix: format!(
                "{}:{username}:drive-media:{media_id}:{}",
                crypto::AAD_PREFIX,
                crypto::sha256_hex(header)
            ),
        }
    }

    fn nonce(index: u64, last: bool) -> [u8; NONCE_LEN] {
        let mut nonce = [0_u8; NONCE_LEN];
        nonce[..8].copy_from_slice(&index.to_be_bytes());
        nonce[8] = u8::from(last);
        nonce
    }

    fn aad(&self, index: u64, last: bool) -> String {
        format!("{}:{index}:{}", self.aad_prefix, u8::from(last))
    }

    fn seal(&self, index: u64, last: bool, chunk: &[u8]) -> Vec<u8> {
        self.cipher
            .encrypt(
                XNonce::from_slice(&Self::nonce(index, last)),
                Payload {
                    msg: chunk,
                    aad: self.aad(index, last).as_bytes(),
                },
            )
            .expect("a 64 KiB chunk is always within the cipher's limits")
    }

    fn open(&self, index: u64, last: bool, record: &[u8]) -> Result<Vec<u8>, MediaCryptoError> {
        self.cipher
            .decrypt(
                XNonce::from_slice(&Self::nonce(index, last)),
                Payload {
                    msg: record,
                    aad: self.aad(index, last).as_bytes(),
                },
            )
            .map_err(|_| MediaCryptoError::Decrypt)
    }
}

/// Encrypts one file on demand: any byte range of the result can be produced
/// without producing what comes before it.
pub struct MediaEncryptor {
    header: [u8; HEADER_LEN],
    chunks: Chunks,
    content: Zeroizing<Vec<u8>>,
    padded: u64,
}

impl MediaEncryptor {
    #[must_use]
    pub fn new(
        keys: &MediaKeys,
        media_id: Uuid,
        sha256: &[u8; 32],
        salt: &[u8; SALT_LEN],
        content: Zeroizing<Vec<u8>>,
    ) -> Self {
        let len = content.len() as u64;
        let mut description = [0_u8; DESCRIPTION_LEN];
        description[..16].copy_from_slice(media_id.as_bytes());
        description[16..24].copy_from_slice(&len.to_be_bytes());
        description[24..].copy_from_slice(sha256);
        let user = keys.username.as_bytes();
        let nonce_source = keyed(
            &keys.encrypt,
            &[b"description-nonce", salt, user, &description],
        );
        let nonce = &nonce_source[..NONCE_LEN];
        let sealed = XChaCha20Poly1305::new((&*keys.description_key(salt)).into())
            .encrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: &description,
                    aad: keys.description_aad().as_bytes(),
                },
            )
            .expect("a 56-byte message is always within the cipher's limits");

        let mut header = [0_u8; HEADER_LEN];
        header[..8].copy_from_slice(MAGIC);
        header[8] = FORMAT_VERSION;
        header[12..16].copy_from_slice(&(CHUNK_SIZE as u32).to_be_bytes());
        header[16..48].copy_from_slice(salt);
        header[48..72].copy_from_slice(nonce);
        header[72..].copy_from_slice(&sealed);
        let chunks = Chunks::new(
            &keys.file_key(salt, media_id, sha256),
            &keys.username,
            media_id,
            &header,
        );
        Self {
            header,
            chunks,
            content,
            padded: padded_len(len),
        }
    }

    #[must_use]
    pub fn encrypted_len(&self) -> u64 {
        encrypted_len(self.content.len() as u64)
    }

    fn sealed_chunk(&self, index: u64) -> Vec<u8> {
        let start = index * CHUNK_SIZE as u64;
        let end = (start + CHUNK_SIZE as u64).min(self.padded);
        let len = self.content.len() as u64;
        let mut chunk = Zeroizing::new(Vec::with_capacity(CHUNK_SIZE));
        if start < len {
            chunk.extend_from_slice(&self.content[start as usize..end.min(len) as usize]);
        }
        chunk.resize((end - start) as usize, 0);
        self.chunks.seal(index, end == self.padded, &chunk)
    }

    /// The next piece of the encrypted file from `offset`, at most `max` bytes
    /// and at most one chunk. Empty at the end of the file.
    #[must_use]
    pub fn read_at(&self, offset: u64, max: usize) -> Vec<u8> {
        if offset >= self.encrypted_len() {
            return Vec::new();
        }
        let (source, skip) = if offset < HEADER_LEN as u64 {
            (self.header.to_vec(), offset as usize)
        } else {
            let body = offset - HEADER_LEN as u64;
            (
                self.sealed_chunk(body / RECORD_LEN as u64),
                (body % RECORD_LEN as u64) as usize,
            )
        };
        let end = source.len().min(skip.saturating_add(max));
        source[skip..end].to_vec()
    }

    /// MD5 of the whole encrypted file, for comparison with Drive's checksum.
    #[must_use]
    pub fn md5(&self) -> String {
        let mut hasher = Md5::new();
        hasher.update(self.header);
        for index in 0..self.padded.div_ceil(CHUNK_SIZE as u64) {
            hasher.update(self.sealed_chunk(index));
        }
        hex(&hasher.finalize())
    }
}

/// Opens an encrypted media file. Built from the header alone, it can then
/// open chunks in any order (ranged download).
pub struct MediaDecryptor {
    pub media_id: Uuid,
    pub content_len: u64,
    pub sha256: [u8; 32],
    chunks: Chunks,
}

#[allow(dead_code)] // The restore (part B) and on-demand download (part C) use this.
impl MediaDecryptor {
    pub fn new(keys: &MediaKeys, header: &[u8]) -> Result<Self, MediaCryptoError> {
        if header.len() != HEADER_LEN || &header[..8] != MAGIC {
            return Err(MediaCryptoError::Malformed);
        }
        if header[8] != FORMAT_VERSION
            || header[9..12] != [0; 3]
            || header[12..16] != (CHUNK_SIZE as u32).to_be_bytes()
        {
            return Err(MediaCryptoError::Unsupported);
        }
        let salt = &header[16..48];
        let description = XChaCha20Poly1305::new((&*keys.description_key(salt)).into())
            .decrypt(
                XNonce::from_slice(&header[48..72]),
                Payload {
                    msg: &header[72..],
                    aad: keys.description_aad().as_bytes(),
                },
            )
            .map_err(|_| MediaCryptoError::Decrypt)?;
        let media_id =
            Uuid::from_slice(&description[..16]).map_err(|_| MediaCryptoError::Malformed)?;
        let mut len = [0_u8; 8];
        len.copy_from_slice(&description[16..24]);
        let mut sha256 = [0_u8; 32];
        sha256.copy_from_slice(&description[24..]);
        Ok(Self {
            media_id,
            content_len: u64::from_be_bytes(len),
            sha256,
            chunks: Chunks::new(
                &keys.file_key(salt, media_id, &sha256),
                &keys.username,
                media_id,
                header,
            ),
        })
    }

    #[must_use]
    pub fn chunk_count(&self) -> u64 {
        padded_len(self.content_len).div_ceil(CHUNK_SIZE as u64)
    }

    /// Open one chunk record (ciphertext and tag). Padding is still included;
    /// cut the assembled content at `content_len`.
    pub fn open_chunk(&self, index: u64, record: &[u8]) -> Result<Vec<u8>, MediaCryptoError> {
        self.chunks
            .open(index, index + 1 == self.chunk_count(), record)
    }
}

/// Open a complete file that must be the copy of `expected`.
#[allow(dead_code)]
pub fn decrypt_media(
    keys: &MediaKeys,
    expected: Uuid,
    bytes: &[u8],
) -> Result<Vec<u8>, MediaCryptoError> {
    let header = bytes.get(..HEADER_LEN).ok_or(MediaCryptoError::Malformed)?;
    let decryptor = MediaDecryptor::new(keys, header)?;
    if decryptor.media_id != expected || bytes.len() as u64 != encrypted_len(decryptor.content_len)
    {
        return Err(MediaCryptoError::Decrypt);
    }
    let mut content = Vec::with_capacity(bytes.len());
    for (index, record) in bytes[HEADER_LEN..].chunks(RECORD_LEN).enumerate() {
        content.extend_from_slice(&decryptor.open_chunk(index as u64, record)?);
    }
    content.truncate(usize::try_from(decryptor.content_len).unwrap_or(usize::MAX));
    if crypto::sha256(&content) != decryptor.sha256 {
        return Err(MediaCryptoError::Decrypt);
    }
    Ok(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALICE: &str = "alice";

    fn keys(byte: u8, username: &str) -> MediaKeys {
        MediaKeys::new(&UserKey::new([byte; KEY_LEN]), username)
    }

    fn encrypt(keys: &MediaKeys, id: Uuid, salt: [u8; SALT_LEN], content: &[u8]) -> Vec<u8> {
        let encryptor = MediaEncryptor::new(
            keys,
            id,
            &crypto::sha256(content),
            &salt,
            Zeroizing::new(content.to_vec()),
        );
        let mut out = Vec::new();
        loop {
            let piece = encryptor.read_at(out.len() as u64, 10_000);
            if piece.is_empty() {
                break;
            }
            out.extend_from_slice(&piece);
        }
        assert_eq!(out.len() as u64, encryptor.encrypted_len());
        assert_eq!(hex(&Md5::digest(&out)), encryptor.md5());
        out
    }

    fn content(len: usize) -> Vec<u8> {
        (0..len).map(|index| (index % 251) as u8).collect()
    }

    #[test]
    fn roundtrip_for_every_size_class() {
        let keys = keys(1, ALICE);
        for len in [0, 1, 1024, 1025, 65_535, 65_536, 65_537, 131_072, 300_001] {
            let id = Uuid::new_v4();
            let data = content(len);
            let sealed = encrypt(&keys, id, new_salt(), &data);
            assert_eq!(decrypt_media(&keys, id, &sealed).expect("open"), data);
        }
    }

    #[test]
    fn output_is_reproducible_and_continues_at_any_offset() {
        let keys = keys(1, ALICE);
        let id = Uuid::new_v4();
        let salt = new_salt();
        let data = content(200_000);
        let whole = encrypt(&keys, id, salt, &data);
        assert_eq!(whole, encrypt(&keys, id, salt, &data));
        let encryptor = MediaEncryptor::new(
            &keys,
            id,
            &crypto::sha256(&data),
            &salt,
            Zeroizing::new(data.clone()),
        );
        for offset in [0, 1, 143, 144, 145, 65_695, 65_696, 65_697, 150_000] {
            let piece = encryptor.read_at(offset as u64, 500);
            assert!(!piece.is_empty());
            assert_eq!(piece, whole[offset..offset + piece.len()]);
        }
        // A new salt, or new content under the same salt, changes everything
        // that is encrypted.
        let other_salt = encrypt(&keys, id, new_salt(), &data);
        assert_ne!(whole[HEADER_LEN..], other_salt[HEADER_LEN..]);
        let mut changed = data;
        changed[199_999] ^= 1;
        let other_content = encrypt(&keys, id, salt, &changed);
        assert_ne!(whole[48..HEADER_LEN], other_content[48..HEADER_LEN]);
        assert_ne!(
            whole[HEADER_LEN..HEADER_LEN + 64],
            other_content[HEADER_LEN..HEADER_LEN + 64]
        );
    }

    #[test]
    fn tampering_swapping_and_cutting_fail() {
        let alice = keys(1, ALICE);
        let id = Uuid::new_v4();
        let data = content(200_000);
        let sealed = encrypt(&alice, id, new_salt(), &data);
        for position in (0..HEADER_LEN).chain([HEADER_LEN, 100_000, sealed.len() - 1]) {
            let mut bad = sealed.clone();
            bad[position] ^= 1;
            assert!(decrypt_media(&alice, id, &bad).is_err(), "byte {position}");
        }
        // Swapped between files, between users, and under another key.
        let other = Uuid::new_v4();
        assert!(decrypt_media(&alice, other, &sealed).is_err());
        assert!(decrypt_media(&keys(1, "bob"), id, &sealed).is_err());
        assert!(decrypt_media(&keys(2, ALICE), id, &sealed).is_err());
        // Cut at a chunk border and in the middle, extended, reordered.
        assert!(decrypt_media(&alice, id, &sealed[..HEADER_LEN + RECORD_LEN]).is_err());
        assert!(decrypt_media(&alice, id, &sealed[..sealed.len() - 5]).is_err());
        assert!(decrypt_media(&alice, id, &sealed[..HEADER_LEN]).is_err());
        assert!(decrypt_media(&alice, id, &[]).is_err());
        let mut extended = sealed.clone();
        extended.extend_from_slice(&sealed[HEADER_LEN..HEADER_LEN + RECORD_LEN]);
        assert!(decrypt_media(&alice, id, &extended).is_err());
        let mut reordered = sealed.clone();
        reordered[HEADER_LEN..HEADER_LEN + 2 * RECORD_LEN].rotate_left(RECORD_LEN);
        assert!(decrypt_media(&alice, id, &reordered).is_err());
        // A chunk of one file does not fit into another with the same content.
        let twin = encrypt(&alice, other, new_salt(), &data);
        let mut mixed = sealed;
        mixed[HEADER_LEN..HEADER_LEN + RECORD_LEN]
            .copy_from_slice(&twin[HEADER_LEN..HEADER_LEN + RECORD_LEN]);
        assert!(decrypt_media(&alice, id, &mixed).is_err());
    }

    #[test]
    fn a_middle_chunk_cannot_pose_as_the_last_one() {
        let keys = keys(1, ALICE);
        let id = Uuid::new_v4();
        let sealed = encrypt(&keys, id, new_salt(), &content(200_000));
        let decryptor = MediaDecryptor::new(&keys, &sealed[..HEADER_LEN]).expect("header");
        let first = &sealed[HEADER_LEN..HEADER_LEN + RECORD_LEN];
        assert!(decryptor.open_chunk(0, first).is_ok());
        assert!(decryptor.open_chunk(1, first).is_err());
        assert!(decryptor.chunks.open(0, true, first).is_err());
    }

    #[test]
    fn names_and_tags_are_stable_and_separate() {
        let alice = keys(1, ALICE);
        let id = Uuid::new_v4();
        assert_eq!(alice.drive_name(id), keys(1, ALICE).drive_name(id));
        assert_eq!(alice.drive_name(id).len(), 64);
        assert_ne!(alice.drive_name(id), alice.drive_name(Uuid::new_v4()));
        assert_ne!(alice.drive_name(id), keys(1, "bob").drive_name(id));
        assert_ne!(alice.owner_tag(), keys(2, ALICE).owner_tag());
        assert_ne!(
            alice.content_tag(id, &[1; 32]),
            alice.content_tag(id, &[2; 32])
        );
    }

    #[test]
    fn padding_is_small_and_hides_the_exact_size() {
        assert_eq!(padded_len(0), padded_len(1000));
        assert_eq!(padded_len(1_000_001), padded_len(1_000_100));
        for len in [1025_u64, 5000, 65_537, 1_000_000, 52_428_800, 3_000_000_000] {
            let padded = padded_len(len);
            assert!(padded >= len);
            assert!((padded - len) * 100 <= len * 12, "{len} -> {padded}");
        }
    }
}
