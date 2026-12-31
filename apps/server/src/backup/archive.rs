//! Encrypted vault archive format.
//!
//! Layout of a `.ppbak` file:
//!
//! ```text
//! "PPIPACBK" (8 bytes)
//! u32 big-endian header length
//! header JSON (plaintext): {version, username, created_at, cipher, chunk_size,
//!                          kdf, wrapped_dek_b64, includes_media}
//! encrypted body: gzip(container(entries)) split into chunks, each sealed as
//!                 XChaCha20-Poly1305 nonce(24) || ciphertext+tag, AAD
//!                 "ppipac:v1:<username>:backup:v1:<header_sha256>:<chunk_index>"
//!                 (the header hash authenticates the plaintext header fields)
//! ```
//!
//! The container is a simple sequence of `u32 name_len | name | u64 size |
//! bytes` entries. By default it holds:
//!
//! - `vault.json` (kdf + wrapped_dek_b64, verifier omitted)
//! - `messages.db` (consistent `VACUUM INTO` snapshot without the content of
//!   view-once and disappearing messages)
//! - `whatsapp/creds.enc`
//! - `accounts/<account_id>/credentials.enc`
//!
//! Media files are never part of the archive; they are backed up one by one
//! (see `media_crypto`). `includes_media` in the header is therefore always
//! false; it stays for archives written by older servers. Avatars, caches,
//! WAL/SHM files and `*.bak-*` files are never included either.
//!
//! ## Restore (manual)
//!
//! Users restore in the app (see `restore.rs`); this is for emergencies.
//!
//! 1. Download the archive from the user's Google Drive.
//! 2. Stop the server and ensure the user row still exists with the same
//!    username and encrypted storage mode.
//! 3. Ask the user for their PIN, derive the KEK from the archive header's
//!    `kdf`, unwrap the DEK from `wrapped_dek_b64` (client-side, exactly like
//!    login), then decrypt the body with the DEK in chunk order.
//! 4. Decompress the result and unpack the entries into
//!    `DATA_DIR/users/<username>/`. Recreate `vault.json` as
//!    `{"mode":"encrypted","version":1,"kdf":...,"wrapped_dek_b64":...,
//!     "verifier_b64": base64(HMAC-SHA256(DEK, "ppipac:v1:verifier:" || username))}`.
//! 5. Start the server and unlock the vault with the PIN.

use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::SecondsFormat;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::config::Config;
use crate::crypto::{self, UserKey};
use crate::error::AppError;
use crate::models::{now, StorageMode, Vault};
use crate::storage::{self, UserPaths};

pub const ARCHIVE_MAGIC: &[u8; 8] = b"PPIPACBK";
pub const ARCHIVE_VERSION: u32 = 1;
pub const CIPHER_NAME: &str = "xchacha20poly1305";
pub const DEFAULT_CHUNK_SIZE: usize = 256 * 1024;
const MAX_HEADER_LEN: usize = 64 * 1024;
const MAX_ARCHIVE_ENTRY: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 4096;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArchiveHeader {
    pub version: u32,
    pub username: String,
    pub created_at: String,
    pub cipher: String,
    pub chunk_size: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kdf: Option<serde_json::Value>,
    pub wrapped_dek_b64: String,
    #[serde(default)]
    pub includes_media: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ArchiveError {
    #[error("archive is malformed")]
    Malformed,
    #[error("archive encryption failed")]
    Decrypt,
    #[error("archive belongs to another user")]
    WrongUser,
    #[error("unsupported archive version")]
    Unsupported,
    #[error("archive io error: {0}")]
    Io(#[from] std::io::Error),
}

/// Plaintext entries and header recovered from an archive (tests/restore).
#[derive(Debug, Clone)]
pub struct RestoredArchive {
    pub header: ArchiveHeader,
    pub entries: BTreeMap<String, Vec<u8>>,
}

impl RestoredArchive {
    /// Reconstruct the encrypted `vault.json` without the verifier. The
    /// verifier is recomputed from the DEK on restore.
    pub fn reconstruct_vault(
        &self,
        key: &UserKey,
        expected_username: &str,
    ) -> Result<serde_json::Value, ArchiveError> {
        let kdf = self.header.kdf.clone().ok_or(ArchiveError::Malformed)?;
        let verifier = crypto::b64_encode(&crypto::verifier(key, expected_username));
        Ok(serde_json::json!({
            "mode": "encrypted",
            "version": 1,
            "kdf": kdf,
            "wrapped_dek_b64": self.header.wrapped_dek_b64,
            "verifier_b64": verifier,
        }))
    }
}

/// A transient encrypted archive on the server. Dropping it removes both the
/// file and the private job directory; nothing persists after upload.
#[derive(Debug)]
pub struct TempArchive {
    pub path: PathBuf,
    job_dir: PathBuf,
    pub size: u64,
    pub sha256: String,
    pub header: ArchiveHeader,
    /// What the archived database looked like, for the retention rules.
    pub contents: SnapshotContents,
}

/// Facts about the archived `messages.db`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SnapshotContents {
    /// `None` when the database could not be counted.
    pub messages: Option<i64>,
    /// When the database file was created, if it knows.
    pub created_at: Option<i64>,
}

impl Drop for TempArchive {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_dir_all(&self.job_dir);
    }
}

