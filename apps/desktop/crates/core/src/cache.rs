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
use crate::models::{Chat, ChatWithLastMessage, Contact, Message, WhatsAppStatus};

const SCHEMA: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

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
    json TEXT NOT NULL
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

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;

#[derive(Clone)]
pub struct Cache {
    connection: Arc<Mutex<Connection>>,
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
        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        self.connection
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /* --------------------------------------------------------------------- */
    /* Chats                                                                 */
    /* --------------------------------------------------------------------- */

    pub fn upsert_chat(&self, chat: &Chat) -> Result<()> {
        let json = to_json(chat)?;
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
        let json = to_json(&entry.chat)?;
        let last_json = entry.last_message.as_ref().map(to_json).transpose()?;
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
            let Ok(chat) = serde_json::from_str::<Chat>(&chat_json) else {
                continue;
            };
            let last_message = last_json
                .as_deref()
                .and_then(|json| serde_json::from_str::<Message>(json).ok());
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
        json.map(|json| from_json(&json)).transpose()
    }

    pub fn remove_chat(&self, id: &str) -> Result<()> {
        let mut connection = self.lock();
        let transaction = connection.transaction().map_err(cache_error)?;
        transaction
            .execute("DELETE FROM messages WHERE chat_id = ?1", params![id])
            .map_err(cache_error)?;
        transaction
            .execute("DELETE FROM chats WHERE id = ?1", params![id])
            .map_err(cache_error)?;
        transaction.commit().map_err(cache_error)?;
        Ok(())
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
            if let Ok(mut chat) = serde_json::from_str::<Chat>(&json) {
                chat.unread_count = unread;
                let updated = to_json(&chat)?;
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
        let json = to_json(message)?;
        let mut connection = self.lock();
        let transaction = connection.transaction().map_err(cache_error)?;
        transaction
            .execute(
                "INSERT INTO messages (id, chat_id, timestamp, json)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET
                    chat_id = excluded.chat_id,
                    timestamp = excluded.timestamp,
                    json = excluded.json",
                params![message.id, message.chat_id, message.timestamp, json],
            )
            .map_err(cache_error)?;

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
        json.map(|json| from_json(&json)).transpose()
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
            .filter_map(|json| serde_json::from_str::<Message>(&json).ok())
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
            .filter_map(|json| serde_json::from_str::<Message>(&json).ok())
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
        self.lock()
            .execute("DELETE FROM messages WHERE id = ?1", params![id])
            .map_err(cache_error)?;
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
        let json = to_json(contact)?;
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
            .filter_map(|json| serde_json::from_str::<Contact>(&json).ok())
            .collect())
    }

    pub fn set_whatsapp_status(&self, status: &WhatsAppStatus) -> Result<()> {
        let json = to_json(status)?;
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
        json.map(|json| from_json(&json)).transpose()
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

fn from_json<T: DeserializeOwned>(json: &str) -> Result<T> {
    serde_json::from_str(json).map_err(|error| CoreError::Cache(error.to_string()))
}

fn cache_error(error: rusqlite::Error) -> CoreError {
    CoreError::Cache(error.to_string())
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
            source: "whatsapp".to_owned(),
            last_message_preview: None,
        }
    }

    fn message(id: &str, chat_id: &str, timestamp: &str) -> Message {
        Message {
            id: id.to_owned(),
            chat_id: chat_id.to_owned(),
            sender_id: "alice".to_owned(),
            direction: "incoming".to_owned(),
            kind: "text".to_owned(),
            text: Some(format!("Message {id}")),
            media: None,
            timestamp: timestamp.to_owned(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            view_once: false,
            viewed_at: None,
            reply_to: None,
            reactions: Vec::new(),
            status: "sent".to_owned(),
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
}
