//! Filesystem layout and per-user SQLite storage.
//!
//! ```text
//! data/
//!   server.db
//!   users/<username>/
//!     vault.json
//!     messages.db
//!     media/<media_id>
//!     whatsapp/creds.enc
//! ```
//!
//! Usernames are validated before being used as path segments; media ids are
//! UUIDs. Nothing here accepts a caller-supplied path fragment unchecked.
//!
//! Encrypted fields are stored as base64 XChaCha20-Poly1305 ciphertext with a
//! companion `*_enc` flag. Plain mode stores the same columns as text with the
//! flag set to 0. Media files use the `PPIPAC1` container from [`crate::crypto`].

#![allow(dead_code)]

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::crypto::{self, UserKey};
use crate::error::AppError;
use crate::models::{
    from_ms, now_ms, to_ms, Chat, ChatKind, ChatWithLastMessage, Contact, DeliveryStatus,
    Direction, Media, MediaKind, Message, MessageKind, MessagePage, NewChat, NewContact, NewMedia,
    NewMessage, Reaction, StorageMode, User, Vault,
};

const MESSAGES_SCHEMA: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        remote_id TEXT UNIQUE,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        avatar_url TEXT,
        last_message_at INTEGER,
        unread_count INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        muted INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_name TEXT,
        size_bytes INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duration_ms INTEGER,
        sha256 TEXT,
        view_once INTEGER NOT NULL DEFAULT 0,
        viewed_at INTEGER,
        thumbnail_available INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    )",
    // `media_id` is an addition to the documented schema: the public Message
    // type carries a MediaRef, and `find_message_by_media_id` needs the link.
    "CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        remote_id TEXT,
        sender_id TEXT,
        sender_name TEXT,
        direction TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT,
        text_enc INTEGER NOT NULL DEFAULT 0,
        timestamp INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0,
        edited_at INTEGER,
        deleted_at INTEGER,
        deleted_reason TEXT,
        view_once INTEGER NOT NULL DEFAULT 0,
        viewed_at INTEGER,
        reply_to TEXT,
        reactions TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        raw_metadata TEXT,
        raw_metadata_enc INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        media_id TEXT REFERENCES media(id),
        UNIQUE(chat_id, remote_id)
    )",
    "CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY,
        remote_id TEXT UNIQUE,
        name TEXT,
        phone_number TEXT,
        avatar_url TEXT,
        updated_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )",
];

/// Indexes are created after [`migrate_messages_schema`] because older
/// databases do not have the `updated_at` column yet.
const MESSAGES_INDEXES: &[&str] = &[
    "CREATE INDEX IF NOT EXISTS idx_messages_chat_timestamp \
        ON messages(chat_id, timestamp DESC)",
    "CREATE INDEX IF NOT EXISTS idx_messages_media_id ON messages(media_id)",
    "CREATE INDEX IF NOT EXISTS idx_messages_chat_updated \
        ON messages(chat_id, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_messages_updated ON messages(updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_chats_last_message_at ON chats(last_message_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_chats_updated ON chats(updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_media_viewed_at ON media(viewed_at)",
    "CREATE INDEX IF NOT EXISTS idx_contacts_updated ON contacts(updated_at)",
];

const MESSAGE_SELECT: &str = "SELECT m.id, m.chat_id, m.sender_id, m.sender_name, \
    m.direction, m.kind, m.text, m.text_enc, m.timestamp, m.updated_at, m.edited_at, \
    m.deleted_at, m.deleted_reason, m.view_once, m.viewed_at, m.reply_to, m.reactions, \
    m.status, m.raw_metadata, m.raw_metadata_enc, m.created_at, m.media_id, \
    md.kind AS media_kind, md.mime_type AS media_mime_type, md.file_name AS media_file_name, \
    md.size_bytes AS media_size_bytes, md.width AS media_width, md.height AS media_height, \
    md.duration_ms AS media_duration_ms, md.thumbnail_available AS media_thumbnail_available \
    FROM messages m LEFT JOIN media md ON md.id = m.media_id";

const CHAT_COLUMNS: &str = "id, remote_id, title, kind, avatar_url, last_message_at, \
    unread_count, archived, muted, updated_at";

/// Longest thumbnail edge in pixels.
const THUMBNAIL_MAX_EDGE: u32 = 512;
const THUMBNAIL_JPEG_QUALITY: u8 = 78;

/* ------------------------------------------------------------------------- */
/* Filesystem helpers                                                        */
/* ------------------------------------------------------------------------- */

#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error("invalid username")]
    InvalidUsername,
    #[error("invalid media id")]
    InvalidMediaId,
}

/// Create a directory (and parents) with `0700` permissions.
pub fn create_dir_private(path: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(path)?;
    set_dir_permissions(path)?;
    Ok(())
}

/// Atomically write a private (`0600`) file: write `*.tmp` in the same
/// directory, fsync, then rename. The temp file is removed on error.
pub fn atomic_write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no parent")
    })?;
    let file_name = path
        .file_name()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no name"))?;
    let mut tmp_name = file_name.to_os_string();
    tmp_name.push(".tmp");
    let tmp = parent.join(tmp_name);

    let result = (|| -> std::io::Result<()> {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&tmp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
        }
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, path)?;
        Ok(())
    })();

    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

pub fn read_vault(paths: &UserPaths) -> Result<Vault, AppError> {
    let bytes = std::fs::read(paths.vault())?;
    serde_json::from_slice(&bytes)
        .map_err(|error| AppError::internal(format_args!("invalid vault.json: {error}")))
}

pub fn write_vault(paths: &UserPaths, vault: &Vault) -> Result<(), AppError> {
    paths.ensure()?;
    let bytes = serde_json::to_vec(vault)
        .map_err(|error| AppError::internal(format_args!("could not serialize vault: {error}")))?;
    atomic_write_private(&paths.vault(), &bytes)?;
    Ok(())
}

#[cfg(unix)]
fn set_dir_permissions(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))
}

#[cfg(not(unix))]
fn set_dir_permissions(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

#[cfg(unix)]
fn harden_sqlite_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    for candidate in [
        path.to_path_buf(),
        PathBuf::from(format!("{}-wal", path.display())),
        PathBuf::from(format!("{}-shm", path.display())),
    ] {
        if candidate.exists() {
            let _ = std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o600));
        }
    }
}

#[cfg(not(unix))]
fn harden_sqlite_permissions(_path: &Path) {}

/* ------------------------------------------------------------------------- */
/* Paths                                                                     */
/* ------------------------------------------------------------------------- */

/// Resolved paths for a single user.
#[derive(Debug, Clone)]
pub struct UserPaths {
    root: PathBuf,
}

impl UserPaths {
    pub fn new(data_dir: &Path, username: &str) -> Result<Self, StorageError> {
        validate_username(username)?;
        Ok(Self {
            root: data_dir.join("users").join(username),
        })
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    #[must_use]
    pub fn vault(&self) -> PathBuf {
        self.root.join("vault.json")
    }

    #[must_use]
    pub fn messages_db(&self) -> PathBuf {
        self.root.join("messages.db")
    }

    #[must_use]
    pub fn media_dir(&self) -> PathBuf {
        self.root.join("media")
    }

    #[must_use]
    pub fn whatsapp_dir(&self) -> PathBuf {
        self.root.join("whatsapp")
    }

    #[must_use]
    pub fn media_file(&self, media_id: &str) -> Option<PathBuf> {
        // Media ids are opaque server-generated UUIDs; refuse anything that
        // could escape the media directory if that ever changes.
        if media_id.is_empty()
            || !media_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return None;
        }
        Some(self.media_dir().join(media_id))
    }

    /// Path for the generated thumbnail of a media item. The `.thumb` suffix
    /// is appended after validating the id as a safe file stem.
    #[must_use]
    pub fn media_thumbnail_file(&self, media_id: &str) -> Option<PathBuf> {
        let stem = self.media_file(media_id)?;
        let mut name = stem.file_name()?.to_os_string();
        name.push(".thumb");
        Some(self.media_dir().join(name))
    }