struct CleanupDir {
    path: PathBuf,
    armed: bool,
}

impl Drop for CleanupDir {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

/// Bundle the user's encrypted vault/database into a transient encrypted file.
pub async fn build_archive_file(
    config: &Config,
    user: &crate::models::User,
    key: &UserKey,
) -> Result<TempArchive, AppError> {
    if !matches!(user.storage_mode, StorageMode::Encrypted) {
        return Err(AppError::forbidden_code(
            "plain_mode_unsupported",
            "Drive backups are only available for encrypted vaults",
        ));
    }
    let paths = UserPaths::new(&config.data_dir, &user.username)
        .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
    let vault = storage::read_vault(&paths)?;
    let Vault::Encrypted {
        version: vault_version,
        kdf,
        wrapped_dek_b64,
        ..
    } = &vault
    else {
        return Err(AppError::forbidden_code(
            "plain_mode_unsupported",
            "Drive backups are only available for encrypted vaults",
        ));
    };
    let kdf_value = serde_json::to_value(kdf)
        .map_err(|error| AppError::internal(format_args!("invalid vault kdf: {error}")))?;
    let created_at = now().to_rfc3339_opts(SecondsFormat::Millis, true);
    let header = ArchiveHeader {
        version: ARCHIVE_VERSION,
        username: user.username.clone(),
        created_at,
        cipher: CIPHER_NAME.to_owned(),
        chunk_size: DEFAULT_CHUNK_SIZE,
        kdf: Some(kdf_value.clone()),
        wrapped_dek_b64: wrapped_dek_b64.clone(),
        includes_media: false,
        sha256: None,
    };

    let tmp_root = config.data_dir.join("backup-tmp");
    storage::create_dir_private(&tmp_root)
        .map_err(|error| AppError::internal(format_args!("backup temp dir: {error}")))?;
    let job_dir = tmp_root.join(format!("job-{}", Uuid::new_v4()));
    storage::create_dir_private(&job_dir)
        .map_err(|error| AppError::internal(format_args!("backup job dir: {error}")))?;
    let mut cleanup = CleanupDir {
        path: job_dir.clone(),
        armed: true,
    };

    let snapshot_path = job_dir.join("messages.db");
    let contents = snapshot_messages_db(&paths, &snapshot_path, &user.username, key).await?;

    let archive_path = job_dir.join("vault-backup.ppbak");
    let vault_bytes = serde_json::to_vec(&serde_json::json!({
        "mode": "encrypted",
        "version": vault_version,
        "kdf": kdf_value,
        "wrapped_dek_b64": wrapped_dek_b64,
    }))
    .map_err(|error| AppError::internal(format_args!("serialize vault header: {error}")))?;

    let write_result = (|| -> Result<(), AppError> {
        let header_json = serde_json::to_vec(&header).map_err(|error| {
            AppError::internal(format_args!("serialize archive header: {error}"))
        })?;
        let header_len = u32::try_from(header_json.len())
            .map_err(|_| AppError::internal("archive header too large"))?;
        let header_len_bytes = header_len.to_be_bytes();
        let header_hash = crypto::sha256_hex(&header_json);
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&archive_path)
            .map_err(|error| AppError::internal(format_args!("create archive: {error}")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        file.write_all(ARCHIVE_MAGIC)?;
        file.write_all(&header_len_bytes)?;
        file.write_all(&header_json)?;

        let chunk_writer = ChunkEncryptWriter::new(
            file,
            key.clone(),
            format!(
                "ppipac:v1:{}:backup:v{ARCHIVE_VERSION}:{header_hash}",
                user.username
            ),
            DEFAULT_CHUNK_SIZE,
        );
        let mut gz = GzEncoder::new(chunk_writer, Compression::default());

        write_entry_bytes(&mut gz, "vault.json", &vault_bytes)?;
        write_entry_file(&mut gz, "messages.db", &snapshot_path)?;

        let creds = paths.whatsapp_creds();
        if creds.is_file() {
            write_entry_file(&mut gz, "whatsapp/creds.enc", &creds)?;
        }

        let mut account_entries: Vec<(String, PathBuf)> = Vec::new();
        if let Ok(entries) = fs::read_dir(paths.accounts_dir()) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !valid_path_segment(&name) {
                    continue;
                }
                let creds = entry.path().join("credentials.enc");
                if creds.is_file() {
                    account_entries.push((format!("accounts/{name}/credentials.enc"), creds));
                }
            }
        }
        account_entries.sort_by(|a, b| a.0.cmp(&b.0));
        for (name, path) in account_entries {
            write_entry_file(&mut gz, &name, &path)?;
        }

        let chunk_writer = gz
            .finish()
            .map_err(|error| AppError::internal(format_args!("gzip archive: {error}")))?;
        let file = chunk_writer
            .finish()
            .map_err(|error| AppError::internal(format_args!("finish archive: {error}")))?;
        file.sync_all()?;
        Ok(())
    })();

