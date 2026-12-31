//! Local SQLite cache.
//!
//! The cache is a convenience, not the source of truth: it hydrates the UI
//! instantly on startup while bootstrap/sync runs in the background. Every
//! merge is idempotent by id.

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::{params, Connection, OptionalExtension};
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::error::{CoreError, Result};
use crate::models::{
    BridgeAccount, Chat, ChatMeta, ChatWithLastMessage, Contact, Message, Poll, WhatsAppStatus,
};
use crate::vault::{open_cache_payload, seal_cache_payload, SecretDek};

/// Prefix marking a value sealed with the vault DEK. A locked cache (no DEK)
/// can never read a sealed row, and legacy plaintext rows are purged when the
/// seal is first enabled for an encrypted account.
const SEALED_PREFIX: &str = "ppipac:v1:sealed:";

const SCHEMA: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON;

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    last_message_json TEXT,
    last_message_at TEXT,
    unread_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS chats_activity ON chats(last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    json TEXT NOT NULL,
    thread_id TEXT,
    source TEXT,
    account_id TEXT
);
CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, timestamp DESC, id DESC);

CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS whatsapp (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS accounts_source ON accounts(source, status);

CREATE TABLE IF NOT EXISTS polls (
    message_id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS polls_chat ON polls(chat_id);

CREATE TABLE IF NOT EXISTS chat_meta (
    chat_id TEXT PRIMARY KEY,
    json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
    chat_id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS starred (
    message_id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    timestamp TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS starred_chat ON starred(chat_id);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;

#[derive(Clone)]
struct CacheSeal {
    dek: SecretDek,
    user_id: String,
}

#[derive(Clone)]
pub struct Cache {
    connection: Arc<Mutex<Connection>>,
    seal: Arc<Mutex<Option<CacheSeal>>>,
    /// True for encrypted accounts even while locked, so a late background
    /// task can never fall back to writing plaintext into the cache.
    seal_required: Arc<Mutex<bool>>,
}

impl std::fmt::Debug for Cache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Cache").finish_non_exhaustive()
    }
}

impl Cache {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| CoreError::Io(error.to_string()))?;
        }
        let connection =
            Connection::open(path).map_err(|error| CoreError::Cache(error.to_string()))?;
        Self::from_connection(connection)
    }

    pub fn open_in_memory() -> Result<Self> {
        let connection =
            Connection::open_in_memory().map_err(|error| CoreError::Cache(error.to_string()))?;
        Self::from_connection(connection)
    }

    fn from_connection(connection: Connection) -> Result<Self> {
        connection
            .execute_batch(SCHEMA)
            .map_err(|error| CoreError::Cache(error.to_string()))?;
        ensure_message_columns(&connection)?;
        connection
            .execute_batch(
                "CREATE INDEX IF NOT EXISTS messages_thread ON messages(chat_id, thread_id);
                 CREATE INDEX IF NOT EXISTS messages_source ON messages(source, account_id);",
            )
            .map_err(|error| CoreError::Cache(error.to_string()))?;
        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
            seal: Arc::new(Mutex::new(None)),
            seal_required: Arc::new(Mutex::new(false)),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        self.connection
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /* --------------------------------------------------------------------- */
    /* At-rest cache sealing                                                 */
    /* --------------------------------------------------------------------- */

    /// Enable or clear at-rest sealing for encrypted accounts. With a DEK and
    /// user id every content-bearing JSON/text value is sealed with
    /// XChaCha20-Poly1305 (same construction as web `sealCachePayload`).
    /// Legacy plaintext rows are purged on enable so no raw content lingers.
    /// Passing `None` clears the in-memory key; sealed rows stay on disk and
    /// become unreadable until the same vault key opens them again.
    pub fn set_seal(&self, dek: Option<&SecretDek>, user_id: Option<&str>) {
        let next = match (dek, user_id) {
            (Some(dek), Some(user_id)) if !user_id.trim().is_empty() => Some(CacheSeal {
                dek: dek.clone(),
                user_id: user_id.to_owned(),
            }),
            _ => None,
        };
        let enabled = next.is_some();
        {
            let mut guard = self
                .seal
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            *guard = next;
        }
        if enabled {
            *self
                .seal_required
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = true;
            let _ = self.purge_unsealed_content();
        }
    }

    /// Mark whether cached content must always be sealed (encrypted accounts).
    /// Keeping this true after the DEK is dropped blocks late tasks from
    /// silently writing plaintext while the vault is locked.
    pub fn set_seal_required(&self, required: bool) {
        let mut guard = self
            .seal_required
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        *guard = required;
    }

    #[must_use]
    fn sealing_required(&self) -> bool {
        *self
            .seal_required
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    #[must_use]
    pub fn has_seal(&self) -> bool {
        self.seal
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .is_some()
    }

    fn current_seal(&self) -> Option<CacheSeal> {
        self.seal
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    fn seal_text(&self, plaintext: &str) -> Result<String> {
        match self.current_seal() {
            Some(seal) => {
                let sealed = seal_cache_payload(&seal.dek, &seal.user_id, plaintext.as_bytes());
                Ok(format!("{SEALED_PREFIX}{sealed}"))
            }
            None if self.sealing_required() => Err(CoreError::Locked),
            None => Ok(plaintext.to_owned()),
        }
    }

    fn open_text(&self, stored: &str) -> Option<String> {
        match self.current_seal() {
            Some(seal) => {
                let sealed = stored.strip_prefix(SEALED_PREFIX)?;
                let bytes = open_cache_payload(&seal.dek, &seal.user_id, sealed)?;
                String::from_utf8(bytes).ok()
            }
            None => {
                if self.sealing_required() || stored.starts_with(SEALED_PREFIX) {
                    None
                } else {
                    Some(stored.to_owned())
                }
            }
        }
    }

    fn seal_json<T: Serialize>(&self, value: &T) -> Result<String> {
        let json = to_json(value)?;
        self.seal_text(&json)
    }

    fn open_json<T: DeserializeOwned>(&self, stored: &str) -> Option<T> {
        let raw = self.open_text(stored)?;
        serde_json::from_str(&raw).ok()
    }

    fn purge_unsealed_content(&self) -> Result<()> {
        let pattern = format!("{SEALED_PREFIX}%");
        let connection = self.lock();
        connection
            .execute_batch("PRAGMA secure_delete = ON;")
            .map_err(cache_error)?;
        let mut removed = 0_usize;
        for sql in [
            "DELETE FROM chats WHERE json NOT LIKE ?1 OR (last_message_json IS NOT NULL AND last_message_json NOT LIKE ?1)",
            "DELETE FROM messages WHERE json NOT LIKE ?1",
            "DELETE FROM contacts WHERE json NOT LIKE ?1",
            "DELETE FROM whatsapp WHERE json NOT LIKE ?1",
            "DELETE FROM accounts WHERE json NOT LIKE ?1",
            "DELETE FROM polls WHERE json NOT LIKE ?1",
            "DELETE FROM chat_meta WHERE json NOT LIKE ?1",
            "DELETE FROM drafts WHERE text NOT LIKE ?1",
        ] {
            removed += connection
                .execute(sql, params![pattern])
                .map_err(cache_error)?;
        }
        if removed > 0 {
            // Overwrite freed pages and drop old WAL frames so pre-upgrade
            // plaintext cannot linger in the SQLite file.
            connection
                .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;")
                .map_err(cache_error)?;
        }
        Ok(())
    }

    /// Drop cached conversations/messages/drafts while keeping locally queued
    /// outgoing rows so the offline outbox survives a lock. Used on explicit
    /// lock; logout uses [`Cache::clear`] to wipe everything.
    pub fn purge_chat_cache(&self) -> Result<()> {
        let keep: Vec<Message> = self
            .load_outgoing_unsettled_messages()?
            .into_iter()
            .collect();
        {
            let connection = self.lock();
            connection
                .execute_batch(
                    "DELETE FROM messages;
                     DELETE FROM chats;
                     DELETE FROM contacts;
                     DELETE FROM whatsapp;
                     DELETE FROM accounts;
                     DELETE FROM polls;
                     DELETE FROM chat_meta;
                     DELETE FROM drafts;
                     DELETE FROM starred;
                     DELETE FROM meta;",
                )
                .map_err(cache_error)?;
        }
        for message in keep {
            self.upsert_message(&message)?;
        }
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* Chats                                                                 */
    /* --------------------------------------------------------------------- */

    pub fn upsert_chat(&self, chat: &Chat) -> Result<()> {
        let json = self.seal_json(chat)?;
        self.lock()
            .execute(
                "INSERT INTO chats (id, json, last_message_at, unread_count)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET
                    json = excluded.json,
                    last_message_at = excluded.last_message_at,
                    unread_count = excluded.unread_count",
                params![chat.id, json, chat.last_message_at, chat.unread_count],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn upsert_chat_with_last(&self, entry: &ChatWithLastMessage) -> Result<()> {
        let json = self.seal_json(&entry.chat)?;
        let last_json = entry
            .last_message
            .as_ref()
            .map(|message| self.seal_json(message))
            .transpose()?;
        let last_at = entry
            .last_message
            .as_ref()
            .map(|message| message.timestamp.clone())
            .or_else(|| entry.chat.last_message_at.clone());
        self.lock()
            .execute(
                "INSERT INTO chats (id, json, last_message_json, last_message_at, unread_count)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    json = excluded.json,
                    last_message_json = COALESCE(excluded.last_message_json, chats.last_message_json),
                    last_message_at = excluded.last_message_at,
                    unread_count = excluded.unread_count",
                params![
                    entry.chat.id,
                    json,
                    last_json,
                    last_at,
                    entry.chat.unread_count
                ],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn load_chats(&self) -> Result<Vec<ChatWithLastMessage>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare(
                "SELECT json, last_message_json FROM chats
                 ORDER BY COALESCE(last_message_at, '') DESC, id ASC",
            )
            .map_err(cache_error)?;
        let rows = statement
            .query_map([], |row| {
                let chat_json: String = row.get(0)?;
                let last_json: Option<String> = row.get(1)?;
                Ok((chat_json, last_json))
            })
            .map_err(cache_error)?;

        let mut chats = Vec::new();
        for row in rows {
            let (chat_json, last_json) = row.map_err(cache_error)?;
            let Some(chat) = self.open_json::<Chat>(&chat_json) else {
                continue;
            };
            let last_message = last_json
                .as_deref()
                .and_then(|json| self.open_json::<Message>(json));
            chats.push(ChatWithLastMessage { chat, last_message });
        }
        Ok(chats)
    }

    pub fn get_chat(&self, id: &str) -> Result<Option<Chat>> {
        let json: Option<String> = self
            .lock()
            .query_row("SELECT json FROM chats WHERE id = ?1", params![id], |row| {
                row.get(0)
            })
            .optional()
            .map_err(cache_error)?;
        Ok(json.and_then(|json| self.open_json(&json)))
    }

    pub fn remove_chat(&self, id: &str) -> Result<()> {
        let mut connection = self.lock();
        let transaction = connection.transaction().map_err(cache_error)?;
        transaction
            .execute(
                "DELETE FROM polls WHERE chat_id = ?1 OR message_id IN
                    (SELECT id FROM messages WHERE chat_id = ?1)",
                params![id],
            )
            .map_err(cache_error)?;
        transaction
            .execute(
                "DELETE FROM starred WHERE chat_id = ?1 OR message_id IN
                    (SELECT id FROM messages WHERE chat_id = ?1)",
                params![id],
            )
            .map_err(cache_error)?;
        transaction
            .execute("DELETE FROM messages WHERE chat_id = ?1", params![id])
            .map_err(cache_error)?;
        transaction
            .execute("DELETE FROM chats WHERE id = ?1", params![id])
            .map_err(cache_error)?;
        transaction
            .execute("DELETE FROM chat_meta WHERE chat_id = ?1", params![id])
            .map_err(cache_error)?;
        transaction
            .execute("DELETE FROM drafts WHERE chat_id = ?1", params![id])
            .map_err(cache_error)?;
        transaction.commit().map_err(cache_error)?;
        Ok(())
    }

    /// Find a locally cached message by the client-generated idempotency key.
    pub fn find_message_by_client_id(
        &self,
        chat_id: &str,
        client_id: &str,
    ) -> Result<Option<Message>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT json FROM messages WHERE chat_id = ?1 ORDER BY timestamp ASC, id ASC")
            .map_err(cache_error)?;
        let rows = statement
            .query_map(params![chat_id], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        for json in rows.filter_map(std::result::Result::ok) {
            if let Some(message) = self.open_json::<Message>(&json) {
                if message.client_id.as_deref() == Some(client_id) {
                    return Ok(Some(message));
                }
            }
        }
        Ok(None)
    }

    /// Remove optimistic rows that carry the same client id as a canonical
    /// server row, so the echo never renders twice. Returns whether any row
    /// was removed.
    pub fn remove_optimistic_for_client_id(
        &self,
        chat_id: &str,
        client_id: &str,
        keep_id: &str,
    ) -> Result<bool> {
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT id, json FROM messages WHERE chat_id = ?1")
            .map_err(cache_error)?;
        let rows = statement
            .query_map(params![chat_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(cache_error)?;
        let mut to_remove = Vec::new();
        for row in rows.filter_map(std::result::Result::ok) {
            let (id, json) = row;
            if id == keep_id {
                continue;
            }
            if let Some(message) = self.open_json::<Message>(&json) {
                if message.client_id.as_deref() == Some(client_id)
                    && crate::sync::is_optimistic(&message)
                {
                    to_remove.push(id);
                }
            }
        }
        drop(statement);
        drop(connection);
        for id in &to_remove {
            self.remove_message(id)?;
        }
        Ok(!to_remove.is_empty())
    }

    pub fn set_unread(&self, chat_id: &str, unread: u32) -> Result<()> {
        let mut connection = self.lock();
        let transaction = connection.transaction().map_err(cache_error)?;
        let json: Option<String> = transaction
            .query_row(
                "SELECT json FROM chats WHERE id = ?1",
                params![chat_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(cache_error)?;
        if let Some(json) = json {
            if let Some(mut chat) = self.open_json::<Chat>(&json) {
                chat.unread_count = unread;
                let updated = self.seal_json(&chat)?;
                transaction
                    .execute(
                        "UPDATE chats SET json = ?1, unread_count = ?2 WHERE id = ?3",
                        params![updated, unread, chat_id],
                    )
                    .map_err(cache_error)?;
            }
        }
        transaction.commit().map_err(cache_error)?;
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* Messages                                                              */
    /* --------------------------------------------------------------------- */

    pub fn upsert_message(&self, message: &Message) -> Result<()> {
        let json = self.seal_json(message)?;
        let mut connection = self.lock();
        let transaction = connection.transaction().map_err(cache_error)?;
        transaction
            .execute(
                "INSERT INTO messages (id, chat_id, timestamp, json, thread_id, source, account_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                    chat_id = excluded.chat_id,
                    timestamp = excluded.timestamp,
                    json = excluded.json,
                    thread_id = excluded.thread_id,
                    source = excluded.source,
                    account_id = excluded.account_id",
                params![
                    message.id,
                    message.chat_id,
                    message.timestamp,
                    json,
                    message.thread_id,
                    message.source,
                    message.account_id
                ],
            )
            .map_err(cache_error)?;

        if let Some(poll) = &message.poll {
            let poll_json = self.seal_json(poll)?;
            transaction
                .execute(
                    "INSERT INTO polls (message_id, chat_id, json) VALUES (?1, ?2, ?3)
                     ON CONFLICT(message_id) DO UPDATE SET
                        chat_id = excluded.chat_id,
                        json = excluded.json",
                    params![message.id, message.chat_id, poll_json],
                )
                .map_err(cache_error)?;
        } else {
            transaction
                .execute(
                    "DELETE FROM polls WHERE message_id = ?1",
                    params![message.id],
                )
                .map_err(cache_error)?;
        }

        // Keep the chat's last-message summary in sync without moving it
        // backwards in time.
        transaction
            .execute(
                "UPDATE chats SET
                    last_message_json = CASE
                        WHEN last_message_at IS NULL OR last_message_at <= ?2 THEN ?3
                        ELSE last_message_json END,
                    last_message_at = CASE
                        WHEN last_message_at IS NULL OR last_message_at <= ?2 THEN ?2
                        ELSE last_message_at END
                 WHERE id = ?1",
                params![message.chat_id, message.timestamp, json],
            )
            .map_err(cache_error)?;
        transaction.commit().map_err(cache_error)?;
        Ok(())
    }

    pub fn upsert_messages(&self, messages: &[Message]) -> Result<()> {
        for message in messages {
            self.upsert_message(message)?;
        }
        Ok(())
    }

    pub fn get_message(&self, id: &str) -> Result<Option<Message>> {
        let json: Option<String> = self
            .lock()
            .query_row(
                "SELECT json FROM messages WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(cache_error)?;
        Ok(json.and_then(|json| self.open_json(&json)))
    }

    /// Newest-first page, matching `GET /chats/{id}/messages`.
    pub fn load_messages(
        &self,
        chat_id: &str,
        before: Option<&str>,
        limit: u32,
    ) -> Result<Vec<Message>> {
        let limit = i64::from(limit.clamp(1, 200));
        let connection = self.lock();

        let rows = if let Some(before) = before {
            let cursor: Option<String> = connection
                .query_row(
                    "SELECT timestamp FROM messages WHERE id = ?1 AND chat_id = ?2",
                    params![before, chat_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(cache_error)?;
            let Some(cursor) = cursor else {
                return Ok(Vec::new());
            };
            let mut statement = connection
                .prepare(
                    "SELECT json FROM messages
                     WHERE chat_id = ?1
                       AND (timestamp < ?2 OR (timestamp = ?2 AND id < ?3))
                     ORDER BY timestamp DESC, id DESC LIMIT ?4",
                )
                .map_err(cache_error)?;
            let rows = statement
                .query_map(params![chat_id, cursor, before, limit], |row| {
                    row.get::<_, String>(0)
                })
                .map_err(cache_error)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(cache_error)?
        } else {
            let mut statement = connection
                .prepare(
                    "SELECT json FROM messages WHERE chat_id = ?1
                     ORDER BY timestamp DESC, id DESC LIMIT ?2",
                )
                .map_err(cache_error)?;
            let rows = statement
                .query_map(params![chat_id, limit], |row| row.get::<_, String>(0))
                .map_err(cache_error)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(cache_error)?
        };

        Ok(rows
            .into_iter()
            .filter_map(|json| self.open_json::<Message>(&json))
            .collect())
    }

    /// All cached outgoing rows that are not settled yet (pending or failed).
    /// Used by the desktop outbox worker to auto-retry queued/failed sends on
    /// reconnect and startup.
    pub fn load_outgoing_unsettled_messages(&self) -> Result<Vec<Message>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT json FROM messages ORDER BY timestamp ASC, id ASC")
            .map_err(cache_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        Ok(rows
            .filter_map(std::result::Result::ok)
            .filter_map(|json| self.open_json::<Message>(&json))
            .filter(|message| {
                message.direction == "outgoing"
                    && !message.deleted
                    && (message.status == "pending" || message.status == "failed")
                    && !crate::outbox::is_accepted_pending(message)
            })
            .collect())
    }

    /// All cached messages for a chat, oldest first. Used by tests and by the
    /// in-memory conversation model after hydration.
    pub fn load_all_messages(&self, chat_id: &str) -> Result<Vec<Message>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare(
                "SELECT json FROM messages WHERE chat_id = ?1
                 ORDER BY timestamp ASC, id ASC",
            )
            .map_err(cache_error)?;
        let rows = statement
            .query_map(params![chat_id], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        Ok(rows
            .filter_map(std::result::Result::ok)
            .filter_map(|json| self.open_json::<Message>(&json))
            .collect())
    }

    pub fn mark_message_deleted(
        &self,
        id: &str,
        deleted_at: &str,
        reason: Option<&str>,
    ) -> Result<()> {
        let Some(mut message) = self.get_message(id)? else {
            return Ok(());
        };
        message.deleted = true;
        message.deleted_at = Some(deleted_at.to_owned());
        message.deleted_reason = reason.map(str::to_owned);
        message.text = None;
        message.media = None;
        message.poll = None;
        self.upsert_message(&message)
    }

    pub fn set_message_status(&self, ids: &[String], status: &str) -> Result<()> {
        for id in ids {
            if let Some(mut message) = self.get_message(id)? {
                message.status = status.to_owned();
                self.upsert_message(&message)?;
            }
        }
        Ok(())
    }

    pub fn remove_message(&self, id: &str) -> Result<()> {
        let mut connection = self.lock();
        let transaction = connection.transaction().map_err(cache_error)?;
        transaction
            .execute("DELETE FROM messages WHERE id = ?1", params![id])
            .map_err(cache_error)?;
        transaction
            .execute("DELETE FROM polls WHERE message_id = ?1", params![id])
            .map_err(cache_error)?;
        transaction
            .execute("DELETE FROM starred WHERE message_id = ?1", params![id])
            .map_err(cache_error)?;
        transaction.commit().map_err(cache_error)?;
        Ok(())
    }

    /// Recompute a chat's last-message summary from the message table. Call
    /// after deleting an optimistic row so the list does not point at it.
    pub fn refresh_chat_last(&self, chat_id: &str) -> Result<()> {
        let connection = self.lock();
        let newest: Option<(String, String)> = connection
            .query_row(
                "SELECT timestamp, json FROM messages WHERE chat_id = ?1
                 ORDER BY timestamp DESC, id DESC LIMIT 1",
                params![chat_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(cache_error)?;
        match newest {
            Some((timestamp, json)) => {
                connection
                    .execute(
                        "UPDATE chats SET last_message_json = ?2, last_message_at = ?3
                         WHERE id = ?1",
                        params![chat_id, json, timestamp],
                    )
                    .map_err(cache_error)?;
            }
            None => {
                connection
                    .execute(
                        "UPDATE chats SET last_message_json = NULL, last_message_at = NULL
                         WHERE id = ?1",
                        params![chat_id],
                    )
                    .map_err(cache_error)?;
            }
        }
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* Contacts and WhatsApp                                                 */
    /* --------------------------------------------------------------------- */

    pub fn upsert_contact(&self, contact: &Contact) -> Result<()> {
        let json = self.seal_json(contact)?;
        self.lock()
            .execute(
                "INSERT INTO contacts (id, json) VALUES (?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET json = excluded.json",
                params![contact.id, json],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn upsert_contacts(&self, contacts: &[Contact]) -> Result<()> {
        for contact in contacts {
            self.upsert_contact(contact)?;
        }
        Ok(())
    }

    pub fn load_contacts(&self) -> Result<Vec<Contact>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT json FROM contacts ORDER BY id ASC")
            .map_err(cache_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        Ok(rows
            .filter_map(std::result::Result::ok)
            .filter_map(|json| self.open_json::<Contact>(&json))
            .collect())
    }

    pub fn set_whatsapp_status(&self, status: &WhatsAppStatus) -> Result<()> {
        let json = self.seal_json(status)?;
        self.lock()
            .execute(
                "INSERT INTO whatsapp (id, json) VALUES (1, ?1)
                 ON CONFLICT(id) DO UPDATE SET json = excluded.json",
                params![json],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn whatsapp_status(&self) -> Result<Option<WhatsAppStatus>> {
        let json: Option<String> = self
            .lock()
            .query_row("SELECT json FROM whatsapp WHERE id = 1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(cache_error)?;
        Ok(json.and_then(|json| self.open_json(&json)))
    }

    /* --------------------------------------------------------------------- */
    /* Bridge accounts                                                       */
    /* --------------------------------------------------------------------- */

    pub fn upsert_account(&self, account: &BridgeAccount) -> Result<()> {
        let json = self.seal_json(account)?;
        self.lock()
            .execute(
                "INSERT INTO accounts (id, source, status, json) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET
                    source = excluded.source,
                    status = excluded.status,
                    json = excluded.json",
                params![account.id, account.source, account.status, json],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    /// Replace the cached account list with the server's authoritative list.
    pub fn replace_accounts(&self, accounts: &[BridgeAccount]) -> Result<()> {
        let mut connection = self.lock();
        let transaction = connection.transaction().map_err(cache_error)?;
        transaction
            .execute("DELETE FROM accounts", [])
            .map_err(cache_error)?;
        for account in accounts {
            let json = self.seal_json(account)?;
            transaction
                .execute(
                    "INSERT INTO accounts (id, source, status, json) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(id) DO UPDATE SET json = excluded.json",
                    params![account.id, account.source, account.status, json],
                )
                .map_err(cache_error)?;
        }
        transaction.commit().map_err(cache_error)?;
        Ok(())
    }

    pub fn load_accounts(&self) -> Result<Vec<BridgeAccount>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT json FROM accounts ORDER BY source ASC, id ASC")
            .map_err(cache_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        Ok(rows
            .filter_map(std::result::Result::ok)
            .filter_map(|json| self.open_json::<BridgeAccount>(&json))
            .collect())
    }

    pub fn remove_account(&self, id: &str) -> Result<()> {
        self.lock()
            .execute("DELETE FROM accounts WHERE id = ?1", params![id])
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn update_account_status(
        &self,
        id: &str,
        status: &str,
        last_error: Option<&str>,
    ) -> Result<()> {
        let Some(mut account) = self
            .load_accounts()?
            .into_iter()
            .find(|account| account.id == id)
        else {
            return Ok(());
        };
        account.status = status.to_owned();
        account.last_error = last_error.map(str::to_owned);
        self.upsert_account(&account)
    }

    /// Apply a connection event, ignoring one older than the cached account.
    /// Returns whether the cached row changed.
    pub fn update_account_connection(
        &self,
        id: &str,
        status: &str,
        last_error: Option<&str>,
        updated_at: Option<&str>,
    ) -> Result<bool> {
        let Some(mut account) = self
            .load_accounts()?
            .into_iter()
            .find(|account| account.id == id)
        else {
            return Ok(false);
        };
        let same_content = account.status == status && account.last_error.as_deref() == last_error;
        if let Some(incoming_at) = updated_at {
            if let (Some(current_ms), Some(incoming_ms)) = (
                parse_timestamp_ms(&account.updated_at),
                parse_timestamp_ms(incoming_at),
            ) {
                if incoming_ms < current_ms || (incoming_ms == current_ms && !same_content) {
                    return Ok(false);
                }
            }
            account.updated_at = incoming_at.to_owned();
        }
        account.status = status.to_owned();
        account.last_error = last_error.map(str::to_owned);
        self.upsert_account(&account)?;
        Ok(true)
    }

    /* --------------------------------------------------------------------- */
    /* Poll state                                                            */
    /* --------------------------------------------------------------------- */

    pub fn upsert_poll(&self, message_id: &str, chat_id: &str, poll: &Poll) -> Result<()> {
        let json = self.seal_json(poll)?;
        self.lock()
            .execute(
                "INSERT INTO polls (message_id, chat_id, json) VALUES (?1, ?2, ?3)
                 ON CONFLICT(message_id) DO UPDATE SET
                    chat_id = excluded.chat_id,
                    json = excluded.json",
                params![message_id, chat_id, json],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn load_poll(&self, message_id: &str) -> Result<Option<Poll>> {
        let json: Option<String> = self
            .lock()
            .query_row(
                "SELECT json FROM polls WHERE message_id = ?1",
                params![message_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(cache_error)?;
        Ok(json.and_then(|json| self.open_json(&json)))
    }

    /// Apply a poll update without a full message payload.
    pub fn apply_poll(&self, message_id: &str, poll: &Poll) -> Result<()> {
        let Some(mut message) = self.get_message(message_id)? else {
            return Ok(());
        };
        let chat_id = message.chat_id.clone();
        message.poll = Some(poll.clone());
        self.upsert_message(&message)?;
        self.upsert_poll(message_id, &chat_id, poll)
    }

    /* --------------------------------------------------------------------- */
    /* Local organisation                                                    */
    /* --------------------------------------------------------------------- */

    pub fn upsert_chat_meta(&self, meta: &ChatMeta) -> Result<()> {
        let json = self.seal_json(meta)?;
        self.lock()
            .execute(
                "INSERT INTO chat_meta (chat_id, json) VALUES (?1, ?2)
                 ON CONFLICT(chat_id) DO UPDATE SET json = excluded.json",
                params![meta.chat_id, json],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn load_chat_meta(&self) -> Result<Vec<ChatMeta>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT json FROM chat_meta ORDER BY chat_id ASC")
            .map_err(cache_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        Ok(rows
            .filter_map(std::result::Result::ok)
            .filter_map(|json| self.open_json::<ChatMeta>(&json))
            .collect())
    }

    pub fn set_draft(&self, chat_id: &str, text: &str) -> Result<()> {
        if text.trim().is_empty() {
            return self.clear_draft(chat_id);
        }
        let updated_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let text = self.seal_text(text)?;
        self.lock()
            .execute(
                "INSERT INTO drafts (chat_id, text, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(chat_id) DO UPDATE SET
                    text = excluded.text,
                    updated_at = excluded.updated_at",
                params![chat_id, text, updated_at],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn draft(&self, chat_id: &str) -> Result<Option<String>> {
        let stored: Option<String> = self
            .lock()
            .query_row(
                "SELECT text FROM drafts WHERE chat_id = ?1",
                params![chat_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(cache_error)?;
        Ok(stored.and_then(|text| self.open_text(&text)))
    }

    pub fn clear_draft(&self, chat_id: &str) -> Result<()> {
        self.lock()
            .execute("DELETE FROM drafts WHERE chat_id = ?1", params![chat_id])
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn set_starred(&self, message_id: &str, chat_id: &str, starred: bool) -> Result<()> {
        if starred {
            let timestamp = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
            self.lock()
                .execute(
                    "INSERT INTO starred (message_id, chat_id, timestamp) VALUES (?1, ?2, ?3)
                     ON CONFLICT(message_id) DO UPDATE SET chat_id = excluded.chat_id",
                    params![message_id, chat_id, timestamp],
                )
                .map_err(cache_error)?;
        } else {
            self.lock()
                .execute(
                    "DELETE FROM starred WHERE message_id = ?1",
                    params![message_id],
                )
                .map_err(cache_error)?;
        }
        Ok(())
    }

    pub fn load_starred(&self) -> Result<Vec<String>> {
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT message_id FROM starred ORDER BY timestamp DESC")
            .map_err(cache_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        Ok(rows.filter_map(std::result::Result::ok).collect())
    }

    pub fn is_starred(&self, message_id: &str) -> Result<bool> {
        let count: i64 = self
            .lock()
            .query_row(
                "SELECT COUNT(*) FROM starred WHERE message_id = ?1",
                params![message_id],
                |row| row.get(0),
            )
            .map_err(cache_error)?;
        Ok(count > 0)
    }

    /// Search locally cached message text. This includes redacted rows only as
    /// "deleted" placeholders, never their erased content.
    pub fn search_messages(&self, query: &str, limit: u32) -> Result<Vec<Message>> {
        let query = query.trim().to_lowercase();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let limit = usize::try_from(limit.clamp(1, 200)).unwrap_or(200);
        let connection = self.lock();
        let mut statement = connection
            .prepare("SELECT json FROM messages ORDER BY timestamp DESC, id DESC")
            .map_err(cache_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(cache_error)?;
        let mut matches = Vec::new();
        for row in rows {
            let Ok(json) = row else { continue };
            let Some(message) = self.open_json::<Message>(&json) else {
                continue;
            };
            let haystack = message.text.as_deref().unwrap_or("").to_lowercase();
            let sender = message.sender_id.to_lowercase();
            if haystack.contains(&query) || sender.contains(&query) {
                matches.push(message);
                if matches.len() >= limit {
                    break;
                }
            }
        }
        Ok(matches)
    }

    /* --------------------------------------------------------------------- */
    /* Cursor and settings                                                   */
    /* --------------------------------------------------------------------- */

    pub fn set_cursor(&self, cursor: &str) -> Result<()> {
        self.set_setting("sync_cursor", cursor)
    }

    pub fn cursor(&self) -> Result<Option<String>> {
        self.get_setting("sync_cursor")
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.lock()
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map_err(cache_error)?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        self.lock()
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()
            .map_err(cache_error)
    }

    pub fn clear(&self) -> Result<()> {
        self.lock()
            .execute_batch(
                "DELETE FROM messages;
                 DELETE FROM chats;
                 DELETE FROM contacts;
                 DELETE FROM whatsapp;
                 DELETE FROM accounts;
                 DELETE FROM polls;
                 DELETE FROM chat_meta;
                 DELETE FROM drafts;
                 DELETE FROM starred;
                 DELETE FROM settings;
                 DELETE FROM meta;",
            )
            .map_err(cache_error)?;
        Ok(())
    }
}

fn to_json<T: Serialize>(value: &T) -> Result<String> {
    serde_json::to_string(value).map_err(|error| CoreError::Cache(error.to_string()))
}

fn cache_error(error: rusqlite::Error) -> CoreError {
    CoreError::Cache(error.to_string())
}

fn ensure_message_columns(connection: &Connection) -> Result<()> {
    let mut statement = connection
        .prepare("PRAGMA table_info(messages)")
        .map_err(cache_error)?;
    let columns = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(cache_error)?
        .filter_map(std::result::Result::ok)
        .collect::<Vec<_>>();
    for (name, declaration) in [
        ("thread_id", "TEXT"),
        ("source", "TEXT"),
        ("account_id", "TEXT"),
    ] {
        if !columns.iter().any(|column| column == name) {
            connection
                .execute(
                    &format!("ALTER TABLE messages ADD COLUMN {name} {declaration}"),
                    [],
                )
                .map_err(cache_error)?;
        }
    }
    Ok(())
}

fn parse_timestamp_ms(value: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|parsed| parsed.timestamp_millis())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Message;

    fn chat(id: &str) -> Chat {
        Chat {
            id: id.to_owned(),
            title: format!("Chat {id}"),
            kind: "direct".to_owned(),
            avatar_url: None,
            last_message_at: None,
            unread_count: 0,
            archived: false,
            muted: false,
            notification_level: crate::models::NotificationLevel::All,
            muted_until: None,
            native_polls: None,
            snoozed_until: None,
            remote_id: None,
            source: "whatsapp".to_owned(),
            account_id: None,
            last_message_preview: None,
            disappearing_seconds: None,
            pinned_messages: Vec::new(),
        }
    }

    fn message(id: &str, chat_id: &str, timestamp: &str) -> Message {
        Message {
            id: id.to_owned(),
            chat_id: chat_id.to_owned(),
            client_id: None,
            sender_id: "alice".to_owned(),
            direction: "incoming".to_owned(),
            kind: "text".to_owned(),
            text: Some(format!("Message {id}")),
            mentions: Vec::new(),
            media: None,
            timestamp: timestamp.to_owned(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            view_once: false,
            viewed_at: None,
            expires_at: None,
            reply_to: None,
            reply: None,
            reactions: Vec::new(),
            poll: None,
            thread_id: None,
            source: "whatsapp".to_owned(),
            account_id: None,
            remote_id: None,
            status: "sent".to_owned(),
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            raw_metadata: None,
        }
    }

    #[test]
    fn chats_and_messages_roundtrip() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let mut entry = ChatWithLastMessage {
            chat: chat("c1"),
            last_message: Some(message("m2", "c1", "2026-12-02T18:00:02Z")),
        };
        entry.chat.last_message_at = Some("2026-12-02T18:00:02Z".to_owned());
        cache.upsert_chat_with_last(&entry).expect("entry");

        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
            .expect("message");
        cache
            .upsert_message(&message("m2", "c1", "2026-12-02T18:00:02Z"))
            .expect("message");

        let chats = cache.load_chats().expect("chats");
        assert_eq!(chats.len(), 1);
        assert_eq!(chats[0].chat.id, "c1");
        assert_eq!(
            chats[0].last_message.as_ref().map(|m| m.id.as_str()),
            Some("m2")
        );

        let messages = cache.load_messages("c1", None, 50).expect("messages");
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].id, "m2");
        assert_eq!(messages[1].id, "m1");

        let older = cache.load_messages("c1", Some("m2"), 50).expect("older");
        assert_eq!(older.len(), 1);
        assert_eq!(older[0].id, "m1");
    }

    #[test]
    fn upsert_is_idempotent() {
        let cache = Cache::open_in_memory().expect("cache");
        let mut original = message("m1", "c1", "2026-12-02T18:00:01Z");
        cache.upsert_message(&original).expect("message");

        original.text = Some("edited".to_owned());
        original.edited_at = Some("2026-12-02T18:01:00Z".to_owned());
        cache.upsert_message(&original).expect("message");

        let stored = cache.get_message("m1").expect("get").expect("some");
        assert_eq!(stored.text.as_deref(), Some("edited"));
        assert_eq!(cache.load_all_messages("c1").expect("all").len(), 1);
    }

    #[test]
    fn deleted_content_is_redacted() {
        let cache = Cache::open_in_memory().expect("cache");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
            .expect("message");
        cache
            .mark_message_deleted("m1", "2026-12-02T18:05:00Z", Some("revoked"))
            .expect("delete");
        let stored = cache.get_message("m1").expect("get").expect("some");
        assert!(stored.deleted);
        assert!(stored.text.is_none());
        assert_eq!(stored.deleted_reason.as_deref(), Some("revoked"));
    }

    #[test]
    fn cursor_and_settings_persist() {
        let cache = Cache::open_in_memory().expect("cache");
        assert_eq!(cache.cursor().expect("cursor"), None);
        cache.set_cursor("2026-12-02T18:00:00Z").expect("set");
        assert_eq!(
            cache.cursor().expect("cursor").as_deref(),
            Some("2026-12-02T18:00:00Z")
        );
        cache.set_setting("reduce_motion", "true").expect("set");
        assert_eq!(
            cache.get_setting("reduce_motion").expect("get").as_deref(),
            Some("true")
        );
    }

    #[test]
    fn receipt_status_updates() {
        let cache = Cache::open_in_memory().expect("cache");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
            .expect("message");
        cache
            .set_message_status(&["m1".to_owned()], "read")
            .expect("status");
        assert_eq!(
            cache.get_message("m1").expect("get").expect("some").status,
            "read"
        );
    }

    #[test]
    fn direction_helper_compiles() {
        let message = message("m1", "c1", "2026-12-02T18:00:01Z");
        assert!(!message.is_outgoing());
        assert_eq!(message.direction, "incoming");
    }

    fn account(id: &str, status: &str) -> BridgeAccount {
        BridgeAccount {
            id: id.to_owned(),
            source: "discord".to_owned(),
            display_name: "Studio".to_owned(),
            remote_account_id: Some("remote-1".to_owned()),
            status: status.to_owned(),
            last_error: None,
            capabilities: crate::models::Capabilities::for_source("discord"),
            created_at: "2026-12-02T18:00:00Z".to_owned(),
            updated_at: "2026-12-02T18:00:00Z".to_owned(),
        }
    }

    fn poll() -> Poll {
        Poll {
            id: "p1".to_owned(),
            question: "Lunch?".to_owned(),
            options: vec![
                crate::models::PollOption {
                    id: "o1".to_owned(),
                    text: "Yes".to_owned(),
                },
                crate::models::PollOption {
                    id: "o2".to_owned(),
                    text: "No".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: false,
            votes: vec![crate::models::PollVote {
                option_id: "o1".to_owned(),
                voter_id: "u1".to_owned(),
                voter_name: Some("Alice".to_owned()),
                at: "2026-12-02T18:00:00Z".to_owned(),
            }],
            voters: Vec::new(),
            totals: vec![crate::models::PollTotal {
                option_id: "o1".to_owned(),
                count: 1,
            }],
            counts_partial: false,
        }
    }

    #[test]
    fn accounts_replace_and_status_update() {
        let cache = Cache::open_in_memory().expect("cache");
        cache
            .replace_accounts(&[account("a1", "connected"), account("a2", "error")])
            .expect("accounts");
        assert_eq!(cache.load_accounts().expect("load").len(), 2);

        cache
            .update_account_status("a2", "connected", None)
            .expect("status");
        let accounts = cache.load_accounts().expect("load");
        let updated = accounts.iter().find(|a| a.id == "a2").expect("a2");
        assert!(updated.is_connected());

        cache
            .replace_accounts(&[account("a1", "connected")])
            .expect("replace");
        assert_eq!(cache.load_accounts().expect("load").len(), 1);
        cache.remove_account("a1").expect("remove");
        assert!(cache.load_accounts().expect("load").is_empty());
    }

    #[test]
    fn polls_roundtrip_with_messages() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let mut message = message("m1", "c1", "2026-12-02T18:00:01Z");
        message.kind = "poll".to_owned();
        message.poll = Some(poll());
        cache.upsert_message(&message).expect("message");

        let stored = cache.load_poll("m1").expect("poll").expect("some");
        assert_eq!(stored.total_votes(), 1);

        let mut next = stored.clone();
        next.closed = true;
        cache.apply_poll("m1", &next).expect("apply");
        let message = cache.get_message("m1").expect("get").expect("some");
        assert!(message.poll.expect("poll").closed);
    }

    #[test]
    fn chat_meta_drafts_and_stars_persist() {
        let cache = Cache::open_in_memory().expect("cache");
        let mut meta = ChatMeta::new("c1");
        meta.pinned = true;
        meta.muted = true;
        meta.labels = vec!["family".to_owned()];
        cache.upsert_chat_meta(&meta).expect("meta");
        let loaded = cache.load_chat_meta().expect("load");
        assert!(loaded[0].pinned);
        assert_eq!(loaded[0].labels, vec!["family"]);

        cache.set_draft("c1", "half written").expect("draft");
        assert_eq!(
            cache.draft("c1").expect("draft").as_deref(),
            Some("half written")
        );
        cache.set_draft("c1", "   ").expect("clear");
        assert!(cache.draft("c1").expect("draft").is_none());

        cache.set_starred("m1", "c1", true).expect("star");
        assert!(cache.is_starred("m1").expect("starred"));
        assert_eq!(cache.load_starred().expect("stars"), vec!["m1"]);
        cache.set_starred("m1", "c1", false).expect("unstar");
        assert!(!cache.is_starred("m1").expect("starred"));
    }

    #[test]
    fn removing_a_chat_clears_messages_meta_drafts_stars_and_polls() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let mut message = message("m1", "c1", "2026-12-02T18:00:01Z");
        message.kind = "poll".to_owned();
        message.poll = Some(poll());
        cache.upsert_message(&message).expect("message");
        cache.upsert_chat_meta(&ChatMeta::new("c1")).expect("meta");
        cache.set_draft("c1", "draft").expect("draft");
        cache.set_starred("m1", "c1", true).expect("star");
        cache.remove_chat("c1").expect("remove");
        assert!(cache.get_chat("c1").expect("chat").is_none());
        assert!(cache.load_all_messages("c1").expect("messages").is_empty());
        assert!(cache.load_poll("m1").expect("poll").is_none());
        assert!(cache.load_chat_meta().expect("meta").is_empty());
        assert!(cache.draft("c1").expect("draft").is_none());
        assert!(!cache.is_starred("m1").expect("star"));
    }

    #[test]
    fn finds_and_removes_optimistic_rows_by_client_id() {
        let cache = Cache::open_in_memory().expect("cache");
        let mut local = message("local-1", "c1", "2026-12-02T18:00:01Z");
        local.direction = "outgoing".to_owned();
        local.status = "pending".to_owned();
        local.client_id = Some("client-1".to_owned());
        local.raw_metadata = Some(serde_json::json!({ "optimistic": true }));
        cache.upsert_message(&local).expect("local");
        assert_eq!(
            cache
                .find_message_by_client_id("c1", "client-1")
                .expect("find")
                .map(|message| message.id),
            Some("local-1".to_owned())
        );
        assert!(cache
            .remove_optimistic_for_client_id("c1", "client-1", "m1")
            .expect("remove"));
        assert!(cache.get_message("local-1").expect("get").is_none());
    }

    #[test]
    fn searches_cached_message_text() {
        let cache = Cache::open_in_memory().expect("cache");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
            .expect("message");
        let matches = cache.search_messages("message m1", 20).expect("search");
        assert_eq!(matches.len(), 1);
        assert!(cache
            .search_messages("no such text", 20)
            .expect("search")
            .is_empty());
    }

    fn test_dek() -> (SecretDek, SecretDek) {
        let one =
            crate::vault::create_vault("alice", "correct horse", crate::vault::KdfCost::testing())
                .expect("vault")
                .dek;
        let two =
            crate::vault::create_vault("alice", "another horse", crate::vault::KdfCost::testing())
                .expect("vault")
                .dek;
        (one, two)
    }

    #[test]
    fn sealed_cache_hides_plaintext_and_requires_same_key_and_user() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("cache.sqlite3");
        let (dek, other_dek) = test_dek();
        {
            let cache = Cache::open(&path).expect("cache");
            cache.set_seal(Some(&dek), Some("alice"));
            assert!(cache.has_seal());
            cache.upsert_chat(&chat("c1")).expect("chat");
            cache
                .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
                .expect("message");
            cache.set_draft("c1", "secret draft").expect("draft");
            assert_eq!(
                cache.load_all_messages("c1").expect("messages")[0]
                    .text
                    .as_deref(),
                Some("Message m1")
            );
            assert_eq!(
                cache.draft("c1").expect("draft").as_deref(),
                Some("secret draft")
            );
        }
        // Nothing readable may remain on disk after sealing.
        let mut raw = std::fs::read(&path).expect("raw main");
        if let Ok(wal) = std::fs::read(path.with_extension("sqlite3-wal")) {
            raw.extend_from_slice(&wal);
        }
        let raw_text = String::from_utf8_lossy(&raw);
        assert!(
            !raw_text.contains("Chat c1"),
            "chat title leaked in plaintext"
        );
        assert!(
            !raw_text.contains("Message m1"),
            "message text leaked in plaintext"
        );
        assert!(
            !raw_text.contains("secret draft"),
            "draft leaked in plaintext"
        );

        // Locked (no DEK) or another user's/key cannot read the sealed rows.
        {
            let cache = Cache::open(&path).expect("cache");
            assert!(cache.load_chats().expect("chats").is_empty());
            assert!(cache.get_message("m1").expect("get").is_none());
            assert!(cache.draft("c1").expect("draft").is_none());
            assert!(cache
                .search_messages("message", 20)
                .expect("search")
                .is_empty());
        }
        {
            let cache = Cache::open(&path).expect("cache");
            cache.set_seal(Some(&other_dek), Some("alice"));
            assert!(cache.load_chats().expect("chats").is_empty());
            assert!(cache.get_message("m1").expect("get").is_none());
        }
        {
            let cache = Cache::open(&path).expect("cache");
            cache.set_seal(Some(&dek), Some("alice"));
            assert_eq!(cache.load_chats().expect("chats")[0].chat.id, "c1");
            let stored = cache.get_message("m1").expect("get").expect("some");
            assert_eq!(stored.text.as_deref(), Some("Message m1"));
            assert_eq!(
                cache.draft("c1").expect("draft").as_deref(),
                Some("secret draft")
            );
            assert_eq!(
                cache
                    .search_messages("message m1", 20)
                    .expect("search")
                    .len(),
                1
            );
        }
    }

    #[test]
    fn enabling_seal_purges_legacy_plaintext_rows() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
            .expect("message");
        cache.set_draft("c1", "old plaintext").expect("draft");
        let (dek, _) = test_dek();
        cache.set_seal(Some(&dek), Some("alice"));
        assert!(cache.load_chats().expect("chats").is_empty());
        assert!(cache.get_message("m1").expect("get").is_none());
        assert!(cache.draft("c1").expect("draft").is_none());

        // New writes after enabling are sealed and readable.
        cache.upsert_chat(&chat("c1")).expect("chat");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
            .expect("message");
        assert_eq!(cache.load_chats().expect("chats").len(), 1);
        assert_eq!(cache.load_all_messages("c1").expect("messages").len(), 1);
    }

    #[test]
    fn lock_purge_drops_chats_but_keeps_queued_outbox() {
        let cache = Cache::open_in_memory().expect("cache");
        let (dek, _) = test_dek();
        cache.set_seal(Some(&dek), Some("alice"));
        cache.upsert_chat(&chat("c1")).expect("chat");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z"))
            .expect("incoming");
        let mut queued = message("local-1", "c1", "2026-12-02T18:00:02Z");
        queued.direction = "outgoing".to_owned();
        queued.status = "pending".to_owned();
        queued.client_id = Some("client-1".to_owned());
        queued.raw_metadata = Some(serde_json::json!({ "optimistic": true }));
        cache.upsert_message(&queued).expect("queued");
        cache.set_draft("c1", "draft").expect("draft");
        cache.set_starred("m1", "c1", true).expect("star");

        cache.purge_chat_cache().expect("purge");
        assert!(cache.load_chats().expect("chats").is_empty());
        assert!(cache.get_message("m1").expect("get").is_none());
        assert!(cache.draft("c1").expect("draft").is_none());
        assert!(!cache.is_starred("m1").expect("star"));
        let remaining = cache.load_outgoing_unsettled_messages().expect("outbox");
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "local-1");

        // Clear with the seal dropped still leaves sealed/cleared on disk.
        cache.set_seal(None, None);
        assert!(!cache.has_seal());
        assert!(cache.get_message("local-1").expect("locked read").is_none());
    }

    #[test]
    fn enabling_seal_purges_legacy_plaintext_from_disk_and_wal() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("cache.sqlite3");
        {
            let cache = Cache::open(&path).expect("cache");
            cache.upsert_chat(&chat("c1")).expect("chat");
            cache
                .upsert_message(&message("legacy-secret", "c1", "2026-12-02T18:00:01Z"))
                .expect("message");
            cache.set_draft("c1", "old plaintext draft").expect("draft");
        }
        let (dek, _) = test_dek();
        {
            let cache = Cache::open(&path).expect("cache");
            cache.set_seal(Some(&dek), Some("alice"));
            assert!(cache.load_chats().expect("chats").is_empty());
            assert!(cache.get_message("legacy-secret").expect("get").is_none());
        }
        let mut raw = std::fs::read(&path).expect("main");
        if let Ok(wal) = std::fs::read(path.with_extension("sqlite3-wal")) {
            raw.extend_from_slice(&wal);
        }
        let text = String::from_utf8_lossy(&raw);
        assert!(!text.contains("legacy-secret"));
        assert!(!text.contains("Chat c1"));
        assert!(!text.contains("old plaintext draft"));
    }

    #[test]
    fn locked_encrypted_cache_refuses_plaintext_writes_from_late_tasks() {
        let cache = Cache::open_in_memory().expect("cache");
        let (dek, _) = test_dek();
        cache.set_seal(Some(&dek), Some("alice"));
        cache.set_seal(None, None);
        assert!(!cache.has_seal());
        // `set_seal(Some)` set required=true; dropping the key keeps it true.
        assert!(cache.sealing_required());
        assert!(matches!(
            cache.upsert_chat(&chat("c1")),
            Err(CoreError::Locked)
        ));
        assert!(matches!(
            cache.upsert_message(&message("m1", "c1", "2026-12-02T18:00:01Z")),
            Err(CoreError::Locked)
        ));
        assert!(matches!(
            cache.set_draft("c1", "secret"),
            Err(CoreError::Locked)
        ));
        assert!(cache.get_message("m1").expect("read").is_none());

        // Plain accounts opt out explicitly and persist normally again.
        cache.set_seal_required(false);
        cache.upsert_chat(&chat("c1")).expect("plain chat");
        assert_eq!(cache.load_chats().expect("chats").len(), 1);
    }
}