    #[must_use]
    pub fn whatsapp_creds(&self) -> PathBuf {
        self.whatsapp_dir().join("creds.enc")
    }

    /// Create the user root, media, and whatsapp directories with `0700`.
    pub fn ensure(&self) -> Result<(), AppError> {
        create_dir_private(&self.root)?;
        create_dir_private(&self.media_dir())?;
        create_dir_private(&self.whatsapp_dir())?;
        Ok(())
    }
}

/// Usernames become path segments, so the rule is intentionally strict:
/// 3–32 characters, lowercase ASCII `[a-z0-9_-]`, starting with an
/// alphanumeric. No dots, separators, uppercase, or Unicode.
pub fn validate_username(username: &str) -> Result<(), StorageError> {
    let valid = (3..=32).contains(&username.len())
        && username
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && username
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '-'));
    if valid {
        Ok(())
    } else {
        Err(StorageError::InvalidUsername)
    }
}

/* ------------------------------------------------------------------------- */
/* Storage manager                                                           */
/* ------------------------------------------------------------------------- */

/// Process-wide cache of open per-user databases.
pub struct StorageManager {
    data_dir: PathBuf,
    cache: RwLock<HashMap<Uuid, Arc<UserStorage>>>,
}

impl StorageManager {
    #[must_use]
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            cache: RwLock::new(HashMap::new()),
        }
    }

    #[must_use]
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// Open a user's storage, reusing a cached handle when possible.
    ///
    /// Encrypted users require an unlocked [`UserKey`]; without one this fails
    /// with `423 Locked` even if a stale handle is cached.
    pub async fn open(
        &self,
        user: &User,
        key: Option<UserKey>,
    ) -> Result<Arc<UserStorage>, AppError> {
        if user.storage_mode == StorageMode::Encrypted && key.is_none() {
            return Err(AppError::locked("storage is locked"));
        }
        if let Some(existing) = self.cache.read().await.get(&user.id).cloned() {
            return Ok(existing);
        }

        let storage = UserStorage::open(user, key, &self.data_dir).await?;
        let storage = Arc::new(storage);

        let mut cache = self.cache.write().await;
        if let Some(existing) = cache.get(&user.id) {
            return Ok(existing.clone());
        }
        cache.insert(user.id, storage.clone());
        Ok(storage)
    }

    /// Open plain-mode storage. Fails for encrypted users.
    pub async fn open_plain(&self, user: &User) -> Result<Arc<UserStorage>, AppError> {
        if user.storage_mode != StorageMode::Plain {
            return Err(AppError::bad_request("user storage is encrypted"));
        }
        self.open(user, None).await
    }

    /// Drop the cached handle after lock/logout. The last clone dropping
    /// zeroizes the key and closes the pool.
    pub async fn invalidate(&self, user_id: Uuid) {
        self.cache.write().await.remove(&user_id);
    }

    pub async fn clear(&self) {
        self.cache.write().await.clear();
    }
}

/* ------------------------------------------------------------------------- */
/* Per-user storage                                                          */
/* ------------------------------------------------------------------------- */

/// An open per-user `messages.db` plus its media directory.
pub struct UserStorage {
    pub user_id: Uuid,
    pub username: String,
    pub mode: StorageMode,
    key: Option<UserKey>,
    pool: SqlitePool,
    media_dir: PathBuf,
    paths: UserPaths,
}

impl std::fmt::Debug for UserStorage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UserStorage")
            .field("user_id", &self.user_id)
            .field("username", &self.username)
            .field("mode", &self.mode)
            .field("key", &self.key)
            .finish_non_exhaustive()
    }
}