    // The plaintext snapshot is removed as soon as encryption is done, even if
    // the encryption pass failed.
    let _ = fs::remove_file(&snapshot_path);
    write_result?;

    let (size, sha256) = hash_file(&archive_path)?;
    cleanup.armed = false;
    Ok(TempArchive {
        path: archive_path,
        job_dir,
        size,
        sha256,
        header,
        contents,
    })
}

/// Write a consistent copy of the user's database without the content that is
/// meant to vanish. The live database is only read.
async fn snapshot_messages_db(
    paths: &UserPaths,
    snapshot_path: &Path,
    username: &str,
    key: &UserKey,
) -> Result<SnapshotContents, AppError> {
    // Never create a missing per-user messages.db as a backup side effect;
    // an in-memory empty database gives a valid empty snapshot instead.
    let exists = paths.messages_db().exists();
    let options = if exists {
        SqliteConnectOptions::new()
            .filename(paths.messages_db())
            .busy_timeout(Duration::from_secs(5))
    } else {
        SqliteConnectOptions::new().in_memory(true)
    };
    vacuum_into(options, snapshot_path).await?;
    if !exists {
        // A database that is not there is as new as it gets.
        return Ok(SnapshotContents {
            messages: Some(0),
            created_at: Some(crate::models::now_ms()),
        });
    }
    let snapshot = || {
        SqliteConnectOptions::new()
            .filename(snapshot_path)
            .foreign_keys(false)
            // No side files with remains of what is scrubbed.
            .journal_mode(SqliteJournalMode::Memory)
            .synchronous(SqliteSynchronous::Off)
    };
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(snapshot())
        .await?;
    let result = async {
        let scrubbed = scrub_vanishing(&pool, username, key).await?;
        // Both are only hints: a database without these tables is archived too.
        let messages = sqlx::query_scalar("SELECT COUNT(*) FROM messages")
            .fetch_one(&pool)
            .await
            .ok();
        let created_at: Option<String> =
            sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
                .bind(storage::DB_CREATED_AT)
                .fetch_optional(&pool)
                .await
                .ok()
                .flatten();
        let contents = SnapshotContents {
            messages,
            created_at: created_at.and_then(|at| at.parse().ok()),
        };
        Ok::<_, AppError>((scrubbed, contents))
    }
    .await;
    pool.close().await;
    let (scrubbed, contents) = result?;
    if scrubbed {
        // Overwritten values may survive in the slack of their pages; only a
        // rebuilt file is free of them.
        let rebuilt = snapshot_path.with_extension("rebuilt");
        vacuum_into(snapshot(), &rebuilt).await?;
        fs::rename(&rebuilt, snapshot_path)?;
    }
    Ok(contents)
}