impl UserStorage {
    async fn open(user: &User, key: Option<UserKey>, data_dir: &Path) -> Result<Self, AppError> {
        let paths = UserPaths::new(data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid username: {error}")))?;
        paths.ensure()?;

        let key = match user.storage_mode {
            StorageMode::Plain => None,
            StorageMode::Encrypted => {
                let key = key.ok_or_else(|| AppError::locked("storage is locked"))?;
                verify_key_against_vault(&paths, &user.username, &key)?;
                Some(key)
            }
        };

        let pool = open_messages_pool(&paths.messages_db()).await?;
        Ok(Self {
            user_id: user.id,
            username: user.username.clone(),
            mode: user.storage_mode,
            key,
            pool,
            media_dir: paths.media_dir(),
            paths,
        })
    }

    #[must_use]
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    #[must_use]
    pub fn media_dir(&self) -> &Path {
        &self.media_dir
    }

    #[must_use]
    pub fn paths(&self) -> &UserPaths {
        &self.paths
    }

    fn key(&self) -> Result<&UserKey, AppError> {
        self.key
            .as_ref()
            .ok_or_else(|| AppError::locked("storage is locked"))
    }

    fn aad(&self, field: &str, record_id: Uuid) -> String {
        crypto::aad(&self.username, field, &record_id.to_string())
    }

    fn encrypt_text(
        &self,
        field: &str,
        record_id: Uuid,
        value: Option<&str>,
    ) -> Result<(Option<String>, i64), AppError> {
        let Some(value) = value else {
            return Ok((None, 0));
        };
        match self.mode {
            StorageMode::Plain => Ok((Some(value.to_owned()), 0)),
            StorageMode::Encrypted => {
                let aad = self.aad(field, record_id);
                Ok((Some(crypto::encrypt_field(self.key()?, &aad, value)), 1))
            }
        }
    }

    fn decrypt_text(
        &self,
        field: &str,
        record_id: Uuid,
        value: Option<String>,
        encrypted: i64,
    ) -> Result<Option<String>, AppError> {
        let Some(value) = value else {
            return Ok(None);
        };
        if encrypted == 0 {
            return Ok(Some(value));
        }
        let aad = self.aad(field, record_id);
        crypto::decrypt_field(self.key()?, &aad, &value)
            .map(Some)
            .map_err(|error| AppError::internal(format_args!("could not decrypt {field}: {error}")))
    }

    /* --------------------------------------------------------------------- */
    /* Chats                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn upsert_chat(&self, new: NewChat) -> Result<Chat, AppError> {
        let id = if let Some(remote_id) = &new.remote_id {
            let row = sqlx::query("SELECT id FROM chats WHERE remote_id = ?")
                .bind(remote_id)
                .fetch_optional(&self.pool)
                .await?;
            match row {
                Some(row) => {
                    let id: String = row.try_get("id")?;
                    Uuid::parse_str(&id).map_err(|error| {
                        AppError::internal(format_args!("invalid chat id: {error}"))
                    })?
                }
                None => new.id.unwrap_or_else(Uuid::new_v4),
            }
        } else {
            new.id.unwrap_or_else(Uuid::new_v4)
        };

        let now = now_ms();
        let result = sqlx::query(
            "INSERT INTO chats \
             (id, remote_id, title, kind, avatar_url, last_message_at, unread_count, archived, muted, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, NULL, 0, 0, 0, ?, ?) \
             ON CONFLICT(id) DO UPDATE SET \
               remote_id = COALESCE(excluded.remote_id, chats.remote_id), \
               title = CASE \
                 WHEN excluded.title = COALESCE(excluded.remote_id, chats.remote_id) \
                   AND chats.title != COALESCE(chats.remote_id, '') \
                 THEN chats.title \
                 ELSE excluded.title \
               END, \
               kind = excluded.kind, \
               avatar_url = COALESCE(excluded.avatar_url, chats.avatar_url), \
               updated_at = excluded.updated_at",
        )
        .bind(id.to_string())
        .bind(new.remote_id.as_deref())
        .bind(&new.title)
        .bind(new.kind.as_str())
        .bind(new.avatar_url.as_deref())
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await;

        if let Err(error) = result {
            if is_unique_violation(&error) {
                return Err(AppError::conflict("chat remote id is already in use"));
            }
            return Err(error.into());
        }

        self.get_chat(id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after upsert"))
    }

    pub async fn get_chat(&self, id: Uuid) -> Result<Option<Chat>, AppError> {
        let query = format!("SELECT {CHAT_COLUMNS} FROM chats WHERE id = ?");
        let row = sqlx::query(&query)
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref().map(chat_from_row).transpose()
    }

    pub async fn get_chat_by_remote_id(&self, remote_id: &str) -> Result<Option<Chat>, AppError> {
        let query = format!("SELECT {CHAT_COLUMNS} FROM chats WHERE remote_id = ?");
        let row = sqlx::query(&query)
            .bind(remote_id)
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref().map(chat_from_row).transpose()
    }

    pub async fn list_chats_with_last_message(&self) -> Result<Vec<ChatWithLastMessage>, AppError> {
        let query = format!(
            "SELECT {CHAT_COLUMNS} FROM chats \
             ORDER BY last_message_at IS NULL, last_message_at DESC, id ASC"
        );
        let rows = sqlx::query(&query).fetch_all(&self.pool).await?;

        let mut chats = Vec::with_capacity(rows.len());
        for row in &rows {
            let chat = chat_from_row(row)?;
            let last_message = self.last_message(chat.id).await?;
            chats.push(ChatWithLastMessage { chat, last_message });
        }
        Ok(chats)
    }

    /// Chats updated at or after `since_ms`, oldest first. Used by `/sync`.
    pub async fn chats_since(&self, since_ms: i64, limit: u32) -> Result<Vec<Chat>, AppError> {
        let limit = i64::from(limit.clamp(1, 500));
        let query = format!(
            "SELECT {CHAT_COLUMNS} FROM chats WHERE updated_at >= ? \
             ORDER BY updated_at ASC, id ASC LIMIT ?"
        );
        let rows = sqlx::query(&query)
            .bind(since_ms)
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        rows.iter().map(chat_from_row).collect()
    }

    pub async fn increment_unread(&self, chat_id: Uuid) -> Result<Chat, AppError> {
        let result = sqlx::query(
            "UPDATE chats SET unread_count = unread_count + 1, updated_at = ? WHERE id = ?",
        )
        .bind(now_ms())
        .bind(chat_id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("chat not found"));
        }
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after update"))
    }

    pub async fn mark_read(&self, chat_id: Uuid) -> Result<Chat, AppError> {
        let result = sqlx::query("UPDATE chats SET unread_count = 0, updated_at = ? WHERE id = ?")
            .bind(now_ms())
            .bind(chat_id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("chat not found"));
        }
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after update"))
    }

    /// Update mutable chat metadata. `avatar_url = Some(None)` clears the
    /// avatar; `None` leaves it unchanged.
    #[allow(clippy::option_option)]
    pub async fn update_chat_meta(
        &self,
        chat_id: Uuid,
        title: Option<&str>,
        avatar_url: Option<Option<&str>>,
        archived: Option<bool>,
        muted: Option<bool>,
    ) -> Result<Chat, AppError> {
        let chat = self
            .get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::not_found("chat not found"))?;
        let title = title.map_or_else(|| chat.title.clone(), str::to_owned);
        let avatar_url = match avatar_url {
            Some(value) => value.map(str::to_owned),
            None => chat.avatar_url,
        };
        let archived = archived.unwrap_or(chat.archived);
        let muted = muted.unwrap_or(chat.muted);

        sqlx::query(
            "UPDATE chats SET title = ?, avatar_url = ?, archived = ?, muted = ?, updated_at = ? \
             WHERE id = ?",
        )
        .bind(&title)
        .bind(avatar_url.as_deref())
        .bind(i64::from(archived))
        .bind(i64::from(muted))
        .bind(now_ms())
        .bind(chat_id.to_string())
        .execute(&self.pool)
        .await?;

        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after update"))
    }

    /* --------------------------------------------------------------------- */
    /* Messages                                                              */
    /* --------------------------------------------------------------------- */

    pub async fn insert_message(&self, new: NewMessage) -> Result<Message, AppError> {
        if let Some(remote_id) = &new.remote_id {
            if let Some(existing) = self
                .find_message_by_remote_id(new.chat_id, remote_id)
                .await?
            {
                return Ok(existing);
            }
        }

        let id = new.id.unwrap_or_else(Uuid::new_v4);
        let (text, text_enc) = self.encrypt_text("message.text", id, new.text.as_deref())?;
        let (raw_metadata, raw_metadata_enc) = match new.raw_metadata.as_ref() {
            None => (None, 0),
            Some(value) => {
                let serialized = serde_json::to_string(value).map_err(|error| {
                    AppError::bad_request(format!("invalid raw_metadata: {error}"))
                })?;
                self.encrypt_text("message.raw_metadata", id, Some(&serialized))?
            }
        };
        let now = now_ms();
        let timestamp = to_ms(new.timestamp);

        let result = sqlx::query(
            "INSERT INTO messages \
             (id, chat_id, remote_id, sender_id, sender_name, direction, kind, text, text_enc, \
              timestamp, edited_at, deleted_at, deleted_reason, view_once, viewed_at, reply_to, \
              reactions, status, raw_metadata, raw_metadata_enc, created_at, updated_at, media_id) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, NULL, ?, '[]', ?, ?, ?, ?, ?, ?)",
        )
        .bind(id.to_string())
        .bind(new.chat_id.to_string())
        .bind(new.remote_id.as_deref())
        .bind(new.sender_id.as_deref())
        .bind(new.sender_name.as_deref())
        .bind(new.direction.as_str())
        .bind(new.kind.as_str())
        .bind(text.as_deref())
        .bind(text_enc)
        .bind(timestamp)
        .bind(i64::from(new.view_once))
        .bind(new.reply_to.map(|id| id.to_string()))
        .bind(new.status.as_str())
        .bind(raw_metadata.as_deref())
        .bind(raw_metadata_enc)
        .bind(now)
        .bind(now)
        .bind(new.media_id.map(|id| id.to_string()))
        .execute(&self.pool)
        .await;

        if let Err(error) = result {
            if is_unique_violation(&error) {
                if let Some(remote_id) = &new.remote_id {
                    if let Some(existing) = self
                        .find_message_by_remote_id(new.chat_id, remote_id)
                        .await?
                    {
                        return Ok(existing);
                    }
                }
                return Err(AppError::conflict("message already exists"));
            }
            return Err(error.into());
        }

        // Keep the chat list ordering in sync without overwriting a newer
        // last_message_at from a concurrently inserted message.
        sqlx::query(
            "UPDATE chats SET \
               last_message_at = CASE \
                 WHEN last_message_at IS NULL OR last_message_at < ? THEN ? \
                 ELSE last_message_at END, \
               updated_at = ? \
             WHERE id = ?",
        )
        .bind(timestamp)
        .bind(timestamp)
        .bind(now)
        .bind(new.chat_id.to_string())
        .execute(&self.pool)
        .await?;

        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after insert"))
    }

    pub async fn get_message(&self, id: Uuid) -> Result<Option<Message>, AppError> {
        let query = format!("{MESSAGE_SELECT} WHERE m.id = ?");
        let row = sqlx::query(&query)
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| self.message_from_row(row))
            .transpose()
    }