async fn vacuum_into(source: SqliteConnectOptions, target: &Path) -> Result<(), AppError> {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(source)
        .await?;
    let result = sqlx::query("VACUUM INTO ?")
        .bind(target.to_string_lossy().to_string())
        .execute(&pool)
        .await;
    pool.close().await;
    result?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(target, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

/// Remove the content of view-once and disappearing messages from a snapshot
/// and what the database knows about their files. The rows stay, so replies
/// keep their target; they show as viewed or as no longer available. Messages
/// the user or a sender deleted are kept on purpose: the app keeps them, too.
/// Returns whether there was anything to remove.
async fn scrub_vanishing(
    pool: &SqlitePool,
    username: &str,
    key: &UserKey,
) -> Result<bool, AppError> {
    let tables: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master \
         WHERE type = 'table' AND name IN ('messages', 'media')",
    )
    .fetch_one(pool)
    .await?;
    if tables < 2 {
        return Ok(false);
    }
    for table in ["messages", "media"] {
        // Missing until the account is opened by this version once.
        storage::ensure_column(
            pool,
            table,
            storage::NO_CLOUD_BACKUP,
            "INTEGER NOT NULL DEFAULT 0",
        )
        .await?;
    }
    // Transcript hardening columns may also be missing in snapshots of an
    // account DB that has not been opened since upgrade.
    for (name, definition) in [
        ("transcription_enc", "INTEGER NOT NULL DEFAULT 0"),
        ("transcription_language", "TEXT"),
        ("transcription_error", "TEXT"),
    ] {
        storage::ensure_column(pool, "media", name, definition).await?;
    }

    let mut vanishing: Vec<String> = Vec::new();
    {
        let mut rows = sqlx::query(
            "SELECT m.id, m.raw_metadata, m.raw_metadata_enc, \
                (m.view_once != 0 OR m.no_cloud_backup != 0 OR COALESCE(md.view_once, 0) != 0 \
                    OR COALESCE(md.ephemeral, 0) != 0 OR md.expires_at IS NOT NULL) AS marked \
             FROM messages m LEFT JOIN media md ON md.id = m.media_id \
             WHERE marked OR m.raw_metadata IS NOT NULL",
        )
        .fetch(pool);
        while let Some(row) = rows.try_next().await? {
            let id: String = row.try_get("id")?;
            if row.try_get::<i64, _>("marked")? != 0 {
                vanishing.push(id);
                continue;
            }
            let Some(raw) = row.try_get::<Option<String>, _>("raw_metadata")? else {
                continue;
            };
            let raw = if row.try_get::<i64, _>("raw_metadata_enc")? == 0 {
                raw
            } else {
                let aad = crypto::aad(username, "message.raw_metadata", &id);
                match crypto::decrypt_field(key, &aad, &raw) {
                    Ok(raw) => raw,
                    // Nobody can read it, nor what it said about the message.
                    Err(_) => continue,
                }
            };
            let disappears = serde_json::from_str(&raw)
                .is_ok_and(|metadata| crate::models::metadata_is_disappearing(&metadata));
            if disappears {
                vanishing.push(id);
            }
        }
    }

    let now = crate::models::now_ms();
    let mut tx = pool.begin().await?;
    let mut scrubbed = !vanishing.is_empty();
    for id in &vanishing {
        sqlx::query(
            "UPDATE messages SET text = NULL, text_enc = 0, mentions = NULL, mentions_enc = 0, \
                raw_metadata = NULL, raw_metadata_enc = 0, poll_json = NULL, poll_enc = 0, \
                reactions = '[]', no_cloud_backup = 1, \
                viewed_at = CASE WHEN view_once != 0 THEN COALESCE(viewed_at, ?1) \
                    ELSE viewed_at END, \
                deleted_at = CASE WHEN view_once != 0 THEN deleted_at \
                    ELSE COALESCE(deleted_at, ?1) END, \
                deleted_reason = CASE WHEN view_once != 0 THEN deleted_reason \
                    ELSE COALESCE(deleted_reason, 'disappeared') END \
             WHERE id = ?2",
        )
        .bind(now)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    let files = sqlx::query(
        "UPDATE media SET file_name = NULL, sha256 = NULL, waveform = NULL, \
            transcription = NULL, transcription_status = NULL, transcription_enc = 0, \
            transcription_language = NULL, transcription_error = NULL, \
            thumbnail_available = 0, \
            no_cloud_backup = 1 \
         WHERE view_once != 0 OR ephemeral != 0 OR expires_at IS NOT NULL \
            OR no_cloud_backup != 0 \
            OR id IN (SELECT media_id FROM messages WHERE no_cloud_backup != 0)",
    )
    .execute(&mut *tx)
    .await?;
    scrubbed |= files.rows_affected() > 0;
    tx.commit().await?;
    Ok(scrubbed)
}

fn hash_file(path: &Path) -> std::io::Result<(u64, String)> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    let mut total = 0_u64;
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total += read as u64;
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        write!(&mut hex, "{byte:02x}").expect("writing to String cannot fail");
    }
    Ok((total, hex))
}

fn valid_path_segment(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value != "."
        && value != ".."
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn validate_entry_name(name: &str) -> Result<(), ArchiveError> {
    if name.is_empty() || name.len() > 512 || name.starts_with('/') || name.contains('\\') {
        return Err(ArchiveError::Malformed);
    }
    for segment in name.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(ArchiveError::Malformed);
        }
    }
    Ok(())
}

fn write_entry_header(w: &mut impl Write, name: &str, size: u64) -> std::io::Result<()> {
    let name_len = u32::try_from(name.len())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "name too long"))?;
    w.write_all(&name_len.to_be_bytes())?;
    w.write_all(name.as_bytes())?;
    w.write_all(&size.to_be_bytes())?;
    Ok(())
}

fn write_entry_bytes(w: &mut impl Write, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    write_entry_header(w, name, bytes.len() as u64)?;
    w.write_all(bytes)
}

fn write_entry_file(w: &mut impl Write, name: &str, path: &Path) -> std::io::Result<()> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    write_entry_header(w, name, size)?;
    let copied = std::io::copy(&mut file, w)?;
    if copied != size {
        return Err(std::io::Error::new(
            std::io::ErrorKind::UnexpectedEof,
            "file changed while archiving",
        ));
    }
    Ok(())
}

/// Streaming chunk encryptor: buffers gzip bytes into fixed plaintext chunks,
/// sealing each with XChaCha20-Poly1305 and a chunk-order AAD.
struct ChunkEncryptWriter<W: Write> {
    inner: W,
    key: UserKey,
    aad_prefix: String,
    chunk_size: usize,
    index: u64,
    buffer: Vec<u8>,
}

impl<W: Write> ChunkEncryptWriter<W> {
    fn new(inner: W, key: UserKey, aad_prefix: String, chunk_size: usize) -> Self {
        Self {
            inner,
            key,
            aad_prefix,
            chunk_size,
            index: 0,
            buffer: Vec::with_capacity(chunk_size),
        }
    }

    fn flush_chunk(&mut self) -> std::io::Result<()> {
        if self.buffer.is_empty() {
            return Ok(());
        }
        let aad = format!("{}:{}", self.aad_prefix, self.index);
        let sealed = crypto::seal(self.key.as_bytes(), &self.buffer, aad.as_bytes())
            .map_err(|error| std::io::Error::other(format!("archive seal: {error}")))?;
        self.inner.write_all(&sealed)?;
        self.buffer.clear();
        self.index += 1;
        Ok(())
    }

    fn finish(mut self) -> std::io::Result<W> {
        self.flush_chunk()?;
        self.inner.flush()?;
        Ok(self.inner)
    }
}

impl<W: Write> Write for ChunkEncryptWriter<W> {
    fn write(&mut self, mut bytes: &[u8]) -> std::io::Result<usize> {
        let total = bytes.len();
        while !bytes.is_empty() {
            let space = self.chunk_size - self.buffer.len();
            let take = space.min(bytes.len());
            self.buffer.extend_from_slice(&bytes[..take]);
            bytes = &bytes[take..];
            if self.buffer.len() == self.chunk_size {
                self.flush_chunk()?;
            }
        }
        Ok(total)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// The readable part in front of the encrypted records.
#[derive(Debug, Clone)]
pub struct ParsedHeader {
    pub header: ArchiveHeader,
    /// Binds the records to this very header.
    hash: String,
    /// Where the first record starts.
    pub body_at: usize,
}

/// As long as the readable part can get.
pub const MAX_HEAD_LEN: usize = ARCHIVE_MAGIC.len() + 4 + MAX_HEADER_LEN;

/// Read the header from the first bytes of an archive.
pub fn parse_header(bytes: &[u8]) -> Result<ParsedHeader, ArchiveError> {
    let start = ARCHIVE_MAGIC.len() + 4;
    if bytes.len() < start || &bytes[..ARCHIVE_MAGIC.len()] != ARCHIVE_MAGIC {
        return Err(ArchiveError::Malformed);
    }
    let header_len = u32::from_be_bytes(
        bytes[ARCHIVE_MAGIC.len()..start]
            .try_into()
            .map_err(|_| ArchiveError::Malformed)?,
    ) as usize;
    if header_len == 0 || header_len > MAX_HEADER_LEN || start + header_len > bytes.len() {
        return Err(ArchiveError::Malformed);
    }
    let body_at = start + header_len;
    let header_json = &bytes[start..body_at];
    let value: serde_json::Value =
        serde_json::from_slice(header_json).map_err(|_| ArchiveError::Malformed)?;
    // A newer header may not even have the fields of this version.
    let version = value.get("version").and_then(serde_json::Value::as_u64);
    if version.is_some_and(|version| version != u64::from(ARCHIVE_VERSION)) {
        return Err(ArchiveError::Unsupported);
    }
    let header: ArchiveHeader =
        serde_json::from_value(value).map_err(|_| ArchiveError::Malformed)?;
    if header.cipher != CIPHER_NAME {
        return Err(ArchiveError::Unsupported);
    }
    if !(1024..=4 * 1024 * 1024).contains(&header.chunk_size) || header.kdf.is_none() {
        return Err(ArchiveError::Malformed);
    }
    Ok(ParsedHeader {
        header,
        hash: crypto::sha256_hex(header_json),
        body_at,
    })
}

impl ParsedHeader {
    /// Length of every encrypted record but the last, which may be shorter.
    pub fn record_len(&self) -> usize {
        self.header.chunk_size + crypto::NONCE_LEN + crypto::TAG_LEN
    }

    pub fn open_record(
        &self,
        key: &UserKey,
        index: u64,
        record: &[u8],
    ) -> Result<Vec<u8>, ArchiveError> {
        let aad = format!(
            "ppipac:v1:{}:backup:v{ARCHIVE_VERSION}:{}:{index}",
            self.header.username, self.hash
        );
        crypto::open(key.as_bytes(), record, aad.as_bytes())
            .map(|opened| opened.to_vec())
            .map_err(|_| ArchiveError::Decrypt)
    }
}

/// Streaming counterpart of [`ChunkEncryptWriter`].
struct ChunkDecryptReader<'a, R: Read> {
    inner: R,
    head: &'a ParsedHeader,
    key: &'a UserKey,
    index: u64,
    opened: Vec<u8>,
    at: usize,
}

impl<R: Read> Read for ChunkDecryptReader<'_, R> {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.at == self.opened.len() {
            let limit = self.head.record_len();
            let mut record = Vec::with_capacity(limit);
            self.inner
                .by_ref()
                .take(limit as u64)
                .read_to_end(&mut record)?;
            if record.is_empty() {
                return Ok(0);
            }
            self.opened = self
                .head
                .open_record(self.key, self.index, &record)
                .map_err(std::io::Error::other)?;
            self.at = 0;
            self.index += 1;
        }
        let len = out.len().min(self.opened.len() - self.at);
        out[..len].copy_from_slice(&self.opened[self.at..self.at + len]);
        self.at += len;
        Ok(len)
    }
}