    pub async fn list_messages(
        &self,
        chat_id: Uuid,
        before: Option<Uuid>,
        limit: u32,
        include_deleted: bool,
    ) -> Result<MessagePage, AppError> {
        let limit = if limit == 0 { 50 } else { limit.min(200) };
        let fetch_limit = i64::from(limit) + 1;

        let rows = if let Some(before) = before {
            let cursor = sqlx::query("SELECT timestamp FROM messages WHERE id = ? AND chat_id = ?")
                .bind(before.to_string())
                .bind(chat_id.to_string())
                .fetch_optional(&self.pool)
                .await?;
            let Some(cursor) = cursor else {
                return Err(AppError::bad_request("invalid message cursor"));
            };
            let cursor_timestamp: i64 = cursor.try_get("timestamp")?;
            let query = format!(
                "{MESSAGE_SELECT} WHERE m.chat_id = ? AND \
                 (m.timestamp < ? OR (m.timestamp = ? AND m.id < ?)) \
                 ORDER BY m.timestamp DESC, m.id DESC LIMIT ?"
            );
            sqlx::query(&query)
                .bind(chat_id.to_string())
                .bind(cursor_timestamp)
                .bind(cursor_timestamp)
                .bind(before.to_string())
                .bind(fetch_limit)
                .fetch_all(&self.pool)
                .await?
        } else {
            let query = format!(
                "{MESSAGE_SELECT} WHERE m.chat_id = ? \
                 ORDER BY m.timestamp DESC, m.id DESC LIMIT ?"
            );
            sqlx::query(&query)
                .bind(chat_id.to_string())
                .bind(fetch_limit)
                .fetch_all(&self.pool)
                .await?
        };

        let mut messages = Vec::with_capacity(rows.len());
        for row in &rows {
            let mut message = self.message_from_row(row)?;
            if !include_deleted {
                hide_deleted_content(&mut message);
            }
            messages.push(message);
        }

        let has_more = messages.len() > usize::try_from(limit).unwrap_or(usize::MAX);
        if has_more {
            messages.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
        }
        let next_cursor = if has_more {
            messages.last().map(|message| message.id)
        } else {
            None
        };

        Ok(MessagePage {
            messages,
            has_more,
            next_cursor,
        })
    }

    /// Newest message in a chat, with deleted content hidden. Use
    /// [`get_message`] for an explicit reveal.
    pub async fn last_message(&self, chat_id: Uuid) -> Result<Option<Message>, AppError> {
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? \
             ORDER BY m.timestamp DESC, m.id DESC LIMIT 1"
        );
        let row = sqlx::query(&query)
            .bind(chat_id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let mut message = self.message_from_row(&row)?;
        hide_deleted_content(&mut message);
        Ok(Some(message))
    }