/// More than any real database shrinks; the room on top is for empty pages.
const MAX_RATIO: u64 = 200;
const RATIO_FREE: u64 = 64 * 1024 * 1024;
const MAX_UNPACKED: u64 = 16 * 1024 * 1024 * 1024;

/// Unpack the message database, and the files that old archives had inside,
/// into the user directory `target`. Nothing in the archive is trusted before
/// it was authenticated, names are only compared and never used as a path, and
/// what comes out is limited. Credentials are left out on purpose. Blocking.
///
/// [`ArchiveError::Io`] means that writing failed; whatever is wrong with the
/// archive is any other error, and then `target` is worthless.
pub fn unpack_archive(
    archive: &Path,
    key: &UserKey,
    username: &str,
    target: &UserPaths,
) -> Result<(), ArchiveError> {
    let mut file = File::open(archive)?;
    let size = file.metadata()?.len();
    let mut start = Vec::new();
    Read::by_ref(&mut file)
        .take(MAX_HEAD_LEN as u64)
        .read_to_end(&mut start)?;
    let head = parse_header(&start)?;
    if head.header.username != username {
        return Err(ArchiveError::WrongUser);
    }
    file.seek(SeekFrom::Start(head.body_at as u64))?;
    let records = ChunkDecryptReader {
        inner: file,
        head: &head,
        key,
        index: 0,
        opened: Vec::new(),
        at: 0,
    };
    let unzipped = flate2::bufread::GzDecoder::new(BufReader::new(records));
    let limit = size
        .saturating_mul(MAX_RATIO)
        .saturating_add(RATIO_FREE)
        .min(MAX_UNPACKED);
    let mut entries = unzipped.take(limit);

    let mut seen = HashSet::new();
    while let Some((name, size)) = next_entry(&mut entries)? {
        if seen.len() >= MAX_ARCHIVE_ENTRIES || size > MAX_ARCHIVE_ENTRY {
            return Err(ArchiveError::Malformed);
        }
        let place = if name == "messages.db" {
            Some(target.messages_db())
        } else {
            // Files are stored as they lie on the disk: encrypted one by one.
            name.strip_prefix("media/")
                .and_then(|id| Uuid::parse_str(id).ok())
                .and_then(|id| target.media_file(&id.to_string()))
        };
        if !seen.insert(name) {
            return Err(ArchiveError::Malformed);
        }
        let mut content = entries.by_ref().take(size);
        let copied = match place {
            Some(path) => copy_entry(&mut content, &mut private_file(&path)?)?,
            None => copy_entry(&mut content, &mut std::io::sink())?,
        };
        if copied != size {
            return Err(ArchiveError::Malformed);
        }
    }
    // The end of the gzip stream (with its checksum) was reached, and nothing
    // may follow it: a shortened archive has no end.
    let mut rest = entries.into_inner().into_inner();
    let mut byte = [0_u8; 1];
    if !seen.contains("messages.db") || !matches!(rest.read(&mut byte), Ok(0)) {
        return Err(ArchiveError::Malformed);
    }
    Ok(())
}

fn private_file(path: &Path) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// Name and size of the next entry, `None` at the proper end.
fn next_entry(entries: &mut impl Read) -> Result<Option<(String, u64)>, ArchiveError> {
    let mut first = [0_u8; 1];
    if entries
        .read(&mut first)
        .map_err(|_| ArchiveError::Malformed)?
        == 0
    {
        return Ok(None);
    }
    let mut fill = |len: usize| {
        let mut bytes = vec![0_u8; len];
        match entries.read_exact(&mut bytes) {
            Ok(()) => Ok(bytes),
            Err(_) => Err(ArchiveError::Malformed),
        }
    };
    let rest = fill(3)?;
    let name_len = u32::from_be_bytes([first[0], rest[0], rest[1], rest[2]]) as usize;
    if name_len == 0 || name_len > 512 {
        return Err(ArchiveError::Malformed);
    }
    let name = String::from_utf8(fill(name_len)?).map_err(|_| ArchiveError::Malformed)?;
    validate_entry_name(&name)?;
    let size: [u8; 8] = fill(8)?.try_into().map_err(|_| ArchiveError::Malformed)?;
    Ok(Some((name, u64::from_be_bytes(size))))
}