    /// Messages updated at or after `since_ms`, oldest first. Deleted content is
    /// hidden, so clients receive tombstones. Used by `/sync`.
    pub async fn messages_since(
        &self,
        since_ms: i64,
        limit: u32,
    ) -> Result<Vec<Message>, AppError> {
        let limit = i64::from(limit.clamp(1, 1000));
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.updated_at >= ? \
             ORDER BY m.updated_at ASC, m.id ASC LIMIT ?"
        );
        let rows = sqlx::query(&query)
            .bind(since_ms)
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        let mut messages = Vec::with_capacity(rows.len());
        for row in &rows {
            let mut message = self.message_from_row(row)?;
            hide_deleted_content(&mut message);
            messages.push(message);
        }
        Ok(messages)
    }

    pub async fn find_message_by_remote_id(
        &self,
        chat_id: Uuid,
        remote_id: &str,
    ) -> Result<Option<Message>, AppError> {
        let query = format!("{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.remote_id = ? LIMIT 1");
        let row = sqlx::query(&query)
            .bind(chat_id.to_string())
            .bind(remote_id)
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| self.message_from_row(row))
            .transpose()
    }

    pub async fn find_message_by_media_id(
        &self,
        media_id: Uuid,
    ) -> Result<Option<Message>, AppError> {
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.media_id = ? \
             ORDER BY m.timestamp DESC, m.id DESC LIMIT 1"
        );
        let row = sqlx::query(&query)
            .bind(media_id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| self.message_from_row(row))
            .transpose()
    }

    pub async fn update_message_text(
        &self,
        id: Uuid,
        text: &str,
        edited_at: chrono::DateTime<chrono::Utc>,
    ) -> Result<Message, AppError> {
        let (encrypted, encrypted_flag) = self.encrypt_text("message.text", id, Some(text))?;
        let result = sqlx::query(
            "UPDATE messages SET text = ?, text_enc = ?, edited_at = ?, updated_at = ? WHERE id = ?",
        )
        .bind(encrypted.as_deref())
        .bind(encrypted_flag)
        .bind(to_ms(edited_at))
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after update"))
    }

    /// Soft-delete. Content stays at rest for an explicit reveal.
    pub async fn mark_deleted(&self, id: Uuid, reason: Option<&str>) -> Result<Message, AppError> {
        let result = sqlx::query(
            "UPDATE messages SET deleted_at = ?, deleted_reason = ?, updated_at = ? WHERE id = ?",
        )
        .bind(now_ms())
        .bind(reason)
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after delete"))
    }

    pub async fn mark_viewed(
        &self,
        id: Uuid,
        at: chrono::DateTime<chrono::Utc>,
    ) -> Result<Message, AppError> {
        let result = sqlx::query("UPDATE messages SET viewed_at = ?, updated_at = ? WHERE id = ?")
            .bind(to_ms(at))
            .bind(now_ms())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after view"))
    }

    /// Attach the bridge-native id after a successful send. Kept separate from
    /// `insert_message` because the id is only known once the bridge replies.
    pub async fn set_remote_id(&self, id: Uuid, remote_id: &str) -> Result<(), AppError> {
        let result = sqlx::query("UPDATE messages SET remote_id = ? WHERE id = ?")
            .bind(remote_id)
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        Ok(())
    }

    pub async fn get_remote_id(&self, id: Uuid) -> Result<Option<String>, AppError> {
        let row = sqlx::query("SELECT remote_id FROM messages WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        row.map(|row| row.try_get("remote_id"))
            .transpose()
            .map_err(Into::into)
    }

    /// Remote ids for recent messages in one direction. Used to acknowledge
    /// incoming messages read through the bridge.
    pub async fn remote_ids_for_direction(
        &self,
        chat_id: Uuid,
        direction: Direction,
        limit: u32,
    ) -> Result<Vec<String>, AppError> {
        let limit = i64::from(limit.clamp(1, 500));
        let rows = sqlx::query(
            "SELECT remote_id FROM messages \
             WHERE chat_id = ? AND direction = ? AND remote_id IS NOT NULL \
             ORDER BY timestamp DESC, id DESC LIMIT ?",
        )
        .bind(chat_id.to_string())
        .bind(direction.as_str())
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        let mut ids = Vec::with_capacity(rows.len());
        for row in &rows {
            ids.push(row.try_get::<String, _>("remote_id")?);
        }
        Ok(ids)
    }

    pub async fn set_status(&self, id: Uuid, status: DeliveryStatus) -> Result<(), AppError> {
        let result = sqlx::query("UPDATE messages SET status = ?, updated_at = ? WHERE id = ?")
            .bind(status.as_str())
            .bind(now_ms())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        Ok(())
    }

    pub async fn set_reactions(&self, id: Uuid, reactions: &Value) -> Result<(), AppError> {
        if !reactions.is_array() {
            return Err(AppError::bad_request("reactions must be a JSON array"));
        }
        let serialized = serde_json::to_string(reactions)
            .map_err(|error| AppError::bad_request(format!("invalid reactions: {error}")))?;
        let result = sqlx::query("UPDATE messages SET reactions = ?, updated_at = ? WHERE id = ?")
            .bind(serialized)
            .bind(now_ms())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        Ok(())
    }

    pub async fn set_raw_metadata(&self, id: Uuid, metadata: &Value) -> Result<(), AppError> {
        let serialized = serde_json::to_string(metadata)
            .map_err(|error| AppError::bad_request(format!("invalid raw_metadata: {error}")))?;
        let (encrypted, flag) = self.encrypt_text("message.raw_metadata", id, Some(&serialized))?;
        let result = sqlx::query(
            "UPDATE messages SET raw_metadata = ?, raw_metadata_enc = ?, updated_at = ? WHERE id = ?",
        )
        .bind(encrypted.as_deref())
        .bind(flag)
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* Media                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn insert_media(&self, new: NewMedia, bytes: &[u8]) -> Result<Media, AppError> {
        let id = new.id.unwrap_or_else(Uuid::new_v4);
        let sha256 = crypto::sha256_hex(bytes);
        let size_bytes = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
        let stored = match self.mode {
            StorageMode::Plain => bytes.to_vec(),
            StorageMode::Encrypted => {
                let aad = self.aad("media", id);
                crypto::encrypt_file(self.key()?, &aad, bytes)
            }
        };

        let path = self.media_path(id)?;
        atomic_write_private(&path, &stored)?;

        let now = now_ms();
        let result = sqlx::query(
            "INSERT INTO media \
             (id, kind, mime_type, file_name, size_bytes, width, height, duration_ms, sha256, \
              view_once, viewed_at, thumbnail_available, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)",
        )
        .bind(id.to_string())
        .bind(new.kind.as_str())
        .bind(&new.mime_type)
        .bind(new.file_name.as_deref())
        .bind(i64::try_from(size_bytes).unwrap_or(i64::MAX))
        .bind(new.width.map(i64::from))
        .bind(new.height.map(i64::from))
        .bind(new.duration_ms.and_then(|value| i64::try_from(value).ok()))
        .bind(&sha256)
        .bind(i64::from(new.view_once))
        .bind(now)
        .execute(&self.pool)
        .await;

        if let Err(error) = result {
            let _ = std::fs::remove_file(&path);
            return Err(error.into());
        }

        if new.kind == MediaKind::Image {
            self.store_thumbnail(id, &new.mime_type, bytes).await;
        }

        self.get_media(id)
            .await?
            .ok_or_else(|| AppError::internal("media disappeared after insert"))
    }

    pub async fn get_media(&self, id: Uuid) -> Result<Option<Media>, AppError> {
        let row = sqlx::query(
            "SELECT id, kind, mime_type, file_name, size_bytes, width, height, duration_ms, \
             sha256, view_once, viewed_at, thumbnail_available, created_at \
             FROM media WHERE id = ?",
        )
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(media_from_row).transpose()
    }

    pub async fn read_media_bytes(&self, id: Uuid) -> Result<(Media, Vec<u8>), AppError> {
        let media = self
            .get_media(id)
            .await?
            .ok_or_else(|| AppError::not_found("media not found"))?;
        let path = self.media_path(id)?;
        let stored = std::fs::read(&path)?;

        let plaintext = match self.mode {
            StorageMode::Plain => stored,
            StorageMode::Encrypted => {
                let aad = self.aad("media", id);
                crypto::decrypt_file(self.key()?, &aad, &stored).map_err(|error| {
                    AppError::internal(format_args!("could not decrypt media: {error}"))
                })?
            }
        };

        if let Some(expected) = &media.sha256 {
            let actual = crypto::sha256_hex(&plaintext);
            if !crypto::constant_time_eq(actual.as_bytes(), expected.as_bytes()) {
                return Err(AppError::internal("media integrity check failed"));
            }
        }

        Ok((media, plaintext))
    }

    /// Generate and persist a bounded thumbnail for an uploaded image. Failures
    /// are non-fatal: the media row simply reports `thumbnail_available: false`.
    async fn store_thumbnail(&self, id: Uuid, mime_type: &str, bytes: &[u8]) {
        let Some(thumbnail) = generate_thumbnail(mime_type, bytes) else {
            return;
        };
        let stored = match self.mode {
            StorageMode::Plain => thumbnail,
            StorageMode::Encrypted => {
                let Ok(key) = self.key() else {
                    return;
                };
                let aad = self.aad("media.thumbnail", id);
                crypto::encrypt_file(key, &aad, &thumbnail)
            }
        };
        let Some(path) = self.paths.media_thumbnail_file(&id.to_string()) else {
            return;
        };
        if let Err(error) = atomic_write_private(&path, &stored) {
            tracing::debug!(error = %error, "could not write media thumbnail");
            return;
        }
        let result = sqlx::query("UPDATE media SET thumbnail_available = 1 WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await;
        if let Err(error) = result {
            tracing::debug!(error = %error, "could not mark thumbnail available");
        }
    }

    /// Read and decrypt a generated thumbnail. `Ok(None)` means the media has
    /// no thumbnail (non-image, SVG, or a failed generation).
    pub async fn read_media_thumbnail(
        &self,
        id: Uuid,
    ) -> Result<Option<(String, Vec<u8>)>, AppError> {
        let available: Option<i64> =
            sqlx::query_scalar("SELECT thumbnail_available FROM media WHERE id = ?")
                .bind(id.to_string())
                .fetch_optional(&self.pool)
                .await?;
        if available.unwrap_or(0) == 0 {
            return Ok(None);
        }

        let Some(path) = self.paths.media_thumbnail_file(&id.to_string()) else {
            return Ok(None);
        };
        let stored = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let plaintext = match self.mode {
            StorageMode::Plain => stored,
            StorageMode::Encrypted => {
                let aad = self.aad("media.thumbnail", id);
                crypto::decrypt_file(self.key()?, &aad, &stored).map_err(|error| {
                    AppError::internal(format_args!("could not decrypt thumbnail: {error}"))
                })?
            }
        };
        let mime = sniff_image_mime(&plaintext).unwrap_or("application/octet-stream");
        Ok(Some((mime.to_owned(), plaintext)))
    }

    pub async fn mark_media_viewed(
        &self,
        id: Uuid,
        at: chrono::DateTime<chrono::Utc>,
    ) -> Result<(), AppError> {
        let result = sqlx::query("UPDATE media SET viewed_at = ? WHERE id = ?")
            .bind(to_ms(at))
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("media not found"));
        }
        Ok(())
    }

    /// Remove the encrypted media file. The metadata row is retained so a
    /// later purge/audit feature can see that it existed.
    pub fn delete_media_file(&self, id: Uuid) -> Result<(), AppError> {
        let path = self.media_path(id)?;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }
    }

    fn media_path(&self, id: Uuid) -> Result<PathBuf, AppError> {
        self.paths
            .media_file(&id.to_string())
            .ok_or_else(|| AppError::internal("invalid media id"))
    }

    /* --------------------------------------------------------------------- */
    /* Contacts and settings                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn upsert_contacts(&self, contacts: Vec<NewContact>) -> Result<(), AppError> {
        let mut tx = self.pool.begin().await?;
        let now = now_ms();
        for contact in contacts {
            let id = Uuid::new_v4().to_string();
            if let Some(remote_id) = contact.remote_id.as_deref() {
                sqlx::query(
                    "INSERT INTO contacts (id, remote_id, name, phone_number, avatar_url, updated_at) \
                     VALUES (?, ?, ?, ?, ?, ?) \
                     ON CONFLICT(remote_id) DO UPDATE SET \
                       name = excluded.name, \
                       phone_number = excluded.phone_number, \
                       avatar_url = excluded.avatar_url, \
                       updated_at = excluded.updated_at",
                )
                .bind(&id)
                .bind(remote_id)
                .bind(contact.name.as_deref())
                .bind(contact.phone_number.as_deref())
                .bind(contact.avatar_url.as_deref())
                .bind(now)
                .execute(&mut *tx)
                .await?;
            } else {
                sqlx::query(
                    "INSERT INTO contacts (id, remote_id, name, phone_number, avatar_url, updated_at) \
                     VALUES (?, NULL, ?, ?, ?, ?)",
                )
                .bind(&id)
                .bind(contact.name.as_deref())
                .bind(contact.phone_number.as_deref())
                .bind(contact.avatar_url.as_deref())
                .bind(now)
                .execute(&mut *tx)
                .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn list_contacts(&self) -> Result<Vec<Contact>, AppError> {
        let rows = sqlx::query(
            "SELECT id, remote_id, name, phone_number, avatar_url, updated_at FROM contacts \
             ORDER BY name COLLATE NOCASE ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut contacts = Vec::with_capacity(rows.len());
        for row in &rows {
            contacts.push(contact_from_row(row)?);
        }
        Ok(contacts)
    }

    /// Contacts updated at or after `since_ms`, oldest first. Used by `/sync`.
    pub async fn contacts_since(
        &self,
        since_ms: i64,
        limit: u32,
    ) -> Result<Vec<Contact>, AppError> {
        let limit = i64::from(limit.clamp(1, 500));
        let rows = sqlx::query(
            "SELECT id, remote_id, name, phone_number, avatar_url, updated_at FROM contacts \
             WHERE updated_at >= ? ORDER BY updated_at ASC, id ASC LIMIT ?",
        )
        .bind(since_ms)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(contact_from_row).collect()
    }

    pub async fn get_setting(&self, key: &str) -> Result<Option<String>, AppError> {
        let row = sqlx::query("SELECT value FROM settings WHERE key = ?")
            .bind(key)
            .fetch_optional(&self.pool)
            .await?;
        row.map(|row| row.try_get("value"))
            .transpose()
            .map_err(Into::into)
    }

    pub async fn set_setting(&self, key: &str, value: &str) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO settings (key, value) VALUES (?, ?) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .bind(key)
        .bind(value)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* Row mapping                                                           */
    /* --------------------------------------------------------------------- */

    fn message_from_row(&self, row: &sqlx::sqlite::SqliteRow) -> Result<Message, AppError> {
        let id: String = row.try_get("id")?;
        let id = Uuid::parse_str(&id)
            .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
        let chat_id: String = row.try_get("chat_id")?;
        let chat_id = Uuid::parse_str(&chat_id)
            .map_err(|error| AppError::internal(format_args!("invalid chat id: {error}")))?;

        let sender_id: Option<String> = row.try_get("sender_id")?;
        let direction: String = row.try_get("direction")?;
        let direction = Direction::parse(&direction)
            .ok_or_else(|| AppError::internal("invalid message direction"))?;
        let kind: String = row.try_get("kind")?;
        let kind =
            MessageKind::parse(&kind).ok_or_else(|| AppError::internal("invalid message kind"))?;

        let text: Option<String> = row.try_get("text")?;
        let text_enc: i64 = row.try_get("text_enc")?;
        let text = self.decrypt_text("message.text", id, text, text_enc)?;

        let media_kind: Option<String> = row.try_get("media_kind")?;
        let media = if let Some(media_kind) = media_kind {
            let media_id: String = row.try_get("media_id")?;
            let media_id = Uuid::parse_str(&media_id)
                .map_err(|error| AppError::internal(format_args!("invalid media id: {error}")))?;
            let media_kind = MediaKind::parse(&media_kind)
                .ok_or_else(|| AppError::internal("invalid media kind"))?;
            let size_bytes: i64 = row.try_get("media_size_bytes")?;
            let width: Option<i64> = row.try_get("media_width")?;
            let height: Option<i64> = row.try_get("media_height")?;
            let duration_ms: Option<i64> = row.try_get("media_duration_ms")?;
            let thumbnail_available: Option<i64> = row.try_get("media_thumbnail_available")?;
            Some(crate::models::MediaRef {
                id: media_id,
                kind: media_kind,
                mime_type: row.try_get("media_mime_type")?,
                file_name: row.try_get("media_file_name")?,
                size_bytes: u64::try_from(size_bytes).unwrap_or(0),
                width: width.and_then(|value| u32::try_from(value).ok()),
                height: height.and_then(|value| u32::try_from(value).ok()),
                duration_ms: duration_ms.and_then(|value| u64::try_from(value).ok()),
                thumbnail_available: thumbnail_available.unwrap_or(0) != 0,
            })
        } else {
            None
        };

        let timestamp: i64 = row.try_get("timestamp")?;
        let updated_at: i64 = row.try_get("updated_at")?;
        let edited_at: Option<i64> = row.try_get("edited_at")?;
        let deleted_at: Option<i64> = row.try_get("deleted_at")?;
        let deleted_reason: Option<String> = row.try_get("deleted_reason")?;
        let view_once: i64 = row.try_get("view_once")?;
        let viewed_at: Option<i64> = row.try_get("viewed_at")?;
        let reply_to: Option<String> = row.try_get("reply_to")?;
        let reply_to = reply_to
            .map(|value| {
                Uuid::parse_str(&value)
                    .map_err(|error| AppError::internal(format_args!("invalid reply_to: {error}")))
            })
            .transpose();
        let reactions: String = row.try_get("reactions")?;
        let reactions: Vec<Reaction> = serde_json::from_str(&reactions).unwrap_or_default();
        let status: String = row.try_get("status")?;
        let status = DeliveryStatus::parse(&status)
            .ok_or_else(|| AppError::internal("invalid delivery status"))?;
        let raw_metadata: Option<String> = row.try_get("raw_metadata")?;
        let raw_metadata_enc: i64 = row.try_get("raw_metadata_enc")?;
        let raw_metadata =
            self.decrypt_text("message.raw_metadata", id, raw_metadata, raw_metadata_enc)?;
        let raw_metadata = raw_metadata
            .map(|value| {
                serde_json::from_str(&value).map_err(|error| {
                    AppError::internal(format_args!("invalid raw_metadata JSON: {error}"))
                })
            })
            .transpose()?;

        Ok(Message {
            id,
            chat_id,
            sender_id: sender_id.unwrap_or_default(),
            direction,
            kind,
            text,
            media,
            timestamp: from_ms(timestamp),
            updated_at: from_ms(updated_at),
            edited_at: edited_at.map(from_ms),
            deleted: deleted_at.is_some(),
            deleted_at: deleted_at.map(from_ms),
            deleted_reason,
            view_once: view_once != 0,
            viewed_at: viewed_at.map(from_ms),
            reply_to: reply_to?,
            reactions,
            status,
            raw_metadata,
        })
    }
}

fn contact_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<Contact, AppError> {
    let id: String = row.try_get("id")?;
    let remote_id: Option<String> = row.try_get("remote_id")?;
    let updated_at: i64 = row.try_get("updated_at")?;
    Ok(Contact {
        id: remote_id.unwrap_or(id),
        name: row.try_get("name")?,
        phone_number: row.try_get("phone_number")?,
        avatar_url: row.try_get("avatar_url")?,
        updated_at: from_ms(updated_at),
    })
}

fn chat_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<Chat, AppError> {
    let id: String = row.try_get("id")?;
    let id = Uuid::parse_str(&id)
        .map_err(|error| AppError::internal(format_args!("invalid chat id: {error}")))?;
    let kind: String = row.try_get("kind")?;
    let kind = ChatKind::parse(&kind).ok_or_else(|| AppError::internal("invalid chat kind"))?;
    let last_message_at: Option<i64> = row.try_get("last_message_at")?;
    let unread_count: i64 = row.try_get("unread_count")?;
    let archived: i64 = row.try_get("archived")?;
    let muted: i64 = row.try_get("muted")?;
    let updated_at: i64 = row.try_get("updated_at")?;
    Ok(Chat {
        id,
        remote_id: row.try_get("remote_id")?,
        title: row.try_get("title")?,
        kind,
        avatar_url: row.try_get("avatar_url")?,
        last_message_at: last_message_at.map(from_ms),
        unread_count: u32::try_from(unread_count).unwrap_or(0),
        archived: archived != 0,
        muted: muted != 0,
        updated_at: from_ms(updated_at),
    })
}

fn media_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<Media, AppError> {
    let id: String = row.try_get("id")?;
    let id = Uuid::parse_str(&id)
        .map_err(|error| AppError::internal(format_args!("invalid media id: {error}")))?;
    let kind: String = row.try_get("kind")?;
    let kind = MediaKind::parse(&kind).ok_or_else(|| AppError::internal("invalid media kind"))?;
    let size_bytes: i64 = row.try_get("size_bytes")?;
    let width: Option<i64> = row.try_get("width")?;
    let height: Option<i64> = row.try_get("height")?;
    let duration_ms: Option<i64> = row.try_get("duration_ms")?;
    let view_once: i64 = row.try_get("view_once")?;
    let viewed_at: Option<i64> = row.try_get("viewed_at")?;
    let thumbnail_available: i64 = row.try_get("thumbnail_available")?;
    let created_at: i64 = row.try_get("created_at")?;
    Ok(Media {
        id,
        kind,
        mime_type: row.try_get("mime_type")?,
        file_name: row.try_get("file_name")?,
        size_bytes: u64::try_from(size_bytes).unwrap_or(0),
        width: width.and_then(|value| u32::try_from(value).ok()),
        height: height.and_then(|value| u32::try_from(value).ok()),
        duration_ms: duration_ms.and_then(|value| u64::try_from(value).ok()),
        sha256: row.try_get("sha256")?,
        view_once: view_once != 0,
        viewed_at: viewed_at.map(from_ms),
        thumbnail_available: thumbnail_available != 0,
        created_at: from_ms(created_at),
    })
}