/// Like [`std::io::copy`], but tells a bad archive from a full disk.
fn copy_entry(from: &mut impl Read, to: &mut impl Write) -> Result<u64, ArchiveError> {
    let mut buffer = vec![0_u8; 128 * 1024];
    let mut copied = 0;
    loop {
        let len = from
            .read(&mut buffer)
            .map_err(|_| ArchiveError::Malformed)?;
        if len == 0 {
            to.flush()?;
            return Ok(copied);
        }
        to.write_all(&buffer[..len])?;
        copied += len as u64;
    }
}

/// Decrypt an archive produced by [`build_archive_file`] in memory (tests).
pub fn decrypt_archive_bytes(
    bytes: &[u8],
    key: &UserKey,
    expected_username: &str,
) -> Result<RestoredArchive, ArchiveError> {
    let head = parse_header(bytes)?;
    if head.header.username != expected_username {
        return Err(ArchiveError::WrongUser);
    }
    let body = &bytes[head.body_at..];
    if body.is_empty() {
        return Err(ArchiveError::Malformed);
    }
    let mut compressed = Vec::new();
    for (index, record) in body.chunks(head.record_len()).enumerate() {
        compressed.extend_from_slice(&head.open_record(key, index as u64, record)?);
    }

    let mut decoder = GzDecoder::new(compressed.as_slice());
    let mut container = Vec::new();
    decoder
        .read_to_end(&mut container)
        .map_err(|_| ArchiveError::Malformed)?;

    let entries = parse_entries(&container)?;
    Ok(RestoredArchive {
        header: head.header,
        entries,
    })
}