fn hide_deleted_content(message: &mut Message) {
    if message.deleted {
        message.text = None;
        message.media = None;
    }
}

/// Decode an image and re-encode a JPEG thumbnail that fits within
/// [`THUMBNAIL_MAX_EDGE`] on both axes. SVG and non-images are skipped.
fn generate_thumbnail(mime_type: &str, bytes: &[u8]) -> Option<Vec<u8>> {
    use image::ImageEncoder as _;

    if !mime_type.to_ascii_lowercase().starts_with("image/")
        || mime_type.eq_ignore_ascii_case("image/svg+xml")
    {
        return None;
    }
    let image = image::load_from_memory(bytes).ok()?;
    let thumbnail = image.thumbnail(THUMBNAIL_MAX_EDGE, THUMBNAIL_MAX_EDGE);
    let rgb = thumbnail.to_rgb8();
    let mut output = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, THUMBNAIL_JPEG_QUALITY)
        .write_image(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .ok()?;
    Some(output)
}

fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some("image/png")
    } else if bytes.starts_with(b"GIF8") {
        Some("image/gif")
    } else if bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn is_unique_violation(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(database) if database.is_unique_violation())
}

async fn open_messages_pool(path: &Path) -> Result<SqlitePool, AppError> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5))
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);
    let pool = SqlitePoolOptions::new()
        .max_connections(3)
        .connect_with(options)
        .await?;
    for statement in MESSAGES_SCHEMA {
        sqlx::query(statement).execute(&pool).await?;
    }
    migrate_messages_schema(&pool).await?;
    for statement in MESSAGES_INDEXES {
        sqlx::query(statement).execute(&pool).await?;
    }
    harden_sqlite_permissions(path);
    Ok(pool)
}

/// Add the `updated_at` sync column to databases created before it existed.
///
/// New databases get the column from [`MESSAGES_SCHEMA`]; existing ones need an
/// `ALTER TABLE`. The backfill uses the best available change time so clients
/// that sync from an old cursor still see every row once.
async fn migrate_messages_schema(pool: &SqlitePool) -> Result<(), AppError> {
    let columns = sqlx::query("PRAGMA table_info(messages)")
        .fetch_all(pool)
        .await?;
    let has_updated_at = columns.iter().any(|row| {
        row.try_get::<String, _>("name")
            .is_ok_and(|name| name == "updated_at")
    });

    if !has_updated_at {
        sqlx::query("ALTER TABLE messages ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0")
            .execute(pool)
            .await?;
    }

    sqlx::query(
        "UPDATE messages \
         SET updated_at = COALESCE(edited_at, deleted_at, timestamp, created_at) \
         WHERE updated_at = 0",
    )
    .execute(pool)
    .await?;
    Ok(())
}