fn parse_entries(container: &[u8]) -> Result<BTreeMap<String, Vec<u8>>, ArchiveError> {
    let mut entries = BTreeMap::new();
    let mut cursor = 0_usize;
    while cursor < container.len() {
        if container.len() - cursor < 4 {
            return Err(ArchiveError::Malformed);
        }
        let name_len = u32::from_be_bytes(
            container[cursor..cursor + 4]
                .try_into()
                .map_err(|_| ArchiveError::Malformed)?,
        ) as usize;
        cursor += 4;
        if name_len == 0 || name_len > 512 || container.len() - cursor < name_len + 8 {
            return Err(ArchiveError::Malformed);
        }
        let name = std::str::from_utf8(&container[cursor..cursor + name_len])
            .map_err(|_| ArchiveError::Malformed)?
            .to_owned();
        cursor += name_len;
        validate_entry_name(&name)?;
        let size = u64::from_be_bytes(
            container[cursor..cursor + 8]
                .try_into()
                .map_err(|_| ArchiveError::Malformed)?,
        );
        cursor += 8;
        if size > MAX_ARCHIVE_ENTRY {
            return Err(ArchiveError::Malformed);
        }
        let size = usize::try_from(size).map_err(|_| ArchiveError::Malformed)?;
        if container.len() - cursor < size {
            return Err(ArchiveError::Malformed);
        }
        if entries.len() >= MAX_ARCHIVE_ENTRIES || entries.contains_key(&name) {
            return Err(ArchiveError::Malformed);
        }
        entries.insert(name, container[cursor..cursor + size].to_vec());
        cursor += size;
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An archive of these entries as anybody with the key could make it.
    fn archive_of(key: &UserKey, entries: &[(&str, u64, &[u8])]) -> Vec<u8> {
        let header = serde_json::json!({
            "version": 1, "username": "alice", "created_at": "2026-01-01T00:00:00Z",
            "cipher": CIPHER_NAME, "chunk_size": 1024, "kdf": {}, "wrapped_dek_b64": "",
        });
        let header = serde_json::to_vec(&header).expect("header");
        let mut out = ARCHIVE_MAGIC.to_vec();
        out.extend_from_slice(&u32::try_from(header.len()).unwrap().to_be_bytes());
        out.extend_from_slice(&header);
        let aad = format!("ppipac:v1:alice:backup:v1:{}", crypto::sha256_hex(&header));
        let writer = ChunkEncryptWriter::new(out, key.clone(), aad, 1024);
        let mut gz = GzEncoder::new(writer, Compression::best());
        for (name, size, content) in entries {
            write_entry_header(&mut gz, name, *size).expect("entry");
            gz.write_all(content).expect("content");
        }
        gz.finish().expect("gzip").finish().expect("finish")
    }

    #[test]
    fn unpacking_trusts_nothing() {
        let key = UserKey::new([5_u8; crypto::KEY_LEN]);
        let id = Uuid::new_v4().to_string();
        let unpack = |bytes: &[u8]| {
            let dir = tempfile::tempdir().expect("dir");
            let target = UserPaths::new(dir.path(), "alice").expect("paths");
            target.ensure().expect("dirs");
            let archive = dir.path().join("archive");
            fs::write(&archive, bytes).expect("write");
            let result = unpack_archive(&archive, &key, "alice", &target);
            (result, target, dir)
        };
        let media = format!("media/{id}");
        let thumbnail = format!("media/{id}.thumb");
        let good = archive_of(
            &key,
            &[
                ("vault.json", 2, b"{}"),
                ("messages.db", 3, b"abc"),
                ("whatsapp/creds.enc", 5, b"creds"),
                (&media, 4, b"file"),
                (&thumbnail, 1, b"t"),
                ("something/new", 1, b"x"),
            ],
        );
        let (result, target, _dir) = unpack(&good);
        result.expect("good archive");
        assert_eq!(fs::read(target.messages_db()).unwrap(), b"abc");
        assert_eq!(fs::read(target.media_dir().join(&id)).unwrap(), b"file");
        assert_eq!(fs::read_dir(target.media_dir()).unwrap().count(), 1);
        assert!(!target.whatsapp_creds().exists() && !target.vault().exists());

        let db: (&str, u64, &[u8]) = ("messages.db", 3, b"abc");
        let bad: Vec<(&str, Vec<u8>)> = vec![
            ("no database", archive_of(&key, &[("vault.json", 2, b"{}")])),
            ("twice", archive_of(&key, &[db, db])),
            (
                "way out",
                archive_of(&key, &[db, ("media/../../x", 1, b"x")]),
            ),
            ("absolute", archive_of(&key, &[db, ("/etc/x", 1, b"x")])),
            (
                "too short",
                archive_of(&key, &[("messages.db", 30, b"abc")]),
            ),
            (
                "huge",
                archive_of(&key, &[("messages.db", u64::MAX, b"abc")]),
            ),
            (
                "half an entry",
                archive_of(&key, &[db, ("media", 0, b"\0\0")]),
            ),
            ("empty", archive_of(&key, &[])),
        ];
        for (what, bytes) in bad {
            assert!(
                matches!(unpack(&bytes).0, Err(ArchiveError::Malformed)),
                "{what}"
            );
        }
        for len in 0..good.len() {
            assert!(unpack(&good[..len]).0.is_err(), "shortened to {len}");
        }
        let mut longer = good.clone();
        longer.push(0);
        assert!(unpack(&longer).0.is_err(), "something behind the end");
        // 120 MiB of zeros shrink to about 120 kB, far beyond the allowed ratio.
        let zeros = vec![0_u8; 120 * 1024 * 1024];
        let bomb = archive_of(&key, &[("messages.db", zeros.len() as u64, &zeros)]);
        assert!(unpack(&bomb).0.is_err(), "bomb");
    }

    #[test]
    fn chunk_writer_and_parser_roundtrip() {
        let key = UserKey::new([5_u8; crypto::KEY_LEN]);
        let header = ArchiveHeader {
            version: ARCHIVE_VERSION,
            username: "alice".to_owned(),
            created_at: "2026-01-01T00:00:00Z".to_owned(),
            cipher: CIPHER_NAME.to_owned(),
            chunk_size: 1024,
            kdf: Some(serde_json::json!({"algo":"argon2id"})),
            wrapped_dek_b64: "d3JhcA==".to_owned(),
            includes_media: false,
            sha256: None,
        };
        let header_json = serde_json::to_vec(&header).expect("header");
        let header_hash = crypto::sha256_hex(&header_json);
        let mut out = Vec::new();
        {
            let writer = ChunkEncryptWriter::new(
                &mut out,
                key.clone(),
                format!("ppipac:v1:alice:backup:v{ARCHIVE_VERSION}:{header_hash}"),
                1024,
            );
            let mut gz = GzEncoder::new(writer, Compression::default());
            write_entry_bytes(&mut gz, "vault.json", b"{}").expect("entry");
            gz.finish().expect("gzip").finish().expect("chunks");
        }
        // Re-frame as a full archive by prepending magic/header.
        let mut archive = Vec::new();
        archive.extend_from_slice(ARCHIVE_MAGIC);
        archive.extend_from_slice(&(header_json.len() as u32).to_be_bytes());
        archive.extend_from_slice(&header_json);
        archive.extend_from_slice(&out);

        let restored = decrypt_archive_bytes(&archive, &key, "alice").expect("decrypt");
        assert_eq!(
            restored.entries.get("vault.json").map(Vec::as_slice),
            Some(&b"{}"[..])
        );
        assert!(matches!(
            decrypt_archive_bytes(&archive, &key, "bob"),
            Err(ArchiveError::WrongUser)
        ));
        assert!(decrypt_archive_bytes(&archive, &UserKey::new([6; 32]), "alice").is_err());
        let mut tampered = archive.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xff;
        assert!(decrypt_archive_bytes(&tampered, &key, "alice").is_err());
        // Tampering the plaintext header (even a byte that keeps valid JSON
        // and the same username) is caught by the header-hash AAD.
        let mut header_tampered = archive.clone();
        let header_start = ARCHIVE_MAGIC.len() + 4;
        let year = header_tampered[header_start..]
            .windows(4)
            .position(|window| window == b"2026")
            .expect("year in header")
            + header_start;
        header_tampered[year] = b'3';
        assert!(matches!(
            decrypt_archive_bytes(&header_tampered, &key, "alice"),
            Err(ArchiveError::Decrypt)
        ));
    }
}