fn verify_key_against_vault(
    paths: &UserPaths,
    username: &str,
    key: &UserKey,
) -> Result<(), AppError> {
    let vault = read_vault(paths)?;
    let Vault::Encrypted { verifier_b64, .. } = vault else {
        return Err(AppError::internal(
            "vault mode does not match user storage mode",
        ));
    };
    let expected = crypto::b64_decode(&verifier_b64)
        .map_err(|error| AppError::internal(format_args!("invalid vault verifier: {error}")))?;
    if expected.len() != 32 {
        return Err(AppError::internal("vault verifier has the wrong length"));
    }
    let actual = crypto::verifier(key, username);
    if !crypto::constant_time_eq(&actual, &expected) {
        return Err(AppError::unauthorized("data key does not match the vault"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiny_png_gets_a_jpeg_thumbnail() {
        let png = crate::crypto::b64_decode(
            "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP4y8BAEiJN9aiGUQ1DSgMAfsz9ATa/hGgAAAAASUVORK5CYII=",
        )
        .expect("png base64");
        let thumbnail = generate_thumbnail("image/png", &png).expect("thumbnail");
        assert_eq!(&thumbnail[..3], &[0xff, 0xd8, 0xff], "jpeg magic");
    }

    use crate::crypto;
    use crate::models::{now, NewChat, NewContact, NewMedia, NewMessage, UserRole};
    use chrono::TimeZone;

    fn test_user(mode: StorageMode, username: &str) -> User {
        User {
            id: Uuid::new_v4(),
            username: username.to_owned(),
            storage_mode: mode,
            role: UserRole::User,
            created_at: now(),
        }
    }

    async fn plain_storage() -> (tempfile::TempDir, StorageManager, User, Arc<UserStorage>) {
        let dir = tempfile::tempdir().expect("tempdir");
        let manager = StorageManager::new(dir.path().to_path_buf());
        let user = test_user(StorageMode::Plain, "alice");
        let storage = manager.open(&user, None).await.expect("open");
        (dir, manager, user, storage)
    }

    async fn encrypted_storage() -> (
        tempfile::TempDir,
        StorageManager,
        User,
        UserKey,
        Arc<UserStorage>,
    ) {
        let dir = tempfile::tempdir().expect("tempdir");
        let user = test_user(StorageMode::Encrypted, "alice");
        let key = UserKey::generate();
        let paths = UserPaths::new(dir.path(), &user.username).expect("paths");
        paths.ensure().expect("dirs");
        let verifier = crypto::verifier(&key, &user.username);
        let vault = Vault::Encrypted {
            version: 1,
            kdf: crate::models::VaultKdf {
                algo: "argon2id".to_owned(),
                salt_b64: crypto::b64_encode(&[1_u8; 16]),
                m_cost: 65_536,
                t_cost: 3,
                p_cost: 1,
            },
            wrapped_dek_b64: crypto::b64_encode(&[2_u8; 72]),
            verifier_b64: crypto::b64_encode(&verifier),
        };
        write_vault(&paths, &vault).expect("vault");

        let manager = StorageManager::new(dir.path().to_path_buf());
        let storage = manager.open(&user, Some(key.clone())).await.expect("open");
        (dir, manager, user, key, storage)
    }

    fn chat(storage: &UserStorage) -> Chat {
        // Tests are sync helpers in an async context; this is only used after a
        // chat has been created by the caller.
        let _ = storage;
        unimplemented!()
    }

    async fn make_chat(storage: &UserStorage, remote_id: &str, title: &str) -> Chat {
        storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some(remote_id.to_owned()),
                title: title.to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
            })
            .await
            .expect("chat")
    }

    fn new_message(chat_id: Uuid, text: &str, timestamp_ms: i64) -> NewMessage {
        NewMessage {
            id: None,
            chat_id,
            remote_id: Some(format!("remote-{timestamp_ms}")),
            sender_id: Some("alice".to_owned()),
            sender_name: Some("Alice".to_owned()),
            direction: Direction::Incoming,
            kind: MessageKind::Text,
            text: Some(text.to_owned()),
            media_id: None,
            timestamp: chrono::Utc.timestamp_millis_opt(timestamp_ms).unwrap(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Delivered,
            raw_metadata: None,
        }
    }

    #[tokio::test]
    async fn plain_chat_and_message_pagination() {
        let (_dir, _manager, _user, storage) = plain_storage().await;
        let chat = make_chat(&storage, "jid-1", "Alice").await;
        assert_eq!(chat.remote_id.as_deref(), Some("jid-1"));

        for (index, text) in ["one", "two", "three"].iter().enumerate() {
            let timestamp = 1_000 + i64::try_from(index).unwrap() * 1_000;
            storage
                .insert_message(new_message(chat.id, text, timestamp))
                .await
                .expect("message");
        }

        let first_page = storage
            .list_messages(chat.id, None, 2, false)
            .await
            .expect("page");
        assert!(first_page.has_more);
        assert_eq!(first_page.messages.len(), 2);
        assert_eq!(first_page.messages[0].text.as_deref(), Some("three"));
        assert_eq!(first_page.messages[1].text.as_deref(), Some("two"));
        let cursor = first_page.next_cursor.expect("cursor");

        let second_page = storage
            .list_messages(chat.id, Some(cursor), 2, false)
            .await
            .expect("page");
        assert!(!second_page.has_more);
        assert_eq!(second_page.messages.len(), 1);
        assert_eq!(second_page.messages[0].text.as_deref(), Some("one"));
        assert!(second_page.next_cursor.is_none());

        let last = storage
            .last_message(chat.id)
            .await
            .expect("last")
            .expect("some");
        assert_eq!(last.text.as_deref(), Some("three"));

        let updated = storage.increment_unread(chat.id).await.expect("unread");
        assert_eq!(updated.unread_count, 1);
        let read = storage.mark_read(chat.id).await.expect("read");
        assert_eq!(read.unread_count, 0);
    }

    #[tokio::test]
    async fn encrypted_fields_and_media_are_not_plaintext_at_rest() {
        let (_dir, _manager, _user, _key, storage) = encrypted_storage().await;
        let chat = make_chat(&storage, "jid-1", "Alice").await;
        let secret = "this message must not appear in messages.db";
        let message = storage
            .insert_message(new_message(chat.id, secret, 1_000))
            .await
            .expect("message");
        assert_eq!(message.text.as_deref(), Some(secret));

        let stored_text: String = sqlx::query_scalar("SELECT text FROM messages WHERE id = ?")
            .bind(message.id.to_string())
            .fetch_one(storage.pool())
            .await
            .expect("text");
        assert_ne!(stored_text, secret);
        assert!(!stored_text.contains(secret));

        let media_bytes = b"plaintext media bytes that must not hit the disk".to_vec();
        let media = storage
            .insert_media(
                NewMedia {
                    id: None,
                    kind: MediaKind::Image,
                    mime_type: "image/png".to_owned(),
                    file_name: Some("photo.png".to_owned()),
                    width: Some(10),
                    height: Some(20),
                    duration_ms: None,
                    view_once: true,
                },
                &media_bytes,
            )
            .await
            .expect("media");

        let path = storage.media_dir().join(media.id.to_string());
        let on_disk = std::fs::read(&path).expect("file");
        assert!(on_disk.starts_with(crypto::MEDIA_MAGIC));
        assert!(!on_disk
            .windows(media_bytes.len())
            .any(|window| window == media_bytes.as_slice()));

        let (read_media, plaintext) = storage.read_media_bytes(media.id).await.expect("read");
        assert_eq!(plaintext, media_bytes);
        assert_eq!(read_media.sha256, Some(crypto::sha256_hex(&media_bytes)));

        let mut linked = new_message(chat.id, "with media", 2_000);
        linked.media_id = Some(media.id);
        let linked = storage
            .insert_message(linked)
            .await
            .expect("linked message");
        let by_media = storage
            .find_message_by_media_id(media.id)
            .await
            .expect("find")
            .expect("message");
        assert_eq!(by_media.id, linked.id);
        assert_eq!(by_media.media.expect("media ref").id, media.id);
    }

    #[tokio::test]
    async fn deleted_content_is_hidden_unless_requested() {
        let (_dir, _manager, _user, storage) = plain_storage().await;
        let chat = make_chat(&storage, "jid-1", "Alice").await;
        let mut message = new_message(chat.id, "delete me", 1_000);
        message.view_once = true;
        let message = storage.insert_message(message).await.expect("message");

        let deleted = storage
            .mark_deleted(message.id, Some("deleted_for_everyone"))
            .await
            .expect("delete");
        assert!(deleted.deleted);
        assert_eq!(deleted.text.as_deref(), Some("delete me"));

        let hidden = storage
            .list_messages(chat.id, None, 50, false)
            .await
            .expect("list");
        assert_eq!(hidden.messages[0].text, None);
        assert!(hidden.messages[0].deleted);
        assert_eq!(
            hidden.messages[0].deleted_reason.as_deref(),
            Some("deleted_for_everyone")
        );

        let revealed = storage
            .list_messages(chat.id, None, 50, true)
            .await
            .expect("list");
        assert_eq!(revealed.messages[0].text.as_deref(), Some("delete me"));

        let viewed = storage
            .mark_viewed(message.id, chrono::Utc.timestamp_millis_opt(2_000).unwrap())
            .await
            .expect("view");
        assert!(viewed.view_once);
        assert!(viewed.viewed_at.is_some());
    }

    #[tokio::test]
    async fn contacts_and_settings_roundtrip() {
        let (_dir, _manager, _user, storage) = plain_storage().await;
        storage
            .upsert_contacts(vec![
                NewContact {
                    remote_id: Some("jid-1".to_owned()),
                    name: Some("Alice".to_owned()),
                    phone_number: Some("+15551234567".to_owned()),
                    avatar_url: None,
                },
                NewContact {
                    remote_id: Some("jid-2".to_owned()),
                    name: Some("Bob".to_owned()),
                    phone_number: None,
                    avatar_url: None,
                },
            ])
            .await
            .expect("contacts");
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some("jid-1".to_owned()),
                name: Some("Alice Updated".to_owned()),
                phone_number: Some("+15551234567".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("upsert");

        let contacts = storage.list_contacts().await.expect("list");
        assert_eq!(contacts.len(), 2);
        assert_eq!(contacts[0].name.as_deref(), Some("Alice Updated"));
        assert_eq!(contacts[0].id, "jid-1");

        assert!(storage.get_setting("theme").await.expect("get").is_none());
        storage.set_setting("theme", "dark").await.expect("set");
        assert_eq!(
            storage.get_setting("theme").await.expect("get").as_deref(),
            Some("dark")
        );
    }

    #[tokio::test]
    async fn locked_encrypted_user_is_rejected() {
        let dir = tempfile::tempdir().expect("tempdir");
        let manager = StorageManager::new(dir.path().to_path_buf());
        let user = test_user(StorageMode::Encrypted, "alice");
        let error = manager.open(&user, None).await.expect_err("locked");
        assert_eq!(error.code(), "locked");
    }

    #[tokio::test]
    async fn migrates_old_messages_table_and_backfills_updated_at() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("messages.db");

        // Simulate a database created before the `updated_at` column existed.
        {
            let options = SqliteConnectOptions::new()
                .filename(&path)
                .create_if_missing(true);
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options)
                .await
                .expect("old db");
            sqlx::query(
                "CREATE TABLE messages (
                    id TEXT PRIMARY KEY,
                    chat_id TEXT NOT NULL,
                    timestamp INTEGER NOT NULL,
                    edited_at INTEGER,
                    deleted_at INTEGER,
                    created_at INTEGER NOT NULL,
                    media_id TEXT
                )",
            )
            .execute(&pool)
            .await
            .expect("old schema");
            for (id, timestamp, edited_at) in
                [("m1", 1_000_i64, None), ("m2", 2_000_i64, Some(3_000_i64))]
            {
                sqlx::query(
                    "INSERT INTO messages (id, chat_id, timestamp, edited_at, created_at) \
                     VALUES (?, 'chat', ?, ?, 500)",
                )
                .bind(id)
                .bind(timestamp)
                .bind(edited_at)
                .execute(&pool)
                .await
                .expect("old row");
            }
            pool.close().await;
        }

        let pool = open_messages_pool(&path).await.expect("migrated db");
        let first: i64 = sqlx::query_scalar("SELECT updated_at FROM messages WHERE id = 'm1'")
            .fetch_one(&pool)
            .await
            .expect("m1");
        let second: i64 = sqlx::query_scalar("SELECT updated_at FROM messages WHERE id = 'm2'")
            .fetch_one(&pool)
            .await
            .expect("m2");
        assert_eq!(first, 1_000);
        assert_eq!(second, 3_000);

        let columns = sqlx::query("PRAGMA table_info(messages)")
            .fetch_all(&pool)
            .await
            .expect("columns");
        assert!(columns.iter().any(|row| {
            row.try_get::<String, _>("name")
                .is_ok_and(|name| name == "updated_at")
        }));
    }
}
