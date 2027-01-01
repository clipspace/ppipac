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
//! companion `*_enc` flag. Plain storage mode has been removed; legacy rows
//! with flag 0 are migrated on open and never intentionally written. Media
//! files use the `PPIPAC1` container from [`crate::crypto`].

#![allow(dead_code)]

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use futures_util::TryStreamExt;
use serde_json::Value;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use tokio::sync::{Mutex, RwLock};
use uuid::Uuid;

use crate::backup::offload::{FetchError, Fetcher};
use crate::contact_names::{
    is_non_person_jid, is_placeholder_name, looks_like_opaque_contact_token, valid_contact_name,
    valid_sender_phone_label,
};
use crate::crypto::{self, UserKey};
use crate::error::AppError;
use crate::mentions::{MentionRef, NameSource};
use crate::models::{
    from_ms, muted_at, now_ms, reply_text_snippet, to_ms, view_once_reply_label, Chat, ChatKind,
    ChatMediaCounts, ChatMediaFilter, ChatMediaItem, ChatMediaItemKind, ChatMediaPage,
    ChatParticipant, ChatWithLastMessage, Contact, ContactSyncOutcome, DeliveryStatus, Direction,
    Media, MediaKind, MediaRef, Message, MessageContext, MessageKind, MessagePage, MessageRead,
    MessageReplyMedia, MessageReplyPreview, NewChat, NewContact, NewContactSync, NewMedia,
    NewMessage, NewSmsCommand, NotificationLevel, Poll, PollVote, QuotedMessageSnapshot, Reaction,
    SearchChatHit, SmsCommand, SmsCommandStatus, SmsDevice, Source, StorageMode, User, Vault,
    QUOTED_SNAPSHOT_METADATA_KEY,
};
use crate::rules::{
    MessageWithChat, Rule, RuleDraft, RulePatch, RuleRun, RuleRunInsert, MAX_RULES,
};
use crate::search::{SearchDocument, SearchFilters};

/// A phone-number fallback (``+420 777 123 456``) rather than a real name.
fn phone_like(value: &str) -> bool {
    let mut digits = 0usize;
    for character in value.chars() {
        if character.is_ascii_digit() {
            digits += 1;
        } else if !matches!(character, '+' | ' ' | '-' | '(' | ')' | '.') {
            return false;
        }
    }
    digits >= 6
}

fn search_digits(value: &str) -> String {
    value.chars().filter(char::is_ascii_digit).collect()
}

/// The digits before `@` (and before a `:device` suffix) in a JID.
fn jid_user_part(remote_id: &str) -> &str {
    remote_id
        .split('@')
        .next()
        .unwrap_or_default()
        .split(':')
        .next()
        .unwrap_or_default()
}

/// True when a `phone_number` column only echoes the LID's own digits.
///
/// An older bridge formatted a LID exactly like a phone JID, which stored
/// `+<lid digits>` as the contact's number. That is an opaque id, not a phone.
fn is_lid_digits_phone(remote_id: &str, phone: &str) -> bool {
    is_lid_remote(remote_id)
        && !phone.trim().is_empty()
        && search_digits(phone) == jid_user_part(remote_id)
}

/// Drop a phone value that only repeats a LID's digits.
fn sanitize_contact_phone(remote_id: &str, phone: Option<&str>) -> Option<String> {
    let trimmed = phone?.trim();
    if trimmed.is_empty() || is_lid_digits_phone(remote_id, trimmed) {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

/// A real phone fallback derived from a phone-form JID, never from a LID.
fn phone_from_phone_remote(remote_id: &str) -> Option<String> {
    let (user, domain) = remote_id.split_once('@')?;
    let domain = domain.to_ascii_lowercase();
    if !matches!(domain.as_str(), "s.whatsapp.net" | "hosted" | "c.us") {
        return None;
    }
    let user = user.split(':').next().unwrap_or_default();
    if user.is_empty() || !user.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some(format!("+{user}"))
}

/// The non-phone label for a LID without a resolved phone/contact.
fn lid_display_label(remote_id: &str) -> Option<String> {
    if !is_lid_remote(remote_id) {
        return None;
    }
    let user = jid_user_part(remote_id);
    (!user.is_empty()).then(|| user.to_owned())
}

/// Digits for a query made only of a phone number and common formatting,
/// requiring at least four digits so short text does not match JIDs.
fn search_phone_query(needle: &str) -> Option<String> {
    let mut digits = String::new();
    for character in needle.chars() {
        if character.is_ascii_digit() {
            digits.push(character);
        } else if !matches!(character, '+' | ' ' | '-' | '(' | ')' | '.' | '/' | '\t') {
            return None;
        }
    }
    (digits.len() >= 4).then_some(digits)
}

fn search_text_matches(haystack: &str, needle_lower: &str) -> bool {
    let lower = haystack.to_lowercase();
    if lower.contains(needle_lower) {
        return true;
    }
    match needle_lower.strip_prefix('@') {
        Some(stripped) if !stripped.is_empty() => lower.contains(stripped),
        _ => false,
    }
}

fn trimmed_field<T: AsRef<str>>(value: Option<T>) -> Option<String> {
    value
        .map(|value| value.as_ref().trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn keep_best(
    best: &mut Option<(u8, &'static str, Option<String>)>,
    priority: u8,
    field: &'static str,
    subtitle: Option<String>,
) {
    if best
        .as_ref()
        .is_none_or(|(current, _, _)| priority < *current)
    {
        *best = Some((priority, field, subtitle));
    }
}

/// Look up a saved contact name/phone for a remote id, preferring its
/// canonical phone JID and then the LID/contact rows aliased to it. Masked
/// phone placeholders and other invalid names are skipped so a valid LID
/// alias name wins over a masked canonical row; a valid name found on any
/// phone-matching row is the last fallback.
async fn contact_identity_with_conn(
    conn: &mut sqlx::SqliteConnection,
    remote_id: &str,
    canonical: Option<&str>,
    account_id: Option<Uuid>,
) -> Result<(Option<String>, Option<String>), AppError> {
    let canonical = canonical.filter(|value| !value.is_empty());
    let canonical_lookup = canonical.unwrap_or(remote_id);
    let mut ids = Vec::new();
    if let Some(canonical) = canonical {
        ids.push(canonical.to_owned());
    }
    if !ids.iter().any(|id| id == remote_id) {
        ids.push(remote_id.to_owned());
    }
    let alias_rows = sqlx::query(
        "SELECT remote_id FROM chat_aliases WHERE canonical_remote_id = ? \
         AND COALESCE(account_id, '') = COALESCE(?, '') \
         ORDER BY created_at ASC, remote_id ASC",
    )
    .bind(canonical_lookup)
    .bind(account_id.map(|id| id.to_string()))
    .fetch_all(&mut *conn)
    .await?;
    for row in alias_rows {
        let alias: String = row.try_get("remote_id")?;
        if !ids.iter().any(|id| id == &alias) {
            ids.push(alias);
        }
    }

    let mut name: Option<String> = None;
    let mut phone: Option<String> = None;
    for id in &ids {
        let row = sqlx::query(
            "SELECT name, phone_number FROM contacts WHERE remote_id = ? \
             ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
        if let Some(row) = row {
            if name.is_none() {
                let value: Option<String> = row.try_get("name")?;
                name = value.as_deref().and_then(valid_contact_name);
            }
            if phone.is_none() {
                let value: Option<String> = row.try_get("phone_number")?;
                phone = sanitize_contact_phone(id, value.as_deref());
            }
        }
    }
    if phone.is_none() {
        phone = phone_from_phone_remote(canonical_lookup);
    }
    if name.is_none() {
        if let Some(phone_digits) = phone.as_deref().map(search_digits) {
            if !phone_digits.is_empty() {
                let rows = sqlx::query(
                    "SELECT name FROM contacts \
                     WHERE name IS NOT NULL AND TRIM(name) <> '' \
                       AND phone_number IS NOT NULL \
                       AND REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE( \
                             phone_number, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', '') = ? \
                     ORDER BY updated_at DESC",
                )
                .bind(&phone_digits)
                .fetch_all(&mut *conn)
                .await?;
                for row in rows {
                    let value: Option<String> = row.try_get("name")?;
                    if let Some(valid) = value.as_deref().and_then(valid_contact_name) {
                        name = Some(valid);
                        break;
                    }
                }
            }
        }
    }
    Ok((name, phone))
}

/// Resolve the best stored title for a direct chat's remote id.
///
/// A valid saved contact name always wins (it repairs masked and cached push
/// name titles). Without a valid contact name, a valid existing title is kept
/// and placeholders fall back to the canonical phone or LID label.
async fn resolve_direct_title_with_conn(
    conn: &mut sqlx::SqliteConnection,
    remote_id: &str,
    candidate: &str,
    canonical_hint: Option<&str>,
    account_id: Option<Uuid>,
) -> Result<String, AppError> {
    let canonical = match canonical_hint {
        Some(value) if !value.is_empty() => Some(value.to_owned()),
        _ => {
            sqlx::query_scalar::<_, String>(
                "SELECT canonical_remote_id FROM chat_aliases WHERE remote_id = ? \
                 AND COALESCE(account_id, '') = COALESCE(?, '') \
                 ORDER BY created_at DESC LIMIT 1",
            )
            .bind(remote_id)
            .bind(account_id.map(|id| id.to_string()))
            .fetch_optional(&mut *conn)
            .await?
        }
    };
    let candidate = candidate.trim();
    let canonical_id = canonical.as_deref().unwrap_or(remote_id);
    let (name, _) =
        contact_identity_with_conn(conn, remote_id, Some(canonical_id), account_id).await?;
    if let Some(name) = name {
        return Ok(name);
    }
    if valid_contact_name(candidate).is_some() {
        return Ok(candidate.to_owned());
    }
    if let Some(phone) =
        phone_from_phone_remote(canonical_id).or_else(|| phone_from_phone_remote(remote_id))
    {
        let candidate_digits = search_digits(candidate);
        let phone_digits = search_digits(&phone);
        if candidate.is_empty()
            || candidate == remote_id
            || candidate_digits != phone_digits
            || looks_like_opaque_contact_token(candidate)
        {
            return Ok(phone);
        }
        return Ok(candidate.to_owned());
    }
    if is_lid_remote(remote_id) && is_lid_digits_phone(remote_id, candidate) {
        if let Some(label) = lid_display_label(remote_id) {
            return Ok(label);
        }
    }
    if looks_like_opaque_contact_token(candidate) {
        // Never show an opaque username token as a direct chat title; the
        // client falls back to its neutral phone/conversation label.
        return Ok(String::new());
    }
    Ok(candidate.to_owned())
}

/// Keep a real chat name when a later bridge event only carries a placeholder.
///
/// WhatsApp group events sometimes arrive before the subject is known (empty
/// title), and direct chats fall back to the phone number or a masked number.
/// Either would replace the name in the inbox until the next sync.
fn preserve_known_title(
    incoming: &str,
    existing: Option<&str>,
    remote_id: Option<&str>,
    kind: ChatKind,
) -> String {
    let Some(existing) = existing.map(str::trim).filter(|title| !title.is_empty()) else {
        return incoming.to_owned();
    };
    let remote = remote_id.unwrap_or_default();
    if existing == remote {
        return incoming.to_owned();
    }
    let incoming_trimmed = incoming.trim();
    if incoming_trimmed.is_empty() {
        return existing.to_owned();
    }
    // A real existing name must not be replaced by a masked number, a raw JID
    // or a generic placeholder. Group subjects may legitimately be emoji-only,
    // so for groups only empty/phone/JID/masked values count as placeholders.
    let has_mask = |value: &str| {
        value
            .chars()
            .any(|character| matches!(character, '∙' | '•' | '*' | '●' | '▪' | '…'))
    };
    let (existing_ok, incoming_ok) = if kind == ChatKind::Group {
        (
            !phone_like(existing) && !is_non_person_jid(existing) && !has_mask(existing),
            valid_contact_name(incoming_trimmed).is_some(),
        )
    } else {
        (
            valid_contact_name(existing).is_some(),
            valid_contact_name(incoming_trimmed).is_some(),
        )
    };
    if !incoming_ok && existing_ok {
        return existing.to_owned();
    }
    incoming_trimmed.to_owned()
}

/// WhatsApp keeps one reaction per person. Older rows predate that rule and can
/// hold several emojis from one sender; keep the newest so every client shows a
/// single chip and a count of people rather than a count of taps.
fn normalize_reactions(reactions: Vec<Reaction>) -> Vec<Reaction> {
    let mut positions: HashMap<String, usize> = HashMap::new();
    let mut kept: Vec<Reaction> = Vec::with_capacity(reactions.len());
    for reaction in reactions {
        match positions.get(&reaction.sender_id).copied() {
            Some(index) => {
                if reaction.timestamp >= kept[index].timestamp {
                    kept[index] = reaction;
                }
            }
            None => {
                positions.insert(reaction.sender_id.clone(), kept.len());
                kept.push(reaction);
            }
        }
    }
    kept
}

const MESSAGES_SCHEMA: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        remote_id TEXT,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        avatar_url TEXT,
        last_message_at INTEGER,
        unread_count INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        muted INTEGER NOT NULL DEFAULT 0,
        notification_level TEXT NOT NULL DEFAULT 'all',
        muted_until INTEGER,
        source TEXT NOT NULL DEFAULT 'whatsapp',
        account_id TEXT,
        needs_send INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        labels TEXT NOT NULL DEFAULT '[]',
        draft TEXT,
        snoozed_until INTEGER,
        left_at INTEGER,
        title_custom INTEGER NOT NULL DEFAULT 0,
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
        expires_at INTEGER,
        revealed_at INTEGER,
        ephemeral INTEGER NOT NULL DEFAULT 0,
        voice_note INTEGER NOT NULL DEFAULT 0,
        waveform TEXT,
        transcription TEXT,
        transcription_status TEXT,
        transcription_enc INTEGER NOT NULL DEFAULT 0,
        transcription_language TEXT,
        transcription_error TEXT,
        created_at INTEGER NOT NULL
    )",
    // `media_id` is an addition to the documented schema: the public Message
    // type carries a MediaRef, and `find_message_by_media_id` needs the link.
    "CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        remote_id TEXT,
        client_id TEXT,
        sender_id TEXT,
        sender_name TEXT,
        sender_avatar TEXT,
        direction TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT,
        text_enc INTEGER NOT NULL DEFAULT 0,
        mentions TEXT,
        mentions_enc INTEGER NOT NULL DEFAULT 0,
        timestamp INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0,
        edited_at INTEGER,
        deleted_at INTEGER,
        deleted_reason TEXT,
        hidden_at INTEGER,
        view_once INTEGER NOT NULL DEFAULT 0,
        viewed_at INTEGER,
        reply_to TEXT,
        reactions TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        raw_metadata TEXT,
        raw_metadata_enc INTEGER NOT NULL DEFAULT 0,
        poll_json TEXT,
        poll_enc INTEGER NOT NULL DEFAULT 0,
        thread_id TEXT,
        source TEXT NOT NULL DEFAULT 'whatsapp',
        account_id TEXT,
        revealed_at INTEGER,
        starred INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        media_id TEXT REFERENCES media(id),
        UNIQUE(chat_id, remote_id)
    )",
    "CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY,
        remote_id TEXT UNIQUE,
        name TEXT,
        name_source TEXT,
        saved_name TEXT,
        verified_name TEXT,
        notify_name TEXT,
        nickname TEXT,
        phone_number TEXT,
        avatar_url TEXT,
        updated_at INTEGER NOT NULL
    )",
    // Who is in a group chat. WhatsApp sends this with every group metadata
    // update; it powers `@` suggestions and turns mention tokens into names.
    "CREATE TABLE IF NOT EXISTS chat_participants (
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        remote_id TEXT NOT NULL,
        name TEXT,
        phone_number TEXT,
        admin TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, remote_id)
    )",
    "CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )",
    // Rule conditions/actions are versioned JSON. Encrypted users store the
    // JSON as XChaCha20-Poly1305 ciphertext with the `*_enc` flag set.
    "CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        position INTEGER NOT NULL DEFAULT 0,
        conditions TEXT NOT NULL,
        conditions_enc INTEGER NOT NULL DEFAULT 0,
        actions TEXT NOT NULL,
        actions_enc INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )",
    // One row per (rule, message) that matched. `actions` stores audit
    // descriptions only (ids and labels), never message text.
    "CREATE TABLE IF NOT EXISTS rule_runs (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        matched INTEGER NOT NULL,
        actions TEXT NOT NULL DEFAULT '[]',
        error_code TEXT,
        at INTEGER NOT NULL,
        UNIQUE(rule_id, message_id)
    )",
    // One row per (message, reader): a group read receipt names each
    // participant, and a replay must update that row instead of adding a copy.
    // `read_at` is forward-only (MAX on conflict), `reader_name` is resolved
    // when the receipt arrives and is never cleared by a nameless replay.
    "CREATE TABLE IF NOT EXISTS message_reads (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        reader_remote_id TEXT NOT NULL,
        reader_name TEXT,
        read_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, reader_remote_id)
    )",
    // LID → phone-JID redirects. No FK to `chats` on purpose: the alias names a
    // JID, so it survives a chat delete/recreate and keeps late LID traffic
    // (receipts, reactions, replies) attached to the merged chat.
    "CREATE TABLE IF NOT EXISTS chat_aliases (
        remote_id TEXT NOT NULL,
        canonical_remote_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'whatsapp',
        account_id TEXT,
        created_at INTEGER NOT NULL
    )",
    // Chat rows merged away, so delta sync can tell a client to drop them.
    // A hard delete cannot be represented by `chats.updated_at`; the id is
    // kept here until clients have caught up.
    "CREATE TABLE IF NOT EXISTS chat_deletions (
        chat_id TEXT PRIMARY KEY,
        account_id TEXT,
        deleted_at INTEGER NOT NULL
    )",
    // SMS gateway phone lease metadata (the authoritative token lookup lives
    // in server.db so the phone can authenticate while the vault is locked).
    "CREATE TABLE IF NOT EXISTS sms_devices (
        device_id TEXT PRIMARY KEY,
        token_hash BLOB NOT NULL,
        label TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER,
        revoked_at INTEGER
    )",
    // One row per outgoing SMS queued for the account's phone gateway.
    "CREATE TABLE IF NOT EXISTS sms_commands (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        client_id TEXT,
        \"to\" TEXT NOT NULL,
        body TEXT NOT NULL,
        body_enc INTEGER NOT NULL DEFAULT 0,
        subscription_id INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        provider_id TEXT,
        created_at INTEGER NOT NULL,
        claimed_at INTEGER,
        lease_expires_at INTEGER,
        acked_at INTEGER,
        updated_at INTEGER NOT NULL
    )",
    // Files whose row or message was deleted on purpose. The Drive backup
    // removes a copy only when it finds its id here (or a deleted message): a
    // file that merely vanished, because the database was lost or replaced by
    // an older one, leaves no trace and keeps its copy.
    "CREATE TABLE IF NOT EXISTS media_deletions (
        media_id TEXT PRIMARY KEY,
        deleted_at INTEGER NOT NULL
    )",
];

/// Key in `settings`: when this database file was created (milliseconds).
/// Missing in databases from before the key existed.
pub const DB_CREATED_AT: &str = "db_created_at";

/// Column of `messages` and `media`: keep the row's content out of backups.
pub(crate) const NO_CLOUD_BACKUP: &str = "no_cloud_backup";

/// Triggers, so that every way of deleting (also through a foreign key) leaves
/// its evidence in the same transaction. Created after the column migrations.
const MESSAGES_TRIGGERS: &[&str] = &[
    "CREATE TRIGGER IF NOT EXISTS trg_media_deleted AFTER DELETE ON media BEGIN \
        INSERT OR REPLACE INTO media_deletions (media_id, deleted_at) \
        VALUES (OLD.id, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)); \
     END",
    "CREATE TRIGGER IF NOT EXISTS trg_message_media_deleted AFTER DELETE ON messages \
     WHEN OLD.media_id IS NOT NULL BEGIN \
        INSERT OR REPLACE INTO media_deletions (media_id, deleted_at) \
        VALUES (OLD.media_id, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)); \
     END",
    "CREATE TRIGGER IF NOT EXISTS trg_message_media_replaced AFTER UPDATE OF media_id ON messages \
     WHEN OLD.media_id IS NOT NULL AND OLD.media_id IS NOT NEW.media_id BEGIN \
        INSERT OR REPLACE INTO media_deletions (media_id, deleted_at) \
        VALUES (OLD.media_id, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)); \
     END",
];

/// Indexes are created after [`migrate_messages_schema`] because older
/// databases do not have the `updated_at` column yet.
const MESSAGES_INDEXES: &[&str] = &[
    "CREATE INDEX IF NOT EXISTS idx_messages_chat_timestamp \
        ON messages(chat_id, timestamp DESC)",
    "CREATE INDEX IF NOT EXISTS idx_messages_media_id ON messages(media_id)",
    "CREATE INDEX IF NOT EXISTS idx_messages_chat_updated \
        ON messages(chat_id, updated_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_chat_client_id \
        ON messages(chat_id, client_id) WHERE client_id IS NOT NULL",
    // Inbound SMS dedupe and reconcile lookups match one chat plus a network id.
    "CREATE INDEX IF NOT EXISTS idx_messages_chat_remote_id \
        ON messages(chat_id, remote_id) WHERE remote_id IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_messages_updated ON messages(updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_chats_last_message_at ON chats(last_message_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_chats_updated ON chats(updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_chats_source_account ON chats(source, account_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_account_remote \
        ON chats(COALESCE(account_id, ''), remote_id) WHERE remote_id IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_aliases_account_remote \
        ON chat_aliases(COALESCE(account_id, ''), remote_id)",
    "CREATE INDEX IF NOT EXISTS idx_chat_deletions_deleted ON chat_deletions(deleted_at)",
    "CREATE INDEX IF NOT EXISTS idx_messages_source_account ON messages(source, account_id)",
    "CREATE INDEX IF NOT EXISTS idx_messages_starred ON messages(starred) WHERE starred = 1",
    "CREATE INDEX IF NOT EXISTS idx_media_viewed_at ON media(viewed_at)",
    "CREATE INDEX IF NOT EXISTS idx_contacts_updated ON contacts(updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_rules_position ON rules(position, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_rule_runs_rule_at ON rule_runs(rule_id, at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_rule_runs_message ON rule_runs(message_id)",
    "CREATE INDEX IF NOT EXISTS idx_message_reads_message \
        ON message_reads(message_id, read_at)",
    "CREATE INDEX IF NOT EXISTS idx_sms_commands_device_status \
        ON sms_commands(device_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_sms_commands_message \
        ON sms_commands(message_id)",
];

const MESSAGE_SELECT: &str = "SELECT m.id, m.chat_id, m.client_id, m.remote_id, m.sender_id, m.sender_name, \
    m.sender_avatar, \
    m.direction, m.kind, m.text, m.text_enc, m.mentions, m.mentions_enc, m.timestamp, \
    m.updated_at, m.edited_at, \
    m.deleted_at, m.deleted_reason, m.revealed_at, m.starred, \
    m.pinned_at, m.pinned_until, m.pinned_by, m.view_once, m.viewed_at, \
    m.reply_to, m.hidden_at, m.reactions, m.status, m.raw_metadata, m.raw_metadata_enc, m.poll_json, \
    m.poll_enc, m.thread_id, m.source, m.account_id, m.created_at, m.media_id, \
    md.kind AS media_kind, md.mime_type AS media_mime_type, md.file_name AS media_file_name, \
    md.size_bytes AS media_size_bytes, md.width AS media_width, md.height AS media_height, \
    md.duration_ms AS media_duration_ms, md.thumbnail_available AS media_thumbnail_available, \
    md.view_once AS media_view_once, md.viewed_at AS media_viewed_at, \
    md.expires_at AS media_expires_at, md.revealed_at AS media_revealed_at, \
    md.ephemeral AS media_ephemeral, md.voice_note AS media_voice_note, \
    md.waveform AS media_waveform, \
    md.transcription AS media_transcription, \
    md.transcription_status AS media_transcription_status, \
    md.transcription_enc AS media_transcription_enc, \
    md.transcription_language AS media_transcription_language, \
    md.transcription_error AS media_transcription_error, \
    CASE WHEN m.direction = 'outgoing' AND \
        (SELECT c.kind FROM chats c WHERE c.id = m.chat_id) IN ('group', 'channel') AND \
        (m.status = 'read' OR EXISTS(SELECT 1 FROM message_reads r WHERE r.message_id = m.id)) \
      THEN (SELECT json_group_array(json_object( \
             'remote_id', r.reader_remote_id, 'name', r.reader_name, \
             'read_at', r.read_at)) \
            FROM (SELECT reader_remote_id, reader_name, read_at FROM message_reads \
                   WHERE message_id = m.id ORDER BY read_at ASC LIMIT 100) r) \
      ELSE NULL END AS reads \
    FROM messages m LEFT JOIN media md ON md.id = m.media_id";

const CHAT_COLUMNS: &str = "id, remote_id, title, kind, avatar_url, last_message_at, \
    unread_count, archived, muted, notification_level, muted_until, source, account_id, pinned, \
    labels, draft, snoozed_until, left_at, updated_at";

const SMS_COMMAND_COLUMNS: &str = "id, device_id, chat_id, message_id, client_id, \"to\", \
    body, body_enc, subscription_id, status, error, provider_id, created_at, claimed_at, \
    lease_expires_at, acked_at, updated_at";

/// Longest thumbnail edge in pixels.
const THUMBNAIL_MAX_EDGE: u32 = 512;
const THUMBNAIL_JPEG_QUALITY: u8 = 78;
/// Cached downscaled thumbnail widths the API serves (`512` reuses `.thumb`).
const THUMBNAIL_VARIANT_WIDTHS: [u32; 3] = [128, 256, 1280];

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

/// Atomically write a private (`0600`) file: write a unique `*.tmp.<pid>.<counter>`
/// in the same directory, fsync, then rename. A unique temp name per write
/// keeps concurrent writers from truncating, renaming or deleting each other's
/// staging file; only our own temp is removed on error.
pub fn atomic_write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::ffi::OsString;
    use std::sync::atomic::{AtomicU64, Ordering};
    static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);
    let parent = path.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no parent")
    })?;
    let file_name = path
        .file_name()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no name"))?;
    let nanos = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);

    let mut result = Err(std::io::Error::other("no temporary file attempt made"));
    for _ in 0..4 {
        let sequence = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let mut tmp_name = OsString::from(".");
        tmp_name.push(file_name);
        tmp_name.push(format!(".tmp.{}.{nanos}.{sequence}", std::process::id()));
        let tmp = parent.join(tmp_name);
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = match options.open(&tmp) {
            Ok(file) => file,
            Err(error) => {
                // We did not create this path (for example AlreadyExists due
                // to another writer's collision): never remove it.
                let collided = error.kind() == std::io::ErrorKind::AlreadyExists;
                result = Err(error);
                if collided {
                    continue;
                }
                break;
            }
        };
        let written = (|| -> std::io::Result<()> {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
            }
            file.write_all(bytes)?;
            file.sync_all()?;
            Ok(())
        })();
        drop(file);
        let attempt = written.and_then(|()| std::fs::rename(&tmp, path));
        match attempt {
            Ok(()) => return Ok(()),
            Err(error) => {
                // Only our own created temp (from this iteration) is removed.
                let _ = std::fs::remove_file(&tmp);
                result = Err(error);
                break;
            }
        }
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

/// Encrypt every legacy plaintext `*_enc = 0` column row in one user's
/// `messages.db`. Idempotent: rows already flagged 1 are untouched.
pub(crate) async fn encrypt_legacy_plaintext_rows(
    pool: &SqlitePool,
    username: &str,
    key: &UserKey,
) -> Result<usize, AppError> {
    let specs: &[(&str, &str, &str, &str)] = &[
        ("messages", "text", "text_enc", "message.text"),
        ("messages", "mentions", "mentions_enc", "message.mentions"),
        (
            "messages",
            "raw_metadata",
            "raw_metadata_enc",
            "message.raw_metadata",
        ),
        ("messages", "poll_json", "poll_enc", "message.poll"),
        (
            "media",
            "transcription",
            "transcription_enc",
            "media.transcription",
        ),
        ("rules", "conditions", "conditions_enc", "rule.conditions"),
        ("rules", "actions", "actions_enc", "rule.actions"),
        ("sms_commands", "body", "body_enc", "sms_command.body"),
    ];
    let mut changed = 0usize;
    for (table, value_col, flag_col, field) in specs {
        let sql = format!(
            "SELECT id, {value_col} FROM {table} WHERE {value_col} IS NOT NULL AND {flag_col} = 0"
        );
        let rows = sqlx::query(&sql).fetch_all(pool).await?;
        for row in rows {
            let id: String = row.try_get("id")?;
            let Some(value): Option<String> = row.try_get(value_col)? else {
                continue;
            };
            let aad = crypto::aad(username, field, &id);
            let sealed = crypto::encrypt_field(key, &aad, &value);
            let update = format!(
                "UPDATE {table} SET {value_col} = ?, {flag_col} = 1 \
                 WHERE id = ? AND {flag_col} = 0 AND {value_col} = ?"
            );
            let result = sqlx::query(&update)
                .bind(&sealed)
                .bind(&id)
                .bind(&value)
                .execute(pool)
                .await?;
            changed += usize::try_from(result.rows_affected()).unwrap_or(0);
        }
    }
    Ok(changed)
}

fn file_starts_with_media_magic(path: &Path) -> std::io::Result<bool> {
    use std::io::Read as _;
    let mut file = std::fs::File::open(path)?;
    let mut head = [0_u8; 7];
    let mut read = 0usize;
    while read < head.len() {
        let count = file.read(&mut head[read..])?;
        if count == 0 {
            break;
        }
        read += count;
    }
    Ok(read == head.len() && &head == crypto::MEDIA_MAGIC)
}

fn encrypt_legacy_media_file(
    path: &Path,
    field: &str,
    record: &str,
    username: &str,
    key: &UserKey,
) -> Result<bool, AppError> {
    if file_starts_with_media_magic(path)? {
        return Ok(false);
    }
    let bytes = std::fs::read(path)?;
    let aad = crypto::aad(username, field, record);
    let stored = crypto::encrypt_file(key, &aad, &bytes);
    atomic_write_private(path, &stored)?;
    Ok(true)
}

fn media_file_parts(name: &str) -> Option<(&'static str, String)> {
    if let Some(stem) = name.strip_suffix(".thumb") {
        if Uuid::parse_str(stem).is_ok() {
            return Some(("media.thumbnail", stem.to_owned()));
        }
    }
    if let Some((stem, width)) = name.split_once(".thumb.w") {
        if Uuid::parse_str(stem).is_ok()
            && !width.is_empty()
            && width.chars().all(|c| c.is_ascii_digit())
        {
            return Some(("media.thumbnail", format!("{stem}.w{width}")));
        }
    }
    if Uuid::parse_str(name).is_ok() {
        return Some(("media", name.to_owned()));
    }
    None
}

/// Encrypt all raw media/thumbnail files for a user. Idempotent.
fn encrypt_legacy_media_files(
    paths: &UserPaths,
    username: &str,
    key: &UserKey,
) -> Result<u64, AppError> {
    let mut changed = 0_u64;
    let entries = match std::fs::read_dir(paths.media_dir()) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error.into()),
    };
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some((field, record)) = media_file_parts(name) else {
            continue;
        };
        if encrypt_legacy_media_file(&entry.path(), field, &record, username, key)? {
            changed += 1;
        }
    }
    Ok(changed)
}

/// Encrypt raw WhatsApp and bridge-account credential files for a user.
/// Account sources are required to reconstruct each file's AAD.
fn encrypt_legacy_credential_files(
    paths: &UserPaths,
    username: &str,
    user_id: Uuid,
    key: &UserKey,
    account_sources: &HashMap<Uuid, Source>,
) -> Result<u64, AppError> {
    let mut changed = 0_u64;
    let whatsapp = paths.whatsapp_creds();
    if whatsapp.exists() {
        let bytes = std::fs::read(&whatsapp)?;
        if !bytes.starts_with(crypto::MEDIA_MAGIC) {
            let aad = crypto::aad(username, "whatsapp.creds", &user_id.to_string());
            let stored = crypto::encrypt_file(key, &aad, &bytes);
            atomic_write_private(&whatsapp, &stored)?;
            changed += 1;
        }
    }
    let accounts = paths.accounts_dir();
    let entries = match std::fs::read_dir(&accounts) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(changed),
        Err(error) => return Err(error.into()),
    };
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Ok(account_id) = Uuid::parse_str(&name) else {
            continue;
        };
        let path = paths.account_credentials(&account_id);
        if !path.exists() {
            continue;
        }
        let bytes = std::fs::read(&path)?;
        if bytes.starts_with(crypto::MEDIA_MAGIC) {
            continue;
        }
        let Some(source) = account_sources.get(&account_id) else {
            return Err(AppError::internal(format_args!(
                "cannot migrate credentials for account {account_id}: source is unknown"
            )));
        };
        let aad = crypto::aad(
            username,
            &format!("account.credentials.{}", source.as_str()),
            &account_id.to_string(),
        );
        let stored = crypto::encrypt_file(key, &aad, &bytes);
        atomic_write_private(&path, &stored)?;
        changed += 1;
    }
    Ok(changed)
}

/// One-time/idempotent migration of a legacy plain user's on-disk data to a
/// caller-held DEK: encrypts all plaintext `messages.db` fields, raw media and
/// thumbnails, and credential files. Does not write the vault.
pub async fn migrate_legacy_plaintext_storage(
    data_dir: &Path,
    username: &str,
    user_id: Uuid,
    key: &UserKey,
    account_sources: &HashMap<Uuid, Source>,
) -> Result<(usize, u64), AppError> {
    let paths = UserPaths::new(data_dir, username)
        .map_err(|error| AppError::internal(format_args!("invalid username: {error}")))?;
    paths.ensure()?;
    let mut rows = 0usize;
    if paths.messages_db().exists() {
        let pool = open_messages_pool(&paths.messages_db()).await?;
        rows = encrypt_legacy_plaintext_rows(&pool, username, key).await?;
        sqlx::query(
            "INSERT INTO settings (key, value) VALUES ('encryption_migrated_v1', '1') \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .execute(&pool)
        .await?;
        pool.close().await;
    }
    let mut files = encrypt_legacy_media_files(&paths, username, key)?;
    files += encrypt_legacy_credential_files(&paths, username, user_id, key, account_sources)?;
    Ok((rows, files))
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
    pub fn avatar_dir(&self) -> PathBuf {
        self.root.join("avatars")
    }

    #[must_use]
    pub fn avatar_file(&self, chat_id: &str) -> Option<PathBuf> {
        Uuid::parse_str(chat_id)
            .ok()
            .map(|_| self.avatar_dir().join(format!("{chat_id}.jpg")))
    }

    /// Marks that WhatsApp has no picture for this chat, so the bridge is not
    /// asked again on every scroll.
    #[must_use]
    pub fn avatar_missing_file(&self, chat_id: &str) -> Option<PathBuf> {
        Uuid::parse_str(chat_id)
            .ok()
            .map(|_| self.avatar_dir().join(format!("{chat_id}.none")))
    }

    /// A group participant's photo. Sender ids are WhatsApp JIDs, not UUIDs,
    /// so the filename keeps only characters that cannot escape the avatar
    /// directory.
    #[must_use]
    pub fn sender_avatar_file(&self, remote_id: &str) -> Option<PathBuf> {
        Self::sender_avatar_key(remote_id)
            .map(|key| self.avatar_dir().join(format!("sender-{key}.jpg")))
    }

    /// Cached downscaled chat avatar (`s` is validated to 64/128/256).
    #[must_use]
    pub fn avatar_variant_file(&self, chat_id: &str, size: u32) -> Option<PathBuf> {
        Uuid::parse_str(chat_id)
            .ok()
            .map(|_| self.avatar_dir().join(format!("{chat_id}.s{size}.jpg")))
    }

    /// Optional short cache lifetime for a transient chat avatar (seconds).
    #[must_use]
    pub fn avatar_ttl_file(&self, chat_id: &str) -> Option<PathBuf> {
        Uuid::parse_str(chat_id)
            .ok()
            .map(|_| self.avatar_dir().join(format!("{chat_id}.ttl")))
    }

    /// Durable tombstone recording that a live event explicitly removed this
    /// chat's photo, so a stale historical snapshot cannot resurrect it.
    #[must_use]
    pub fn avatar_removed_file(&self, chat_id: &str) -> Option<PathBuf> {
        Uuid::parse_str(chat_id)
            .ok()
            .map(|_| self.avatar_dir().join(format!("{chat_id}.removed")))
    }

    /// Optional short cache lifetime for a transient sender avatar (seconds).
    #[must_use]
    pub fn sender_avatar_ttl_file(&self, remote_id: &str) -> Option<PathBuf> {
        Self::sender_avatar_key(remote_id)
            .map(|key| self.avatar_dir().join(format!("sender-{key}.ttl")))
    }

    /// Cached downscaled group-sender avatar (`s` is validated to 64/128/256).
    #[must_use]
    pub fn sender_avatar_variant_file(&self, remote_id: &str, size: u32) -> Option<PathBuf> {
        Self::sender_avatar_key(remote_id)
            .map(|key| self.avatar_dir().join(format!("sender-{key}.s{size}.jpg")))
    }

    #[must_use]
    pub fn sender_avatar_missing_file(&self, remote_id: &str) -> Option<PathBuf> {
        Self::sender_avatar_key(remote_id)
            .map(|key| self.avatar_dir().join(format!("sender-{key}.none")))
    }

    /// Durable tombstone recording that the bridge explicitly removed a
    /// sender's photo, so stale stored message URLs or historical fallbacks
    /// cannot resurrect it across marker expiry or reconnect.
    #[must_use]
    pub fn sender_avatar_removed_file(&self, remote_id: &str) -> Option<PathBuf> {
        Self::sender_avatar_key(remote_id)
            .map(|key| self.avatar_dir().join(format!("sender-{key}.removed")))
    }

    /// Full-size photo of an opened chat avatar (`?size=full`).
    #[must_use]
    pub fn avatar_full_file(&self, chat_id: &str) -> Option<PathBuf> {
        Uuid::parse_str(chat_id)
            .ok()
            .map(|_| self.avatar_dir().join(format!("{chat_id}.full")))
    }

    /// Full-size photo of an opened sender avatar (`?size=full`).
    #[must_use]
    pub fn sender_avatar_full_file(&self, remote_id: &str) -> Option<PathBuf> {
        Self::sender_avatar_key(remote_id)
            .map(|key| self.avatar_dir().join(format!("sender-{key}.full")))
    }

    fn sender_avatar_key(remote_id: &str) -> Option<String> {
        let filtered: String = remote_id
            .chars()
            .map(|character| {
                if character.is_ascii_alphanumeric()
                    || character == '-'
                    || character == '.'
                    || character == '_'
                {
                    character
                } else {
                    '_'
                }
            })
            .take(120)
            .collect();
        (!filtered.is_empty()).then_some(filtered)
    }

    #[must_use]
    pub fn whatsapp_dir(&self) -> PathBuf {
        self.root.join("whatsapp")
    }

    #[must_use]
    pub fn accounts_dir(&self) -> PathBuf {
        self.root.join("accounts")
    }

    /// Per-account credentials live in `accounts/<account_id>/credentials.enc`.
    #[must_use]
    pub fn account_credentials(&self, account_id: &Uuid) -> PathBuf {
        self.accounts_dir()
            .join(account_id.to_string())
            .join("credentials.enc")
    }

    pub fn ensure_account_dir(&self, account_id: &Uuid) -> Result<(), AppError> {
        create_dir_private(&self.accounts_dir().join(account_id.to_string()))?;
        Ok(())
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

    /// Path for a cached thumbnail variant (`w` is validated by the API to one
    /// of 128/256/512/1280; 512 reuses the base `.thumb` file).
    #[must_use]
    pub fn media_thumbnail_variant_file(&self, media_id: &str, width: u32) -> Option<PathBuf> {
        let stem = self.media_file(media_id)?;
        let mut name = stem.file_name()?.to_os_string();
        name.push(format!(".thumb.w{width}"));
        Some(self.media_dir().join(name))
    }

    #[must_use]
    pub fn whatsapp_creds(&self) -> PathBuf {
        self.whatsapp_dir().join("creds.enc")
    }

    /// Create the user root, media, whatsapp, and accounts directories with `0700`.
    pub fn ensure(&self) -> Result<(), AppError> {
        create_dir_private(&self.root)?;
        create_dir_private(&self.media_dir())?;
        create_dir_private(&self.whatsapp_dir())?;
        create_dir_private(&self.accounts_dir())?;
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
    /// One open lock per user id. [`StorageManager::open`] is check-then-act
    /// (read the cache, migrate the SQLite file, insert), so two callers for
    /// the same user — a retried unlock, the search prefetch, the scheduler —
    /// would migrate the same file at once and the loser would fail with
    /// `duplicate column name`. Locking per user id keeps different users
    /// opening in parallel. Entries are never removed; the map is bounded by
    /// the number of users on the instance.
    opening: Mutex<HashMap<Uuid, Arc<Mutex<()>>>>,
    /// Gets files that are kept only on the user's Google Drive.
    remote: std::sync::OnceLock<Arc<Fetcher>>,
}

impl StorageManager {
    #[must_use]
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            cache: RwLock::new(HashMap::new()),
            opening: Mutex::new(HashMap::new()),
            remote: std::sync::OnceLock::new(),
        }
    }

    /// Call once, before any storage is opened.
    pub fn set_remote(&self, remote: Arc<Fetcher>) {
        let _ = self.remote.set(remote);
    }

    /// The open lock for `user_id`, creating it on first use. The map lock is
    /// held only for the lookup so unrelated users never wait on each other.
    async fn open_lock(&self, user_id: Uuid) -> Arc<Mutex<()>> {
        self.opening
            .lock()
            .await
            .entry(user_id)
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    #[must_use]
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// Open a user's storage, reusing a cached handle when possible.
    ///
    /// Every account is encrypted and requires an unlocked [`UserKey`];
    /// without one this fails with `423 Locked` even if a stale handle is
    /// cached.
    pub async fn open(
        &self,
        user: &User,
        key: Option<UserKey>,
    ) -> Result<Arc<UserStorage>, AppError> {
        let Some(key) = key else {
            return Err(AppError::locked("storage is locked"));
        };
        if let Some(existing) = self.cache.read().await.get(&user.id).cloned() {
            return Ok(existing);
        }

        // Serialise opening for this user only. A concurrent caller may be
        // migrating the same file right now; waiting here means the second one
        // gets the finished handle instead of re-running `ALTER TABLE`.
        #[cfg(test)]
        test_hooks::wait(&user.username).await;
        let lock = self.open_lock(user.id).await;
        let _open_guard = lock.lock().await;
        if let Some(existing) = self.cache.read().await.get(&user.id).cloned() {
            return Ok(existing);
        }

        let storage = match UserStorage::open(user, key.clone(), &self.data_dir).await {
            Ok(storage) => storage,
            // Opening runs schema migrations on the user's SQLite file. Under
            // heavy parallel load SQLite can briefly report a busy/locked
            // database; one short retry is safe because opening is idempotent.
            Err(error) if error.status() == axum::http::StatusCode::INTERNAL_SERVER_ERROR => {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                UserStorage::open(user, key, &self.data_dir).await?
            }
            Err(error) => return Err(error),
        };
        let storage = Arc::new(UserStorage {
            remote: self.remote.get().cloned(),
            ..storage
        });

        let mut cache = self.cache.write().await;
        if let Some(existing) = cache.get(&user.id) {
            return Ok(existing.clone());
        }
        cache.insert(user.id, storage.clone());
        Ok(storage)
    }

    /// Drop the cached handle after lock/logout. The last clone dropping
    /// zeroizes the key and closes the pool.
    ///
    /// This is the same check-then-act as [`Self::open`]: an opening caller
    /// inserts after its migration, so removing the entry without the open lock
    /// could leave a freshly opened handle (with its key) cached after the
    /// logout that meant to drop it. Same lock order as `open` — per-user lock
    /// first, then the cache — so the two cannot deadlock.
    pub async fn invalidate(&self, user_id: Uuid) {
        let lock = self.open_lock(user_id).await;
        let _guard = lock.lock().await;
        self.cache.write().await.remove(&user_id);
    }

    pub async fn clear(&self) {
        self.cache.write().await.clear();
    }

    /// Close a user's database and keep it closed while the returned guard
    /// lives, so that its files can be replaced. Waits for running requests;
    /// `None` when some do not finish within `patience`.
    pub(crate) async fn close_for(
        &self,
        user_id: Uuid,
        patience: std::time::Duration,
    ) -> Option<tokio::sync::OwnedMutexGuard<()>> {
        let guard = self.open_lock(user_id).await.lock_owned().await;
        let Some(storage) = self.cache.write().await.remove(&user_id) else {
            return Some(guard);
        };
        let deadline = tokio::time::Instant::now() + patience;
        while Arc::strong_count(&storage) > 1 {
            if tokio::time::Instant::now() >= deadline {
                // Still the right handle for everybody.
                self.cache.write().await.insert(user_id, storage);
                return None;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        storage.pool.close().await;
        Some(guard)
    }
}

/// Test-only hooks for the open race.
///
/// [`StorageManager::open`] is check-then-act, so the race lives between the
/// cache read and the migration. The gate lets a test make that race happen on
/// *every* run instead of occasionally: the next two openers of a gated
/// username park until both are past the cache check. The counter records how
/// many times a database was actually opened (and therefore migrated), which is
/// what "runs exactly once" means. Nothing here is compiled into a real build.
#[cfg(test)]
mod test_hooks {
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    use tokio::sync::Barrier;

    static GATE: Mutex<Option<(&'static str, Arc<Barrier>)>> = Mutex::new(None);
    static CHAT_UPSERT_GATE: Mutex<Option<(&'static str, Arc<Barrier>)>> = Mutex::new(None);
    static OPENS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

    /// Make the next two `open` calls for `username` meet.
    pub(super) fn arm(username: &'static str) {
        *GATE.lock().expect("open gate") = Some((username, Arc::new(Barrier::new(2))));
    }

    pub(super) fn disarm() {
        *GATE.lock().expect("open gate") = None;
    }

    /// Wait for the other opener when `username` is gated.
    pub(super) async fn wait(username: &str) {
        let barrier = {
            let gate = GATE.lock().expect("open gate");
            match gate.as_ref() {
                Some((armed, barrier)) if *armed == username => Arc::clone(barrier),
                _ => return,
            }
        };
        barrier.wait().await;
    }

    /// Make the next two `upsert_chat` calls for `remote_id` meet after their
    /// SELECT and before their INSERT, so both take the check-then-act race.
    pub(super) fn arm_chat_upsert(remote_id: &'static str) {
        *CHAT_UPSERT_GATE.lock().expect("chat upsert gate") =
            Some((remote_id, Arc::new(Barrier::new(2))));
    }

    pub(super) fn disarm_chat_upsert() {
        *CHAT_UPSERT_GATE.lock().expect("chat upsert gate") = None;
    }

    pub(super) async fn wait_chat_upsert(remote_id: Option<&str>) {
        let Some(remote_id) = remote_id else {
            return;
        };
        let barrier = {
            let gate = CHAT_UPSERT_GATE.lock().expect("chat upsert gate");
            match gate.as_ref() {
                Some((armed, barrier)) if *armed == remote_id => Arc::clone(barrier),
                _ => return,
            }
        };
        barrier.wait().await;
    }

    /// Record one attempt at opening (and migrating) `path`.
    pub(super) fn note_open(path: &Path) {
        OPENS.lock().expect("open counter").push(path.to_path_buf());
    }

    /// How many times `path` was opened in this test process.
    pub(super) fn opens(path: &Path) -> usize {
        OPENS
            .lock()
            .expect("open counter")
            .iter()
            .filter(|seen| seen.as_path() == path)
            .count()
    }
}

/* ------------------------------------------------------------------------- */
/* Per-user storage                                                          */
/* ------------------------------------------------------------------------- */

/// Combined visibility flags of the messages referencing one media row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MediaMessageState {
    pub view_once: bool,
    pub deleted_or_hidden: bool,
    pub chat_left: bool,
}

/// One message that should have media bytes but has no `media_id`: the input
/// to the bridge's media backfill.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MissingMediaMessage {
    pub chat_remote_id: String,
    pub message_remote_id: String,
    pub kind: String,
    /// Milliseconds since the epoch, as stored in `messages.timestamp`.
    pub timestamp: i64,
    pub from_me: bool,
}

/// Whether a media file may be copied to the user's Google Drive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaBackupVerdict {
    /// Belongs to an ordinary message.
    Allowed,
    /// View-once, expiring or disappearing content.
    Never,
    /// Every message that showed it was deleted.
    Deleted,
    /// No message uses it: a draft, a scheduled attachment, or a leftover.
    Unreferenced,
    /// The message could not be read, so nothing may be concluded.
    Unknown,
}

#[derive(Debug, Clone)]
pub struct MediaBackupItem {
    pub id: Uuid,
    pub size: i64,
    pub sha256: Option<String>,
    /// Time of the newest message that shows the file.
    pub sort_at: i64,
    pub verdict: MediaBackupVerdict,
}

#[derive(Debug, Default)]
pub struct MediaBackupInventory {
    pub items: HashMap<Uuid, MediaBackupItem>,
    /// Files that were deleted on purpose, or whose message was. An id may also
    /// be in `items`: then something else still uses the file.
    pub deleted: HashSet<Uuid>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaBackupReadError {
    Missing,
    Unreadable,
    Corrupt,
}

/// An open per-user `messages.db` plus its media directory.
/// One prepared historical message for the single-transaction batch import.
#[derive(Debug, Clone)]
pub struct HistoryMessageInsert {
    pub message: NewMessage,
    pub mentions: Vec<MentionRef>,
}

/// What a historical batch actually wrote, so the API layer can index rules
/// and broadcast one update per affected chat instead of per message.
#[derive(Debug, Default)]
pub struct HistoryImportOutcome {
    pub inserted: Vec<Uuid>,
    pub duplicates: usize,
    pub media_upgrades: Vec<Uuid>,
    pub failed: usize,
    /// Generic placeholder system rows skipped without storing.
    pub filtered: usize,
    /// Existing rows whose empty/placeholder sender fields were filled from a
    /// fuller replay event.
    pub sender_backfills: Vec<Uuid>,
}

/// Counts from the idempotent contact/title/sender-name repair run on open.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ContactNameBackfillReport {
    pub dropped_non_person: usize,
    pub merged_lid_duplicates: usize,
    pub cleared_names: usize,
    pub refreshed_messages: usize,
    pub renamed_chats: usize,
}

impl ContactNameBackfillReport {
    #[must_use]
    pub fn changed(&self) -> usize {
        self.dropped_non_person
            + self.merged_lid_duplicates
            + self.cleared_names
            + self.refreshed_messages
            + self.renamed_chats
    }
}

struct ContactBackfillRecord {
    id: String,
    remote_id: Option<String>,
    name: Option<String>,
    name_source: Option<String>,
    saved_name: Option<String>,
    verified_name: Option<String>,
    notify_name: Option<String>,
    nickname: Option<String>,
    phone_number: Option<String>,
    avatar_url: Option<String>,
    original_name: Option<String>,
    original_name_source: Option<String>,
    original_saved_name: Option<String>,
    original_verified_name: Option<String>,
    original_notify_name: Option<String>,
    original_nickname: Option<String>,
    original_phone: Option<String>,
    original_avatar: Option<String>,
    inserted: bool,
}

impl ContactBackfillRecord {
    fn changed(&self) -> bool {
        self.inserted
            || self.name != self.original_name
            || self.name_source != self.original_name_source
            || self.saved_name != self.original_saved_name
            || self.verified_name != self.original_verified_name
            || self.notify_name != self.original_notify_name
            || self.nickname != self.original_nickname
            || self.phone_number != self.original_phone
            || self.avatar_url != self.original_avatar
    }
}

/// Priority of a stored contact name source: saved > verified > notify >
/// legacy (NULL source, e.g. rows from older releases).
fn contact_name_source_priority(source: Option<&str>) -> u8 {
    match source {
        Some("saved") => 4,
        Some("verified") => 3,
        Some("notify") => 2,
        Some(_) => 2,
        None => 1,
    }
}

fn canonical_name_source(source: Option<&str>) -> Option<&'static str> {
    match source {
        Some("saved") => Some("saved"),
        Some("verified") => Some("verified"),
        Some("notify") | Some(_) => Some("notify"),
        None => None,
    }
}

fn clean_contact_name(value: Option<&str>) -> Option<String> {
    value.and_then(valid_contact_name)
}

/// Build source buckets from existing columns + legacy `name`/`name_source`.
/// A valid legacy display with source NULL stays in `legacy` (priority 1) so a
/// new push/verified/saved name can upgrade it.
fn existing_contact_name_buckets(
    name: Option<&str>,
    source: Option<&str>,
    saved_name: Option<&str>,
    verified_name: Option<&str>,
    notify_name: Option<&str>,
) -> (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
) {
    let mut saved = clean_contact_name(saved_name);
    let mut verified = clean_contact_name(verified_name);
    let mut notify = clean_contact_name(notify_name);
    let mut legacy = None;
    if let Some(valid) = clean_contact_name(name) {
        match canonical_name_source(source) {
            Some("saved") => {
                saved.get_or_insert(valid);
            }
            Some("verified") => {
                verified.get_or_insert(valid);
            }
            Some("notify") => {
                notify.get_or_insert(valid);
            }
            _ => legacy = Some(valid),
        };
    }
    (saved, verified, notify, legacy)
}

/// Best display from source buckets, returning (name, source, priority).
fn resolve_display_name(
    saved: Option<&String>,
    verified: Option<&String>,
    notify: Option<&String>,
    legacy: Option<&String>,
) -> (Option<String>, Option<&'static str>, u8) {
    if let Some(name) = saved {
        (Some(name.clone()), Some("saved"), 4)
    } else if let Some(name) = verified {
        (Some(name.clone()), Some("verified"), 3)
    } else if let Some(name) = notify {
        (Some(name.clone()), Some("notify"), 2)
    } else if let Some(name) = legacy {
        (Some(name.clone()), None, 1)
    } else {
        (None, None, 0)
    }
}

/// Aliases known for one contact id from `chat_aliases` (both directions).
fn contact_aliases_for(contact_id: &str, aliases: &HashMap<String, String>) -> Vec<String> {
    let mut ids = Vec::new();
    for (alias, canonical) in aliases {
        let twin = if canonical == contact_id {
            Some(alias.as_str())
        } else if alias == contact_id {
            Some(canonical.as_str())
        } else {
            None
        };
        if let Some(twin) = twin {
            if twin != contact_id && !ids.iter().any(|id| id == twin) {
                ids.push(twin.to_owned());
            }
        }
    }
    ids.sort();
    ids
}

/// Keep a contact's direct chat title and stored sender names in step with the
/// best known name. `refresh_all` overwrites valid push-name sender labels too
/// (saved/verified names win); otherwise only placeholders are repaired. A
/// user-custom chat title (`title_custom=1`) is never touched.
async fn apply_contact_name_to_chat_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    remote_id: &str,
    name: &str,
    refresh_all: bool,
    now: i64,
) -> Result<(Vec<Uuid>, Vec<Uuid>), AppError> {
    let mut sender_ids = vec![remote_id.to_owned()];
    let canonical = sqlx::query_scalar::<_, String>(
        "SELECT canonical_remote_id FROM chat_aliases WHERE remote_id = ? \
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(remote_id)
    .fetch_optional(&mut **tx)
    .await?;
    let canonical_id = canonical.as_deref().unwrap_or(remote_id);
    if !sender_ids.iter().any(|id| id == canonical_id) {
        sender_ids.push(canonical_id.to_owned());
    }
    let alias_rows = sqlx::query_scalar::<_, String>(
        "SELECT remote_id FROM chat_aliases \
         WHERE canonical_remote_id = ? OR remote_id = ?",
    )
    .bind(canonical_id)
    .bind(canonical_id)
    .fetch_all(&mut **tx)
    .await?;
    for alias in alias_rows {
        if !sender_ids.contains(&alias) {
            sender_ids.push(alias);
        }
    }
    sender_ids.retain(|id| !id.is_empty());

    let mut renamed_chats = Vec::new();
    let chat_rows = sqlx::query(
        "SELECT id, title, title_custom FROM chats WHERE kind = 'direct' AND ( \
           remote_id = ? OR remote_id = ? OR remote_id IN ( \
             SELECT remote_id FROM chat_aliases WHERE canonical_remote_id = ? \
           ) \
         )",
    )
    .bind(remote_id)
    .bind(canonical_id)
    .bind(canonical_id)
    .fetch_all(&mut **tx)
    .await?;
    for row in chat_rows {
        let id_str: String = row.try_get("id")?;
        let title: String = row.try_get("title")?;
        let title_custom: i64 = row.try_get("title_custom").unwrap_or(0);
        if title_custom != 0 || title == name {
            continue;
        }
        sqlx::query("UPDATE chats SET title = ?, updated_at = ? WHERE id = ?")
            .bind(name)
            .bind(now)
            .bind(&id_str)
            .execute(&mut **tx)
            .await?;
        let id = Uuid::parse_str(&id_str)
            .map_err(|error| AppError::internal(format_args!("invalid chat id: {error}")))?;
        if !renamed_chats.contains(&id) {
            renamed_chats.push(id);
        }
    }

    let mut refreshed_messages = Vec::new();
    for sender_id in &sender_ids {
        let rows = sqlx::query("SELECT id, sender_name FROM messages WHERE sender_id = ?")
            .bind(sender_id)
            .fetch_all(&mut **tx)
            .await?;
        for row in rows {
            let id_str: String = row.try_get("id")?;
            let sender_name: Option<String> = row.try_get("sender_name")?;
            let should_refresh = if refresh_all {
                sender_name.as_deref() != Some(name)
            } else {
                sender_name.as_deref().is_some_and(is_placeholder_name)
            };
            if !should_refresh {
                continue;
            }
            sqlx::query("UPDATE messages SET sender_name = ?, updated_at = ? WHERE id = ?")
                .bind(name)
                .bind(now)
                .bind(&id_str)
                .execute(&mut **tx)
                .await?;
            let id = Uuid::parse_str(&id_str)
                .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
            if !refreshed_messages.contains(&id) {
                refreshed_messages.push(id);
            }
        }
    }
    Ok((renamed_chats, refreshed_messages))
}

/// Fill missing/empty/placeholder sender names on a chat's existing messages
/// from valid `chat_participants` rows for the same chat and sender. Emoji-only
/// participant names are valid here. Existing valid sender names are never
/// replaced; higher-priority contact repair runs separately. Returns the
/// message ids that changed so callers can reindex/broadcast them.
async fn backfill_chat_sender_names_from_participants_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    chat_id: &str,
    now: i64,
) -> Result<Vec<Uuid>, AppError> {
    let rows = sqlx::query(
        "SELECT m.id, m.sender_id, m.sender_name, p.name AS participant_name          FROM messages m          JOIN chat_participants p            ON p.chat_id = m.chat_id AND p.remote_id = m.sender_id          WHERE m.chat_id = ?            AND p.name IS NOT NULL AND TRIM(p.name) <> ''",
    )
    .bind(chat_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut changed = Vec::new();
    for row in rows {
        let id: String = row.try_get("id")?;
        let sender_id: Option<String> = row.try_get("sender_id")?;
        let sender_name: Option<String> = row.try_get("sender_name")?;
        let participant_name: Option<String> = row.try_get("participant_name")?;
        let Some(sender_id) = sender_id else {
            continue;
        };
        if sender_id.trim().is_empty() || is_non_person_jid(&sender_id) {
            continue;
        }
        if sender_name
            .as_deref()
            .and_then(valid_contact_name)
            .is_some()
        {
            continue;
        }
        let Some(name) = participant_name.as_deref().and_then(valid_contact_name) else {
            continue;
        };
        sqlx::query("UPDATE messages SET sender_name = ?, updated_at = ? WHERE id = ?")
            .bind(&name)
            .bind(now)
            .bind(&id)
            .execute(&mut **tx)
            .await?;
        let message_id = Uuid::parse_str(&id)
            .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
        if !changed.contains(&message_id) {
            changed.push(message_id);
        }
    }
    Ok(changed)
}

pub struct UserStorage {
    pub user_id: Uuid,
    pub username: String,
    key: UserKey,
    pool: SqlitePool,
    media_dir: PathBuf,
    paths: UserPaths,
    remote: Option<Arc<Fetcher>>,
    /// Per-message locks that serialize poll read-modify-write updates.
    /// Votes, bridge updates and replayed poll echoes all rewrite the same
    /// `messages.poll_json`; without a lock two concurrent readers can each
    /// merge into their stale snapshot and the later write loses the other.
    poll_locks: Mutex<HashMap<Uuid, Arc<Mutex<()>>>>,
    /// Bounded per-chat index of Media-tab candidates and counts. Media tab
    /// pages/filters/reopens used to decrypt the whole chat on every request;
    /// the index is cleared whenever a message/media mutation can change it.
    chat_media_cache: std::sync::Mutex<ChatMediaCache>,
    /// Short-lived SMS number -> saved contact name. Every inbound SMS asks
    /// for it, and the contacts match is a full scan of the table, so cache it
    /// briefly instead of rescanning per message. Entries expire so a renamed
    /// or newly saved contact appears without a restart.
    sms_contact_cache: std::sync::Mutex<HashMap<String, (i64, Option<String>)>>,
}

/// How long an SMS contact-name lookup is reused.
const SMS_CONTACT_CACHE_TTL_MS: i64 = 60_000;

/// How many chats keep a decoded Media-tab index before the least-recently-used
/// entry is evicted. Bounds memory on long-lived multi-chat accounts.
const CHAT_MEDIA_CACHE_CHATS: usize = 8;

struct ChatMediaSnapshot {
    counts: ChatMediaCounts,
    candidates: Vec<(ChatMediaItem, i64, u32)>,
}

struct CachedChatMedia {
    last_used: u64,
    snapshot: Arc<ChatMediaSnapshot>,
}

struct ChatMediaCache {
    generation: u64,
    tick: u64,
    entries: HashMap<Uuid, CachedChatMedia>,
}

impl std::fmt::Debug for UserStorage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UserStorage")
            .field("user_id", &self.user_id)
            .field("username", &self.username)
            .field("key", &self.key)
            .finish_non_exhaustive()
    }
}

/// Why an avatar lookup was cached as missing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AvatarMissKind {
    /// Network/bridge/download failure or an expired URL: retry soon.
    Transient,
    /// The bridge answered explicitly that this chat/person has no avatar.
    NoAvatar,
}

/// Freshness of a cached sender avatar. Stale bytes are still valid for
/// stale-while-revalidate serving until the longer sender cache TTL expires.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SenderAvatarFreshness {
    Fresh,
    Stale,
}

/// Normal lifetime of cached chat avatar bytes (a week).
const AVATAR_CACHE_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// Sender avatars use stale-while-revalidate: they are fresh for a week, then
/// still served from disk (while a background refresh runs) for up to thirty
/// days before a synchronous bridge/CDN lookup is required again.
const SENDER_AVATAR_FRESH_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const SENDER_AVATAR_CACHE_TTL: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// Short window for transient avatar failures, so a reconnect or a recovered
/// CDN link brings the photo back without hammering the bridge meanwhile.
pub const AVATAR_TRANSIENT_MISS_TTL: Duration = Duration::from_secs(90);
/// Longer window for a bridge's explicit "no avatar" answer. Still expires so
/// a privacy change or newly uploaded photo eventually appears.
pub const AVATAR_NO_AVATAR_MISS_TTL: Duration = Duration::from_secs(30 * 60);
/// How long an opened full-size avatar is kept before it is fetched again.
const AVATAR_FULL_TTL: Duration = Duration::from_secs(24 * 60 * 60);
/// Most full-size avatars kept per user; the oldest go first.
const AVATAR_FULL_MAX_FILES: usize = 50;
/// Allowed cached avatar downscale sizes (`?s=` on avatar routes).
pub const AVATAR_VARIANT_SIZES: [u32; 3] = [64, 128, 256];

impl UserStorage {
    async fn open(user: &User, key: UserKey, data_dir: &Path) -> Result<Self, AppError> {
        let paths = UserPaths::new(data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid username: {error}")))?;
        paths.ensure()?;

        verify_key_against_vault(&paths, &user.username, &key)?;

        let pool = open_messages_pool(&paths.messages_db()).await?;
        let storage = Self {
            user_id: user.id,
            username: user.username.clone(),
            key,
            pool,
            media_dir: paths.media_dir(),
            paths,
            remote: None,
            poll_locks: Mutex::new(HashMap::new()),
            chat_media_cache: std::sync::Mutex::new(ChatMediaCache {
                generation: 0,
                tick: 0,
                entries: HashMap::new(),
            }),
            sms_contact_cache: std::sync::Mutex::new(HashMap::new()),
        };
        // Rewrite legacy Instagram `[type message]` placeholders before the
        // account is handed out. The helper decrypts and re-encrypts rows with
        // this user's key, so it runs here rather than in the keyless schema
        // migration.
        if let Err(error) = storage.migrate_legacy_plaintext_fields().await {
            tracing::warn!(%error, "legacy plaintext encryption migration failed");
        }
        storage.migrate_legacy_placeholders().await?;
        // LID merge for every alias this database knows, including the
        // Phase-0 allow-list. Backups live only on the user's Google Drive, so
        // no server copy is taken here: each pair runs in its own SQLite
        // transaction, is idempotent, and a failed pair rolls back alone
        // instead of blocking the account from opening.
        match storage.reconcile_lid_aliases().await {
            Ok(report) if report.merged > 0 || !report.failed.is_empty() => {
                let value = serde_json::json!({
                    "at": now_ms(),
                    "merged": report.merged,
                    "skipped": report.skipped,
                    "failed": report.failed,
                });
                if let Err(error) = storage
                    .set_setting("lid_merge_last", &value.to_string())
                    .await
                {
                    tracing::warn!(error = %error, "could not record LID merge outcome");
                }
            }
            Ok(_) => {}
            Err(error) => tracing::warn!(error = %error, "LID merge on open failed"),
        }
        // Aliases can predate this build or arrive while the account is open;
        // repair the contact rows and direct-chat titles once here so a stale
        // LID-digit phone or title does not survive a restart.
        if let Err(error) = storage.repair_lid_metadata().await {
            tracing::warn!(error = %error, "LID metadata repair on open failed");
        }
        // Idempotent backfill for older rows created before name validation:
        // merge LID contact duplicates, drop group/broadcast contacts, repair
        // direct titles and refresh masked message sender names.
        match storage.backfill_contact_names().await {
            Ok(report) if report.changed() > 0 => {
                tracing::info!(
                    dropped_non_person = report.dropped_non_person,
                    merged_lid_duplicates = report.merged_lid_duplicates,
                    cleared_names = report.cleared_names,
                    refreshed_messages = report.refreshed_messages,
                    renamed_chats = report.renamed_chats,
                    "backfilled contact names and direct chat titles"
                );
            }
            Ok(_) => {}
            Err(error) => tracing::warn!(error = %error, "contact name backfill on open failed"),
        }
        Ok(storage)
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
        Ok(&self.key)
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
        let aad = self.aad(field, record_id);
        Ok((Some(crypto::encrypt_field(self.key()?, &aad, value)), 1))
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
            return Err(AppError::internal(format_args!(
                "refusing unencrypted {field} row; migrate legacy plain storage first"
            )));
        }
        let aad = self.aad(field, record_id);
        crypto::decrypt_field(self.key()?, &aad, &value)
            .map(Some)
            .map_err(|error| AppError::internal(format_args!("could not decrypt {field}: {error}")))
    }

    /// Encrypt any pre-existing plaintext rows/files in this vault once, then
    /// record a marker so later opens stay cheap. Idempotent.
    pub(crate) async fn migrate_legacy_plaintext_fields(&self) -> Result<usize, AppError> {
        if self.get_setting("encryption_migrated_v1").await?.as_deref() == Some("1") {
            return Ok(0);
        }
        let rows = encrypt_legacy_plaintext_rows(&self.pool, &self.username, &self.key).await?;
        let files = encrypt_legacy_media_files(&self.paths, &self.username, &self.key)?;
        self.set_setting("encryption_migrated_v1", "1").await?;
        Ok(rows + usize::try_from(files).unwrap_or(0))
    }

    /* --------------------------------------------------------------------- */
    /* Chats                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn upsert_chat(&self, new: NewChat) -> Result<Chat, AppError> {
        Ok(self.upsert_chat_created(new).await?.0)
    }

    /// Like [`Self::upsert_chat`], additionally reporting whether this call
    /// inserted a new chat row (false when it merged into an existing one).
    pub async fn upsert_chat_created(&self, new: NewChat) -> Result<(Chat, bool), AppError> {
        for attempt in 0..2 {
            let (id, existing_title, existing_custom, existing_row) =
                if let Some(remote_id) = &new.remote_id {
                    let row = sqlx::query(
                        "SELECT id, title, title_custom FROM chats WHERE remote_id = ? \
                     AND COALESCE(account_id, '') = COALESCE(?, '')",
                    )
                    .bind(remote_id)
                    .bind(new.account_id.map(|id| id.to_string()))
                    .fetch_optional(&self.pool)
                    .await?;
                    match row {
                        Some(row) => {
                            let id: String = row.try_get("id")?;
                            let existing_title: Option<String> = row.try_get("title")?;
                            let existing_custom: i64 = row.try_get("title_custom")?;
                            let id = Uuid::parse_str(&id).map_err(|error| {
                                AppError::internal(format_args!("invalid chat id: {error}"))
                            })?;
                            (id, existing_title, existing_custom != 0, true)
                        }
                        None => (new.id.unwrap_or_else(Uuid::new_v4), None, false, false),
                    }
                } else {
                    (new.id.unwrap_or_else(Uuid::new_v4), None, false, false)
                };

            // A bridge that has not learned the name yet sends an empty title for
            // groups or a phone/masked number for direct chats. That must not
            // overwrite a real name the inbox already had, and a user-custom
            // direct title is never replaced by a contact name.
            let mut title = if existing_custom {
                existing_title.clone().unwrap_or_else(|| new.title.clone())
            } else {
                preserve_known_title(
                    &new.title,
                    existing_title.as_deref(),
                    new.remote_id.as_deref(),
                    new.kind,
                )
            };
            if new.kind == ChatKind::Direct && !existing_custom {
                if let Some(remote_id) = new.remote_id.as_deref() {
                    let canonical = self.canonical_remote_id(remote_id, new.account_id).await?;
                    let mut conn = self.pool.acquire().await?;
                    title = resolve_direct_title_with_conn(
                        &mut conn,
                        remote_id,
                        &title,
                        canonical.as_deref(),
                        new.account_id,
                    )
                    .await?;
                }
            }

            let now = now_ms();
            #[cfg(test)]
            if attempt == 0 {
                test_hooks::wait_chat_upsert(new.remote_id.as_deref()).await;
            }
            let result = sqlx::query(
                "INSERT INTO chats \
                 (id, remote_id, title, kind, avatar_url, last_message_at, unread_count, archived, muted, \
                  source, account_id, pinned, labels, draft, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, NULL, 0, 0, 0, ?, ?, 0, '[]', NULL, ?, ?) \
                 ON CONFLICT(id) DO UPDATE SET \
                   remote_id = COALESCE(excluded.remote_id, chats.remote_id), \
                   title = CASE \
                     WHEN excluded.title = '' THEN chats.title \
                     WHEN excluded.title = COALESCE(excluded.remote_id, chats.remote_id) \
                       AND chats.title != COALESCE(chats.remote_id, '') \
                     THEN chats.title \
                     ELSE excluded.title \
                   END, \
                   kind = excluded.kind, \
                   avatar_url = chats.avatar_url, \
                   source = excluded.source, \
                   account_id = COALESCE(excluded.account_id, chats.account_id), \
                   updated_at = excluded.updated_at",
            )
            .bind(id.to_string())
            .bind(new.remote_id.as_deref())
            .bind(&title)
            .bind(new.kind.as_str())
            .bind(new.avatar_url.as_deref())
            .bind(new.source.as_str())
            .bind(new.account_id.map(|id| id.to_string()))
            .bind(now)
            .bind(now)
            .execute(&self.pool)
            .await;

            match result {
                Ok(_) => {
                    let chat = self
                        .get_chat(id)
                        .await?
                        .ok_or_else(|| AppError::internal("chat disappeared after upsert"))?;
                    return Ok((chat, !existing_row));
                }
                Err(error)
                    if is_unique_violation(&error) && attempt == 0 && new.remote_id.is_some() =>
                {
                    // Another writer inserted the same (account_id, remote_id) between
                    // our SELECT and INSERT. The loop retries once: the SELECT now
                    // finds the winner, so the INSERT ... ON CONFLICT(id) merges into
                    // that row instead of rejecting the event with 409.
                }
                Err(error) if is_unique_violation(&error) => {
                    return Err(AppError::conflict("chat remote id is already in use"));
                }
                Err(error) => return Err(error.into()),
            }
        }
        unreachable!("upsert_chat returns within two attempts")
    }

    pub async fn get_chat(&self, id: Uuid) -> Result<Option<Chat>, AppError> {
        let query = format!("SELECT {CHAT_COLUMNS} FROM chats WHERE id = ?");
        let row = sqlx::query(&query)
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref().map(chat_from_row).transpose()
    }

    /// When this chat row was first created. Used as a defence-in-depth
    /// staleness reference for bridge messages (backlog predates the chat).
    pub async fn chat_created_at(
        &self,
        chat_id: Uuid,
    ) -> Result<Option<chrono::DateTime<chrono::Utc>>, AppError> {
        let value: Option<i64> = sqlx::query_scalar("SELECT created_at FROM chats WHERE id = ?")
            .bind(chat_id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        Ok(value.map(from_ms))
    }

    pub async fn get_chat_by_remote_id(&self, remote_id: &str) -> Result<Option<Chat>, AppError> {
        let query = format!("SELECT {CHAT_COLUMNS} FROM chats WHERE remote_id = ?");
        let row = sqlx::query(&query)
            .bind(remote_id)
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref().map(chat_from_row).transpose()
    }

    /// Account-scoped lookup. Bridge events must use this so account A cannot
    /// touch a chat that happens to share a remote id with account B.
    pub async fn get_chat_by_remote_id_scoped(
        &self,
        remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<Option<Chat>, AppError> {
        let query = format!(
            "SELECT {CHAT_COLUMNS} FROM chats WHERE remote_id = ? \
             AND COALESCE(account_id, '') = COALESCE(?, '')"
        );
        let row = sqlx::query(&query)
            .bind(remote_id)
            .bind(account_id.map(|id| id.to_string()))
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref().map(chat_from_row).transpose()
    }

    /// Find an existing direct chat for one network peer under its source and
    /// account. Used by private replies so repeated requests reuse the row.
    pub async fn find_direct_chat_by_remote_id_scoped(
        &self,
        remote_id: &str,
        source: Source,
        account_id: Option<Uuid>,
    ) -> Result<Option<Chat>, AppError> {
        let query = format!(
            "SELECT {CHAT_COLUMNS} FROM chats WHERE remote_id = ? AND source = ? \
             AND kind = 'direct' AND left_at IS NULL \
             AND COALESCE(account_id, '') = COALESCE(?, '') \
             ORDER BY created_at ASC, id ASC LIMIT 1"
        );
        let row = sqlx::query(&query)
            .bind(remote_id)
            .bind(source.as_str())
            .bind(account_id.map(|id| id.to_string()))
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref().map(chat_from_row).transpose()
    }

    /// Local direct chats for the "New chat" directory, without the per-chat
    /// last-message lookup the inbox list needs. The directory only uses the
    /// chat metadata and sorts/ranks in memory after one batched load.
    pub async fn list_direct_chats_for_directory(&self) -> Result<Vec<Chat>, AppError> {
        let sql = format!(
            "SELECT {CHAT_COLUMNS} FROM chats \
             WHERE left_at IS NULL AND kind = 'direct' \
             ORDER BY last_message_at IS NULL, last_message_at DESC, updated_at DESC, id ASC"
        );
        let rows = sqlx::query(&sql).fetch_all(&self.pool).await?;
        rows.iter().map(chat_from_row).collect()
    }

    /// Mark a Meta direct chat as still pending its first send (peer pk has
    /// no real network thread yet), or clear the marker when the bridge
    /// resolved an existing thread.
    pub async fn set_chat_needs_send(
        &self,
        chat_id: Uuid,
        needs_send: bool,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE chats SET needs_send = ? WHERE id = ?")
            .bind(i64::from(needs_send))
            .bind(chat_id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// True when this chat was stored as a pending Meta peer pk and has not
    /// seen any message yet. Once a send or echoed message lands in the chat,
    /// the pending marker no longer applies.
    pub async fn chat_needs_send(&self, chat_id: Uuid) -> Result<bool, AppError> {
        let value: i64 = sqlx::query_scalar(
            "SELECT CASE WHEN COALESCE((SELECT needs_send FROM chats WHERE id = ?), 0) != 0 \
             AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_id = ?) \
             THEN 1 ELSE 0 END",
        )
        .bind(chat_id.to_string())
        .bind(chat_id.to_string())
        .fetch_one(&self.pool)
        .await?;
        Ok(value != 0)
    }

    pub async fn list_chats_with_last_message(&self) -> Result<Vec<ChatWithLastMessage>, AppError> {
        self.list_chats_with_last_message_filtered(None, None, true)
            .await
    }

    /// Filtered chat list for the unified inbox. `source` and `account_id` are
    /// optional; both are applied with `AND`. Unless `include_snoozed`, chats
    /// whose snooze is still in the future are hidden.
    pub async fn list_chats_with_last_message_filtered(
        &self,
        source: Option<Source>,
        account_id: Option<Uuid>,
        include_snoozed: bool,
    ) -> Result<Vec<ChatWithLastMessage>, AppError> {
        // Left groups (and hidden local rooms) are tombstoned and never come
        // back through a list, bootstrap or reconnect.
        let mut sql = format!("SELECT {CHAT_COLUMNS} FROM chats WHERE left_at IS NULL");
        if source.is_some() {
            sql.push_str(" AND source = ?");
        }
        if account_id.is_some() {
            sql.push_str(" AND account_id = ?");
        }
        if !include_snoozed {
            sql.push_str(" AND (snoozed_until IS NULL OR snoozed_until <= ?)");
        }
        sql.push_str(
            " ORDER BY pinned DESC, last_message_at IS NULL, last_message_at DESC, id ASC",
        );

        let mut query = sqlx::query(&sql);
        if let Some(source) = source {
            query = query.bind(source.as_str());
        }
        if let Some(account_id) = account_id {
            query = query.bind(account_id.to_string());
        }
        if !include_snoozed {
            query = query.bind(now_ms());
        }
        let rows = query.fetch_all(&self.pool).await?;

        let mut chats = Vec::with_capacity(rows.len());
        for row in &rows {
            let chat = chat_from_row(row)?;
            let last_message = self.last_message(chat.id).await?;
            chats.push(ChatWithLastMessage { chat, last_message });
        }
        // Hydrate all inbox last-message replies in one batch instead of one
        // target query per chat.
        let mut indices = Vec::new();
        let mut last_messages = Vec::new();
        for (index, entry) in chats.iter_mut().enumerate() {
            if let Some(message) = entry.last_message.take() {
                indices.push(index);
                last_messages.push(message);
            }
        }
        self.hydrate_reply_previews(&mut last_messages).await?;
        for (index, message) in indices.into_iter().zip(last_messages) {
            chats[index].last_message = Some(message);
        }
        Ok(chats)
    }

    /// Chats updated at or after `since_ms`, oldest first. Used by `/sync`.
    pub async fn chats_since(&self, since_ms: i64, limit: u32) -> Result<Vec<Chat>, AppError> {
        self.chats_since_filtered(since_ms, limit.min(500), None)
            .await
    }

    /// [`Self::chats_since`] with an optional targeted `chat_ids` filter and a
    /// page bound large enough for `limit + 1` `has_more` probes.
    pub async fn chats_since_filtered(
        &self,
        since_ms: i64,
        limit: u32,
        chat_ids: Option<&[Uuid]>,
    ) -> Result<Vec<Chat>, AppError> {
        self.chats_since_after_filtered(since_ms, None, limit, chat_ids)
            .await
    }

    /// [`Self::chats_since_filtered`] with an optional exclusive `(updated_at,
    /// id)` tie-break cursor. `after = None` keeps the legacy `>= since_ms`
    /// behavior.
    pub async fn chats_since_after_filtered(
        &self,
        since_ms: i64,
        after: Option<&(i64, String)>,
        limit: u32,
        chat_ids: Option<&[Uuid]>,
    ) -> Result<Vec<Chat>, AppError> {
        let limit = i64::from(limit.clamp(1, 1000));
        let mut sql = format!("SELECT {CHAT_COLUMNS} FROM chats WHERE ");
        match after {
            Some(_) => sql.push_str("(updated_at > ? OR (updated_at = ? AND id > ?))"),
            None => sql.push_str("updated_at >= ?"),
        }
        sql.push_str(" AND left_at IS NULL");
        if let Some(ids) = chat_ids {
            if ids.is_empty() {
                return Ok(Vec::new());
            }
            sql.push_str(" AND id IN (");
            sql.push_str(&vec!["?"; ids.len()].join(","));
            sql.push(')');
        }
        sql.push_str(" ORDER BY updated_at ASC, id ASC LIMIT ?");
        let mut query = sqlx::query(&sql);
        query = match after {
            Some((updated_at, id)) => query.bind(*updated_at).bind(*updated_at).bind(id.as_str()),
            None => query.bind(since_ms),
        };
        if let Some(ids) = chat_ids {
            for id in ids {
                query = query.bind(id.to_string());
            }
        }
        let rows = query.bind(limit).fetch_all(&self.pool).await?;
        rows.iter().map(chat_from_row).collect()
    }

    /// Chat ids merged away at or after `since_ms`, with their tombstone time.
    /// `/sync` returns them so a reconnecting client can drop the duplicate.
    pub async fn deleted_chats_since(
        &self,
        since_ms: i64,
        limit: u32,
    ) -> Result<Vec<(String, i64)>, AppError> {
        self.deleted_chats_since_filtered(since_ms, limit.min(500), None)
            .await
    }

    /// [`Self::deleted_chats_since`] with an optional `chat_ids` filter.
    pub async fn deleted_chats_since_filtered(
        &self,
        since_ms: i64,
        limit: u32,
        chat_ids: Option<&[Uuid]>,
    ) -> Result<Vec<(String, i64)>, AppError> {
        self.deleted_chats_since_after_filtered(since_ms, None, limit, chat_ids)
            .await
    }

    /// [`Self::deleted_chats_since_filtered`] with an optional exclusive
    /// `(deleted_at, chat_id)` tie-break cursor.
    pub async fn deleted_chats_since_after_filtered(
        &self,
        since_ms: i64,
        after: Option<&(i64, String)>,
        limit: u32,
        chat_ids: Option<&[Uuid]>,
    ) -> Result<Vec<(String, i64)>, AppError> {
        let limit = i64::from(limit.clamp(1, 1000));
        let mut sql = String::from("SELECT chat_id, deleted_at FROM chat_deletions WHERE ");
        match after {
            Some(_) => {
                sql.push_str("(deleted_at > ? OR (deleted_at = ? AND chat_id > ?))");
            }
            None => sql.push_str("deleted_at >= ?"),
        }
        if let Some(ids) = chat_ids {
            if ids.is_empty() {
                return Ok(Vec::new());
            }
            sql.push_str(" AND chat_id IN (");
            sql.push_str(&vec!["?"; ids.len()].join(","));
            sql.push(')');
        }
        sql.push_str(" ORDER BY deleted_at ASC, chat_id ASC LIMIT ?");
        let mut query = sqlx::query(&sql);
        query = match after {
            Some((updated_at, id)) => query.bind(*updated_at).bind(*updated_at).bind(id.as_str()),
            None => query.bind(since_ms),
        };
        if let Some(ids) = chat_ids {
            for id in ids {
                query = query.bind(id.to_string());
            }
        }
        let rows = query.bind(limit).fetch_all(&self.pool).await?;
        let mut deletions = Vec::with_capacity(rows.len());
        for row in rows {
            deletions.push((
                row.try_get::<String, _>("chat_id")?,
                row.try_get::<i64, _>("deleted_at")?,
            ));
        }
        Ok(deletions)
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

    /// Clear the unread counter only if it still holds `expected`.
    ///
    /// A bridge `chat` snapshot describes an earlier moment: if a message lands
    /// between the read and this update, the counter is already higher and the
    /// newer unread must win. Returns the stored chat either way, because the
    /// caller broadcasts it and a lost compare-and-swap still has news.
    pub async fn mark_read_if_unread(
        &self,
        chat_id: Uuid,
        expected: i64,
    ) -> Result<Chat, AppError> {
        sqlx::query(
            "UPDATE chats SET unread_count = 0, updated_at = ? \
             WHERE id = ? AND unread_count = ?",
        )
        .bind(now_ms())
        .bind(chat_id.to_string())
        .bind(expected)
        .execute(&self.pool)
        .await?;
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::not_found("chat not found"))
    }

    /// Clear the unread counter on every chat, or only on chats of one source.
    ///
    /// Returns the updated chats (the ids are collected before the update) so
    /// the caller can broadcast each one. It never talks to a bridge: marking
    /// read here must not acknowledge anything on the network.
    pub async fn mark_all_read(&self, source: Option<Source>) -> Result<Vec<Chat>, AppError> {
        let filter = if source.is_some() {
            " AND source = ?"
        } else {
            ""
        };
        let sql = format!("SELECT id FROM chats WHERE unread_count > 0{filter}");
        let mut query = sqlx::query(&sql);
        if let Some(source) = source {
            query = query.bind(source.as_str());
        }
        let rows = query.fetch_all(&self.pool).await?;
        let ids: Vec<Uuid> = rows
            .iter()
            .map(|row| {
                let id: String = row.try_get("id")?;
                Uuid::parse_str(&id)
                    .map_err(|error| AppError::internal(format_args!("invalid chat id: {error}")))
            })
            .collect::<Result<_, AppError>>()?;
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let now = now_ms();
        for id in &ids {
            sqlx::query("UPDATE chats SET unread_count = 0, updated_at = ? WHERE id = ?")
                .bind(now)
                .bind(id.to_string())
                .execute(&self.pool)
                .await?;
        }

        let mut chats = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(chat) = self.get_chat(id).await? {
                chats.push(chat);
            }
        }
        Ok(chats)
    }

    /// Update mutable chat metadata. `avatar_url = Some(None)` clears the
    /// avatar; `None` leaves it unchanged.
    #[allow(clippy::option_option, clippy::too_many_arguments)]
    pub async fn update_chat_meta(
        &self,
        chat_id: Uuid,
        title: Option<&str>,
        avatar_url: Option<Option<&str>>,
        archived: Option<bool>,
        muted: Option<bool>,
        notification_level: Option<NotificationLevel>,
        pinned: Option<bool>,
        labels: Option<Vec<String>>,
        draft: Option<Option<String>>,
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
        let level = match (notification_level, muted) {
            (Some(level), _) => level,
            (None, Some(true)) => NotificationLevel::None,
            // Legacy `muted: false` unmutes to `all` unless the chat is
            // explicitly on the local `mentions` level (which is not muted
            // anyway, so a stale boolean must not clobber it).
            (None, Some(false)) => {
                if chat.notification_level == NotificationLevel::Mentions {
                    NotificationLevel::Mentions
                } else {
                    NotificationLevel::All
                }
            }
            (None, None) => chat.notification_level,
        };
        let muted = if notification_level.is_some() {
            level == NotificationLevel::None
        } else {
            muted.unwrap_or(chat.muted)
        };
        let pinned = pinned.unwrap_or(chat.pinned);
        let labels = labels.unwrap_or(chat.labels);
        let draft = draft.unwrap_or(chat.draft);
        let labels_json = serde_json::to_string(&labels)
            .map_err(|error| AppError::internal(format_args!("invalid labels: {error}")))?;

        sqlx::query(
            "UPDATE chats SET title = ?, avatar_url = ?, archived = ?, muted = ?, \
             notification_level = ?, pinned = ?, labels = ?, draft = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&title)
        .bind(avatar_url.as_deref())
        .bind(i64::from(archived))
        .bind(i64::from(muted))
        .bind(level.as_str())
        .bind(i64::from(pinned))
        .bind(&labels_json)
        .bind(draft.as_deref())
        .bind(now_ms())
        .bind(chat_id.to_string())
        .execute(&self.pool)
        .await?;

        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after update"))
    }

    /// Set the stored avatar URL only when the row still holds `expected`.
    /// Compare-and-swap so an in-flight avatar resolver cannot overwrite a URL
    /// a newer chat event wrote while it was working.
    pub async fn set_chat_avatar_url_if(
        &self,
        chat_id: Uuid,
        expected: Option<&str>,
        avatar_url: Option<&str>,
    ) -> Result<bool, AppError> {
        let row = sqlx::query("SELECT avatar_url FROM chats WHERE id = ?")
            .bind(chat_id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        let Some(row) = row else {
            return Ok(false);
        };
        let current: Option<String> = row.try_get("avatar_url")?;
        if current.as_deref() != expected {
            return Ok(false);
        }
        // Already holding the desired URL: report success without bumping
        // `updated_at` (delta sync clients would see a phantom chat change).
        if current.as_deref() == avatar_url {
            return Ok(true);
        }
        let result = sqlx::query(
            "UPDATE chats SET avatar_url = ?, updated_at = ? \
             WHERE id = ? AND avatar_url IS ?",
        )
        .bind(avatar_url)
        .bind(now_ms())
        .bind(chat_id.to_string())
        .bind(expected)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    /// Replace or clear the stored chat avatar URL with a single compare-and-
    /// swap. A concurrent writer that changed the URL first wins: this method
    /// never forces a stale value back over a newer URL, it just returns the
    /// current row. A no-op when the value already matches.
    pub async fn set_chat_avatar_url(
        &self,
        chat_id: Uuid,
        avatar_url: Option<&str>,
    ) -> Result<Chat, AppError> {
        let chat = self
            .get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::not_found("chat not found"))?;
        if chat.avatar_url.as_deref() == avatar_url {
            return Ok(chat);
        }
        if self
            .set_chat_avatar_url_if(chat_id, chat.avatar_url.as_deref(), avatar_url)
            .await?
        {
            return self
                .get_chat(chat_id)
                .await?
                .ok_or_else(|| AppError::not_found("chat not found"));
        }
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::not_found("chat not found"))
    }

    /// Set the per-chat notification level. `muted` controls the local
    /// ppipac mute flag: `Some(true)` for a local `none` choice,
    /// `Some(false)` for `all`/`mentions`, or `None` to keep the flag as-is
    /// (used when syncing a platform mute so phone unmute cannot clear a
    /// local mute set in ppipac).
    pub async fn set_chat_notification_level(
        &self,
        chat_id: Uuid,
        level: NotificationLevel,
        muted: Option<bool>,
    ) -> Result<Chat, AppError> {
        let result = sqlx::query(
            "UPDATE chats SET notification_level = ?, muted = COALESCE(?, muted), \
             updated_at = ? WHERE id = ?",
        )
        .bind(level.as_str())
        .bind(muted.map(i64::from))
        .bind(now_ms())
        .bind(chat_id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("chat not found"));
        }
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after notification update"))
    }

    /// Hide a chat until `until`; `None` clears the snooze. The chat remains
    /// readable everywhere else, including `/bootstrap` and `/sync`.
    pub async fn set_chat_snooze(
        &self,
        chat_id: Uuid,
        until: Option<chrono::DateTime<chrono::Utc>>,
    ) -> Result<Chat, AppError> {
        let result = sqlx::query("UPDATE chats SET snoozed_until = ?, updated_at = ? WHERE id = ?")
            .bind(until.map(to_ms))
            .bind(now_ms())
            .bind(chat_id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("chat not found"));
        }
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after snooze"))
    }

    /// Tombstone a left group (or hidden local room). The row and its messages
    /// stay for export/reveal, but every list, bootstrap and `/sync` query
    /// skips it and a later bridge event cannot clear `left_at`.
    pub async fn mark_chat_left(&self, chat_id: Uuid) -> Result<Chat, AppError> {
        let result = sqlx::query(
            "UPDATE chats SET left_at = ?, archived = 1, unread_count = 0, pinned = 0, \
             updated_at = ? WHERE id = ?",
        )
        .bind(now_ms())
        .bind(now_ms())
        .bind(chat_id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("chat not found"));
        }
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after leave"))
    }

    /// Write the network's mute deadline and keep `notification_level` in
    /// sync with platform statements. A future instant maps to `none` unless
    /// the chat is explicitly on local `mentions`; an expired/null instant
    /// clears a platform-derived `none` back to `all` while preserving a local
    /// mute (`muted == true`) and never overwriting `mentions`. Only bridge
    /// metadata and an explicit unmute call this; it never writes the local
    /// `muted` flag.
    pub async fn set_chat_muted_until(
        &self,
        chat_id: Uuid,
        until: Option<chrono::DateTime<chrono::Utc>>,
    ) -> Result<Chat, AppError> {
        let chat = self
            .get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::not_found("chat not found"))?;
        let now = chrono::Utc::now();
        let platform_muted = muted_at(false, until, now);
        let level = if platform_muted {
            if chat.notification_level == NotificationLevel::Mentions {
                NotificationLevel::Mentions
            } else {
                NotificationLevel::None
            }
        } else if chat.notification_level == NotificationLevel::None && !chat.muted {
            // The platform cleared a mute it had set; a local mute has
            // `muted == true` and stays `none`, and `mentions` was already
            // preserved above.
            NotificationLevel::All
        } else {
            chat.notification_level
        };
        let result = sqlx::query(
            "UPDATE chats SET muted_until = ?, notification_level = ?, updated_at = ? \
             WHERE id = ?",
        )
        .bind(until.map(to_ms))
        .bind(level.as_str())
        .bind(now_ms())
        .bind(chat_id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("chat not found"));
        }
        self.get_chat(chat_id)
            .await?
            .ok_or_else(|| AppError::internal("chat disappeared after mute update"))
    }

    /// Persist and return chats whose platform mute expired without a new
    /// bridge event. A network mute is mirrored into `notification_level='none'`
    /// with `muted=0`; once `muted_until` passes, its effective level returns to
    /// `all` (see `effective_notification_level_at`). Bumping `updated_at` to
    /// now lets `/sync` include the change and lets the scheduler broadcast a
    /// `chat.updated` event so open WebSocket clients learn about the expiry.
    /// Rows already touched after their deadline are skipped so this runs at
    /// most once per mute.
    pub async fn expire_platform_mutes(&self, now_ms: i64) -> Result<Vec<Chat>, AppError> {
        let query = format!(
            "SELECT {CHAT_COLUMNS} FROM chats \
             WHERE muted = 0 AND muted_until IS NOT NULL AND muted_until <= ? \
               AND updated_at < muted_until AND notification_level IN ('none', 'all')"
        );
        let rows = sqlx::query(&query)
            .bind(now_ms)
            .fetch_all(&self.pool)
            .await?;
        let mut expired = Vec::with_capacity(rows.len());
        for row in &rows {
            let chat = chat_from_row(row)?;
            let previous_updated_at: i64 = row.try_get("updated_at")?;
            let deadline: i64 = row.try_get("muted_until")?;
            let level = if chat.notification_level == NotificationLevel::None {
                NotificationLevel::All
            } else {
                chat.notification_level
            };
            let result = sqlx::query(
                "UPDATE chats SET notification_level = ?, updated_at = ? \
                 WHERE id = ? AND muted = 0 AND muted_until = ? AND updated_at = ? \
                   AND updated_at < muted_until",
            )
            .bind(level.as_str())
            .bind(now_ms)
            .bind(chat.id.to_string())
            .bind(deadline)
            .bind(previous_updated_at)
            .execute(&self.pool)
            .await?;
            if result.rows_affected() == 0 {
                // A concurrent write touched this chat; the next pass (or that
                // write's own broadcast) will cover the newer state.
                continue;
            }
            if let Some(updated) = self.get_chat(chat.id).await? {
                expired.push(updated);
            }
        }
        Ok(expired)
    }

    /* --------------------------------------------------------------------- */
    /* Messages                                                              */
    /* --------------------------------------------------------------------- */

    pub async fn insert_message(&self, new: NewMessage) -> Result<Message, AppError> {
        Ok(self.claim_message(new).await?.0)
    }

    /// Insert a whole history chunk in one SQLite transaction.
    ///
    /// Existing rows (same chat + remote_id) are deduped quietly; a replay
    /// carrying media for a previously media-less row upgrades it in place.
    /// One bad row must not discard the rest of the batch, so non-dedupe
    /// errors are counted and skipped while the transaction commits the rest.
    pub async fn import_history_messages(
        &self,
        entries: Vec<HistoryMessageInsert>,
    ) -> Result<HistoryImportOutcome, AppError> {
        let mut outcome = HistoryImportOutcome::default();
        if entries.is_empty() {
            return Ok(outcome);
        }
        let mut tx = self.pool.begin().await?;
        let now = now_ms();
        for entry in entries {
            let new = entry.message;
            if is_droppable_system_message(new.kind, new.text.as_deref()) {
                outcome.filtered += 1;
                continue;
            }
            let mentions = entry.mentions;
            let existing: Option<String> = if let Some(remote_id) = new.remote_id.as_deref() {
                sqlx::query_scalar("SELECT id FROM messages WHERE chat_id = ? AND remote_id = ?")
                    .bind(new.chat_id.to_string())
                    .bind(remote_id)
                    .fetch_optional(&mut *tx)
                    .await?
            } else {
                None
            };
            if let Some(existing_id) = existing {
                outcome.duplicates += 1;
                let transient = new.view_once
                    || new
                        .raw_metadata
                        .as_ref()
                        .is_some_and(crate::models::metadata_is_disappearing);
                if transient {
                    sqlx::query("UPDATE messages SET no_cloud_backup = 1 WHERE id = ?")
                        .bind(&existing_id)
                        .execute(&mut *tx)
                        .await?;
                }
                let existing_uuid = Uuid::parse_str(&existing_id).ok();
                if let Some(existing_uuid) = existing_uuid {
                    let row =
                        sqlx::query("SELECT sender_id, sender_name FROM messages WHERE id = ?")
                            .bind(&existing_id)
                            .fetch_optional(&mut *tx)
                            .await?;
                    if let Some(row) = row {
                        let existing_sender_id: Option<String> = row.try_get("sender_id")?;
                        let existing_sender_name: Option<String> = row.try_get("sender_name")?;
                        let incoming_sender_id = new
                            .sender_id
                            .as_deref()
                            .map(str::trim)
                            .filter(|value| !value.is_empty() && !is_non_person_jid(value));
                        let incoming_sender_name =
                            new.sender_name.as_deref().and_then(valid_contact_name);
                        let existing_id_valid = existing_sender_id
                            .as_deref()
                            .map(str::trim)
                            .is_some_and(|value| !value.is_empty() && !is_non_person_jid(value));
                        let sender_id_fill = if existing_id_valid {
                            None
                        } else {
                            incoming_sender_id
                        };
                        let existing_name_valid = existing_sender_name
                            .as_deref()
                            .and_then(valid_contact_name)
                            .is_some();
                        let sender_name_fill = if existing_name_valid {
                            None
                        } else {
                            incoming_sender_name.as_deref()
                        };
                        if sender_id_fill.is_some() || sender_name_fill.is_some() {
                            sqlx::query(
                                "UPDATE messages SET sender_id = COALESCE(?, sender_id), \
                                 sender_name = COALESCE(?, sender_name), updated_at = ? \
                                 WHERE id = ?",
                            )
                            .bind(sender_id_fill)
                            .bind(sender_name_fill)
                            .bind(now)
                            .bind(&existing_id)
                            .execute(&mut *tx)
                            .await?;
                            outcome.sender_backfills.push(existing_uuid);
                        }
                    }
                    if let Some(media_id) = new.media_id {
                        let existing_media: Option<String> =
                            sqlx::query_scalar("SELECT media_id FROM messages WHERE id = ?")
                                .bind(&existing_id)
                                .fetch_optional(&mut *tx)
                                .await?
                                .flatten();
                        if existing_media.is_none() {
                            let result = sqlx::query(
                                "UPDATE messages SET media_id = ?, updated_at = ? WHERE id = ?",
                            )
                            .bind(media_id.to_string())
                            .bind(now)
                            .bind(&existing_id)
                            .execute(&mut *tx)
                            .await?;
                            if result.rows_affected() > 0 {
                                outcome.media_upgrades.push(existing_uuid);
                            }
                        }
                    }
                }
                continue;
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
            let (poll_json, poll_enc) = match new.poll.as_ref() {
                None => (None, 0),
                Some(poll) => {
                    let mut poll = poll.clone();
                    poll.recompute_totals();
                    let serialized = serde_json::to_string(&poll)
                        .map_err(|error| AppError::bad_request(format!("invalid poll: {error}")))?;
                    self.encrypt_text("message.poll", id, Some(&serialized))?
                }
            };
            let mentions_json =
                if mentions.is_empty() {
                    None
                } else {
                    Some(serde_json::to_string(&mentions).map_err(|error| {
                        AppError::bad_request(format!("invalid mentions: {error}"))
                    })?)
                };
            let (mentions_stored, mentions_enc) =
                self.encrypt_text("message.mentions", id, mentions_json.as_deref())?;
            let timestamp = to_ms(new.timestamp);
            let result = sqlx::query(
                "INSERT INTO messages \
                 (id, chat_id, remote_id, client_id, sender_id, sender_name, sender_avatar, direction, kind, \
                  text, text_enc, timestamp, edited_at, deleted_at, deleted_reason, view_once, \
                  viewed_at, reply_to, reactions, status, raw_metadata, raw_metadata_enc, \
                  created_at, updated_at, media_id, poll_json, poll_enc, thread_id, source, \
                  account_id, revealed_at, starred, mentions, mentions_enc) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, NULL, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)",
            )
            .bind(id.to_string())
            .bind(new.chat_id.to_string())
            .bind(new.remote_id.as_deref())
            .bind(new.client_id.as_deref())
            .bind(new.sender_id.as_deref())
            .bind(new.sender_name.as_deref())
            .bind(new.sender_avatar.as_deref())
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
            .bind(poll_json.as_deref())
            .bind(poll_enc)
            .bind(new.thread_id.as_deref())
            .bind(new.source.as_str())
            .bind(new.account_id.map(|id| id.to_string()))
            .bind(mentions_stored.as_deref())
            .bind(mentions_enc)
            .execute(&mut *tx)
            .await;
            match result {
                Ok(_) => {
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
                    .execute(&mut *tx)
                    .await?;
                    outcome.inserted.push(id);
                }
                Err(error) if is_unique_violation(&error) => {
                    outcome.duplicates += 1;
                }
                Err(error) => {
                    tracing::warn!(%error, "skipping a history message that failed to insert");
                    outcome.failed += 1;
                }
            }
        }
        tx.commit().await?;
        self.invalidate_chat_media();
        Ok(outcome)
    }

    /// Fill empty or non-canonical sender id/name on an existing message from
    /// a fuller replay event. Returns whether the row changed. Existing valid
    /// person ids and valid names are never replaced.
    pub async fn backfill_message_sender(
        &self,
        id: Uuid,
        sender_id: Option<&str>,
        sender_name: Option<&str>,
    ) -> Result<bool, AppError> {
        let row = sqlx::query("SELECT sender_id, sender_name FROM messages WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        let Some(row) = row else {
            return Ok(false);
        };
        let existing_sender_id: Option<String> = row.try_get("sender_id")?;
        let existing_sender_name: Option<String> = row.try_get("sender_name")?;
        let incoming_sender_id = sender_id
            .map(str::trim)
            .filter(|value| !value.is_empty() && !is_non_person_jid(value));
        let incoming_sender_name = sender_name.and_then(valid_contact_name);
        let existing_id_valid = existing_sender_id
            .as_deref()
            .map(str::trim)
            .is_some_and(|value| !value.is_empty() && !is_non_person_jid(value));
        let existing_name_valid = existing_sender_name
            .as_deref()
            .and_then(valid_contact_name)
            .is_some();
        let sender_id_fill = if existing_id_valid {
            None
        } else {
            incoming_sender_id
        };
        let sender_name_fill = if existing_name_valid {
            None
        } else {
            incoming_sender_name
        };
        if sender_id_fill.is_none() && sender_name_fill.is_none() {
            return Ok(false);
        }
        let result = sqlx::query(
            "UPDATE messages SET sender_id = COALESCE(?, sender_id), \
             sender_name = COALESCE(?, sender_name), updated_at = ? WHERE id = ?",
        )
        .bind(sender_id_fill.as_deref())
        .bind(sender_name_fill.as_deref())
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    /// Insert a message, returning `(message, true)` when this call created it.
    /// All dedupe paths return the existing row with `false` so callers can
    /// tell an owner from a retry racing against it.
    pub async fn claim_message(&self, new: NewMessage) -> Result<(Message, bool), AppError> {
        if let Some(remote_id) = &new.remote_id {
            if let Some(existing) = self
                .find_message_by_remote_id(new.chat_id, remote_id)
                .await?
            {
                return Ok((existing, false));
            }
        }
        if let Some(client_id) = &new.client_id {
            if let Some(existing) = self
                .find_message_by_client_id(new.chat_id, client_id)
                .await?
            {
                return Ok((existing, false));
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
        let (poll_json, poll_enc) = match new.poll.as_ref() {
            None => (None, 0),
            Some(poll) => {
                let mut poll = poll.clone();
                poll.recompute_totals();
                let serialized = serde_json::to_string(&poll)
                    .map_err(|error| AppError::bad_request(format!("invalid poll: {error}")))?;
                self.encrypt_text("message.poll", id, Some(&serialized))?
            }
        };
        let now = now_ms();
        let timestamp = to_ms(new.timestamp);

        let result = sqlx::query(
            "INSERT INTO messages \
             (id, chat_id, remote_id, client_id, sender_id, sender_name, sender_avatar, direction, kind, \
              text, text_enc, timestamp, edited_at, deleted_at, deleted_reason, view_once, \
              viewed_at, reply_to, reactions, status, raw_metadata, raw_metadata_enc, \
              created_at, updated_at, media_id, poll_json, poll_enc, thread_id, source, \
              account_id, revealed_at, starred) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, NULL, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)",
        )
        .bind(id.to_string())
        .bind(new.chat_id.to_string())
        .bind(new.remote_id.as_deref())
        .bind(new.client_id.as_deref())
        .bind(new.sender_id.as_deref())
        .bind(new.sender_name.as_deref())
        .bind(new.sender_avatar.as_deref())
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
        .bind(poll_json.as_deref())
        .bind(poll_enc)
        .bind(new.thread_id.as_deref())
        .bind(new.source.as_str())
        .bind(new.account_id.map(|id| id.to_string()))
        .execute(&self.pool)
        .await;

        if let Err(error) = result {
            if is_unique_violation(&error) {
                if let Some(remote_id) = &new.remote_id {
                    if let Some(existing) = self
                        .find_message_by_remote_id(new.chat_id, remote_id)
                        .await?
                    {
                        return Ok((existing, false));
                    }
                }
                if let Some(client_id) = &new.client_id {
                    if let Some(existing) = self
                        .find_message_by_client_id(new.chat_id, client_id)
                        .await?
                    {
                        return Ok((existing, false));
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

        self.invalidate_chat_media();
        let message = self
            .get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after insert"))?;
        Ok((message, true))
    }

    /// Whether a message row is hidden from listings (the per-user hidden
    /// tombstone used for cleared chats). Used to reject private replies to
    /// hidden source messages.
    pub async fn message_is_hidden(&self, id: Uuid) -> Result<bool, AppError> {
        let hidden: Option<Option<i64>> =
            sqlx::query_scalar("SELECT hidden_at FROM messages WHERE id = ?")
                .bind(id.to_string())
                .fetch_optional(&self.pool)
                .await?;
        Ok(hidden.flatten().is_some())
    }

    pub async fn get_message(&self, id: Uuid) -> Result<Option<Message>, AppError> {
        let query = format!("{MESSAGE_SELECT} WHERE m.id = ?");
        let row = sqlx::query(&query)
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        let mut message = row
            .as_ref()
            .map(|row| self.message_from_row(row))
            .transpose()?;
        if let Some(message) = message.as_mut() {
            self.hydrate_reply_previews(std::slice::from_mut(message))
                .await?;
        }
        Ok(message)
    }

    /// Fill `Message.reply` for a batch of messages with bounded SQL queries:
    /// one query per `REPLY_TARGET_BATCH` distinct target ids, never one per
    /// message. Targets are restricted to the referring message's own chat so
    /// a corrupt cross-chat `reply_to` cannot leak another conversation.
    /// Deleted/hidden targets become `{ id, deleted: true }`; view-once targets
    /// only expose a neutral label; missing targets fall back to the bridge's
    /// `raw_metadata.quoted_snapshot` (also redacted).
    pub async fn hydrate_reply_previews(&self, messages: &mut [Message]) -> Result<(), AppError> {
        self.hydrate_reply_previews_counted(messages)
            .await
            .map(|_| ())
    }

    /// Same as [`Self::hydrate_reply_previews`], returning the number of
    /// batched target queries so tests can assert there is no N+1 query.
    async fn hydrate_reply_previews_counted(
        &self,
        messages: &mut [Message],
    ) -> Result<usize, AppError> {
        const REPLY_TARGET_BATCH: usize = 100;
        let mut target_queries = 0usize;
        let mut target_ids: Vec<Uuid> = Vec::new();
        let mut seen: HashSet<Uuid> = HashSet::new();
        for message in messages.iter() {
            if let Some(target_id) = message.reply_to {
                if seen.insert(target_id) {
                    target_ids.push(target_id);
                }
            }
        }
        let mut targets: HashMap<Uuid, (Message, bool)> = HashMap::new();
        for chunk in target_ids.chunks(REPLY_TARGET_BATCH) {
            let placeholders = vec!["?"; chunk.len()].join(",");
            let query = format!("{MESSAGE_SELECT} WHERE m.id IN ({placeholders})");
            let mut query = sqlx::query(&query);
            for id in chunk {
                query = query.bind(id.to_string());
            }
            target_queries += 1;
            let rows = query.fetch_all(&self.pool).await?;
            for row in &rows {
                let hidden = row.try_get::<Option<i64>, _>("hidden_at")?.is_some();
                let target = self.message_from_row(row)?;
                targets.insert(target.id, (target, hidden));
            }
        }
        for message in messages.iter_mut() {
            let private_snapshot = quoted_snapshot_from_metadata(message.raw_metadata.as_ref())
                .filter(|snapshot| snapshot.private_reply == Some(true));
            let target = message.reply_to.and_then(|target_id| {
                targets.get(&target_id).filter(|(target, _)| {
                    target.chat_id == message.chat_id
                        || private_snapshot.as_ref().is_some_and(|snapshot| {
                            snapshot.source_message_id == Some(target.id)
                                && snapshot.source_chat_id == Some(target.chat_id)
                        })
                })
            });
            message.reply = match target {
                Some((target, hidden)) => {
                    let mut preview = reply_preview_from_target(target, *hidden);
                    if let Some(snapshot) = private_snapshot.as_ref() {
                        let redacted = preview.deleted
                            || target.view_once
                            || snapshot.view_once == Some(true)
                            || snapshot.deleted == Some(true);
                        enrich_private_reply_preview(&mut preview, snapshot, redacted);
                    }
                    Some(preview)
                }
                None => reply_preview_from_snapshot(message.raw_metadata.as_ref()),
            };
        }
        Ok(target_queries)
    }

    pub async fn list_messages(
        &self,
        chat_id: Uuid,
        before: Option<Uuid>,
        limit: u32,
        include_deleted: bool,
        thread_id: Option<&str>,
    ) -> Result<MessagePage, AppError> {
        let limit = if limit == 0 { 50 } else { limit.min(200) };
        let fetch_limit = i64::from(limit) + 1;
        let thread_clause = if thread_id.is_some() {
            " AND m.thread_id = ?"
        } else {
            ""
        };

        let rows = if let Some(before) = before {
            let cursor_query = if thread_id.is_some() {
                "SELECT timestamp FROM messages WHERE id = ? AND chat_id = ? AND thread_id = ?"
            } else {
                "SELECT timestamp FROM messages WHERE id = ? AND chat_id = ?"
            };
            let mut cursor_query = sqlx::query(cursor_query)
                .bind(before.to_string())
                .bind(chat_id.to_string());
            if let Some(thread_id) = thread_id {
                cursor_query = cursor_query.bind(thread_id);
            }
            let cursor = cursor_query.fetch_optional(&self.pool).await?;
            let Some(cursor) = cursor else {
                return Err(AppError::bad_request("invalid message cursor"));
            };
            let cursor_timestamp: i64 = cursor.try_get("timestamp")?;
            let query = format!(
                "{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.hidden_at IS NULL AND \
                 (m.timestamp < ? OR (m.timestamp = ? AND m.id < ?)){thread_clause} \
                 ORDER BY m.timestamp DESC, m.id DESC LIMIT ?"
            );
            let mut query = sqlx::query(&query)
                .bind(chat_id.to_string())
                .bind(cursor_timestamp)
                .bind(cursor_timestamp)
                .bind(before.to_string());
            if let Some(thread_id) = thread_id {
                query = query.bind(thread_id);
            }
            query.bind(fetch_limit).fetch_all(&self.pool).await?
        } else {
            let query = format!(
                "{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.hidden_at IS NULL{thread_clause} \
                 ORDER BY m.timestamp DESC, m.id DESC LIMIT ?"
            );
            let mut query = sqlx::query(&query).bind(chat_id.to_string());
            if let Some(thread_id) = thread_id {
                query = query.bind(thread_id);
            }
            query.bind(fetch_limit).fetch_all(&self.pool).await?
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
        self.hydrate_reply_previews(&mut messages).await?;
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

    /// One page of a chat's Media tab plus whole-chat counts for every filter.
    ///
    /// Media attachments are classified from their message/media kind (with a
    /// MIME fallback), and text messages contribute each unique http(s) URL.
    /// Hidden tombstones, deleted messages, view-once and ephemeral media are
    /// excluded so hidden media can never surface through this listing.
    pub async fn list_chat_media(
        &self,
        chat_id: Uuid,
        filter: ChatMediaFilter,
        before: Option<&str>,
        limit: u32,
    ) -> Result<ChatMediaPage, AppError> {
        let limit = usize::try_from(limit.clamp(1, 200)).unwrap_or(200);
        // Parse the cursor before touching the index/DB so a bad cursor fails
        // fast without a scan.
        let cursor = match before.map(str::trim).filter(|value| !value.is_empty()) {
            None => None,
            Some(raw) => Some(self.parse_chat_media_cursor(chat_id, raw).await?),
        };
        let (generation, cached) = self.cached_chat_media(chat_id);
        let snapshot = if let Some(snapshot) = cached {
            snapshot
        } else {
            let snapshot = Arc::new(self.build_chat_media_snapshot(chat_id).await?);
            self.store_chat_media(generation, chat_id, Arc::clone(&snapshot));
            snapshot
        };

        let mut items = Vec::with_capacity(limit.min(snapshot.candidates.len()));
        let mut has_more = false;
        let mut next_cursor = None;
        for (item, timestamp_ms, sub_index) in &snapshot.candidates {
            if !filter.matches(item.kind) {
                continue;
            }
            if let Some(cursor) = &cursor {
                if !cursor.is_older(*timestamp_ms, &item.message_id.to_string(), *sub_index) {
                    continue;
                }
            }
            if items.len() >= limit {
                has_more = true;
                break;
            }
            next_cursor = Some(format!("{timestamp_ms}:{}:{sub_index}", item.message_id));
            items.push(item.clone());
        }
        if !has_more {
            next_cursor = None;
        }
        Ok(ChatMediaPage {
            items,
            has_more,
            next_cursor,
            counts: snapshot.counts.clone(),
        })
    }

    fn invalidate_chat_media(&self) {
        let mut cache = self
            .chat_media_cache
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        cache.generation = cache.generation.wrapping_add(1);
        cache.entries.clear();
    }

    fn cached_chat_media(&self, chat_id: Uuid) -> (u64, Option<Arc<ChatMediaSnapshot>>) {
        let mut cache = self
            .chat_media_cache
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let generation = cache.generation;
        cache.tick = cache.tick.wrapping_add(1);
        let tick = cache.tick;
        let snapshot = cache.entries.get_mut(&chat_id).map(|entry| {
            entry.last_used = tick;
            Arc::clone(&entry.snapshot)
        });
        (generation, snapshot)
    }

    fn store_chat_media(&self, generation: u64, chat_id: Uuid, snapshot: Arc<ChatMediaSnapshot>) {
        let mut cache = self
            .chat_media_cache
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if cache.generation != generation {
            return;
        }
        if !cache.entries.contains_key(&chat_id) && cache.entries.len() >= CHAT_MEDIA_CACHE_CHATS {
            if let Some(oldest) = cache
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(id, _)| *id)
            {
                cache.entries.remove(&oldest);
            }
        }
        cache.tick = cache.tick.wrapping_add(1);
        let tick = cache.tick;
        cache.entries.insert(
            chat_id,
            CachedChatMedia {
                last_used: tick,
                snapshot,
            },
        );
    }

    async fn build_chat_media_snapshot(
        &self,
        chat_id: Uuid,
    ) -> Result<ChatMediaSnapshot, AppError> {
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.hidden_at IS NULL \
             AND m.deleted_at IS NULL AND m.view_once = 0 \
             AND (m.media_id IS NOT NULL OR m.kind = 'text') \
             AND (m.media_id IS NULL OR md.id IS NULL \
                  OR (md.view_once = 0 AND md.ephemeral = 0 AND md.expires_at IS NULL)) \
             ORDER BY m.timestamp DESC, m.id DESC"
        );
        let mut stream = sqlx::query(&query)
            .bind(chat_id.to_string())
            .fetch(&self.pool);
        let mut candidates: Vec<(ChatMediaItem, i64, u32)> = Vec::new();
        let mut counts = ChatMediaCounts::default();
        let mut seen_links = HashSet::new();
        while let Some(row) = stream.try_next().await? {
            let message = self.message_from_row(&row)?;
            // A view-once message's text is as private as its media: never
            // extract links or expose the body before the deliberate open.
            if message.view_once {
                continue;
            }
            let timestamp_ms = message.timestamp.timestamp_millis();
            if let Some(media) = message.media.as_ref() {
                let hidden_media = media.view_once || media.ephemeral || media.expires_at.is_some();
                if hidden_media {
                    continue;
                }
                let Some(kind) =
                    classify_chat_media(message.kind, Some(media.kind), Some(&media.mime_type))
                else {
                    continue;
                };
                counts.record(kind);
                candidates.push((
                    ChatMediaItem {
                        message_id: message.id,
                        kind,
                        sender_id: message.sender_id.clone(),
                        sender_name: message.sender_name.clone(),
                        timestamp: message.timestamp,
                        media_id: Some(media.id),
                        media_kind: Some(media.kind),
                        mime_type: Some(media.mime_type.clone()),
                        file_name: crate::models::media_file_name_for_ref(
                            media.file_name.as_deref(),
                            &media.mime_type,
                        ),
                        size_bytes: Some(media.size_bytes),
                        duration_ms: media.duration_ms,
                        thumbnail_available: media.thumbnail_available,
                        text: message.text.clone(),
                        url: None,
                        label: None,
                    },
                    timestamp_ms,
                    0,
                ));
                continue;
            }
            if message.kind != MessageKind::Text {
                continue;
            }
            let Some(text) = message.text.as_deref() else {
                continue;
            };
            if text.trim().is_empty() {
                continue;
            }
            for (offset, link) in extract_links(text).into_iter().enumerate() {
                let sub_index = u32::try_from(offset + 1).unwrap_or(u32::MAX);
                if !seen_links.insert(link.url.clone()) {
                    continue;
                }
                counts.record(ChatMediaItemKind::Link);
                candidates.push((
                    ChatMediaItem {
                        message_id: message.id,
                        kind: ChatMediaItemKind::Link,
                        sender_id: message.sender_id.clone(),
                        sender_name: message.sender_name.clone(),
                        timestamp: message.timestamp,
                        media_id: None,
                        media_kind: None,
                        mime_type: None,
                        file_name: None,
                        size_bytes: None,
                        duration_ms: None,
                        thumbnail_available: false,
                        text: Some(text.to_owned()),
                        url: Some(link.url),
                        label: Some(link.label),
                    },
                    timestamp_ms,
                    sub_index,
                ));
            }
        }
        Ok(ChatMediaSnapshot { counts, candidates })
    }

    async fn parse_chat_media_cursor(
        &self,
        chat_id: Uuid,
        raw: &str,
    ) -> Result<ChatMediaCursor, AppError> {
        if let Some((timestamp, rest)) = raw.split_once(':') {
            if let Some((message_id, sub_index)) = rest.split_once(':') {
                if let (Ok(timestamp_ms), Ok(sub_index)) =
                    (timestamp.parse::<i64>(), sub_index.parse::<u32>())
                {
                    if Uuid::parse_str(message_id).is_ok() {
                        return Ok(ChatMediaCursor::Composite {
                            timestamp_ms,
                            message_id: message_id.to_ascii_lowercase(),
                            sub_index,
                        });
                    }
                }
            }
        }
        if let Ok(timestamp_ms) = raw.parse::<i64>() {
            return Ok(ChatMediaCursor::Timestamp(timestamp_ms));
        }
        if let Ok(timestamp) = chrono::DateTime::parse_from_rfc3339(raw) {
            return Ok(ChatMediaCursor::Timestamp(timestamp.timestamp_millis()));
        }
        if let Ok(id) = Uuid::parse_str(raw) {
            let row = sqlx::query("SELECT timestamp FROM messages WHERE id = ? AND chat_id = ?")
                .bind(id.to_string())
                .bind(chat_id.to_string())
                .fetch_optional(&self.pool)
                .await?;
            let Some(row) = row else {
                return Err(AppError::bad_request("invalid media cursor"));
            };
            let timestamp_ms: i64 = row.try_get("timestamp")?;
            return Ok(ChatMediaCursor::Composite {
                timestamp_ms,
                message_id: id.to_string(),
                sub_index: u32::MAX,
            });
        }
        Err(AppError::bad_request("invalid media cursor"))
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
        self.messages_since_filtered(since_ms, limit.min(1000), None)
            .await
    }

    /// [`Self::messages_since`] with an optional targeted `chat_ids` filter and
    /// room for a `limit + 1` `has_more` probe.
    pub async fn messages_since_filtered(
        &self,
        since_ms: i64,
        limit: u32,
        chat_ids: Option<&[Uuid]>,
    ) -> Result<Vec<Message>, AppError> {
        self.messages_since_after_filtered(since_ms, None, limit, chat_ids)
            .await
    }

    /// [`Self::messages_since_filtered`] with an optional exclusive
    /// `(updated_at, id)` tie-break cursor.
    pub async fn messages_since_after_filtered(
        &self,
        since_ms: i64,
        after: Option<&(i64, String)>,
        limit: u32,
        chat_ids: Option<&[Uuid]>,
    ) -> Result<Vec<Message>, AppError> {
        let limit = i64::from(limit.clamp(1, 1000));
        let mut sql = format!("{MESSAGE_SELECT} WHERE ");
        match after {
            Some(_) => sql.push_str("(m.updated_at > ? OR (m.updated_at = ? AND m.id > ?))"),
            None => sql.push_str("m.updated_at >= ?"),
        }
        sql.push_str(" AND m.hidden_at IS NULL");
        if let Some(ids) = chat_ids {
            if ids.is_empty() {
                return Ok(Vec::new());
            }
            sql.push_str(" AND m.chat_id IN (");
            sql.push_str(&vec!["?"; ids.len()].join(","));
            sql.push(')');
        }
        sql.push_str(" ORDER BY m.updated_at ASC, m.id ASC LIMIT ?");
        let mut query = sqlx::query(&sql);
        query = match after {
            Some((updated_at, id)) => query.bind(*updated_at).bind(*updated_at).bind(id.as_str()),
            None => query.bind(since_ms),
        };
        if let Some(ids) = chat_ids {
            for id in ids {
                query = query.bind(id.to_string());
            }
        }
        let rows = query.bind(limit).fetch_all(&self.pool).await?;
        let mut messages = Vec::with_capacity(rows.len());
        for row in &rows {
            let mut message = self.message_from_row(row)?;
            hide_deleted_content(&mut message);
            messages.push(message);
        }
        self.hydrate_reply_previews(&mut messages).await?;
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

    /// Find a message by the sender's client-generated idempotency key.
    pub async fn find_message_by_client_id(
        &self,
        chat_id: Uuid,
        client_id: &str,
    ) -> Result<Option<Message>, AppError> {
        let query = format!("{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.client_id = ? LIMIT 1");
        let row = sqlx::query(&query)
            .bind(chat_id.to_string())
            .bind(client_id)
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| self.message_from_row(row))
            .transpose()
    }

    /// Find the linked caption row for a split media message by scanning the
    /// chat's outgoing text rows and matching `caption_of`/`media_group_id`
    /// metadata. This is the encrypted-vault fallback used only when the
    /// deterministic caption client id lookup misses; it intentionally has no
    /// timestamp window or row limit so a late caption in a busy chat is still
    /// found.
    pub async fn linked_caption_for(&self, media: &Message) -> Result<Option<Message>, AppError> {
        let group_id = media
            .raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("media_group_id"))
            .and_then(Value::as_str);
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.direction = 'outgoing' \
             AND m.kind = 'text' AND m.id <> ? ORDER BY m.timestamp ASC, m.id ASC"
        );
        let rows = sqlx::query(&query)
            .bind(media.chat_id.to_string())
            .bind(media.id.to_string())
            .fetch_all(&self.pool)
            .await?;
        for row in &rows {
            let candidate = self.message_from_row(row)?;
            let metadata = candidate.raw_metadata.as_ref();
            let role = metadata
                .and_then(|value| value.get("media_group_role"))
                .and_then(Value::as_str);
            if role != Some("caption") {
                continue;
            }
            let caption_of = metadata
                .and_then(|value| value.get("caption_of"))
                .and_then(Value::as_str);
            let candidate_group = metadata
                .and_then(|value| value.get("media_group_id"))
                .and_then(Value::as_str);
            let linked_by_id = caption_of == Some(media.id.to_string().as_str());
            let linked_by_group = group_id.is_some() && candidate_group == group_id;
            if linked_by_id || linked_by_group {
                return Ok(Some(candidate));
            }
        }
        Ok(None)
    }

    /// Find a message by its network id without knowing which chat it landed in.
    ///
    /// A receipt, reaction or edit may name the same conversation with a
    /// different JID form than the row that stored it (WhatsApp addresses a
    /// self chat by LID while the send was keyed by the phone JID, and some
    /// keys carry a `:device` suffix). The remote id of the message itself is
    /// stable, so this is the fallback that keeps the update attached instead
    /// of rejecting the event as "chat not found".
    pub async fn find_message_by_remote_id_any_chat(
        &self,
        remote_id: &str,
        source: Source,
        account_id: Option<Uuid>,
    ) -> Result<Option<Message>, AppError> {
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.remote_id = ? AND m.source = ? \
             AND COALESCE(m.account_id, '') = COALESCE(?, '') \
             ORDER BY m.timestamp DESC, m.id DESC LIMIT 1"
        );
        let row = sqlx::query(&query)
            .bind(remote_id)
            .bind(source.as_str())
            .bind(account_id.map(|id| id.to_string()))
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| self.message_from_row(row))
            .transpose()
    }

    /// Visibility state of every message that references `media_id`.
    ///
    /// Notification thumbnails are fetched without a session, so the serving
    /// route re-checks the owning message and chat: any deleted or hidden copy,
    /// a tombstoned chat, or a view-once attachment makes the media unavailable.
    pub async fn media_message_state(
        &self,
        media_id: Uuid,
    ) -> Result<Option<MediaMessageState>, AppError> {
        let row = sqlx::query(
            "SELECT COUNT(*) AS total, \
                COALESCE(MAX(m.view_once), 0) AS view_once, \
                COALESCE(MAX(CASE WHEN m.deleted_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS deleted, \
                COALESCE(MAX(CASE WHEN m.hidden_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS hidden, \
                COALESCE(MAX(CASE WHEN c.left_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS chat_left \
             FROM messages m LEFT JOIN chats c ON c.id = m.chat_id WHERE m.media_id = ?",
        )
        .bind(media_id.to_string())
        .fetch_one(&self.pool)
        .await?;
        let total: i64 = row.try_get("total")?;
        if total == 0 {
            return Ok(None);
        }
        Ok(Some(MediaMessageState {
            view_once: row.try_get::<i64, _>("view_once")? != 0,
            deleted_or_hidden: row.try_get::<i64, _>("deleted")? != 0
                || row.try_get::<i64, _>("hidden")? != 0,
            chat_left: row.try_get::<i64, _>("chat_left")? != 0,
        }))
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
        self.invalidate_chat_media();
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after update"))
    }

    /// Store the names resolved for `@` mentions at ingest. Empty clears them.
    pub async fn set_message_mentions(
        &self,
        id: Uuid,
        mentions: &[MentionRef],
    ) -> Result<Message, AppError> {
        let serialized = if mentions.is_empty() {
            None
        } else {
            Some(
                serde_json::to_string(mentions)
                    .map_err(|error| AppError::bad_request(format!("invalid mentions: {error}")))?,
            )
        };
        let (stored, encrypted_flag) =
            self.encrypt_text("message.mentions", id, serialized.as_deref())?;
        let result = sqlx::query("UPDATE messages SET mentions = ?, mentions_enc = ? WHERE id = ?")
            .bind(stored.as_deref())
            .bind(encrypted_flag)
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after mentions"))
    }

    /// Every id/name/phone pair a mention in this chat could refer to: the
    /// member list, contacts, and people who wrote here (the only source of
    /// names when `WhatsApp` sends LID-only group metadata).
    pub async fn mention_name_sources(&self, chat_id: Uuid) -> Result<Vec<NameSource>, AppError> {
        let clean = |value: Option<String>| value.as_deref().and_then(valid_contact_name);
        let mut sources = Vec::new();
        let participants = sqlx::query(
            "SELECT remote_id, name, phone_number FROM chat_participants WHERE chat_id = ?",
        )
        .bind(chat_id.to_string())
        .fetch_all(&self.pool)
        .await?;
        for row in participants {
            let id: String = row.try_get("remote_id")?;
            if id.is_empty() || is_non_person_jid(&id) {
                continue;
            }
            sources.push(NameSource {
                id,
                name: clean(row.try_get("name")?),
                phone: row.try_get("phone_number")?,
            });
        }
        let contacts = sqlx::query(
            "SELECT remote_id, name, phone_number FROM contacts \
             WHERE remote_id IS NOT NULL \
             ORDER BY CASE WHEN remote_id LIKE '%@lid' OR remote_id LIKE '%@hosted.lid' \
                           THEN 1 ELSE 0 END, updated_at DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut contact_names: HashMap<String, String> = HashMap::new();
        for row in contacts {
            let id: String = row.try_get("remote_id")?;
            if id.is_empty() || is_non_person_jid(&id) {
                continue;
            }
            let name = clean(row.try_get("name")?);
            let phone: Option<String> = row.try_get("phone_number")?;
            if let Some(name) = name.as_ref() {
                if !is_lid_remote(&id) {
                    contact_names
                        .entry(id.clone())
                        .or_insert_with(|| name.clone());
                }
            }
            sources.push(NameSource { id, name, phone });
        }
        // After LID duplicates are merged away, expose each alias spelling
        // with its canonical contact's valid name so `@<lid token>` resolves.
        let alias_rows = sqlx::query(
            "SELECT remote_id, canonical_remote_id FROM chat_aliases \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        for row in alias_rows {
            let remote: String = row.try_get("remote_id")?;
            let canonical: String = row.try_get("canonical_remote_id")?;
            if is_non_person_jid(&remote) || is_non_person_jid(&canonical) {
                continue;
            }
            if let Some(name) = contact_names.get(&canonical) {
                sources.push(NameSource {
                    id: remote,
                    name: Some(name.clone()),
                    phone: phone_from_phone_remote(&canonical),
                });
            }
        }
        let senders = sqlx::query(
            "SELECT sender_id AS remote_id, MAX(sender_name) AS name FROM messages \
             WHERE chat_id = ? AND sender_id IS NOT NULL AND sender_name IS NOT NULL \
               AND TRIM(sender_name) <> '' \
             GROUP BY sender_id",
        )
        .bind(chat_id.to_string())
        .fetch_all(&self.pool)
        .await?;
        for row in senders {
            let id: String = row.try_get("remote_id")?;
            if id.is_empty() || is_non_person_jid(&id) {
                continue;
            }
            let name = clean(row.try_get("name")?);
            if name.is_none() {
                continue;
            }
            sources.push(NameSource {
                id,
                name,
                phone: None,
            });
        }
        Ok(sources)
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
        self.invalidate_chat_media();
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after delete"))
    }

    /// Hide an already-deleted tombstone from this user's lists.
    ///
    /// The delete metadata is left exactly as it was: the row is still a
    /// tombstone for everyone, and a later reveal can still read it. Only the
    /// per-user `hidden_at` marker is set, and every listing filters it out.
    pub async fn mark_hidden(&self, id: Uuid) -> Result<Message, AppError> {
        let result = sqlx::query("UPDATE messages SET hidden_at = ?, updated_at = ? WHERE id = ?")
            .bind(now_ms())
            .bind(now_ms())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.invalidate_chat_media();
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after hiding"))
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
        self.invalidate_chat_media();
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after view"))
    }

    /// Attach the bridge-native id after a successful send. Kept separate from
    /// `insert_message` because the id is only known once the bridge replies.
    ///
    /// Returns the id of the row that ends up owning `remote_id`. Normally that
    /// is `id` itself. The bridge can echo the same network message back before
    /// this update runs (`messages.upsert` is not filtered by `fromMe`), and the
    /// echo then already owns the id. That race is resolved deterministically:
    ///
    /// - the row that already owns the id keeps it and is never overwritten;
    /// - the pending row has no id of its own, so it is a duplicate placeholder
    ///   for that same network message: its media is merged into the owner when
    ///   the echo has none, the placeholder is deleted, and the owner's id is
    ///   returned so callers stop writing to the dropped row;
    /// - a row that already owns a *different* id is a genuine duplicate and is
    ///   left alone (logged), never silently reassigned.
    ///
    /// A unique violation is therefore no longer a 500 for a message that was
    /// in fact delivered.
    pub async fn set_remote_id(&self, id: Uuid, remote_id: &str) -> Result<Uuid, AppError> {
        let pending =
            sqlx::query("SELECT chat_id, remote_id, timestamp FROM messages WHERE id = ?")
                .bind(id.to_string())
                .fetch_optional(&self.pool)
                .await?
                .ok_or_else(|| AppError::not_found("message not found"))?;
        let chat_id: String = pending.try_get("chat_id")?;
        let current: Option<String> = pending.try_get("remote_id")?;
        let timestamp: i64 = pending.try_get("timestamp")?;

        match current.as_deref() {
            Some(existing) if existing == remote_id => return Ok(id),
            Some(existing) => {
                // Never replace a different network id: it addresses another
                // WhatsApp message and would make the row unsendable/undeletable.
                tracing::warn!(
                    message_id = %id,
                    %remote_id,
                    existing,
                    "message already has a different remote id"
                );
                return Ok(id);
            }
            None => {}
        }

        let result =
            sqlx::query("UPDATE messages SET remote_id = ? WHERE id = ? AND remote_id IS NULL")
                .bind(remote_id)
                .bind(id.to_string())
                .execute(&self.pool)
                .await;

        match result {
            Ok(result) if result.rows_affected() > 0 => Ok(id),
            Ok(_) => {
                // Another writer changed the row between the read and here.
                let current: Option<Option<String>> =
                    sqlx::query_scalar("SELECT remote_id FROM messages WHERE id = ?")
                        .bind(id.to_string())
                        .fetch_optional(&self.pool)
                        .await?;
                match current {
                    None => Err(AppError::not_found("message not found")),
                    Some(Some(existing)) if existing == remote_id => Ok(id),
                    Some(Some(existing)) => {
                        tracing::warn!(
                            message_id = %id,
                            %remote_id,
                            existing,
                            "message already has a different remote id"
                        );
                        Ok(id)
                    }
                    Some(None) => Err(AppError::internal("remote_id update matched no row")),
                }
            }
            Err(error) if is_unique_violation(&error) => {
                tracing::warn!(message_id = %id, %remote_id, "remote_id already owned — send/echo race");
                let owner =
                    sqlx::query("SELECT id FROM messages WHERE chat_id = ? AND remote_id = ?")
                        .bind(&chat_id)
                        .bind(remote_id)
                        .fetch_optional(&self.pool)
                        .await?;
                let Some(owner) = owner else {
                    // The winner was deleted between the UPDATE and this read.
                    return Err(AppError::conflict("message already exists"));
                };
                let owner_id: String = owner.try_get("id")?;
                let owner_id = Uuid::parse_str(&owner_id).unwrap_or(id);
                if owner_id == id {
                    return Ok(id);
                }
                let placeholder = self.get_message(id).await?;
                let owner_before = self.get_message(owner_id).await?;
                // Only a placeholder (no id of its own) may be dropped; if the
                // row changed under us, keep it and report the id we own.
                let deleted =
                    sqlx::query("DELETE FROM messages WHERE id = ? AND remote_id IS NULL")
                        .bind(id.to_string())
                        .execute(&self.pool)
                        .await?;
                if deleted.rows_affected() == 0 {
                    tracing::warn!(message_id = %id, %remote_id, "pending row changed before it could be dropped");
                    return Ok(id);
                }
                self.invalidate_chat_media();
                if let (Some(placeholder), Some(owner_before)) = (placeholder, owner_before) {
                    // The echo row that won the race belongs to the same send as
                    // the optimistic placeholder. Preserve the sender's
                    // identity and description so a retry by client_id still
                    // finds the row and clients keep their optimistic bubble.
                    if owner_before.media.is_none() {
                        if let Some(media) = placeholder.media.as_ref() {
                            sqlx::query(
                                "UPDATE messages SET media_id = ?, updated_at = ? \
                                 WHERE id = ? AND media_id IS NULL",
                            )
                            .bind(media.id.to_string())
                            .bind(now_ms())
                            .bind(owner_id.to_string())
                            .execute(&self.pool)
                            .await?;
                            self.invalidate_chat_media();
                        }
                    }
                    if owner_before.client_id.is_none() {
                        if let Some(client_id) = placeholder.client_id.as_deref() {
                            let result = sqlx::query(
                                "UPDATE messages SET client_id = ?, updated_at = ? \
                                 WHERE id = ? AND client_id IS NULL",
                            )
                            .bind(client_id)
                            .bind(now_ms())
                            .bind(owner_id.to_string())
                            .execute(&self.pool)
                            .await;
                            if let Err(error) = result {
                                if is_unique_violation(&error) {
                                    tracing::warn!(
                                        message_id = %id,
                                        owner_id = %owner_id,
                                        "could not copy client id onto echo owner"
                                    );
                                } else {
                                    return Err(error.into());
                                }
                            }
                        }
                    }
                    if owner_before.text.is_none() {
                        if let Some(text) = placeholder.text.as_deref() {
                            let (encrypted, flag) =
                                self.encrypt_text("message.text", owner_id, Some(text))?;
                            sqlx::query(
                                "UPDATE messages SET text = ?, text_enc = ?, updated_at = ? \
                                 WHERE id = ? AND text IS NULL",
                            )
                            .bind(encrypted.as_deref())
                            .bind(flag)
                            .bind(now_ms())
                            .bind(owner_id.to_string())
                            .execute(&self.pool)
                            .await?;
                        }
                    }
                    if owner_before.reply_to.is_none() {
                        if let Some(reply_to) = placeholder.reply_to {
                            sqlx::query(
                                "UPDATE messages SET reply_to = ?, updated_at = ? \
                                 WHERE id = ? AND reply_to IS NULL",
                            )
                            .bind(reply_to.to_string())
                            .bind(now_ms())
                            .bind(owner_id.to_string())
                            .execute(&self.pool)
                            .await?;
                        }
                    }
                    if owner_before.mentions.is_empty() && !placeholder.mentions.is_empty() {
                        self.set_message_mentions(owner_id, &placeholder.mentions)
                            .await?;
                    }
                    if let Some(placeholder_meta) = placeholder.raw_metadata.as_ref() {
                        let before_meta = owner_before
                            .raw_metadata
                            .clone()
                            .unwrap_or_else(|| serde_json::json!({}));
                        let mut merged = before_meta.clone();
                        let mut changed_metadata = false;
                        if let Some(owner_map) = merged.as_object_mut() {
                            if let Some(ph_map) = placeholder_meta.as_object() {
                                let placeholder_private = ph_map
                                    .get(QUOTED_SNAPSHOT_METADATA_KEY)
                                    .and_then(|value| value.get("private_reply"))
                                    .and_then(Value::as_bool)
                                    == Some(true);
                                for (key, value) in ph_map {
                                    // `send_error` describes the placeholder's
                                    // old failure; the owner is the delivered
                                    // echo and must not inherit it.
                                    if key == "send_error" {
                                        continue;
                                    }
                                    // A server-built private-reply snapshot is
                                    // authoritative over the echo's generic
                                    // quote snapshot; without it the DM quote
                                    // would lose its cross-chat fields.
                                    if key == QUOTED_SNAPSHOT_METADATA_KEY && placeholder_private {
                                        owner_map.insert(key.clone(), value.clone());
                                        changed_metadata = true;
                                        continue;
                                    }
                                    if !owner_map.contains_key(key) {
                                        owner_map.insert(key.clone(), value.clone());
                                        changed_metadata = true;
                                    }
                                }
                            }
                        }
                        if changed_metadata {
                            self.set_raw_metadata(owner_id, &merged).await?;
                        }
                    }
                }
                // The placeholder was just inserted, so it can be the chat's
                // newest row; point the denormalized ordering column at what is
                // actually left rather than at a deleted timestamp.
                sqlx::query(
                    "UPDATE chats SET last_message_at = \
                       (SELECT MAX(m.timestamp) FROM messages m WHERE m.chat_id = ?) \
                     WHERE id = ? AND last_message_at = ?",
                )
                .bind(&chat_id)
                .bind(&chat_id)
                .bind(timestamp)
                .execute(&self.pool)
                .await?;
                Ok(owner_id)
            }
            Err(error) => Err(error.into()),
        }
    }

    /// Copy the sender's idempotency key onto a row that lacks one (for
    /// example an echo that landed before the send response). A collision with
    /// another row is left alone; identity is best-effort, not worth dropping
    /// a delivered message for.
    pub async fn set_client_id(&self, id: Uuid, client_id: &str) -> Result<(), AppError> {
        let result = sqlx::query(
            "UPDATE messages SET client_id = ?, updated_at = ? \
             WHERE id = ? AND (client_id IS NULL OR TRIM(client_id) = '')",
        )
        .bind(client_id)
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await;
        match result {
            Ok(_) => Ok(()),
            Err(error) if is_unique_violation(&error) => {
                tracing::warn!(message_id = %id, "client id already owned by another row");
                Ok(())
            }
            Err(error) => Err(error.into()),
        }
    }

    /// Point an existing outgoing row at the network id carried by its echo.
    ///
    /// New remote ids are accepted when the row had none or was still
    /// unconfirmed (`failed`/`pending`); a row already acknowledged keeps its
    /// original id. Returns whether the remote id changed.
    pub async fn reconcile_echo_remote_id(
        &self,
        id: Uuid,
        remote_id: &str,
    ) -> Result<bool, AppError> {
        self.reconcile_echo_remote_id_with(id, remote_id, false)
            .await
    }

    /// Same as [`Self::reconcile_echo_remote_id`], optionally letting an
    /// authoritative non-pending echo re-point an immediately-accepted `sent`
    /// row. Rows already promoted to delivered/read keep their original id.
    pub async fn reconcile_echo_remote_id_with(
        &self,
        id: Uuid,
        remote_id: &str,
        replace_sent: bool,
    ) -> Result<bool, AppError> {
        let row = sqlx::query("SELECT remote_id, status FROM messages WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| AppError::not_found("message not found"))?;
        let current: Option<String> = row.try_get("remote_id")?;
        if current.as_deref() == Some(remote_id) {
            return Ok(false);
        }
        let status: String = row.try_get("status")?;
        let replace = current
            .as_deref()
            .is_none_or(|value| value.trim().is_empty())
            || matches!(status.as_str(), "failed" | "pending")
            || (replace_sent && status == DeliveryStatus::Sent.as_str());
        if !replace {
            return Ok(false);
        }
        let result = sqlx::query("UPDATE messages SET remote_id = ?, updated_at = ? WHERE id = ?")
            .bind(remote_id)
            .bind(now_ms())
            .bind(id.to_string())
            .execute(&self.pool)
            .await;
        match result {
            Ok(_) => Ok(true),
            Err(error) if is_unique_violation(&error) => {
                tracing::warn!(
                    message_id = %id,
                    %remote_id,
                    "echo remote id already owned by another row"
                );
                Ok(false)
            }
            Err(error) => Err(error.into()),
        }
    }

    /// The network id of a delivered message, or `None` when it never reached
    /// the source (a queued or failed send stores NULL). An empty id is treated
    /// as "not delivered" so a caller never addresses a remote message as `""`.
    pub async fn get_remote_id(&self, id: Uuid) -> Result<Option<String>, AppError> {
        let row = sqlx::query("SELECT remote_id FROM messages WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        let remote_id: Option<String> = match row {
            Some(row) => row.try_get("remote_id")?,
            None => None,
        };
        Ok(remote_id.filter(|remote_id| !remote_id.is_empty()))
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

    /// Attach media to a message that was stored before its bytes arrived
    /// (the bridge retries uploads that failed while the vault was locked).
    pub async fn set_message_media(&self, id: Uuid, media_id: Uuid) -> Result<Message, AppError> {
        let result = sqlx::query("UPDATE messages SET media_id = ?, updated_at = ? WHERE id = ?")
            .bind(media_id.to_string())
            .bind(now_ms())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.invalidate_chat_media();
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after media attach"))
    }

    /// Messages that carry media but were stored without bytes (images,
    /// videos, stickers, documents and audio). The bridge walks this list to
    /// backfill what a skipped history sync or an expired URL lost.
    ///
    /// Newest first, paged by `(timestamp, remote_id)` so a restart resumes
    /// exactly where it stopped and never re-downloads what already exists.
    pub async fn messages_missing_media(
        &self,
        limit: u32,
        before: Option<(i64, &str)>,
    ) -> Result<Vec<MissingMediaMessage>, AppError> {
        let limit = i64::from(limit.clamp(1, 200));
        let cursor_clause = if before.is_some() {
            " AND (m.timestamp < ? OR (m.timestamp = ? AND m.remote_id < ?))"
        } else {
            ""
        };
        let query = format!(
            "SELECT c.remote_id AS chat_remote_id, m.remote_id, m.kind, m.timestamp, \
             m.direction FROM messages m JOIN chats c ON c.id = m.chat_id \
             WHERE m.media_id IS NULL AND m.deleted_at IS NULL \
             AND c.remote_id IS NOT NULL AND m.remote_id IS NOT NULL \
             AND m.kind IN ('image', 'video', 'audio', 'document', 'sticker'){cursor_clause} \
             ORDER BY m.timestamp DESC, m.remote_id DESC LIMIT ?"
        );
        let mut query = sqlx::query(&query);
        if let Some((timestamp, remote_id)) = before {
            query = query.bind(timestamp).bind(timestamp).bind(remote_id);
        }
        let rows = query.bind(limit).fetch_all(&self.pool).await?;
        let mut items = Vec::with_capacity(rows.len());
        for row in rows {
            items.push(MissingMediaMessage {
                chat_remote_id: row.try_get("chat_remote_id")?,
                message_remote_id: row.try_get("remote_id")?,
                kind: row.try_get("kind")?,
                timestamp: row.try_get("timestamp")?,
                from_me: row.try_get::<String, _>("direction")? == Direction::Outgoing.as_str(),
            });
        }
        Ok(items)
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

    /// Move a `failed` message back to `pending` so one retry takes ownership.
    ///
    /// Returns `true` only for the caller that performed the transition; a
    /// concurrent retry gets `false` and must return the existing row without
    /// sending it through the bridge a second time.
    ///
    /// A failed row that already has a bridge remote id was dispatched: it is
    /// reconciled to `sent` (and its false `send_error` cleared) instead of
    /// being claimed for a resend. This makes every retry path idempotent even
    /// when a delayed receipt or a relaxed expiry marked the row failed.
    pub async fn claim_failed_retry(&self, id: Uuid) -> Result<bool, AppError> {
        let result = sqlx::query(
            "UPDATE messages SET status = ?, updated_at = ? WHERE id = ? AND status = ? \
             AND (remote_id IS NULL OR TRIM(remote_id) = '')",
        )
        .bind(DeliveryStatus::Pending.as_str())
        .bind(now_ms())
        .bind(id.to_string())
        .bind(DeliveryStatus::Failed.as_str())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() > 0 {
            self.clear_send_error_metadata(id).await?;
            return Ok(true);
        }
        let row = sqlx::query("SELECT status, remote_id FROM messages WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        let Some(row) = row else {
            return Ok(false);
        };
        let status: String = row.try_get("status")?;
        let remote_id: Option<String> = row.try_get("remote_id")?;
        let dispatched = remote_id.is_some_and(|value| !value.trim().is_empty());
        if status == DeliveryStatus::Failed.as_str() && dispatched {
            sqlx::query(
                "UPDATE messages SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
            )
            .bind(DeliveryStatus::Sent.as_str())
            .bind(now_ms())
            .bind(id.to_string())
            .bind(DeliveryStatus::Failed.as_str())
            .execute(&self.pool)
            .await?;
            self.clear_send_error_metadata(id).await?;
        }
        Ok(false)
    }

    /// Claim a pending row with no bridge id for idempotent recovery.
    ///
    /// The caller already holds the per-`(chat, client_id)` send gate, so no
    /// other dispatch for this client id can be in flight in this process. The
    /// `updated_at` CAS still makes the transition atomic across any other
    /// writer, and stale `send_error` metadata is cleared before the retry
    /// dispatches. Status stays `pending` because the row was never rejected;
    /// only the owner of this claim may call the bridge.
    pub async fn claim_pending_retry(
        &self,
        id: Uuid,
        expected_updated_at_ms: i64,
    ) -> Result<bool, AppError> {
        let claimed_at = now_ms().max(expected_updated_at_ms.saturating_add(1));
        let result = sqlx::query(
            "UPDATE messages SET status = ?, updated_at = ? WHERE id = ? AND status = ? \
             AND (remote_id IS NULL OR TRIM(remote_id) = '') AND updated_at = ?",
        )
        .bind(DeliveryStatus::Pending.as_str())
        .bind(claimed_at)
        .bind(id.to_string())
        .bind(DeliveryStatus::Pending.as_str())
        .bind(expected_updated_at_ms)
        .execute(&self.pool)
        .await?;
        if result.rows_affected() > 0 {
            self.clear_send_error_metadata(id).await?;
            return Ok(true);
        }
        Ok(false)
    }

    async fn clear_send_error_metadata(&self, id: Uuid) -> Result<(), AppError> {
        let Some(message) = self.get_message(id).await? else {
            return Ok(());
        };
        let Some(metadata) = message.raw_metadata.as_ref() else {
            return Ok(());
        };
        let Some(object) = metadata.as_object() else {
            return Ok(());
        };
        if !object.contains_key("send_error") {
            return Ok(());
        }
        let mut cleaned = metadata.clone();
        if let Some(map) = cleaned.as_object_mut() {
            map.remove("send_error");
        }
        self.set_raw_metadata(id, &cleaned).await
    }

    /// Move a message's delivery status forward, never back.
    ///
    /// Returns whether the row changed. A receipt can arrive twice, out of
    /// order, or from a second device; a `delivered` after a `read` must not
    /// clear the read state, and an equal status is a no-op.
    ///
    /// `failed` is the exception to the rank order. It means the bridge learned
    /// WhatsApp rejected this device's send, so it outranks every optimistic
    /// state we may already have recorded — the sender's own echo can show
    /// `sent`, `delivered` or even `read` while nobody can decrypt the message.
    /// It is not terminal either: WhatsApp can be asked to resend, and a later
    /// `sent`/`delivered`/`read` means that retry reached the recipients, so it
    /// may replace `failed`. A stale `pending` echo may not: only a real ack
    /// clears "Not sent".
    pub async fn promote_status(&self, id: Uuid, status: DeliveryStatus) -> Result<bool, AppError> {
        let result = sqlx::query(
            "UPDATE messages SET status = ?, updated_at = ? WHERE id = ? AND (\
             (? = 'failed' AND status != 'failed') \
             OR (status = 'failed' AND ? IN ('sent', 'delivered', 'read')) \
             OR (? != 'failed' AND status != 'failed' AND (\
               CASE status \
                 WHEN 'pending' THEN 1 WHEN 'sent' THEN 2 \
                 WHEN 'delivered' THEN 3 WHEN 'read' THEN 4 ELSE 0 END) < ?))",
        )
        .bind(status.as_str())
        .bind(now_ms())
        .bind(id.to_string())
        .bind(status.as_str())
        .bind(status.as_str())
        .bind(status.as_str())
        .bind(status.rank())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    /// Fail outgoing messages that waited for a bridge response since before
    /// `cutoff_ms` and never received a bridge id.
    ///
    /// A row with a non-null `remote_id` was dispatched: WhatsApp receipts are
    /// often delayed or absent for media and group sends, so it must never turn
    /// into a retryable "Not sent" failure. Such rows are settled separately by
    /// [`Self::promote_dispatched_outgoing`]. Only rows with no bridge id can
    /// expire, and they carry a distinct `send_error.code = "unconfirmed"` so
    /// clients can tell an unanswered send from a rejected one.
    pub async fn expire_pending_outgoing(&self, cutoff_ms: i64) -> Result<Vec<Uuid>, AppError> {
        let rows = sqlx::query(
            "UPDATE messages SET status = 'failed', updated_at = ? \
             WHERE direction = 'outgoing' AND status = 'pending' AND source <> 'sms' \
               AND (remote_id IS NULL OR TRIM(remote_id) = '') AND timestamp < ? \
             RETURNING id",
        )
        .bind(now_ms())
        .bind(cutoff_ms)
        .fetch_all(&self.pool)
        .await?;
        let mut ids = Vec::with_capacity(rows.len());
        for row in rows {
            let id: String = row.try_get("id")?;
            if let Ok(id) = Uuid::parse_str(&id) {
                ids.push(id);
            }
        }
        let at = chrono::Utc::now().to_rfc3339();
        for id in &ids {
            let Some(message) = self.get_message(*id).await? else {
                continue;
            };
            let mut metadata = message
                .raw_metadata
                .clone()
                .unwrap_or_else(|| serde_json::json!({}));
            if let Some(object) = metadata.as_object_mut() {
                object.insert(
                    "send_error".to_owned(),
                    serde_json::json!({
                        "code": "unconfirmed",
                        "message": "no send response from the bridge",
                        "at": at,
                    }),
                );
            }
            self.set_raw_metadata(*id, &metadata).await?;
        }
        Ok(ids)
    }

    /// Settle outgoing messages that have a bridge id but no receipt yet.
    ///
    /// They were dispatched, so after the ack window they become `sent` rather
    /// than failed; a later receipt can still promote them to delivered/read.
    pub async fn promote_dispatched_outgoing(&self, cutoff_ms: i64) -> Result<Vec<Uuid>, AppError> {
        let rows = sqlx::query(
            "UPDATE messages SET status = 'sent', updated_at = ? \
             WHERE direction = 'outgoing' AND status = 'pending' AND source <> 'sms' \
               AND remote_id IS NOT NULL AND TRIM(remote_id) <> '' AND timestamp < ? \
             RETURNING id",
        )
        .bind(now_ms())
        .bind(cutoff_ms)
        .fetch_all(&self.pool)
        .await?;
        let mut ids = Vec::with_capacity(rows.len());
        for row in rows {
            let id: String = row.try_get("id")?;
            if let Ok(id) = Uuid::parse_str(&id) {
                ids.push(id);
            }
        }
        for id in &ids {
            self.clear_send_error_metadata(*id).await?;
        }
        Ok(ids)
    }

    /// Record who read a message, idempotently.
    ///
    /// WhatsApp replays receipts after a reconnect and can deliver the same
    /// reader twice with different timestamps. The primary key is
    /// `(message, reader)`, `read_at` only moves forward and a nameless replay
    /// never clears a name resolved earlier.
    /// Drop every reader row for one message. Used when a message moves from
    /// delivered to read so reader rows stored by an older bridge from a
    /// delivery ack cannot survive beside the real readers.
    pub async fn clear_message_reads(&self, message_id: Uuid) -> Result<(), AppError> {
        sqlx::query("DELETE FROM message_reads WHERE message_id = ?")
            .bind(message_id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Every stored reader for one message, oldest first.
    pub async fn list_message_reads(&self, message_id: Uuid) -> Result<Vec<MessageRead>, AppError> {
        let rows = sqlx::query(
            "SELECT reader_remote_id, reader_name, read_at FROM message_reads \
             WHERE message_id = ? ORDER BY read_at ASC, reader_remote_id ASC",
        )
        .bind(message_id.to_string())
        .fetch_all(&self.pool)
        .await?;
        let mut reads = Vec::with_capacity(rows.len());
        for row in rows {
            reads.push(MessageRead {
                remote_id: row.try_get("reader_remote_id")?,
                name: row.try_get("reader_name")?,
                read_at: from_ms(row.try_get("read_at")?),
            });
        }
        Ok(reads)
    }

    pub async fn record_message_reads(
        &self,
        message_id: Uuid,
        readers: &[MessageRead],
    ) -> Result<(), AppError> {
        if readers.is_empty() {
            return Ok(());
        }
        let mut tx = self.pool.begin().await?;
        for reader in readers {
            sqlx::query(
                "INSERT INTO message_reads (message_id, reader_remote_id, reader_name, read_at) \
                 VALUES (?, ?, ?, ?) \
                 ON CONFLICT(message_id, reader_remote_id) DO UPDATE SET \
                   read_at = MAX(message_reads.read_at, excluded.read_at), \
                   reader_name = COALESCE(excluded.reader_name, message_reads.reader_name)",
            )
            .bind(message_id.to_string())
            .bind(&reader.remote_id)
            .bind(reader.name.as_deref())
            .bind(to_ms(reader.read_at))
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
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

    /// Mark an owner reveal of deleted/view-once content. Returns the message
    /// with content still available; callers decide what to show.
    pub async fn mark_revealed(
        &self,
        id: Uuid,
        at: chrono::DateTime<chrono::Utc>,
    ) -> Result<Message, AppError> {
        let result =
            sqlx::query("UPDATE messages SET revealed_at = ?, updated_at = ? WHERE id = ?")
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
            .ok_or_else(|| AppError::internal("message disappeared after reveal"))
    }

    pub async fn set_starred(&self, id: Uuid, starred: bool) -> Result<Message, AppError> {
        let result = sqlx::query("UPDATE messages SET starred = ?, updated_at = ? WHERE id = ?")
            .bind(i64::from(starred))
            .bind(now_ms())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after star"))
    }

    /// Store a message pin (or refresh its duration) and bump both the message
    /// and its chat sync cursors so `/sync` returns the change.
    pub async fn set_message_pin(
        &self,
        id: Uuid,
        pinned_at: chrono::DateTime<chrono::Utc>,
        pinned_until: Option<chrono::DateTime<chrono::Utc>>,
        pinned_by: Option<&str>,
    ) -> Result<Message, AppError> {
        let at_ms = now_ms();
        let result = sqlx::query(
            "UPDATE messages SET pinned_at = ?, pinned_until = ?, pinned_by = ?, updated_at = ? \
             WHERE id = ?",
        )
        .bind(to_ms(pinned_at))
        .bind(pinned_until.map(to_ms))
        .bind(pinned_by)
        .bind(at_ms)
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.bump_chat_updated_at_for_message(id, at_ms).await?;
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after pin"))
    }

    /// Clear all pin fields and bump message + chat sync cursors.
    pub async fn clear_message_pin(&self, id: Uuid) -> Result<Message, AppError> {
        let at_ms = now_ms();
        let result = sqlx::query(
            "UPDATE messages SET pinned_at = NULL, pinned_until = NULL, pinned_by = NULL, \
             updated_at = ? WHERE id = ?",
        )
        .bind(at_ms)
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.bump_chat_updated_at_for_message(id, at_ms).await?;
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after unpin"))
    }

    async fn bump_chat_updated_at_for_message(
        &self,
        message_id: Uuid,
        at_ms: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE chats SET updated_at = ? \
             WHERE id = (SELECT chat_id FROM messages WHERE id = ?)",
        )
        .bind(at_ms)
        .bind(message_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Active pinned messages for a chat, newest pin first.
    pub async fn list_pinned_messages(
        &self,
        chat_id: Uuid,
        now_ms: i64,
        limit: u32,
    ) -> Result<Vec<Message>, AppError> {
        let limit = i64::from(limit.clamp(1, 50));
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.pinned_at IS NOT NULL \
             AND (m.pinned_until IS NULL OR m.pinned_until > ?) \
             AND m.deleted_at IS NULL AND m.hidden_at IS NULL \
             ORDER BY m.pinned_at DESC, m.id DESC LIMIT ?"
        );
        let rows = sqlx::query(&query)
            .bind(chat_id.to_string())
            .bind(now_ms)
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

    /// Count active pins in a chat, optionally excluding one message (so
    /// refreshing the same pin does not count against the limit).
    pub async fn active_pin_count(
        &self,
        chat_id: Uuid,
        exclude_id: Option<Uuid>,
        now_ms: i64,
    ) -> Result<usize, AppError> {
        let count: i64 = if let Some(exclude_id) = exclude_id {
            sqlx::query_scalar(
                "SELECT COUNT(*) FROM messages WHERE chat_id = ? AND id <> ? \
                 AND pinned_at IS NOT NULL AND (pinned_until IS NULL OR pinned_until > ?) \
                 AND deleted_at IS NULL AND hidden_at IS NULL",
            )
            .bind(chat_id.to_string())
            .bind(exclude_id.to_string())
            .bind(now_ms)
            .fetch_one(&self.pool)
            .await?
        } else {
            sqlx::query_scalar(
                "SELECT COUNT(*) FROM messages WHERE chat_id = ? \
                 AND pinned_at IS NOT NULL AND (pinned_until IS NULL OR pinned_until > ?) \
                 AND deleted_at IS NULL AND hidden_at IS NULL",
            )
            .bind(chat_id.to_string())
            .bind(now_ms)
            .fetch_one(&self.pool)
            .await?
        };
        Ok(usize::try_from(count).unwrap_or(0))
    }

    /// Clear pins whose deadline passed and bump message + chat sync cursors.
    /// Returns the updated messages so callers can broadcast them.
    pub async fn expire_message_pins(&self, now_ms: i64) -> Result<Vec<Message>, AppError> {
        let rows = sqlx::query(
            "SELECT id, chat_id FROM messages \
             WHERE pinned_until IS NOT NULL AND pinned_until <= ?",
        )
        .bind(now_ms)
        .fetch_all(&self.pool)
        .await?;
        let mut expired = Vec::with_capacity(rows.len());
        for row in &rows {
            let id: String = row.try_get("id")?;
            let chat_id: String = row.try_get("chat_id")?;
            let result = sqlx::query(
                "UPDATE messages SET pinned_at = NULL, pinned_until = NULL, pinned_by = NULL, \
                 updated_at = ? WHERE id = ? AND pinned_until IS NOT NULL AND pinned_until <= ?",
            )
            .bind(now_ms)
            .bind(&id)
            .bind(now_ms)
            .execute(&self.pool)
            .await?;
            if result.rows_affected() == 0 {
                continue;
            }
            sqlx::query("UPDATE chats SET updated_at = ? WHERE id = ?")
                .bind(now_ms)
                .bind(&chat_id)
                .execute(&self.pool)
                .await?;
            let id = Uuid::parse_str(&id)
                .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
            if let Some(message) = self.get_message(id).await? {
                expired.push(message);
            }
        }
        Ok(expired)
    }

    /// Chat ids owned by a bridge account, used to tell connected clients that
    /// the conversations disappeared.
    pub async fn chat_ids_for_account(&self, account_id: Uuid) -> Result<Vec<Uuid>, AppError> {
        let rows: Vec<String> = sqlx::query_scalar("SELECT id FROM chats WHERE account_id = ?")
            .bind(account_id.to_string())
            .fetch_all(&self.pool)
            .await?;
        rows.into_iter()
            .map(|id| {
                Uuid::parse_str(&id)
                    .map_err(|error| AppError::internal(format_args!("invalid chat id: {error}")))
            })
            .collect()
    }

    /// Delete every chat owned by a bridge account, then the media rows and
    /// files that only those chats referenced. Messages are removed by the
    /// `ON DELETE CASCADE` foreign key. Used when the account is deleted so its
    /// conversations do not become stranded and its attachments do not leak
    /// disk forever.
    pub async fn delete_account_chats_and_media(&self, account_id: Uuid) -> Result<u64, AppError> {
        let media_ids: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT m.media_id FROM messages m \
             JOIN chats c ON c.id = m.chat_id \
             WHERE c.account_id = ? AND m.media_id IS NOT NULL",
        )
        .bind(account_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        let result = sqlx::query("DELETE FROM chats WHERE account_id = ?")
            .bind(account_id.to_string())
            .execute(&self.pool)
            .await?;

        for media_id in media_ids {
            let id = Uuid::parse_str(&media_id)
                .map_err(|error| AppError::internal(format_args!("invalid media id: {error}")))?;
            // Only remove media that no remaining message references (a media
            // row can be attached to more than one message).
            let removed = sqlx::query(
                "DELETE FROM media WHERE id = ? AND NOT EXISTS \
                 (SELECT 1 FROM messages WHERE media_id = ?)",
            )
            .bind(&media_id)
            .bind(&media_id)
            .execute(&self.pool)
            .await?;
            if removed.rows_affected() > 0 {
                // A missing file is fine; the row is what holds the reference.
                let _ = self.delete_media_file(id);
            }
        }
        if result.rows_affected() > 0 {
            self.invalidate_chat_media();
        }
        Ok(result.rows_affected())
    }

    /// Saved (starred) messages across every chat, newest save first.
    ///
    /// `offset` paginates a stable-ish snapshot: unstarring a message while
    /// paging can shift later rows, which is acceptable for a personal saved
    /// list. Deleted content is hidden unless the caller asks for it.
    pub async fn list_starred_messages(
        &self,
        limit: u32,
        offset: u32,
        include_deleted: bool,
    ) -> Result<Vec<Message>, AppError> {
        // The caller validates the public limit; keep one extra row so the
        // handler can compute `has_more` exactly at the 200-item boundary.
        let limit = i64::from(if limit == 0 { 50 } else { limit.min(201) });
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.starred = 1 \
             ORDER BY m.updated_at DESC, m.id DESC LIMIT ? OFFSET ?"
        );
        let rows = sqlx::query(&query)
            .bind(limit)
            .bind(i64::from(offset))
            .fetch_all(&self.pool)
            .await?;
        let mut messages = Vec::with_capacity(rows.len());
        for row in &rows {
            let mut message = self.message_from_row(row)?;
            if !include_deleted {
                hide_deleted_content(&mut message);
            }
            messages.push(message);
        }
        self.hydrate_reply_previews(&mut messages).await?;
        Ok(messages)
    }

    /* --------------------------------------------------------------------- */
    /* Polls                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn get_poll(&self, message_id: Uuid) -> Result<Option<Poll>, AppError> {
        let message = self
            .get_message(message_id)
            .await?
            .ok_or_else(|| AppError::not_found("message not found"))?;
        Ok(message.poll)
    }

    /// Repair stale native poll state on disk: sources that cannot close or
    /// expire native polls (WhatsApp) must not keep a locally-invented
    /// `closed`/`expires_at` from the old close endpoint. Provider-closed
    /// sources (Instagram, Telegram, Discord, Matrix) are left untouched.
    ///
    /// Polls are stored as encrypted JSON (`poll_json` + `poll_enc`), so the
    /// repair decrypts through `set_poll`, which re-encrypts with the same AAD.
    /// Returns the updated messages for `message.updated`/`poll.updated`
    /// broadcasts.
    pub async fn heal_stale_polls(&self) -> Result<Vec<Message>, AppError> {
        let rows = sqlx::query("SELECT id FROM messages WHERE poll_json IS NOT NULL")
            .fetch_all(&self.pool)
            .await?;
        let mut updated = Vec::new();
        for row in rows {
            let raw_id: String = row.try_get("id")?;
            let Ok(message_id) = Uuid::parse_str(&raw_id) else {
                continue;
            };
            let _poll_guard = self.lock_poll(message_id).await;
            let Some(row) =
                sqlx::query("SELECT source, poll_json, poll_enc FROM messages WHERE id = ?")
                    .bind(&raw_id)
                    .fetch_optional(&self.pool)
                    .await?
            else {
                continue;
            };
            let source_raw: String = row.try_get("source")?;
            let Some(source) = Source::parse(&source_raw) else {
                continue;
            };
            let poll_json: Option<String> = row.try_get("poll_json")?;
            let poll_enc: i64 = row.try_get("poll_enc")?;
            let Some(poll_json) =
                self.decrypt_text("message.poll", message_id, poll_json, poll_enc)?
            else {
                continue;
            };
            let mut poll: Poll = serde_json::from_str(&poll_json)
                .map_err(|error| AppError::internal(format_args!("invalid poll JSON: {error}")))?;
            if poll.normalize_for_source(source) {
                updated.push(self.set_poll(message_id, &poll).await?);
            }
        }
        Ok(updated)
    }

    /// Serialize read-modify-write updates to one poll message.
    ///
    /// Concurrent bridge events and local votes each load the poll, merge into
    /// it and write it back; holding this guard across that sequence keeps a
    /// later update from overwriting another with a stale snapshot. Different
    /// polls still update in parallel.
    pub async fn lock_poll(&self, message_id: Uuid) -> tokio::sync::OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self.poll_locks.lock().await;
            // Drop entries nobody else references (no live guard or waiter).
            // Waiters clone the Arc while the map lock is held, so an active
            // lock always has `strong_count > 1` and is never evicted.
            locks.retain(|_, lock| Arc::strong_count(lock) > 1);
            Arc::clone(
                locks
                    .entry(message_id)
                    .or_insert_with(|| Arc::new(Mutex::new(()))),
            )
        };
        lock.lock_owned().await
    }

    /// Persist a poll state (already recomputed by the caller for local votes).
    pub async fn set_poll(&self, id: Uuid, poll: &Poll) -> Result<Message, AppError> {
        let mut poll = poll.clone();
        poll.recompute_totals();
        let serialized = serde_json::to_string(&poll)
            .map_err(|error| AppError::bad_request(format!("invalid poll: {error}")))?;
        let (poll_json, poll_enc) = self.encrypt_text("message.poll", id, Some(&serialized))?;
        let result = sqlx::query(
            "UPDATE messages SET poll_json = ?, poll_enc = ?, updated_at = ? WHERE id = ?",
        )
        .bind(poll_json.as_deref())
        .bind(poll_enc)
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("message not found"));
        }
        self.get_message(id)
            .await?
            .ok_or_else(|| AppError::internal("message disappeared after poll update"))
    }

    /// Check that [`Self::vote_poll`] would accept this ballot, without
    /// recording it.
    ///
    /// A native vote is cast on WhatsApp before the local ballot is stored, so
    /// a poll this server refuses (closed, expired, unknown option, more than
    /// one choice) must be caught here first, or the network changes and the
    /// caller still gets an error.
    pub async fn validate_vote(
        &self,
        message_id: Uuid,
        option_ids: &[String],
        native_vote_supported: bool,
    ) -> Result<Poll, AppError> {
        let message = self
            .get_message(message_id)
            .await?
            .ok_or_else(|| AppError::not_found("message not found"))?;
        let poll = message
            .poll
            .ok_or_else(|| AppError::not_found("message has no poll"))?;
        validate_ballot(&poll, option_ids, native_vote_supported)?;
        Ok(poll)
    }

    /// Record a poll vote, replacing the caller's previous ballot.
    ///
    /// Polls are not voted once: WhatsApp moves a ballot when the voter picks
    /// another option and removes it when they tap the chosen one again, so a
    /// second call overwrites the first instead of being refused. An empty
    /// `option_ids` removes the caller's ballot. Native polls are rejected
    /// unless the caller explicitly says the network allows bot voting.
    pub async fn vote_poll(
        &self,
        message_id: Uuid,
        option_ids: &[String],
        voter_id: &str,
        voter_name: Option<&str>,
        native_vote_supported: bool,
    ) -> Result<(Message, Poll), AppError> {
        let _poll_guard = self.lock_poll(message_id).await;
        let message = self
            .get_message(message_id)
            .await?
            .ok_or_else(|| AppError::not_found("message not found"))?;
        let mut poll = message
            .poll
            .clone()
            .ok_or_else(|| AppError::not_found("message has no poll"))?;
        let unique = validate_ballot(&poll, option_ids, native_vote_supported)?;
        let at = crate::models::now();

        // A ballot is a replacement, not an addition: WhatsApp moves the
        // voter's choice and lets them take it back. Keeping the old rows
        // would count the same person twice. An empty list is a retraction.
        poll.votes.retain(|vote| vote.voter_id != voter_id);
        for option_id in unique {
            poll.votes.push(PollVote {
                option_id,
                voter_id: voter_id.to_owned(),
                voter_name: voter_name.map(str::to_owned),
                at,
            });
        }
        let message = self.set_poll(message_id, &poll).await?;
        let poll = message
            .poll
            .clone()
            .ok_or_else(|| AppError::internal("poll disappeared after vote"))?;
        Ok((message, poll))
    }

    /// Close a poll. Idempotent: closing an already-closed poll returns it.
    pub async fn close_poll(&self, message_id: Uuid) -> Result<(Message, Poll), AppError> {
        let _poll_guard = self.lock_poll(message_id).await;
        let message = self
            .get_message(message_id)
            .await?
            .ok_or_else(|| AppError::not_found("message not found"))?;
        let mut poll = message
            .poll
            .clone()
            .ok_or_else(|| AppError::not_found("message has no poll"))?;
        if poll.closed {
            return Ok((message, poll));
        }
        poll.closed = true;
        let message = self.set_poll(message_id, &poll).await?;
        let poll = message
            .poll
            .clone()
            .ok_or_else(|| AppError::internal("poll disappeared after close"))?;
        Ok((message, poll))
    }

    /* --------------------------------------------------------------------- */
    /* Account credentials                                                   */
    /* --------------------------------------------------------------------- */

    /// Write a bridge account credential blob. The `credentials.enc` file is
    /// encrypted with an AAD bound to user, account, and source.
    pub fn write_account_credentials(
        &self,
        account_id: Uuid,
        source: Source,
        credentials: &Value,
    ) -> Result<(), AppError> {
        let bytes = serde_json::to_vec(credentials)
            .map_err(|error| AppError::bad_request(format!("invalid credentials: {error}")))?;
        let aad = self.account_credentials_aad(account_id, source);
        let stored = crypto::encrypt_file(self.key()?, &aad, &bytes);
        self.paths.ensure_account_dir(&account_id)?;
        atomic_write_private(&self.paths.account_credentials(&account_id), &stored)?;
        Ok(())
    }

    pub fn read_account_credentials(
        &self,
        account_id: Uuid,
        source: Source,
    ) -> Result<Value, AppError> {
        let path = self.paths.account_credentials(&account_id);
        let stored = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Err(AppError::bad_request(
                    "account credentials are missing; reconnect the account",
                ));
            }
            Err(error) => return Err(error.into()),
        };
        let aad = self.account_credentials_aad(account_id, source);
        let plaintext = crypto::decrypt_file(self.key()?, &aad, &stored).map_err(|error| {
            AppError::internal(format_args!(
                "could not decrypt account credentials: {error}"
            ))
        })?;
        serde_json::from_slice(&plaintext).map_err(|error| {
            AppError::internal(format_args!("invalid account credentials: {error}"))
        })
    }

    pub fn delete_account_credentials(&self, account_id: Uuid) -> Result<(), AppError> {
        let path = self.paths.account_credentials(&account_id);
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        let dir = self.paths.accounts_dir().join(account_id.to_string());
        let _ = std::fs::remove_dir(dir);
        Ok(())
    }

    fn account_credentials_aad(&self, account_id: Uuid, source: Source) -> String {
        // AAD binds user (username), account (record id), and source (field).
        crypto::aad(
            &self.username,
            &format!("account.credentials.{}", source.as_str()),
            &account_id.to_string(),
        )
    }

    /* --------------------------------------------------------------------- */
    /* Search and export                                                     */
    /* --------------------------------------------------------------------- */

    /// Chat/contact/identity hits for global search: matches chat titles,
    /// bridge usernames/JIDs, saved contacts (name, nickname, phone, remote
    /// id), group participants, and LID aliases. Phone queries are compared
    /// digit-normalized (at least four digits) against phones and JIDs.
    #[allow(clippy::too_many_lines)]
    pub async fn search_chat_hits(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: u32,
    ) -> Result<Vec<SearchChatHit>, AppError> {
        struct ContactInfo {
            remote_id: String,
            name: Option<String>,
            nickname: Option<String>,
            phone_number: Option<String>,
        }
        struct ParticipantInfo {
            remote_id: String,
            name: Option<String>,
            phone_number: Option<String>,
        }
        struct RankedHit {
            hit: SearchChatHit,
            rank: u8,
            last_message_at: i64,
        }
        let needle = query.trim();
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        let needle_lower = needle.to_lowercase();
        let phone_needle = search_phone_query(needle);

        let mut sql = String::from(
            "SELECT id, remote_id, title, source, account_id, last_message_at \
             FROM chats WHERE left_at IS NULL",
        );
        if filters.source.is_some() {
            sql.push_str(" AND source = ?");
        }
        if filters.account_id.is_some() {
            sql.push_str(" AND account_id = ?");
        }
        if filters.chat_id.is_some() {
            sql.push_str(" AND id = ?");
        }
        if let Some(is_group) = filters.is_group {
            sql.push_str(if is_group {
                " AND kind = 'group'"
            } else {
                " AND kind != 'group'"
            });
        }
        let mut db_query = sqlx::query(&sql);
        if let Some(source) = filters.source {
            db_query = db_query.bind(source.as_str());
        }
        if let Some(account_id) = filters.account_id {
            db_query = db_query.bind(account_id.to_string());
        }
        if let Some(chat_id) = filters.chat_id {
            db_query = db_query.bind(chat_id.to_string());
        }
        let chat_rows = db_query.fetch_all(&self.pool).await?;

        let contact_rows = sqlx::query(
            "SELECT remote_id, name, nickname, phone_number FROM contacts \
             WHERE remote_id IS NOT NULL ORDER BY remote_id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut contacts: Vec<ContactInfo> = Vec::with_capacity(contact_rows.len());
        let mut contacts_by_remote: HashMap<String, usize> = HashMap::new();
        let mut contacts_by_phone: HashMap<String, Vec<usize>> = HashMap::new();
        let mut contacts_by_name: HashMap<String, Vec<usize>> = HashMap::new();
        for row in &contact_rows {
            let Some(remote_id) = row.try_get::<Option<String>, _>("remote_id")? else {
                continue;
            };
            if is_non_person_jid(&remote_id) {
                continue;
            }
            let index = contacts.len();
            let name = trimmed_field(row.try_get::<Option<String>, _>("name")?)
                .and_then(|value| valid_contact_name(&value));
            let nickname = trimmed_field(row.try_get::<Option<String>, _>("nickname")?)
                .and_then(|value| valid_contact_name(&value));
            let phone_number = trimmed_field(row.try_get::<Option<String>, _>("phone_number")?);
            contacts_by_remote.insert(remote_id.clone(), index);
            if let Some(phone) = phone_number.as_deref() {
                let digits = search_digits(phone);
                if digits.len() >= 6 {
                    contacts_by_phone.entry(digits).or_default().push(index);
                }
            }
            if let Some(name) = name.as_deref() {
                contacts_by_name
                    .entry(name.to_lowercase())
                    .or_default()
                    .push(index);
            }
            contacts.push(ContactInfo {
                remote_id,
                name,
                nickname,
                phone_number,
            });
        }

        let alias_rows = sqlx::query("SELECT remote_id, canonical_remote_id FROM chat_aliases")
            .fetch_all(&self.pool)
            .await?;
        let mut aliases: Vec<(String, String)> = Vec::with_capacity(alias_rows.len());
        for row in &alias_rows {
            let remote: String = row.try_get("remote_id")?;
            let canonical: String = row.try_get("canonical_remote_id")?;
            aliases.push((remote, canonical));
        }

        let participant_rows =
            sqlx::query("SELECT chat_id, remote_id, name, phone_number FROM chat_participants")
                .fetch_all(&self.pool)
                .await?;
        let mut participants_by_chat: HashMap<String, Vec<ParticipantInfo>> = HashMap::new();
        for row in &participant_rows {
            let chat_id: String = row.try_get("chat_id")?;
            participants_by_chat
                .entry(chat_id)
                .or_default()
                .push(ParticipantInfo {
                    remote_id: row.try_get("remote_id")?,
                    name: trimmed_field(row.try_get::<Option<String>, _>("name")?)
                        .and_then(|value| valid_contact_name(&value)),
                    phone_number: trimmed_field(row.try_get::<Option<String>, _>("phone_number")?),
                });
        }

        let mut hits: Vec<RankedHit> = Vec::new();
        for row in &chat_rows {
            let chat_id = Uuid::parse_str(&row.try_get::<String, _>("id")?)
                .map_err(|error| AppError::internal(format_args!("invalid chat id: {error}")))?;
            let title: String = row.try_get("title")?;
            let remote_id = trimmed_field(row.try_get::<Option<String>, _>("remote_id")?);
            let source: String = row.try_get("source")?;
            let account_id: Option<String> = row.try_get("account_id")?;
            let account_id = account_id
                .map(|value| {
                    Uuid::parse_str(&value).map_err(|error| {
                        AppError::internal(format_args!("invalid account id: {error}"))
                    })
                })
                .transpose()?;
            let last_message_at: Option<i64> = row.try_get("last_message_at")?;

            let mut id_set: HashSet<String> = HashSet::new();
            if let Some(remote) = remote_id.as_ref() {
                id_set.insert(remote.clone());
            }
            let mut alias_ids: Vec<String> = Vec::new();
            loop {
                let mut changed = false;
                for (lid, canonical) in &aliases {
                    if id_set.contains(lid) || id_set.contains(canonical) {
                        if id_set.insert(lid.clone()) {
                            changed = true;
                        }
                        if id_set.insert(canonical.clone()) {
                            changed = true;
                        }
                        if !alias_ids.contains(lid) {
                            alias_ids.push(lid.clone());
                        }
                        if !alias_ids.contains(canonical) {
                            alias_ids.push(canonical.clone());
                        }
                    }
                }
                if !changed {
                    break;
                }
            }
            alias_ids.retain(|id| Some(id) != remote_id.as_ref());

            let title_lower = title.trim().to_lowercase();
            let title_digits = search_digits(&title);
            let remote_digits = search_digits(remote_id.as_deref().unwrap_or(""));
            let mut linked: Vec<usize> = Vec::new();
            let link_contact = |index: usize, linked: &mut Vec<usize>| {
                if !linked.contains(&index) {
                    linked.push(index);
                }
            };
            for id in &id_set {
                if let Some(index) = contacts_by_remote.get(id) {
                    link_contact(*index, &mut linked);
                }
            }
            if remote_digits.len() >= 6 {
                if let Some(indices) = contacts_by_phone.get(&remote_digits) {
                    for index in indices {
                        link_contact(*index, &mut linked);
                    }
                }
            }
            if title_digits.len() >= 6 {
                if let Some(indices) = contacts_by_phone.get(&title_digits) {
                    for index in indices {
                        link_contact(*index, &mut linked);
                    }
                }
            }
            if let Some(indices) = contacts_by_name.get(&title_lower) {
                for index in indices {
                    link_contact(*index, &mut linked);
                }
            }
            linked.sort_unstable();

            let mut best: Option<(u8, &'static str, Option<String>)> = None;
            if search_text_matches(&title, &needle_lower) {
                keep_best(&mut best, 0, "title", None);
            }

            for index in &linked {
                let contact = &contacts[*index];
                if let Some(name) = contact.name.as_deref() {
                    if search_text_matches(name, &needle_lower) {
                        keep_best(&mut best, 1, "contact_name", Some(name.to_owned()));
                    }
                }
                if let Some(nickname) = contact.nickname.as_deref() {
                    if search_text_matches(nickname, &needle_lower) {
                        keep_best(&mut best, 2, "nickname", Some(nickname.to_owned()));
                    }
                }
                if search_text_matches(&contact.remote_id, &needle_lower) {
                    keep_best(&mut best, 3, "username", Some(contact.remote_id.clone()));
                }
                if let Some(phone) = contact.phone_number.as_deref() {
                    if search_text_matches(phone, &needle_lower) {
                        keep_best(&mut best, 4, "phone", Some(phone.to_owned()));
                    }
                }
            }

            if let Some(remote) = remote_id.as_deref() {
                if search_text_matches(remote, &needle_lower) {
                    keep_best(&mut best, 3, "username", Some(remote.to_owned()));
                }
            }

            let chat_key = chat_id.to_string();
            let chat_participants: &[ParticipantInfo] = participants_by_chat
                .get(&chat_key)
                .map_or(&[], Vec::as_slice);
            for participant in chat_participants {
                if let Some(name) = participant.name.as_deref() {
                    if search_text_matches(name, &needle_lower) {
                        keep_best(&mut best, 5, "participant", Some(name.to_owned()));
                    }
                }
                if search_text_matches(&participant.remote_id, &needle_lower) {
                    keep_best(
                        &mut best,
                        3,
                        "username",
                        Some(participant.remote_id.clone()),
                    );
                }
                if let Some(phone) = participant.phone_number.as_deref() {
                    if search_text_matches(phone, &needle_lower) {
                        keep_best(&mut best, 4, "phone", Some(phone.to_owned()));
                    }
                }
            }

            for alias in &alias_ids {
                if search_text_matches(alias, &needle_lower) {
                    keep_best(&mut best, 6, "alias", Some(alias.clone()));
                }
            }

            if let Some(phone) = phone_needle.as_deref() {
                if search_digits(&title).contains(phone) {
                    keep_best(&mut best, 4, "phone", Some(title.clone()));
                }
                if let Some(remote) = remote_id.as_deref() {
                    if search_digits(remote).contains(phone) {
                        keep_best(&mut best, 4, "phone", Some(remote.to_owned()));
                    }
                }
                for index in &linked {
                    let contact = &contacts[*index];
                    if let Some(phone_number) = contact.phone_number.as_deref() {
                        if search_digits(phone_number).contains(phone) {
                            keep_best(&mut best, 4, "phone", Some(phone_number.to_owned()));
                        }
                    }
                    if search_digits(&contact.remote_id).contains(phone) {
                        keep_best(&mut best, 4, "phone", Some(contact.remote_id.clone()));
                    }
                }
                for participant in chat_participants {
                    if let Some(phone_number) = participant.phone_number.as_deref() {
                        if search_digits(phone_number).contains(phone) {
                            keep_best(&mut best, 4, "phone", Some(phone_number.to_owned()));
                        }
                    }
                    if search_digits(&participant.remote_id).contains(phone) {
                        keep_best(&mut best, 4, "phone", Some(participant.remote_id.clone()));
                    }
                }
                for alias in &alias_ids {
                    if search_digits(alias).contains(phone) {
                        keep_best(&mut best, 6, "alias", Some(alias.clone()));
                    }
                }
            }

            if let Some((rank, matched_field, subtitle)) = best {
                hits.push(RankedHit {
                    hit: SearchChatHit {
                        chat_id,
                        title: title.clone(),
                        source,
                        account_id,
                        matched_field: matched_field.to_owned(),
                        subtitle,
                    },
                    rank,
                    last_message_at: last_message_at.unwrap_or(i64::MIN),
                });
            }
        }

        hits.sort_by(|left, right| {
            left.rank
                .cmp(&right.rank)
                .then(right.last_message_at.cmp(&left.last_message_at))
                .then(
                    left.hit
                        .title
                        .to_lowercase()
                        .cmp(&right.hit.title.to_lowercase()),
                )
                .then(left.hit.chat_id.cmp(&right.hit.chat_id))
        });
        let limit = usize::try_from(limit.clamp(1, 50)).unwrap_or(50);
        hits.truncate(limit);
        Ok(hits.into_iter().map(|ranked| ranked.hit).collect())
    }

    /// Decrypted, owner-only message search. Candidates are narrowed in SQL
    /// before decrypting; deleted content is excluded unless requested.
    pub async fn search_messages(
        &self,
        query: &str,
        source: Option<Source>,
        account_id: Option<Uuid>,
        limit: u32,
        include_deleted: bool,
    ) -> Result<Vec<Message>, AppError> {
        let filters = SearchFilters {
            source,
            account_id,
            ..SearchFilters::default()
        };
        self.search_messages_filtered(query, &filters, limit, 0, include_deleted)
            .await
    }

    /// Bounded decrypt scan used when the in-memory index is unavailable or
    /// the query is too short for trigram matching.
    pub async fn search_messages_filtered(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: u32,
        offset: u32,
        include_deleted: bool,
    ) -> Result<Vec<Message>, AppError> {
        // Text is encrypted at rest in encrypted mode, so matching happens after
        // decryption. Page through the newest rows until we have enough hits or
        // hit the scan cap; a single page would miss matches older than it.
        const SCAN_BATCH: i64 = 200;
        const SCAN_MAX: i64 = 5_000;
        let needle = query.trim().to_lowercase();
        if needle.is_empty() {
            return Err(AppError::bad_request("search query cannot be empty"));
        }
        let limit = i64::from(limit.clamp(1, 200));
        let mut sql = format!("{MESSAGE_SELECT} LEFT JOIN chats c ON c.id = m.chat_id WHERE 1 = 1");
        // Hidden tombstones never come back through search, even when the
        // caller asked for deleted rows.
        sql.push_str(" AND m.hidden_at IS NULL");
        // View-once text is private like its media; never match or snippet it.
        sql.push_str(" AND m.view_once = 0");
        if !include_deleted {
            sql.push_str(" AND m.deleted_at IS NULL");
        }
        if filters.source.is_some() {
            sql.push_str(" AND m.source = ?");
        }
        if filters.account_id.is_some() {
            sql.push_str(" AND m.account_id = ?");
        }
        if filters.chat_id.is_some() {
            sql.push_str(" AND m.chat_id = ?");
        }
        if filters.kind.is_some() {
            sql.push_str(" AND m.kind = ?");
        }
        if let Some(has_media) = filters.has_media {
            sql.push_str(if has_media {
                " AND m.media_id IS NOT NULL"
            } else {
                " AND m.media_id IS NULL"
            });
        }
        if let Some(starred) = filters.starred {
            sql.push_str(if starred {
                " AND m.starred = 1"
            } else {
                " AND m.starred = 0"
            });
        }
        if let Some(is_group) = filters.is_group {
            sql.push_str(if is_group {
                " AND c.kind = 'group'"
            } else {
                " AND c.kind != 'group'"
            });
        }
        if filters.since_ms.is_some() {
            sql.push_str(" AND m.timestamp >= ?");
        }
        if filters.until_ms.is_some() {
            sql.push_str(" AND m.timestamp <= ?");
        }
        sql.push_str(" ORDER BY m.timestamp DESC, m.id DESC LIMIT ? OFFSET ?");

        let limit_rows = usize::try_from(limit).unwrap_or(usize::MAX);
        // `offset` counts matching messages, not raw rows: applying it in SQL
        // before the decrypt filter made page 2 repeat page 1.
        let skip_rows = usize::try_from(offset).unwrap_or(usize::MAX);
        let mut matched = 0usize;
        let mut messages = Vec::new();
        let mut scanned = 0i64;
        let mut scan_offset = 0i64;
        while messages.len() < limit_rows && scanned < SCAN_MAX {
            let mut db_query = sqlx::query(&sql);
            if let Some(source) = filters.source {
                db_query = db_query.bind(source.as_str());
            }
            if let Some(account_id) = filters.account_id {
                db_query = db_query.bind(account_id.to_string());
            }
            if let Some(chat_id) = filters.chat_id {
                db_query = db_query.bind(chat_id.to_string());
            }
            if let Some(kind) = filters.kind {
                db_query = db_query.bind(kind.as_str());
            }
            if let Some(since_ms) = filters.since_ms {
                db_query = db_query.bind(since_ms);
            }
            if let Some(until_ms) = filters.until_ms {
                db_query = db_query.bind(until_ms);
            }
            let rows = db_query
                .bind(SCAN_BATCH)
                .bind(scan_offset)
                .fetch_all(&self.pool)
                .await?;
            if rows.is_empty() {
                break;
            }
            scanned += i64::try_from(rows.len()).unwrap_or(i64::MAX);
            scan_offset += i64::try_from(rows.len()).unwrap_or(i64::MAX);
            for row in &rows {
                let message = self.message_from_row(row)?;
                let text_matches = message
                    .text
                    .as_deref()
                    .is_some_and(|text| text.to_lowercase().contains(&needle));
                let sender_matches = message
                    .sender_name
                    .as_deref()
                    .is_some_and(|name| name.to_lowercase().contains(&needle));
                if text_matches || sender_matches {
                    if matched < skip_rows {
                        matched += 1;
                        continue;
                    }
                    matched += 1;
                    messages.push(message);
                    if messages.len() >= limit_rows {
                        break;
                    }
                }
            }
        }
        self.hydrate_reply_previews(&mut messages).await?;
        Ok(messages)
    }

    /// Decrypted documents for the in-memory index, newest first. `limit`
    /// bounds how much of a very large vault is indexed; older messages remain
    /// reachable through the bounded scan.
    pub async fn search_documents(&self, limit: usize) -> Result<Vec<SearchDocument>, AppError> {
        let mut chats: HashMap<Uuid, (String, ChatKind)> = HashMap::new();
        let chat_rows = sqlx::query("SELECT id, title, kind FROM chats")
            .fetch_all(&self.pool)
            .await?;
        for row in &chat_rows {
            let id: String = row.try_get("id")?;
            let Ok(id) = Uuid::parse_str(&id) else {
                continue;
            };
            let kind: String = row.try_get("kind")?;
            let kind = ChatKind::parse(&kind).unwrap_or(ChatKind::Unknown);
            chats.insert(id, (row.try_get("title")?, kind));
        }

        let query = format!(
            "{MESSAGE_SELECT} WHERE m.view_once = 0 \
             ORDER BY m.timestamp DESC, m.id DESC LIMIT ?"
        );
        let rows = sqlx::query(&query)
            .bind(i64::try_from(limit).unwrap_or(i64::MAX))
            .fetch_all(&self.pool)
            .await?;
        let mut documents = Vec::with_capacity(rows.len());
        for row in &rows {
            let message = self.message_from_row(row)?;
            let Some((title, kind)) = chats.get(&message.chat_id) else {
                continue;
            };
            if let Some(document) = SearchDocument::from_message(&message, title, *kind) {
                documents.push(document);
            }
        }
        Ok(documents)
    }

    /// A message plus up to `before` older and `after` newer neighbours in the
    /// same chat, used to jump from search into context.
    pub async fn message_context(
        &self,
        id: Uuid,
        before: u32,
        after: u32,
    ) -> Result<MessageContext, AppError> {
        let message = self
            .get_message(id)
            .await?
            .ok_or_else(|| AppError::not_found("message not found"))?;
        let before_limit = before.min(200);
        let after_limit = after.min(200);
        let timestamp = message.timestamp.timestamp_millis();
        let message_id = message.id.to_string();

        let before_query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? AND \
             (m.timestamp < ? OR (m.timestamp = ? AND m.id < ?)) \
             ORDER BY m.timestamp DESC, m.id DESC LIMIT ?"
        );
        let before_rows = sqlx::query(&before_query)
            .bind(message.chat_id.to_string())
            .bind(timestamp)
            .bind(timestamp)
            .bind(&message_id)
            .bind(i64::from(before_limit) + 1)
            .fetch_all(&self.pool)
            .await?;
        let has_more_before = before_rows.len() > usize::try_from(before_limit).unwrap_or(0);
        let mut before_messages = Vec::with_capacity(before_rows.len());
        for row in before_rows
            .iter()
            .take(usize::try_from(before_limit).unwrap_or(0))
        {
            let mut neighbour = self.message_from_row(row)?;
            hide_deleted_content(&mut neighbour);
            before_messages.push(neighbour);
        }
        before_messages.reverse();

        let after_query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? AND \
             (m.timestamp > ? OR (m.timestamp = ? AND m.id > ?)) \
             ORDER BY m.timestamp ASC, m.id ASC LIMIT ?"
        );
        let after_rows = sqlx::query(&after_query)
            .bind(message.chat_id.to_string())
            .bind(timestamp)
            .bind(timestamp)
            .bind(&message_id)
            .bind(i64::from(after_limit) + 1)
            .fetch_all(&self.pool)
            .await?;
        let has_more_after = after_rows.len() > usize::try_from(after_limit).unwrap_or(0);
        let mut after_messages = Vec::with_capacity(after_rows.len());
        for row in after_rows
            .iter()
            .take(usize::try_from(after_limit).unwrap_or(0))
        {
            let mut neighbour = self.message_from_row(row)?;
            hide_deleted_content(&mut neighbour);
            after_messages.push(neighbour);
        }

        let before_len = before_messages.len();
        let after_len = after_messages.len();
        let mut context_messages = Vec::with_capacity(1 + before_len + after_len);
        context_messages.push(message);
        context_messages.append(&mut before_messages);
        context_messages.append(&mut after_messages);
        self.hydrate_reply_previews(&mut context_messages).await?;
        let mut context_iter = context_messages.into_iter();
        let message = context_iter
            .next()
            .ok_or_else(|| AppError::internal("message context disappeared"))?;
        let before: Vec<Message> = context_iter.by_ref().take(before_len).collect();
        let after: Vec<Message> = context_iter.take(after_len).collect();
        Ok(MessageContext {
            message,
            before,
            after,
            has_more_before,
            has_more_after,
        })
    }

    /// All messages in a chat, oldest first, for owner-triggered export.
    pub async fn export_messages(
        &self,
        chat_id: Uuid,
        include_deleted: bool,
    ) -> Result<Vec<Message>, AppError> {
        let query =
            format!("{MESSAGE_SELECT} WHERE m.chat_id = ? ORDER BY m.timestamp ASC, m.id ASC");
        let rows = sqlx::query(&query)
            .bind(chat_id.to_string())
            .fetch_all(&self.pool)
            .await?;
        let mut messages = Vec::with_capacity(rows.len());
        for row in &rows {
            let mut message = self.message_from_row(row)?;
            if !include_deleted {
                hide_deleted_content(&mut message);
            }
            messages.push(message);
        }
        self.hydrate_reply_previews(&mut messages).await?;
        Ok(messages)
    }

    /// Decrypted rows for clip pal's internal inbox reader. Mirrors the old
    /// script SQL shape (INCOMING_SQL) without exposing the database file.
    pub async fn clip_pal_incoming(
        &self,
        after_rowid: i64,
        limit: i64,
    ) -> Result<Vec<Value>, AppError> {
        let rows = sqlx::query(
            "SELECT m.rowid AS rowid, m.id AS id, m.chat_id AS chat_id, m.text AS text, \
                    m.text_enc AS text_enc, m.kind AS kind, m.media_id AS media_id, \
                    md.kind AS media_kind, md.mime_type AS media_mime_type, \
                    md.file_name AS media_file_name, md.size_bytes AS media_size_bytes, \
                    md.width AS media_width, md.height AS media_height, \
                    md.duration_ms AS media_duration_ms, m.timestamp AS timestamp, \
                    m.sender_name AS sender_name, c.remote_id AS room \
             FROM messages m JOIN chats c ON c.id = m.chat_id \
             LEFT JOIN media md ON md.id = m.media_id \
             WHERE m.rowid > ? AND m.direction = 'incoming' \
               AND ((m.text IS NOT NULL AND m.text != '') OR m.media_id IS NOT NULL \
                    OR (m.kind IS NOT NULL AND m.kind != 'text')) \
               AND c.remote_id LIKE 'ppipac:dm:%' \
             ORDER BY m.rowid ASC LIMIT ?",
        )
        .bind(after_rowid)
        .bind(limit.clamp(1, 1000))
        .fetch_all(&self.pool)
        .await?;
        let mut out = Vec::with_capacity(rows.len());
        for row in &rows {
            let raw_id: String = row.try_get("id")?;
            let id = Uuid::parse_str(&raw_id)
                .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
            let text: Option<String> = row.try_get("text")?;
            let text_enc: i64 = row.try_get("text_enc")?;
            let text = self.decrypt_text("message.text", id, text, text_enc)?;
            out.push(serde_json::json!({
                "rowid": row.try_get::<i64, _>("rowid")?,
                "id": raw_id,
                "chat_id": row.try_get::<String, _>("chat_id")?,
                "text": text,
                "kind": row.try_get::<String, _>("kind")?,
                "media_id": row.try_get::<Option<String>, _>("media_id")?,
                "media_kind": row.try_get::<Option<String>, _>("media_kind")?,
                "media_mime_type": row.try_get::<Option<String>, _>("media_mime_type")?,
                "media_file_name": row.try_get::<Option<String>, _>("media_file_name")?,
                "media_size_bytes": row.try_get::<Option<i64>, _>("media_size_bytes")?,
                "media_width": row.try_get::<Option<i64>, _>("media_width")?,
                "media_height": row.try_get::<Option<i64>, _>("media_height")?,
                "media_duration_ms": row.try_get::<Option<i64>, _>("media_duration_ms")?,
                "timestamp": row.try_get::<i64, _>("timestamp")?,
                "sender_name": row.try_get::<Option<String>, _>("sender_name")?,
                "room": row.try_get::<Option<String>, _>("room")?,
            }));
        }
        Ok(out)
    }

    /// Decrypted context rows for one chat, newest first (CONTEXT_SQL shape).
    pub async fn clip_pal_context(
        &self,
        chat_id: &str,
        limit: i64,
    ) -> Result<Vec<Value>, AppError> {
        let rows = sqlx::query(
            "SELECT m.id AS id, m.direction AS direction, m.sender_name AS sender_name, \
                    m.text AS text, m.text_enc AS text_enc, m.kind AS kind, \
                    m.media_id AS media_id, md.kind AS media_kind, \
                    md.mime_type AS media_mime_type, md.file_name AS media_file_name, \
                    md.size_bytes AS media_size_bytes, md.width AS media_width, \
                    md.height AS media_height, md.duration_ms AS media_duration_ms \
             FROM messages m LEFT JOIN media md ON md.id = m.media_id \
             WHERE m.chat_id = ? \
               AND ((m.text IS NOT NULL AND m.text != '') OR m.media_id IS NOT NULL \
                    OR (m.kind IS NOT NULL AND m.kind != 'text')) \
             ORDER BY m.timestamp DESC, m.rowid DESC LIMIT ?",
        )
        .bind(chat_id)
        .bind(limit.clamp(1, 1000))
        .fetch_all(&self.pool)
        .await?;
        let mut out = Vec::with_capacity(rows.len());
        for row in &rows {
            let raw_id: String = row.try_get("id")?;
            let id = Uuid::parse_str(&raw_id)
                .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
            let text: Option<String> = row.try_get("text")?;
            let text_enc: i64 = row.try_get("text_enc")?;
            let text = self.decrypt_text("message.text", id, text, text_enc)?;
            out.push(serde_json::json!({
                "id": raw_id,
                "direction": row.try_get::<String, _>("direction")?,
                "sender_name": row.try_get::<Option<String>, _>("sender_name")?,
                "text": text,
                "kind": row.try_get::<String, _>("kind")?,
                "media_id": row.try_get::<Option<String>, _>("media_id")?,
                "media_kind": row.try_get::<Option<String>, _>("media_kind")?,
                "media_mime_type": row.try_get::<Option<String>, _>("media_mime_type")?,
                "media_file_name": row.try_get::<Option<String>, _>("media_file_name")?,
                "media_size_bytes": row.try_get::<Option<i64>, _>("media_size_bytes")?,
                "media_width": row.try_get::<Option<i64>, _>("media_width")?,
                "media_height": row.try_get::<Option<i64>, _>("media_height")?,
                "media_duration_ms": row.try_get::<Option<i64>, _>("media_duration_ms")?,
            }));
        }
        Ok(out)
    }

    /// Conservative placeholder for a local poll's readable network message.
    #[must_use]
    pub fn poll_summary(poll: &Poll) -> String {
        let mut text = format!("Poll: {}\n", poll.question);
        for (index, option) in poll.options.iter().enumerate() {
            text.push_str(&format!("{}. {}\n", index + 1, option.text));
        }
        text.push_str("Vote in ppipac.");
        text
    }

    /* --------------------------------------------------------------------- */
    /* Media                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn insert_media(&self, new: NewMedia, bytes: &[u8]) -> Result<Media, AppError> {
        let id = new.id.unwrap_or_else(Uuid::new_v4);
        let sha256 = crypto::sha256_hex(bytes);
        let size_bytes = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
        let aad = self.aad("media", id);
        let stored = crypto::encrypt_file(self.key()?, &aad, bytes);

        let path = self.media_path(id)?;
        atomic_write_private(&path, &stored)?;

        let now = now_ms();
        let waveform = new.waveform.as_ref().map(|peaks| {
            serde_json::to_string(peaks)
                .map_err(|error| AppError::bad_request(format!("invalid waveform: {error}")))
        });
        let waveform = waveform.transpose()?;
        let (transcription, transcription_enc) =
            self.encrypt_text("media.transcription", id, new.transcription.as_deref())?;
        let result = sqlx::query(
            "INSERT INTO media \
             (id, kind, mime_type, file_name, size_bytes, width, height, duration_ms, sha256, \
              view_once, viewed_at, thumbnail_available, expires_at, revealed_at, ephemeral, \
              voice_note, waveform, transcription, transcription_status, transcription_enc, \
              transcription_language, transcription_error, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)",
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
        .bind(new.expires_at.map(to_ms))
        .bind(i64::from(new.ephemeral))
        .bind(i64::from(new.voice_note))
        .bind(waveform.as_deref())
        .bind(transcription.as_deref())
        .bind(new.transcription_status.as_deref())
        .bind(transcription_enc)
        .bind(now)
        .execute(&self.pool)
        .await;

        if let Err(error) = result {
            let _ = std::fs::remove_file(&path);
            return Err(error.into());
        }

        if matches!(new.kind, MediaKind::Image | MediaKind::Video) {
            self.store_thumbnail(id, &new.mime_type, bytes).await;
        }

        self.get_media(id)
            .await?
            .ok_or_else(|| AppError::internal("media disappeared after insert"))
    }

    /// Was the file view-once, expiring or in a disappearing message, or is it
    /// a copy of such a file? Unreadable metadata counts as yes.
    pub async fn media_is_transient(&self, id: Uuid) -> Result<bool, AppError> {
        let inventory = self.media_backup_inventory(Some(id)).await?;
        Ok(inventory.items.get(&id).is_some_and(|item| {
            matches!(
                item.verdict,
                MediaBackupVerdict::Never | MediaBackupVerdict::Unknown
            )
        }))
    }

    /// Keep a file out of cloud backups for good. Call it before a message
    /// uses the file: until then it is not backed up anyway.
    pub async fn exclude_media_from_cloud(&self, id: Uuid) -> Result<(), AppError> {
        sqlx::query("UPDATE media SET no_cloud_backup = 1 WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// A replayed event says that a stored message is meant to vanish. Changes
    /// nothing for the user, only what may go into a cloud backup.
    pub async fn exclude_message_from_cloud(&self, id: Uuid) -> Result<(), AppError> {
        sqlx::query("UPDATE messages SET no_cloud_backup = 1 WHERE id = ? AND no_cloud_backup = 0")
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Copy one attachment for a new message row, resetting transient flags.
    /// Forwarding kept view-once media as an ordinary message must not carry
    /// the original media row's view-once/expiry state onto the new message.
    /// Only the exclusion from cloud backups is inherited.
    pub async fn copy_media_reset_transient(
        &self,
        media: &MediaRef,
        view_once: bool,
    ) -> Result<Media, AppError> {
        let (_, bytes) = self.read_media_bytes(media.id).await?;
        let transient = self.media_is_transient(media.id).await?;
        let copy = self
            .insert_media(
                NewMedia {
                    id: None,
                    kind: media.kind,
                    mime_type: media.mime_type.clone(),
                    file_name: media.file_name.clone(),
                    width: media.width,
                    height: media.height,
                    duration_ms: media.duration_ms,
                    view_once,
                    ephemeral: false,
                    expires_at: None,
                    voice_note: media.voice_note,
                    waveform: media.waveform.clone(),
                    transcription: media.transcription.clone(),
                    transcription_status: media.transcription_status.clone(),
                },
                &bytes,
            )
            .await?;
        if transient {
            self.exclude_media_from_cloud(copy.id).await?;
        }
        if media.transcription_language.is_some() || media.transcription_error.is_some() {
            sqlx::query(
                "UPDATE media SET transcription_language = ?, transcription_error = ? WHERE id = ?",
            )
            .bind(media.transcription_language.as_deref())
            .bind(media.transcription_error.as_deref())
            .bind(copy.id.to_string())
            .execute(&self.pool)
            .await?;
            return self
                .get_media(copy.id)
                .await?
                .ok_or_else(|| AppError::internal("copied media disappeared"));
        }
        Ok(copy)
    }

    pub async fn get_media(&self, id: Uuid) -> Result<Option<Media>, AppError> {
        let row = sqlx::query(
            "SELECT id, kind, mime_type, file_name, size_bytes, width, height, duration_ms, \
             sha256, view_once, viewed_at, thumbnail_available, expires_at, revealed_at, ephemeral, \
             voice_note, waveform, transcription, transcription_status, transcription_enc, \
             transcription_language, transcription_error, created_at \
             FROM media WHERE id = ?",
        )
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(|row| self.media_from_row(row)).transpose()
    }

    /// Mark a media row as queued/in-flight for transcription, clearing any
    /// stale transcript or failure detail.
    pub async fn set_media_transcription_pending(&self, id: Uuid) -> Result<(), AppError> {
        let result = sqlx::query(
            "UPDATE media SET transcription = NULL, transcription_enc = 0, \
             transcription_status = 'pending', transcription_language = NULL, \
             transcription_error = NULL WHERE id = ?",
        )
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("media not found"));
        }
        Ok(())
    }

    /// Store a finished transcript. Always encrypted at rest
    /// (AAD `media.transcription:<media_id>`).
    pub async fn set_media_transcription_ready(
        &self,
        id: Uuid,
        text: &str,
        language: Option<&str>,
    ) -> Result<Media, AppError> {
        let (stored, encrypted) = self.encrypt_text("media.transcription", id, Some(text))?;
        let result = sqlx::query(
            "UPDATE media SET transcription = ?, transcription_enc = ?, \
             transcription_status = 'ready', transcription_language = ?, \
             transcription_error = NULL WHERE id = ?",
        )
        .bind(stored.as_deref())
        .bind(encrypted)
        .bind(language)
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("media not found"));
        }
        self.get_media(id)
            .await?
            .ok_or_else(|| AppError::internal("media disappeared after transcription"))
    }

    /// Record a terminal transcription failure (`failed` or `unavailable`).
    pub async fn set_media_transcription_failed(
        &self,
        id: Uuid,
        status: &str,
        error_code: &str,
    ) -> Result<(), AppError> {
        let result = sqlx::query(
            "UPDATE media SET transcription = NULL, transcription_enc = 0, \
             transcription_status = ?, transcription_language = NULL, \
             transcription_error = ? WHERE id = ?",
        )
        .bind(status)
        .bind(error_code)
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("media not found"));
        }
        Ok(())
    }

    /// Photos that are already in this vault, newest first. Only media still
    /// attached to a live message is listed: orphan uploads, deleted messages,
    /// view-once media and expired ephemeral media stay out of the gallery.
    pub async fn gallery_media(&self, limit: u32) -> Result<Vec<Media>, AppError> {
        let rows = sqlx::query(
            "SELECT m.id, m.kind, m.mime_type, m.file_name, m.size_bytes, m.width, m.height, \
             m.duration_ms, m.sha256, m.view_once, m.viewed_at, m.thumbnail_available, \
             m.expires_at, m.revealed_at, m.ephemeral, m.voice_note, m.waveform, m.transcription, \
             m.transcription_status, m.transcription_enc, m.transcription_language, \
             m.transcription_error, m.created_at \
             FROM media m JOIN messages msg ON msg.media_id = m.id \
             WHERE m.kind = 'image' AND m.view_once = 0 AND m.expires_at IS NULL \
               AND m.revealed_at IS NULL AND msg.deleted_at IS NULL \
             GROUP BY m.id ORDER BY m.created_at DESC LIMIT ?",
        )
        .bind(i64::from(limit.clamp(1, 200)))
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(|row| self.media_from_row(row)).collect()
    }

    /// The checked content of a file. This is the way for every reader, for the
    /// file may be only on the user's Google Drive: then it is fetched from
    /// there, or the error says why that is not possible right now.
    pub async fn read_media_bytes(&self, id: Uuid) -> Result<(Media, Vec<u8>), AppError> {
        let media = self
            .get_media(id)
            .await?
            .ok_or_else(|| AppError::not_found("media not found"))?;
        let path = self.media_path(id)?;
        let stored = match std::fs::read(&path) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                match self.fetch_media(id).await {
                    // Brought back since the look above?
                    Err(FetchError::Unknown) if path.exists() => std::fs::read(&path)?,
                    Err(error) => return Err(error.into()),
                    Ok(content) => {
                        let expected = media.sha256.as_deref();
                        if expected.is_some_and(|hash| hash != crypto::sha256_hex(&content)) {
                            return Err(AppError::internal("media integrity check failed"));
                        }
                        return Ok((media, content.to_vec()));
                    }
                }
            }
            other => other?,
        };

        let aad = self.aad("media", id);
        let plaintext = crypto::decrypt_file(self.key()?, &aad, &stored).map_err(|error| {
            AppError::internal(format_args!("could not decrypt media: {error}"))
        })?;

        if let Some(expected) = &media.sha256 {
            let actual = crypto::sha256_hex(&plaintext);
            if !crypto::constant_time_eq(actual.as_bytes(), expected.as_bytes()) {
                return Err(AppError::internal("media integrity check failed"));
            }
        }

        Ok((media, plaintext))
    }

    async fn fetch_media(&self, id: Uuid) -> Result<Arc<zeroize::Zeroizing<Vec<u8>>>, FetchError> {
        let Some(remote) = &self.remote else {
            return Err(FetchError::Unknown);
        };
        remote
            .fetch(self.user_id, &self.username, &self.key, id)
            .await
    }

    /// Does anything but an ordinary old message need this file here? Such
    /// files are not left to Drive alone.
    pub async fn media_in_use(&self, id: Uuid) -> Result<bool, AppError> {
        let used: i64 = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM messages WHERE media_id = ?1 AND ( \
                    starred != 0 OR pinned_at IS NOT NULL OR kind = 'sticker' \
                    OR (direction = 'outgoing' AND status NOT IN ('sent', 'delivered', 'read')))) \
                OR EXISTS (SELECT 1 FROM media WHERE id = ?1 AND kind = 'sticker') \
                OR EXISTS (SELECT 1 FROM chats \
                    WHERE instr(avatar_url, ?1) > 0 OR instr(draft, ?1) > 0) \
                OR EXISTS (SELECT 1 FROM contacts WHERE instr(avatar_url, ?1) > 0) \
                OR EXISTS (SELECT 1 FROM messages WHERE instr(sender_avatar, ?1) > 0)",
        )
        .bind(id.to_string())
        .fetch_one(&self.pool)
        .await?;
        Ok(used != 0)
    }

    /// Make the preview while the content is still here.
    pub(crate) async fn ensure_media_thumbnail(&self, id: Uuid, content: &[u8]) {
        let exists = self
            .paths
            .media_thumbnail_file(&id.to_string())
            .is_some_and(|path| path.exists());
        if !exists {
            self.restore_media_thumbnail(id, content).await;
        }
    }

    /// Remove only the content; the previews stay. For a file that is safely
    /// on Drive, see `backup/offload.rs`.
    pub(crate) fn remove_local_media(&self, id: Uuid) -> std::io::Result<()> {
        let path = self
            .media_path(id)
            .map_err(|_| std::io::Error::other("invalid media path"))?;
        std::fs::remove_file(path)?;
        // Does not matter for safety: a file that is back after a crash is
        // simply noticed.
        let _ = std::fs::File::open(&self.media_dir).and_then(|dir| dir.sync_all());
        Ok(())
    }

    /// Read and check one media file without touching the database, for the
    /// Drive backup. Blocking: call it from `spawn_blocking`. The stored format
    /// is one authenticated blob, so the whole file has to be in memory.
    pub fn read_media_for_backup(
        &self,
        id: Uuid,
        expected_sha256: Option<&str>,
    ) -> Result<zeroize::Zeroizing<Vec<u8>>, MediaBackupReadError> {
        let path = self
            .media_path(id)
            .map_err(|_| MediaBackupReadError::Unreadable)?;
        let stored = std::fs::read(&path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                MediaBackupReadError::Missing
            } else {
                MediaBackupReadError::Unreadable
            }
        })?;
        let plaintext = crypto::decrypt_file(&self.key, &self.aad("media", id), &stored)
            .map_err(|_| MediaBackupReadError::Unreadable)?;
        let plaintext = zeroize::Zeroizing::new(plaintext);
        if let Some(expected) = expected_sha256 {
            let actual = crypto::sha256_hex(&plaintext);
            if !crypto::constant_time_eq(actual.as_bytes(), expected.as_bytes()) {
                return Err(MediaBackupReadError::Corrupt);
            }
        }
        Ok(plaintext)
    }

    /// Every media file with the decision whether it may be copied to Google
    /// Drive. `only` limits the answer to one file for the last-moment check.
    pub async fn media_backup_inventory(
        &self,
        only: Option<Uuid>,
    ) -> Result<MediaBackupInventory, AppError> {
        let only = only.map(|id| id.to_string());
        // One statement, so files and messages come from the same moment.
        let mut rows = sqlx::query(
            "SELECT md.id AS media_id, md.size_bytes, md.sha256, md.created_at, \
                md.view_once AS media_view_once, md.ephemeral, md.expires_at, md.no_cloud_backup, \
                m.id AS message_id, m.view_once, m.no_cloud_backup AS excluded, m.deleted_at, m.hidden_at, m.timestamp, \
                m.raw_metadata, m.raw_metadata_enc \
             FROM media md LEFT JOIN messages m ON m.media_id = md.id \
             WHERE ?1 IS NULL OR md.id = ?1",
        )
        .bind(only.as_deref())
        .fetch(&self.pool);
        let mut items: HashMap<Uuid, MediaBackupItem> = HashMap::new();
        while let Some(row) = rows.try_next().await? {
            let id: String = row.try_get("media_id")?;
            let id = Uuid::parse_str(&id)
                .map_err(|error| AppError::internal(format_args!("invalid media id: {error}")))?;
            let item = match items.entry(id) {
                std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::hash_map::Entry::Vacant(entry) => {
                    let transient = row.try_get::<i64, _>("media_view_once")? != 0
                        || row.try_get::<i64, _>("ephemeral")? != 0
                        || row.try_get::<i64, _>("no_cloud_backup")? != 0
                        || row.try_get::<Option<i64>, _>("expires_at")?.is_some();
                    entry.insert(MediaBackupItem {
                        id,
                        size: row.try_get("size_bytes")?,
                        sha256: row.try_get("sha256")?,
                        sort_at: row.try_get("created_at")?,
                        verdict: if transient {
                            MediaBackupVerdict::Never
                        } else {
                            MediaBackupVerdict::Unreferenced
                        },
                    })
                }
            };
            if item.verdict == MediaBackupVerdict::Never {
                continue;
            }
            let Some(message_id) = row.try_get::<Option<String>, _>("message_id")? else {
                continue;
            };
            if row.try_get::<i64, _>("view_once")? != 0 || row.try_get::<i64, _>("excluded")? != 0 {
                item.verdict = MediaBackupVerdict::Never;
                continue;
            }
            match self.message_is_disappearing(&message_id, &row) {
                Ok(true) => {
                    item.verdict = MediaBackupVerdict::Never;
                    continue;
                }
                Ok(false) => {}
                Err(_) => {
                    // Not knowing is no reason to upload, nor to delete.
                    item.verdict = MediaBackupVerdict::Unknown;
                    continue;
                }
            }
            let gone = row.try_get::<Option<i64>, _>("deleted_at")?.is_some()
                || row.try_get::<Option<i64>, _>("hidden_at")?.is_some();
            if gone {
                if item.verdict == MediaBackupVerdict::Unreferenced {
                    item.verdict = MediaBackupVerdict::Deleted;
                }
            } else {
                let timestamp: i64 = row.try_get("timestamp")?;
                if item.verdict == MediaBackupVerdict::Allowed {
                    item.sort_at = item.sort_at.max(timestamp);
                } else if item.verdict != MediaBackupVerdict::Unknown {
                    item.verdict = MediaBackupVerdict::Allowed;
                    item.sort_at = timestamp;
                }
            }
        }
        drop(rows);
        let deleted: Vec<String> = sqlx::query_scalar(
            "SELECT media_id FROM media_deletions WHERE ?1 IS NULL OR media_id = ?1",
        )
        .bind(only.as_deref())
        .fetch_all(&self.pool)
        .await?;
        let deleted = deleted
            .iter()
            .filter_map(|id| Uuid::parse_str(id).ok())
            .collect();
        Ok(MediaBackupInventory { items, deleted })
    }

    /// Bridges report disappearing messages through the message metadata; the
    /// media row does not always carry the flag.
    fn message_is_disappearing(
        &self,
        message_id: &str,
        row: &sqlx::sqlite::SqliteRow,
    ) -> Result<bool, AppError> {
        let raw: Option<String> = row.try_get("raw_metadata")?;
        let encrypted: i64 = row.try_get("raw_metadata_enc")?;
        let id = Uuid::parse_str(message_id)
            .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
        let Some(raw) = self.decrypt_text("message.raw_metadata", id, raw, encrypted)? else {
            return Ok(false);
        };
        let metadata: Value = serde_json::from_str(&raw)
            .map_err(|_| AppError::internal("invalid raw_metadata JSON"))?;
        Ok(crate::models::metadata_is_disappearing(&metadata))
    }

    /// True when a message on this account references the media row. Internal
    /// account-scoped media routes use this instead of trusting `media_id` alone.
    pub async fn media_belongs_to_account(
        &self,
        media_id: Uuid,
        account_id: Uuid,
    ) -> Result<bool, AppError> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM messages WHERE media_id = ? AND account_id = ?",
        )
        .bind(media_id.to_string())
        .bind(account_id.to_string())
        .fetch_one(&self.pool)
        .await?;
        Ok(count > 0)
    }

    /// Generate and persist a bounded thumbnail for an uploaded image or a
    /// poster frame for a video. Failures are non-fatal: the media row simply
    /// reports `thumbnail_available: false`.
    async fn store_thumbnail(&self, id: Uuid, mime_type: &str, bytes: &[u8]) {
        // Decoding is CPU/memory intensive; keep it off the async worker and
        // enforce strict dimension/allocation limits to stop decompression bombs.
        let mime = mime_type.to_owned();
        let source = bytes.to_vec();
        let thumbnail = tokio::task::spawn_blocking(move || {
            if mime.to_ascii_lowercase().starts_with("video/") {
                generate_video_poster(&source)
            } else {
                generate_thumbnail(&mime, &source)
            }
        })
        .await
        .ok()
        .flatten();
        let Some(thumbnail) = thumbnail else {
            return;
        };
        let aad = self.aad("media.thumbnail", id);
        let stored = crypto::encrypt_file(&self.key, &aad, &thumbnail);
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
        if result.is_ok() {
            self.invalidate_chat_media();
        }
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
        let aad = self.aad("media.thumbnail", id);
        let plaintext = crypto::decrypt_file(self.key()?, &aad, &stored).map_err(|error| {
            AppError::internal(format_args!("could not decrypt thumbnail: {error}"))
        })?;
        let mime = sniff_image_mime(&plaintext).unwrap_or("application/octet-stream");
        Ok(Some((mime.to_owned(), plaintext)))
    }

    /// Read a cached downscaled thumbnail variant (`w != 512`). Returns
    /// `Ok(None)` when the media has no thumbnail or the variant has not been
    /// generated yet. Variants are encrypted with an AAD bound to the size.
    pub async fn read_media_thumbnail_variant(
        &self,
        id: Uuid,
        width: u32,
    ) -> Result<Option<(String, Vec<u8>)>, AppError> {
        if width == THUMBNAIL_MAX_EDGE {
            return self.read_media_thumbnail(id).await;
        }
        // Check the cached variant file first: a hit must not read/decrypt the
        // base `.thumb` or run an extra `media` row query on every bubble.
        let Some(path) = self
            .paths
            .media_thumbnail_variant_file(&id.to_string(), width)
        else {
            return Ok(None);
        };
        let stored = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let record = format!("{id}.w{width}");
        let aad = crypto::aad(&self.username, "media.thumbnail", &record);
        let plaintext = crypto::decrypt_file(self.key()?, &aad, &stored).map_err(|error| {
            AppError::internal(format_args!("could not decrypt thumbnail: {error}"))
        })?;
        let mime = sniff_image_mime(&plaintext).unwrap_or("image/jpeg");
        Ok(Some((mime.to_owned(), plaintext)))
    }

    /// Persist a generated downscaled thumbnail variant.
    pub async fn store_media_thumbnail_variant(
        &self,
        id: Uuid,
        width: u32,
        bytes: &[u8],
    ) -> Result<(), AppError> {
        if width == THUMBNAIL_MAX_EDGE {
            return Ok(());
        }
        let record = format!("{id}.w{width}");
        let aad = crypto::aad(&self.username, "media.thumbnail", &record);
        let stored = crypto::encrypt_file(self.key()?, &aad, bytes);
        let Some(path) = self
            .paths
            .media_thumbnail_variant_file(&id.to_string(), width)
        else {
            return Ok(());
        };
        atomic_write_private(&path, &stored)?;
        Ok(())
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

    /// Put back the content of a file whose row is there already.
    pub(crate) fn restore_media_file(&self, id: Uuid, content: &[u8]) -> std::io::Result<()> {
        let path = self
            .media_path(id)
            .map_err(|_| std::io::Error::other("invalid media path"))?;
        let stored = crypto::encrypt_file(&self.key, &self.aad("media", id), content);
        create_dir_private(&self.media_dir)?;
        atomic_write_private(&path, &stored)
    }

    /// The preview of a restored file; without one the file itself is shown.
    pub(crate) async fn restore_media_thumbnail(&self, id: Uuid, content: &[u8]) {
        if let Ok(Some(media)) = self.get_media(id).await {
            self.store_thumbnail(id, &media.mime_type, content).await;
        }
    }

    /// True while the encrypted media file is present on disk.
    #[must_use]
    pub fn media_file_exists(&self, id: Uuid) -> bool {
        self.paths
            .media_file(&id.to_string())
            .is_some_and(|path| path.exists())
    }

    /// Actual stored size on disk (ciphertext in encrypted mode), used as a
    /// defence-in-depth guard before decrypting an original for a thumbnail
    /// variant when the metadata row could be stale or corrupt.
    #[must_use]
    pub fn media_file_len(&self, id: Uuid) -> Option<u64> {
        let path = self.paths.media_file(&id.to_string())?;
        std::fs::metadata(path).ok().map(|metadata| metadata.len())
    }

    /// Remove the encrypted media file and its generated thumbnail. The
    /// metadata row is retained so a later purge/audit feature can see that
    /// it existed.
    pub fn delete_media_file(&self, id: Uuid) -> Result<(), AppError> {
        let path = self.media_path(id)?;
        let mut targets = vec![path];
        let id_string = id.to_string();
        if let Some(thumbnail) = self.paths.media_thumbnail_file(&id_string) {
            targets.push(thumbnail);
        }
        for width in THUMBNAIL_VARIANT_WIDTHS {
            if let Some(variant) = self.paths.media_thumbnail_variant_file(&id_string, width) {
                targets.push(variant);
            }
        }
        if let Some(remote) = &self.remote {
            remote.forget(self.user_id, id);
        }
        for target in targets {
            match std::fs::remove_file(&target) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
        }
        Ok(())
    }

    /// Delete the bytes of a spent view-once item that the account does not
    /// keep, and clear the thumbnail flag so the media ref stops advertising
    /// a preview that no longer exists.
    pub async fn delete_media_content(&self, id: Uuid) -> Result<(), AppError> {
        self.delete_media_file(id)?;
        sqlx::query("UPDATE media SET thumbnail_available = 0 WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        self.invalidate_chat_media();
        Ok(())
    }

    /// Remove a media row together with its file and thumbnail when no message
    /// references it. Used to clean up a local fan-out copy whose message
    /// insert failed or lost a dedupe race. Returns `true` when the row was
    /// removed.
    pub async fn delete_unreferenced_media(&self, id: Uuid) -> Result<bool, AppError> {
        let id_string = id.to_string();
        let removed = sqlx::query(
            "DELETE FROM media WHERE id = ? AND NOT EXISTS \
             (SELECT 1 FROM messages WHERE media_id = ?)",
        )
        .bind(&id_string)
        .bind(&id_string)
        .execute(&self.pool)
        .await?;
        if removed.rows_affected() == 0 {
            return Ok(false);
        }
        let _ = self.delete_media_file(id);
        self.invalidate_chat_media();
        Ok(true)
    }

    fn media_path(&self, id: Uuid) -> Result<PathBuf, AppError> {
        self.paths
            .media_file(&id.to_string())
            .ok_or_else(|| AppError::internal("invalid media id"))
    }

    /// A cached profile photo younger than a week (or the shorter transient
    /// TTL recorded alongside it). WhatsApp's CDN URLs expire, so the bytes are
    /// kept here instead of the inbox re-fetching a dead link.
    pub fn cached_avatar(&self, chat_id: Uuid) -> Option<Vec<u8>> {
        let path = self.paths.avatar_file(&chat_id.to_string())?;
        let ttl_path = self.paths.avatar_ttl_file(&chat_id.to_string());
        if !Self::avatar_file_fresh(&path, ttl_path) {
            return None;
        }
        std::fs::read(path).ok()
    }

    pub fn store_avatar(&self, chat_id: Uuid, bytes: &[u8]) -> Result<(), AppError> {
        self.store_avatar_inner(chat_id, bytes, None)
    }

    /// Cache a fallback group avatar for the short transient window so a
    /// recovered bridge/CDN replaces it quickly, without hiding it while the
    /// source is unavailable.
    pub fn store_avatar_transient(&self, chat_id: Uuid, bytes: &[u8]) -> Result<(), AppError> {
        self.store_avatar_inner(
            chat_id,
            bytes,
            Some(crate::storage::AVATAR_TRANSIENT_MISS_TTL),
        )
    }

    /// Shorten an existing cached chat avatar's remaining lifetime (for
    /// example after a failed refresh fell back to old bytes). Never lengthens
    /// an existing TTL and never touches an already-expired cache.
    pub fn shorten_avatar_ttl(&self, chat_id: Uuid, ttl: Duration) {
        let Some(base) = self.paths.avatar_file(&chat_id.to_string()) else {
            return;
        };
        let ttl_path = self.paths.avatar_ttl_file(&chat_id.to_string());
        Self::shorten_ttl_file(&base, ttl_path, ttl);
    }

    /// Shorten an existing cached sender avatar's remaining lifetime and
    /// restart the short refresh-backoff window from now. The backoff clock is
    /// the sidecar's own mtime; the base file mtime stays the original fetch
    /// timestamp so repeated backoffs can never extend stale bytes past the
    /// 30-day sender cache maximum.
    pub fn shorten_sender_avatar_ttl(&self, remote_id: &str, ttl: Duration) {
        let Some(base) = self.paths.sender_avatar_file(remote_id) else {
            return;
        };
        let ttl_path = self.paths.sender_avatar_ttl_file(remote_id);
        Self::shorten_ttl_file_for(
            &base,
            ttl_path,
            ttl,
            SENDER_AVATAR_CACHE_TTL,
            SENDER_AVATAR_CACHE_TTL,
            true,
        );
    }

    fn shorten_ttl_file(base: &Path, ttl_path: Option<PathBuf>, ttl: Duration) {
        Self::shorten_ttl_file_for(
            base,
            ttl_path,
            ttl,
            AVATAR_CACHE_TTL,
            AVATAR_CACHE_TTL,
            false,
        );
    }

    fn shorten_ttl_file_for(
        base: &Path,
        ttl_path: Option<PathBuf>,
        ttl: Duration,
        default_ttl: Duration,
        max_ttl: Duration,
        sidecar_mtime_clock: bool,
    ) {
        let Some(ttl_path) = ttl_path else {
            return;
        };
        if !base.exists() {
            return;
        }
        let current = Self::avatar_ttl_from_path_for(&ttl_path, default_ttl, max_ttl);
        // An invalid/zero sidecar already marks the cache expired; rewriting
        // it would promote the entry back into a fresh window.
        if current.is_zero() {
            return;
        }
        let wanted = ttl.min(max_ttl).max(Duration::from_secs(1));
        let next = current.min(wanted);
        if ttl_path.exists() && next >= current {
            if !sidecar_mtime_clock {
                return;
            }
            // Restart an expired backoff window; leave an active one alone.
            let active = std::fs::metadata(&ttl_path)
                .and_then(|meta| meta.modified())
                .ok()
                .is_some_and(|modified| {
                    SystemTime::now()
                        .duration_since(modified)
                        .unwrap_or_default()
                        <= current
                });
            if active {
                return;
            }
        }
        // The sidecar mtime is the backoff clock. Writing it never touches the
        // base mtime, so a failed write leaves stale bytes stale-servable and
        // repeated backoffs cannot extend the 30-day maximum fetch lifetime.
        if let Err(error) = atomic_write_private(&ttl_path, next.as_secs().to_string().as_bytes()) {
            tracing::debug!(%error, "could not write avatar ttl sidecar");
        }
    }

    fn store_avatar_inner(
        &self,
        chat_id: Uuid,
        bytes: &[u8],
        transient_ttl: Option<Duration>,
    ) -> Result<(), AppError> {
        let path = self
            .paths
            .avatar_file(&chat_id.to_string())
            .ok_or_else(|| AppError::internal("invalid chat id"))?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let ttl_file = self.paths.avatar_ttl_file(&chat_id.to_string());
        // Ordering matters on partial failure: a transient store writes its
        // short TTL BEFORE replacing the base, so a failure can only shorten
        // the old cache. A permanent store removes an old short TTL only AFTER
        // the new base landed, so a failure leaves the old short TTL intact
        // instead of promoting fallback bytes to the full week.
        if let Some(ttl) = transient_ttl {
            if ttl.is_zero() {
                return Err(AppError::internal("invalid transient avatar ttl"));
            }
            let ttl = ttl.min(AVATAR_CACHE_TTL).as_secs().max(1);
            let ttl_file = ttl_file
                .as_ref()
                .ok_or_else(|| AppError::internal("invalid chat id"))?;
            atomic_write_private(ttl_file, ttl.to_string().as_bytes())?;
        }
        atomic_write_private(&path, bytes)?;
        if transient_ttl.is_none() {
            if let Some(ttl_file) = ttl_file.as_ref() {
                match std::fs::remove_file(ttl_file) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => {
                        tracing::debug!(%error, "could not remove avatar ttl sidecar");
                    }
                }
            }
        }
        self.remove_avatar_variants(chat_id);
        if let Some(missing) = self.paths.avatar_missing_file(&chat_id.to_string()) {
            let _ = std::fs::remove_file(missing);
        }
        Ok(())
    }

    fn avatar_ttl_from_path(ttl_path: &Path) -> Duration {
        Self::avatar_ttl_from_path_for(ttl_path, AVATAR_CACHE_TTL, AVATAR_CACHE_TTL)
    }

    fn avatar_ttl_from_path_for(
        ttl_path: &Path,
        default_ttl: Duration,
        max_ttl: Duration,
    ) -> Duration {
        match std::fs::read_to_string(ttl_path) {
            Ok(raw) => match raw.trim().parse::<u64>() {
                Ok(0) | Err(_) => Duration::ZERO,
                Ok(seconds) => Duration::from_secs(seconds).min(max_ttl),
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => default_ttl,
            // A sidecar we cannot read must shorten/expire the entry, never
            // fall back to the long default.
            Err(_) => Duration::ZERO,
        }
    }

    fn avatar_file_fresh(path: &Path, ttl_path: Option<PathBuf>) -> bool {
        let Ok(modified) = std::fs::metadata(path).and_then(|meta| meta.modified()) else {
            return false;
        };
        let age = SystemTime::now()
            .duration_since(modified)
            .unwrap_or_default();
        let ttl = ttl_path
            .as_deref()
            .map_or(AVATAR_CACHE_TTL, Self::avatar_ttl_from_path);
        !ttl.is_zero() && age <= ttl
    }

    fn sender_avatar_file_freshness(
        path: &Path,
        ttl_path: Option<PathBuf>,
    ) -> Option<SenderAvatarFreshness> {
        let modified = std::fs::metadata(path).ok()?.modified().ok()?;
        let now = SystemTime::now();
        let age = now.duration_since(modified).unwrap_or_default();
        // The base mtime is the original fetch time (backoff only touches the
        // sidecar), so once it exceeds the 30-day max neither sidecars nor
        // backoff refreshes may resurrect the bytes.
        if age > SENDER_AVATAR_CACHE_TTL {
            return None;
        }
        // A TTL sidecar marks transient/shortened fallback bytes and its own
        // mtime is the backoff clock. It must expire at its recorded TTL
        // instead of being served stale until the 30-day maximum.
        if let Some(ttl_path) = ttl_path.filter(|ttl_path| ttl_path.exists()) {
            let ttl = Self::avatar_ttl_from_path_for(
                &ttl_path,
                SENDER_AVATAR_CACHE_TTL,
                SENDER_AVATAR_CACHE_TTL,
            );
            if ttl.is_zero() {
                return None;
            }
            let sidecar_modified = std::fs::metadata(&ttl_path).ok()?.modified().ok()?;
            let backoff_age = now.duration_since(sidecar_modified).unwrap_or_default();
            return (backoff_age <= ttl).then_some(SenderAvatarFreshness::Fresh);
        }
        if age <= SENDER_AVATAR_FRESH_TTL {
            Some(SenderAvatarFreshness::Fresh)
        } else {
            Some(SenderAvatarFreshness::Stale)
        }
    }

    fn remove_avatar_variants(&self, chat_id: Uuid) {
        for size in AVATAR_VARIANT_SIZES {
            if let Some(path) = self.paths.avatar_variant_file(&chat_id.to_string(), size) {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    fn read_fresh_avatar_file(path: &Path) -> Option<Vec<u8>> {
        Self::read_avatar_file_within(path, AVATAR_CACHE_TTL)
    }

    fn read_avatar_file_within(path: &Path, ttl: Duration) -> Option<Vec<u8>> {
        let modified = std::fs::metadata(path).ok()?.modified().ok()?;
        let age = SystemTime::now()
            .duration_since(modified)
            .unwrap_or_default();
        if age > ttl {
            return None;
        }
        std::fs::read(path).ok()
    }

    fn valid_avatar_digest(digest: &str) -> bool {
        digest.len() == 16 && digest.bytes().all(|byte| byte.is_ascii_hexdigit())
    }

    /// Decode a resized variant only when its header names the expected base
    /// digest; bytes and digest share one atomically-written file so a stale
    /// resize racing a base invalidation can never masquerade as the new base.
    /// Legacy raw variants (without a valid v1 header) are ignored safely and
    /// recomputed rather than trusted as current.
    fn decode_avatar_variant(raw: Vec<u8>, expected_digest: &str) -> Option<Vec<u8>> {
        if !Self::valid_avatar_digest(expected_digest) {
            return None;
        }
        let newline = raw.iter().position(|byte| *byte == b'\n')?;
        let header = std::str::from_utf8(&raw[..newline]).ok()?;
        let digest = header.strip_prefix("v1:")?;
        if !Self::valid_avatar_digest(digest) || digest != expected_digest {
            return None;
        }
        let body = &raw[newline + 1..];
        if body.is_empty() {
            return None;
        }
        Some(body.to_vec())
    }

    fn encode_avatar_variant(digest: &str, bytes: &[u8]) -> Vec<u8> {
        let mut encoded = Vec::with_capacity(3 + digest.len() + 1 + bytes.len());
        encoded.extend_from_slice(b"v1:");
        encoded.extend_from_slice(digest.as_bytes());
        encoded.push(b'\n');
        encoded.extend_from_slice(bytes);
        encoded
    }

    pub fn cached_avatar_variant(
        &self,
        chat_id: Uuid,
        size: u32,
        expected_digest: &str,
    ) -> Option<Vec<u8>> {
        let chat_id_string = chat_id.to_string();
        // A variant may never outlive the base it was resized from: once the
        // base expired (including a short transient cache) the variant is
        // stale and must be recomputed from a fresh base instead.
        let base = self.paths.avatar_file(&chat_id_string)?;
        let ttl_path = self.paths.avatar_ttl_file(&chat_id_string);
        if !Self::avatar_file_fresh(&base, ttl_path) {
            return None;
        }
        let path = self.paths.avatar_variant_file(&chat_id_string, size)?;
        let raw = Self::read_fresh_avatar_file(&path)?;
        Self::decode_avatar_variant(raw, expected_digest)
    }

    pub fn store_avatar_variant(
        &self,
        chat_id: Uuid,
        size: u32,
        bytes: &[u8],
        digest: &str,
    ) -> Result<(), AppError> {
        if !Self::valid_avatar_digest(digest) || bytes.is_empty() {
            return Err(AppError::internal("invalid avatar variant"));
        }
        let path = self
            .paths
            .avatar_variant_file(&chat_id.to_string(), size)
            .ok_or_else(|| AppError::internal("invalid chat id"))?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let encoded = Self::encode_avatar_variant(digest, bytes);
        Ok(atomic_write_private(&path, &encoded)?)
    }

    /// The newest sender photo URL stored for a participant, used as a refresh
    /// fallback when the live bridge lookup cannot answer (expired CDN link or
    /// a reconnecting session).
    pub async fn latest_sender_avatar(
        &self,
        chat_id: Uuid,
        sender_id: &str,
    ) -> Result<Option<String>, AppError> {
        let value: Option<String> = sqlx::query_scalar(
            "SELECT sender_avatar FROM messages \
             WHERE chat_id = ? AND sender_id = ? AND sender_avatar IS NOT NULL \
               AND TRIM(sender_avatar) <> '' \
             ORDER BY timestamp DESC LIMIT 1",
        )
        .bind(chat_id.to_string())
        .bind(sender_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(value)
    }

    /// Forget stored sender photo URLs when the bridge explicitly answers
    /// that the person has no avatar, so a later bridge outage cannot revive
    /// a photo that was removed. The sender cache and negative marker are
    /// global per sender id, so stored URLs are cleared across every chat
    /// rather than only the conversation that triggered the removal.
    pub async fn clear_latest_sender_avatars(
        &self,
        _chat_id: Uuid,
        sender_id: &str,
    ) -> Result<(), AppError> {
        self.clear_latest_sender_avatars_for_senders(&[sender_id.to_owned()])
            .await
    }

    /// Clear stored sender photo URLs for every equivalent sender spelling
    /// (for example LID/phone aliases) across every chat.
    pub async fn clear_latest_sender_avatars_for_senders(
        &self,
        sender_ids: &[String],
    ) -> Result<(), AppError> {
        let mut unique: Vec<&str> = Vec::new();
        for sender_id in sender_ids {
            if !sender_id.is_empty() && !unique.contains(&sender_id.as_str()) {
                unique.push(sender_id.as_str());
            }
        }
        if unique.is_empty() {
            return Ok(());
        }
        // Include stored spellings that normalize to the same sender id (for
        // example a device-suffixed JID `420123:4@s.whatsapp.net` vs the
        // canonical `420123@s.whatsapp.net`).
        let mut match_ids: Vec<String> = unique.iter().map(|id| (*id).to_owned()).collect();
        let mut target_keys: Vec<String> = Vec::new();
        for id in &unique {
            let key = Self::sender_id_match_key(id);
            if !target_keys.contains(&key) {
                target_keys.push(key);
            }
        }
        let existing: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT sender_id FROM messages \
             WHERE sender_avatar IS NOT NULL AND sender_id IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?;
        for sender_id in existing {
            if !match_ids.contains(&sender_id)
                && target_keys.contains(&Self::sender_id_match_key(&sender_id))
            {
                match_ids.push(sender_id);
            }
        }
        let placeholders = vec!["?"; match_ids.len()].join(",");
        let sql = format!(
            "UPDATE messages SET sender_avatar = NULL \
             WHERE sender_id IN ({placeholders}) AND sender_avatar IS NOT NULL"
        );
        let mut query = sqlx::query(&sql);
        for sender_id in &match_ids {
            query = query.bind(sender_id);
        }
        query.execute(&self.pool).await?;
        Ok(())
    }

    fn sender_id_match_key(value: &str) -> String {
        let trimmed = value.trim();
        if let Some((user, domain)) = trimmed.split_once('@') {
            let user = user.split(':').next().unwrap_or_default();
            let domain = domain.trim().to_ascii_lowercase();
            let domain = if domain == "c.us" {
                "s.whatsapp.net".to_owned()
            } else {
                domain
            };
            format!("{user}@{domain}")
        } else {
            trimmed.to_owned()
        }
    }

    /// True while a negative avatar marker is still fresh. A transient
    /// failure (bridge error, expired CDN URL, download error) expires in
    /// [`AVATAR_TRANSIENT_MISS_TTL`]; only a bridge's explicit "no avatar"
    /// answer is remembered for the longer [`AVATAR_NO_AVATAR_MISS_TTL`].
    pub fn avatar_known_missing(&self, chat_id: Uuid) -> bool {
        let Some(path) = self.paths.avatar_missing_file(&chat_id.to_string()) else {
            return false;
        };
        Self::missing_marker_is_fresh(&path)
    }

    pub fn mark_avatar_missing(&self, chat_id: Uuid, kind: AvatarMissKind) {
        let Some(path) = self.paths.avatar_missing_file(&chat_id.to_string()) else {
            return;
        };
        Self::write_missing_marker(&path, kind);
    }

    pub fn clear_avatar_missing(&self, chat_id: Uuid) {
        if let Some(path) = self.paths.avatar_missing_file(&chat_id.to_string()) {
            let _ = std::fs::remove_file(path);
        }
    }

    /// True once a live event explicitly removed the chat's photo.
    pub fn chat_avatar_marked_removed(&self, chat_id: Uuid) -> bool {
        self.paths
            .avatar_removed_file(&chat_id.to_string())
            .is_some_and(|path| path.exists())
    }

    /// Durably remember that a live event explicitly removed the chat photo.
    pub fn mark_chat_avatar_removed(&self, chat_id: Uuid) {
        let Some(path) = self.paths.avatar_removed_file(&chat_id.to_string()) else {
            return;
        };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Err(error) = atomic_write_private(&path, b"removed") {
            tracing::debug!(%error, chat_id = %chat_id, "could not persist avatar removal tombstone");
        }
    }

    /// Clear the removal tombstone when a live event supplies a new photo URL.
    pub fn clear_chat_avatar_removed(&self, chat_id: Uuid) {
        let Some(path) = self.paths.avatar_removed_file(&chat_id.to_string()) else {
            return;
        };
        match std::fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                tracing::debug!(%error, chat_id = %chat_id, "could not clear avatar removal tombstone");
            }
        }
    }

    /// Drop both the cached bytes and the negative marker for a chat avatar.
    /// Used when a composite group avatar's membership changed or a chat
    /// event changed/removed the photo.
    pub fn delete_chat_avatar(&self, chat_id: Uuid) {
        if let Some(path) = self.paths.avatar_file(&chat_id.to_string()) {
            let _ = std::fs::remove_file(path);
        }
        if let Some(ttl_file) = self.paths.avatar_ttl_file(&chat_id.to_string()) {
            let _ = std::fs::remove_file(ttl_file);
        }
        self.remove_avatar_variants(chat_id);
        if let Some(full) = self.paths.avatar_full_file(&chat_id.to_string()) {
            let _ = std::fs::remove_file(full);
        }
        self.clear_avatar_missing(chat_id);
    }

    /// A full-size avatar fetched for this exact small photo. A changed or
    /// removed small photo has another digest, so an old original never
    /// outlives it.
    pub fn cached_full_avatar(path: &Path, base_digest: &str) -> Option<Vec<u8>> {
        let raw = Self::read_avatar_file_within(path, AVATAR_FULL_TTL)?;
        Self::decode_avatar_variant(raw, base_digest)
    }

    /// Keep a full-size avatar next to the small one, never in place of it,
    /// and drop expired or excess originals.
    pub fn store_full_avatar(path: &Path, base_digest: &str, bytes: &[u8]) -> Result<(), AppError> {
        if !Self::valid_avatar_digest(base_digest) || bytes.is_empty() {
            return Err(AppError::internal("invalid full avatar"));
        }
        let dir = path
            .parent()
            .ok_or_else(|| AppError::internal("invalid avatar path"))?;
        std::fs::create_dir_all(dir)?;
        atomic_write_private(path, &Self::encode_avatar_variant(base_digest, bytes))?;
        let mut files: Vec<(SystemTime, PathBuf)> = std::fs::read_dir(dir)?
            .flatten()
            .map(|entry| entry.path())
            .filter(|file| file != path && file.extension().is_some_and(|ext| ext == "full"))
            .filter_map(|file| Some((std::fs::metadata(&file).ok()?.modified().ok()?, file)))
            .collect();
        files.sort_unstable_by(|left, right| right.0.cmp(&left.0));
        let now = SystemTime::now();
        for (index, (modified, file)) in files.into_iter().enumerate() {
            let expired = now.duration_since(modified).unwrap_or_default() > AVATAR_FULL_TTL;
            if expired || index + 1 >= AVATAR_FULL_MAX_FILES {
                let _ = std::fs::remove_file(file);
            }
        }
        Ok(())
    }

    /// Distinct incoming sender ids in a chat, newest first. Fallback for
    /// group avatars when no participant rows were stored yet.
    pub async fn recent_chat_sender_ids(
        &self,
        chat_id: Uuid,
        limit: u32,
    ) -> Result<Vec<String>, AppError> {
        let rows = sqlx::query(
            "SELECT sender_id FROM messages \
             WHERE chat_id = ? AND sender_id IS NOT NULL AND TRIM(sender_id) <> '' \
               AND direction = ? \
             GROUP BY sender_id ORDER BY MAX(timestamp) DESC LIMIT ?",
        )
        .bind(chat_id.to_string())
        .bind(crate::models::Direction::Incoming.as_str())
        .bind(i64::from(limit.min(32)))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(|row| row.try_get::<String, _>("sender_id").ok())
            .collect())
    }

    /// The same cache, keyed by the participant's WhatsApp JID, for the small
    /// photos next to group messages. Valid stale bytes (older than the fresh
    /// week, younger than the 30-day sender cache lifetime) are returned too so
    /// callers can serve them while refreshing in the background; use
    /// [`Self::cached_sender_avatar_with_freshness`] to distinguish them.
    pub fn cached_sender_avatar(&self, remote_id: &str) -> Option<Vec<u8>> {
        self.cached_sender_avatar_with_freshness(remote_id)
            .map(|(bytes, _freshness)| bytes)
    }

    /// Cached sender bytes plus whether they crossed the 7-day fresh window.
    pub fn cached_sender_avatar_with_freshness(
        &self,
        remote_id: &str,
    ) -> Option<(Vec<u8>, SenderAvatarFreshness)> {
        let path = self.paths.sender_avatar_file(remote_id)?;
        let ttl_path = self.paths.sender_avatar_ttl_file(remote_id);
        let freshness = Self::sender_avatar_file_freshness(&path, ttl_path)?;
        std::fs::read(path).ok().map(|bytes| (bytes, freshness))
    }

    pub fn cached_sender_avatar_is_stale(&self, remote_id: &str) -> bool {
        self.cached_sender_avatar_with_freshness(remote_id)
            .is_some_and(|(_, freshness)| freshness == SenderAvatarFreshness::Stale)
    }

    /// Bytes retained after an expired refresh-backoff sidecar. Transient or
    /// stale-refresh fallbacks keep the base file on disk; when the 90s backoff
    /// elapses and a still-failing bridge is retried, these bytes let callers
    /// keep serving the last good avatar and start a fresh backoff instead of
    /// turning into a miss. Both a valid sidecar and a base still within the
    /// 30-day maximum fetch lifetime are required; old sidecars cannot
    /// resurrect/refresh expired bytes.
    pub fn sender_avatar_backoff_fallback(&self, remote_id: &str) -> Option<Vec<u8>> {
        let base = self.paths.sender_avatar_file(remote_id)?;
        let ttl_path = self.paths.sender_avatar_ttl_file(remote_id)?;
        if !ttl_path.exists() {
            return None;
        }
        let ttl = Self::avatar_ttl_from_path_for(
            &ttl_path,
            SENDER_AVATAR_CACHE_TTL,
            SENDER_AVATAR_CACHE_TTL,
        );
        if ttl.is_zero() {
            return None;
        }
        let modified = std::fs::metadata(&base).ok()?.modified().ok()?;
        let age = SystemTime::now()
            .duration_since(modified)
            .unwrap_or_default();
        if age > SENDER_AVATAR_CACHE_TTL {
            return None;
        }
        std::fs::read(base).ok()
    }

    pub fn store_sender_avatar(&self, remote_id: &str, bytes: &[u8]) -> Result<(), AppError> {
        self.store_sender_avatar_inner(remote_id, bytes, None)
    }

    /// Cache a sender photo reached through a transient bridge failure (for
    /// example a stale stored URL used while the bridge is rate-limiting) for
    /// the short transient window.
    pub fn store_sender_avatar_transient(
        &self,
        remote_id: &str,
        bytes: &[u8],
    ) -> Result<(), AppError> {
        self.store_sender_avatar_inner(
            remote_id,
            bytes,
            Some(crate::storage::AVATAR_TRANSIENT_MISS_TTL),
        )
    }

    fn store_sender_avatar_inner(
        &self,
        remote_id: &str,
        bytes: &[u8],
        transient_ttl: Option<Duration>,
    ) -> Result<(), AppError> {
        let path = self
            .paths
            .sender_avatar_file(remote_id)
            .ok_or_else(|| AppError::internal("invalid sender id"))?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let ttl_file = self.paths.sender_avatar_ttl_file(remote_id);
        if let Some(ttl) = transient_ttl {
            if ttl.is_zero() {
                return Err(AppError::internal("invalid transient avatar ttl"));
            }
            let ttl = ttl.min(SENDER_AVATAR_CACHE_TTL).as_secs().max(1);
            let ttl_file = ttl_file
                .as_ref()
                .ok_or_else(|| AppError::internal("invalid sender id"))?;
            atomic_write_private(ttl_file, ttl.to_string().as_bytes())?;
        }
        atomic_write_private(&path, bytes)?;
        if transient_ttl.is_none() {
            if let Some(ttl_file) = ttl_file.as_ref() {
                match std::fs::remove_file(ttl_file) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => {
                        tracing::debug!(%error, "could not remove sender avatar ttl sidecar");
                    }
                }
            }
        }
        self.remove_sender_avatar_variants(remote_id);
        if let Some(missing) = self.paths.sender_avatar_missing_file(remote_id) {
            let _ = std::fs::remove_file(missing);
        }
        Ok(())
    }

    /// Whether the currently cached sender photo carries a shortened TTL, so
    /// a group composite built from transient fallback bytes is also short.
    pub fn sender_avatar_cache_is_transient(&self, remote_id: &str) -> bool {
        let Some(base) = self.paths.sender_avatar_file(remote_id) else {
            return false;
        };
        if !base.exists() {
            return false;
        }
        let Some(ttl_path) = self.paths.sender_avatar_ttl_file(remote_id) else {
            return false;
        };
        if !ttl_path.exists() {
            return false;
        }
        let ttl = Self::avatar_ttl_from_path_for(
            &ttl_path,
            SENDER_AVATAR_CACHE_TTL,
            SENDER_AVATAR_CACHE_TTL,
        );
        !ttl.is_zero() && ttl < SENDER_AVATAR_CACHE_TTL
    }

    /// Drop cached sender bytes and variants without leaving a negative marker
    /// (callers explicitly mark NoAvatar when the bridge says there is none).
    pub fn delete_sender_avatar(&self, remote_id: &str) {
        if let Some(path) = self.paths.sender_avatar_file(remote_id) {
            let _ = std::fs::remove_file(path);
        }
        if let Some(ttl_file) = self.paths.sender_avatar_ttl_file(remote_id) {
            let _ = std::fs::remove_file(ttl_file);
        }
        self.remove_sender_avatar_variants(remote_id);
        if let Some(full) = self.paths.sender_avatar_full_file(remote_id) {
            let _ = std::fs::remove_file(full);
        }
    }

    fn remove_sender_avatar_variants(&self, remote_id: &str) {
        for size in AVATAR_VARIANT_SIZES {
            if let Some(variant) = self.paths.sender_avatar_variant_file(remote_id, size) {
                let _ = std::fs::remove_file(variant);
            }
        }
    }

    pub fn cached_sender_avatar_variant(
        &self,
        remote_id: &str,
        size: u32,
        expected_digest: &str,
    ) -> Option<Vec<u8>> {
        let base = self.paths.sender_avatar_file(remote_id)?;
        let ttl_path = self.paths.sender_avatar_ttl_file(remote_id);
        // Stale bases stay servable while a refresh runs, so their resized
        // variants stay valid too until the longer sender cache TTL expires.
        Self::sender_avatar_file_freshness(&base, ttl_path)?;
        let path = self.paths.sender_avatar_variant_file(remote_id, size)?;
        let raw = Self::read_avatar_file_within(&path, SENDER_AVATAR_CACHE_TTL)?;
        Self::decode_avatar_variant(raw, expected_digest)
    }

    pub fn store_sender_avatar_variant(
        &self,
        remote_id: &str,
        size: u32,
        bytes: &[u8],
        digest: &str,
    ) -> Result<(), AppError> {
        if !Self::valid_avatar_digest(digest) || bytes.is_empty() {
            return Err(AppError::internal("invalid avatar variant"));
        }
        let path = self
            .paths
            .sender_avatar_variant_file(remote_id, size)
            .ok_or_else(|| AppError::internal("invalid sender id"))?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let encoded = Self::encode_avatar_variant(digest, bytes);
        Ok(atomic_write_private(&path, &encoded)?)
    }

    pub fn sender_avatar_known_missing(&self, remote_id: &str) -> bool {
        let Some(path) = self.paths.sender_avatar_missing_file(remote_id) else {
            return false;
        };
        Self::missing_marker_is_fresh(&path)
    }

    /// The kind of a fresh sender negative marker, used to tell an explicit
    /// no-photo from a transient failure when composing a group avatar.
    pub fn sender_avatar_missing_kind(&self, remote_id: &str) -> Option<AvatarMissKind> {
        let path = self.paths.sender_avatar_missing_file(remote_id)?;
        if !Self::missing_marker_is_fresh(&path) {
            return None;
        }
        Some(Self::missing_marker_kind(&path))
    }

    pub fn mark_sender_avatar_missing(&self, remote_id: &str, kind: AvatarMissKind) {
        let Some(path) = self.paths.sender_avatar_missing_file(remote_id) else {
            return;
        };
        Self::write_missing_marker(&path, kind);
    }

    pub fn clear_sender_avatar_missing(&self, remote_id: &str) {
        if let Some(path) = self.paths.sender_avatar_missing_file(remote_id) {
            let _ = std::fs::remove_file(path);
        }
    }

    /// True once a bridge null explicitly removed the sender's photo.
    pub fn sender_avatar_marked_removed(&self, remote_id: &str) -> bool {
        self.paths
            .sender_avatar_removed_file(remote_id)
            .is_some_and(|path| path.exists())
    }

    /// Durably remember that a bridge null explicitly removed the sender's
    /// photo; survives no-avatar marker expiry and reconnect marker clears.
    pub fn mark_sender_avatar_removed(&self, remote_id: &str) {
        let Some(path) = self.paths.sender_avatar_removed_file(remote_id) else {
            return;
        };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Err(error) = atomic_write_private(&path, b"removed") {
            tracing::debug!(%error, remote_id, "could not persist sender avatar removal tombstone");
        }
    }

    /// Clear the sender removal tombstone once a live/fresh photo URL arrives.
    pub fn clear_sender_avatar_removed(&self, remote_id: &str) {
        let Some(path) = self.paths.sender_avatar_removed_file(remote_id) else {
            return;
        };
        match std::fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                tracing::debug!(%error, remote_id, "could not clear sender avatar removal tombstone");
            }
        }
    }

    /// Drop every negative avatar marker (chat and sender photos). Called
    /// when a bridge session reconnects, because a null/error cached while it
    /// was offline must not keep hiding a photo that is available again.
    pub fn clear_all_avatar_missing(&self) -> usize {
        let Ok(entries) = std::fs::read_dir(self.paths.avatar_dir()) else {
            return 0;
        };
        let mut removed = 0;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) == Some("none")
                && std::fs::remove_file(&path).is_ok()
            {
                removed += 1;
            }
        }
        removed
    }

    fn missing_marker_kind(path: &Path) -> AvatarMissKind {
        match std::fs::read(path).as_deref() {
            Ok(b"no_avatar") => AvatarMissKind::NoAvatar,
            // Older markers were empty; treat unknown content as transient so
            // an avatar recovers quickly instead of staying hidden for long.
            _ => AvatarMissKind::Transient,
        }
    }

    fn missing_marker_is_fresh(path: &Path) -> bool {
        let Ok(modified) = std::fs::metadata(path).and_then(|meta| meta.modified()) else {
            return false;
        };
        let ttl = match Self::missing_marker_kind(path) {
            AvatarMissKind::NoAvatar => AVATAR_NO_AVATAR_MISS_TTL,
            AvatarMissKind::Transient => AVATAR_TRANSIENT_MISS_TTL,
        };
        SystemTime::now()
            .duration_since(modified)
            .unwrap_or_default()
            < ttl
    }

    fn write_missing_marker(path: &Path, kind: AvatarMissKind) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let content: &[u8] = match kind {
            AvatarMissKind::Transient => b"transient",
            AvatarMissKind::NoAvatar => b"no_avatar",
        };
        let _ = atomic_write_private(path, content);
    }

    /* --------------------------------------------------------------------- */
    /* Contacts and settings                                                 */
    /* --------------------------------------------------------------------- */

    async fn canonical_alias_lookup(&self, remote_id: &str) -> Result<Option<String>, AppError> {
        sqlx::query_scalar(
            "SELECT canonical_remote_id FROM chat_aliases WHERE remote_id = ? \
             ORDER BY CASE WHEN account_id IS NULL THEN 0 ELSE 1 END, \
                      created_at DESC LIMIT 1",
        )
        .bind(remote_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(Into::into)
    }

    /// Merge one LID↔PN contact pair.
    ///
    /// A canonical PN row inherits a valid LID alias name/phone/avatar and
    /// nickname (an existing canonical nickname wins; the LID one fills an
    /// empty slot) when its own field is missing or is a masked placeholder,
    /// then the duplicate LID row is removed. The LID→PN mapping is recorded in
    /// `chat_aliases` if it was not already present, so lookups still resolve.
    /// Without a canonical target the LID row is only sanitized.
    async fn cleanup_lid_contact_row(
        &self,
        lid: &str,
        canonical: Option<&str>,
    ) -> Result<(), AppError> {
        if !is_lid_remote(lid) {
            return Ok(());
        }
        let lid_row = sqlx::query(
            "SELECT name, name_source, saved_name, verified_name, notify_name, \
                    nickname, phone_number, avatar_url FROM contacts \
             WHERE remote_id = ? LIMIT 1",
        )
        .bind(lid)
        .fetch_optional(&self.pool)
        .await?;
        let Some(lid_row) = lid_row else {
            return Ok(());
        };
        let lid_name_raw: Option<String> = lid_row
            .try_get::<Option<String>, _>("name")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let lid_source_raw: Option<String> = lid_row
            .try_get::<Option<String>, _>("name_source")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let lid_saved_raw: Option<String> = lid_row
            .try_get::<Option<String>, _>("saved_name")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let lid_verified_raw: Option<String> = lid_row
            .try_get::<Option<String>, _>("verified_name")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let lid_notify_raw: Option<String> = lid_row
            .try_get::<Option<String>, _>("notify_name")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let (lid_saved, lid_verified, lid_notify, lid_legacy) = existing_contact_name_buckets(
            lid_name_raw.as_deref(),
            lid_source_raw.as_deref(),
            lid_saved_raw.as_deref(),
            lid_verified_raw.as_deref(),
            lid_notify_raw.as_deref(),
        );
        let (lid_name_display, _, _) = resolve_display_name(
            lid_saved.as_ref(),
            lid_verified.as_ref(),
            lid_notify.as_ref(),
            lid_legacy.as_ref(),
        );
        let lid_nickname: Option<String> = lid_row
            .try_get::<Option<String>, _>("nickname")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let lid_phone_raw: Option<String> = lid_row
            .try_get::<Option<String>, _>("phone_number")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let lid_avatar: Option<String> = lid_row
            .try_get::<Option<String>, _>("avatar_url")?
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let lid_name = lid_name_raw.as_deref().and_then(valid_contact_name);
        let lid_phone = sanitize_contact_phone(lid, lid_phone_raw.as_deref());
        let now = now_ms();

        let canonical = canonical.filter(|value| !value.is_empty());
        let Some(canonical) = canonical else {
            if lid_name != lid_name_raw || lid_phone != lid_phone_raw {
                sqlx::query(
                    "UPDATE contacts SET name = ?, phone_number = ?, updated_at = ? \
                     WHERE remote_id = ?",
                )
                .bind(lid_name.as_deref())
                .bind(lid_phone.as_deref())
                .bind(now)
                .bind(lid)
                .execute(&self.pool)
                .await?;
            }
            return Ok(());
        };

        let canonical_row = sqlx::query(
            "SELECT name, name_source, saved_name, verified_name, notify_name, \
                    nickname, phone_number, avatar_url FROM contacts \
             WHERE remote_id = ? LIMIT 1",
        )
        .bind(canonical)
        .fetch_optional(&self.pool)
        .await?;
        let canonical_name_raw: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("name"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let canonical_source_raw: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("name_source"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let canonical_saved_raw: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("saved_name"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let canonical_verified_raw: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("verified_name"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let canonical_notify_raw: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("notify_name"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let (canonical_saved, canonical_verified, canonical_notify, canonical_legacy) =
            existing_contact_name_buckets(
                canonical_name_raw.as_deref(),
                canonical_source_raw.as_deref(),
                canonical_saved_raw.as_deref(),
                canonical_verified_raw.as_deref(),
                canonical_notify_raw.as_deref(),
            );
        let (canonical_display, _, _) = resolve_display_name(
            canonical_saved.as_ref(),
            canonical_verified.as_ref(),
            canonical_notify.as_ref(),
            canonical_legacy.as_ref(),
        );
        let canonical_name = canonical_display;
        let canonical_nickname: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("nickname"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let canonical_phone_raw: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("phone_number"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let canonical_phone = canonical_phone_raw
            .as_deref()
            .and_then(|value| sanitize_contact_phone(canonical, Some(value)));
        let canonical_avatar: Option<String> = canonical_row
            .as_ref()
            .map(|row| row.try_get::<Option<String>, _>("avatar_url"))
            .transpose()?
            .flatten()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let derived_phone = phone_from_phone_remote(canonical);

        let new_saved = canonical_saved.or(lid_saved);
        let new_verified = canonical_verified.or(lid_verified);
        let new_notify = canonical_notify.or(lid_notify);
        let new_legacy = canonical_legacy.or(lid_legacy);
        let (new_name, new_source, _) = resolve_display_name(
            new_saved.as_ref(),
            new_verified.as_ref(),
            new_notify.as_ref(),
            new_legacy.as_ref(),
        );
        let _ = lid_name_display;
        // Existing canonical nickname wins; a LID nickname fills only an empty
        // canonical slot so a user-set nickname is never lost on merge.
        let new_nickname = canonical_nickname.clone().or(lid_nickname);
        let new_phone = canonical_phone.clone().or(lid_phone).or(derived_phone);
        let new_avatar = canonical_avatar.clone().or(lid_avatar);
        if canonical_row.is_none() {
            if new_name.is_some()
                || new_nickname.is_some()
                || new_phone.is_some()
                || new_avatar.is_some()
            {
                sqlx::query(
                    "INSERT INTO contacts \
                     (id, remote_id, name, name_source, saved_name, verified_name, \
                      notify_name, nickname, phone_number, avatar_url, updated_at) \
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(remote_id) DO NOTHING",
                )
                .bind(Uuid::new_v4().to_string())
                .bind(canonical)
                .bind(new_name.as_deref())
                .bind(new_source)
                .bind(new_saved.as_deref())
                .bind(new_verified.as_deref())
                .bind(new_notify.as_deref())
                .bind(new_nickname.as_deref())
                .bind(new_phone.as_deref())
                .bind(new_avatar.as_deref())
                .bind(now)
                .execute(&self.pool)
                .await?;
            }
        } else if new_name != canonical_name
            || new_source != canonical_source_raw.as_deref()
            || new_saved != canonical_saved_raw
            || new_verified != canonical_verified_raw
            || new_notify != canonical_notify_raw
            || new_nickname != canonical_nickname
            || new_phone != canonical_phone
            || new_avatar != canonical_avatar
        {
            sqlx::query(
                "UPDATE contacts SET name = ?, name_source = ?, saved_name = ?, \
                 verified_name = ?, notify_name = ?, nickname = ?, phone_number = ?, \
                 avatar_url = ?, updated_at = ? WHERE remote_id = ?",
            )
            .bind(new_name.as_deref())
            .bind(new_source)
            .bind(new_saved.as_deref())
            .bind(new_verified.as_deref())
            .bind(new_notify.as_deref())
            .bind(new_nickname.as_deref())
            .bind(new_phone.as_deref())
            .bind(new_avatar.as_deref())
            .bind(now)
            .bind(canonical)
            .execute(&self.pool)
            .await?;
        }
        // Record the LID→PN mapping even when the caller did not already
        // persist one, so later LID senders/chats/notifications resolve the
        // surviving canonical contact.
        let alias_exists: Option<String> = sqlx::query_scalar(
            "SELECT canonical_remote_id FROM chat_aliases WHERE remote_id = ? \
             ORDER BY created_at ASC LIMIT 1",
        )
        .bind(lid)
        .fetch_optional(&self.pool)
        .await?;
        if alias_exists.is_none() {
            sqlx::query(
                "INSERT INTO chat_aliases \
                 (remote_id, canonical_remote_id, source, account_id, created_at) \
                 SELECT ?, ?, 'whatsapp', NULL, ? \
                 WHERE NOT EXISTS (SELECT 1 FROM chat_aliases WHERE remote_id = ?)",
            )
            .bind(lid)
            .bind(canonical)
            .bind(now)
            .bind(lid)
            .execute(&self.pool)
            .await?;
        }
        // The merged LID duplicate is no longer needed; its alias row keeps
        // resolving the LID to the canonical PN.
        sqlx::query("DELETE FROM contacts WHERE remote_id = ?")
            .bind(lid)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Repair existing LID contact rows and direct-chat titles after aliases
    /// changed (called once when the storage opens).
    pub async fn repair_lid_metadata(&self) -> Result<(), AppError> {
        let alias_rows = sqlx::query(
            "SELECT remote_id, canonical_remote_id FROM chat_aliases \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut aliases: HashMap<String, String> = HashMap::new();
        for row in &alias_rows {
            let remote: String = row.try_get("remote_id")?;
            let canonical: String = row.try_get("canonical_remote_id")?;
            aliases.entry(remote).or_insert(canonical);
        }
        let lid_contacts: Vec<String> = sqlx::query_scalar(
            "SELECT remote_id FROM contacts WHERE remote_id IS NOT NULL \
             AND (remote_id LIKE '%@lid' OR remote_id LIKE '%@hosted.lid')",
        )
        .fetch_all(&self.pool)
        .await?;
        // Without an alias or a LID contact there is nothing this repair can
        // resolve; skip the full direct-chat scan on a fresh/ordinary account.
        if aliases.is_empty() && lid_contacts.is_empty() {
            return Ok(());
        }
        for lid in lid_contacts {
            self.cleanup_lid_contact_row(&lid, aliases.get(&lid).map(String::as_str))
                .await?;
        }

        let chats = sqlx::query(
            "SELECT id, remote_id, title, account_id, title_custom FROM chats \
             WHERE kind = 'direct' AND remote_id IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?;
        let now = now_ms();
        let mut conn = self.pool.acquire().await?;
        for row in chats {
            let id: String = row.try_get("id")?;
            let remote_id: String = row.try_get("remote_id")?;
            let title: String = row.try_get("title")?;
            let account: Option<String> = row.try_get("account_id")?;
            let title_custom: i64 = row.try_get("title_custom")?;
            if title_custom != 0 {
                continue;
            }
            let account_id = account
                .map(|value| {
                    Uuid::parse_str(&value).map_err(|error| {
                        AppError::internal(format_args!("invalid chat account id: {error}"))
                    })
                })
                .transpose()?;
            let resolved =
                resolve_direct_title_with_conn(&mut conn, &remote_id, &title, None, account_id)
                    .await?;
            if resolved != title {
                sqlx::query("UPDATE chats SET title = ?, updated_at = ? WHERE id = ?")
                    .bind(&resolved)
                    .bind(now)
                    .bind(&id)
                    .execute(&self.pool)
                    .await?;
            }
        }
        Ok(())
    }

    /// Room ids of the instance-local chats in this vault.
    pub async fn local_rooms(&self) -> Result<Vec<String>, AppError> {
        Ok(sqlx::query_scalar(
            "SELECT remote_id FROM chats \
             WHERE account_id IS NULL AND remote_id LIKE 'ppipac:%'",
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// Bring stored copies of other people's names up to date in local rooms:
    /// the title of a 1:1 room and the sender of every message.
    ///
    /// Only rows that differ are written, so running this on every unlock costs
    /// nothing when no name changed. A title the owner typed is left alone.
    /// Returns the chats that changed.
    pub async fn sync_local_names(
        &self,
        owner: Uuid,
        names: &HashMap<Uuid, String>,
    ) -> Result<Vec<Uuid>, AppError> {
        let mut delay = std::time::Duration::from_millis(50);
        for attempt in 0..4 {
            match self.sync_local_names_once(owner, names).await {
                Err(error) if attempt < 3 && error.is_busy() => {
                    tokio::time::sleep(delay).await;
                    delay *= 2;
                }
                result => return result,
            }
        }
        Err(AppError::internal("local name sync retries exhausted"))
    }

    async fn sync_local_names_once(
        &self,
        owner: Uuid,
        names: &HashMap<Uuid, String>,
    ) -> Result<Vec<Uuid>, AppError> {
        let now = now_ms();
        let mut changed = Vec::new();
        // Takes the write lock before reading: a transaction that starts as a
        // reader is refused at once, without the busy timeout, when somebody
        // else wrote in between.
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let rows = sqlx::query(
            "SELECT id, remote_id FROM chats \
             WHERE account_id IS NULL AND remote_id LIKE 'ppipac:%'",
        )
        .fetch_all(&mut *tx)
        .await?;
        for row in rows {
            let chat_id: String = row.try_get("id")?;
            let room: String = row.try_get("remote_id")?;
            let people = crate::local::dm_participants(&room);
            let mut touched = 0;
            for (person, name) in names {
                if people.is_some_and(|(a, b)| *person != a && *person != b) {
                    continue;
                }
                if people.is_some() && *person != owner {
                    touched += sqlx::query(
                        "UPDATE chats SET title = ?, updated_at = ? \
                         WHERE id = ? AND title_custom = 0 AND title <> ?",
                    )
                    .bind(name)
                    .bind(now)
                    .bind(&chat_id)
                    .bind(name)
                    .execute(&mut *tx)
                    .await?
                    .rows_affected();
                }
                touched += sqlx::query(
                    "UPDATE messages SET sender_name = ?, updated_at = ? \
                     WHERE chat_id = ? AND sender_id = ? AND sender_name IS NOT ?",
                )
                .bind(name)
                .bind(now)
                .bind(&chat_id)
                .bind(person.to_string())
                .bind(name)
                .execute(&mut *tx)
                .await?
                .rows_affected();
            }
            if touched > 0 {
                changed.push(Uuid::parse_str(&chat_id).map_err(|error| {
                    AppError::internal(format_args!("invalid chat id: {error}"))
                })?);
            }
        }
        tx.commit().await?;
        Ok(changed)
    }

    /// Mark a chat title as user-custom so contact/network repairs keep it.
    pub async fn set_chat_title_custom(&self, chat_id: Uuid) -> Result<(), AppError> {
        sqlx::query("UPDATE chats SET title_custom = 1 WHERE id = ?")
            .bind(chat_id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Idempotent backfill of contact names/titles/sender names left by older
    /// bridges: masked canonical names inherit valid LID alias names, LID
    /// duplicate contact rows are merged and removed, group/broadcast/newsletter
    /// contact rows are deleted, masked message sender names are refreshed from
    /// the valid contact name and direct chat titles (not user-custom ones)
    /// follow valid saved contact names. Runs in one transaction.
    #[allow(clippy::too_many_lines)]
    pub async fn backfill_contact_names(&self) -> Result<ContactNameBackfillReport, AppError> {
        let mut report = ContactNameBackfillReport::default();
        let now = now_ms();
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;

        let alias_rows = sqlx::query(
            "SELECT remote_id, canonical_remote_id FROM chat_aliases \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .fetch_all(&mut *tx)
        .await?;
        let mut aliases: HashMap<String, String> = HashMap::new();
        for row in &alias_rows {
            let remote: String = row.try_get("remote_id")?;
            let canonical: String = row.try_get("canonical_remote_id")?;
            aliases.entry(remote).or_insert(canonical);
        }

        let rows = sqlx::query(
            "SELECT id, remote_id, name, name_source, saved_name, verified_name, \
                    notify_name, nickname, phone_number, avatar_url \
             FROM contacts ORDER BY id ASC",
        )
        .fetch_all(&mut *tx)
        .await?;
        let mut records: Vec<ContactBackfillRecord> = Vec::with_capacity(rows.len());
        for row in &rows {
            let id: String = row.try_get("id")?;
            let remote_id: Option<String> = row.try_get("remote_id")?;
            let raw_name: Option<String> = row.try_get("name")?;
            let raw_source: Option<String> = row.try_get("name_source")?;
            let raw_saved: Option<String> = row.try_get("saved_name")?;
            let raw_verified: Option<String> = row.try_get("verified_name")?;
            let raw_notify: Option<String> = row.try_get("notify_name")?;
            let raw_nickname: Option<String> = row.try_get("nickname")?;
            let raw_phone: Option<String> = row.try_get("phone_number")?;
            let raw_avatar: Option<String> = row.try_get("avatar_url")?;
            if remote_id.as_deref().is_some_and(is_non_person_jid) {
                // Group/broadcast/newsletter rows are not people.
                sqlx::query("DELETE FROM contacts WHERE id = ?")
                    .bind(&id)
                    .execute(&mut *tx)
                    .await?;
                report.dropped_non_person += 1;
                continue;
            }
            let trimmed_name = raw_name
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
            let valid_name = trimmed_name.as_deref().and_then(valid_contact_name);
            if trimmed_name.is_some() && valid_name.is_none() {
                report.cleared_names += 1;
            }
            let trimmed_source = raw_source
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
            let trimmed_saved = raw_saved
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
            let trimmed_verified = raw_verified
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
            let trimmed_notify = raw_notify
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
            let saved = clean_contact_name(trimmed_saved.as_deref());
            let verified = clean_contact_name(trimmed_verified.as_deref());
            let notify = clean_contact_name(trimmed_notify.as_deref());
            for (raw, valid) in [
                (&trimmed_saved, &saved),
                (&trimmed_verified, &verified),
                (&trimmed_notify, &notify),
            ] {
                if raw.is_some() && valid.is_none() {
                    report.cleared_names += 1;
                }
            }
            let (saved_bucket, verified_bucket, notify_bucket, legacy_bucket) =
                existing_contact_name_buckets(
                    valid_name.as_deref(),
                    trimmed_source.as_deref(),
                    saved.as_deref(),
                    verified.as_deref(),
                    notify.as_deref(),
                );
            let (display_name, display_source, _) = resolve_display_name(
                saved_bucket.as_ref(),
                verified_bucket.as_ref(),
                notify_bucket.as_ref(),
                legacy_bucket.as_ref(),
            );
            let trimmed_nickname = raw_nickname
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
            let valid_phone = match remote_id.as_deref() {
                Some(remote) if is_lid_remote(remote) => {
                    sanitize_contact_phone(remote, raw_phone.as_deref())
                }
                _ => raw_phone
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_owned),
            };
            records.push(ContactBackfillRecord {
                id,
                remote_id,
                name: display_name,
                name_source: display_source.map(str::to_owned),
                saved_name: saved_bucket,
                verified_name: verified_bucket,
                notify_name: notify_bucket,
                nickname: trimmed_nickname.clone(),
                phone_number: valid_phone,
                avatar_url: raw_avatar
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_owned),
                original_name: trimmed_name,
                original_name_source: trimmed_source,
                original_saved_name: trimmed_saved,
                original_verified_name: trimmed_verified,
                original_notify_name: trimmed_notify,
                original_nickname: trimmed_nickname,
                original_phone: raw_phone
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_owned),
                original_avatar: raw_avatar
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_owned),
                inserted: false,
            });
        }

        // Phone-number index for matching a LID row to a PN row when no alias
        // row was recorded yet.
        let mut phone_to_remote: HashMap<String, String> = HashMap::new();
        for record in &records {
            let Some(remote_id) = record.remote_id.as_deref() else {
                continue;
            };
            if is_lid_remote(remote_id) || is_non_person_jid(remote_id) {
                continue;
            }
            if let Some(phone) = record.phone_number.as_deref() {
                let digits = search_digits(phone);
                if digits.len() >= 6 {
                    phone_to_remote
                        .entry(digits)
                        .or_insert_with(|| remote_id.to_owned());
                }
            }
        }

        let mut index_by_remote: HashMap<String, usize> = HashMap::new();
        for (index, record) in records.iter().enumerate() {
            if let Some(remote_id) = record.remote_id.as_deref() {
                index_by_remote.insert(remote_id.to_owned(), index);
            }
        }

        let mut to_delete: Vec<String> = Vec::new();
        for index in 0..records.len() {
            let Some(lid) = records[index].remote_id.clone() else {
                continue;
            };
            if !is_lid_remote(&lid) || to_delete.contains(&records[index].id) {
                continue;
            }
            let alias_canonical = aliases.get(&lid).cloned();
            let phone_canonical = if alias_canonical.is_none() {
                records[index]
                    .phone_number
                    .as_deref()
                    .map(search_digits)
                    .and_then(|digits| phone_to_remote.get(&digits).cloned())
            } else {
                None
            };
            let canonical = alias_canonical.clone().or(phone_canonical.clone());
            let Some(canonical) = canonical else {
                continue;
            };
            // A phone-number-only match had no recorded mapping. Write the
            // LID→PN alias before deleting the LID contact row, otherwise later
            // LID senders/chats/notifications can no longer resolve the name.
            if alias_canonical.is_none() {
                sqlx::query(
                    "INSERT INTO chat_aliases \
                     (remote_id, canonical_remote_id, source, account_id, created_at) \
                     SELECT ?, ?, 'whatsapp', NULL, ? \
                     WHERE NOT EXISTS (SELECT 1 FROM chat_aliases WHERE remote_id = ?)",
                )
                .bind(&lid)
                .bind(&canonical)
                .bind(now)
                .bind(&lid)
                .execute(&mut *tx)
                .await?;
                aliases.insert(lid.clone(), canonical.clone());
            }
            let canonical_index = if let Some(&existing) = index_by_remote.get(&canonical) {
                existing
            } else {
                let new_index = records.len();
                records.push(ContactBackfillRecord {
                    id: Uuid::new_v4().to_string(),
                    remote_id: Some(canonical.clone()),
                    name: None,
                    name_source: None,
                    saved_name: None,
                    verified_name: None,
                    notify_name: None,
                    nickname: None,
                    phone_number: phone_from_phone_remote(&canonical),
                    avatar_url: None,
                    original_name: None,
                    original_name_source: None,
                    original_saved_name: None,
                    original_verified_name: None,
                    original_notify_name: None,
                    original_nickname: None,
                    original_phone: None,
                    original_avatar: None,
                    inserted: true,
                });
                index_by_remote.insert(canonical.clone(), new_index);
                new_index
            };
            let lid_name = records[index].name.clone();
            let lid_source = records[index].name_source.clone();
            let lid_saved = records[index].saved_name.clone();
            let lid_verified = records[index].verified_name.clone();
            let lid_notify = records[index].notify_name.clone();
            let lid_nickname = records[index].nickname.clone();
            let lid_phone = records[index].phone_number.clone();
            let lid_avatar = records[index].avatar_url.clone();
            {
                let target = &mut records[canonical_index];
                let target_priority = if target.name.is_some() {
                    contact_name_source_priority(target.name_source.as_deref())
                } else {
                    0
                };
                let lid_priority = if lid_name.is_some() {
                    contact_name_source_priority(lid_source.as_deref())
                } else {
                    0
                };
                if target.saved_name.is_none() {
                    target.saved_name = lid_saved;
                }
                if target.verified_name.is_none() {
                    target.verified_name = lid_verified;
                }
                if target.notify_name.is_none() {
                    target.notify_name = lid_notify;
                }
                if target.name.is_none() || lid_priority > target_priority {
                    target.name = lid_name;
                    target.name_source = lid_source;
                }
                let legacy = if target.name_source.is_none() {
                    target.name.clone()
                } else {
                    None
                };
                let (best_name, best_source, best_priority) = resolve_display_name(
                    target.saved_name.as_ref(),
                    target.verified_name.as_ref(),
                    target.notify_name.as_ref(),
                    legacy.as_ref(),
                );
                if best_priority > target_priority {
                    target.name = best_name;
                    target.name_source = best_source.map(str::to_owned);
                }
                // Existing canonical nickname wins; LID nickname fills Empty.
                if target.nickname.is_none() {
                    target.nickname = lid_nickname;
                }
                if target.phone_number.is_none() {
                    target.phone_number = lid_phone;
                }
                if target.avatar_url.is_none() {
                    target.avatar_url = lid_avatar;
                }
            }
            to_delete.push(records[index].id.clone());
            report.merged_lid_duplicates += 1;
        }
        let to_delete: HashSet<String> = to_delete.into_iter().collect();

        // Persist the resulting contact rows.
        for record in &records {
            if to_delete.contains(&record.id) {
                sqlx::query("DELETE FROM contacts WHERE id = ?")
                    .bind(&record.id)
                    .execute(&mut *tx)
                    .await?;
                continue;
            }
            if !record.changed() {
                continue;
            }
            if record.inserted {
                sqlx::query(
                    "INSERT INTO contacts \
                     (id, remote_id, name, name_source, saved_name, verified_name, notify_name, \
                      nickname, phone_number, avatar_url, updated_at) \
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(remote_id) DO UPDATE SET \
                       name = COALESCE(excluded.name, contacts.name), \
                       name_source = COALESCE(excluded.name_source, contacts.name_source), \
                       saved_name = COALESCE(excluded.saved_name, contacts.saved_name), \
                       verified_name = COALESCE(excluded.verified_name, contacts.verified_name), \
                       notify_name = COALESCE(excluded.notify_name, contacts.notify_name), \
                       nickname = CASE \
                         WHEN contacts.nickname IS NOT NULL AND TRIM(contacts.nickname) <> '' \
                         THEN contacts.nickname ELSE excluded.nickname END, \
                       phone_number = COALESCE(excluded.phone_number, contacts.phone_number), \
                       avatar_url = COALESCE(excluded.avatar_url, contacts.avatar_url), \
                       updated_at = excluded.updated_at",
                )
                .bind(&record.id)
                .bind(record.remote_id.as_deref())
                .bind(record.name.as_deref())
                .bind(record.name_source.as_deref())
                .bind(record.saved_name.as_deref())
                .bind(record.verified_name.as_deref())
                .bind(record.notify_name.as_deref())
                .bind(record.nickname.as_deref())
                .bind(record.phone_number.as_deref())
                .bind(record.avatar_url.as_deref())
                .bind(now)
                .execute(&mut *tx)
                .await?;
            } else {
                sqlx::query(
                    "UPDATE contacts SET name = ?, name_source = ?, saved_name = ?, \
                     verified_name = ?, notify_name = ?, nickname = ?, phone_number = ?, \
                     avatar_url = ?, updated_at = ? WHERE id = ?",
                )
                .bind(record.name.as_deref())
                .bind(record.name_source.as_deref())
                .bind(record.saved_name.as_deref())
                .bind(record.verified_name.as_deref())
                .bind(record.notify_name.as_deref())
                .bind(record.nickname.as_deref())
                .bind(record.phone_number.as_deref())
                .bind(record.avatar_url.as_deref())
                .bind(now)
                .bind(&record.id)
                .execute(&mut *tx)
                .await?;
            }
        }

        // Build the valid-name lookups used to refresh masked/stale message
        // senders. Priority follows saved > verified > notify > legacy.
        let mut names_by_remote: HashMap<String, (String, u8)> = HashMap::new();
        let mut names_by_phone: HashMap<String, (String, u8)> = HashMap::new();
        let remember_name =
            |map: &mut HashMap<String, (String, u8)>, key: String, name: String, priority: u8| {
                match map.get(&key) {
                    Some((_, existing)) if *existing >= priority => {}
                    _ => {
                        map.insert(key, (name, priority));
                    }
                }
            };
        for record in &records {
            if to_delete.contains(&record.id) {
                continue;
            }
            let Some(remote_id) = record.remote_id.as_deref() else {
                continue;
            };
            let Some(name) = record.name.clone() else {
                continue;
            };
            if is_non_person_jid(remote_id) {
                continue;
            }
            let priority = contact_name_source_priority(record.name_source.as_deref());
            remember_name(
                &mut names_by_remote,
                remote_id.to_owned(),
                name.clone(),
                priority,
            );
            if let Some(phone) = record.phone_number.as_deref() {
                let digits = search_digits(phone);
                if digits.len() >= 6 {
                    remember_name(&mut names_by_phone, digits, name, priority);
                }
            }
        }
        let resolve_sender_name = |sender_id: &str| -> Option<(String, u8)> {
            let sender_id = sender_id.trim();
            if sender_id.is_empty() || is_non_person_jid(sender_id) {
                return None;
            }
            if let Some(found) = names_by_remote.get(sender_id) {
                return Some(found.clone());
            }
            if let Some(canonical) = aliases.get(sender_id) {
                if let Some(found) = names_by_remote.get(canonical) {
                    return Some(found.clone());
                }
            }
            let digits = search_digits(sender_id);
            if digits.len() >= 6 {
                if let Some(found) = names_by_phone.get(&digits) {
                    return Some(found.clone());
                }
            }
            None
        };

        // Group participant names are the last fallback for message senders
        // with no saved contact entry. Instagram groups often only carry the
        // member's display name here (including emoji-only names like `🥔`).
        let participant_rows = sqlx::query(
            "SELECT chat_id, remote_id, name FROM chat_participants \
             WHERE name IS NOT NULL AND TRIM(name) <> ''",
        )
        .fetch_all(&mut *tx)
        .await?;
        let mut participant_names: HashMap<(String, String), String> = HashMap::new();
        for row in participant_rows {
            let chat_id: String = row.try_get("chat_id")?;
            let remote_id: String = row.try_get("remote_id")?;
            let raw_name: String = row.try_get("name")?;
            if let Some(valid) = valid_contact_name(&raw_name) {
                participant_names.insert((chat_id, remote_id), valid);
            }
        }
        let resolve_participant_name = |chat_id: &str, sender_id: &str| -> Option<String> {
            let sender_id = sender_id.trim();
            if sender_id.is_empty() {
                return None;
            }
            if let Some(name) = participant_names.get(&(chat_id.to_owned(), sender_id.to_owned())) {
                return Some(name.clone());
            }
            aliases.get(sender_id).and_then(|canonical| {
                participant_names
                    .get(&(chat_id.to_owned(), canonical.clone()))
                    .cloned()
            })
        };

        let sender_rows = sqlx::query(
            "SELECT id, chat_id, sender_id, sender_name FROM messages \
             WHERE sender_id IS NOT NULL AND TRIM(sender_id) <> ''",
        )
        .fetch_all(&mut *tx)
        .await?;
        for row in sender_rows {
            let id: String = row.try_get("id")?;
            let chat_id: String = row.try_get("chat_id")?;
            let sender_id: Option<String> = row.try_get("sender_id")?;
            let sender_name: Option<String> = row.try_get("sender_name")?;
            let raw_present = sender_name
                .as_deref()
                .is_some_and(|value| !value.trim().is_empty());
            let existing_valid = sender_name.as_deref().and_then(valid_contact_name);
            let resolved = sender_id
                .as_deref()
                .and_then(|sender| resolve_sender_name(sender));
            let next_name: Option<String> = if let Some(existing) = existing_valid.as_deref() {
                match resolved {
                    // A higher-priority saved/verified name replaces a stale
                    // push-name sender label; a legacy/notify name only repairs
                    // placeholders so old chat push names are not churned.
                    Some((name, priority)) if priority >= 3 && name != existing => Some(name),
                    _ => continue,
                }
            } else if let Some((name, _)) = resolved {
                // Masked placeholder, missing name or opaque username token:
                // prefer a resolved valid contact name.
                Some(name)
            } else if let Some(name) = sender_id
                .as_deref()
                .and_then(|sender| resolve_participant_name(&chat_id, sender))
            {
                // No contact entry: a valid group participant name fills the
                // missing/placeholder sender name.
                Some(name)
            } else if raw_present {
                // Nothing usable: clear the invalid value so the client falls
                // back to a phone/number instead of printing a placeholder.
                None
            } else {
                continue;
            };
            sqlx::query("UPDATE messages SET sender_name = ?, updated_at = ? WHERE id = ?")
                .bind(next_name.as_deref())
                .bind(now)
                .bind(&id)
                .execute(&mut *tx)
                .await?;
            report.refreshed_messages += 1;
        }

        let chat_rows = sqlx::query(
            "SELECT id, remote_id, title, account_id, title_custom FROM chats \
             WHERE kind = 'direct' AND remote_id IS NOT NULL",
        )
        .fetch_all(&mut *tx)
        .await?;
        for row in chat_rows {
            let id: String = row.try_get("id")?;
            let remote_id: String = row.try_get("remote_id")?;
            let title: String = row.try_get("title")?;
            let account: Option<String> = row.try_get("account_id")?;
            let title_custom: i64 = row.try_get("title_custom").unwrap_or(0);
            // Legacy databases add `title_custom` with default 0, so an old
            // user rename cannot be told apart from a cached push name.
            // Policy: legacy (title_custom=0) direct chats are repaired once to
            // a valid saved contact name; titles set through PATCH after this
            // release carry title_custom=1 and are never overwritten.
            if title_custom != 0 {
                continue;
            }
            let account_id = account
                .map(|value| {
                    Uuid::parse_str(&value).map_err(|error| {
                        AppError::internal(format_args!("invalid chat account id: {error}"))
                    })
                })
                .transpose()?;
            let resolved =
                resolve_direct_title_with_conn(&mut tx, &remote_id, &title, None, account_id)
                    .await?;
            if resolved != title {
                sqlx::query("UPDATE chats SET title = ?, updated_at = ? WHERE id = ?")
                    .bind(&resolved)
                    .bind(now)
                    .bind(&id)
                    .execute(&mut *tx)
                    .await?;
                report.renamed_chats += 1;
            }
        }

        tx.commit().await?;
        Ok(report)
    }

    pub async fn upsert_contacts(&self, contacts: Vec<NewContact>) -> Result<(), AppError> {
        let inputs: Vec<NewContactSync> = contacts.into_iter().map(Into::into).collect();
        self.upsert_contacts_with_sources(inputs).await?;
        Ok(())
    }

    /// Upsert contacts while preserving name source priority. Returns which
    /// contacts, direct chats and messages changed so the bridge-event handler
    /// can broadcast live updates.
    #[allow(clippy::too_many_lines)]
    pub async fn upsert_contacts_with_sources(
        &self,
        contacts: Vec<NewContactSync>,
    ) -> Result<ContactSyncOutcome, AppError> {
        struct NormalizedSync {
            remote_id: Option<String>,
            display_name: Option<String>,
            name_source: Option<&'static str>,
            saved_name: Option<String>,
            verified_name: Option<String>,
            notify_name: Option<String>,
            legacy_name: Option<String>,
            explicit_source: bool,
            phone_number: Option<String>,
            avatar_url: Option<String>,
        }

        let mut normalized = Vec::with_capacity(contacts.len());
        for contact in contacts {
            let original = contact.remote_id.clone();
            if original
                .as_deref()
                .map(str::trim)
                .is_some_and(is_non_person_jid)
            {
                // Groups, broadcast lists and newsletters are never contacts.
                continue;
            }
            let mut remote_id = contact.remote_id.filter(|remote| !remote.trim().is_empty());
            let explicit_source = contact.name_source.is_some();
            let mut saved = clean_contact_name(contact.saved_name.as_deref());
            let mut verified = clean_contact_name(contact.verified_name.as_deref());
            let mut notify = clean_contact_name(contact.notify_name.as_deref());
            let legacy = clean_contact_name(contact.name.as_deref());
            match canonical_name_source(contact.name_source.as_deref()) {
                Some("saved") if saved.is_none() => saved = legacy.clone(),
                Some("verified") if verified.is_none() => verified = legacy.clone(),
                Some("notify") if notify.is_none() => notify = legacy.clone(),
                None if saved.is_none() && verified.is_none() && notify.is_none() => {
                    notify = legacy.clone();
                }
                _ => {}
            }
            let (display_name, name_source, _) =
                resolve_display_name(saved.as_ref(), verified.as_ref(), notify.as_ref(), None);
            let mut phone_number = original
                .as_deref()
                .and_then(|remote| sanitize_contact_phone(remote, contact.phone_number.as_deref()))
                .or_else(|| {
                    if original.is_none() {
                        contact
                            .phone_number
                            .clone()
                            .map(|phone| phone.trim().to_owned())
                            .filter(|phone| !phone.is_empty())
                    } else {
                        None
                    }
                });
            if let Some(remote) = remote_id.as_deref() {
                if is_lid_remote(remote) {
                    if let Some(canonical) = self.canonical_alias_lookup(remote).await? {
                        if phone_number.is_none() {
                            phone_number = phone_from_phone_remote(&canonical);
                        }
                        remote_id = Some(canonical);
                    }
                }
            }
            normalized.push(NormalizedSync {
                remote_id,
                display_name,
                name_source,
                saved_name: saved,
                verified_name: verified,
                notify_name: notify,
                legacy_name: legacy,
                explicit_source,
                phone_number,
                avatar_url: contact.avatar_url,
            });
        }

        let mut outcome = ContactSyncOutcome::default();
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let now = now_ms();
        for contact in normalized {
            let id = Uuid::new_v4().to_string();
            let Some(remote_id) = contact.remote_id.as_deref() else {
                sqlx::query(
                    "INSERT INTO contacts (id, remote_id, name, phone_number, avatar_url, updated_at) \
                     VALUES (?, NULL, ?, ?, ?, ?)",
                )
                .bind(&id)
                .bind(contact.display_name.as_deref())
                .bind(contact.phone_number.as_deref())
                .bind(contact.avatar_url.as_deref())
                .bind(now)
                .execute(&mut *tx)
                .await?;
                continue;
            };

            let existing = sqlx::query(
                "SELECT id, name, name_source, saved_name, verified_name, notify_name, \
                        phone_number, avatar_url FROM contacts WHERE remote_id = ? LIMIT 1",
            )
            .bind(remote_id)
            .fetch_optional(&mut *tx)
            .await?;

            let existing_values = if let Some(row) = existing.as_ref() {
                let raw_name: Option<String> = row.try_get("name")?;
                let raw_source: Option<String> = row.try_get("name_source")?;
                let raw_saved: Option<String> = row.try_get("saved_name")?;
                let raw_verified: Option<String> = row.try_get("verified_name")?;
                let raw_notify: Option<String> = row.try_get("notify_name")?;
                let (ex_saved, ex_verified, ex_notify, ex_legacy) = existing_contact_name_buckets(
                    raw_name.as_deref(),
                    raw_source.as_deref(),
                    raw_saved.as_deref(),
                    raw_verified.as_deref(),
                    raw_notify.as_deref(),
                );
                let (ex_display, ex_source, ex_priority) = resolve_display_name(
                    ex_saved.as_ref(),
                    ex_verified.as_ref(),
                    ex_notify.as_ref(),
                    ex_legacy.as_ref(),
                );
                Some((
                    row.try_get::<String, _>("id")?,
                    raw_name,
                    raw_source,
                    raw_saved,
                    raw_verified,
                    raw_notify,
                    row.try_get::<Option<String>, _>("phone_number")?,
                    row.try_get::<Option<String>, _>("avatar_url")?,
                    ex_saved,
                    ex_verified,
                    ex_notify,
                    ex_legacy,
                    ex_display,
                    ex_source,
                    ex_priority,
                ))
            } else {
                None
            };

            let (
                existing_id,
                raw_name,
                raw_source,
                raw_saved,
                raw_verified,
                raw_notify,
                existing_phone,
                existing_avatar,
                ex_saved,
                ex_verified,
                ex_notify,
                ex_legacy,
                ex_display,
                ex_source,
                ex_priority,
            ) = if let Some(values) = existing_values {
                values
            } else {
                (
                    id.clone(),
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    0u8,
                )
            };
            let _ = ex_source;

            let merged_saved = contact.saved_name.clone().or(ex_saved);
            let merged_verified = contact.verified_name.clone().or(ex_verified);
            let merged_notify = contact.notify_name.clone().or(ex_notify);
            let (new_display, new_source, new_priority) = resolve_display_name(
                merged_saved.as_ref(),
                merged_verified.as_ref(),
                merged_notify.as_ref(),
                ex_legacy.as_ref(),
            );
            let display_changed = new_display != ex_display;
            let source_upgraded = new_priority > ex_priority;
            let new_phone = contact
                .phone_number
                .clone()
                .or_else(|| existing_phone.clone());
            let new_avatar = contact
                .avatar_url
                .clone()
                .filter(|url| !url.trim().is_empty())
                .or_else(|| existing_avatar.clone());
            let changed = existing.is_none()
                || raw_name != new_display
                || raw_source != new_source.map(str::to_owned)
                || raw_saved != merged_saved
                || raw_verified != merged_verified
                || raw_notify != merged_notify
                || existing_phone != new_phone
                || existing_avatar != new_avatar;

            if changed {
                if existing.is_none() {
                    sqlx::query(
                        "INSERT INTO contacts \
                         (id, remote_id, name, name_source, saved_name, verified_name, \
                          notify_name, phone_number, avatar_url, updated_at) \
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    )
                    .bind(&existing_id)
                    .bind(remote_id)
                    .bind(new_display.as_deref())
                    .bind(new_source)
                    .bind(merged_saved.as_deref())
                    .bind(merged_verified.as_deref())
                    .bind(merged_notify.as_deref())
                    .bind(new_phone.as_deref())
                    .bind(new_avatar.as_deref())
                    .bind(now)
                    .execute(&mut *tx)
                    .await?;
                } else {
                    sqlx::query(
                        "UPDATE contacts SET name = ?, name_source = ?, saved_name = ?, \
                         verified_name = ?, notify_name = ?, phone_number = ?, avatar_url = ?, \
                         updated_at = ? WHERE id = ?",
                    )
                    .bind(new_display.as_deref())
                    .bind(new_source)
                    .bind(merged_saved.as_deref())
                    .bind(merged_verified.as_deref())
                    .bind(merged_notify.as_deref())
                    .bind(new_phone.as_deref())
                    .bind(new_avatar.as_deref())
                    .bind(now)
                    .bind(&existing_id)
                    .execute(&mut *tx)
                    .await?;
                }
                if !outcome.changed_contacts.contains(&remote_id.to_owned()) {
                    outcome.changed_contacts.push(remote_id.to_owned());
                }
            }

            if let Some(name) = new_display.as_deref() {
                if (display_changed || source_upgraded)
                    && (new_priority >= 3 || (contact.explicit_source && new_priority >= 2))
                {
                    let refresh_all = new_priority >= 3;
                    let (renamed, refreshed) =
                        apply_contact_name_to_chat_tx(&mut tx, remote_id, name, refresh_all, now)
                            .await?;
                    for chat_id in renamed {
                        if !outcome.renamed_chats.contains(&chat_id) {
                            outcome.renamed_chats.push(chat_id);
                        }
                    }
                    for message_id in refreshed {
                        if !outcome.refreshed_messages.contains(&message_id) {
                            outcome.refreshed_messages.push(message_id);
                        }
                    }
                }
            }
            let _ = contact.legacy_name;
        }
        tx.commit().await?;
        Ok(outcome)
    }

    /// Replace the member list of a chat. Group metadata arrives as a whole,
    /// so a wholesale replace keeps leavers out without tracking deltas.
    pub async fn replace_chat_participants(
        &self,
        chat_id: Uuid,
        participants: &[ChatParticipant],
    ) -> Result<Vec<Uuid>, AppError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM chat_participants WHERE chat_id = ?")
            .bind(chat_id.to_string())
            .execute(&mut *tx)
            .await?;
        let now = now_ms();
        for participant in participants {
            if participant.id.is_empty() {
                continue;
            }
            sqlx::query(
                "INSERT OR REPLACE INTO chat_participants \
                   (chat_id, remote_id, name, phone_number, admin, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(chat_id.to_string())
            .bind(&participant.id)
            .bind(participant.name.as_deref())
            .bind(participant.phone_number.as_deref())
            .bind(participant.admin.as_deref())
            .bind(now)
            .execute(&mut *tx)
            .await?;
        }
        let backfilled =
            backfill_chat_sender_names_from_participants_tx(&mut tx, &chat_id.to_string(), now)
                .await?;
        tx.commit().await?;
        Ok(backfilled)
    }

    /// Merge a membership change (a member was added, promoted or renamed).
    pub async fn upsert_chat_participants(
        &self,
        chat_id: Uuid,
        participants: &[ChatParticipant],
    ) -> Result<Vec<Uuid>, AppError> {
        let mut tx = self.pool.begin().await?;
        let now = now_ms();
        for participant in participants {
            if participant.id.is_empty() {
                continue;
            }
            sqlx::query(
                "INSERT INTO chat_participants \
                   (chat_id, remote_id, name, phone_number, admin, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?) \
                 ON CONFLICT(chat_id, remote_id) DO UPDATE SET \
                   name = COALESCE(excluded.name, chat_participants.name), \
                   phone_number = COALESCE(excluded.phone_number, chat_participants.phone_number), \
                   admin = excluded.admin, \
                   updated_at = excluded.updated_at",
            )
            .bind(chat_id.to_string())
            .bind(&participant.id)
            .bind(participant.name.as_deref())
            .bind(participant.phone_number.as_deref())
            .bind(participant.admin.as_deref())
            .bind(now)
            .execute(&mut *tx)
            .await?;
        }
        let backfilled =
            backfill_chat_sender_names_from_participants_tx(&mut tx, &chat_id.to_string(), now)
                .await?;
        tx.commit().await?;
        Ok(backfilled)
    }

    pub async fn remove_chat_participants(
        &self,
        chat_id: Uuid,
        ids: &[String],
    ) -> Result<(), AppError> {
        let mut tx = self.pool.begin().await?;
        for id in ids {
            sqlx::query("DELETE FROM chat_participants WHERE chat_id = ? AND remote_id = ?")
                .bind(chat_id.to_string())
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Read-time names for the member list.
    ///
    /// Group metadata often carries no participant names at all, while the
    /// contact book already knows them under the same LID. The join fills a
    /// missing name/phone on read only: a full metadata sync replaces the
    /// `chat_participants` rows, so writing the names there would be wiped.
    pub async fn list_chat_participants(
        &self,
        chat_id: Uuid,
    ) -> Result<Vec<ChatParticipant>, AppError> {
        let rows = sqlx::query(
            "SELECT p.remote_id AS remote_id, p.name AS participant_name, \
                 p.phone_number AS participant_phone, p.admin AS admin, \
                 c.name AS contact_name, c.phone_number AS contact_phone, \
                 (SELECT c3.name FROM chat_aliases a \
                   JOIN contacts c3 ON c3.remote_id = a.canonical_remote_id \
                   WHERE a.remote_id = p.remote_id \
                     AND c3.name IS NOT NULL AND TRIM(c3.name) <> '' \
                   ORDER BY a.created_at DESC LIMIT 1) AS alias_contact_name \
             FROM chat_participants p \
             LEFT JOIN contacts c ON c.remote_id = p.remote_id \
             WHERE p.chat_id = ?",
        )
        .bind(chat_id.to_string())
        .fetch_all(&self.pool)
        .await?;
        // Phone-matched names are a fallback only when the direct/alias rows
        // have no valid name. Build one digit-indexed map so a group with many
        // members stays a single contacts scan.
        let mut phone_names: HashMap<String, String> = HashMap::new();
        let contact_rows = sqlx::query(
            "SELECT name, phone_number FROM contacts \
             WHERE name IS NOT NULL AND TRIM(name) <> '' \
             ORDER BY updated_at DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        for row in contact_rows {
            let Some(name) = row
                .try_get::<Option<String>, _>("name")?
                .as_deref()
                .and_then(valid_contact_name)
            else {
                continue;
            };
            let Some(phone) = row.try_get::<Option<String>, _>("phone_number")? else {
                continue;
            };
            let digits = search_digits(&phone);
            if !digits.is_empty() {
                phone_names.entry(digits).or_insert(name);
            }
        }
        let mut participants: Vec<ChatParticipant> = Vec::with_capacity(rows.len());
        for row in rows {
            let remote_id: String = row.try_get("remote_id")?;
            let participant_name: Option<String> = row.try_get("participant_name")?;
            let participant_phone: Option<String> = row.try_get("participant_phone")?;
            let contact_name: Option<String> = row.try_get("contact_name")?;
            let contact_phone: Option<String> = row.try_get("contact_phone")?;
            let alias_contact_name: Option<String> = row.try_get("alias_contact_name")?;
            let candidate_phone = participant_phone
                .as_deref()
                .and_then(|value| sanitize_contact_phone(&remote_id, Some(value)))
                .or_else(|| {
                    contact_phone
                        .as_deref()
                        .and_then(|value| sanitize_contact_phone(&remote_id, Some(value)))
                })
                .or_else(|| {
                    participant_phone
                        .as_deref()
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                        .map(str::to_owned)
                });
            let phone_name = candidate_phone
                .as_deref()
                .map(search_digits)
                .and_then(|digits| phone_names.get(&digits).cloned());
            let name = [
                participant_name.as_deref(),
                contact_name.as_deref(),
                alias_contact_name.as_deref(),
                phone_name.as_deref(),
            ]
            .into_iter()
            .flatten()
            .find_map(valid_contact_name);
            participants.push(ChatParticipant {
                id: remote_id,
                name,
                phone_number: candidate_phone,
                admin: row.try_get("admin")?,
            });
        }
        participants.sort_by(|left, right| {
            let left_name = left.name.as_deref().unwrap_or("").to_lowercase();
            let right_name = right.name.as_deref().unwrap_or("").to_lowercase();
            left_name
                .cmp(&right_name)
                .then_with(|| left.id.cmp(&right.id))
        });
        Ok(participants)
    }

    /// Contact identity for a direct chat's peer.
    ///
    /// Direct chats have no member table, so the member list is derived from
    /// the two sides of the conversation. The contact sync is where the peer's
    /// saved name and number live; a stray participant row is used only to fill
    /// a missing field. `remote_id` is matched directly and through its LID
    /// alias.
    pub async fn direct_participant_identity(
        &self,
        chat_id: Uuid,
        remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<(Option<String>, Option<String>), AppError> {
        let canonical = self.canonical_remote_id(remote_id, account_id).await?;
        let canonical_id = canonical.as_deref().unwrap_or(remote_id);
        let mut conn = self.pool.acquire().await?;
        let (mut name, mut phone_number) =
            contact_identity_with_conn(&mut conn, remote_id, Some(canonical_id), account_id)
                .await?;
        if name.is_none() || phone_number.is_none() {
            let participant = sqlx::query(
                "SELECT remote_id, name, phone_number FROM chat_participants \
                 WHERE chat_id = ? AND (remote_id = ? OR remote_id = ?) \
                 ORDER BY CASE WHEN remote_id = ? THEN 0 ELSE 1 END LIMIT 1",
            )
            .bind(chat_id.to_string())
            .bind(canonical_id)
            .bind(remote_id)
            .bind(canonical_id)
            .fetch_optional(&mut *conn)
            .await?;
            if let Some(row) = participant {
                let participant_id: String = row
                    .try_get::<Option<String>, _>("remote_id")?
                    .unwrap_or_default();
                if name.is_none() {
                    name = row
                        .get::<Option<String>, _>("name")
                        .map(|value| value.trim().to_owned())
                        .filter(|value| !value.is_empty());
                }
                if phone_number.is_none() {
                    phone_number = row
                        .get::<Option<String>, _>("phone_number")
                        .and_then(|value| sanitize_contact_phone(&participant_id, Some(&value)));
                }
            }
        }
        Ok((name, phone_number))
    }

    /// The saved contact name for a sender, preferred by notification banners
    /// over the WhatsApp push name stored on the message.
    ///
    /// WhatsApp's contact sync carries the phone's address-book name (Beeper
    /// shows "Kubík" where the message says "Jakub Sixta"). Messages only keep
    /// the push name, so the banner looks the sender up in `contacts`, first
    /// directly or through the LID alias, then by the participant's phone
    /// number. Group metadata's participant name is the last fallback.
    pub async fn notification_sender_name(
        &self,
        chat_id: Uuid,
        sender_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<Option<String>, AppError> {
        let sender_id = sender_id.trim();
        if sender_id.is_empty() {
            return Ok(None);
        }
        let canonical = self.canonical_remote_id(sender_id, account_id).await?;
        let canonical = canonical.as_deref().unwrap_or(sender_id);
        let mut conn = self.pool.acquire().await?;
        let (direct_name, _) =
            contact_identity_with_conn(&mut conn, sender_id, Some(canonical), account_id).await?;
        if let Some(name) = direct_name.as_deref().and_then(valid_contact_name) {
            return Ok(Some(name));
        }
        let phone_rows = sqlx::query(
            "SELECT c.name FROM chat_participants p \
             JOIN contacts c ON c.phone_number IS NOT NULL \
               AND p.phone_number IS NOT NULL \
               AND REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE( \
                     c.phone_number, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', '') = \
                   REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE( \
                     p.phone_number, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', '') \
             WHERE p.chat_id = ? \
               AND (p.remote_id = ? OR p.remote_id = ?) \
               AND c.name IS NOT NULL AND TRIM(c.name) <> '' \
             ORDER BY c.updated_at DESC",
        )
        .bind(chat_id.to_string())
        .bind(sender_id)
        .bind(canonical)
        .fetch_all(&self.pool)
        .await?;
        for row in phone_rows {
            let value: Option<String> = row.try_get("name")?;
            if let Some(name) = value.as_deref().and_then(valid_contact_name) {
                return Ok(Some(name));
            }
        }
        let participant_rows = sqlx::query(
            "SELECT name FROM chat_participants \
             WHERE chat_id = ? \
               AND (remote_id = ? OR remote_id = ?) \
               AND name IS NOT NULL AND TRIM(name) <> '' \
             ORDER BY updated_at DESC",
        )
        .bind(chat_id.to_string())
        .bind(sender_id)
        .bind(canonical)
        .fetch_all(&self.pool)
        .await?;
        for row in participant_rows {
            let value: Option<String> = row.try_get("name")?;
            if let Some(name) = value.as_deref().and_then(valid_contact_name) {
                return Ok(Some(name));
            }
        }
        // No usable saved/participant name: a stored formatted phone beats the
        // raw LID/JID/opaque token the caller might otherwise print. The phone
        // must come from a stored column (not from the LID digits themselves).
        let stored_phone = sqlx::query(
            "SELECT phone_number FROM contacts \
             WHERE (remote_id = ? OR remote_id = ?) \
               AND phone_number IS NOT NULL AND TRIM(phone_number) <> '' \
             ORDER BY updated_at DESC",
        )
        .bind(sender_id)
        .bind(canonical)
        .fetch_all(&self.pool)
        .await?;
        for row in stored_phone {
            let value: Option<String> = row.try_get("phone_number")?;
            if let Some(phone) = value.as_deref().and_then(valid_sender_phone_label) {
                return Ok(Some(phone));
            }
        }
        let participant_phones = sqlx::query(
            "SELECT phone_number FROM chat_participants \
             WHERE chat_id = ? \
               AND (remote_id = ? OR remote_id = ?) \
               AND phone_number IS NOT NULL AND TRIM(phone_number) <> '' \
             ORDER BY updated_at DESC",
        )
        .bind(chat_id.to_string())
        .bind(sender_id)
        .bind(canonical)
        .fetch_all(&self.pool)
        .await?;
        for row in participant_phones {
            let value: Option<String> = row.try_get("phone_number")?;
            if let Some(phone) = value.as_deref().and_then(valid_sender_phone_label) {
                return Ok(Some(phone));
            }
        }
        Ok(None)
    }

    /// A contact name also repairs a direct chat that only had its phone number.
    /// It is alias-aware: a contact known under either the LID or the phone JID
    /// renames the merged canonical chat, and a LID-digits title counts as a
    /// placeholder rather than a name.
    pub async fn rename_direct_chat(&self, remote_id: &str, name: &str) -> Result<(), AppError> {
        let Some(name) = valid_contact_name(name) else {
            return Ok(());
        };
        let canonical = self.canonical_alias_lookup(remote_id).await?;
        let canonical_id = canonical.as_deref().unwrap_or(remote_id);
        // A lower-priority push/chat title must never replace a stored saved or
        // verified contact name. When the stored high-priority name differs,
        // skip; the contact sync path renames with the authoritative name.
        let stored = sqlx::query(
            "SELECT name, name_source FROM contacts \
             WHERE remote_id = ? OR remote_id = ? \
             ORDER BY CASE WHEN remote_id = ? THEN 0 ELSE 1 END, updated_at DESC LIMIT 1",
        )
        .bind(remote_id)
        .bind(canonical_id)
        .bind(canonical_id)
        .fetch_optional(&self.pool)
        .await?;
        if let Some(row) = stored {
            let stored_name: Option<String> = row.try_get("name")?;
            let stored_source: Option<String> = row.try_get("name_source")?;
            if contact_name_source_priority(stored_source.as_deref()) >= 3 {
                if let Some(valid) = clean_contact_name(stored_name.as_deref()) {
                    if valid != name {
                        return Ok(());
                    }
                }
            }
        }
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let now = now_ms();
        apply_contact_name_to_chat_tx(&mut tx, remote_id, &name, false, now).await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn list_contacts(&self) -> Result<Vec<Contact>, AppError> {
        let rows = sqlx::query(
            "SELECT id, remote_id, name, nickname, phone_number, avatar_url, updated_at \
             FROM contacts ORDER BY name COLLATE NOCASE ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let alias_rows = sqlx::query(
            "SELECT remote_id, canonical_remote_id FROM chat_aliases \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut aliases: HashMap<String, String> = HashMap::new();
        for row in &alias_rows {
            let remote: String = row.try_get("remote_id")?;
            let canonical: String = row.try_get("canonical_remote_id")?;
            aliases.entry(remote).or_insert(canonical);
        }
        let mut contacts: Vec<Option<Contact>> = Vec::with_capacity(rows.len());
        let mut by_remote: HashMap<String, usize> = HashMap::new();
        for row in &rows {
            let mut contact = contact_from_row(row)?;
            contact.name = contact.name.as_deref().and_then(valid_contact_name);
            // Groups, broadcast lists and newsletters are chats, not people.
            if is_non_person_jid(&contact.id) {
                continue;
            }
            let index = contacts.len();
            by_remote.insert(contact.id.clone(), index);
            contacts.push(Some(contact));
        }
        // Merge valid LID alias contact data into the canonical PN row and hide
        // the duplicate LID row from the contact list.
        let mut hidden: HashSet<usize> = HashSet::new();
        for index in 0..contacts.len() {
            let Some(contact) = contacts[index].as_ref() else {
                continue;
            };
            if !is_lid_remote(&contact.id) {
                continue;
            }
            let Some(canonical) = aliases.get(&contact.id) else {
                continue;
            };
            let Some(&canonical_index) = by_remote.get(canonical) else {
                continue;
            };
            if canonical_index == index {
                continue;
            }
            let lid_name = contact.name.clone();
            let lid_phone = contact.phone_number.clone();
            let lid_avatar = contact.avatar_url.clone();
            let lid_nickname = contact.nickname.clone();
            hidden.insert(index);
            if let Some(target) = contacts[canonical_index].as_mut() {
                if target.name.is_none() {
                    target.name = lid_name;
                }
                if target.phone_number.is_none() {
                    target.phone_number = lid_phone;
                }
                if target.avatar_url.is_none() {
                    target.avatar_url = lid_avatar;
                }
                if target.nickname.is_none() {
                    target.nickname = lid_nickname;
                }
            }
        }
        let mut contacts: Vec<Contact> = contacts
            .into_iter()
            .enumerate()
            .filter_map(|(index, contact)| {
                if hidden.contains(&index) {
                    return None;
                }
                contact
            })
            .filter(|contact| {
                contact.name.is_some()
                    || contact.nickname.is_some()
                    || contact.phone_number.is_some()
                    || contact.avatar_url.is_some()
            })
            .collect();
        for contact in &mut contacts {
            contact.alias_ids = contact_aliases_for(&contact.id, &aliases);
        }
        contacts.sort_by(|left, right| {
            left.name
                .as_deref()
                .unwrap_or("")
                .to_lowercase()
                .cmp(&right.name.as_deref().unwrap_or("").to_lowercase())
                .then_with(|| left.id.cmp(&right.id))
        });
        Ok(contacts)
    }

    /// One contact by public id (remote id or local row id), including aliases.
    /// Used to broadcast a `contact.updated` event after a bridge contact sync.
    pub async fn get_contact(&self, id: &str) -> Result<Option<Contact>, AppError> {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        let mut row = sqlx::query(
            "SELECT id, remote_id, name, nickname, phone_number, avatar_url, updated_at \
             FROM contacts WHERE remote_id = ? OR id = ? LIMIT 1",
        )
        .bind(trimmed)
        .bind(trimmed)
        .fetch_optional(&self.pool)
        .await?;
        if row.is_none() {
            // The caller may hold a LID alias whose contact row is canonical.
            if let Some(canonical) = self.canonical_alias_lookup(trimmed).await? {
                row = sqlx::query(
                    "SELECT id, remote_id, name, nickname, phone_number, avatar_url, updated_at \
                     FROM contacts WHERE remote_id = ? LIMIT 1",
                )
                .bind(canonical)
                .fetch_optional(&self.pool)
                .await?;
            }
        }
        let Some(row) = row else {
            return Ok(None);
        };
        let mut contact = contact_from_row(&row)?;
        contact.name = contact.name.as_deref().and_then(valid_contact_name);
        let alias_rows = sqlx::query(
            "SELECT remote_id, canonical_remote_id FROM chat_aliases \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut aliases: HashMap<String, String> = HashMap::new();
        for alias_row in alias_rows {
            let remote: String = alias_row.try_get("remote_id")?;
            let canonical: String = alias_row.try_get("canonical_remote_id")?;
            aliases.entry(remote).or_insert(canonical);
        }
        contact.alias_ids = contact_aliases_for(&contact.id, &aliases);
        Ok(Some(contact))
    }

    /// Best display name known for a contact id (or its alias) with its source
    /// priority (saved=4 > verified=3 > notify=2 > legacy=1). Used so incoming
    /// push names never beat saved/verified contact names in stored sender
    /// fields while a newer push can still refresh a legacy/notify contact.
    pub async fn contact_display_name(
        &self,
        remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<(Option<String>, u8), AppError> {
        let canonical = self.canonical_remote_id(remote_id, account_id).await?;
        let canonical_id = canonical.as_deref().unwrap_or(remote_id);
        let mut ids = vec![canonical_id.to_owned()];
        if !ids.iter().any(|id| id == remote_id) {
            ids.push(remote_id.to_owned());
        }
        let alias_rows = sqlx::query_scalar::<_, String>(
            "SELECT remote_id FROM chat_aliases WHERE canonical_remote_id = ?",
        )
        .bind(canonical_id)
        .fetch_all(&self.pool)
        .await?;
        for alias in alias_rows {
            if !ids.iter().any(|id| id == &alias) {
                ids.push(alias);
            }
        }
        let mut best_name: Option<String> = None;
        let mut best_priority = 0u8;
        for id in ids {
            if id.trim().is_empty() {
                continue;
            }
            let row = sqlx::query(
                "SELECT name, name_source, saved_name, verified_name, notify_name \
                 FROM contacts WHERE remote_id = ? LIMIT 1",
            )
            .bind(&id)
            .fetch_optional(&self.pool)
            .await?;
            let Some(row) = row else {
                continue;
            };
            let raw_name: Option<String> = row.try_get("name")?;
            let raw_source: Option<String> = row.try_get("name_source")?;
            let raw_saved: Option<String> = row.try_get("saved_name")?;
            let raw_verified: Option<String> = row.try_get("verified_name")?;
            let raw_notify: Option<String> = row.try_get("notify_name")?;
            let (saved, verified, notify, legacy) = existing_contact_name_buckets(
                raw_name.as_deref(),
                raw_source.as_deref(),
                raw_saved.as_deref(),
                raw_verified.as_deref(),
                raw_notify.as_deref(),
            );
            let (display, _source, priority) = resolve_display_name(
                saved.as_ref(),
                verified.as_ref(),
                notify.as_ref(),
                legacy.as_ref(),
            );
            if priority > best_priority && display.is_some() {
                best_name = display;
                best_priority = priority;
            }
        }
        Ok((best_name, best_priority))
    }

    /// Contacts updated at or after `since_ms`, oldest first. Used by `/sync`.
    pub async fn contacts_since(
        &self,
        since_ms: i64,
        limit: u32,
    ) -> Result<Vec<Contact>, AppError> {
        self.contacts_since_limited(since_ms, limit.min(500)).await
    }

    /// [`Self::contacts_since`] with a page bound large enough for a
    /// `limit + 1` `has_more` probe.
    pub async fn contacts_since_limited(
        &self,
        since_ms: i64,
        limit: u32,
    ) -> Result<Vec<Contact>, AppError> {
        let rows = self
            .contacts_since_after_limited(since_ms, None, limit)
            .await?;
        Ok(rows.into_iter().map(|(_, contact)| contact).collect())
    }

    /// [`Self::contacts_since_limited`] with an optional exclusive
    /// `(updated_at, id)` tie-break cursor. Returns the internal SQL `id`
    /// alongside each contact so `/sync` can advance the cursor deterministically.
    pub async fn contacts_since_after_limited(
        &self,
        since_ms: i64,
        after: Option<&(i64, String)>,
        limit: u32,
    ) -> Result<Vec<(String, Contact)>, AppError> {
        let limit = i64::from(limit.clamp(1, 1000));
        let mut sql = String::from(
            "SELECT id, remote_id, name, nickname, phone_number, avatar_url, updated_at \
             FROM contacts WHERE ",
        );
        match after {
            Some(_) => sql.push_str("(updated_at > ? OR (updated_at = ? AND id > ?))"),
            None => sql.push_str("updated_at >= ?"),
        }
        sql.push_str(" ORDER BY updated_at ASC, id ASC LIMIT ?");
        let mut query = sqlx::query(&sql);
        query = match after {
            Some((updated_at, id)) => query.bind(*updated_at).bind(*updated_at).bind(id.as_str()),
            None => query.bind(since_ms),
        };
        let rows = query.bind(limit).fetch_all(&self.pool).await?;
        let alias_rows = sqlx::query(
            "SELECT remote_id, canonical_remote_id FROM chat_aliases \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut aliases: HashMap<String, String> = HashMap::new();
        for alias_row in alias_rows {
            let remote: String = alias_row.try_get("remote_id")?;
            let canonical: String = alias_row.try_get("canonical_remote_id")?;
            aliases.entry(remote).or_insert(canonical);
        }
        let mut contacts = Vec::with_capacity(rows.len());
        for row in &rows {
            let id: String = row.try_get("id")?;
            let mut contact = contact_from_row(row)?;
            contact.name = contact.name.as_deref().and_then(valid_contact_name);
            contact.alias_ids = contact_aliases_for(&contact.id, &aliases);
            contacts.push((id, contact));
        }
        Ok(contacts)
    }

    /// Set or clear a contact's user nickname. `id` is the public contact id
    /// (the bridge remote id, or the local row id when there is no remote id).
    /// Returns `None` when no contact matches.
    pub async fn set_contact_nickname(
        &self,
        id: &str,
        nickname: Option<&str>,
    ) -> Result<Option<Contact>, AppError> {
        let id = id.trim();
        if id.is_empty() {
            return Ok(None);
        }
        let nickname = nickname.map(str::trim).filter(|value| !value.is_empty());
        let updated = sqlx::query(
            "UPDATE contacts SET nickname = ?, updated_at = ? WHERE remote_id = ? OR id = ?",
        )
        .bind(nickname)
        .bind(now_ms())
        .bind(id)
        .bind(id)
        .execute(&self.pool)
        .await?;
        if updated.rows_affected() == 0 {
            return Ok(None);
        }
        let row = sqlx::query(
            "SELECT id, remote_id, name, nickname, phone_number, avatar_url, updated_at \
             FROM contacts WHERE remote_id = ? OR id = ? \
             ORDER BY CASE WHEN remote_id = ? THEN 0 ELSE 1 END, updated_at DESC LIMIT 1",
        )
        .bind(id)
        .bind(id)
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(contact_from_row).transpose()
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

    /// One-time rewrite of raw placeholder texts left by older Instagram bridge
    /// builds (`[xma_clip message]`, `[generic_xma message]`, …) plus removal
    /// of legacy generic `kind=system` rows (`Chat updated.` and variants).
    ///
    /// Rewritten rows keep their id, so encrypted users are decrypted and
    /// re-encrypted with the same AAD before writing the readable label back.
    /// Generic system rows are decrypted only to classify them and then deleted
    /// (no plaintext is written or logged); their chats get `last_message_at`
    /// recomputed, unread counts lowered for visible incoming rows, dangling
    /// `reply_to` pointers cleared, and `updated_at` bumped so sync sees the
    /// change. The setting marker records the batch; a crash before it is
    /// written simply retries the remaining rows on the next open, because only
    /// matching placeholders are touched. Runs on every storage open (plain
    /// startup and encrypted unlock) after the DEK is available.
    pub async fn migrate_legacy_placeholders(&self) -> Result<usize, AppError> {
        if self
            .get_setting(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .await?
            .is_some()
        {
            return Ok(0);
        }
        let columns: HashSet<String> = sqlx::query("PRAGMA table_info(messages)")
            .fetch_all(&self.pool)
            .await?
            .iter()
            .filter_map(|row| row.try_get::<String, _>("name").ok())
            .collect();
        let required = ["id", "chat_id", "text", "text_enc", "kind", "direction"];
        if !required.iter().all(|column| columns.contains(*column)) {
            // Very old snapshot without the columns this migration needs: leave
            // it untouched instead of failing the unlock; record the pass so we
            // do not re-scan on every open.
            self.set_setting(
                LEGACY_PLACEHOLDER_MIGRATION_KEY,
                &serde_json::json!({"at": now_ms(), "skipped": "schema"}).to_string(),
            )
            .await?;
            return Ok(0);
        }
        let has_hidden_at = columns.contains("hidden_at");
        let select = if has_hidden_at {
            "SELECT id, chat_id, text, text_enc, kind, direction, deleted_at, hidden_at \
             FROM messages WHERE text IS NOT NULL"
        } else {
            "SELECT id, chat_id, text, text_enc, kind, direction, deleted_at \
             FROM messages WHERE text IS NOT NULL"
        };
        let rows = sqlx::query(select).fetch_all(&self.pool).await?;
        let at = now_ms();
        let mut rewritten = 0_usize;
        let mut counts: std::collections::BTreeMap<String, usize> =
            std::collections::BTreeMap::new();
        let mut labels: std::collections::BTreeMap<String, String> =
            std::collections::BTreeMap::new();
        // (message id, chat id, whether it was an unread incoming row)
        let mut to_delete: Vec<(String, String, bool)> = Vec::new();
        for row in rows {
            let id_raw: String = row.try_get("id")?;
            let id = Uuid::parse_str(&id_raw)
                .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?;
            let text: Option<String> = row.try_get("text")?;
            let text_enc: i64 = row.try_get("text_enc")?;
            let kind: String = row.try_get("kind")?;
            let Some(text) = self.decrypt_text("message.text", id, text, text_enc)? else {
                continue;
            };
            let trimmed = text.trim();
            if kind == "system" && is_generic_chat_updated_text(trimmed) {
                let chat_id: String = row.try_get("chat_id")?;
                let direction: String = row.try_get("direction")?;
                let deleted_at: Option<i64> = row.try_get("deleted_at")?;
                let hidden = if has_hidden_at {
                    let hidden_at: Option<i64> = row.try_get("hidden_at")?;
                    hidden_at.is_some()
                } else {
                    false
                };
                to_delete.push((
                    id_raw,
                    chat_id,
                    direction == "incoming" && deleted_at.is_none() && !hidden,
                ));
                continue;
            }
            let Some(label) = legacy_placeholder_label(trimmed) else {
                continue;
            };
            let (stored, stored_enc) = self.encrypt_text("message.text", id, Some(label))?;
            let new_kind = if kind == "system" {
                "text"
            } else {
                kind.as_str()
            };
            sqlx::query(
                "UPDATE messages SET text = ?, text_enc = ?, kind = ?, updated_at = ? \
                 WHERE id = ?",
            )
            .bind(stored.as_deref())
            .bind(stored_enc)
            .bind(new_kind)
            .bind(at)
            .bind(&id_raw)
            .execute(&self.pool)
            .await?;
            *counts.entry(text.clone()).or_default() += 1;
            labels.insert(text, label.to_owned());
            rewritten += 1;
        }
        let mut deleted = 0_usize;
        let mut affected_chats: std::collections::BTreeMap<String, usize> =
            std::collections::BTreeMap::new();
        if !to_delete.is_empty() {
            let mut tx = self.pool.begin().await?;
            let mut deleted_ids: Vec<String> = Vec::with_capacity(to_delete.len());
            for (id_raw, chat_id, unread_incoming) in to_delete {
                let result = sqlx::query(
                    "DELETE FROM messages WHERE id = ? \
                       AND kind = 'system' AND text IS NOT NULL",
                )
                .bind(&id_raw)
                .execute(&mut *tx)
                .await?;
                if result.rows_affected() == 0 {
                    continue;
                }
                deleted += 1;
                deleted_ids.push(id_raw);
                let entry = affected_chats.entry(chat_id).or_default();
                if unread_incoming {
                    *entry += 1;
                }
            }
            for (chat_id, unread_decrement) in &affected_chats {
                let decrement = i64::try_from(*unread_decrement).unwrap_or(i64::MAX);
                sqlx::query(
                    "UPDATE chats SET \
                       last_message_at = \
                         (SELECT MAX(timestamp) FROM messages WHERE chat_id = ?), \
                       unread_count = MAX(0, unread_count - ?), \
                       updated_at = ? \
                     WHERE id = ?",
                )
                .bind(chat_id)
                .bind(decrement)
                .bind(at)
                .bind(chat_id)
                .execute(&mut *tx)
                .await?;
            }
            for id_raw in &deleted_ids {
                sqlx::query(
                    "UPDATE messages SET reply_to = NULL, updated_at = ? \
                     WHERE reply_to = ?",
                )
                .bind(at)
                .bind(id_raw)
                .execute(&mut *tx)
                .await?;
            }
            tx.commit().await?;
        }
        let summary = serde_json::json!({
            "at": at,
            "rewritten": rewritten,
            "deleted": deleted,
            "counts": counts,
            "labels": labels,
        });
        self.set_setting(LEGACY_PLACEHOLDER_MIGRATION_KEY, &summary.to_string())
            .await?;
        if rewritten > 0 || deleted > 0 {
            self.invalidate_chat_media();
            // Never log decrypted message text; only aggregate counts.
            tracing::info!(
                rewritten,
                deleted,
                "backfilled legacy placeholder messages and cleaned generic system rows"
            );
        }
        Ok(rewritten)
    }

    /* --------------------------------------------------------------------- */
    /* Rules                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn list_rules(&self) -> Result<Vec<Rule>, AppError> {
        let rows = sqlx::query(
            "SELECT id, name, enabled, position, conditions, conditions_enc, actions, \
             actions_enc, created_at, updated_at FROM rules \
             ORDER BY position ASC, created_at ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(|row| self.rule_from_row(row)).collect()
    }

    pub async fn get_rule(&self, id: Uuid) -> Result<Option<Rule>, AppError> {
        let row = sqlx::query(
            "SELECT id, name, enabled, position, conditions, conditions_enc, actions, \
             actions_enc, created_at, updated_at FROM rules WHERE id = ?",
        )
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(|row| self.rule_from_row(row)).transpose()
    }

    pub async fn create_rule(&self, draft: RuleDraft) -> Result<Rule, AppError> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM rules")
            .fetch_one(&self.pool)
            .await?;
        if usize::try_from(count).unwrap_or(usize::MAX) >= MAX_RULES {
            return Err(AppError::bad_request("too many rules"));
        }
        let id = Uuid::new_v4();
        let now = now_ms();
        let position = if let Some(position) = draft.position {
            position.max(0)
        } else {
            let next: i64 = sqlx::query_scalar("SELECT COALESCE(MAX(position), -1) + 1 FROM rules")
                .fetch_one(&self.pool)
                .await?;
            next.max(0)
        };
        let conditions = serde_json::to_string(&draft.conditions)
            .map_err(|error| AppError::bad_request(format!("invalid conditions: {error}")))?;
        let actions = serde_json::to_string(&draft.actions)
            .map_err(|error| AppError::bad_request(format!("invalid actions: {error}")))?;
        let (conditions, conditions_enc) =
            self.encrypt_text("rule.conditions", id, Some(&conditions))?;
        let (actions, actions_enc) = self.encrypt_text("rule.actions", id, Some(&actions))?;

        sqlx::query(
            "INSERT INTO rules \
             (id, name, enabled, position, conditions, conditions_enc, actions, actions_enc, \
              created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id.to_string())
        .bind(&draft.name)
        .bind(i64::from(draft.enabled))
        .bind(position)
        .bind(conditions)
        .bind(conditions_enc)
        .bind(actions)
        .bind(actions_enc)
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await?;

        self.get_rule(id)
            .await?
            .ok_or_else(|| AppError::internal("rule disappeared after insert"))
    }

    pub async fn update_rule(&self, id: Uuid, patch: RulePatch) -> Result<Rule, AppError> {
        let current = self
            .get_rule(id)
            .await?
            .ok_or_else(|| AppError::not_found("rule not found"))?;
        let name = patch.name.unwrap_or(current.name);
        let enabled = patch.enabled.unwrap_or(current.enabled);
        let position = patch.position.unwrap_or(current.position).max(0);
        let conditions = patch.conditions.unwrap_or(current.conditions);
        let actions = patch.actions.unwrap_or(current.actions);
        let conditions = serde_json::to_string(&conditions)
            .map_err(|error| AppError::bad_request(format!("invalid conditions: {error}")))?;
        let actions = serde_json::to_string(&actions)
            .map_err(|error| AppError::bad_request(format!("invalid actions: {error}")))?;
        let (conditions, conditions_enc) =
            self.encrypt_text("rule.conditions", id, Some(&conditions))?;
        let (actions, actions_enc) = self.encrypt_text("rule.actions", id, Some(&actions))?;

        sqlx::query(
            "UPDATE rules SET name = ?, enabled = ?, position = ?, conditions = ?, \
             conditions_enc = ?, actions = ?, actions_enc = ?, updated_at = ? WHERE id = ?",
        )
        .bind(name)
        .bind(i64::from(enabled))
        .bind(position)
        .bind(conditions)
        .bind(conditions_enc)
        .bind(actions)
        .bind(actions_enc)
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;

        self.get_rule(id)
            .await?
            .ok_or_else(|| AppError::internal("rule disappeared after update"))
    }

    pub async fn delete_rule(&self, id: Uuid) -> Result<bool, AppError> {
        let result = sqlx::query("DELETE FROM rules WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    /// Positions become `0..n` in the order of `ids`. Unknown ids are ignored
    /// and a partial list leaves the remaining rules at their old positions.
    pub async fn reorder_rules(&self, ids: &[Uuid]) -> Result<(), AppError> {
        let mut tx = self.pool.begin().await?;
        for (position, id) in ids.iter().enumerate() {
            sqlx::query("UPDATE rules SET position = ?, updated_at = ? WHERE id = ?")
                .bind(i64::try_from(position).unwrap_or(i64::MAX))
                .bind(now_ms())
                .bind(id.to_string())
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Record the start of a matched run. Returns `false` when this
    /// `(rule, message)` pair already ran, which is the loop/duplicate guard.
    pub async fn insert_rule_run(&self, run: RuleRunInsert) -> Result<bool, AppError> {
        let result = sqlx::query(
            "INSERT OR IGNORE INTO rule_runs \
             (id, rule_id, message_id, matched, actions, error_code, at) \
             VALUES (?, ?, ?, ?, '[]', NULL, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(run.rule_id.to_string())
        .bind(run.message_id.to_string())
        .bind(i64::from(run.matched))
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn finish_rule_run(
        &self,
        rule_id: Uuid,
        message_id: Uuid,
        actions: &[String],
        error: Option<&str>,
    ) -> Result<(), AppError> {
        let actions = serde_json::to_string(actions)
            .map_err(|error| AppError::internal(format_args!("invalid run actions: {error}")))?;
        sqlx::query(
            "UPDATE rule_runs SET actions = ?, error_code = ? \
             WHERE rule_id = ? AND message_id = ?",
        )
        .bind(actions)
        .bind(error)
        .bind(rule_id.to_string())
        .bind(message_id.to_string())
        .execute(&self.pool)
        .await?;
        // Keep the audit trail bounded per rule.
        sqlx::query(
            "DELETE FROM rule_runs WHERE rule_id = ? AND id NOT IN (\
               SELECT id FROM rule_runs WHERE rule_id = ? ORDER BY at DESC LIMIT 1000\
             )",
        )
        .bind(rule_id.to_string())
        .bind(rule_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn rule_run_exists(&self, rule_id: Uuid, message_id: Uuid) -> Result<bool, AppError> {
        let row = sqlx::query("SELECT 1 FROM rule_runs WHERE rule_id = ? AND message_id = ?")
            .bind(rule_id.to_string())
            .bind(message_id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.is_some())
    }

    pub async fn list_rule_runs(
        &self,
        rule_id: Uuid,
        limit: u32,
    ) -> Result<Vec<RuleRun>, AppError> {
        let limit = i64::from(limit.clamp(1, 200));
        let rows = sqlx::query(
            "SELECT id, rule_id, message_id, matched, actions, error_code, at FROM rule_runs \
             WHERE rule_id = ? ORDER BY at DESC, id DESC LIMIT ?",
        )
        .bind(rule_id.to_string())
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|row| {
                let id: String = row.try_get("id")?;
                let id = Uuid::parse_str(&id)
                    .map_err(|error| AppError::internal(format_args!("invalid run id: {error}")))?;
                let rule_id: String = row.try_get("rule_id")?;
                let rule_id = Uuid::parse_str(&rule_id).map_err(|error| {
                    AppError::internal(format_args!("invalid run rule id: {error}"))
                })?;
                let message_id: String = row.try_get("message_id")?;
                let message_id = Uuid::parse_str(&message_id).map_err(|error| {
                    AppError::internal(format_args!("invalid run message id: {error}"))
                })?;
                let actions: String = row.try_get("actions")?;
                let actions: Vec<String> = serde_json::from_str(&actions).map_err(|error| {
                    AppError::internal(format_args!("invalid run actions: {error}"))
                })?;
                let at: i64 = row.try_get("at")?;
                Ok(RuleRun {
                    id,
                    rule_id,
                    message_id,
                    matched: row.try_get::<i64, _>("matched")? != 0,
                    actions,
                    error: row.try_get("error_code")?,
                    at: from_ms(at),
                })
            })
            .collect()
    }

    /// Newest messages, newest first, for rule preview. Bounded by the caller.
    pub async fn recent_messages(&self, limit: u32) -> Result<Vec<MessageWithChat>, AppError> {
        let limit = i64::from(limit.clamp(1, 200));
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.deleted_at IS NULL \
             ORDER BY m.timestamp DESC, m.id DESC LIMIT ?"
        );
        let rows = sqlx::query(&query)
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        let mut messages = Vec::with_capacity(rows.len());
        for row in &rows {
            let message = self.message_from_row(row)?;
            let Some(chat) = self.get_chat(message.chat_id).await? else {
                continue;
            };
            messages.push(MessageWithChat { message, chat });
        }
        Ok(messages)
    }

    fn rule_from_row(&self, row: &sqlx::sqlite::SqliteRow) -> Result<Rule, AppError> {
        let id: String = row.try_get("id")?;
        let id = Uuid::parse_str(&id)
            .map_err(|error| AppError::internal(format_args!("invalid rule id: {error}")))?;
        let conditions: String = row.try_get("conditions")?;
        let conditions_enc: i64 = row.try_get("conditions_enc")?;
        let conditions = self
            .decrypt_text("rule.conditions", id, Some(conditions), conditions_enc)?
            .ok_or_else(|| AppError::internal("rule conditions are missing"))?;
        let actions: String = row.try_get("actions")?;
        let actions_enc: i64 = row.try_get("actions_enc")?;
        let actions = self
            .decrypt_text("rule.actions", id, Some(actions), actions_enc)?
            .ok_or_else(|| AppError::internal("rule actions are missing"))?;
        let conditions = serde_json::from_str(&conditions).map_err(|error| {
            AppError::internal(format_args!("invalid rule conditions: {error}"))
        })?;
        let actions = serde_json::from_str(&actions)
            .map_err(|error| AppError::internal(format_args!("invalid rule actions: {error}")))?;
        let created_at: i64 = row.try_get("created_at")?;
        let updated_at: i64 = row.try_get("updated_at")?;
        Ok(Rule {
            id,
            name: row.try_get("name")?,
            enabled: row.try_get::<i64, _>("enabled")? != 0,
            position: row.try_get("position")?,
            conditions,
            actions,
            created_at: from_ms(created_at),
            updated_at: from_ms(updated_at),
        })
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

        let client_id: Option<String> = row.try_get("client_id")?;
        let remote_id: Option<String> = row.try_get("remote_id")?;
        let sender_id: Option<String> = row.try_get("sender_id")?;
        let sender_name: Option<String> = row.try_get("sender_name")?;
        let sender_avatar: Option<String> = row.try_get("sender_avatar")?;
        let direction: String = row.try_get("direction")?;
        let direction = Direction::parse(&direction)
            .ok_or_else(|| AppError::internal("invalid message direction"))?;
        let kind: String = row.try_get("kind")?;
        let kind =
            MessageKind::parse(&kind).ok_or_else(|| AppError::internal("invalid message kind"))?;

        let text: Option<String> = row.try_get("text")?;
        let text_enc: i64 = row.try_get("text_enc")?;
        let text = self.decrypt_text("message.text", id, text, text_enc)?;
        // The message flag is authoritative for its embedded media reference:
        // a normal forward may reuse kept view-once media bytes while this row
        // is not view-once, and clients must see the message's effective flag.
        let view_once: i64 = row.try_get("view_once")?;

        let media_kind: Option<String> = row.try_get("media_kind")?;
        let media = if let Some(media_kind) = media_kind {
            let media_id: String = row.try_get("media_id")?;
            let media_id = Uuid::parse_str(&media_id)
                .map_err(|error| AppError::internal(format_args!("invalid media id: {error}")))?;
            let media_kind = MediaKind::parse(&media_kind)
                .ok_or_else(|| AppError::internal("invalid media kind"))?;
            let media_mime_type: String = row.try_get("media_mime_type")?;
            let media_file_name: Option<String> = row.try_get("media_file_name")?;
            let media_file_name = crate::models::media_file_name_for_ref(
                media_file_name.as_deref(),
                &media_mime_type,
            );
            let size_bytes: i64 = row.try_get("media_size_bytes")?;
            let width: Option<i64> = row.try_get("media_width")?;
            let height: Option<i64> = row.try_get("media_height")?;
            let duration_ms: Option<i64> = row.try_get("media_duration_ms")?;
            let thumbnail_available: Option<i64> = row.try_get("media_thumbnail_available")?;
            let media_viewed_at: Option<i64> = row.try_get("media_viewed_at")?;
            let media_expires_at: Option<i64> = row.try_get("media_expires_at")?;
            let media_revealed_at: Option<i64> = row.try_get("media_revealed_at")?;
            let media_ephemeral: Option<i64> = row.try_get("media_ephemeral")?;
            let media_voice_note: Option<i64> = row.try_get("media_voice_note")?;
            let media_waveform: Option<String> = row.try_get("media_waveform")?;
            let media_waveform: Option<Vec<u32>> = media_waveform
                .map(|value| {
                    serde_json::from_str(&value).map_err(|error| {
                        AppError::internal(format_args!("invalid media waveform: {error}"))
                    })
                })
                .transpose()?;
            let media_transcription: Option<String> = row.try_get("media_transcription")?;
            let media_transcription_enc: Option<i64> = row.try_get("media_transcription_enc")?;
            let media_transcription = self.decrypt_text(
                "media.transcription",
                media_id,
                media_transcription,
                media_transcription_enc.unwrap_or(0),
            )?;
            Some(crate::models::MediaRef {
                id: media_id,
                kind: media_kind,
                mime_type: media_mime_type,
                file_name: media_file_name,
                size_bytes: u64::try_from(size_bytes).unwrap_or(0),
                width: width.and_then(|value| u32::try_from(value).ok()),
                height: height.and_then(|value| u32::try_from(value).ok()),
                duration_ms: duration_ms.and_then(|value| u64::try_from(value).ok()),
                thumbnail_available: thumbnail_available.unwrap_or(0) != 0,
                expires_at: media_expires_at.map(from_ms),
                view_once: view_once != 0,
                viewed_at: media_viewed_at.map(from_ms),
                revealed_at: media_revealed_at.map(from_ms),
                ephemeral: media_ephemeral.unwrap_or(0) != 0,
                voice_note: media_voice_note.unwrap_or(0) != 0,
                waveform: media_waveform,
                transcription: media_transcription,
                transcription_status: row.try_get("media_transcription_status")?,
                transcription_language: row.try_get("media_transcription_language")?,
                transcription_error: row.try_get("media_transcription_error")?,
            })
        } else {
            None
        };

        let timestamp: i64 = row.try_get("timestamp")?;
        let updated_at: i64 = row.try_get("updated_at")?;
        let edited_at: Option<i64> = row.try_get("edited_at")?;
        let deleted_at: Option<i64> = row.try_get("deleted_at")?;
        let deleted_reason: Option<String> = row.try_get("deleted_reason")?;
        let viewed_at: Option<i64> = row.try_get("viewed_at")?;
        let reply_to: Option<String> = row.try_get("reply_to")?;
        let reply_to = reply_to
            .map(|value| {
                Uuid::parse_str(&value)
                    .map_err(|error| AppError::internal(format_args!("invalid reply_to: {error}")))
            })
            .transpose();
        let reactions: String = row.try_get("reactions")?;
        let reactions = normalize_reactions(serde_json::from_str(&reactions).unwrap_or_default());
        // Readers are pre-aggregated by MESSAGE_SELECT as JSON; a malformed
        // array must not hide the message, so unknown entries are dropped.
        let reads: Option<String> = row.try_get("reads")?;
        let reads = reads
            .as_deref()
            .and_then(|raw| serde_json::from_str::<Vec<Value>>(raw).ok())
            .map(|items| {
                items
                    .into_iter()
                    .filter_map(|item| {
                        Some(MessageRead {
                            remote_id: item.get("remote_id")?.as_str()?.to_owned(),
                            name: item.get("name").and_then(Value::as_str).map(str::to_owned),
                            read_at: from_ms(item.get("read_at")?.as_i64()?),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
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

        let mentions: Option<String> = row.try_get("mentions")?;
        let mentions_enc: i64 = row.try_get("mentions_enc")?;
        let mentions = self.decrypt_text("message.mentions", id, mentions, mentions_enc)?;
        let mentions: Vec<MentionRef> = mentions
            .map(|value| {
                serde_json::from_str(&value).map_err(|error| {
                    AppError::internal(format_args!("invalid mentions JSON: {error}"))
                })
            })
            .transpose()?
            .unwrap_or_default();

        let revealed_at: Option<i64> = row.try_get("revealed_at")?;
        let starred: i64 = row.try_get("starred")?;
        let pinned_at: Option<i64> = row.try_get("pinned_at")?;
        let pinned_until: Option<i64> = row.try_get("pinned_until")?;
        let pinned_by: Option<String> = row.try_get("pinned_by")?;
        let poll_json: Option<String> = row.try_get("poll_json")?;
        let poll_enc: i64 = row.try_get("poll_enc")?;
        let poll_json = self.decrypt_text("message.poll", id, poll_json, poll_enc)?;
        let mut poll: Option<Poll> = poll_json
            .map(|value| {
                let mut poll: Poll = serde_json::from_str(&value).map_err(|error| {
                    AppError::internal(format_args!("invalid poll JSON: {error}"))
                })?;
                poll.recompute_totals();
                Ok::<Poll, AppError>(poll)
            })
            .transpose()?;
        let thread_id: Option<String> = row.try_get("thread_id")?;
        let source: String = row.try_get("source")?;
        let source =
            Source::parse(&source).ok_or_else(|| AppError::internal("invalid message source"))?;
        if let Some(poll) = poll.as_mut() {
            poll.normalize_for_source(source);
        }
        let account_id: Option<String> = row.try_get("account_id")?;
        let account_id = account_id
            .map(|value| {
                Uuid::parse_str(&value).map_err(|error| {
                    AppError::internal(format_args!("invalid account id: {error}"))
                })
            })
            .transpose()?;
        let has_remote_id = remote_id
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty());
        let unconfirmed = raw_metadata
            .as_ref()
            .and_then(|metadata: &Value| metadata.get("send_error"))
            .and_then(|error| error.get("code"))
            .and_then(Value::as_str)
            == Some("unconfirmed");
        let dispatch_uncertain = direction == Direction::Outgoing
            && !matches!(source, Source::Sms | Source::Local)
            && !has_remote_id
            && (status == DeliveryStatus::Pending
                || (status == DeliveryStatus::Failed && unconfirmed));

        Ok(Message {
            id,
            chat_id,
            client_id,
            sender_id: sender_id.unwrap_or_default(),
            sender_name,
            sender_avatar,
            direction,
            kind,
            text,
            mentions,
            media,
            timestamp: from_ms(timestamp),
            updated_at: from_ms(updated_at),
            edited_at: edited_at.map(from_ms),
            deleted: deleted_at.is_some(),
            deleted_at: deleted_at.map(from_ms),
            deleted_reason,
            revealed_at: revealed_at.map(from_ms),
            starred: starred != 0,
            pinned_at: pinned_at.map(from_ms),
            pinned_until: pinned_until.map(from_ms),
            pinned_by,
            view_once: view_once != 0,
            viewed_at: viewed_at.map(from_ms),
            reply_to: reply_to?,
            reply: None,
            reactions,
            status,
            dispatch_uncertain,
            reads,
            raw_metadata,
            poll,
            thread_id,
            source,
            account_id,
        })
    }

    /* --------------------------------------------------------------------- */
    /* LID ↔ PN merge                                                        */
    /* --------------------------------------------------------------------- */

    /// The canonical `remote_id` a LID alias points at, when the merge (or a
    /// live bridge event) already recorded one.
    pub async fn canonical_remote_id(
        &self,
        remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<Option<String>, AppError> {
        let row = sqlx::query(
            "SELECT canonical_remote_id FROM chat_aliases \
             WHERE COALESCE(account_id, '') = COALESCE(?, '') AND remote_id = ?",
        )
        .bind(account_id.map(|id| id.to_string()))
        .bind(remote_id)
        .fetch_optional(&self.pool)
        .await?;
        row.map(|row| row.try_get("canonical_remote_id"))
            .transpose()
            .map_err(Into::into)
    }

    /// Every LID spelling recorded as pointing at `canonical_remote_id`.
    ///
    /// Reverse lookups keep a private reply from creating a phone-JID duplicate
    /// when the only existing direct chat row is still keyed by its LID.
    pub async fn aliased_remote_ids_for_canonical(
        &self,
        canonical_remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<Vec<String>, AppError> {
        let rows = sqlx::query(
            "SELECT remote_id FROM chat_aliases \
             WHERE COALESCE(account_id, '') = COALESCE(?, '') \
               AND canonical_remote_id = ? \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .bind(account_id.map(|id| id.to_string()))
        .bind(canonical_remote_id)
        .fetch_all(&self.pool)
        .await?;
        let mut ids = Vec::with_capacity(rows.len());
        for row in rows {
            ids.push(row.try_get::<String, _>("remote_id")?);
        }
        Ok(ids)
    }

    /// Every canonical spelling that has at least one learned LID alias in
    /// one account scope. Used to resolve an account's self identity when its
    /// raw remote id is a LID or missing.
    pub async fn canonical_remote_ids_for_account(
        &self,
        account_id: Option<Uuid>,
    ) -> Result<Vec<String>, AppError> {
        let rows = sqlx::query(
            "SELECT DISTINCT canonical_remote_id FROM chat_aliases \
             WHERE COALESCE(account_id, '') = COALESCE(?, '') \
             ORDER BY canonical_remote_id ASC",
        )
        .bind(account_id.map(|id| id.to_string()))
        .fetch_all(&self.pool)
        .await?;
        let mut ids = Vec::with_capacity(rows.len());
        for row in rows {
            ids.push(row.try_get::<String, _>("canonical_remote_id")?);
        }
        Ok(ids)
    }

    /// Remember that `remote_id` is a LID spelling of `canonical_remote_id`.
    ///
    /// Only a LID may be aliased and only a phone JID may be its target, so a
    /// bad mapping can never create a loop. Returns whether a row was written.
    /// Learning an alias also merges an existing LID chat into its canonical
    /// phone chat; a LID-only chat stays put until its phone chat exists.
    pub async fn upsert_chat_alias(
        &self,
        remote_id: &str,
        canonical_remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<bool, AppError> {
        Ok(self
            .learn_lid_alias(remote_id, canonical_remote_id, account_id)
            .await?
            .recorded)
    }

    async fn write_chat_alias(
        &self,
        remote_id: &str,
        canonical_remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<bool, AppError> {
        let account = account_id.map(|id| id.to_string());
        let updated = sqlx::query(
            "UPDATE chat_aliases SET canonical_remote_id = ? \
             WHERE COALESCE(account_id, '') = COALESCE(?, '') AND remote_id = ?",
        )
        .bind(canonical_remote_id)
        .bind(account.as_deref())
        .bind(remote_id)
        .execute(&self.pool)
        .await?;
        if updated.rows_affected() > 0 {
            return Ok(true);
        }
        let inserted = sqlx::query(
            "INSERT INTO chat_aliases \
             (remote_id, canonical_remote_id, source, account_id, created_at) \
             VALUES (?, ?, 'whatsapp', ?, ?)",
        )
        .bind(remote_id)
        .bind(canonical_remote_id)
        .bind(account.as_deref())
        .bind(now_ms())
        .execute(&self.pool)
        .await;
        match inserted {
            Ok(_) => Ok(true),
            // A concurrent event wrote the alias first: report whether it
            // actually points where this caller wanted, not a blind success.
            Err(error) if is_unique_violation(&error) => {
                let existing: Option<String> = sqlx::query_scalar(
                    "SELECT canonical_remote_id FROM chat_aliases \
                     WHERE COALESCE(account_id, '') = COALESCE(?, '') AND remote_id = ?",
                )
                .bind(account.as_deref())
                .bind(remote_id)
                .fetch_optional(&self.pool)
                .await?;
                Ok(existing.as_deref() == Some(canonical_remote_id))
            }
            Err(error) => Err(error.into()),
        }
    }

    /// Learn a LID → PN mapping and immediately merge any chat already stored
    /// under the LID spelling into the canonical phone chat.
    pub async fn learn_lid_alias(
        &self,
        remote_id: &str,
        canonical_remote_id: &str,
        account_id: Option<Uuid>,
    ) -> Result<LidAliasOutcome, AppError> {
        if remote_id == canonical_remote_id
            || !is_lid_remote(remote_id)
            || !canonical_remote_id.ends_with("@s.whatsapp.net")
        {
            return Ok(LidAliasOutcome::default());
        }
        let recorded = self
            .write_chat_alias(remote_id, canonical_remote_id, account_id)
            .await?;
        let mut outcome = LidAliasOutcome {
            recorded,
            ..LidAliasOutcome::default()
        };
        if let Some((alias_id, canon_id)) = self
            .merge_lid_chat_tracked(remote_id, canonical_remote_id, account_id)
            .await?
        {
            outcome.merged_chat_id = Some(alias_id);
            outcome.canonical_chat_id = Some(canon_id);
        }
        self.cleanup_lid_contact_row(remote_id, Some(canonical_remote_id))
            .await?;
        Ok(outcome)
    }

    /// Merge one LID chat into its phone-number chat.
    ///
    /// One transaction for the whole pair: duplicates are merged field by
    /// field, stranded messages are moved (never deleted), the counts are
    /// verified before the alias chat row is dropped, and the LID is recorded
    /// in `chat_aliases`. Running it a second time is a no-op (`Ok(false)`).
    pub async fn merge_lid_chat(
        &self,
        alias_remote: &str,
        canon_remote: &str,
        account_id: Option<Uuid>,
    ) -> Result<bool, AppError> {
        Ok(self
            .merge_lid_chat_tracked(alias_remote, canon_remote, account_id)
            .await?
            .is_some())
    }

    /// Merge one pair and report `(alias_chat_id, canonical_chat_id)` so the
    /// API layer can broadcast the removal and canonical update.
    ///
    /// The transaction starts deferred and upgrades to a writer after its
    /// first reads. Under concurrent writers SQLite can then return
    /// `BUSY_SNAPSHOT`, which no busy timeout can wait out: retry the whole
    /// pair, which is idempotent (a second run finds no alias chat).
    pub async fn merge_lid_chat_tracked(
        &self,
        alias_remote: &str,
        canon_remote: &str,
        account_id: Option<Uuid>,
    ) -> Result<Option<(Uuid, Uuid)>, AppError> {
        let mut delay = std::time::Duration::from_millis(20);
        for attempt in 0..4 {
            match self
                .merge_lid_chat_once(alias_remote, canon_remote, account_id)
                .await
            {
                Err(error) if attempt < 3 && error.is_busy() => {
                    tokio::time::sleep(delay).await;
                    delay *= 2;
                }
                result => return result,
            }
        }
        unreachable!("the last attempt always returns")
    }

    #[allow(clippy::too_many_lines)]
    async fn merge_lid_chat_once(
        &self,
        alias_remote: &str,
        canon_remote: &str,
        account_id: Option<Uuid>,
    ) -> Result<Option<(Uuid, Uuid)>, AppError> {
        if alias_remote == canon_remote {
            return Ok(None);
        }
        let account = account_id.map(|id| id.to_string());
        // Lock acquisition order: per-poll locks are always taken BEFORE the
        // SQLite write transaction (poll code holds `lock_poll` across its DB
        // writes, so waiting for one while holding a write lock would deadlock)
        // and in sorted message-id order so two merges sharing a canonical
        // message cannot deadlock each other. Callers must not call this while
        // already holding `lock_poll` for a message in the merge.
        let mut poll_lock_ids =
            merge_duplicate_poll_ids(&self.pool, alias_remote, canon_remote, account.as_deref())
                .await?;
        // Both the canonical row and the alias row are locked: a ballot on
        // either message id must wait until the merge has deleted the alias
        // copy, or its write could land in a row the merge just dropped.
        poll_lock_ids.sort_unstable();
        poll_lock_ids.dedup();
        let mut poll_guards = Vec::with_capacity(poll_lock_ids.len());
        for message_id in poll_lock_ids {
            poll_guards.push(self.lock_poll(message_id).await);
        }
        let mut tx = self.pool.begin().await?;

        // A missing alias chat is the second run of an already-merged pair.
        let Some(alias) = load_merge_chat(&mut tx, alias_remote, account.as_deref()).await? else {
            return Ok(None);
        };
        // Never delete the only copy: without a target, leave the LID alone.
        let Some(canon) = load_merge_chat(&mut tx, canon_remote, account.as_deref()).await? else {
            return Ok(None);
        };
        let alias_is_lid = alias.remote_id.as_deref().is_some_and(is_lid_remote);
        let canon_is_pn = canon
            .remote_id
            .as_deref()
            .is_some_and(|id| id.ends_with("@s.whatsapp.net"));
        if alias.id == canon.id
            || !alias_is_lid
            || !canon_is_pn
            || alias.kind != ChatKind::Direct
            || canon.kind != ChatKind::Direct
        {
            return Ok(None);
        }
        let already: Option<String> = sqlx::query_scalar(
            "SELECT canonical_remote_id FROM chat_aliases \
             WHERE COALESCE(account_id, '') = COALESCE(?, '') AND remote_id = ?",
        )
        .bind(account.as_deref())
        .bind(alias_remote)
        .fetch_optional(&mut *tx)
        .await?;
        // A redirect already pointing at this canonical chat is normal: an
        // event learns the alias first and the merge runs right after. Only a
        // redirect to some other target means this pair should be left alone.
        if already
            .as_deref()
            .is_some_and(|existing| existing != canon_remote)
        {
            return Ok(None);
        }

        let alias_messages = load_merge_messages(&mut tx, alias.id).await?;
        let canon_messages = load_merge_messages(&mut tx, canon.id).await?;
        let canon_before = canon_messages.len();
        let now = now_ms();
        let canon_by_remote: HashMap<String, usize> = canon_messages
            .iter()
            .enumerate()
            .filter_map(|(index, message)| message.remote_id.as_ref().map(|id| (id.clone(), index)))
            .collect();

        // 1. Union the mutable state of messages that exist under both chats.
        let mut duplicates = 0_usize;
        let mut duplicate_ids: Vec<(Uuid, Uuid)> = Vec::new();
        for message in &alias_messages {
            let Some(remote) = message.remote_id.as_deref() else {
                continue;
            };
            let Some(&canon_index) = canon_by_remote.get(remote) else {
                continue;
            };
            duplicates += 1;
            let canon = &canon_messages[canon_index];
            duplicate_ids.push((message.id, canon.id));
            self.merge_duplicate_message(&mut tx, canon, message)
                .await?;
        }

        // 2. Move every alias message with no twin. NULL remote ids move too:
        // SQLite's UNIQUE(chat_id, remote_id) treats NULLs as distinct.
        // Bump `updated_at` so `/sync` delivers the moved rows under their new
        // chat id (a delta since before the merge must keep them visible).
        let stranded = alias_messages.len() - duplicates;
        let moved = sqlx::query(
            "UPDATE messages SET chat_id = ?, updated_at = ? WHERE chat_id = ? AND NOT EXISTS (\
               SELECT 1 FROM messages c WHERE c.chat_id = ? AND c.remote_id IS NOT NULL \
                 AND c.remote_id = messages.remote_id)",
        )
        .bind(canon.id.to_string())
        .bind(now)
        .bind(alias.id.to_string())
        .bind(canon.id.to_string())
        .execute(&mut *tx)
        .await?;
        let moved_count = usize::try_from(moved.rows_affected())
            .map_err(|_| AppError::internal("message count overflow"))?;
        if moved_count != stranded {
            return Err(AppError::internal(
                "LID merge moved an unexpected number of messages",
            ));
        }

        // 3. Only duplicates are left. Verify before deleting the chat row:
        // `messages.chat_id` is ON DELETE CASCADE.
        sqlx::query("DELETE FROM messages WHERE chat_id = ?")
            .bind(alias.id.to_string())
            .execute(&mut *tx)
            .await?;
        // A reply that pointed at the dropped LID copy now dangles: repoint it
        // at the surviving canonical message (reply_to is a plain id, not FK).
        for (alias_message, canon_message) in duplicate_ids {
            sqlx::query("UPDATE messages SET reply_to = ?, updated_at = ? WHERE reply_to = ?")
                .bind(canon_message.to_string())
                .bind(now)
                .bind(alias_message.to_string())
                .execute(&mut *tx)
                .await?;
        }
        let alias_left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id = ?")
            .bind(alias.id.to_string())
            .fetch_one(&mut *tx)
            .await?;
        let canon_after: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id = ?")
                .bind(canon.id.to_string())
                .fetch_one(&mut *tx)
                .await?;
        let expected = i64::try_from(canon_before + stranded)
            .map_err(|_| AppError::internal("message count overflow"))?;
        if alias_left != 0 || canon_after != expected {
            return Err(AppError::internal(format_args!(
                "LID merge verification failed: alias left {alias_left}, \
                 canonical {canon_after} != {expected}"
            )));
        }

        // 4. Fold the chat row: booleans OR, timestamps take the later value,
        // unread is the sum clamped to the incoming messages that remain.
        let incoming: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM messages WHERE chat_id = ? AND direction = 'incoming'",
        )
        .bind(canon.id.to_string())
        .fetch_one(&mut *tx)
        .await?;
        let unread = (canon.unread_count.max(0) + alias.unread_count.max(0)).min(incoming);
        let preferred_title = preserve_known_title(
            &canon.title,
            Some(&alias.title),
            canon.remote_id.as_deref(),
            canon.kind,
        );
        let title = resolve_direct_title_with_conn(
            &mut tx,
            canon_remote,
            &preferred_title,
            Some(canon_remote),
            account_id,
        )
        .await?;
        let labels = merge_labels(&canon.labels, &alias.labels)?;
        let notification_level = match (canon.notification_level, alias.notification_level) {
            (NotificationLevel::None, _) | (_, NotificationLevel::None) => NotificationLevel::None,
            (NotificationLevel::Mentions, _) | (_, NotificationLevel::Mentions) => {
                NotificationLevel::Mentions
            }
            _ => NotificationLevel::All,
        };
        let muted_until = max_optional(canon.muted_until, alias.muted_until);
        let snoozed_until = max_optional(canon.snoozed_until, alias.snoozed_until);
        let left_at = max_optional(canon.left_at, alias.left_at);
        let last_message_at = max_optional(canon.last_message_at, alias.last_message_at);
        let created_at = canon.created_at.min(alias.created_at);
        let avatar_url = canon
            .avatar_url
            .clone()
            .or_else(|| alias.avatar_url.clone());
        let draft = canon.draft.clone().or_else(|| alias.draft.clone());

        sqlx::query(
            "UPDATE chats SET unread_count = ?, archived = ?, muted = ?, notification_level = ?, \
             muted_until = ?, pinned = ?, snoozed_until = ?, left_at = ?, last_message_at = ?, \
             avatar_url = ?, draft = ?, labels = ?, title = ?, created_at = ?, updated_at = ? \
             WHERE id = ?",
        )
        .bind(unread)
        .bind(canon.archived.max(alias.archived))
        .bind(canon.muted.max(alias.muted))
        .bind(notification_level.as_str())
        .bind(muted_until)
        .bind(canon.pinned.max(alias.pinned))
        .bind(snoozed_until)
        .bind(left_at)
        .bind(last_message_at)
        .bind(avatar_url.as_deref())
        .bind(draft.as_deref())
        .bind(&labels)
        .bind(&title)
        .bind(created_at)
        .bind(now)
        .bind(canon.id.to_string())
        .execute(&mut *tx)
        .await?;

        // 5. Leave the redirect, record the deletion tombstone for delta sync,
        // and drop the alias row.
        let updated = sqlx::query(
            "UPDATE chat_aliases SET canonical_remote_id = ? \
             WHERE COALESCE(account_id, '') = COALESCE(?, '') AND remote_id = ?",
        )
        .bind(canon_remote)
        .bind(account.as_deref())
        .bind(alias_remote)
        .execute(&mut *tx)
        .await?;
        if updated.rows_affected() == 0 {
            sqlx::query(
                "INSERT INTO chat_aliases \
                 (remote_id, canonical_remote_id, source, account_id, created_at) \
                 VALUES (?, ?, 'whatsapp', ?, ?)",
            )
            .bind(alias_remote)
            .bind(canon_remote)
            .bind(account.as_deref())
            .bind(now)
            .execute(&mut *tx)
            .await?;
        }
        sqlx::query(
            "INSERT OR REPLACE INTO chat_deletions (chat_id, account_id, deleted_at) \
             VALUES (?, ?, ?)",
        )
        .bind(alias.id.to_string())
        .bind(account.as_deref())
        .bind(now)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM chats WHERE id = ?")
            .bind(alias.id.to_string())
            .execute(&mut *tx)
            .await?;

        tx.commit().await?;
        self.invalidate_chat_media();
        Ok(Some((alias.id, canon.id)))
    }

    /// Merge duplicates of one pair: status union, reactions union, poll votes
    /// union, starred OR, tombstones kept, rule audit rows carried over.
    async fn merge_duplicate_message(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        canon: &MergeMessage,
        alias: &MergeMessage,
    ) -> Result<(), AppError> {
        let status = furthest_status(&canon.status, &alias.status);
        let reactions = merged_reactions(&canon.reactions, &alias.reactions);
        let (poll_json, poll_enc) = match self.merged_poll(canon, alias)? {
            Some((json, enc)) => (Some(json), enc),
            None => (canon.poll_json.clone(), canon.poll_enc),
        };
        let starred = canon.starred.max(alias.starred);
        let (pinned_at, pinned_until, pinned_by) = merged_message_pin(canon, alias, now_ms());
        let view_once = canon.view_once.max(alias.view_once);
        // A view-once opened under the alias row stays spent after the merge:
        // the earliest view time wins, and any reveal from either copy keeps
        // the archived content reachable.
        let viewed_at = min_optional(canon.viewed_at, alias.viewed_at);
        let revealed_at = min_optional(canon.revealed_at, alias.revealed_at);
        let media_id = canon.media_id.or(alias.media_id);
        let (deleted_at, deleted_reason) =
            if canon.deleted_at.is_none() && alias.deleted_at.is_some() {
                (alias.deleted_at, alias.deleted_reason.clone())
            } else {
                (canon.deleted_at, canon.deleted_reason.clone())
            };
        let edited_at = max_optional(canon.edited_at, alias.edited_at);
        // Keep the client idempotency key from the optimistic LID copy so the
        // sender's mobile cache reconciles with the canonical (echo) row.
        let client_id = canon.client_id.as_deref().or(alias.client_id.as_deref());
        // If the canonical/echo copy is missing content the optimistic copy
        // still has (text, mentions, raw metadata), carry it over re-encrypted
        // for the canonical message id.
        let canon_text_missing = canon
            .text
            .as_deref()
            .is_none_or(|value| value.trim().is_empty());
        let (text, text_enc) = if canon_text_missing && alias.text.is_some() {
            let plain =
                self.decrypt_text("message.text", alias.id, alias.text.clone(), alias.text_enc)?;
            self.encrypt_text("message.text", canon.id, plain.as_deref())?
        } else {
            (canon.text.clone(), canon.text_enc)
        };
        let canon_mentions_missing = canon
            .mentions
            .as_deref()
            .is_none_or(|value| value.trim().is_empty());
        let (mentions, mentions_enc) = if canon_mentions_missing && alias.mentions.is_some() {
            let plain = self.decrypt_text(
                "message.mentions",
                alias.id,
                alias.mentions.clone(),
                alias.mentions_enc,
            )?;
            self.encrypt_text("message.mentions", canon.id, plain.as_deref())?
        } else {
            (canon.mentions.clone(), canon.mentions_enc)
        };
        let canon_metadata_missing = canon
            .raw_metadata
            .as_deref()
            .is_none_or(|value| value.trim().is_empty());
        let (raw_metadata, raw_metadata_enc) =
            if canon_metadata_missing && alias.raw_metadata.is_some() {
                let plain = self.decrypt_text(
                    "message.raw_metadata",
                    alias.id,
                    alias.raw_metadata.clone(),
                    alias.raw_metadata_enc,
                )?;
                self.encrypt_text("message.raw_metadata", canon.id, plain.as_deref())?
            } else {
                (canon.raw_metadata.clone(), canon.raw_metadata_enc)
            };

        sqlx::query(
            "UPDATE messages SET status = ?, reactions = ?, poll_json = ?, poll_enc = ?, \
             starred = ?, pinned_at = ?, pinned_until = ?, pinned_by = ?, \
             deleted_at = ?, deleted_reason = ?, edited_at = ?, view_once = ?, \
             viewed_at = ?, revealed_at = ?, media_id = ?, \
             client_id = COALESCE(client_id, ?), \
             sender_id = COALESCE(NULLIF(sender_id, ''), ?), \
             sender_name = COALESCE(NULLIF(sender_name, ''), ?), \
             sender_avatar = COALESCE(NULLIF(sender_avatar, ''), ?), \
             text = ?, text_enc = ?, mentions = ?, mentions_enc = ?, \
             raw_metadata = ?, raw_metadata_enc = ?, \
             reply_to = COALESCE(reply_to, ?), \
             thread_id = COALESCE(NULLIF(thread_id, ''), ?), \
             updated_at = ? WHERE id = ?",
        )
        .bind(status)
        .bind(reactions)
        .bind(poll_json.as_deref())
        .bind(poll_enc)
        .bind(starred)
        .bind(pinned_at)
        .bind(pinned_until)
        .bind(pinned_by.as_deref())
        .bind(deleted_at)
        .bind(deleted_reason.as_deref())
        .bind(edited_at)
        .bind(i64::from(view_once != 0))
        .bind(viewed_at)
        .bind(revealed_at)
        .bind(media_id.map(|id| id.to_string()))
        .bind(client_id)
        .bind(alias.sender_id.as_deref())
        .bind(alias.sender_name.as_deref())
        .bind(alias.sender_avatar.as_deref())
        .bind(text.as_deref())
        .bind(text_enc)
        .bind(mentions.as_deref())
        .bind(mentions_enc)
        .bind(raw_metadata.as_deref())
        .bind(raw_metadata_enc)
        .bind(alias.reply_to.as_deref())
        .bind(alias.thread_id.as_deref())
        .bind(now_ms())
        .bind(canon.id.to_string())
        .execute(&mut **tx)
        .await?;

        if let Some(media_id) = media_id {
            let media_view_once = canon
                .media_view_once
                .max(alias.media_view_once)
                .max(i64::from(view_once != 0));
            let media_viewed_at = min_optional(canon.media_viewed_at, alias.media_viewed_at);
            let media_revealed_at = min_optional(canon.media_revealed_at, alias.media_revealed_at);
            sqlx::query(
                "UPDATE media SET view_once = MAX(view_once, ?), viewed_at = ?, revealed_at = ? \
                 WHERE id = ?",
            )
            .bind(media_view_once)
            .bind(media_viewed_at)
            .bind(media_revealed_at)
            .bind(media_id.to_string())
            .execute(&mut **tx)
            .await?;
        }

        // `rule_runs.message_id` is ON DELETE CASCADE: without this copy the
        // audit row of a rule that fired on the LID copy would vanish.
        let runs = sqlx::query(
            "SELECT rule_id, matched, actions, error_code, at \
             FROM rule_runs WHERE message_id = ?",
        )
        .bind(alias.id.to_string())
        .fetch_all(&mut **tx)
        .await?;
        for run in runs {
            sqlx::query(
                "INSERT OR IGNORE INTO rule_runs \
                 (id, rule_id, message_id, matched, actions, error_code, at) \
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(run.try_get::<String, _>("rule_id")?)
            .bind(canon.id.to_string())
            .bind(run.try_get::<i64, _>("matched")?)
            .bind(run.try_get::<String, _>("actions")?)
            .bind(run.try_get::<Option<String>, _>("error_code")?)
            .bind(run.try_get::<i64, _>("at")?)
            .execute(&mut **tx)
            .await?;
        }

        // Group read receipts are keyed by message id with ON DELETE CASCADE:
        // union them onto the canonical row before the duplicate is dropped.
        let reads = sqlx::query(
            "SELECT reader_remote_id, reader_name, read_at \
             FROM message_reads WHERE message_id = ?",
        )
        .bind(alias.id.to_string())
        .fetch_all(&mut **tx)
        .await?;
        for read in reads {
            sqlx::query(
                "INSERT INTO message_reads (message_id, reader_remote_id, reader_name, read_at) \
                 VALUES (?, ?, ?, ?) \
                 ON CONFLICT(message_id, reader_remote_id) DO UPDATE SET \
                   read_at = MAX(message_reads.read_at, excluded.read_at), \
                   reader_name = COALESCE(excluded.reader_name, message_reads.reader_name)",
            )
            .bind(canon.id.to_string())
            .bind(read.try_get::<String, _>("reader_remote_id")?)
            .bind(read.try_get::<Option<String>, _>("reader_name")?)
            .bind(read.try_get::<i64, _>("read_at")?)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }

    /// Union two copies of a poll. Votes merge per voter (newer `at` wins),
    /// totals take the larger count per option, partial stays partial if
    /// either copy could have missed a ballot. Re-encrypted for `canon`'s id
    /// because the AAD names the message.
    fn merged_poll(
        &self,
        canon: &MergeMessage,
        alias: &MergeMessage,
    ) -> Result<Option<(String, i64)>, AppError> {
        if alias.poll_json.is_none() {
            return Ok(None);
        }
        let canon_json = self.decrypt_text(
            "message.poll",
            canon.id,
            canon.poll_json.clone(),
            canon.poll_enc,
        )?;
        let alias_json = self.decrypt_text(
            "message.poll",
            alias.id,
            alias.poll_json.clone(),
            alias.poll_enc,
        )?;
        let Some(alias_json) = alias_json else {
            return Ok(None);
        };
        let Ok(other) = serde_json::from_str::<Poll>(&alias_json) else {
            return Ok(None);
        };
        let canon_poll = canon_json
            .as_deref()
            .and_then(|value| serde_json::from_str::<Poll>(value).ok());
        let has_canon = canon_poll.is_some();
        let mut merged = canon_poll.unwrap_or_else(|| other.clone());
        if has_canon {
            for vote in other.votes {
                match merged
                    .votes
                    .iter_mut()
                    .find(|existing| existing.voter_id == vote.voter_id)
                {
                    Some(existing) => {
                        if vote.at > existing.at {
                            *existing = vote;
                        }
                    }
                    None => merged.votes.push(vote),
                }
            }
            for total in other.totals {
                match merged
                    .totals
                    .iter_mut()
                    .find(|existing| existing.option_id == total.option_id)
                {
                    Some(existing) => existing.count = existing.count.max(total.count),
                    None => merged.totals.push(total),
                }
            }
            merged.counts_partial = merged.counts_partial || other.counts_partial;
        }
        merged.recompute_totals();
        let serialized = serde_json::to_string(&merged)
            .map_err(|error| AppError::internal(format_args!("invalid poll JSON: {error}")))?;
        let (value, enc) = self.encrypt_text("message.poll", canon.id, Some(&serialized))?;
        Ok(value.map(|value| (value, enc)))
    }

    /// Merge every pair whose LID chat exists. One failure rolls back that
    /// pair only and is reported, never retried blindly. No server copy is
    /// created: backups live only on the user's Google Drive and the merge is
    /// transactional per pair.
    pub async fn merge_lid_pairs(
        &self,
        pairs: &[(&str, &str)],
    ) -> Result<LidMergeReport, AppError> {
        let scoped: Vec<(String, String, Option<Uuid>)> = pairs
            .iter()
            .map(|(alias, canon)| ((*alias).to_owned(), (*canon).to_owned(), None))
            .collect();
        self.merge_lid_pairs_scoped(&scoped).await
    }

    /// Account-aware batch merge used by startup reconciliation. The alias and
    /// canonical ids are owned so rows from `chat_aliases` can be passed
    /// directly.
    async fn merge_lid_pairs_scoped(
        &self,
        pairs: &[(String, String, Option<Uuid>)],
    ) -> Result<LidMergeReport, AppError> {
        let mut pending: Vec<(String, String, Option<Uuid>)> = Vec::new();
        for (alias, canon, account_id) in pairs {
            if self
                .get_chat_by_remote_id_scoped(alias, *account_id)
                .await?
                .is_some()
                && self
                    .get_chat_by_remote_id_scoped(canon, *account_id)
                    .await?
                    .is_some()
            {
                pending.push((alias.clone(), canon.clone(), *account_id));
            }
        }
        let mut report = LidMergeReport::default();
        if pending.is_empty() {
            return Ok(report);
        }
        for (alias, canon, account_id) in pending {
            match self.merge_lid_chat(&alias, &canon, account_id).await {
                Ok(true) => report.merged += 1,
                Ok(false) => report.skipped += 1,
                Err(error) => report.failed.push(format!("{alias}: {error}")),
            }
        }
        Ok(report)
    }

    pub async fn merge_known_lid_pairs(&self) -> Result<LidMergeReport, AppError> {
        self.merge_lid_pairs(KNOWN_LID_PAIRS).await
    }

    /// Merge every alias recorded in `chat_aliases`, not only the Phase-0
    /// allow-list. Aliases discovered later (from a live bridge event or a
    /// contact sync) therefore repair duplicates on the next start too.
    ///
    /// `KNOWN_LID_PAIRS` stays as a fallback for databases where the merge
    /// never ran and no alias row was written yet. Running this twice is
    /// idempotent: a missing alias chat is simply not pending.
    pub async fn reconcile_lid_aliases(&self) -> Result<LidMergeReport, AppError> {
        let rows = sqlx::query(
            "SELECT remote_id, canonical_remote_id, account_id FROM chat_aliases \
             ORDER BY created_at ASC, remote_id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut seen: HashSet<(String, Option<Uuid>)> = HashSet::new();
        let mut pairs: Vec<(String, String, Option<Uuid>)> = Vec::new();
        for row in rows {
            let alias: String = row.try_get("remote_id")?;
            let canonical: String = row.try_get("canonical_remote_id")?;
            let account: Option<String> = row.try_get("account_id")?;
            let account_id = account
                .map(|value| {
                    Uuid::parse_str(&value).map_err(|error| {
                        AppError::internal(format_args!("invalid alias account id: {error}"))
                    })
                })
                .transpose()?;
            if seen.insert((alias.clone(), account_id)) {
                pairs.push((alias, canonical, account_id));
            }
        }
        for (alias, canonical) in KNOWN_LID_PAIRS {
            if seen.insert(((*alias).to_owned(), None)) {
                pairs.push(((*alias).to_owned(), (*canonical).to_owned(), None));
            }
        }
        self.merge_lid_pairs_scoped(&pairs).await
    }

    /* --------------------------------------------------------------------- */
    /* SMS gateway                                                           */
    /* --------------------------------------------------------------------- */

    /// Register or rotate one SMS gateway device. The account has a single
    /// active phone lease: any other device is revoked, and queued commands
    /// still waiting on an older device are reassigned to this one so a
    /// replacement phone can send them.
    pub async fn upsert_sms_device(
        &self,
        device_id: &str,
        token_hash: &[u8; 32],
        label: Option<&str>,
    ) -> Result<SmsDevice, AppError> {
        let now = now_ms();
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE sms_devices SET revoked_at = ? \
             WHERE device_id <> ? AND revoked_at IS NULL",
        )
        .bind(now)
        .bind(device_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO sms_devices \
             (device_id, token_hash, label, created_at, last_seen_at, revoked_at) \
             VALUES (?, ?, ?, ?, NULL, NULL) \
             ON CONFLICT(device_id) DO UPDATE SET \
               token_hash = excluded.token_hash, \
               label = COALESCE(excluded.label, sms_devices.label), \
               revoked_at = NULL",
        )
        .bind(device_id)
        .bind(token_hash.as_slice())
        .bind(label)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        // Only unclaimed commands move to the new phone. A claimed command may
        // already be in the radio on the old phone; reassigning it would send
        // the same SMS twice. It stays with the old device (whose token keeps a
        // short ack grace window) and expires normally if that phone is gone.
        sqlx::query(
            "UPDATE sms_commands SET device_id = ?, updated_at = ? \
             WHERE device_id <> ? AND status = 'pending'",
        )
        .bind(device_id)
        .bind(now)
        .bind(device_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.get_sms_device(device_id)
            .await?
            .ok_or_else(|| AppError::internal("SMS device disappeared after upsert"))
    }

    pub async fn get_sms_device(&self, device_id: &str) -> Result<Option<SmsDevice>, AppError> {
        let row = sqlx::query(
            "SELECT device_id, label, created_at, last_seen_at, revoked_at \
             FROM sms_devices WHERE device_id = ?",
        )
        .bind(device_id)
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(sms_device_from_row).transpose()
    }

    pub async fn active_sms_device(&self) -> Result<Option<SmsDevice>, AppError> {
        let row = sqlx::query(
            "SELECT device_id, label, created_at, last_seen_at, revoked_at \
             FROM sms_devices WHERE revoked_at IS NULL \
             ORDER BY created_at DESC, rowid DESC LIMIT 1",
        )
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(sms_device_from_row).transpose()
    }

    pub async fn revoke_sms_device(&self, device_id: &str) -> Result<bool, AppError> {
        let result = sqlx::query(
            "UPDATE sms_devices SET revoked_at = ? \
             WHERE device_id = ? AND revoked_at IS NULL",
        )
        .bind(now_ms())
        .bind(device_id)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn touch_sms_device(&self, device_id: &str, at_ms: i64) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE sms_devices SET last_seen_at = ? \
             WHERE device_id = ? AND revoked_at IS NULL",
        )
        .bind(at_ms)
        .bind(device_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn create_sms_command(&self, new: NewSmsCommand) -> Result<SmsCommand, AppError> {
        let now = now_ms();
        let (body, body_enc) = self.encrypt_text("sms_command.body", new.id, Some(&new.body))?;
        let body = body.unwrap_or_default();
        sqlx::query(
            "INSERT INTO sms_commands \
             (id, device_id, chat_id, message_id, client_id, \"to\", body, body_enc, \
              subscription_id, status, error, provider_id, created_at, claimed_at, \
              lease_expires_at, acked_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, NULL, NULL, NULL, ?)",
        )
        .bind(new.id.to_string())
        .bind(&new.device_id)
        .bind(new.chat_id.to_string())
        .bind(new.message_id.to_string())
        .bind(new.client_id.as_deref())
        .bind(&new.to)
        .bind(&body)
        .bind(body_enc)
        .bind(new.subscription_id)
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await?;
        self.get_sms_command(new.id)
            .await?
            .ok_or_else(|| AppError::internal("SMS command disappeared after insert"))
    }

    pub async fn get_sms_command(&self, id: Uuid) -> Result<Option<SmsCommand>, AppError> {
        let query = format!("SELECT {SMS_COMMAND_COLUMNS} FROM sms_commands WHERE id = ?");
        let row = sqlx::query(&query)
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| sms_command_from_row(self, row))
            .transpose()
    }

    /// Pending commands plus claimed ones whose lease expired. The phone polls
    /// this list, then claims each id so two senders cannot race.
    pub async fn list_sms_commands_for_device(
        &self,
        device_id: &str,
        now_ms: i64,
        limit: u32,
    ) -> Result<Vec<SmsCommand>, AppError> {
        let limit = i64::from(limit.clamp(1, 500));
        let query = format!(
            "SELECT {SMS_COMMAND_COLUMNS} FROM sms_commands \
             WHERE device_id = ? AND (status = 'pending' OR (status = 'claimed' \
               AND provider_id IS NULL \
               AND (lease_expires_at IS NULL OR lease_expires_at <= ?))) \
             ORDER BY created_at ASC, id ASC LIMIT ?"
        );
        let rows = sqlx::query(&query)
            .bind(device_id)
            .bind(now_ms)
            .bind(limit)
            .fetch_all(&self.pool)
            .await?;
        rows.iter()
            .map(|row| sms_command_from_row(self, row))
            .collect()
    }

    /// Atomically claim a pending command or one whose claim lease expired.
    /// Returns `None` when another device already holds an active claim or
    /// the command is finished.
    pub async fn claim_sms_command(
        &self,
        id: Uuid,
        device_id: &str,
        now_ms: i64,
        lease_expires_at_ms: i64,
    ) -> Result<Option<SmsCommand>, AppError> {
        let result = sqlx::query(
            "UPDATE sms_commands SET \
               status = 'claimed', claimed_at = ?, lease_expires_at = ?, \
               error = NULL, updated_at = ? \
             WHERE id = ? AND device_id = ? AND (status = 'pending' OR (status = 'claimed' \
               AND provider_id IS NULL \
               AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))",
        )
        .bind(now_ms)
        .bind(lease_expires_at_ms)
        .bind(now_ms)
        .bind(id.to_string())
        .bind(device_id)
        .bind(now_ms)
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Ok(None);
        }
        self.get_sms_command(id).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn promote_sms_command_status(
        &self,
        id: Uuid,
        device_id: &str,
        status: SmsCommandStatus,
        error: Option<&str>,
        provider_id: Option<&str>,
        now_ms: i64,
    ) -> Result<bool, AppError> {
        let result = sqlx::query(
            "UPDATE sms_commands SET \
               status = ?, \
               error = CASE WHEN ? IN ('sent', 'delivered') THEN NULL \
                            WHEN ? = 'failed' THEN ? ELSE error END, \
               provider_id = COALESCE(?, provider_id), \
               acked_at = COALESCE(acked_at, ?), \
               updated_at = ? \
             WHERE id = ? AND device_id = ? AND ( \
               (? = 'failed' AND status IN ('pending', 'claimed')) \
               OR (status = 'failed' AND ? IN ('sent', 'delivered')) \
               OR (? <> 'failed' AND status <> 'failed' AND ( \
                 CASE status \
                   WHEN 'pending' THEN 1 WHEN 'claimed' THEN 1 \
                   WHEN 'sent' THEN 2 WHEN 'delivered' THEN 3 ELSE 0 END) < ?))",
        )
        .bind(status.as_str())
        .bind(status.as_str())
        .bind(status.as_str())
        .bind(error)
        .bind(provider_id)
        .bind(now_ms)
        .bind(now_ms)
        .bind(id.to_string())
        .bind(device_id)
        .bind(status.as_str())
        .bind(status.as_str())
        .bind(status.as_str())
        .bind(status.rank())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn supersede_sms_commands_for_message(
        &self,
        message_id: Uuid,
        error: &str,
        now_ms: i64,
    ) -> Result<u64, AppError> {
        // A claimed command may already be in the radio; a retry must not
        // supersede it and send the same SMS twice. The caller checks
        // `active_sms_command_for_message` first and refuses the retry.
        let result = sqlx::query(
            "UPDATE sms_commands SET status = 'expired', error = ?, updated_at = ? \
             WHERE message_id = ? AND status = 'pending'",
        )
        .bind(error)
        .bind(now_ms)
        .bind(message_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected())
    }

    /// A claimed command for this message whose lease has not expired yet.
    pub async fn active_sms_command_for_message(
        &self,
        message_id: Uuid,
        now_ms: i64,
    ) -> Result<Option<SmsCommand>, AppError> {
        let query = format!(
            "SELECT {SMS_COMMAND_COLUMNS} FROM sms_commands \
             WHERE message_id = ? AND status = 'claimed' \
               AND (lease_expires_at IS NULL OR lease_expires_at > ?) \
             ORDER BY created_at DESC LIMIT 1"
        );
        let row = sqlx::query(&query)
            .bind(message_id.to_string())
            .bind(now_ms)
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| sms_command_from_row(self, row))
            .transpose()
    }

    /// Expire commands whose phone never claimed/sent them before the deadline.
    pub async fn expire_stale_sms_commands(
        &self,
        cutoff_ms: i64,
        now_ms: i64,
    ) -> Result<Vec<SmsCommand>, AppError> {
        let query = format!(
            "UPDATE sms_commands SET status = 'expired', error = 'SMS phone did not respond', \
             updated_at = ? WHERE status IN ('pending', 'claimed') AND created_at < ? \
             RETURNING {SMS_COMMAND_COLUMNS}"
        );
        let rows = sqlx::query(&query)
            .bind(now_ms)
            .bind(cutoff_ms)
            .fetch_all(&self.pool)
            .await?;
        rows.iter()
            .map(|row| sms_command_from_row(self, row))
            .collect()
    }

    /// Find an already-stored outgoing SMS that an imported system-provider
    /// row is echoing: same chat/body, outgoing, timestamp inside the window,
    /// and either a ppipac-sent row without a provider id or one already
    /// tagged with an `sms:` provider id.
    pub async fn reconcile_sms_outgoing(
        &self,
        chat_id: Uuid,
        body: &str,
        timestamp_ms: i64,
        window_ms: i64,
    ) -> Result<Option<Message>, AppError> {
        let start = timestamp_ms.saturating_sub(window_ms);
        let end = timestamp_ms.saturating_add(window_ms);
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.source = 'sms' \
             AND m.direction = 'outgoing' AND m.deleted_at IS NULL \
             AND m.timestamp BETWEEN ? AND ? \
             ORDER BY ABS(m.timestamp - ?) ASC, m.timestamp ASC LIMIT 64"
        );
        let rows = sqlx::query(&query)
            .bind(chat_id.to_string())
            .bind(start)
            .bind(end)
            .bind(timestamp_ms)
            .fetch_all(&self.pool)
            .await?;
        for row in &rows {
            let message = self.message_from_row(row)?;
            if message.text.as_deref() != Some(body) {
                continue;
            }
            let remote_id = self.get_remote_id(message.id).await?;
            let compatible = remote_id
                .as_deref()
                .is_none_or(|remote| remote.starts_with("sms:"));
            if compatible {
                return Ok(Some(message));
            }
        }
        Ok(None)
    }

    /// Find an already-stored incoming SMS that a second upload path is
    /// echoing: the live receiver derives `rcv:<hash>` while history import
    /// uses the provider row id, so the same text can arrive under two ids.
    /// Matching needs the exact timestamp and body, so two identical texts
    /// sent at different times are never merged.
    pub async fn reconcile_sms_incoming(
        &self,
        chat_id: Uuid,
        body: &str,
        timestamp_ms: i64,
    ) -> Result<Option<Message>, AppError> {
        let query = format!(
            "{MESSAGE_SELECT} WHERE m.chat_id = ? AND m.source = 'sms' \
             AND m.direction = 'incoming' AND m.deleted_at IS NULL \
             AND m.timestamp = ? \
             ORDER BY m.created_at ASC LIMIT 8"
        );
        let rows = sqlx::query(&query)
            .bind(chat_id.to_string())
            .bind(timestamp_ms)
            .fetch_all(&self.pool)
            .await?;
        for row in &rows {
            let message = self.message_from_row(row)?;
            if message.text.as_deref() != Some(body) {
                continue;
            }
            let remote_id = self.get_remote_id(message.id).await?;
            let compatible = remote_id
                .as_deref()
                .is_none_or(|remote| remote.starts_with("sms:") || remote.starts_with("rcv:"));
            if compatible {
                return Ok(Some(message));
            }
        }
        Ok(None)
    }

    #[cfg(test)]
    pub async fn set_sms_command_lease_for_test(
        &self,
        id: Uuid,
        lease_expires_at_ms: Option<i64>,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE sms_commands SET lease_expires_at = ? WHERE id = ?")
            .bind(lease_expires_at_ms)
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    #[cfg(test)]
    pub async fn set_sms_command_created_at_for_test(
        &self,
        id: Uuid,
        created_at_ms: i64,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE sms_commands SET created_at = ? WHERE id = ?")
            .bind(created_at_ms)
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Saved contact name whose phone/remote id matches an SMS E.164 number.
    pub async fn sms_contact_name(&self, phone: &str) -> Result<Option<String>, AppError> {
        let target = search_digits(phone);
        if target.is_empty() {
            return Ok(None);
        }
        let now = now_ms();
        if let Ok(cache) = self.sms_contact_cache.lock() {
            if let Some((at, name)) = cache.get(&target) {
                if now.saturating_sub(*at) < SMS_CONTACT_CACHE_TTL_MS {
                    return Ok(name.clone());
                }
            }
        }
        let rows = sqlx::query(
            "SELECT name, phone_number, remote_id FROM contacts \
             WHERE name IS NOT NULL AND TRIM(name) <> '' ORDER BY updated_at DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut found = None;
        for row in &rows {
            let matches = ["phone_number", "remote_id"].into_iter().any(|column| {
                row.try_get::<Option<String>, _>(column)
                    .ok()
                    .flatten()
                    .is_some_and(|value| search_digits(&value) == target)
            });
            if matches {
                let raw: Option<String> = row.try_get("name")?;
                if let Some(name) = raw.as_deref().and_then(valid_contact_name) {
                    found = Some(name);
                    break;
                }
            }
        }
        if let Ok(mut cache) = self.sms_contact_cache.lock() {
            if cache.len() >= 512 {
                cache.clear();
            }
            cache.insert(target, (now, found.clone()));
        }
        Ok(found)
    }
}

/// The ten LID ↔ PN pairs proven from the deployment snapshot
/// (`docs/LID-MERGE-PLAN.md` §1.2). Title matching is how the evidence was
/// collected, never a rule the merge may apply, so this stays an explicit
/// allow-list; anything discovered later goes through `chat_aliases`.
pub const KNOWN_LID_PAIRS: &[(&str, &str)] = &[
    ("247570538430587@lid", "420774470878@s.whatsapp.net"),
    ("28183659290703@lid", "420735232768@s.whatsapp.net"),
    ("82536487207026@lid", "420732938001@s.whatsapp.net"),
    ("60730988560527@lid", "420777604766@s.whatsapp.net"),
    ("125413296730353@lid", "420602051566@s.whatsapp.net"),
    ("171794598252683@lid", "420603808310@s.whatsapp.net"),
    ("88076978274335@lid", "420730147739@s.whatsapp.net"),
    ("193368118288582@lid", "420731686411@s.whatsapp.net"),
    ("193479770689581@lid", "420770647411@s.whatsapp.net"),
    ("781835067549@lid", "420792266256@s.whatsapp.net"),
];

/// Result of learning one LID → phone-number alias.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct LidAliasOutcome {
    /// Whether the alias row was written (or already existed).
    pub recorded: bool,
    /// The chat id that was merged away, when a merge happened.
    pub merged_chat_id: Option<Uuid>,
    /// The surviving canonical chat id, when a merge happened.
    pub canonical_chat_id: Option<Uuid>,
}

/// Outcome of a batch merge (`merge_lid_pairs`).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct LidMergeReport {
    pub merged: usize,
    pub skipped: usize,
    pub failed: Vec<String>,
}

fn is_lid_remote(remote_id: &str) -> bool {
    remote_id.ends_with("@lid") || remote_id.ends_with("@hosted.lid")
}

/// One chat row as the merge reads it.
struct MergeChat {
    id: Uuid,
    remote_id: Option<String>,
    title: String,
    kind: ChatKind,
    avatar_url: Option<String>,
    last_message_at: Option<i64>,
    unread_count: i64,
    archived: i64,
    muted: i64,
    notification_level: NotificationLevel,
    muted_until: Option<i64>,
    pinned: i64,
    labels: String,
    draft: Option<String>,
    snoozed_until: Option<i64>,
    left_at: Option<i64>,
    created_at: i64,
}

impl MergeChat {
    fn from_row(row: &sqlx::sqlite::SqliteRow) -> Result<Self, AppError> {
        let id: String = row.try_get("id")?;
        let kind: String = row.try_get("kind")?;
        Ok(Self {
            id: Uuid::parse_str(&id)
                .map_err(|error| AppError::internal(format_args!("invalid chat id: {error}")))?,
            remote_id: row.try_get("remote_id")?,
            title: row.try_get("title")?,
            kind: ChatKind::parse(&kind).ok_or_else(|| AppError::internal("invalid chat kind"))?,
            avatar_url: row.try_get("avatar_url")?,
            last_message_at: row.try_get("last_message_at")?,
            unread_count: row.try_get("unread_count")?,
            archived: row.try_get("archived")?,
            muted: row.try_get("muted")?,
            notification_level: stored_notification_level(
                row.try_get::<Option<String>, _>("notification_level")?,
                row.try_get::<i64, _>("muted")? != 0,
            ),
            muted_until: row.try_get("muted_until")?,
            pinned: row.try_get("pinned")?,
            labels: row.try_get("labels")?,
            draft: row.try_get("draft")?,
            snoozed_until: row.try_get("snoozed_until")?,
            left_at: row.try_get("left_at")?,
            created_at: row.try_get("created_at")?,
        })
    }
}

/// The mutable message state the merge unions. Everything else on the row
/// (text, media, timestamp, direction, kind) is never touched.
struct MergeMessage {
    id: Uuid,
    remote_id: Option<String>,
    client_id: Option<String>,
    sender_id: Option<String>,
    sender_name: Option<String>,
    sender_avatar: Option<String>,
    text: Option<String>,
    text_enc: i64,
    mentions: Option<String>,
    mentions_enc: i64,
    raw_metadata: Option<String>,
    raw_metadata_enc: i64,
    reply_to: Option<String>,
    thread_id: Option<String>,
    status: String,
    reactions: String,
    poll_json: Option<String>,
    poll_enc: i64,
    starred: i64,
    pinned_at: Option<i64>,
    pinned_until: Option<i64>,
    pinned_by: Option<String>,
    deleted_at: Option<i64>,
    deleted_reason: Option<String>,
    edited_at: Option<i64>,
    view_once: i64,
    viewed_at: Option<i64>,
    revealed_at: Option<i64>,
    media_id: Option<Uuid>,
    media_view_once: i64,
    media_viewed_at: Option<i64>,
    media_revealed_at: Option<i64>,
}

impl MergeMessage {
    fn from_row(row: &sqlx::sqlite::SqliteRow) -> Result<Self, AppError> {
        let id: String = row.try_get("id")?;
        let media_id: Option<String> = row.try_get("media_id")?;
        let media_id = media_id
            .map(|value| {
                Uuid::parse_str(&value)
                    .map_err(|error| AppError::internal(format_args!("invalid media id: {error}")))
            })
            .transpose()?;
        let media_view_once: Option<i64> = row.try_get("media_view_once")?;
        Ok(Self {
            id: Uuid::parse_str(&id)
                .map_err(|error| AppError::internal(format_args!("invalid message id: {error}")))?,
            remote_id: row.try_get("remote_id")?,
            client_id: row.try_get("client_id")?,
            sender_id: row.try_get("sender_id")?,
            sender_name: row.try_get("sender_name")?,
            sender_avatar: row.try_get("sender_avatar")?,
            text: row.try_get("text")?,
            text_enc: row.try_get("text_enc")?,
            mentions: row.try_get("mentions")?,
            mentions_enc: row.try_get("mentions_enc")?,
            raw_metadata: row.try_get("raw_metadata")?,
            raw_metadata_enc: row.try_get("raw_metadata_enc")?,
            reply_to: row.try_get("reply_to")?,
            thread_id: row.try_get("thread_id")?,
            status: row.try_get("status")?,
            reactions: row.try_get("reactions")?,
            poll_json: row.try_get("poll_json")?,
            poll_enc: row.try_get("poll_enc")?,
            starred: row.try_get("starred")?,
            pinned_at: row.try_get("pinned_at")?,
            pinned_until: row.try_get("pinned_until")?,
            pinned_by: row.try_get("pinned_by")?,
            deleted_at: row.try_get("deleted_at")?,
            deleted_reason: row.try_get("deleted_reason")?,
            edited_at: row.try_get("edited_at")?,
            view_once: row.try_get("view_once")?,
            viewed_at: row.try_get("viewed_at")?,
            revealed_at: row.try_get("revealed_at")?,
            media_id,
            media_view_once: media_view_once.unwrap_or(0),
            media_viewed_at: row.try_get("media_viewed_at")?,
            media_revealed_at: row.try_get("media_revealed_at")?,
        })
    }
}

async fn load_merge_chat(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    remote_id: &str,
    account: Option<&str>,
) -> Result<Option<MergeChat>, AppError> {
    let row = sqlx::query(
        "SELECT id, remote_id, title, kind, avatar_url, last_message_at, unread_count, \
         archived, muted, notification_level, muted_until, pinned, labels, draft, snoozed_until, \
         left_at, created_at \
         FROM chats WHERE remote_id = ? AND COALESCE(account_id, '') = COALESCE(?, '')",
    )
    .bind(remote_id)
    .bind(account)
    .fetch_optional(&mut **tx)
    .await?;
    row.as_ref().map(MergeChat::from_row).transpose()
}

async fn load_merge_messages(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    chat_id: Uuid,
) -> Result<Vec<MergeMessage>, AppError> {
    let rows = sqlx::query(
        "SELECT m.id, m.remote_id, m.client_id, m.sender_id, m.sender_name, m.sender_avatar, \
         m.text, m.text_enc, m.mentions, m.mentions_enc, m.raw_metadata, m.raw_metadata_enc, \
         m.reply_to, m.thread_id, m.status, m.reactions, m.poll_json, m.poll_enc, m.starred, \
         m.pinned_at, m.pinned_until, m.pinned_by, \
         m.deleted_at, m.deleted_reason, m.edited_at, m.view_once, m.viewed_at, m.revealed_at, \
         m.media_id, md.view_once AS media_view_once, \
         md.viewed_at AS media_viewed_at, md.revealed_at AS media_revealed_at \
         FROM messages m LEFT JOIN media md ON md.id = m.media_id WHERE m.chat_id = ?",
    )
    .bind(chat_id.to_string())
    .fetch_all(&mut **tx)
    .await?;
    rows.iter().map(MergeMessage::from_row).collect()
}

/// Canonical messages that have a duplicate row under the alias chat and carry
/// poll state on either side. Their per-poll locks must be held across the
/// merge transaction so a concurrent vote/update cannot be overwritten with a
/// stale snapshot.
async fn merge_duplicate_poll_ids(
    pool: &SqlitePool,
    alias_remote: &str,
    canon_remote: &str,
    account: Option<&str>,
) -> Result<Vec<Uuid>, AppError> {
    let rows = sqlx::query(
        "SELECT DISTINCT c.id AS canon_id, a.id AS alias_id \
         FROM messages c \
         JOIN chats cc ON cc.id = c.chat_id \
         JOIN messages a ON a.remote_id = c.remote_id \
         JOIN chats ac ON ac.id = a.chat_id \
         WHERE cc.remote_id = ? AND COALESCE(cc.account_id, '') = COALESCE(?, '') \
           AND ac.remote_id = ? AND COALESCE(ac.account_id, '') = COALESCE(?, '') \
           AND c.remote_id IS NOT NULL \
           AND (c.poll_json IS NOT NULL OR a.poll_json IS NOT NULL)",
    )
    .bind(canon_remote)
    .bind(account)
    .bind(alias_remote)
    .bind(account)
    .fetch_all(pool)
    .await?;
    let mut ids = Vec::with_capacity(rows.len().saturating_mul(2));
    for row in rows {
        for column in ["canon_id", "alias_id"] {
            let id: String = row.try_get(column)?;
            if let Ok(id) = Uuid::parse_str(&id) {
                ids.push(id);
            }
        }
    }
    Ok(ids)
}

/// Furthest delivery state wins: a merge must never roll ticks backwards.
fn furthest_status(canon: &str, alias: &str) -> String {
    let rank = |value: &str| DeliveryStatus::parse(value).map_or(-1, DeliveryStatus::rank);
    if rank(alias) > rank(canon) {
        alias.to_owned()
    } else {
        canon.to_owned()
    }
}

/// Union reactions by sender, keeping the newer timestamp per sender.
fn merged_reactions(canon: &str, alias: &str) -> String {
    let alias_reactions: Vec<Reaction> = serde_json::from_str(alias).unwrap_or_default();
    if alias_reactions.is_empty() {
        return canon.to_owned();
    }
    let mut all: Vec<Reaction> = serde_json::from_str(canon).unwrap_or_default();
    all.extend(alias_reactions);
    serde_json::to_string(&normalize_reactions(all)).unwrap_or_else(|_| canon.to_owned())
}

/// Set union of two labels arrays, canonical order first.
fn merge_labels(canon: &str, alias: &str) -> Result<String, AppError> {
    let mut labels: Vec<String> = serde_json::from_str(canon).unwrap_or_default();
    let other: Vec<String> = serde_json::from_str(alias).unwrap_or_default();
    for label in other {
        if !labels.contains(&label) {
            labels.push(label);
        }
    }
    serde_json::to_string(&labels)
        .map_err(|error| AppError::internal(format_args!("invalid labels: {error}")))
}

/// Later of two optional timestamps; a missing side never wins over a value.
fn max_optional(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    }
}

/// Earlier of two optional timestamps; a missing side never wins over a value.
fn min_optional(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

/// Union message pin state when a LID duplicate merges into its canonical row.
/// An active pin beats an expired one, then the newest `pinned_at` wins; a pin
/// on either copy beats no pin, and only both-null clears it.
fn merged_message_pin(
    canon: &MergeMessage,
    alias: &MergeMessage,
    now_ms: i64,
) -> (Option<i64>, Option<i64>, Option<String>) {
    let active = |message: &MergeMessage| {
        message.pinned_at.is_some() && message.pinned_until.is_none_or(|until| until > now_ms)
    };
    let chosen = match (canon.pinned_at, alias.pinned_at) {
        (None, None) => None,
        (Some(_), None) => Some(canon),
        (None, Some(_)) => Some(alias),
        (Some(_), Some(_)) => match (active(canon), active(alias)) {
            (true, false) => Some(canon),
            (false, true) => Some(alias),
            _ => {
                if alias.pinned_at > canon.pinned_at {
                    Some(alias)
                } else {
                    Some(canon)
                }
            }
        },
    };
    match chosen {
        Some(message) => (
            message.pinned_at,
            message.pinned_until,
            message.pinned_by.clone(),
        ),
        None => (None, None, None),
    }
}

fn contact_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<Contact, AppError> {
    let id: String = row.try_get("id")?;
    let remote_id: Option<String> = row.try_get("remote_id")?;
    let updated_at: i64 = row.try_get("updated_at")?;
    Ok(Contact {
        id: remote_id.unwrap_or(id),
        name: row.try_get("name")?,
        nickname: row.try_get("nickname")?,
        phone_number: row.try_get("phone_number")?,
        avatar_url: row.try_get("avatar_url")?,
        alias_ids: Vec::new(),
        updated_at: from_ms(updated_at),
    })
}

fn sms_device_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<SmsDevice, AppError> {
    let created_at: i64 = row.try_get("created_at")?;
    let last_seen_at: Option<i64> = row.try_get("last_seen_at")?;
    let revoked_at: Option<i64> = row.try_get("revoked_at")?;
    Ok(SmsDevice {
        device_id: row.try_get("device_id")?,
        label: row.try_get("label")?,
        created_at: from_ms(created_at),
        last_seen_at: last_seen_at.map(from_ms),
        revoked_at: revoked_at.map(from_ms),
    })
}

fn sms_command_from_row(
    storage: &UserStorage,
    row: &sqlx::sqlite::SqliteRow,
) -> Result<SmsCommand, AppError> {
    let id: String = row.try_get("id")?;
    let id = Uuid::parse_str(&id)
        .map_err(|error| AppError::internal(format_args!("invalid SMS command id: {error}")))?;
    let chat_id: String = row.try_get("chat_id")?;
    let chat_id = Uuid::parse_str(&chat_id)
        .map_err(|error| AppError::internal(format_args!("invalid SMS chat id: {error}")))?;
    let message_id: String = row.try_get("message_id")?;
    let message_id = Uuid::parse_str(&message_id)
        .map_err(|error| AppError::internal(format_args!("invalid SMS message id: {error}")))?;
    let status: String = row.try_get("status")?;
    let status = SmsCommandStatus::parse(&status)
        .ok_or_else(|| AppError::internal("invalid SMS command status"))?;
    let body: Option<String> = row.try_get("body")?;
    let body_enc: i64 = row.try_get("body_enc")?;
    let body = storage
        .decrypt_text("sms_command.body", id, body, body_enc)?
        .unwrap_or_default();
    let created_at: i64 = row.try_get("created_at")?;
    let claimed_at: Option<i64> = row.try_get("claimed_at")?;
    let lease_expires_at: Option<i64> = row.try_get("lease_expires_at")?;
    let acked_at: Option<i64> = row.try_get("acked_at")?;
    let updated_at: i64 = row.try_get("updated_at")?;
    Ok(SmsCommand {
        id,
        device_id: row.try_get("device_id")?,
        chat_id,
        message_id,
        client_id: row.try_get("client_id")?,
        to: row.try_get("to")?,
        body,
        subscription_id: row.try_get("subscription_id")?,
        status,
        error: row.try_get("error")?,
        provider_id: row.try_get("provider_id")?,
        created_at: from_ms(created_at),
        claimed_at: claimed_at.map(from_ms),
        lease_expires_at: lease_expires_at.map(from_ms),
        acked_at: acked_at.map(from_ms),
        updated_at: from_ms(updated_at),
    })
}

/// Parse a stored notification level. A corrupted value must not fail open to
/// `all` and silently unmute a chat the user muted; fall back to the legacy
/// `muted` flag (`muted ? none : all`) instead.
fn stored_notification_level(raw: Option<String>, muted: bool) -> NotificationLevel {
    match raw.as_deref().and_then(NotificationLevel::parse) {
        Some(level) => level,
        None => {
            tracing::warn!(
                "stored chat notification_level is invalid; falling back to the mute flag"
            );
            if muted {
                NotificationLevel::None
            } else {
                NotificationLevel::All
            }
        }
    }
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
    let notification_level = stored_notification_level(
        row.try_get::<Option<String>, _>("notification_level")?,
        muted != 0,
    );
    let muted_until: Option<i64> = row.try_get("muted_until")?;
    let pinned: i64 = row.try_get("pinned")?;
    let source: String = row.try_get("source")?;
    let source = Source::parse(&source).ok_or_else(|| AppError::internal("invalid chat source"))?;
    let account_id: Option<String> = row.try_get("account_id")?;
    let account_id = account_id
        .map(|value| {
            Uuid::parse_str(&value)
                .map_err(|error| AppError::internal(format_args!("invalid account id: {error}")))
        })
        .transpose()?;
    let labels: String = row.try_get("labels")?;
    let labels: Vec<String> = serde_json::from_str(&labels).unwrap_or_default();
    let snoozed_until: Option<i64> = row.try_get("snoozed_until")?;
    let left_at: Option<i64> = row.try_get("left_at")?;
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
        notification_level,
        muted: muted != 0,
        muted_until: muted_until.map(from_ms),
        pinned: pinned != 0,
        labels,
        draft: row.try_get("draft")?,
        snoozed_until: snoozed_until.map(from_ms),
        left_at: left_at.map(from_ms),
        source,
        account_id,
        updated_at: from_ms(updated_at),
    })
}

impl UserStorage {
    fn media_from_row(&self, row: &sqlx::sqlite::SqliteRow) -> Result<Media, AppError> {
        let id: String = row.try_get("id")?;
        let id = Uuid::parse_str(&id)
            .map_err(|error| AppError::internal(format_args!("invalid media id: {error}")))?;
        let kind: String = row.try_get("kind")?;
        let kind =
            MediaKind::parse(&kind).ok_or_else(|| AppError::internal("invalid media kind"))?;
        let size_bytes: i64 = row.try_get("size_bytes")?;
        let width: Option<i64> = row.try_get("width")?;
        let height: Option<i64> = row.try_get("height")?;
        let duration_ms: Option<i64> = row.try_get("duration_ms")?;
        let view_once: i64 = row.try_get("view_once")?;
        let viewed_at: Option<i64> = row.try_get("viewed_at")?;
        let thumbnail_available: i64 = row.try_get("thumbnail_available")?;
        let created_at: i64 = row.try_get("created_at")?;
        let expires_at: Option<i64> = row.try_get("expires_at")?;
        let revealed_at: Option<i64> = row.try_get("revealed_at")?;
        let ephemeral: i64 = row.try_get("ephemeral")?;
        let voice_note: i64 = row.try_get("voice_note")?;
        let waveform: Option<String> = row.try_get("waveform")?;
        let waveform: Option<Vec<u32>> = waveform
            .map(|value| {
                serde_json::from_str(&value)
                    .map_err(|error| AppError::internal(format_args!("invalid waveform: {error}")))
            })
            .transpose()?;
        let transcription_raw: Option<String> = row.try_get("transcription")?;
        let transcription_enc: Option<i64> = row.try_get("transcription_enc")?;
        let transcription = self.decrypt_text(
            "media.transcription",
            id,
            transcription_raw,
            transcription_enc.unwrap_or(0),
        )?;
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
            expires_at: expires_at.map(from_ms),
            revealed_at: revealed_at.map(from_ms),
            ephemeral: ephemeral != 0,
            voice_note: voice_note != 0,
            waveform,
            transcription,
            transcription_status: row.try_get("transcription_status")?,
            transcription_language: row.try_get("transcription_language")?,
            transcription_error: row.try_get("transcription_error")?,
        })
    }
}

/// Cursor for the chat media listing. Pagination follows the same order the
/// query uses: timestamp descending, then message id descending; multiple
/// links from one message keep their text order with `sub_index`.
enum ChatMediaCursor {
    Timestamp(i64),
    Composite {
        timestamp_ms: i64,
        message_id: String,
        sub_index: u32,
    },
}

impl ChatMediaCursor {
    /// True when an item sorts strictly after the cursor (i.e. on the next page).
    fn is_older(&self, timestamp_ms: i64, message_id: &str, sub_index: u32) -> bool {
        match self {
            Self::Timestamp(cursor_ms) => timestamp_ms < *cursor_ms,
            Self::Composite {
                timestamp_ms: cursor_ms,
                message_id: cursor_id,
                sub_index: cursor_sub,
            } => {
                timestamp_ms < *cursor_ms
                    || (timestamp_ms == *cursor_ms
                        && (message_id < cursor_id.as_str()
                            || (message_id == cursor_id.as_str() && sub_index > *cursor_sub)))
            }
        }
    }
}

/// One URL found in message text, with the host label shown in the Media tab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedLink {
    pub url: String,
    pub label: String,
}

/// Host of an http(s) URL: no userinfo, port, leading `www.` or trailing dot.
fn link_host(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    let host = host_port
        .strip_prefix('[')
        .and_then(|value| value.split(']').next())
        .unwrap_or_else(|| host_port.split(':').next().unwrap_or(host_port));
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    host.strip_prefix("www.").unwrap_or(&host).to_owned()
}

/// Extract unique http(s) URLs from text in order, trimming trailing
/// punctuation (and a wrapping `>`) exactly like the mobile helper does.
pub fn extract_links(text: &str) -> Vec<ExtractedLink> {
    let lower = text.to_ascii_lowercase();
    let length = text.len();
    let mut links = Vec::new();
    let mut seen = HashSet::new();
    let mut index = 0usize;
    while index < length {
        let rest = &lower[index..];
        let scheme_len = if rest.starts_with("https://") {
            8
        } else if rest.starts_with("http://") {
            7
        } else {
            0
        };
        if scheme_len > 0 {
            let mut end = index;
            while end < length {
                let ch = text[end..].chars().next().unwrap_or('\0');
                if ch.is_whitespace() || ch == '<' {
                    break;
                }
                end += ch.len_utf8();
            }
            let mut raw_end = end;
            while raw_end > index {
                let last = text[..raw_end].chars().next_back().unwrap_or('\0');
                if matches!(last, '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '>') {
                    raw_end -= last.len_utf8();
                } else {
                    break;
                }
            }
            let url = &text[index..raw_end];
            let label = link_host(url);
            if !label.is_empty() && seen.insert(url.to_owned()) {
                links.push(ExtractedLink {
                    url: url.to_owned(),
                    label,
                });
            }
            index = if end > index {
                end
            } else {
                index + ch_len(text, index)
            };
            continue;
        }
        index += ch_len(text, index);
    }
    links
}

fn ch_len(text: &str, index: usize) -> usize {
    text[index..]
        .chars()
        .next()
        .map_or(1, |ch| ch.len_utf8().max(1))
}

/// Map a message and its media row onto the Media tab item kind.
fn classify_chat_media(
    message_kind: MessageKind,
    media_kind: Option<MediaKind>,
    mime_type: Option<&str>,
) -> Option<ChatMediaItemKind> {
    if matches!(message_kind, MessageKind::Sticker)
        || matches!(media_kind, Some(MediaKind::Sticker))
    {
        return Some(ChatMediaItemKind::Sticker);
    }
    if matches!(message_kind, MessageKind::Video) || matches!(media_kind, Some(MediaKind::Video)) {
        return Some(ChatMediaItemKind::Video);
    }
    let mime = mime_type.unwrap_or_default().to_ascii_lowercase();
    if matches!(message_kind, MessageKind::Audio | MessageKind::Voice)
        || matches!(media_kind, Some(MediaKind::Audio))
        || mime.starts_with("audio/")
    {
        return Some(ChatMediaItemKind::Audio);
    }
    if matches!(message_kind, MessageKind::Document)
        || matches!(media_kind, Some(MediaKind::Document))
    {
        return Some(ChatMediaItemKind::File);
    }
    if matches!(message_kind, MessageKind::Image)
        || matches!(media_kind, Some(MediaKind::Image))
        || mime.starts_with("image/")
    {
        return Some(ChatMediaItemKind::Photo);
    }
    None
}

fn hide_deleted_content(message: &mut Message) {
    if message.deleted {
        message.text = None;
        message.media = None;
    }
}

/// Build one reply preview from a stored target row. Deleted/hidden targets
/// expose only their id/timestamp; view-once targets expose a neutral label
/// and no media metadata; ordinary targets get a bounded text snippet and
/// media dimensions/MIME (never bytes).
fn reply_preview_from_target(target: &Message, hidden: bool) -> MessageReplyPreview {
    if target.deleted || hidden {
        return MessageReplyPreview {
            id: Some(target.id),
            direction: None,
            sender_id: None,
            sender_name: None,
            kind: None,
            text: None,
            media: None,
            deleted: true,
            created_at: Some(target.timestamp),
            private_reply: false,
            source_chat_id: None,
            source_chat_title: None,
            source_sender_id: None,
            source_sender_name: None,
            source_message_id: None,
            source_remote_id: None,
            source_kind: None,
            source_text_snapshot: None,
            source_media_kind: None,
            source_view_once: false,
            source_deleted: true,
        };
    }
    let text = if target.view_once {
        Some(view_once_reply_label(Some(target.kind)).to_owned())
    } else {
        target.text.as_deref().and_then(reply_text_snippet)
    };
    let media = if target.view_once {
        None
    } else {
        target.media.as_ref().map(|media| MessageReplyMedia {
            kind: media.kind,
            mime_type: Some(media.mime_type.clone()),
            width: media.width,
            height: media.height,
        })
    };
    let sender_id = {
        let sender = target.sender_id.trim();
        (!sender.is_empty()).then(|| sender.to_owned())
    };
    MessageReplyPreview {
        id: Some(target.id),
        direction: Some(target.direction),
        sender_id,
        sender_name: target.sender_name.clone(),
        kind: Some(target.kind),
        text,
        media,
        deleted: false,
        created_at: Some(target.timestamp),
        private_reply: false,
        source_chat_id: None,
        source_chat_title: None,
        source_sender_id: None,
        source_sender_name: None,
        source_message_id: None,
        source_remote_id: None,
        source_kind: None,
        source_text_snapshot: None,
        source_media_kind: None,
        source_view_once: false,
        source_deleted: false,
    }
}

fn quoted_snapshot_from_metadata(raw_metadata: Option<&Value>) -> Option<QuotedMessageSnapshot> {
    let raw = raw_metadata?;
    let snapshot_value = raw.get(QUOTED_SNAPSHOT_METADATA_KEY)?;
    serde_json::from_value(snapshot_value.clone()).ok()
}

fn bounded_snapshot_string(value: Option<&String>, max: usize) -> Option<String> {
    let trimmed = value?.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(max).collect())
}

/// Copy the server-written private-reply source fields onto a hydrated preview.
/// `redacted` forces view-once/deleted source text to stay hidden.
fn enrich_private_reply_preview(
    preview: &mut MessageReplyPreview,
    snapshot: &QuotedMessageSnapshot,
    redacted: bool,
) {
    if snapshot.private_reply != Some(true) {
        return;
    }
    preview.private_reply = true;
    preview.source_chat_id = snapshot.source_chat_id;
    preview.source_chat_title = bounded_snapshot_string(snapshot.source_chat_title.as_ref(), 200);
    preview.source_sender_id = bounded_snapshot_string(snapshot.source_sender_id.as_ref(), 256)
        .or_else(|| bounded_snapshot_string(snapshot.sender_remote_id.as_ref(), 256));
    preview.source_sender_name = bounded_snapshot_string(snapshot.source_sender_name.as_ref(), 200)
        .or_else(|| bounded_snapshot_string(snapshot.sender_name.as_ref(), 200));
    preview.source_message_id = snapshot
        .source_message_id
        .or(preview.source_message_id)
        .or(preview.id);
    preview.source_remote_id = bounded_snapshot_string(snapshot.source_remote_id.as_ref(), 256)
        .or_else(|| bounded_snapshot_string(snapshot.remote_id.as_ref(), 256));
    preview.source_kind = snapshot.source_kind.or(snapshot.kind);
    preview.source_media_kind = if redacted {
        None
    } else {
        snapshot.source_media_kind.or(snapshot.media_kind)
    };
    preview.source_view_once =
        snapshot.source_view_once == Some(true) || snapshot.view_once == Some(true);
    preview.source_deleted =
        snapshot.source_deleted == Some(true) || snapshot.deleted == Some(true) || preview.deleted;
    if !redacted {
        preview.source_text_snapshot = snapshot
            .source_text_snapshot
            .as_deref()
            .and_then(reply_text_snippet);
    }
}

/// Build a reply preview from `raw_metadata.quoted_snapshot`, used when the
/// target row was never stored (older than imported history, or removed before
/// this vault saw it). Applies the same redaction rules as stored targets.
fn reply_preview_from_snapshot(raw_metadata: Option<&Value>) -> Option<MessageReplyPreview> {
    let snapshot = quoted_snapshot_from_metadata(raw_metadata)?;
    let clean = |value: &Option<String>, max: usize| -> Option<String> {
        let trimmed = value.as_deref()?.trim();
        if trimmed.is_empty() {
            return None;
        }
        Some(trimmed.chars().take(max).collect())
    };
    let deleted = snapshot.deleted.unwrap_or(false);
    let view_once = snapshot.view_once.unwrap_or(false);
    let kind = snapshot.kind;
    let private_reply = snapshot.private_reply == Some(true);
    if deleted {
        let mut preview = MessageReplyPreview {
            id: None,
            direction: None,
            sender_id: None,
            sender_name: None,
            kind: None,
            text: None,
            media: None,
            deleted: true,
            created_at: None,
            private_reply: false,
            source_chat_id: None,
            source_chat_title: None,
            source_sender_id: None,
            source_sender_name: None,
            source_message_id: None,
            source_remote_id: None,
            source_kind: None,
            source_text_snapshot: None,
            source_media_kind: None,
            source_view_once: false,
            source_deleted: false,
        };
        if private_reply {
            enrich_private_reply_preview(&mut preview, &snapshot, true);
            preview.id = preview.source_message_id;
        }
        return Some(preview);
    }
    let text = if view_once {
        Some(view_once_reply_label(kind).to_owned())
    } else {
        snapshot
            .text_snippet
            .as_deref()
            .and_then(reply_text_snippet)
    };
    let media = if view_once {
        None
    } else {
        snapshot.media_kind.map(|media_kind| MessageReplyMedia {
            kind: media_kind,
            mime_type: clean(&snapshot.media_mime_type, 128),
            width: None,
            height: None,
        })
    };
    let sender_id = clean(&snapshot.sender_remote_id, 256);
    let sender_name = clean(&snapshot.sender_name, 200);
    if text.is_none()
        && media.is_none()
        && sender_id.is_none()
        && sender_name.is_none()
        && kind.is_none()
        && !private_reply
    {
        return None;
    }
    let mut preview = MessageReplyPreview {
        id: None,
        direction: None,
        sender_id,
        sender_name,
        kind,
        text,
        media,
        deleted: false,
        created_at: None,
        private_reply: false,
        source_chat_id: None,
        source_chat_title: None,
        source_sender_id: None,
        source_sender_name: None,
        source_message_id: None,
        source_remote_id: None,
        source_kind: None,
        source_text_snapshot: None,
        source_media_kind: None,
        source_view_once: false,
        source_deleted: false,
    };
    if private_reply {
        enrich_private_reply_preview(&mut preview, &snapshot, view_once);
        preview.id = preview.source_message_id;
    }
    Some(preview)
}

/// Read the EXIF/container orientation of encoded image bytes without decoding
/// pixels. Missing metadata or formats without orientation map to
/// [`image::metadata::Orientation::NoTransforms`].
pub(crate) fn read_image_orientation(bytes: &[u8]) -> Option<image::metadata::Orientation> {
    use image::ImageDecoder as _;

    let reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    reader
        .into_decoder()
        .ok()
        .and_then(|mut decoder| decoder.orientation().ok())
}

/// Decode encoded image bytes and apply their EXIF orientation before callers
/// resize, re-encode, or store the result. `image` 0.25 decodes raw pixels and
/// does not auto-orient, so skipping this rotates portrait photos.
pub(crate) fn decode_image_oriented(
    bytes: &[u8],
    limits: image::Limits,
) -> Option<image::DynamicImage> {
    let orientation =
        read_image_orientation(bytes).unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    reader.limits(limits);
    let mut image = reader.decode().ok()?;
    image.apply_orientation(orientation);
    Some(image)
}

/// Encoded dimensions with EXIF orientation applied (90/270-degree rotations
/// swap width and height) without decoding the pixel buffer.
pub(crate) fn image_oriented_dimensions(bytes: &[u8], limits: image::Limits) -> Option<(u32, u32)> {
    use image::ImageDecoder as _;

    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let (width, height) = decoder.dimensions();
    let swaps = matches!(
        orientation,
        image::metadata::Orientation::Rotate90
            | image::metadata::Orientation::Rotate270
            | image::metadata::Orientation::Rotate90FlipH
            | image::metadata::Orientation::Rotate270FlipH
    );
    Some(if swaps {
        (height, width)
    } else {
        (width, height)
    })
}

/// Decode an image (honoring EXIF orientation) and re-encode a JPEG thumbnail
/// that fits within [`THUMBNAIL_MAX_EDGE`] on both axes. SVG and non-images are
/// skipped.
fn generate_thumbnail(mime_type: &str, bytes: &[u8]) -> Option<Vec<u8>> {
    use image::ImageEncoder as _;

    if !mime_type.to_ascii_lowercase().starts_with("image/")
        || mime_type.eq_ignore_ascii_case("image/svg+xml")
    {
        return None;
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(64 * 1024 * 1024);
    let image = decode_image_oriented(bytes, limits)?;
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

/// Extract one poster frame from a video with `ffmpeg` and re-encode it as a
/// bounded JPEG. Returns `None` when ffmpeg is missing or the file cannot be
/// decoded; a video without a poster keeps working, it just shows a file card.
///
/// The bytes are written to a private temp file because MP4 indexes sometimes
/// sit at the end of the file, which `pipe:0` cannot seek. The file is removed
/// on every path, including the timeouts.
fn generate_video_poster(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.is_empty() {
        return None;
    }
    let dir = std::env::temp_dir();
    let stem = format!("ppipac-poster-{}", Uuid::new_v4());
    let input = dir.join(format!("{stem}.src"));
    let output = dir.join(format!("{stem}.jpg"));
    std::fs::write(&input, bytes).ok()?;

    // Try one second in (skips black lead-ins); fall back to the first frame
    // for clips shorter than that.
    let mut poster = None;
    for seek in ["1", "0"] {
        let status = match std::process::Command::new("ffmpeg")
            .args(["-v", "error", "-nostdin", "-ss", seek, "-i"])
            .arg(&input)
            .args([
                "-frames:v",
                "1",
                "-vf",
                "scale=512:512:force_original_aspect_ratio=decrease",
                "-f",
                "image2",
                "-c:v",
                "mjpeg",
                "-q:v",
                "4",
                "-y",
            ])
            .arg(&output)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
        {
            Ok(status) => status,
            Err(_) => break,
        };
        if !status.success() {
            continue;
        }
        let Ok(frame) = std::fs::read(&output) else {
            continue;
        };
        // A JPEG starts with FFD8; anything else is not a usable poster.
        if frame.len() > 2 && frame[..2] == [0xff, 0xd8] {
            poster = Some(frame);
            break;
        }
    }

    let _ = std::fs::remove_file(&input);
    let _ = std::fs::remove_file(&output);
    poster
}

pub fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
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

/// Settings key recording the one-time legacy placeholder backfill and generic
/// system-message cleanup. Bumped to v2 so databases that already ran the old
/// rewrite-only pass still run the new cleanup for `Chat updated.` rows.
pub const LEGACY_PLACEHOLDER_MIGRATION_KEY: &str = "migration_legacy_placeholders_v2";

/// Bridge-generated generic system text with no content beyond the app's own
/// placeholder copy. The optional trailing punctuation and casing cover older
/// bridge builds that emitted `"Chat updated"`, `"Chat updated!"`, etc.
fn is_generic_chat_updated_text(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    let stem = trimmed
        .trim_end_matches(|ch: char| matches!(ch, '.' | '!' | '?' | '…' | ',' | ';' | ':' | '。'));
    stem.trim_end().eq_ignore_ascii_case("chat updated")
}

/// True for generic, content-free placeholder text emitted by old/current
/// bridge builds (`Chat updated.`, raw `[xma_* message]` placeholders, …).
/// Meaningful labels such as `Shared a reel` deliberately return false.
pub fn is_generic_system_placeholder(text: &str) -> bool {
    let trimmed = text.trim();
    is_generic_chat_updated_text(trimmed) || legacy_placeholder_label(trimmed).is_some()
}

/// Whether a message should be dropped at ingest / removed during cleanup:
/// only `kind=system` rows carrying a generic placeholder text qualify.
pub fn is_droppable_system_message(kind: MessageKind, text: Option<&str>) -> bool {
    kind == MessageKind::System && text.is_some_and(is_generic_system_placeholder)
}

/// Map an old bridge placeholder (`[xma_clip message]`, …) to the readable
/// label the current Instagram bridge emits. Anything that is not a lowercase
/// `[<type> message]` placeholder stays untouched and returns `None`.
fn legacy_placeholder_label(text: &str) -> Option<&'static str> {
    let inner = text.strip_prefix('[')?.strip_suffix(" message]")?;
    if inner.is_empty()
        || !inner
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
    {
        return None;
    }
    Some(match inner {
        "xma_clip" => "Shared a reel",
        "xma_media_share" => "Shared a post",
        "xma_reel_share" | "xma_story_share" => "Shared a story",
        "xma_reel_mention" => "Mentioned in a story",
        "xma_profile" => "Shared a profile",
        "xma_link" => "Shared a link",
        "generic_xma" => "Shared an attachment",
        _ => "Sent an attachment",
    })
}

async fn open_messages_pool(path: &Path) -> Result<SqlitePool, AppError> {
    let is_new = !path.exists();
    #[cfg(test)]
    test_hooks::note_open(path);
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
    if is_new {
        // Archives older than this may be all that is left of a lost database.
        sqlx::query("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)")
            .bind(DB_CREATED_AT)
            .bind(now_ms().to_string())
            .execute(&pool)
            .await?;
    }
    for statement in MESSAGES_INDEXES.iter().chain(MESSAGES_TRIGGERS) {
        sqlx::query(statement).execute(&pool).await?;
    }
    harden_sqlite_permissions(path);
    Ok(pool)
}

/// Add columns introduced by later releases. The fresh schema in
/// [`MESSAGES_SCHEMA`] already has them; existing databases need `ALTER TABLE`.
async fn migrate_messages_schema(pool: &SqlitePool) -> Result<(), AppError> {
    // Chats: multi-bridge source/account and product state.
    for (name, definition) in [
        ("source", "TEXT NOT NULL DEFAULT 'whatsapp'"),
        ("account_id", "TEXT"),
        ("pinned", "INTEGER NOT NULL DEFAULT 0"),
        ("labels", "TEXT NOT NULL DEFAULT '[]'"),
        ("draft", "TEXT"),
        ("snoozed_until", "INTEGER"),
        // Per-chat notification level (`all`|`mentions`|`none`), default all.
        ("notification_level", "TEXT NOT NULL DEFAULT 'all'"),
        // The network's mute deadline. `muted` stays the ppipac-side flag so a
        // sync from the phone can never overwrite a mute set here.
        ("muted_until", "INTEGER"),
        // Left group tombstone; hidden from every list and `/sync`.
        ("left_at", "INTEGER"),
        // A user-renamed chat title must survive contact/network repairs.
        // Legacy rows default to 0 and are repaired once on open (policy: old
        // custom titles are indistinguishable from cached push names).
        ("title_custom", "INTEGER NOT NULL DEFAULT 0"),
        // Meta peer pk stored while awaiting the first send that creates the
        // real network thread (Instagram needs_send). Cleared implicitly once
        // the chat has any message.
        ("needs_send", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        ensure_column(pool, "chats", name, definition).await?;
    }

    // Backfill legacy rows: a stored mute flag or an active network mute
    // deadline means `none`. Idempotent: only rows still on the default `all`
    // are touched, so a local `mentions` choice is never overwritten.
    sqlx::query(
        "UPDATE chats SET notification_level = 'none' \
         WHERE notification_level = 'all' \
           AND (muted != 0 OR (muted_until IS NOT NULL AND muted_until > ?))",
    )
    .bind(now_ms())
    .execute(pool)
    .await?;

    // Messages: sync column, polls, threads, source/account, reveal/star.
    for (name, definition) in [
        ("updated_at", "INTEGER NOT NULL DEFAULT 0"),
        ("poll_json", "TEXT"),
        ("poll_enc", "INTEGER NOT NULL DEFAULT 0"),
        ("thread_id", "TEXT"),
        ("source", "TEXT NOT NULL DEFAULT 'whatsapp'"),
        ("account_id", "TEXT"),
        ("revealed_at", "INTEGER"),
        ("starred", "INTEGER NOT NULL DEFAULT 0"),
        // Names the server resolved for `@` mentions at ingest.
        ("mentions", "TEXT"),
        ("mentions_enc", "INTEGER NOT NULL DEFAULT 0"),
        // A tombstone hidden for this user only; see `mark_hidden`.
        ("hidden_at", "INTEGER"),
        // The sender's profile photo URL when the bridge reported one.
        ("sender_avatar", "TEXT"),
        // Client-generated idempotency key, echoed so the sender reconciles
        // its optimistic bubble with the saved row and the WS echo.
        ("client_id", "TEXT"),
        // The network id; pre-SMS databases predate it and the explicit
        // (chat_id, remote_id) index needs the column to exist.
        ("remote_id", "TEXT"),
        // WhatsApp-style pinned message timestamps/actor (epoch ms).
        ("pinned_at", "INTEGER"),
        ("pinned_until", "INTEGER"),
        ("pinned_by", "TEXT"),
        // Server-only: some event said that the content is meant to vanish,
        // even if the row was first stored without that knowledge.
        ("no_cloud_backup", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        ensure_column(pool, "messages", name, definition).await?;
    }

    // SMS commands store their body encrypted at rest in encrypted mode.
    ensure_column(
        pool,
        "sms_commands",
        "body_enc",
        "INTEGER NOT NULL DEFAULT 0",
    )
    .await?;

    // Contacts: optional user-set nickname, preserved across sync upserts, and
    // source-tagged names so a push update never overwrites a saved name.
    for (name, definition) in [
        ("nickname", "TEXT"),
        ("name_source", "TEXT"),
        ("saved_name", "TEXT"),
        ("verified_name", "TEXT"),
        ("notify_name", "TEXT"),
    ] {
        ensure_column(pool, "contacts", name, definition).await?;
    }

    // Media: ephemeral/view-once and voice metadata.
    for (name, definition) in [
        ("expires_at", "INTEGER"),
        ("revealed_at", "INTEGER"),
        ("ephemeral", "INTEGER NOT NULL DEFAULT 0"),
        ("voice_note", "INTEGER NOT NULL DEFAULT 0"),
        ("waveform", "TEXT"),
        ("transcription", "TEXT"),
        ("transcription_status", "TEXT"),
        ("transcription_enc", "INTEGER NOT NULL DEFAULT 0"),
        ("transcription_language", "TEXT"),
        ("transcription_error", "TEXT"),
        // Server-only: a copy of content that was meant to vanish. It is an
        // ordinary file here, but must not reach a cloud backup.
        ("no_cloud_backup", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        ensure_column(pool, "media", name, definition).await?;
    }

    sqlx::query(
        "UPDATE messages \
         SET updated_at = COALESCE(edited_at, deleted_at, timestamp, created_at) \
         WHERE updated_at = 0",
    )
    .execute(pool)
    .await?;

    migrate_chats_uniqueness(pool).await?;
    Ok(())
}

/// Older databases declared `chats.remote_id UNIQUE` globally. Rebuild the
/// table so uniqueness is `(account_id, remote_id)` instead. Two concurrent
/// accounts may legitimately share a remote id.
async fn migrate_chats_uniqueness(pool: &SqlitePool) -> Result<(), AppError> {
    let schema: Option<String> =
        sqlx::query_scalar("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chats'")
            .fetch_optional(pool)
            .await?;
    let Some(schema) = schema else {
        return Ok(());
    };
    if !schema.contains("remote_id TEXT UNIQUE") {
        return Ok(());
    }

    let mut conn = pool.acquire().await?;
    sqlx::query("PRAGMA foreign_keys = OFF")
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "CREATE TABLE chats_scoped (
            id TEXT PRIMARY KEY,
            remote_id TEXT,
            title TEXT NOT NULL,
            kind TEXT NOT NULL,
            avatar_url TEXT,
            last_message_at INTEGER,
            unread_count INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            muted INTEGER NOT NULL DEFAULT 0,
            notification_level TEXT NOT NULL DEFAULT 'all',
            muted_until INTEGER,
            source TEXT NOT NULL DEFAULT 'whatsapp',
            account_id TEXT,
            pinned INTEGER NOT NULL DEFAULT 0,
            labels TEXT NOT NULL DEFAULT '[]',
            draft TEXT,
            snoozed_until INTEGER,
            left_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )",
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "INSERT INTO chats_scoped \
         (id, remote_id, title, kind, avatar_url, last_message_at, unread_count, archived, \
          muted, notification_level, muted_until, source, account_id, pinned, labels, draft, \
          snoozed_until, left_at, created_at, updated_at) \
         SELECT id, remote_id, title, kind, avatar_url, last_message_at, unread_count, archived, \
          muted, notification_level, muted_until, source, account_id, pinned, labels, draft, \
          snoozed_until, left_at, created_at, updated_at \
         FROM chats",
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query("DROP TABLE chats").execute(&mut *conn).await?;
    sqlx::query("ALTER TABLE chats_scoped RENAME TO chats")
        .execute(&mut *conn)
        .await?;
    sqlx::query("PRAGMA foreign_keys = ON")
        .execute(&mut *conn)
        .await?;
    Ok(())
}

pub(crate) async fn ensure_column(
    pool: &SqlitePool,
    table: &str,
    name: &str,
    definition: &str,
) -> Result<(), AppError> {
    let columns = sqlx::query(&format!("PRAGMA table_info({table})"))
        .fetch_all(pool)
        .await?;
    let exists = columns.iter().any(|row| {
        row.try_get::<String, _>("name")
            .is_ok_and(|column| column == name)
    });
    if !exists {
        add_column(pool, table, name, definition).await?;
    }
    Ok(())
}

/// Add one column, treating "already there" as success.
///
/// [`ensure_column`] reads `PRAGMA table_info` and then alters, so two openers
/// of the same file can both see the column missing. The per-user open lock
/// prevents that inside one process; a second process (or a direct
/// `open_messages_pool` call) can still lose the race, and losing it means the
/// column is present, which is exactly the goal. Every other error is fatal.
async fn add_column(
    pool: &SqlitePool,
    table: &str,
    name: &str,
    definition: &str,
) -> Result<(), AppError> {
    match sqlx::query(&format!(
        "ALTER TABLE {table} ADD COLUMN {name} {definition}"
    ))
    .execute(pool)
    .await
    {
        Ok(_) => Ok(()),
        Err(error) if is_duplicate_column(&error) => Ok(()),
        Err(error) => Err(error.into()),
    }
}

/// SQLite's `ALTER TABLE ... ADD COLUMN` on an existing column fails with
/// `duplicate column name: <name>`. That specific failure is a completed
/// migration, not an error.
fn is_duplicate_column(error: &sqlx::Error) -> bool {
    matches!(
        error,
        sqlx::Error::Database(database) if database.message().contains("duplicate column name")
    )
}

fn verify_key_against_vault(
    paths: &UserPaths,
    username: &str,
    key: &UserKey,
) -> Result<(), AppError> {
    let vault = read_vault(paths)?;
    let Vault::Encrypted { verifier_b64, .. } = vault;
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

/// Validate a ballot against a stored poll and return its deduplicated option
/// ids. Shared by `validate_vote` (before the network cast) and `vote_poll`
/// (before the local write) so both agree on what is allowed.
fn validate_ballot(
    poll: &Poll,
    option_ids: &[String],
    native_vote_supported: bool,
) -> Result<Vec<String>, AppError> {
    if poll.closed || poll.is_expired(crate::models::now()) {
        return Err(AppError::poll_closed("poll is closed"));
    }
    if poll.native && !native_vote_supported {
        return Err(AppError::unsupported_capability(
            "this source does not allow bot voting on native polls",
        ));
    }
    let mut unique = Vec::new();
    for option_id in option_ids {
        if !unique.contains(option_id) {
            unique.push(option_id.clone());
        }
    }
    if !poll.multiple && unique.len() > 1 {
        return Err(AppError::bad_request("this poll accepts a single option"));
    }
    for option_id in &unique {
        if !poll.options.iter().any(|option| &option.id == option_id) {
            return Err(AppError::bad_request("unknown option id"));
        }
    }
    Ok(unique)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sender_avatar_keys_stay_inside_the_avatar_directory() {
        let key = UserPaths::sender_avatar_key("../etc/pa:sswd@lid").expect("key");
        assert!(!key.contains('/'));
        assert!(!key.contains('\\'));
        assert!(key.contains("_lid"));
        assert_eq!(UserPaths::sender_avatar_key(""), None);
        assert_ne!(
            UserPaths::sender_avatar_key("1@lid"),
            UserPaths::sender_avatar_key("2@lid")
        );
    }

    #[tokio::test]
    async fn message_remote_id_lookup_uses_its_index() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let rows = sqlx::query(
            "EXPLAIN QUERY PLAN SELECT id FROM messages WHERE chat_id = ? AND remote_id = ?",
        )
        .bind("chat-id")
        .bind("sms:1")
        .fetch_all(&storage.pool)
        .await
        .expect("query plan");
        let detail = rows
            .iter()
            .filter_map(|row| row.try_get::<String, _>("detail").ok())
            .collect::<Vec<_>>()
            .join("\n");
        // Fresh databases also carry the UNIQUE(chat_id, remote_id) autoindex;
        // the explicit partial index is the safety net for older files. Either
        // way the lookup must be an index search on both columns, not a scan.
        assert!(
            detail.contains("SEARCH messages USING")
                && detail.contains("chat_id=?")
                && detail.contains("remote_id=?"),
            "the remote-id lookup must not scan the chat: {detail}"
        );
        let indexes = sqlx::query("PRAGMA index_list(messages)")
            .fetch_all(&storage.pool)
            .await
            .expect("index list");
        assert!(
            indexes.iter().any(|row| row
                .try_get::<String, _>("name")
                .is_ok_and(|name| name == "idx_messages_chat_remote_id")),
            "the explicit remote-id index must exist"
        );
    }

    #[tokio::test]
    async fn avatar_negative_markers_expire_by_kind_and_clear_on_reconnect() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-avatar-ttl", "Avatar").await;
        let chat_marker = storage
            .paths
            .avatar_missing_file(&chat.id.to_string())
            .expect("marker path");

        storage.mark_avatar_missing(chat.id, AvatarMissKind::Transient);
        assert!(storage.avatar_known_missing(chat.id));
        let old_transient =
            SystemTime::now() - Duration::from_secs(AVATAR_TRANSIENT_MISS_TTL.as_secs() + 5);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&chat_marker)
            .expect("open marker")
            .set_modified(old_transient)
            .expect("backdate marker");
        assert!(
            !storage.avatar_known_missing(chat.id),
            "a transient miss must expire after the short TTL"
        );

        // An explicit bridge "no avatar" stays cached past the transient TTL,
        // but still expires on the longer window.
        storage.mark_avatar_missing(chat.id, AvatarMissKind::NoAvatar);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&chat_marker)
            .expect("open marker")
            .set_modified(old_transient)
            .expect("backdate marker");
        assert!(
            storage.avatar_known_missing(chat.id),
            "explicit no-avatar outlives the transient TTL"
        );
        let old_no_avatar =
            SystemTime::now() - Duration::from_secs(AVATAR_NO_AVATAR_MISS_TTL.as_secs() + 5);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&chat_marker)
            .expect("open marker")
            .set_modified(old_no_avatar)
            .expect("backdate marker");
        assert!(!storage.avatar_known_missing(chat.id));

        // Reconnect clears both chat and sender markers in one sweep.
        storage.mark_avatar_missing(chat.id, AvatarMissKind::Transient);
        storage.mark_sender_avatar_missing("7", AvatarMissKind::NoAvatar);
        assert!(storage.avatar_known_missing(chat.id));
        assert!(storage.sender_avatar_known_missing("7"));
        assert_eq!(storage.clear_all_avatar_missing(), 2);
        assert!(!storage.avatar_known_missing(chat.id));
        assert!(!storage.sender_avatar_known_missing("7"));
    }

    #[tokio::test]
    async fn avatar_url_compare_and_swap_rejects_stale_resolver_writes() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-avatar-url-cas", "Avatar").await;
        storage
            .set_chat_avatar_url(chat.id, Some("https://cdn.example/old.jpg"))
            .await
            .expect("seed url");

        // A resolver that loaded the old URL cannot overwrite a newer event URL.
        storage
            .set_chat_avatar_url(chat.id, Some("https://cdn.example/new-event.jpg"))
            .await
            .expect("event url");
        assert!(!storage
            .set_chat_avatar_url_if(
                chat.id,
                Some("https://cdn.example/old.jpg"),
                Some("https://cdn.example/stale.jpg"),
            )
            .await
            .expect("stale cas"));
        let row = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(
            row.avatar_url.as_deref(),
            Some("https://cdn.example/new-event.jpg")
        );

        // Matching the current value (including NULL) succeeds.
        assert!(storage
            .set_chat_avatar_url_if(chat.id, Some("https://cdn.example/new-event.jpg"), None,)
            .await
            .expect("clear cas"));
        let row = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert!(row.avatar_url.is_none());
        assert!(storage
            .set_chat_avatar_url_if(chat.id, None, Some("https://cdn.example/new.jpg"))
            .await
            .expect("set cas"));
        let row = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(
            row.avatar_url.as_deref(),
            Some("https://cdn.example/new.jpg")
        );
    }

    #[test]
    fn bridge_placeholders_do_not_erase_known_names() {
        let group = "120363041208266147@g.us";
        assert_eq!(
            preserve_known_title("", Some("Wien"), Some(group), ChatKind::Group),
            "Wien"
        );
        assert_eq!(
            preserve_known_title(
                "+120363041208266147",
                Some("Wien"),
                Some(group),
                ChatKind::Group
            ),
            "Wien"
        );
        assert_eq!(
            preserve_known_title(
                "+420777123456",
                Some("Alice"),
                Some("420777123456@s.whatsapp.net"),
                ChatKind::Direct
            ),
            "Alice"
        );
        // A real rename still wins.
        assert_eq!(
            preserve_known_title(
                "Alicia",
                Some("Alice"),
                Some("a@s.whatsapp.net"),
                ChatKind::Direct
            ),
            "Alicia"
        );
        // A chat that only had its JID may take the first real title.
        assert_eq!(
            preserve_known_title("Wien", Some(group), Some(group), ChatKind::Group),
            "Wien"
        );
        // An emoji-only group subject must survive a phone-number fallback.
        assert_eq!(
            preserve_known_title(
                "+120363041208266147",
                Some("🏋️"),
                Some(group),
                ChatKind::Group
            ),
            "🏋️"
        );
        // Emoji-only direct titles and participants are valid names too.
        assert_eq!(
            preserve_known_title("Unknown", Some("🥔"), Some("47404666609"), ChatKind::Direct),
            "🥔"
        );
        assert_eq!(
            preserve_known_title("🌸", Some("🥔"), Some("47404666609"), ChatKind::Direct),
            "🌸"
        );
    }

    #[test]
    fn legacy_duplicate_reactions_keep_the_newest_per_sender() {
        let reaction = |sender: &str, emoji: &str, timestamp: &str| Reaction {
            sender_id: sender.to_owned(),
            emoji: emoji.to_owned(),
            timestamp: timestamp.to_owned(),
        };
        let kept = normalize_reactions(vec![
            reaction("me", "👍", "2026-12-01T10:00:00.000Z"),
            reaction("me", "🔥", "2026-12-01T10:01:00.000Z"),
            reaction("you", "🎉", "2026-12-01T10:02:00.000Z"),
            reaction("me", "❤️", "2026-12-01T09:00:00.000Z"),
        ]);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[0].emoji, "🔥");
        assert_eq!(kept[1].sender_id, "you");
    }

    #[test]
    fn tiny_png_gets_a_jpeg_thumbnail() {
        let png = crate::crypto::b64_decode(
            "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP4y8BAEiJN9aiGUQ1DSgMAfsz9ATa/hGgAAAAASUVORK5CYII=",
        )
        .expect("png base64");
        let thumbnail = generate_thumbnail("image/png", &png).expect("thumbnail");
        assert_eq!(&thumbnail[..3], &[0xff, 0xd8, 0xff], "jpeg magic");
    }

    #[test]
    fn video_gets_a_jpeg_poster() {
        let dir = tempfile::tempdir().expect("tempdir");
        let clip = dir.path().join("clip.mp4");
        let status = std::process::Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x240:rate=10",
                "-t",
                "1",
                "-pix_fmt",
                "yuv420p",
                "-c:v",
                "mpeg4",
                "-y",
            ])
            .arg(&clip)
            .status();
        // ffmpeg is optional (the Docker image ships it, a dev box may not).
        if !matches!(status, Ok(status) if status.success()) {
            return;
        }
        let bytes = std::fs::read(&clip).expect("clip");
        let poster = generate_video_poster(&bytes).expect("poster");
        assert_eq!(&poster[..2], &[0xff, 0xd8], "jpeg magic");
        // A corrupt file is not fatal: videos simply fall back to a file card.
        assert!(generate_video_poster(b"not a video").is_none());
    }

    #[test]
    fn legacy_placeholder_labels_match_bridge_xma_types() {
        assert_eq!(
            legacy_placeholder_label("[xma_clip message]"),
            Some("Shared a reel")
        );
        assert_eq!(
            legacy_placeholder_label("[xma_media_share message]"),
            Some("Shared a post")
        );
        assert_eq!(
            legacy_placeholder_label("[xma_reel_share message]"),
            Some("Shared a story")
        );
        assert_eq!(
            legacy_placeholder_label("[xma_story_share message]"),
            Some("Shared a story")
        );
        assert_eq!(
            legacy_placeholder_label("[xma_reel_mention message]"),
            Some("Mentioned in a story")
        );
        assert_eq!(
            legacy_placeholder_label("[xma_profile message]"),
            Some("Shared a profile")
        );
        assert_eq!(
            legacy_placeholder_label("[xma_link message]"),
            Some("Shared a link")
        );
        assert_eq!(
            legacy_placeholder_label("[generic_xma message]"),
            Some("Shared an attachment")
        );
        assert_eq!(
            legacy_placeholder_label("[raven_media message]"),
            Some("Sent an attachment")
        );
        // Generic placeholders are removable; ordinary system notices and
        // malformed brackets are not placeholders.
        assert!(is_generic_system_placeholder("Chat updated."));
        assert!(is_generic_system_placeholder("Chat updated"));
        assert!(is_generic_system_placeholder("  cHaT uPdAtEd!  "));
        assert!(is_generic_system_placeholder("Chat updated…"));
        assert!(is_generic_system_placeholder("[xma_clip message]"));
        assert!(!is_generic_system_placeholder("Alice joined the group"));
        assert!(!is_generic_system_placeholder("Shared a reel"));
        assert!(is_droppable_system_message(
            MessageKind::System,
            Some("Chat updated.")
        ));
        assert!(!is_droppable_system_message(
            MessageKind::Text,
            Some("Chat updated.")
        ));
        assert!(!is_droppable_system_message(
            MessageKind::System,
            Some("Alice joined the group")
        ));
        assert_eq!(legacy_placeholder_label("Chat updated."), None);
        assert_eq!(legacy_placeholder_label("[xma_clip message] extra"), None);
        assert_eq!(legacy_placeholder_label("[XMA_CLIP message]"), None);
        assert_eq!(legacy_placeholder_label("[xma-clip message]"), None);
        assert_eq!(legacy_placeholder_label("[ message]"), None);
    }

    use crate::crypto;
    use crate::models::{now, NewChat, NewContact, NewMedia, NewMessage, PollOption, UserRole};
    use chrono::TimeZone;

    fn test_user(mode: StorageMode, username: &str) -> User {
        User {
            id: Uuid::new_v4(),
            username: username.to_owned(),
            display_name: None,
            storage_mode: mode,
            role: UserRole::User,
            created_at: now(),
        }
    }

    async fn test_storage() -> (tempfile::TempDir, StorageManager, User, Arc<UserStorage>) {
        let (dir, manager, user, _key, storage) = encrypted_storage().await;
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
                kek_source: None,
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
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat")
    }

    fn new_message(chat_id: Uuid, text: &str, timestamp_ms: i64) -> NewMessage {
        NewMessage {
            client_id: None,
            id: None,
            chat_id,
            remote_id: Some(format!("remote-{timestamp_ms}")),
            sender_id: Some("alice".to_owned()),
            sender_name: Some("Alice".to_owned()),
            sender_avatar: None,
            direction: Direction::Incoming,
            kind: MessageKind::Text,
            text: Some(text.to_owned()),
            media_id: None,
            timestamp: chrono::Utc.timestamp_millis_opt(timestamp_ms).unwrap(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Delivered,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
        }
    }

    #[tokio::test]
    async fn scan_search_offset_counts_matches_not_raw_rows() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-search", "Search").await;
        // Non-matching rows sit between matches: an SQL OFFSET over raw rows
        // would repeat matches across pages.
        let texts = [
            "budget one",
            "lunch plans",
            "budget two",
            "standup notes",
            "budget three",
            "weekend",
        ];
        for (index, text) in texts.iter().enumerate() {
            let timestamp = 1_000 + i64::try_from(index).unwrap() * 1_000;
            storage
                .insert_message(new_message(chat.id, text, timestamp))
                .await
                .expect("message");
        }

        let filters = crate::search::SearchFilters::default();
        let first = storage
            .search_messages_filtered("BUDGET", &filters, 2, 0, false)
            .await
            .expect("page one");
        let second = storage
            .search_messages_filtered("BUDGET", &filters, 2, 2, false)
            .await
            .expect("page two");
        assert_eq!(first.len(), 2, "{first:?}");
        assert_eq!(second.len(), 1, "{second:?}");
        assert_eq!(first[0].text.as_deref(), Some("budget three"));
        assert_eq!(first[1].text.as_deref(), Some("budget two"));
        assert_eq!(second[0].text.as_deref(), Some("budget one"));
        assert!(first
            .iter()
            .all(|message| second.iter().all(|other| other.id != message.id)));
    }

    #[tokio::test]
    async fn plain_chat_and_message_pagination() {
        let (_dir, _manager, _user, storage) = test_storage().await;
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
            .list_messages(chat.id, None, 2, false, None)
            .await
            .expect("page");
        assert!(first_page.has_more);
        assert_eq!(first_page.messages.len(), 2);
        assert_eq!(first_page.messages[0].text.as_deref(), Some("three"));
        assert_eq!(first_page.messages[1].text.as_deref(), Some("two"));
        let cursor = first_page.next_cursor.expect("cursor");

        let second_page = storage
            .list_messages(chat.id, Some(cursor), 2, false, None)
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
    async fn concurrent_upsert_chat_for_the_same_remote_id_returns_one_chat() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let account_id = Uuid::new_v4();
        let remote_id = "race-chat@s.whatsapp.net";
        let new_chat = || NewChat {
            id: None,
            remote_id: Some(remote_id.to_owned()),
            title: "Race".to_owned(),
            kind: ChatKind::Direct,
            avatar_url: None,
            source: Source::Whatsapp,
            account_id: Some(account_id),
        };

        // Both tasks pass the SELECT before either INSERTs, exactly the window
        // the unique index on (account_id, remote_id) used to turn into 409.
        test_hooks::arm_chat_upsert(remote_id);
        let (first, second) = tokio::join!(
            storage.upsert_chat(new_chat()),
            storage.upsert_chat(new_chat()),
        );
        test_hooks::disarm_chat_upsert();

        let first = first.expect("first upsert");
        let second = second.expect("second upsert");
        assert_eq!(first.id, second.id, "both callers must share the winner");
        assert_eq!(first.remote_id.as_deref(), Some(remote_id));
        let rows: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM chats WHERE remote_id = ? AND account_id = ?")
                .bind(remote_id)
                .bind(account_id.to_string())
                .fetch_one(&storage.pool)
                .await
                .expect("count");
        assert_eq!(rows, 1);
    }

    #[tokio::test]
    async fn concurrent_duplicate_message_insert_is_idempotent() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "race-chat-messages", "Race").await;
        let mut message = new_message(chat.id, "hello", 1_000);
        message.remote_id = Some("race-message".to_owned());

        let (first, second) = tokio::join!(
            storage.insert_message(message.clone()),
            storage.insert_message(message.clone()),
        );

        let first = first.expect("first insert");
        let second = second.expect("second insert");
        assert_eq!(first.id, second.id, "the loser must return the winner");
        assert_eq!(first.text.as_deref(), Some("hello"));
        let rows: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id = ? AND remote_id = ?")
                .bind(chat.id.to_string())
                .bind("race-message")
                .fetch_one(&storage.pool)
                .await
                .expect("count");
        assert_eq!(rows, 1);
    }

    #[tokio::test]
    async fn mark_read_if_unread_never_clears_a_newer_unread() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "cas@s.whatsapp.net", "CAS").await;
        storage.increment_unread(chat.id).await.expect("unread");
        // A message lands after the bridge snapshot was read: the counter is
        // now 2, and the snapshot that observed 1 must lose the swap.
        storage.increment_unread(chat.id).await.expect("unread");
        let chat = storage
            .mark_read_if_unread(chat.id, 1)
            .await
            .expect("stale read");
        assert_eq!(chat.unread_count, 2);
        // A snapshot that observed the current value does clear it.
        let chat = storage
            .mark_read_if_unread(chat.id, 2)
            .await
            .expect("fresh read");
        assert_eq!(chat.unread_count, 0);
    }

    #[tokio::test]
    async fn mark_all_read_clears_every_chat_or_only_the_filtered_source() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let wa = make_chat(&storage, "wa@s.whatsapp.net", "WA").await;
        let tg = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("tg-1".to_owned()),
                title: "TG".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: None,
            })
            .await
            .expect("telegram chat");
        for chat in [&wa, &tg] {
            storage.increment_unread(chat.id).await.expect("unread");
        }

        let cleared = storage
            .mark_all_read(Some(Source::Whatsapp))
            .await
            .expect("filtered");
        assert_eq!(cleared.len(), 1);
        assert_eq!(cleared[0].id, wa.id);
        assert_eq!(cleared[0].unread_count, 0);
        let tg_now = storage.get_chat(tg.id).await.expect("chat").expect("some");
        assert_eq!(tg_now.unread_count, 1);

        let cleared = storage.mark_all_read(None).await.expect("everything");
        assert_eq!(cleared.len(), 1);
        assert_eq!(cleared[0].id, tg.id);
        let tg_now = storage.get_chat(tg.id).await.expect("chat").expect("some");
        assert_eq!(tg_now.unread_count, 0);
        // Nothing unread left, so a second sweep is a no-op.
        let cleared = storage.mark_all_read(None).await.expect("empty");
        assert_eq!(cleared, Vec::<Chat>::new());
    }

    #[tokio::test]
    async fn set_remote_id_resolves_the_send_echo_race_in_both_orders() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-race", "Race").await;

        // Order one: the sender's own update lands before the echo.
        let pending = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: None,
                direction: Direction::Outgoing,
                status: DeliveryStatus::Pending,
                ..new_message(chat.id, "hello", 1_000)
            })
            .await
            .expect("pending");
        let owner = storage
            .set_remote_id(pending.id, "wa-order-one")
            .await
            .expect("attach");
        assert_eq!(owner, pending.id);
        assert_eq!(
            storage
                .get_remote_id(pending.id)
                .await
                .expect("id")
                .as_deref(),
            Some("wa-order-one")
        );

        // Order two: the bridge echo already committed under the same id.
        let echo = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-order-two".to_owned()),
                direction: Direction::Outgoing,
                status: DeliveryStatus::Sent,
                ..new_message(chat.id, "echo", 2_000)
            })
            .await
            .expect("echo");
        let placeholder = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: None,
                direction: Direction::Outgoing,
                status: DeliveryStatus::Pending,
                ..new_message(chat.id, "pending copy", 3_000)
            })
            .await
            .expect("placeholder");
        let owner = storage
            .set_remote_id(placeholder.id, "wa-order-two")
            .await
            .expect("conflict resolved");
        assert_eq!(owner, echo.id, "the row that already owns the id wins");
        assert!(
            storage
                .get_message(placeholder.id)
                .await
                .expect("lookup")
                .is_none(),
            "the duplicate placeholder must be dropped, not left behind"
        );
        assert_eq!(
            storage.get_remote_id(echo.id).await.expect("id").as_deref(),
            Some("wa-order-two")
        );
        let rows = storage
            .list_messages(chat.id, None, 10, false, None)
            .await
            .expect("rows");
        assert_eq!(
            rows.messages.len(),
            2,
            "one row per network message: {:?}",
            rows.messages
        );

        // A row that already owns a different id is never reassigned.
        let first = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-first".to_owned()),
                direction: Direction::Outgoing,
                status: DeliveryStatus::Sent,
                ..new_message(chat.id, "first", 4_000)
            })
            .await
            .expect("first");
        assert_eq!(
            storage
                .set_remote_id(first.id, "wa-other")
                .await
                .expect("kept"),
            first.id
        );
        assert_eq!(
            storage
                .get_remote_id(first.id)
                .await
                .expect("id")
                .as_deref(),
            Some("wa-first")
        );
    }

    #[tokio::test]
    async fn set_remote_id_copies_placeholder_identity_and_media_to_echo_owner() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-echo-copy", "Echo Copy").await;
        let media = storage
            .insert_media(
                NewMedia {
                    id: None,
                    kind: MediaKind::Image,
                    mime_type: "image/png".to_owned(),
                    file_name: Some("photo.png".to_owned()),
                    width: None,
                    height: None,
                    duration_ms: None,
                    view_once: false,
                    ephemeral: false,
                    expires_at: None,
                    voice_note: false,
                    waveform: None,
                    transcription: None,
                    transcription_status: None,
                },
                b"photo",
            )
            .await
            .expect("media");
        let echo = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-owner".to_owned()),
                direction: Direction::Outgoing,
                status: DeliveryStatus::Sent,
                text: None,
                media_id: None,
                raw_metadata: Some(serde_json::json!({
                    "source": "baileys",
                    "content_type": "imageMessage",
                })),
                ..new_message(chat.id, "", 1_000)
            })
            .await
            .expect("echo");
        let placeholder = storage
            .insert_message(NewMessage {
                client_id: Some("client-key".to_owned()),
                remote_id: None,
                direction: Direction::Outgoing,
                status: DeliveryStatus::Pending,
                kind: MessageKind::Image,
                text: Some("caption".to_owned()),
                media_id: Some(media.id),
                raw_metadata: Some(serde_json::json!({
                    "media_group_id": "group-1",
                    "media_group_role": "media",
                    "send_error": {"code": "unconfirmed", "message": "x", "at": "now"},
                })),
                ..new_message(chat.id, "", 2_000)
            })
            .await
            .expect("placeholder");
        let owner = storage
            .set_remote_id(placeholder.id, "wa-owner")
            .await
            .expect("merge");
        assert_eq!(owner, echo.id);
        assert!(storage
            .get_message(placeholder.id)
            .await
            .expect("lookup")
            .is_none());
        let merged = storage
            .get_message(echo.id)
            .await
            .expect("read")
            .expect("owner");
        assert_eq!(merged.client_id.as_deref(), Some("client-key"));
        assert_eq!(merged.text.as_deref(), Some("caption"));
        assert_eq!(merged.media.as_ref().map(|media| media.id), Some(media.id));
        let metadata = merged.raw_metadata.expect("metadata");
        assert_eq!(metadata["media_group_id"], "group-1");
        assert_eq!(metadata["media_group_role"], "media");
        assert_eq!(metadata["source"], "baileys");
        assert!(metadata.get("send_error").is_none());
    }

    #[tokio::test]
    async fn claim_failed_retry_reconciles_dispatched_rows_instead_of_resending() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-claim", "Claim").await;
        let dispatched = storage
            .insert_message(NewMessage {
                client_id: Some("c-done".to_owned()),
                remote_id: Some("wa-done".to_owned()),
                direction: Direction::Outgoing,
                status: DeliveryStatus::Failed,
                raw_metadata: Some(serde_json::json!({
                    "send_error": {"code": "unconfirmed", "message": "x", "at": "now"},
                })),
                ..new_message(chat.id, "sent", 1_000)
            })
            .await
            .expect("dispatched");
        assert!(!storage
            .claim_failed_retry(dispatched.id)
            .await
            .expect("claim"));
        let reconciled = storage
            .get_message(dispatched.id)
            .await
            .expect("read")
            .expect("row");
        assert_eq!(reconciled.status, DeliveryStatus::Sent);
        assert!(reconciled
            .raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("send_error"))
            .is_none());
        assert_eq!(
            storage
                .get_remote_id(dispatched.id)
                .await
                .expect("remote")
                .as_deref(),
            Some("wa-done")
        );

        let unsent = storage
            .insert_message(NewMessage {
                client_id: Some("c-retry".to_owned()),
                remote_id: None,
                direction: Direction::Outgoing,
                status: DeliveryStatus::Failed,
                ..new_message(chat.id, "not sent", 2_000)
            })
            .await
            .expect("unsent");
        assert!(storage
            .claim_failed_retry(unsent.id)
            .await
            .expect("claim unsent"));
        assert_eq!(
            storage
                .get_message(unsent.id)
                .await
                .expect("read")
                .expect("row")
                .status,
            DeliveryStatus::Pending
        );
    }

    /// A rejection overrides an optimistic tick (even `read`), but a later
    /// acknowledgement from a resend recovers it. Built from a fine-grained
    /// receipt: WhatsApp rejected this device's send, so the sender's own echo
    /// must not keep the message green.
    #[tokio::test]
    async fn failed_receipt_overrides_optimistic_ticks_and_recovers() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-failed", "Failed").await;

        for (index, optimistic) in [
            DeliveryStatus::Pending,
            DeliveryStatus::Sent,
            DeliveryStatus::Delivered,
            DeliveryStatus::Read,
        ]
        .into_iter()
        .enumerate()
        {
            let message = storage
                .insert_message(NewMessage {
                    client_id: None,
                    direction: Direction::Outgoing,
                    status: optimistic,
                    ..new_message(chat.id, optimistic.as_str(), 1_000 + index as i64)
                })
                .await
                .expect("message");
            assert!(
                storage
                    .promote_status(message.id, DeliveryStatus::Failed)
                    .await
                    .expect("failed"),
                "{optimistic:?} must accept a rejection"
            );
            assert_eq!(
                storage
                    .get_message(message.id)
                    .await
                    .expect("read")
                    .expect("stored")
                    .status,
                DeliveryStatus::Failed
            );
        }

        let message = storage
            .insert_message(NewMessage {
                client_id: None,
                direction: Direction::Outgoing,
                status: DeliveryStatus::Read,
                ..new_message(chat.id, "rejected", 2_000)
            })
            .await
            .expect("message");
        assert!(storage
            .promote_status(message.id, DeliveryStatus::Failed)
            .await
            .expect("failed"));
        // A duplicate rejection is a no-op.
        assert!(!storage
            .promote_status(message.id, DeliveryStatus::Failed)
            .await
            .expect("again"));
        // A stale `pending` echo does not hide "Not sent" — only a real ack does.
        assert!(!storage
            .promote_status(message.id, DeliveryStatus::Pending)
            .await
            .expect("pending"));
        assert_eq!(
            storage
                .get_message(message.id)
                .await
                .expect("read")
                .expect("stored")
                .status,
            DeliveryStatus::Failed
        );

        // A resend's acknowledgement recovers the message, then moves normally.
        assert!(storage
            .promote_status(message.id, DeliveryStatus::Delivered)
            .await
            .expect("recovered"));
        assert!(storage
            .promote_status(message.id, DeliveryStatus::Read)
            .await
            .expect("read"));
        assert!(!storage
            .promote_status(message.id, DeliveryStatus::Delivered)
            .await
            .expect("late delivered"));
        assert_eq!(
            storage
                .get_message(message.id)
                .await
                .expect("read")
                .expect("stored")
                .status,
            DeliveryStatus::Read
        );
    }

    /// A reader row is keyed by (message, reader): a replayed receipt updates
    /// it, `read_at` never moves back, and a nameless replay keeps the name.
    #[tokio::test]
    async fn message_readers_are_idempotent_and_forward_only() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("120363@g.us".to_owned()),
                title: "Readers".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let message = storage
            .insert_message(NewMessage {
                client_id: None,
                direction: Direction::Outgoing,
                status: DeliveryStatus::Read,
                ..new_message(chat.id, "seen", 1_000)
            })
            .await
            .expect("message");
        let at = |ms: i64| chrono::Utc.timestamp_millis_opt(ms).unwrap();

        storage
            .record_message_reads(
                message.id,
                &[
                    MessageRead {
                        remote_id: "111@s.whatsapp.net".to_owned(),
                        name: Some("Ina".to_owned()),
                        read_at: at(2_000),
                    },
                    MessageRead {
                        remote_id: "222@lid".to_owned(),
                        name: None,
                        read_at: at(1_500),
                    },
                ],
            )
            .await
            .expect("readers");

        // Replay: the first reader is older (ignored) and nameless (keeps the
        // name); the second is newer and now resolved.
        storage
            .record_message_reads(
                message.id,
                &[
                    MessageRead {
                        remote_id: "111@s.whatsapp.net".to_owned(),
                        name: None,
                        read_at: at(1_000),
                    },
                    MessageRead {
                        remote_id: "222@lid".to_owned(),
                        name: Some("Adam".to_owned()),
                        read_at: at(2_500),
                    },
                ],
            )
            .await
            .expect("replay");

        let stored = storage
            .get_message(message.id)
            .await
            .expect("read")
            .expect("stored");
        assert_eq!(
            stored.reads,
            vec![
                MessageRead {
                    remote_id: "111@s.whatsapp.net".to_owned(),
                    name: Some("Ina".to_owned()),
                    read_at: at(2_000),
                },
                MessageRead {
                    remote_id: "222@lid".to_owned(),
                    name: Some("Adam".to_owned()),
                    read_at: at(2_500),
                },
            ]
        );

        // The same receipt twice changes nothing.
        storage
            .record_message_reads(message.id, &stored.reads)
            .await
            .expect("duplicate");
        let again = storage
            .get_message(message.id)
            .await
            .expect("read")
            .expect("stored");
        assert_eq!(again.reads, stored.reads);
    }

    #[tokio::test]
    async fn migrates_legacy_instagram_placeholders_once_with_encrypted_storage() {
        let (_dir, _manager, _user, _key, storage) = encrypted_storage().await;
        let chat = make_chat(&storage, "ig-chat", "Instagram").await;
        let insert = |text: &'static str, kind, timestamp| {
            let storage = Arc::clone(&storage);
            let chat_id = chat.id;
            async move {
                storage
                    .insert_message(NewMessage {
                        client_id: None,
                        kind,
                        source: Source::Instagram,
                        ..new_message(chat_id, text, timestamp)
                    })
                    .await
                    .expect("message")
            }
        };
        let clip = insert("[xma_clip message]", MessageKind::System, 1_000).await;
        let story = insert("[xma_story_share message]", MessageKind::System, 2_000).await;
        let generic = insert("[generic_xma message]", MessageKind::System, 3_000).await;
        let other = insert("[raven_media message]", MessageKind::System, 4_000).await;
        let notice = insert("Chat updated.", MessageKind::System, 5_000).await;
        let plain = insert("[not a placeholder]", MessageKind::Text, 6_000).await;

        // Opening the fresh database already recorded an empty migration pass;
        // clear the marker so the backfill sees the legacy rows below.
        sqlx::query("DELETE FROM settings WHERE key = ?")
            .bind(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .execute(storage.pool())
            .await
            .expect("clear marker");

        let rewritten = storage
            .migrate_legacy_placeholders()
            .await
            .expect("migrate");
        assert_eq!(rewritten, 4);

        for (id, expected) in [
            (clip.id, "Shared a reel"),
            (story.id, "Shared a story"),
            (generic.id, "Shared an attachment"),
            (other.id, "Sent an attachment"),
        ] {
            let message = storage
                .get_message(id)
                .await
                .expect("read")
                .expect("stored");
            assert_eq!(message.text.as_deref(), Some(expected));
            assert_eq!(message.kind, MessageKind::Text);
        }
        // The recipient's text stayed encrypted at rest with a fresh ciphertext.
        let (stored_text, stored_enc): (String, i64) =
            sqlx::query_as("SELECT text, text_enc FROM messages WHERE id = ?")
                .bind(clip.id.to_string())
                .fetch_one(storage.pool())
                .await
                .expect("raw row");
        assert_eq!(stored_enc, 1);
        assert_ne!(stored_text, "Shared a reel");

        // The generic placeholder row is deleted; genuine system notices and
        // ordinary text are untouched.
        assert!(
            storage
                .get_message(notice.id)
                .await
                .expect("read")
                .is_none(),
            "generic Chat updated system row must be removed"
        );
        let plain = storage
            .get_message(plain.id)
            .await
            .expect("read")
            .expect("stored");
        assert_eq!(plain.text.as_deref(), Some("[not a placeholder]"));

        let summary = storage
            .get_setting(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .await
            .expect("summary")
            .expect("marker");
        let summary: serde_json::Value = serde_json::from_str(&summary).expect("json");
        assert_eq!(summary["rewritten"], 4);
        assert_eq!(summary["deleted"], 1);
        assert_eq!(summary["counts"]["[xma_clip message]"], 1);
        assert_eq!(summary["labels"]["[xma_clip message]"], "Shared a reel");

        // A second pass is a no-op.
        assert_eq!(
            storage
                .migrate_legacy_placeholders()
                .await
                .expect("second pass"),
            0
        );
        let clip_again = storage
            .get_message(clip.id)
            .await
            .expect("read")
            .expect("stored");
        assert_eq!(clip_again.text.as_deref(), Some("Shared a reel"));
    }

    #[tokio::test]
    async fn cleans_generic_system_messages_and_repairs_chat_state_once() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "cleanup-chat", "Cleanup").await;
        let insert = |text: &'static str, kind, timestamp_ms| {
            let storage = Arc::clone(&storage);
            let chat_id = chat.id;
            async move {
                storage
                    .insert_message(NewMessage {
                        kind,
                        text: Some(text.to_owned()),
                        timestamp: chrono::Utc.timestamp_millis_opt(timestamp_ms).unwrap(),
                        ..new_message(chat_id, text, timestamp_ms)
                    })
                    .await
                    .expect("message")
            }
        };
        let hello = insert("hello", MessageKind::Text, 1_000).await;
        let joined = insert("Alice joined the group", MessageKind::System, 1_500).await;
        let user_text = insert("Chat updated.", MessageKind::Text, 2_000).await;
        let generic = insert("Chat updated.", MessageKind::System, 3_000).await;
        let generic_spaced = insert("  chat updated  ", MessageKind::System, 4_000).await;
        let generic_bang = insert("CHAT UPDATED!", MessageKind::System, 5_000).await;
        let generic_ellipsis = insert("Chat updated…", MessageKind::System, 6_000).await;
        let reply = storage
            .insert_message(NewMessage {
                remote_id: Some("reply-to-placeholder".to_owned()),
                reply_to: Some(generic.id),
                direction: Direction::Outgoing,
                timestamp: chrono::Utc.timestamp_millis_opt(2_500).unwrap(),
                ..new_message(chat.id, "reply", 2_500)
            })
            .await
            .expect("reply");

        // Simulate an existing database that already ran the old v1 rewrite
        // pass: only the old marker exists, so v2 must still clean up.
        sqlx::query("DELETE FROM settings WHERE key = ?")
            .bind(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .execute(storage.pool())
            .await
            .expect("clear marker");
        sqlx::query("INSERT OR REPLACE INTO settings (key, value) VALUES (?, '{}')")
            .bind("migration_legacy_placeholders_v1")
            .execute(storage.pool())
            .await
            .expect("old marker");
        sqlx::query("UPDATE chats SET unread_count = 4 WHERE id = ?")
            .bind(chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("unread setup");

        assert_eq!(
            storage
                .migrate_legacy_placeholders()
                .await
                .expect("migrate"),
            0
        );
        for id in [
            generic.id,
            generic_spaced.id,
            generic_bang.id,
            generic_ellipsis.id,
        ] {
            assert!(
                storage.get_message(id).await.expect("read").is_none(),
                "generic system row {id} must be deleted"
            );
        }
        for id in [hello.id, joined.id, user_text.id, reply.id] {
            assert!(
                storage.get_message(id).await.expect("read").is_some(),
                "meaningful row {id} must survive"
            );
        }
        let joined = storage
            .get_message(joined.id)
            .await
            .expect("read")
            .expect("system");
        assert_eq!(joined.kind, MessageKind::System);
        assert_eq!(joined.text.as_deref(), Some("Alice joined the group"));
        let reply = storage
            .get_message(reply.id)
            .await
            .expect("read")
            .expect("reply");
        assert_eq!(reply.reply_to, None, "dangling reply reference cleared");
        let chat_after = storage
            .get_chat(chat.id)
            .await
            .expect("chat")
            .expect("chat row");
        assert_eq!(chat_after.last_message_at, Some(from_ms(2_500)));
        assert_eq!(chat_after.unread_count, 0);
        let summary = storage
            .get_setting(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .await
            .expect("summary")
            .expect("marker");
        let summary: serde_json::Value = serde_json::from_str(&summary).expect("json");
        assert_eq!(summary["deleted"], 4);

        // Second pass (even after clearing the marker) is a no-op.
        sqlx::query("DELETE FROM settings WHERE key = ?")
            .bind(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .execute(storage.pool())
            .await
            .expect("clear marker");
        assert_eq!(
            storage
                .migrate_legacy_placeholders()
                .await
                .expect("second pass"),
            0
        );
        let summary = storage
            .get_setting(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .await
            .expect("summary")
            .expect("marker");
        let summary: serde_json::Value = serde_json::from_str(&summary).expect("json");
        assert_eq!(summary["deleted"], 0);
    }

    #[tokio::test]
    async fn encrypted_vault_open_cleans_generic_system_messages() {
        let (_dir, manager, user, key, storage) = encrypted_storage().await;
        let chat = make_chat(&storage, "ig-clean", "Lezeni").await;
        let meaningful = storage
            .insert_message(NewMessage {
                kind: MessageKind::System,
                source: Source::Instagram,
                ..new_message(chat.id, "Alice joined the group", 1_000)
            })
            .await
            .expect("meaningful");
        // Make the generic row the chat's newest message so removing it forces
        // last_message_at to fall back to the meaningful row.
        let generic = storage
            .insert_message(NewMessage {
                kind: MessageKind::System,
                source: Source::Instagram,
                ..new_message(chat.id, "Chat updated.", 9_000)
            })
            .await
            .expect("generic");
        sqlx::query("UPDATE chats SET unread_count = 1 WHERE id = ?")
            .bind(chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("unread setup");
        sqlx::query("DELETE FROM settings WHERE key = ?")
            .bind(LEGACY_PLACEHOLDER_MIGRATION_KEY)
            .execute(storage.pool())
            .await
            .expect("clear marker");

        drop(storage);
        manager.invalidate(user.id).await;
        let reopened = manager.open(&user, Some(key)).await.expect("reopen");

        assert!(reopened
            .get_message(generic.id)
            .await
            .expect("read")
            .is_none());
        let raw: Option<String> = sqlx::query_scalar("SELECT text FROM messages WHERE id = ?")
            .bind(generic.id.to_string())
            .fetch_optional(reopened.pool())
            .await
            .expect("raw row");
        assert!(raw.is_none(), "encrypted generic ciphertext deleted");
        let stored = reopened
            .get_message(meaningful.id)
            .await
            .expect("read")
            .expect("stored");
        assert_eq!(stored.kind, MessageKind::System);
        assert_eq!(stored.text.as_deref(), Some("Alice joined the group"));
        let chat = reopened
            .get_chat(chat.id)
            .await
            .expect("chat")
            .expect("chat row");
        assert_eq!(chat.last_message_at, Some(from_ms(1_000)));
        assert_eq!(chat.unread_count, 0);
        assert_eq!(
            reopened
                .migrate_legacy_placeholders()
                .await
                .expect("idempotent"),
            0
        );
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

        let rule = storage
            .create_rule(RuleDraft {
                name: "Secret rule".to_owned(),
                enabled: true,
                position: None,
                conditions: serde_json::json!({"all": [
                    {"field": "text", "op": "contains", "value": secret}
                ]}),
                actions: serde_json::json!({"actions": [
                    {"type": "add_label", "label": "secret-label"}
                ]}),
            })
            .await
            .expect("rule");
        assert_eq!(
            rule.conditions["all"][0]["value"].as_str(),
            Some(secret),
            "decrypted rule round-trips"
        );
        let stored_conditions: String =
            sqlx::query_scalar("SELECT conditions FROM rules WHERE id = ?")
                .bind(rule.id.to_string())
                .fetch_one(storage.pool())
                .await
                .expect("rule conditions");
        assert!(!stored_conditions.contains(secret));
        let stored_actions: String = sqlx::query_scalar("SELECT actions FROM rules WHERE id = ?")
            .bind(rule.id.to_string())
            .fetch_one(storage.pool())
            .await
            .expect("rule actions");
        assert!(!stored_actions.contains("secret-label"));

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
                    ephemeral: false,
                    expires_at: None,
                    voice_note: false,
                    waveform: None,
                    transcription: None,
                    transcription_status: None,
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
    async fn transcriptions_are_encrypted_at_rest_and_legacy_plaintext_migrates() {
        let (_dir, _manager, _user, _key, storage) = encrypted_storage().await;
        let chat = make_chat(&storage, "jid-transcript", "Voice").await;
        let secret = "tajný přepis hlasové zprávy";
        let media = storage
            .insert_media(
                NewMedia {
                    id: None,
                    kind: MediaKind::Audio,
                    mime_type: "audio/ogg".to_owned(),
                    file_name: Some("voice.ogg".to_owned()),
                    width: None,
                    height: None,
                    duration_ms: Some(1_500),
                    view_once: false,
                    ephemeral: false,
                    expires_at: None,
                    voice_note: true,
                    waveform: None,
                    transcription: Some(secret.to_owned()),
                    transcription_status: Some("ready".to_owned()),
                },
                b"voice-bytes",
            )
            .await
            .expect("media");
        let row: (Option<String>, i64) =
            sqlx::query_as("SELECT transcription, transcription_enc FROM media WHERE id = ?")
                .bind(media.id.to_string())
                .fetch_one(storage.pool())
                .await
                .expect("raw transcript row");
        assert_eq!(row.1, 1);
        let stored = row.0.expect("ciphertext");
        assert_ne!(stored, secret);
        assert!(!stored.contains(secret));

        let loaded = storage
            .get_media(media.id)
            .await
            .expect("get")
            .expect("media");
        assert_eq!(loaded.transcription.as_deref(), Some(secret));
        assert_eq!(loaded.transcription_status.as_deref(), Some("ready"));

        let mut linked = new_message(chat.id, "voice", 1_000);
        linked.kind = MessageKind::Voice;
        linked.media_id = Some(media.id);
        let linked = storage.insert_message(linked).await.expect("message");
        let message = storage
            .get_message(linked.id)
            .await
            .expect("get")
            .expect("msg");
        assert_eq!(
            message.media.as_ref().unwrap().transcription.as_deref(),
            Some(secret)
        );

        // New ready updates always encrypt in encrypted vaults.
        let fresh = storage
            .set_media_transcription_ready(media.id, "nový přepis", Some("cs"))
            .await
            .expect("ready");
        assert_eq!(fresh.transcription.as_deref(), Some("nový přepis"));
        assert_eq!(fresh.transcription_language.as_deref(), Some("cs"));
        let row: (Option<String>, i64, Option<String>, Option<String>) = sqlx::query_as(
            "SELECT transcription, transcription_enc, transcription_status, transcription_error \
             FROM media WHERE id = ?",
        )
        .bind(media.id.to_string())
        .fetch_one(storage.pool())
        .await
        .expect("raw ready row");
        assert_eq!(row.1, 1);
        assert_eq!(row.2.as_deref(), Some("ready"));
        assert_eq!(row.3, None);
        let stored = row.0.expect("ciphertext");
        assert_ne!(stored, "nový přepis");
        assert!(!stored.contains("nový přepis"));

        // Failed state clears transcript/language and stores the friendly code.
        storage
            .set_media_transcription_failed(media.id, "failed", "transcription_timeout")
            .await
            .expect("failed");
        let failed = storage
            .get_media(media.id)
            .await
            .expect("get")
            .expect("media");
        assert_eq!(failed.transcription, None);
        assert_eq!(failed.transcription_status.as_deref(), Some("failed"));
        assert_eq!(
            failed.transcription_error.as_deref(),
            Some("transcription_timeout")
        );

        // Legacy plaintext rows (transcription_enc = 0) are refused until
        // the one-time migration encrypts them.
        sqlx::query(
            "UPDATE media SET transcription = ?, transcription_enc = 0, \
             transcription_status = 'ready', transcription_language = 'cs', \
             transcription_error = NULL WHERE id = ?",
        )
        .bind("starý prostý přepis")
        .bind(media.id.to_string())
        .execute(storage.pool())
        .await
        .expect("legacy row");
        let refused = storage
            .get_media(media.id)
            .await
            .expect_err("unencrypted refused");
        assert_eq!(refused.code(), "internal_error");

        // The migration re-encrypts legacy plaintext fields once.
        storage
            .set_setting("encryption_migrated_v1", "0")
            .await
            .expect("clear marker");
        assert_eq!(
            storage
                .migrate_legacy_plaintext_fields()
                .await
                .expect("migrate"),
            1
        );
        let stored: (String, i64) =
            sqlx::query_as("SELECT transcription, transcription_enc FROM media WHERE id = ?")
                .bind(media.id.to_string())
                .fetch_one(storage.pool())
                .await
                .expect("migrated row");
        assert_eq!(stored.1, 1);
        assert_ne!(stored.0, "starý prostý přepis");
        let migrated = storage
            .get_media(media.id)
            .await
            .expect("get")
            .expect("media");
        assert_eq!(
            migrated.transcription.as_deref(),
            Some("starý prostý přepis")
        );

        // Forward/copy re-encrypts the transcript and preserves language.
        let copy = storage
            .copy_media_reset_transient(&migrated.to_ref(), false)
            .await
            .expect("copy");
        assert_ne!(copy.id, media.id);
        assert_eq!(copy.transcription.as_deref(), Some("starý prostý přepis"));
        assert_eq!(copy.transcription_language.as_deref(), Some("cs"));
        let copy_raw: (String, i64) =
            sqlx::query_as("SELECT transcription, transcription_enc FROM media WHERE id = ?")
                .bind(copy.id.to_string())
                .fetch_one(storage.pool())
                .await
                .expect("copy raw row");
        assert_eq!(copy_raw.1, 1);
        assert_ne!(copy_raw.0, "starý prostý přepis");
    }

    #[tokio::test]
    async fn gallery_lists_live_images_and_skips_documents_or_deleted_messages() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-gallery", "Gallery").await;
        let media = |kind: MediaKind, name: &str| NewMedia {
            id: None,
            kind,
            mime_type: if kind == MediaKind::Image {
                "image/png".to_owned()
            } else {
                "application/pdf".to_owned()
            },
            file_name: Some(name.to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once: false,
            ephemeral: false,
            expires_at: None,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };

        let first = storage
            .insert_media(media(MediaKind::Image, "first.png"), b"first")
            .await
            .expect("first");
        let second = storage
            .insert_media(media(MediaKind::Image, "second.png"), b"second")
            .await
            .expect("second");
        let document = storage
            .insert_media(media(MediaKind::Document, "notes.pdf"), b"doc")
            .await
            .expect("document");

        let mut message_ids = Vec::new();
        for (index, item) in [&first, &second, &document].into_iter().enumerate() {
            let mut linked = new_message(chat.id, "photo", 1_000 + index as i64);
            linked.media_id = Some(item.id);
            let message = storage
                .insert_message(linked)
                .await
                .expect("linked message");
            message_ids.push(message.id);
        }

        let listed = storage.gallery_media(60).await.expect("gallery");
        let ids: Vec<_> = listed.iter().map(|item| item.id).collect();
        assert_eq!(ids.len(), 2);
        assert!(ids.contains(&first.id));
        assert!(ids.contains(&second.id));
        assert!(!ids.contains(&document.id));

        // Deleting the message that carried a photo removes it from the gallery.
        storage
            .mark_deleted(message_ids[0], None)
            .await
            .expect("delete");
        let listed = storage.gallery_media(60).await.expect("gallery");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, second.id);
    }

    #[tokio::test]
    async fn deleted_content_is_hidden_unless_requested() {
        let (_dir, _manager, _user, storage) = test_storage().await;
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
            .list_messages(chat.id, None, 50, false, None)
            .await
            .expect("list");
        assert_eq!(hidden.messages[0].text, None);
        assert!(hidden.messages[0].deleted);
        assert_eq!(
            hidden.messages[0].deleted_reason.as_deref(),
            Some("deleted_for_everyone")
        );

        let revealed = storage
            .list_messages(chat.id, None, 50, true, None)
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
    async fn reply_hydration_batches_target_queries_and_redacts() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-reply", "Reply").await;
        let mut targets = Vec::new();
        for index in 0..3 {
            let mut target = new_message(chat.id, &format!("target {index}"), 1_000 + index);
            if index == 1 {
                target.view_once = true;
            }
            let stored = storage.insert_message(target).await.expect("target");
            if index == 2 {
                storage
                    .mark_deleted(stored.id, Some("deleted_for_everyone"))
                    .await
                    .expect("delete");
            }
            targets.push(stored.id);
        }
        let mut reply_ids = Vec::new();
        for (index, target_id) in targets.iter().enumerate() {
            for copy in 0..4 {
                let timestamp = 10_000 + i64::try_from(index * 10 + copy).unwrap();
                let mut reply = new_message(chat.id, "reply", timestamp);
                reply.reply_to = Some(*target_id);
                let stored = storage.insert_message(reply).await.expect("reply");
                reply_ids.push(stored.id);
            }
        }
        let listed = storage
            .list_messages(chat.id, None, 100, false, None)
            .await
            .expect("list");
        let mut replies: Vec<Message> = listed
            .messages
            .into_iter()
            .filter(|message| reply_ids.contains(&message.id))
            .collect();
        assert_eq!(replies.len(), 12);
        let queries = storage
            .hydrate_reply_previews_counted(&mut replies)
            .await
            .expect("hydrate");
        assert_eq!(
            queries, 1,
            "all distinct reply targets for a page must load in one batched query"
        );
        for reply in &replies {
            let target_id = reply.reply_to.expect("reply target");
            let preview = reply.reply.as_ref().expect("reply preview");
            assert_eq!(preview.id, Some(target_id));
            let index = targets
                .iter()
                .position(|id| *id == target_id)
                .expect("target");
            match index {
                0 => {
                    assert!(!preview.deleted);
                    assert_eq!(preview.text.as_deref(), Some("target 0"));
                    assert_eq!(preview.sender_name.as_deref(), Some("Alice"));
                }
                1 => {
                    assert!(!preview.deleted);
                    assert_eq!(preview.text.as_deref(), Some("View-once media"));
                    assert!(preview.media.is_none());
                    assert!(!preview
                        .text
                        .as_deref()
                        .unwrap_or_default()
                        .contains("target 1"));
                }
                _ => {
                    assert!(preview.deleted);
                    assert!(preview.text.is_none());
                    assert!(preview.media.is_none());
                }
            }
        }
    }

    #[tokio::test]
    async fn contacts_and_settings_roundtrip() {
        let (_dir, _manager, _user, storage) = test_storage().await;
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
    async fn empty_lid_contact_event_keeps_canonical_contact_fields() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let canonical = "420123@s.whatsapp.net";
        let lid = "123@lid";
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some(canonical.to_owned()),
                name: Some("Alice".to_owned()),
                phone_number: Some("+420123".to_owned()),
                avatar_url: Some("https://cdn.test/alice.png".to_owned()),
            }])
            .await
            .expect("canonical contact");
        storage
            .upsert_chat_alias(lid, canonical, None)
            .await
            .expect("alias");
        // A LID event usually carries no name/avatar: it must not erase the
        // values learned from the phone-number contact.
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some(lid.to_owned()),
                name: None,
                phone_number: None,
                avatar_url: None,
            }])
            .await
            .expect("lid event");

        let contacts = storage.list_contacts().await.expect("list");
        let contact = contacts
            .iter()
            .find(|contact| contact.id == canonical)
            .expect("canonical contact");
        assert_eq!(contact.name.as_deref(), Some("Alice"));
        assert_eq!(contact.phone_number.as_deref(), Some("+420123"));
        assert_eq!(
            contact.avatar_url.as_deref(),
            Some("https://cdn.test/alice.png")
        );
    }

    #[tokio::test]
    async fn notification_sender_name_prefers_the_saved_contact_name() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "group@g.us", "Team").await;
        let sender = "420606666758@lid";
        let canonical = "420606666758@s.whatsapp.net";
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some(canonical.to_owned()),
                name: Some("Kubík".to_owned()),
                phone_number: Some("+420606666758".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("contact");
        // The LID alias links the message's sender id to the saved contact.
        storage
            .upsert_chat_alias(sender, canonical, None)
            .await
            .expect("alias");
        assert_eq!(
            storage
                .notification_sender_name(chat.id, sender, None)
                .await
                .expect("name")
                .as_deref(),
            Some("Kubík")
        );

        // A participant's name is used only when no saved contact exists.
        storage
            .upsert_chat_participants(
                chat.id,
                &[ChatParticipant {
                    id: "15550001111@s.whatsapp.net".to_owned(),
                    name: Some("Dandul".to_owned()),
                    phone_number: None,
                    admin: None,
                }],
            )
            .await
            .expect("participants");
        assert_eq!(
            storage
                .notification_sender_name(chat.id, "15550001111@s.whatsapp.net", None)
                .await
                .expect("name")
                .as_deref(),
            Some("Dandul")
        );
        // Unknown senders return None so the caller keeps the push name.
        assert_eq!(
            storage
                .notification_sender_name(chat.id, "15550009999@s.whatsapp.net", None)
                .await
                .expect("name"),
            None
        );
    }

    #[tokio::test]
    async fn notification_sender_name_rejects_lid_and_opaque_names_with_phone_fallback() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "group-raw-lid@g.us", "Team").await;
        let lid = "166279759564999@lid";
        let canonical = "420722716449@s.whatsapp.net";
        storage
            .upsert_chat_alias(lid, canonical, None)
            .await
            .expect("alias");
        // Simulate a legacy contact row whose name was an opaque username and
        // whose only valid display is the stored phone number.
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, phone_number, avatar_url, updated_at) \
             VALUES (?, ?, ?, ?, NULL, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(canonical)
        .bind("d5ifzkzfxtjnzas5yrrzslrzs")
        .bind("+420722716449")
        .bind(now_ms())
        .execute(storage.pool())
        .await
        .expect("legacy opaque contact");
        assert_eq!(
            storage
                .notification_sender_name(chat.id, lid, None)
                .await
                .expect("name")
                .as_deref(),
            Some("+420722716449")
        );

        // A LID-shaped contact name with no phone falls back to neutral None.
        let bare_lid = "166279759564998@lid";
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, phone_number, avatar_url, updated_at) \
             VALUES (?, ?, ?, NULL, NULL, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(bare_lid)
        .bind("166279759564998")
        .bind(now_ms())
        .execute(storage.pool())
        .await
        .expect("legacy lid contact");
        assert_eq!(
            storage
                .notification_sender_name(chat.id, bare_lid, None)
                .await
                .expect("name"),
            None
        );

        // Raw JID/opaque participant rows are rejected as well.
        storage
            .upsert_chat_participants(
                chat.id,
                &[
                    ChatParticipant {
                        id: "166279759564997@lid".to_owned(),
                        name: Some("166279759564997@lid".to_owned()),
                        phone_number: None,
                        admin: None,
                    },
                    ChatParticipant {
                        id: "166279759564996@lid".to_owned(),
                        name: Some("d5ifzkzfxtjnzas5yrrzslrzs".to_owned()),
                        phone_number: None,
                        admin: None,
                    },
                ],
            )
            .await
            .expect("participants");
        for sender in ["166279759564997@lid", "166279759564996@lid"] {
            assert_eq!(
                storage
                    .notification_sender_name(chat.id, sender, None)
                    .await
                    .expect("name"),
                None,
                "{sender}"
            );
        }
    }

    #[tokio::test]
    async fn locked_encrypted_user_is_rejected() {
        let dir = tempfile::tempdir().expect("tempdir");
        let manager = StorageManager::new(dir.path().to_path_buf());
        let user = test_user(StorageMode::Encrypted, "alice");
        let error = manager.open(&user, None).await.expect_err("locked");
        assert_eq!(error.code(), "locked");
    }

    /// Write a `messages.db` as an older release left it: no `mentions`, no
    /// `source`/`account_id`, no `updated_at`. Upgrading it is what ran twice on
    /// the failing unlock.
    async fn legacy_user_database(dir: &Path, username: &str) {
        let paths = UserPaths::new(dir, username).expect("paths");
        paths.ensure().expect("dirs");
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(paths.messages_db())
                    .create_if_missing(true),
            )
            .await
            .expect("legacy db");
        for statement in [
            "CREATE TABLE chats (
                id TEXT PRIMARY KEY,
                remote_id TEXT,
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
            "CREATE TABLE messages (
                id TEXT PRIMARY KEY,
                chat_id TEXT NOT NULL,
                remote_id TEXT,
                sender_id TEXT,
                sender_name TEXT,
                direction TEXT NOT NULL,
                kind TEXT NOT NULL,
                text TEXT,
                text_enc INTEGER NOT NULL DEFAULT 0,
                timestamp INTEGER NOT NULL,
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
                media_id TEXT
            )",
            "CREATE TABLE media (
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
        ] {
            sqlx::query(statement)
                .execute(&pool)
                .await
                .expect("legacy schema");
        }
        pool.close().await;
    }

    #[tokio::test]
    async fn concurrent_open_migrates_the_user_database_once() {
        let dir = tempfile::tempdir().expect("tempdir");
        let manager = StorageManager::new(dir.path().to_path_buf());
        // A username no other test opens, so the gate cannot park a bystander.
        let user = test_user(StorageMode::Encrypted, "openrace");
        legacy_user_database(dir.path(), &user.username).await;
        let key = UserKey::generate();
        let paths = UserPaths::new(dir.path(), &user.username).expect("paths");
        paths.ensure().expect("dirs");
        write_vault(
            &paths,
            &Vault::Encrypted {
                version: 1,
                kdf: crate::models::VaultKdf {
                    algo: "argon2id".to_owned(),
                    kek_source: None,
                    salt_b64: crypto::b64_encode(&[1_u8; 16]),
                    m_cost: 65_536,
                    t_cost: 3,
                    p_cost: 1,
                },
                wrapped_dek_b64: crypto::b64_encode(&[2_u8; 72]),
                verifier_b64: crypto::b64_encode(&crypto::verifier(&key, &user.username)),
            },
        )
        .expect("vault");

        // Determinism: `test_hooks` makes both callers park *after* the cache
        // miss, so both futures are inside the check-then-act window before
        // either may migrate — every run, no OS scheduling. Without the
        // per-user lock the loser re-runs the migration (and its 500 is only
        // hidden by `open`'s single retry, which is exactly how the transient
        // error reached a client in production).
        test_hooks::arm("openrace");
        let (first, second) = tokio::join!(
            manager.open(&user, Some(key.clone())),
            manager.open(&user, Some(key.clone()))
        );
        test_hooks::disarm();
        let first = first.expect("first open");
        let second = second.expect("second open");
        assert!(
            Arc::ptr_eq(&first, &second),
            "both callers must share one handle"
        );
        let paths = UserPaths::new(dir.path(), &user.username).expect("paths");
        assert_eq!(
            test_hooks::opens(&paths.messages_db()),
            1,
            "the migration must run exactly once"
        );

        let columns = sqlx::query("PRAGMA table_info(messages)")
            .fetch_all(first.pool())
            .await
            .expect("columns");
        let mentions = columns
            .iter()
            .filter(|row| {
                row.try_get::<String, _>("name")
                    .is_ok_and(|name| name == "mentions")
            })
            .count();
        assert_eq!(mentions, 1, "migration added `mentions` exactly once");
    }

    #[tokio::test]
    async fn adding_an_existing_column_is_success_and_other_errors_are_not() {
        // Belt-and-braces path, checked without any timing: a fresh database
        // already has `mentions`, so this is exactly what a losing race does.
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("messages.db");
        let pool = open_messages_pool(&path).await.expect("fresh db");
        add_column(&pool, "messages", "mentions", "TEXT")
            .await
            .expect("duplicate column is not an error");
        add_column(&pool, "messages", "mentions", "TEXT")
            .await
            .expect("duplicate column is not an error");

        let error = add_column(&pool, "no_such_table", "mentions", "TEXT").await;
        assert!(error.is_err(), "unrelated failures must still surface");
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
        let column_names: Vec<String> = columns
            .iter()
            .filter_map(|row| row.try_get::<String, _>("name").ok())
            .collect();
        assert!(column_names.iter().any(|name| name == "updated_at"));
        for pin_column in ["pinned_at", "pinned_until", "pinned_by"] {
            assert!(
                column_names.iter().any(|name| name == pin_column),
                "missing migrated message column {pin_column}"
            );
        }
    }

    #[tokio::test]
    async fn migrates_notification_level_and_backfills_legacy_mutes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("messages.db");
        let future = now_ms() + 86_400_000;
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
                "CREATE TABLE chats (
                    id TEXT PRIMARY KEY,
                    remote_id TEXT,
                    title TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    avatar_url TEXT,
                    last_message_at INTEGER,
                    unread_count INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    muted INTEGER NOT NULL DEFAULT 0,
                    muted_until INTEGER,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                )",
            )
            .execute(&pool)
            .await
            .expect("old chats schema");
            for (id, muted, muted_until) in [
                ("c-local-mute", 1_i64, None),
                ("c-network-mute", 0_i64, Some(future)),
                ("c-all", 0_i64, None),
                ("c-expired", 0_i64, Some(1_000_i64)),
            ] {
                sqlx::query(
                    "INSERT INTO chats \
                     (id, remote_id, title, kind, muted, muted_until, created_at, updated_at) \
                     VALUES (?, ?, 'T', 'direct', ?, ?, 1, 1)",
                )
                .bind(id)
                .bind(id)
                .bind(muted)
                .bind(muted_until)
                .execute(&pool)
                .await
                .expect("old chat row");
            }
            pool.close().await;
        }

        let pool = open_messages_pool(&path).await.expect("migrated db");
        for (id, expected) in [
            ("c-local-mute", "none"),
            ("c-network-mute", "none"),
            ("c-all", "all"),
            ("c-expired", "all"),
        ] {
            let level: String =
                sqlx::query_scalar("SELECT notification_level FROM chats WHERE id = ?")
                    .bind(id)
                    .fetch_one(&pool)
                    .await
                    .expect("level");
            assert_eq!(level, expected, "chat {id}");
        }
        let muted: i64 = sqlx::query_scalar("SELECT muted FROM chats WHERE id = 'c-network-mute'")
            .fetch_one(&pool)
            .await
            .expect("local flag");
        assert_eq!(muted, 0, "platform mute must not become a local flag");
    }

    #[tokio::test]
    async fn notification_level_and_network_mute_stay_synchronized() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "sync@example", "Sync").await;
        assert_eq!(chat.notification_level, NotificationLevel::All);
        let updated = storage
            .set_chat_notification_level(chat.id, NotificationLevel::Mentions, Some(false))
            .await
            .expect("mentions");
        assert_eq!(updated.notification_level, NotificationLevel::Mentions);
        assert!(!updated.muted);
        // A platform mute never overwrites local mentions.
        let updated = storage
            .set_chat_muted_until(chat.id, Some(now() + chrono::Duration::hours(2)))
            .await
            .expect("platform mute");
        assert_eq!(updated.notification_level, NotificationLevel::Mentions);
        assert!(!updated.muted);
        assert!(!updated.is_muted());
        // Platform unmute keeps mentions.
        let updated = storage
            .set_chat_muted_until(chat.id, None)
            .await
            .expect("platform unmute");
        assert_eq!(updated.notification_level, NotificationLevel::Mentions);
        // Local none survives a platform unmute; platform-derived none clears.
        let updated = storage
            .set_chat_notification_level(chat.id, NotificationLevel::None, Some(true))
            .await
            .expect("local none");
        assert!(updated.muted);
        let updated = storage
            .set_chat_muted_until(chat.id, None)
            .await
            .expect("platform unmute");
        assert_eq!(updated.notification_level, NotificationLevel::None);
        assert!(updated.muted);
        let other = make_chat(&storage, "sync2@example", "Sync2").await;
        let updated = storage
            .set_chat_muted_until(other.id, Some(now() + chrono::Duration::hours(2)))
            .await
            .expect("platform mute");
        assert_eq!(updated.notification_level, NotificationLevel::None);
        assert!(!updated.muted);
        let updated = storage
            .set_chat_muted_until(other.id, None)
            .await
            .expect("platform unmute");
        assert_eq!(updated.notification_level, NotificationLevel::All);
    }

    #[tokio::test]
    async fn expired_platform_mutes_normalize_and_corrupt_levels_fall_back() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "expiry@example", "Expiry").await;
        let updated = storage
            .set_chat_muted_until(chat.id, Some(now() + chrono::Duration::hours(1)))
            .await
            .expect("platform mute");
        assert_eq!(updated.notification_level, NotificationLevel::None);
        assert!(!updated.muted);
        // Simulate time passing without a bridge event: the deadline is in the
        // past while updated_at still predates it.
        let now_ms = crate::models::now_ms();
        sqlx::query("UPDATE chats SET muted_until = ?, updated_at = ? WHERE id = ?")
            .bind(now_ms - 1_000)
            .bind(now_ms - 2_000)
            .bind(chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("age chat row");

        let expired = storage
            .expire_platform_mutes(now_ms)
            .await
            .expect("expire platform mutes");
        assert_eq!(expired.len(), 1);
        assert_eq!(expired[0].id, chat.id);
        assert_eq!(expired[0].notification_level, NotificationLevel::All);
        assert!(!expired[0].muted);
        let stored = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(stored.notification_level, NotificationLevel::All);
        // Second pass is a no-op: updated_at is now past the mute deadline.
        assert!(storage
            .expire_platform_mutes(now_ms)
            .await
            .expect("second expiry pass")
            .is_empty());

        // A local mute (muted=1) is indefinite and is never expired.
        let local = make_chat(&storage, "local-expiry@example", "Local").await;
        storage
            .set_chat_notification_level(local.id, NotificationLevel::None, Some(true))
            .await
            .expect("local mute");
        sqlx::query("UPDATE chats SET muted_until = ?, updated_at = ? WHERE id = ?")
            .bind(now_ms - 1_000)
            .bind(now_ms - 2_000)
            .bind(local.id.to_string())
            .execute(storage.pool())
            .await
            .expect("age local chat");
        assert!(storage
            .expire_platform_mutes(now_ms)
            .await
            .expect("expire local mutes")
            .is_empty());
        let stored_local = storage
            .get_chat(local.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(stored_local.notification_level, NotificationLevel::None);
        assert!(stored_local.is_muted());

        // Corrupted stored levels fall back to the legacy mute flag instead of
        // failing open to `all`.
        sqlx::query("UPDATE chats SET notification_level = 'bogus', muted = 1 WHERE id = ?")
            .bind(local.id.to_string())
            .execute(storage.pool())
            .await
            .expect("corrupt muted row");
        let corrupt_muted = storage
            .get_chat(local.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(corrupt_muted.notification_level, NotificationLevel::None);
        sqlx::query("UPDATE chats SET notification_level = 'bogus', muted = 0 WHERE id = ?")
            .bind(local.id.to_string())
            .execute(storage.pool())
            .await
            .expect("corrupt unmuted row");
        let corrupt_unmuted = storage
            .get_chat(local.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(corrupt_unmuted.notification_level, NotificationLevel::All);
    }

    /* ------------------------------------------------------------------ */
    /* LID ↔ PN merge                                                      */
    /* ------------------------------------------------------------------ */

    fn message_with(chat_id: Uuid, remote_id: &str, text: &str, timestamp_ms: i64) -> NewMessage {
        NewMessage {
            client_id: None,
            remote_id: Some(remote_id.to_owned()),
            ..new_message(chat_id, text, timestamp_ms)
        }
    }

    fn poll_with_votes(votes: &[(&str, &str, i64)]) -> Poll {
        Poll {
            id: Uuid::nil(),
            question: "Which?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "A".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "B".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: false,
            counts_partial: false,
            votes: votes
                .iter()
                .map(|(voter, option, at)| PollVote {
                    option_id: (*option).to_owned(),
                    voter_id: (*voter).to_owned(),
                    voter_name: None,
                    at: from_ms(*at),
                })
                .collect(),
            voters: Vec::new(),
            totals: Vec::new(),
        }
    }

    async fn set_reactions(storage: &UserStorage, id: Uuid, reactions: &[Reaction]) {
        sqlx::query("UPDATE messages SET reactions = ? WHERE id = ?")
            .bind(serde_json::to_string(reactions).expect("reactions"))
            .bind(id.to_string())
            .execute(storage.pool())
            .await
            .expect("reactions");
    }

    async fn count_messages(storage: &UserStorage, chat_id: Uuid) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id = ?")
            .bind(chat_id.to_string())
            .fetch_one(storage.pool())
            .await
            .expect("count")
    }

    #[tokio::test]
    async fn merge_lid_chat_moves_stranded_and_dedupes_by_remote_id() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;

        let shared = storage
            .insert_message(message_with(pn.id, "wa-shared", "hello", 1_000))
            .await
            .expect("canonical copy");
        storage
            .insert_message(message_with(lid.id, "wa-shared", "hello", 1_000))
            .await
            .expect("duplicate");
        storage
            .insert_message(message_with(lid.id, "wa-only-lid", "stranded", 2_000))
            .await
            .expect("stranded");

        assert!(storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge"));

        assert!(storage.get_chat(lid.id).await.expect("chat").is_none());
        let kept = storage
            .find_message_by_remote_id(pn.id, "wa-shared")
            .await
            .expect("shared")
            .expect("kept");
        assert_eq!(kept.id, shared.id, "the canonical copy survives");
        assert!(storage
            .find_message_by_remote_id(pn.id, "wa-only-lid")
            .await
            .expect("stranded")
            .is_some());
        assert_eq!(count_messages(&storage, pn.id).await, 2);
    }

    #[tokio::test]
    async fn merge_lid_chat_is_idempotent() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        storage
            .insert_message(message_with(lid.id, "wa-1", "one", 1_000))
            .await
            .expect("message");

        assert!(storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("first"));
        // Second run: the alias chat is gone, so nothing is written.
        assert!(!storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("second"));

        assert_eq!(count_messages(&storage, pn.id).await, 1);
        let chats: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chats")
            .fetch_one(storage.pool())
            .await
            .expect("chats");
        assert_eq!(chats, 1);
        let aliases: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chat_aliases")
            .fetch_one(storage.pool())
            .await
            .expect("aliases");
        assert_eq!(aliases, 1);
    }

    #[tokio::test]
    async fn merge_lid_chat_leaves_a_lid_only_chat_alone() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Lonely").await;
        storage
            .insert_message(message_with(lid.id, "wa-1", "one", 1_000))
            .await
            .expect("message");

        // No PN counterpart exists: never delete the only row.
        assert!(!storage
            .merge_lid_chat("123@lid", "420999@s.whatsapp.net", None)
            .await
            .expect("merge"));

        assert!(storage.get_chat(lid.id).await.expect("chat").is_some());
        assert_eq!(count_messages(&storage, lid.id).await, 1);
        assert_eq!(
            storage
                .canonical_remote_id("123@lid", None)
                .await
                .expect("alias"),
            None
        );
    }

    #[tokio::test]
    async fn merge_lid_chat_clamps_unread_to_incoming_messages() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        for index in 0..4 {
            storage
                .insert_message(message_with(
                    pn.id,
                    &format!("wa-{index}"),
                    "hi",
                    1_000 + index,
                ))
                .await
                .expect("message");
        }
        // Stale counters: 2 + 3 = 5, but only 4 incoming messages exist.
        sqlx::query("UPDATE chats SET unread_count = 2 WHERE id = ?")
            .bind(pn.id.to_string())
            .execute(storage.pool())
            .await
            .expect("canonical unread");
        sqlx::query("UPDATE chats SET unread_count = 3 WHERE id = ?")
            .bind(lid.id.to_string())
            .execute(storage.pool())
            .await
            .expect("alias unread");

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let chat = storage.get_chat(pn.id).await.expect("chat").expect("some");
        assert_eq!(chat.unread_count, 4);
    }

    #[tokio::test]
    async fn merge_lid_chat_unions_flags_and_takes_later_mutes() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        storage
            .update_chat_meta(pn.id, None, None, None, None, None, Some(true), None, None)
            .await
            .expect("pin canonical");
        storage
            .update_chat_meta(
                lid.id,
                None,
                None,
                Some(true),
                Some(true),
                None,
                None,
                None,
                None,
            )
            .await
            .expect("archive and mute alias");
        storage
            .set_chat_muted_until(pn.id, Some(from_ms(1_000)))
            .await
            .expect("earlier mute");
        storage
            .set_chat_muted_until(lid.id, Some(from_ms(2_000)))
            .await
            .expect("later mute");

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let chat = storage.get_chat(pn.id).await.expect("chat").expect("some");
        assert!(chat.archived);
        assert!(chat.muted);
        assert!(chat.pinned);
        assert_eq!(chat.muted_until, Some(from_ms(2_000)));
    }

    #[tokio::test]
    async fn merge_lid_chat_keeps_the_real_name() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        make_chat(&storage, "123@lid", "+193479770689581").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "nevi").await;
        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");
        let chat = storage.get_chat(pn.id).await.expect("chat").expect("some");
        assert_eq!(chat.title, "nevi");

        // And the other way round: the phone-like title never wins.
        make_chat(&storage, "456@lid", "real name").await;
        let pn = make_chat(&storage, "420456@s.whatsapp.net", "+420456").await;
        storage
            .merge_lid_chat("456@lid", "420456@s.whatsapp.net", None)
            .await
            .expect("merge");
        let chat = storage.get_chat(pn.id).await.expect("chat").expect("some");
        assert_eq!(chat.title, "real name");
    }

    #[tokio::test]
    async fn merge_lid_chat_moves_messages_without_a_remote_id() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: None,
                ..new_message(pn.id, "canonical null", 1_000)
            })
            .await
            .expect("canonical null");
        for timestamp in [2_000, 3_000] {
            storage
                .insert_message(NewMessage {
                    client_id: None,
                    remote_id: None,
                    ..new_message(lid.id, "alias null", timestamp)
                })
                .await
                .expect("alias null");
        }

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        assert_eq!(count_messages(&storage, pn.id).await, 3);
    }

    #[tokio::test]
    async fn merge_lid_chat_unions_status_reactions_and_poll_votes() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;

        let canon = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                status: DeliveryStatus::Delivered,
                poll: Some(poll_with_votes(&[("alice", "a", 1_000)])),
                ..new_message(pn.id, "same", 1_000)
            })
            .await
            .expect("canonical");
        let alias = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                status: DeliveryStatus::Read,
                poll: Some(poll_with_votes(&[
                    ("alice", "b", 9_000),
                    ("bob", "b", 2_000),
                ])),
                ..new_message(lid.id, "same", 1_000)
            })
            .await
            .expect("alias");

        set_reactions(
            &storage,
            canon.id,
            &[Reaction {
                emoji: "👍".to_owned(),
                sender_id: "alice".to_owned(),
                timestamp: "2026-12-10T10:00:00Z".to_owned(),
            }],
        )
        .await;
        set_reactions(
            &storage,
            alias.id,
            &[
                Reaction {
                    emoji: "❤️".to_owned(),
                    sender_id: "bob".to_owned(),
                    timestamp: "2026-12-10T11:00:00Z".to_owned(),
                },
                Reaction {
                    emoji: "😂".to_owned(),
                    sender_id: "alice".to_owned(),
                    timestamp: "2026-12-11T10:00:00Z".to_owned(),
                },
            ],
        )
        .await;

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let merged = storage
            .get_message(canon.id)
            .await
            .expect("message")
            .expect("some");
        assert_eq!(merged.status, DeliveryStatus::Read, "furthest tick wins");
        assert_eq!(merged.reactions.len(), 2);
        assert!(merged
            .reactions
            .iter()
            .any(|reaction| reaction.sender_id == "alice" && reaction.emoji == "😂"));
        assert!(merged
            .reactions
            .iter()
            .any(|reaction| reaction.sender_id == "bob"));
        let poll = merged.poll.expect("poll");
        assert!(poll.votes.iter().any(|vote| vote.voter_id == "bob"));
        let alice = poll
            .votes
            .iter()
            .find(|vote| vote.voter_id == "alice")
            .expect("alice");
        assert_eq!(alice.option_id, "b", "the newer ballot wins");
    }

    #[tokio::test]
    async fn merge_lid_chat_preserves_pins_from_either_duplicate() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        let base = now_ms();
        let at = |offset_ms: i64| from_ms(base + offset_ms);

        // Pair 1: only the alias copy is pinned.
        let alias_only_canon = storage
            .insert_message(message_with(pn.id, "wa-pin-1", "one", 1_000))
            .await
            .expect("canon 1");
        let alias_only = storage
            .insert_message(message_with(lid.id, "wa-pin-1", "one", 1_000))
            .await
            .expect("alias 1");
        storage
            .set_message_pin(
                alias_only.id,
                at(-1_000),
                Some(at(3_600_000)),
                Some("420111@s.whatsapp.net"),
            )
            .await
            .expect("pin alias only");

        // Pair 2: both active, the newer alias pin wins.
        let newer_canon = storage
            .insert_message(message_with(pn.id, "wa-pin-2", "two", 2_000))
            .await
            .expect("canon 2");
        let newer_alias = storage
            .insert_message(message_with(lid.id, "wa-pin-2", "two", 2_000))
            .await
            .expect("alias 2");
        storage
            .set_message_pin(
                newer_canon.id,
                at(-2_000),
                Some(at(1_800_000)),
                Some("canon-actor"),
            )
            .await
            .expect("pin canon 2");
        storage
            .set_message_pin(
                newer_alias.id,
                at(-500),
                Some(at(7_200_000)),
                Some("alias-actor"),
            )
            .await
            .expect("pin alias 2");

        // Pair 3: the alias pin is expired while the canonical one is active.
        let active_canon = storage
            .insert_message(message_with(pn.id, "wa-pin-3", "three", 3_000))
            .await
            .expect("canon 3");
        let expired_alias = storage
            .insert_message(message_with(lid.id, "wa-pin-3", "three", 3_000))
            .await
            .expect("alias 3");
        storage
            .set_message_pin(
                active_canon.id,
                at(-1_000),
                Some(at(3_600_000)),
                Some("active-canon"),
            )
            .await
            .expect("pin canon 3");
        storage
            .set_message_pin(
                expired_alias.id,
                at(-100),
                Some(at(-50)),
                Some("expired-alias"),
            )
            .await
            .expect("pin alias 3");

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let merged_one = storage
            .get_message(alias_only_canon.id)
            .await
            .expect("message")
            .expect("some");
        assert_eq!(merged_one.pinned_at, Some(at(-1_000)));
        assert_eq!(merged_one.pinned_until, Some(at(3_600_000)));
        assert_eq!(
            merged_one.pinned_by.as_deref(),
            Some("420111@s.whatsapp.net")
        );

        let merged_two = storage
            .get_message(newer_canon.id)
            .await
            .expect("message")
            .expect("some");
        assert_eq!(merged_two.pinned_at, Some(at(-500)));
        assert_eq!(merged_two.pinned_by.as_deref(), Some("alias-actor"));

        let merged_three = storage
            .get_message(active_canon.id)
            .await
            .expect("message")
            .expect("some");
        assert_eq!(merged_three.pinned_at, Some(at(-1_000)));
        assert_eq!(merged_three.pinned_by.as_deref(), Some("active-canon"));
    }

    #[tokio::test]
    async fn merge_lid_chat_reads_encrypted_poll_votes() {
        let (_dir, _manager, _user, _key, storage) = encrypted_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        let canon = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                poll: Some(poll_with_votes(&[("alice", "a", 1_000)])),
                ..new_message(pn.id, "same", 1_000)
            })
            .await
            .expect("canonical");
        storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                poll: Some(poll_with_votes(&[("bob", "b", 2_000)])),
                ..new_message(lid.id, "same", 1_000)
            })
            .await
            .expect("alias");

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let merged = storage
            .get_message(canon.id)
            .await
            .expect("message")
            .expect("some");
        let poll = merged.poll.expect("poll");
        assert!(poll.votes.iter().any(|vote| vote.voter_id == "alice"));
        assert!(poll.votes.iter().any(|vote| vote.voter_id == "bob"));
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn merge_lid_chat_unions_view_once_viewed_and_revealed_state() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        let media_new = |view_once: bool, name: &str| NewMedia {
            id: None,
            kind: MediaKind::Image,
            mime_type: "image/png".to_owned(),
            file_name: Some(name.to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once,
            ephemeral: false,
            expires_at: None,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        let canon_media = storage
            .insert_media(media_new(false, "canon.png"), b"canon")
            .await
            .expect("canon media");
        let alias_media = storage
            .insert_media(media_new(true, "alias.png"), b"alias")
            .await
            .expect("alias media");
        let canon = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-once".to_owned()),
                kind: MessageKind::Image,
                media_id: Some(canon_media.id),
                ..new_message(pn.id, "", 1_000)
            })
            .await
            .expect("canonical");
        let alias = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-once".to_owned()),
                kind: MessageKind::Image,
                media_id: Some(alias_media.id),
                view_once: true,
                ..new_message(lid.id, "", 1_000)
            })
            .await
            .expect("alias");
        let unviewed = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-alias-opened".to_owned()),
                ..new_message(pn.id, "same", 2_000)
            })
            .await
            .expect("canonical unviewed");
        let opened = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-alias-opened".to_owned()),
                view_once: true,
                ..new_message(lid.id, "same", 2_000)
            })
            .await
            .expect("alias opened");
        let at = |ms: i64| chrono::Utc.timestamp_millis_opt(ms).unwrap();
        storage
            .mark_viewed(canon.id, at(5_000))
            .await
            .expect("canon view");
        storage
            .mark_media_viewed(canon_media.id, at(6_000))
            .await
            .expect("canon media view");
        storage
            .mark_viewed(alias.id, at(2_000))
            .await
            .expect("alias view");
        storage
            .mark_media_viewed(alias_media.id, at(2_000))
            .await
            .expect("alias media view");
        storage
            .mark_revealed(alias.id, at(3_000))
            .await
            .expect("alias reveal");
        sqlx::query("UPDATE media SET revealed_at = ? WHERE id = ?")
            .bind(3_000_i64)
            .bind(alias_media.id.to_string())
            .execute(storage.pool())
            .await
            .expect("alias media reveal");
        storage
            .mark_viewed(opened.id, at(1_000))
            .await
            .expect("alias-only view");

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let merged = storage
            .get_message(canon.id)
            .await
            .expect("message")
            .expect("some");
        assert!(merged.view_once, "view-once flag unions from the alias");
        assert_eq!(
            merged.viewed_at,
            Some(at(2_000)),
            "the earliest view time wins"
        );
        assert_eq!(
            merged.revealed_at,
            Some(at(3_000)),
            "an alias reveal keeps the archive reachable"
        );
        let merged_media = storage
            .get_media(canon_media.id)
            .await
            .expect("media")
            .expect("some");
        assert!(merged_media.view_once, "media view-once flag unions too");
        assert_eq!(merged_media.viewed_at, Some(at(2_000)));
        assert_eq!(merged_media.revealed_at, Some(at(3_000)));

        let merged_unviewed = storage
            .get_message(unviewed.id)
            .await
            .expect("message")
            .expect("some");
        assert!(merged_unviewed.view_once);
        assert_eq!(
            merged_unviewed.viewed_at,
            Some(at(1_000)),
            "a view-once opened under the alias row cannot come back unviewed"
        );
    }

    #[tokio::test]
    async fn merge_lid_chat_waits_for_poll_lock_before_writing() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        let canon = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                poll: Some(poll_with_votes(&[("alice", "a", 1_000)])),
                ..new_message(pn.id, "same", 1_000)
            })
            .await
            .expect("canonical");
        storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                poll: Some(poll_with_votes(&[("bob", "b", 2_000)])),
                ..new_message(lid.id, "same", 1_000)
            })
            .await
            .expect("alias");

        let held = storage.lock_poll(canon.id).await;
        let merge_storage = Arc::clone(&storage);
        let handle = tokio::spawn(async move {
            merge_storage
                .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
                .await
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            !handle.is_finished(),
            "merge must wait for the canonical poll lock"
        );
        drop(held);
        let merged = tokio::time::timeout(Duration::from_secs(5), handle)
            .await
            .expect("merge timeout")
            .expect("join")
            .expect("merge");
        assert!(merged);
        let message = storage
            .get_message(canon.id)
            .await
            .expect("message")
            .expect("some");
        let poll = message.poll.expect("poll");
        assert!(poll.votes.iter().any(|vote| vote.voter_id == "alice"));
        assert!(poll.votes.iter().any(|vote| vote.voter_id == "bob"));
    }

    #[tokio::test]
    async fn merge_lid_chat_waits_for_alias_poll_lock_before_writing() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        let canon = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                poll: Some(poll_with_votes(&[("alice", "a", 1_000)])),
                ..new_message(pn.id, "same", 1_000)
            })
            .await
            .expect("canonical");
        let alias = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                poll: Some(poll_with_votes(&[("bob", "b", 2_000)])),
                ..new_message(lid.id, "same", 1_000)
            })
            .await
            .expect("alias");

        let held = storage.lock_poll(alias.id).await;
        let merge_storage = Arc::clone(&storage);
        let handle = tokio::spawn(async move {
            merge_storage
                .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
                .await
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            !handle.is_finished(),
            "merge must wait for the alias poll lock"
        );
        drop(held);
        let merged = tokio::time::timeout(Duration::from_secs(5), handle)
            .await
            .expect("merge timeout")
            .expect("join")
            .expect("merge");
        assert!(merged);
        let message = storage
            .get_message(canon.id)
            .await
            .expect("message")
            .expect("some");
        let poll = message.poll.expect("poll");
        assert!(poll.votes.iter().any(|vote| vote.voter_id == "alice"));
        assert!(poll.votes.iter().any(|vote| vote.voter_id == "bob"));
    }

    #[tokio::test]
    async fn poll_locks_are_pruned_after_use() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        for _ in 0..50 {
            let guard = storage.lock_poll(Uuid::new_v4()).await;
            drop(guard);
        }
        let remaining = storage.poll_locks.lock().await.len();
        assert!(remaining <= 1, "poll lock map grew to {remaining}");
    }

    #[tokio::test]
    async fn merge_lid_chat_repoints_replies_to_the_surviving_message() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        let alias_message = storage
            .insert_message(message_with(lid.id, "wa-dup", "copy", 1_000))
            .await
            .expect("alias message");
        let canon_message = storage
            .insert_message(message_with(pn.id, "wa-dup", "copy", 1_000))
            .await
            .expect("canonical message");
        let replier = storage
            .insert_message(NewMessage {
                reply_to: Some(alias_message.id),
                ..message_with(pn.id, "wa-reply", "answering the lid copy", 2_000)
            })
            .await
            .expect("reply");

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let stored = storage
            .get_message(replier.id)
            .await
            .expect("get")
            .expect("stored");
        assert_eq!(stored.reply_to, Some(canon_message.id));
    }

    #[tokio::test]
    async fn lid_merge_never_creates_server_backups() {
        let (dir, _manager, user, key, storage) = encrypted_storage().await;
        let path = storage.paths.messages_db();
        // A legacy snapshot from an older version is left for the user to move
        // or delete; opening and merging must not create or prune anything.
        let legacy = path.with_file_name("messages.db.bak-1");
        std::fs::write(&legacy, b"old").expect("legacy backup");
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        storage
            .insert_message(message_with(lid.id, "wa-1", "one", 1_000))
            .await
            .expect("message");

        let report = storage
            .merge_lid_pairs(&[("123@lid", "420123@s.whatsapp.net")])
            .await
            .expect("merge");
        assert_eq!(report.merged, 1);

        // Nothing pending any more: the second run is a no-op.
        let report = storage
            .merge_lid_pairs(&[("123@lid", "420123@s.whatsapp.net")])
            .await
            .expect("second");
        assert_eq!(report.merged, 0);

        // The startup path (open + reconcile) creates no snapshots either.
        let reopened_manager = StorageManager::new(dir.path().to_path_buf());
        let reopened = reopened_manager
            .open(&user, Some(key.clone()))
            .await
            .expect("reopen");
        assert_eq!(
            reopened
                .reconcile_lid_aliases()
                .await
                .expect("reconcile")
                .merged,
            0
        );
        let backups: Vec<String> = std::fs::read_dir(path.parent().expect("dir"))
            .expect("read")
            .flatten()
            .filter_map(|entry| entry.file_name().to_str().map(str::to_owned))
            .filter(|name| name.starts_with("messages.db.bak-"))
            .collect();
        assert_eq!(backups, vec!["messages.db.bak-1".to_owned()]);
    }

    #[tokio::test]
    async fn learning_a_lid_alias_merges_the_existing_lid_chat() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        storage
            .insert_message(message_with(lid.id, "wa-lid", "stranded", 2_000))
            .await
            .expect("lid message");
        storage
            .insert_message(message_with(pn.id, "wa-pn", "canonical", 1_000))
            .await
            .expect("pn message");
        sqlx::query("UPDATE chats SET unread_count = 1 WHERE id = ?")
            .bind(lid.id.to_string())
            .execute(storage.pool())
            .await
            .expect("lid unread");
        sqlx::query("UPDATE chats SET unread_count = 1 WHERE id = ?")
            .bind(pn.id.to_string())
            .execute(storage.pool())
            .await
            .expect("pn unread");

        let outcome = storage
            .learn_lid_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("learn");
        assert!(outcome.recorded);
        assert_eq!(outcome.merged_chat_id, Some(lid.id));
        assert_eq!(outcome.canonical_chat_id, Some(pn.id));

        assert!(storage.get_chat(lid.id).await.expect("chat").is_none());
        assert_eq!(count_messages(&storage, pn.id).await, 2);
        let merged = storage.get_chat(pn.id).await.expect("chat").expect("some");
        assert_eq!(merged.unread_count, 2, "unread is the union of both rows");
        assert_eq!(merged.last_message_at, Some(from_ms(2_000)));
        assert_eq!(
            storage
                .canonical_remote_id("123@lid", None)
                .await
                .expect("alias"),
            Some("420123@s.whatsapp.net".to_owned())
        );
        let tombstones: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM chat_deletions WHERE chat_id = ? AND deleted_at IS NOT NULL",
        )
        .bind(lid.id.to_string())
        .fetch_one(storage.pool())
        .await
        .expect("tombstones");
        assert_eq!(tombstones, 1, "the merged-away chat leaves a tombstone");
        let deletions = storage
            .deleted_chats_since(0, 100)
            .await
            .expect("deletions");
        assert_eq!(deletions.len(), 1);
        assert_eq!(deletions[0].0, lid.id.to_string());
    }

    #[tokio::test]
    async fn startup_reconciliation_merges_every_recorded_alias_and_is_idempotent() {
        let (dir, _manager, user, key, storage) = encrypted_storage().await;
        let pairs = [
            ("111@lid", "420111@s.whatsapp.net"),
            ("222@lid", "420222@s.whatsapp.net"),
        ];
        for (lid_remote, pn_remote) in pairs {
            let lid = make_chat(&storage, lid_remote, "Peer").await;
            make_chat(&storage, pn_remote, "Peer").await;
            storage
                .insert_message(message_with(
                    lid.id,
                    &format!("wa-{lid_remote}"),
                    "hi",
                    1_000,
                ))
                .await
                .expect("message");
            // Record the alias without running the immediate merge.
            storage
                .write_chat_alias(lid_remote, pn_remote, None)
                .await
                .expect("alias");
        }

        // A fresh manager opening the same data directory is the startup path.
        let reopened_manager = StorageManager::new(dir.path().to_path_buf());
        let reopened = reopened_manager
            .open(&user, Some(key.clone()))
            .await
            .expect("reopen");
        for (lid_remote, pn_remote) in pairs {
            assert_eq!(
                reopened
                    .canonical_remote_id(lid_remote, None)
                    .await
                    .expect("alias"),
                Some(pn_remote.to_owned())
            );
            assert!(reopened
                .get_chat_by_remote_id_scoped(lid_remote, None)
                .await
                .expect("lid chat")
                .is_none());
            let pn_chat = reopened
                .get_chat_by_remote_id_scoped(pn_remote, None)
                .await
                .expect("pn chat")
                .expect("some");
            assert_eq!(count_messages(&reopened, pn_chat.id).await, 1);
        }

        // The startup helper itself is idempotent: a second pass has no pending
        // alias chat and creates no server snapshot.
        let second = reopened
            .reconcile_lid_aliases()
            .await
            .expect("second reconcile");
        assert_eq!(second.merged, 0);
        assert!(!std::fs::read_dir(storage.paths.root())
            .expect("dir")
            .flatten()
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .starts_with("messages.db.bak-")));
    }

    #[tokio::test]
    async fn merge_lid_chat_keeps_the_furthest_status_and_client_id() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        let canon = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("wa-shared".to_owned()),
                status: DeliveryStatus::Sent,
                ..new_message(pn.id, "same", 1_000)
            })
            .await
            .expect("canonical");
        storage
            .insert_message(NewMessage {
                client_id: Some("optimistic-1".to_owned()),
                remote_id: Some("wa-shared".to_owned()),
                status: DeliveryStatus::Read,
                ..new_message(lid.id, "same", 1_000)
            })
            .await
            .expect("alias");

        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        assert_eq!(count_messages(&storage, pn.id).await, 1);
        let merged = storage
            .get_message(canon.id)
            .await
            .expect("message")
            .expect("some");
        assert_eq!(merged.status, DeliveryStatus::Read);
        assert_eq!(merged.client_id.as_deref(), Some("optimistic-1"));
    }

    #[tokio::test]
    async fn learning_an_alias_cleans_the_lid_contact_row() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let now = now_ms();
        for (remote_id, name, nickname, phone) in [
            ("123@lid", None, Some("LidNick"), Some("+123")),
            ("420123@s.whatsapp.net", Some("Peer"), None, Some("+420123")),
        ] {
            sqlx::query(
                "INSERT INTO contacts \
                 (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
                 VALUES (?, ?, ?, ?, ?, NULL, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(remote_id)
            .bind(name)
            .bind(nickname)
            .bind(phone)
            .bind(now)
            .execute(storage.pool())
            .await
            .expect("contact");
        }

        storage
            .learn_lid_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("learn");

        // The merged LID duplicate is removed; the canonical row has its data
        // (including the LID nickname) and the alias still resolves the LID.
        let lid_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM contacts WHERE remote_id = ?")
            .bind("123@lid")
            .fetch_one(storage.pool())
            .await
            .expect("lid count");
        assert_eq!(lid_rows, 0);
        let row =
            sqlx::query("SELECT name, nickname, phone_number FROM contacts WHERE remote_id = ?")
                .bind("420123@s.whatsapp.net")
                .fetch_one(storage.pool())
                .await
                .expect("canonical contact");
        let name: Option<String> = row.try_get("name").expect("name");
        let nickname: Option<String> = row.try_get("nickname").expect("nickname");
        let phone: Option<String> = row.try_get("phone_number").expect("phone");
        assert_eq!(name.as_deref(), Some("Peer"));
        assert_eq!(nickname.as_deref(), Some("LidNick"));
        assert_eq!(phone.as_deref(), Some("+420123"));
        assert_eq!(
            storage
                .canonical_remote_id("123@lid", None)
                .await
                .expect("alias"),
            Some("420123@s.whatsapp.net".to_owned())
        );
    }

    #[tokio::test]
    async fn cleanup_lid_contact_row_keeps_nickname_and_writes_missing_alias() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let now = now_ms();
        for (remote_id, name, nickname) in [
            ("555@lid", "Peer Lid", Some("LidNick")),
            ("420555@s.whatsapp.net", "Peer", None),
        ] {
            sqlx::query(
                "INSERT INTO contacts \
                 (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
                 VALUES (?, ?, ?, ?, NULL, NULL, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(remote_id)
            .bind(name)
            .bind(nickname)
            .bind(now)
            .execute(storage.pool())
            .await
            .expect("contact");
        }
        let chat = make_chat(&storage, "group-cleanup@g.us", "Team").await;
        // No chat_aliases row exists yet: cleanup must create one while merging.
        storage
            .cleanup_lid_contact_row("555@lid", Some("420555@s.whatsapp.net"))
            .await
            .expect("cleanup");
        assert_eq!(
            storage
                .canonical_remote_id("555@lid", None)
                .await
                .expect("alias"),
            Some("420555@s.whatsapp.net".to_owned())
        );
        let contacts = storage.list_contacts().await.expect("contacts");
        let canonical = contacts
            .iter()
            .find(|contact| contact.id == "420555@s.whatsapp.net")
            .expect("canonical");
        assert_eq!(canonical.name.as_deref(), Some("Peer"));
        assert_eq!(canonical.nickname.as_deref(), Some("LidNick"));
        assert!(contacts.iter().all(|contact| contact.id != "555@lid"));
        // The LID sender now resolves through the written alias to the
        // canonical contact name.
        assert_eq!(
            storage
                .notification_sender_name(chat.id, "555@lid", None)
                .await
                .expect("name")
                .as_deref(),
            Some("Peer")
        );
    }

    #[tokio::test]
    async fn contacts_reject_masked_names_and_non_person_jids() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        storage
            .upsert_contacts(vec![
                NewContact {
                    remote_id: Some("420777604766@s.whatsapp.net".to_owned()),
                    name: Some("Jakub Sixta".to_owned()),
                    phone_number: Some("+420777604766".to_owned()),
                    avatar_url: None,
                },
                NewContact {
                    remote_id: Some("120363041208266147@g.us".to_owned()),
                    name: Some("Team".to_owned()),
                    phone_number: None,
                    avatar_url: None,
                },
                NewContact {
                    remote_id: Some("123@newsletter".to_owned()),
                    name: Some("News".to_owned()),
                    phone_number: None,
                    avatar_url: None,
                },
            ])
            .await
            .expect("seed");
        // A masked placeholder from a bad sync must never overwrite a valid
        // saved name.
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some("420777604766@s.whatsapp.net".to_owned()),
                name: Some("+420∙∙∙∙∙∙∙66".to_owned()),
                phone_number: Some("+420777604766".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("masked");
        let contacts = storage.list_contacts().await.expect("contacts");
        assert_eq!(contacts.len(), 1, "{contacts:?}");
        assert_eq!(contacts[0].id, "420777604766@s.whatsapp.net");
        assert_eq!(contacts[0].name.as_deref(), Some("Jakub Sixta"));

        // A valid saved name replaces a previous masked/empty one.
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some("420777604766@s.whatsapp.net".to_owned()),
                name: Some("Jakub S.".to_owned()),
                phone_number: Some("+420777604766".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("rename");
        let contacts = storage.list_contacts().await.expect("contacts");
        assert_eq!(contacts[0].name.as_deref(), Some("Jakub S."));
    }

    #[tokio::test]
    async fn saved_contact_name_beats_push_and_refreshes_title_and_messages() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let remote = "420732938001@s.whatsapp.net";
        let chat = make_chat(&storage, remote, remote).await;
        let mut message = message_with(chat.id, "wa-push-1", "hi", 1_000);
        message.sender_id = Some(remote.to_owned());
        message.sender_name = Some("Damian Losos".to_owned());
        let message = storage.insert_message(message).await.expect("message");

        // Push name arrives first: it may be displayed while no saved name is known.
        storage
            .upsert_contacts_with_sources(vec![NewContactSync {
                remote_id: Some(remote.to_owned()),
                name: Some("Damian Losos".to_owned()),
                name_source: Some("notify".to_owned()),
                notify_name: Some("Damian Losos".to_owned()),
                phone_number: Some("+420732938001".to_owned()),
                ..NewContactSync::default()
            }])
            .await
            .expect("push sync");
        let contact = storage
            .get_contact(remote)
            .await
            .expect("contact")
            .expect("row");
        assert_eq!(contact.name.as_deref(), Some("Damian Losos"));

        // Saved address-book name arrives from the app-state contact sync:
        // contact, direct chat title and existing (valid push-name) messages
        // all move to the saved name and the outcome names them for broadcast.
        let outcome = storage
            .upsert_contacts_with_sources(vec![NewContactSync {
                remote_id: Some(remote.to_owned()),
                name: Some("Wookie <3".to_owned()),
                name_source: Some("saved".to_owned()),
                saved_name: Some("Wookie <3".to_owned()),
                notify_name: Some("Damian Losos".to_owned()),
                phone_number: Some("+420732938001".to_owned()),
                ..NewContactSync::default()
            }])
            .await
            .expect("saved sync");
        assert!(outcome.renamed_chats.contains(&chat.id), "{outcome:?}");
        assert!(
            outcome.refreshed_messages.contains(&message.id),
            "{outcome:?}"
        );
        let contact = storage
            .get_contact(remote)
            .await
            .expect("contact")
            .expect("row");
        assert_eq!(contact.name.as_deref(), Some("Wookie <3"));
        let refreshed_chat = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(refreshed_chat.title, "Wookie <3");
        let refreshed_message = storage
            .get_message(message.id)
            .await
            .expect("message")
            .expect("row");
        assert_eq!(refreshed_message.sender_name.as_deref(), Some("Wookie <3"));

        // A later push-name update must never downgrade the saved name,
        // chat title or stored sender names (only notify_name is remembered).
        let outcome = storage
            .upsert_contacts_with_sources(vec![NewContactSync {
                remote_id: Some(remote.to_owned()),
                name: Some("Damian New".to_owned()),
                name_source: Some("notify".to_owned()),
                notify_name: Some("Damian New".to_owned()),
                ..NewContactSync::default()
            }])
            .await
            .expect("push update");
        assert!(outcome.renamed_chats.is_empty(), "{outcome:?}");
        assert!(outcome.refreshed_messages.is_empty(), "{outcome:?}");
        let contact = storage
            .get_contact(remote)
            .await
            .expect("contact")
            .expect("row");
        assert_eq!(contact.name.as_deref(), Some("Wookie <3"));
        let chat_after = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(chat_after.title, "Wookie <3");
        let message_after = storage
            .get_message(message.id)
            .await
            .expect("message")
            .expect("row");
        assert_eq!(message_after.sender_name.as_deref(), Some("Wookie <3"));
        let notify_name: Option<String> =
            sqlx::query_scalar("SELECT notify_name FROM contacts WHERE remote_id = ?")
                .bind(remote)
                .fetch_one(storage.pool())
                .await
                .expect("notify");
        assert_eq!(notify_name.as_deref(), Some("Damian New"));

        // A user-custom chat title is never overwritten by a saved rename.
        sqlx::query("UPDATE chats SET title = ?, title_custom = 1 WHERE id = ?")
            .bind("Můj název")
            .bind(chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("custom");
        storage
            .upsert_contacts_with_sources(vec![NewContactSync {
                remote_id: Some(remote.to_owned()),
                name: Some("Wookie 2".to_owned()),
                name_source: Some("saved".to_owned()),
                saved_name: Some("Wookie 2".to_owned()),
                ..NewContactSync::default()
            }])
            .await
            .expect("saved rename");
        let custom_chat = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(custom_chat.title, "Můj název");
        let contact = storage
            .get_contact(remote)
            .await
            .expect("contact")
            .expect("row");
        assert_eq!(contact.name.as_deref(), Some("Wookie 2"));
    }

    #[tokio::test]
    async fn contact_alias_ids_expose_lid_twin() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = "82536487207026@lid";
        let pn = "420732938001@s.whatsapp.net";
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some(pn.to_owned()),
                name: Some("Wookie <3".to_owned()),
                phone_number: Some("+420732938001".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("contact");
        storage
            .upsert_chat_alias(lid, pn, None)
            .await
            .expect("alias");
        let contacts = storage.list_contacts().await.expect("contacts");
        let contact = contacts
            .iter()
            .find(|contact| contact.id == pn)
            .expect("canonical");
        assert_eq!(contact.alias_ids, vec![lid.to_owned()]);
        let single = storage
            .get_contact(pn)
            .await
            .expect("get")
            .expect("contact");
        assert_eq!(single.alias_ids, vec![lid.to_owned()]);
        let synced = storage.contacts_since(0, 50).await.expect("contacts since");
        let synced = synced
            .iter()
            .find(|contact| contact.id == pn)
            .expect("synced");
        assert_eq!(synced.alias_ids, vec![lid.to_owned()]);
    }

    #[tokio::test]
    async fn backfill_updates_stale_saved_name_and_repairs_opaque_token() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let now = now_ms();
        let pn = "420732938001@s.whatsapp.net";
        let opaque_pn = "420722716449@s.whatsapp.net";
        let opaque = "d5ifzkzfxtjnzas5yrrzslrzs";
        // A saved_name column already holds the real address-book name while
        // the cached display/title/messages still carry the old push name.
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, name_source, saved_name, notify_name, phone_number, updated_at) \
             VALUES (?, ?, ?, 'saved', ?, ?, ?, ?)",
        )
        .bind("c-saved")
        .bind(pn)
        .bind("Damian Losos")
        .bind("Wookie <3")
        .bind("Damian Losos")
        .bind("+420732938001")
        .bind(now)
        .execute(storage.pool())
        .await
        .expect("saved contact");
        // An older username leak: opaque token stored as the display name.
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, phone_number, updated_at) \
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind("c-opaque")
        .bind(opaque_pn)
        .bind(opaque)
        .bind("+420722716449")
        .bind(now)
        .execute(storage.pool())
        .await
        .expect("opaque contact");

        let saved_chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some(pn.to_owned()),
                title: "Damian Losos".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("saved chat");
        let opaque_chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some(opaque_pn.to_owned()),
                title: "opaque".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("opaque chat");
        // Simulate a title written by an older release before name validation.
        sqlx::query("UPDATE chats SET title = ? WHERE id = ?")
            .bind(opaque)
            .bind(opaque_chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("opaque title");
        let group = make_chat(&storage, "group@s.whatsapp.net", "Team").await;
        let mut stale = message_with(group.id, "wa-stale-saved", "hi", 1_000);
        stale.sender_id = Some(pn.to_owned());
        stale.sender_name = Some("Damian Losos".to_owned());
        let stale = storage.insert_message(stale).await.expect("stale");
        let mut leaked = message_with(group.id, "wa-opaque", "hi", 2_000);
        leaked.sender_id = Some(opaque_pn.to_owned());
        leaked.sender_name = Some(opaque.to_owned());
        let leaked = storage.insert_message(leaked).await.expect("leaked");

        let report = storage.backfill_contact_names().await.expect("backfill");
        assert!(report.refreshed_messages >= 2, "{report:?}");
        assert!(report.renamed_chats >= 2, "{report:?}");
        assert!(report.cleared_names >= 1, "{report:?}");

        let contact = storage
            .get_contact(pn)
            .await
            .expect("contact")
            .expect("row");
        assert_eq!(contact.name.as_deref(), Some("Wookie <3"));
        let saved_chat = storage
            .get_chat(saved_chat.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(saved_chat.title, "Wookie <3");
        let stale = storage
            .get_message(stale.id)
            .await
            .expect("msg")
            .expect("row");
        assert_eq!(stale.sender_name.as_deref(), Some("Wookie <3"));

        let opaque_contact = storage
            .get_contact(opaque_pn)
            .await
            .expect("opaque contact")
            .expect("row");
        assert!(opaque_contact.name.is_none(), "{opaque_contact:?}");
        let opaque_chat = storage
            .get_chat(opaque_chat.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(opaque_chat.title, "+420722716449");
        let leaked = storage
            .get_message(leaked.id)
            .await
            .expect("msg")
            .expect("row");
        assert!(leaked.sender_name.is_none(), "{leaked:?}");

        // Idempotent second pass.
        let second = storage.backfill_contact_names().await.expect("second");
        assert_eq!(second, ContactNameBackfillReport::default());
    }

    #[tokio::test]
    async fn rename_direct_chat_respects_saved_priority_and_custom_title() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let remote = "420111222333@s.whatsapp.net";
        storage
            .upsert_contacts_with_sources(vec![NewContactSync {
                remote_id: Some(remote.to_owned()),
                name: Some("Saved Name".to_owned()),
                name_source: Some("saved".to_owned()),
                saved_name: Some("Saved Name".to_owned()),
                ..NewContactSync::default()
            }])
            .await
            .expect("saved");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some(remote.to_owned()),
                title: "Saved Name".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        // A pushed name must not overwrite the stored saved name.
        storage
            .rename_direct_chat(remote, "Push Name")
            .await
            .expect("rename push");
        let unchanged = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(unchanged.title, "Saved Name");
        // Custom title is kept even when the authoritative name changes.
        sqlx::query("UPDATE chats SET title = ?, title_custom = 1 WHERE id = ?")
            .bind("Custom")
            .bind(chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("custom");
        storage
            .rename_direct_chat(remote, "Other Saved")
            .await
            .expect("rename custom");
        let unchanged = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(unchanged.title, "Custom");
    }

    #[tokio::test]
    async fn notification_and_participants_skip_masked_names() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "group@g.us", "Team").await;
        let sender = "420606666758@lid";
        let canonical = "420606666758@s.whatsapp.net";
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some(canonical.to_owned()),
                name: Some("Kubík".to_owned()),
                phone_number: Some("+420606666758".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("contact");
        storage
            .upsert_chat_alias(sender, canonical, None)
            .await
            .expect("alias");
        storage
            .replace_chat_participants(
                chat.id,
                &[ChatParticipant {
                    id: sender.to_owned(),
                    name: Some("+420∙∙∙∙∙∙∙58".to_owned()),
                    phone_number: Some("+420606666758".to_owned()),
                    admin: None,
                }],
            )
            .await
            .expect("participants");
        let participants = storage
            .list_chat_participants(chat.id)
            .await
            .expect("participants");
        assert_eq!(participants[0].name.as_deref(), Some("Kubík"));
        assert_eq!(
            storage
                .notification_sender_name(chat.id, sender, None)
                .await
                .expect("name")
                .as_deref(),
            Some("Kubík")
        );
        let sources = storage
            .mention_name_sources(chat.id)
            .await
            .expect("mentions");
        assert!(sources
            .iter()
            .all(|source| source.name.as_deref() != Some("+420∙∙∙∙∙∙∙58")));
        assert!(sources
            .iter()
            .any(|source| { source.id == sender && source.name.as_deref() == Some("Kubík") }));
    }

    #[tokio::test]
    async fn backfill_contact_names_repairs_live_fixtures_and_is_idempotent() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let now = now_ms();
        // Fixtures matching the live findings: a masked canonical PN row with
        // a valid LID alias name, a masked phone with no alias, group/channel
        // contact rows, a direct chat with a masked title, one showing a cached
        // push name and one user-customized title.
        let contact_rows: [(&str, &str, &str, Option<&str>); 6] = [
            (
                "c-pn",
                "420777604766@s.whatsapp.net",
                "+420∙∙∙∙∙∙∙66",
                Some("+420777604766"),
            ),
            (
                "c-lid",
                "60730988560527@lid",
                "Jakub Sixta",
                Some("+420777604766"),
            ),
            ("c-group", "120363041208266147@g.us", "Team", None),
            ("c-news", "123@newsletter", "News", None),
            ("c-status", "status@broadcast", "Status", None),
            (
                "c-masked",
                "420777600000@s.whatsapp.net",
                "+420∙∙∙∙∙∙∙00",
                Some("+420777600000"),
            ),
        ];
        for (id, remote_id, name, phone) in contact_rows {
            sqlx::query(
                "INSERT INTO contacts \
                 (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
                 VALUES (?, ?, ?, NULL, ?, NULL, ?)",
            )
            .bind(id)
            .bind(remote_id)
            .bind(name)
            .bind(phone)
            .bind(now)
            .execute(storage.pool())
            .await
            .expect("contact");
        }
        storage
            .write_chat_alias("60730988560527@lid", "420777604766@s.whatsapp.net", None)
            .await
            .expect("alias");
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
             VALUES (?, ?, ?, NULL, ?, NULL, ?)",
        )
        .bind("c-push")
        .bind("420111@s.whatsapp.net")
        .bind("Jana Maršálová")
        .bind("+420111")
        .bind(now)
        .execute(storage.pool())
        .await
        .expect("push contact");
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
             VALUES (?, ?, ?, NULL, ?, NULL, ?)",
        )
        .bind("c-custom")
        .bind("420333@s.whatsapp.net")
        .bind("Contact Saved")
        .bind("+420333")
        .bind(now)
        .execute(storage.pool())
        .await
        .expect("custom contact");
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
             VALUES (?, ?, ?, NULL, ?, NULL, ?)",
        )
        .bind("c-legacy")
        .bind("420444@s.whatsapp.net")
        .bind("Legacy Saved")
        .bind("+420444")
        .bind(now)
        .execute(storage.pool())
        .await
        .expect("legacy contact");
        // The LID row carries a user-set nickname that must move to the
        // canonical PN row when the duplicate is deleted.
        sqlx::query("UPDATE contacts SET nickname = ? WHERE id = ?")
            .bind("JakNick")
            .bind("c-lid")
            .execute(storage.pool())
            .await
            .expect("lid nickname");

        let masked_chat = make_chat(&storage, "420777604766@s.whatsapp.net", "tmp").await;
        let push_chat = make_chat(&storage, "420111@s.whatsapp.net", "tmp").await;
        let custom_remote_chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("420333@s.whatsapp.net".to_owned()),
                title: "My Custom Title".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("custom chat");
        let legacy_custom_chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("420444@s.whatsapp.net".to_owned()),
                title: "My Legacy Custom".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("legacy custom-looking chat");
        sqlx::query("UPDATE chats SET title = ?, title_custom = 1 WHERE id = ?")
            .bind("My Custom Title")
            .bind(custom_remote_chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("custom title");
        sqlx::query("UPDATE chats SET title = ? WHERE id = ?")
            .bind("My Legacy Custom")
            .bind(legacy_custom_chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("legacy title with default title_custom=0");
        sqlx::query("UPDATE chats SET title = ? WHERE id = ?")
            .bind("+420∙∙∙∙∙∙∙66")
            .bind(masked_chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("masked title");
        sqlx::query("UPDATE chats SET title = ? WHERE id = ?")
            .bind("Blbýsek 💀")
            .bind(push_chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("push title");

        let group = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("120363041208266147@g.us".to_owned()),
                title: "Team".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("group");
        let mut masked_message = message_with(group.id, "wa-masked-sender", "hi", 1_000);
        masked_message.sender_id = Some("420777604766@s.whatsapp.net".to_owned());
        masked_message.sender_name = Some("+420∙∙∙∙∙∙∙66".to_owned());
        storage
            .insert_message(masked_message)
            .await
            .expect("message");

        let report = storage.backfill_contact_names().await.expect("backfill");
        assert_eq!(report.dropped_non_person, 3);
        assert_eq!(report.merged_lid_duplicates, 1);
        assert_eq!(report.cleared_names, 2);
        assert_eq!(report.refreshed_messages, 1);
        assert_eq!(report.renamed_chats, 3);

        let contacts = storage.list_contacts().await.expect("contacts");
        let canonical = contacts
            .iter()
            .find(|contact| contact.id == "420777604766@s.whatsapp.net")
            .expect("canonical");
        assert_eq!(canonical.name.as_deref(), Some("Jakub Sixta"));
        assert_eq!(canonical.nickname.as_deref(), Some("JakNick"));
        assert_eq!(canonical.phone_number.as_deref(), Some("+420777604766"));
        assert!(contacts
            .iter()
            .all(|contact| contact.id != "60730988560527@lid"));
        assert!(contacts
            .iter()
            .all(|contact| !is_non_person_jid(&contact.id)));
        let masked_only = contacts
            .iter()
            .find(|contact| contact.id == "420777600000@s.whatsapp.net")
            .expect("masked-only row kept without name");
        assert!(masked_only.name.is_none());
        let lid_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM contacts WHERE remote_id = ?")
            .bind("60730988560527@lid")
            .fetch_one(storage.pool())
            .await
            .expect("lid count");
        assert_eq!(lid_rows, 0);
        assert_eq!(
            storage
                .canonical_remote_id("60730988560527@lid", None)
                .await
                .expect("alias"),
            Some("420777604766@s.whatsapp.net".to_owned())
        );

        let masked_title = storage
            .get_chat(masked_chat.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(masked_title.title, "Jakub Sixta");
        let push_title = storage
            .get_chat(push_chat.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(push_title.title, "Jana Maršálová");
        let custom_title = storage
            .get_chat(custom_remote_chat.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(custom_title.title, "My Custom Title");
        // Legacy rows all default title_custom=0, so a pre-existing custom
        // title is repaired once to the valid saved contact name (documented
        // policy). Rows with title_custom=1 above are preserved.
        let legacy_title = storage
            .get_chat(legacy_custom_chat.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(legacy_title.title, "Legacy Saved");

        let messages = storage
            .list_messages(group.id, None, 10, false, None)
            .await
            .expect("messages");
        assert_eq!(
            messages.messages[0].sender_name.as_deref(),
            Some("Jakub Sixta")
        );

        // Idempotent: a second run changes nothing.
        let second = storage
            .backfill_contact_names()
            .await
            .expect("backfill again");
        assert_eq!(second, ContactNameBackfillReport::default());
    }

    #[tokio::test]
    async fn backfill_contact_names_repairs_instagram_emoji_sender_names_on_open() {
        let (_dir, manager, user, key, storage) = encrypted_storage().await;
        let group = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("ig-thread-47404666609".to_owned()),
                title: "Silvestr😝🥂".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Instagram,
                account_id: None,
            })
            .await
            .expect("group");
        storage
            .replace_chat_participants(
                group.id,
                &[ChatParticipant {
                    id: "47404666609".to_owned(),
                    name: Some("🥔".to_owned()),
                    phone_number: None,
                    admin: None,
                }],
            )
            .await
            .expect("participants");

        let mut null_name = message_with(group.id, "ig-null", "one", 1_000);
        null_name.sender_id = Some("47404666609".to_owned());
        null_name.sender_name = None;
        let null_name = storage.insert_message(null_name).await.expect("null");
        let mut empty_name = message_with(group.id, "ig-empty", "two", 2_000);
        empty_name.sender_id = Some("47404666609".to_owned());
        empty_name.sender_name = Some(String::new());
        let empty_name = storage.insert_message(empty_name).await.expect("empty");
        let mut masked_name = message_with(group.id, "ig-masked", "three", 3_000);
        masked_name.sender_id = Some("47404666609".to_owned());
        masked_name.sender_name = Some("+420∙∙∙∙∙∙∙66".to_owned());
        let masked_name = storage.insert_message(masked_name).await.expect("masked");
        let mut numeric_name = message_with(group.id, "ig-numeric", "four", 4_000);
        numeric_name.sender_id = Some("47404666609".to_owned());
        numeric_name.sender_name = Some("47404666609".to_owned());
        let numeric_name = storage.insert_message(numeric_name).await.expect("numeric");
        let mut valid_name = message_with(group.id, "ig-valid", "five", 5_000);
        valid_name.sender_id = Some("47404666609".to_owned());
        valid_name.sender_name = Some("Karel".to_owned());
        let valid_name = storage.insert_message(valid_name).await.expect("valid");
        let mut unknown_sender = message_with(group.id, "ig-unknown", "six", 6_000);
        unknown_sender.sender_id = Some("99999999999".to_owned());
        unknown_sender.sender_name = None;
        let unknown_sender = storage
            .insert_message(unknown_sender)
            .await
            .expect("unknown sender");
        let mut invalid_only = message_with(group.id, "ig-invalid", "seven", 7_000);
        invalid_only.sender_id = Some("88888888888".to_owned());
        invalid_only.sender_name = Some("+420∙∙∙∙∙∙∙12".to_owned());
        let invalid_only = storage
            .insert_message(invalid_only)
            .await
            .expect("invalid only");

        // Emoji-only contact names survive the same normalization.
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some("ig-contact-emoji".to_owned()),
                name: Some("🌸".to_owned()),
                phone_number: None,
                avatar_url: None,
            }])
            .await
            .expect("emoji contact");
        assert_eq!(
            storage
                .get_contact("ig-contact-emoji")
                .await
                .expect("contact")
                .and_then(|contact| contact.name)
                .as_deref(),
            Some("🌸")
        );

        // Reopen: the idempotent backfill fills missing/invalid sender names
        // from chat_participants and keeps valid names untouched.
        drop(storage);
        manager.clear().await;
        let reopened = manager
            .open(&user, Some(key.clone()))
            .await
            .expect("reopen");
        for (id, expected) in [
            (null_name.id, Some("🥔")),
            (empty_name.id, Some("🥔")),
            (masked_name.id, Some("🥔")),
            (numeric_name.id, Some("🥔")),
            (valid_name.id, Some("Karel")),
            (unknown_sender.id, None),
            (invalid_only.id, None),
        ] {
            let message = reopened
                .get_message(id)
                .await
                .expect("message")
                .expect("row");
            assert_eq!(message.sender_name.as_deref(), expected, "{id}");
        }
        assert_eq!(
            reopened
                .notification_sender_name(group.id, "47404666609", None)
                .await
                .expect("notification name")
                .as_deref(),
            Some("🥔")
        );
        let participants = reopened
            .list_chat_participants(group.id)
            .await
            .expect("participants");
        assert_eq!(participants[0].name.as_deref(), Some("🥔"));
        let contact = reopened
            .get_contact("ig-contact-emoji")
            .await
            .expect("contact")
            .expect("row");
        assert_eq!(contact.name.as_deref(), Some("🌸"));

        let second = reopened
            .backfill_contact_names()
            .await
            .expect("second backfill");
        assert_eq!(second, ContactNameBackfillReport::default());
    }

    #[tokio::test]
    async fn participant_ingest_backfills_missing_sender_names_from_emoji_names() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let group = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("ig-thread-live".to_owned()),
                title: "Silvestr😝🥂".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Instagram,
                account_id: None,
            })
            .await
            .expect("group");
        let mut missing = message_with(group.id, "ig-live-1", "hi", 1_000);
        missing.sender_id = Some("47404666609".to_owned());
        missing.sender_name = None;
        let missing = storage.insert_message(missing).await.expect("missing");
        let mut placeholder = message_with(group.id, "ig-live-2", "hello", 2_000);
        placeholder.sender_id = Some("47404666609".to_owned());
        placeholder.sender_name = Some("d5ifzkzfxtjnzas5yrrzslrzs".to_owned());
        let placeholder = storage
            .insert_message(placeholder)
            .await
            .expect("placeholder");
        let mut valid = message_with(group.id, "ig-live-3", "yo", 3_000);
        valid.sender_id = Some("47404666609".to_owned());
        valid.sender_name = Some("Karel".to_owned());
        let valid = storage.insert_message(valid).await.expect("valid");

        let changed = storage
            .replace_chat_participants(
                group.id,
                &[ChatParticipant {
                    id: "47404666609".to_owned(),
                    name: Some("🥔".to_owned()),
                    phone_number: None,
                    admin: None,
                }],
            )
            .await
            .expect("participants");
        assert!(changed.contains(&missing.id), "{changed:?}");
        assert!(changed.contains(&placeholder.id), "{changed:?}");
        assert!(!changed.contains(&valid.id), "{changed:?}");
        for (id, expected) in [
            (missing.id, Some("🥔")),
            (placeholder.id, Some("🥔")),
            (valid.id, Some("Karel")),
        ] {
            let message = storage
                .get_message(id)
                .await
                .expect("message")
                .expect("row");
            assert_eq!(message.sender_name.as_deref(), expected, "{id}");
        }

        // A membership delta upserts the participant and the same backfill.
        let mut missing_delta = message_with(group.id, "ig-live-4", "hey", 4_000);
        missing_delta.sender_id = Some("555000111".to_owned());
        missing_delta.sender_name = Some(String::new());
        let missing_delta = storage
            .insert_message(missing_delta)
            .await
            .expect("missing delta");
        let changed = storage
            .upsert_chat_participants(
                group.id,
                &[ChatParticipant {
                    id: "555000111".to_owned(),
                    name: Some("😜🍾".to_owned()),
                    phone_number: None,
                    admin: None,
                }],
            )
            .await
            .expect("upsert participants");
        assert_eq!(changed, vec![missing_delta.id]);
        let message = storage
            .get_message(missing_delta.id)
            .await
            .expect("message")
            .expect("row");
        assert_eq!(message.sender_name.as_deref(), Some("😜🍾"));
    }

    #[tokio::test]
    async fn backfill_phone_fallback_merges_nickname_and_writes_alias() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let now = now_ms();
        for (id, remote_id, name, nickname, phone) in [
            (
                "c-pn-phone",
                "420666111222@s.whatsapp.net",
                "Honza Novák",
                Some("CanonNick"),
                "+420666111222",
            ),
            (
                "c-lid-phone",
                "888111222333@lid",
                "Honza Lid",
                Some("LidNick"),
                "+420666111222",
            ),
        ] {
            sqlx::query(
                "INSERT INTO contacts \
                 (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
                 VALUES (?, ?, ?, ?, ?, NULL, ?)",
            )
            .bind(id)
            .bind(remote_id)
            .bind(name)
            .bind(nickname)
            .bind(phone)
            .bind(now)
            .execute(storage.pool())
            .await
            .expect("contact");
        }
        let chat = make_chat(&storage, "group-phone-fallback@g.us", "Team").await;
        // No chat_aliases row: the merge is driven by the shared phone number.
        let report = storage.backfill_contact_names().await.expect("backfill");
        assert_eq!(report.merged_lid_duplicates, 1);
        assert_eq!(
            storage
                .canonical_remote_id("888111222333@lid", None)
                .await
                .expect("alias"),
            Some("420666111222@s.whatsapp.net".to_owned())
        );
        let contacts = storage.list_contacts().await.expect("contacts");
        let canonical = contacts
            .iter()
            .find(|contact| contact.id == "420666111222@s.whatsapp.net")
            .expect("canonical");
        assert_eq!(canonical.name.as_deref(), Some("Honza Novák"));
        // Existing canonical nickname wins over the LID nickname.
        assert_eq!(canonical.nickname.as_deref(), Some("CanonNick"));
        assert!(contacts
            .iter()
            .all(|contact| contact.id != "888111222333@lid"));
        // LID sender resolves through the newly written alias.
        assert_eq!(
            storage
                .notification_sender_name(chat.id, "888111222333@lid", None)
                .await
                .expect("name")
                .as_deref(),
            Some("Honza Novák")
        );
    }

    #[tokio::test]
    async fn backfill_contact_names_runs_when_storage_opens() {
        let (_dir, manager, user, key, storage) = encrypted_storage().await;
        let now = now_ms();
        for (id, remote_id, name) in [
            ("c-group-open", "120363041208266147@g.us", "Team"),
            (
                "c-mask-open",
                "420777600001@s.whatsapp.net",
                "+420∙∙∙∙∙∙∙01",
            ),
        ] {
            sqlx::query(
                "INSERT INTO contacts \
                 (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
                 VALUES (?, ?, ?, NULL, ?, NULL, ?)",
            )
            .bind(id)
            .bind(remote_id)
            .bind(name)
            .bind(if id == "c-mask-open" {
                Some("+420777600001")
            } else {
                None
            })
            .bind(now)
            .execute(storage.pool())
            .await
            .expect("contact");
        }
        drop(storage);
        manager.clear().await;
        let reopened = manager
            .open(&user, Some(key.clone()))
            .await
            .expect("reopen");
        let contacts = reopened.list_contacts().await.expect("contacts");
        assert!(contacts
            .iter()
            .all(|contact| !is_non_person_jid(&contact.id)));
        let masked = contacts
            .iter()
            .find(|contact| contact.id == "420777600001@s.whatsapp.net")
            .expect("masked row");
        assert!(masked.name.is_none());
    }

    #[tokio::test]
    async fn repair_lid_metadata_resolves_a_lid_title_through_the_alias() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "123").await;
        sqlx::query(
            "INSERT INTO contacts \
             (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
             VALUES (?, ?, ?, NULL, ?, NULL, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind("420123@s.whatsapp.net")
        .bind("Peer")
        .bind("+420123")
        .bind(now_ms())
        .execute(storage.pool())
        .await
        .expect("contact");
        storage
            .write_chat_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("alias");

        storage.repair_lid_metadata().await.expect("repair");

        let chat = storage.get_chat(lid.id).await.expect("chat").expect("some");
        assert_eq!(chat.title, "Peer");
    }

    #[tokio::test]
    async fn pre_existing_alias_still_merges_and_second_learn_is_idempotent() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "Peer").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "Peer").await;
        storage
            .insert_message(message_with(lid.id, "wa-lid", "stranded", 1_000))
            .await
            .expect("message");
        // The alias row already exists (learned by an older build or an event
        // before the other chat existed); the merge must still run.
        storage
            .write_chat_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("alias");
        assert_eq!(count_messages(&storage, pn.id).await, 0);

        let outcome = storage
            .learn_lid_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("learn");
        assert_eq!(outcome.merged_chat_id, Some(lid.id));
        assert_eq!(outcome.canonical_chat_id, Some(pn.id));
        assert!(storage.get_chat(lid.id).await.expect("chat").is_none());
        assert_eq!(count_messages(&storage, pn.id).await, 1);

        // A second learn finds no LID chat left and is a no-op.
        let again = storage
            .learn_lid_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("learn again");
        assert_eq!(again.merged_chat_id, None);
        assert_eq!(count_messages(&storage, pn.id).await, 1);
        let alias_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chat_aliases")
            .fetch_one(storage.pool())
            .await
            .expect("alias count");
        assert_eq!(alias_count, 1);
        assert_eq!(
            storage
                .deleted_chats_since(0, 100)
                .await
                .expect("deletions")
                .len(),
            1
        );
    }

    #[tokio::test]
    async fn contact_identity_and_rename_resolve_through_the_alias() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let lid = make_chat(&storage, "123@lid", "123").await;
        let pn = make_chat(&storage, "420123@s.whatsapp.net", "+420123").await;
        let now = now_ms();
        for (remote_id, name, phone) in [
            ("123@lid", None, Some("+123")),
            ("420123@s.whatsapp.net", Some("Peer"), Some("+420123")),
        ] {
            sqlx::query(
                "INSERT INTO contacts \
                 (id, remote_id, name, nickname, phone_number, avatar_url, updated_at) \
                 VALUES (?, ?, ?, NULL, ?, NULL, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(remote_id)
            .bind(name)
            .bind(phone)
            .bind(now)
            .execute(storage.pool())
            .await
            .expect("contact");
        }
        storage
            .learn_lid_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("learn");
        assert!(storage.get_chat(lid.id).await.expect("chat").is_none());

        let merged = storage.get_chat(pn.id).await.expect("chat").expect("some");
        assert_eq!(merged.title, "Peer");
        let (name, phone) = storage
            .direct_participant_identity(merged.id, "123@lid", None)
            .await
            .expect("identity");
        assert_eq!(name.as_deref(), Some("Peer"));
        assert_eq!(phone.as_deref(), Some("+420123"));

        // A saved contact event for the LID lands on the canonical row, never
        // keeping the LID digits as a phone number.
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some("123@lid".to_owned()),
                name: Some("Peer Updated".to_owned()),
                phone_number: Some("+123".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("contact upsert");
        let contacts = storage.list_contacts().await.expect("contacts");
        let canonical = contacts
            .iter()
            .find(|contact| contact.id == "420123@s.whatsapp.net")
            .expect("canonical contact");
        assert_eq!(canonical.name.as_deref(), Some("Peer Updated"));
        assert_eq!(canonical.phone_number.as_deref(), Some("+420123"));
        let (name, _) = storage
            .direct_participant_identity(merged.id, "123@lid", None)
            .await
            .expect("identity");
        assert_eq!(name.as_deref(), Some("Peer Updated"));

        // rename_direct_chat called with the LID repairs the canonical chat.
        let lid2 = make_chat(&storage, "555@lid", "555@lid").await;
        let pn2 = make_chat(&storage, "420555@s.whatsapp.net", "+420555").await;
        storage
            .learn_lid_alias("555@lid", "420555@s.whatsapp.net", None)
            .await
            .expect("learn second");
        assert!(storage.get_chat(lid2.id).await.expect("chat").is_none());
        storage
            .rename_direct_chat("555@lid", "Alice")
            .await
            .expect("rename");
        let renamed = storage.get_chat(pn2.id).await.expect("chat").expect("some");
        assert_eq!(renamed.title, "Alice");
    }

    #[tokio::test]
    async fn startup_reconciliation_respects_account_scopes() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let accounts = [Uuid::new_v4(), Uuid::new_v4()];
        let mut pairs = Vec::new();
        for account_id in accounts {
            let lid_chat = storage
                .upsert_chat(NewChat {
                    id: None,
                    remote_id: Some("123@lid".to_owned()),
                    title: "Peer".to_owned(),
                    kind: ChatKind::Direct,
                    avatar_url: None,
                    source: Source::Whatsapp,
                    account_id: Some(account_id),
                })
                .await
                .expect("lid chat");
            storage
                .upsert_chat(NewChat {
                    id: None,
                    remote_id: Some("420123@s.whatsapp.net".to_owned()),
                    title: "Peer".to_owned(),
                    kind: ChatKind::Direct,
                    avatar_url: None,
                    source: Source::Whatsapp,
                    account_id: Some(account_id),
                })
                .await
                .expect("pn chat");
            storage
                .insert_message(message_with(
                    lid_chat.id,
                    &format!("wa-{account_id}"),
                    "hi",
                    1_000,
                ))
                .await
                .expect("message");
            storage
                .write_chat_alias("123@lid", "420123@s.whatsapp.net", Some(account_id))
                .await
                .expect("alias");
            pairs.push((account_id, lid_chat.id));
        }
        let report = storage.reconcile_lid_aliases().await.expect("reconcile");
        assert_eq!(report.merged, accounts.len());
        for (account_id, lid_id) in pairs {
            assert!(storage.get_chat(lid_id).await.expect("chat").is_none());
            let pn = storage
                .get_chat_by_remote_id_scoped("420123@s.whatsapp.net", Some(account_id))
                .await
                .expect("pn lookup")
                .expect("canonical");
            assert_eq!(count_messages(&storage, pn.id).await, 1);
        }
    }

    #[test]
    fn extract_links_labels_hosts_trims_punctuation_and_dedupes() {
        let links = extract_links(
            "see https://www.Example.com/a/b?q=1). and http://user:pw@news.example.org:8080/x, also HTTPS://example.net/y!",
        );
        let pairs: Vec<(&str, &str)> = links
            .iter()
            .map(|link| (link.url.as_str(), link.label.as_str()))
            .collect();
        assert_eq!(
            pairs,
            vec![
                ("https://www.Example.com/a/b?q=1", "example.com"),
                ("http://user:pw@news.example.org:8080/x", "news.example.org"),
                ("HTTPS://example.net/y", "example.net"),
            ]
        );

        let repeated =
            extract_links("https://example.com/a https://example.com/a <https://b.example/x>");
        assert_eq!(repeated.len(), 2);
        assert_eq!(repeated[0].url, "https://example.com/a");
        assert_eq!(repeated[1].url, "https://b.example/x");
        assert_eq!(
            extract_links("no links here @user"),
            Vec::<ExtractedLink>::new()
        );
        assert_eq!(extract_links("https://"), Vec::<ExtractedLink>::new());
        assert_eq!(
            extract_links("https://x"),
            vec![ExtractedLink {
                url: "https://x".to_owned(),
                label: "x".to_owned(),
            }]
        );
    }

    #[tokio::test]
    async fn chat_media_hides_view_once_text_and_its_links() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-once-text", "Once text").await;
        let normal = new_message(chat.id, "normal https://example.com/ok", 1_000);
        let normal = storage.insert_message(normal).await.expect("normal");
        let mut once = new_message(chat.id, "secret https://example.com/secret", 2_000);
        once.view_once = true;
        storage.insert_message(once).await.expect("once");

        let page = storage
            .list_chat_media(chat.id, ChatMediaFilter::All, None, 60)
            .await
            .expect("media");
        assert_eq!(page.counts.all, 1);
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].message_id, normal.id);
        assert_eq!(page.items[0].url.as_deref(), Some("https://example.com/ok"));
        assert_eq!(
            page.items[0].text.as_deref(),
            Some("normal https://example.com/ok")
        );
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn chat_media_cache_refreshes_on_mutations_and_bounds_entries() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-cache-media", "Cache media").await;
        let link = storage
            .insert_message(new_message(
                chat.id,
                "see https://example.com/cached",
                1_000,
            ))
            .await
            .expect("link");
        let first = storage
            .list_chat_media(chat.id, ChatMediaFilter::All, None, 60)
            .await
            .expect("first");
        assert_eq!(first.counts.link, 1);
        assert_eq!(first.items.len(), 1);
        assert!(storage
            .chat_media_cache
            .lock()
            .expect("cache")
            .entries
            .contains_key(&chat.id));

        // A new message invalidates the cached index.
        let image = storage
            .insert_media(
                NewMedia {
                    id: None,
                    kind: MediaKind::Image,
                    mime_type: "image/png".to_owned(),
                    file_name: Some("new.png".to_owned()),
                    width: None,
                    height: None,
                    duration_ms: None,
                    view_once: false,
                    ephemeral: false,
                    expires_at: None,
                    voice_note: false,
                    waveform: None,
                    transcription: None,
                    transcription_status: None,
                },
                b"png",
            )
            .await
            .expect("image");
        let photo = storage
            .insert_message(NewMessage {
                client_id: None,
                remote_id: Some("remote-photo".to_owned()),
                kind: MessageKind::Image,
                media_id: Some(image.id),
                ..new_message(chat.id, "", 2_000)
            })
            .await
            .expect("photo");
        let second = storage
            .list_chat_media(chat.id, ChatMediaFilter::All, None, 60)
            .await
            .expect("second");
        assert_eq!(second.counts.all, 2);
        assert_eq!(second.counts.photo, 1);

        // Deleting the photo invalidates again and removes it from counts.
        storage
            .mark_deleted(photo.id, Some("removed"))
            .await
            .expect("delete photo");
        let third = storage
            .list_chat_media(chat.id, ChatMediaFilter::All, None, 60)
            .await
            .expect("third");
        assert_eq!(third.counts.all, 1);
        assert_eq!(third.counts.photo, 0);

        // A new view-once message must not leak into the listing or counts.
        let mut once = new_message(chat.id, "secret https://example.com/once", 3_000);
        once.remote_id = Some("remote-once".to_owned());
        once.view_once = true;
        storage.insert_message(once).await.expect("view once");
        let fourth = storage
            .list_chat_media(chat.id, ChatMediaFilter::All, None, 60)
            .await
            .expect("fourth");
        assert_eq!(fourth.counts.all, 1);
        assert_eq!(fourth.counts.link, 1);
        assert!(!fourth
            .items
            .iter()
            .any(|item| item.url.as_deref() == Some("https://example.com/once")));

        // Deleting the remaining link empties the tab.
        storage
            .mark_deleted(link.id, None)
            .await
            .expect("delete link");
        let fifth = storage
            .list_chat_media(chat.id, ChatMediaFilter::All, None, 60)
            .await
            .expect("fifth");
        assert_eq!(fifth.counts.all, 0);
        assert_eq!(fifth.items.len(), 0);

        // A bad cursor is rejected before the chat is scanned or cached.
        let fresh = make_chat(&storage, "jid-bad-cursor", "Bad cursor").await;
        storage
            .insert_message(new_message(fresh.id, "https://example.com/fresh", 1_000))
            .await
            .expect("fresh message");
        let error = storage
            .list_chat_media(fresh.id, ChatMediaFilter::All, Some("not-a-cursor"), 60)
            .await
            .expect_err("invalid cursor");
        assert_eq!(error.code(), "bad_request");
        assert!(!storage
            .chat_media_cache
            .lock()
            .expect("cache")
            .entries
            .contains_key(&fresh.id));

        // The cache is bounded: older chats are evicted as new ones are read.
        for index in 0..12 {
            let chat = make_chat(
                &storage,
                &format!("jid-cache-bound-{index}"),
                &format!("Bound {index}"),
            )
            .await;
            storage
                .insert_message(new_message(chat.id, "hello", 1_000))
                .await
                .expect("message");
            storage
                .list_chat_media(chat.id, ChatMediaFilter::All, None, 60)
                .await
                .expect("media");
        }
        let entries = storage
            .chat_media_cache
            .lock()
            .expect("cache")
            .entries
            .len();
        assert!(
            entries <= CHAT_MEDIA_CACHE_CHATS,
            "cache kept {entries} chats"
        );
    }

    #[tokio::test]
    async fn chat_aliases_only_point_from_a_lid_to_a_phone_jid() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        assert!(storage
            .upsert_chat_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("alias"));
        assert_eq!(
            storage
                .canonical_remote_id("123@lid", None)
                .await
                .expect("lookup")
                .as_deref(),
            Some("420123@s.whatsapp.net")
        );
        // A LID target (or a non-LID source) is refused: no alias loops.
        assert!(!storage
            .upsert_chat_alias("456@lid", "789@lid", None)
            .await
            .expect("refused"));
        assert!(!storage
            .upsert_chat_alias("420123@s.whatsapp.net", "456@lid", None)
            .await
            .expect("refused"));
        assert_eq!(
            storage
                .canonical_remote_id("456@lid", None)
                .await
                .expect("lookup"),
            None
        );
    }

    #[tokio::test]
    async fn linked_caption_for_finds_late_caption_without_time_window() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-late-link", "Late").await;
        let base_ms = now_ms() - 20 * 60 * 1000;
        let mut media = new_message(chat.id, "", base_ms);
        media.kind = MessageKind::Image;
        media.direction = Direction::Outgoing;
        media.status = DeliveryStatus::Sent;
        media.text = None;
        media.remote_id = Some("late-media-row".to_owned());
        media.raw_metadata = Some(serde_json::json!({
            "media_group_id": "late-storage-group",
            "media_group_role": "media",
        }));
        let media = storage.insert_message(media).await.expect("media");
        for index in 0..70_i64 {
            let mut filler = new_message(
                chat.id,
                &format!("filler {index}"),
                base_ms + (index + 1) * 1000,
            );
            filler.direction = Direction::Outgoing;
            filler.status = DeliveryStatus::Sent;
            storage.insert_message(filler).await.expect("filler");
        }
        let mut caption = new_message(chat.id, "late stored caption", now_ms());
        caption.direction = Direction::Outgoing;
        caption.status = DeliveryStatus::Sent;
        caption.remote_id = Some("late-caption-row".to_owned());
        caption.client_id = None;
        caption.raw_metadata = Some(serde_json::json!({
            "media_group_id": "late-storage-group",
            "media_group_role": "caption",
            "caption_of": media.id.to_string(),
        }));
        let caption = storage.insert_message(caption).await.expect("caption");
        let found = storage
            .linked_caption_for(&media)
            .await
            .expect("lookup")
            .expect("late caption found without timestamp window");
        assert_eq!(found.id, caption.id);
    }
    #[test]
    fn atomic_write_private_uses_unique_temp_names_under_concurrency() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("shared.bin");
        let mut handles = Vec::new();
        for index in 0..16u8 {
            let target = target.clone();
            handles.push(std::thread::spawn(move || {
                let bytes = vec![index; 4096];
                for _ in 0..8 {
                    atomic_write_private(&target, &bytes).expect("atomic write");
                }
            }));
        }
        for handle in handles {
            handle.join().expect("writer thread");
        }
        let bytes = std::fs::read(&target).expect("final file");
        assert_eq!(bytes.len(), 4096);
        assert!(bytes.iter().all(|byte| *byte == bytes[0]));
        let leftovers: Vec<_> = std::fs::read_dir(dir.path())
            .expect("read dir")
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp."))
            .collect();
        assert!(
            leftovers.is_empty(),
            "unique temp files must be renamed/removed"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&target)
                .expect("metadata")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
    }

    #[tokio::test]
    async fn sender_avatar_stale_window_is_served_but_transient_sidecar_expires_cleanly() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let sender = "stale-sender@s.whatsapp.net";
        let base = vec![1u8, 2, 3, 4];
        let variant = vec![9u8, 8, 7];
        let digest = "0123456789abcdef";

        storage
            .store_sender_avatar(sender, &base)
            .expect("sender store");
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(sender),
            Some((base.clone(), SenderAvatarFreshness::Fresh))
        );
        assert!(!storage.cached_sender_avatar_is_stale(sender));
        storage
            .store_sender_avatar_variant(sender, 64, &variant, digest)
            .expect("sender variant");

        let base_path = storage
            .paths
            .sender_avatar_file(sender)
            .expect("sender base path");
        // Older than the 7-day fresh window but younger than the 30-day cache
        // max: still served, now marked stale for background refresh.
        let stale = SystemTime::now() - Duration::from_secs(8 * 24 * 60 * 60);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&base_path)
            .expect("open sender base")
            .set_modified(stale)
            .expect("backdate sender base");
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(sender),
            Some((base.clone(), SenderAvatarFreshness::Stale))
        );
        assert!(storage.cached_sender_avatar_is_stale(sender));
        assert_eq!(storage.cached_sender_avatar(sender), Some(base.clone()));
        assert_eq!(
            storage.cached_sender_avatar_variant(sender, 64, digest),
            Some(variant.clone()),
            "stale sender base keeps its resized variant servable"
        );

        // A failed stale refresh shortens the cache lifetime to back off, but
        // the shortened 90s window is measured from now so the old stale bytes
        // remain servable instead of expiring immediately.
        storage.shorten_sender_avatar_ttl(sender, AVATAR_TRANSIENT_MISS_TTL);
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(sender),
            Some((base.clone(), SenderAvatarFreshness::Fresh))
        );
        assert!(!storage.cached_sender_avatar_is_stale(sender));
        assert_eq!(storage.cached_sender_avatar(sender), Some(base.clone()));
        assert_eq!(
            storage.cached_sender_avatar_variant(sender, 64, digest),
            Some(variant.clone()),
            "shortened stale base still serves its resized variant during backoff"
        );
        let ttl_path = storage
            .paths
            .sender_avatar_ttl_file(sender)
            .expect("sender ttl path");
        assert_eq!(
            std::fs::read_to_string(&ttl_path).expect("ttl"),
            AVATAR_TRANSIENT_MISS_TTL.as_secs().to_string()
        );
        assert_eq!(
            std::fs::metadata(&base_path)
                .expect("metadata")
                .modified()
                .expect("mtime"),
            stale,
            "backoff must not refresh the original base fetch mtime"
        );

        // After the 90s backoff (sidecar mtime) the entry expires, so the next
        // request retries while the original base age stays untouched.
        let backoff_expired =
            SystemTime::now() - Duration::from_secs(AVATAR_TRANSIENT_MISS_TTL.as_secs() + 5);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&ttl_path)
            .expect("open sender ttl")
            .set_modified(backoff_expired)
            .expect("expire backoff");
        assert_eq!(storage.cached_sender_avatar_with_freshness(sender), None);
        assert!(storage.cached_sender_avatar(sender).is_none());
        assert!(storage
            .cached_sender_avatar_variant(sender, 64, digest)
            .is_none());

        // Past the 30-day sender cache lifetime (no sidecar) the bytes and
        // variant expire.
        std::fs::remove_file(&ttl_path).expect("remove ttl sidecar");
        let expired = SystemTime::now() - Duration::from_secs(31 * 24 * 60 * 60);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&base_path)
            .expect("open sender base")
            .set_modified(expired)
            .expect("expire sender base");
        assert_eq!(storage.cached_sender_avatar_with_freshness(sender), None);
        assert!(storage.cached_sender_avatar(sender).is_none());
        assert!(storage
            .cached_sender_avatar_variant(sender, 64, digest)
            .is_none());

        // A transient TTL sidecar expires at its recorded 90s window instead
        // of being served stale until the 30-day maximum.
        let transient_sender = "transient-sender@s.whatsapp.net";
        storage
            .store_sender_avatar_transient(transient_sender, &base)
            .expect("transient sender store");
        let transient_ttl = storage
            .paths
            .sender_avatar_ttl_file(transient_sender)
            .expect("transient ttl path");
        let old = SystemTime::now() - Duration::from_secs(AVATAR_TRANSIENT_MISS_TTL.as_secs() + 5);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&transient_ttl)
            .expect("open transient ttl")
            .set_modified(old)
            .expect("backdate transient ttl");
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(transient_sender),
            None
        );
        assert!(storage.cached_sender_avatar(transient_sender).is_none());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn sender_avatar_shorten_sidecar_failure_keeps_stale_and_never_extends_mtime() {
        use std::os::unix::fs::PermissionsExt;

        let (_dir, _manager, _user, storage) = test_storage().await;
        let base = vec![5u8, 6, 7, 8];

        // A failed sidecar write must not touch the base mtime (or write a
        // sidecar), so the stale >7d entry stays stale-servable instead of
        // looking 7d-fresh or expiring immediately.
        let sender = "sidecar-fail@s.whatsapp.net";
        storage
            .store_sender_avatar(sender, &base)
            .expect("sender store");
        let base_path = storage
            .paths
            .sender_avatar_file(sender)
            .expect("sender base path");
        let stale = SystemTime::now() - Duration::from_secs(8 * 24 * 60 * 60);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&base_path)
            .expect("open sender base")
            .set_modified(stale)
            .expect("backdate sender base");
        let stale_modified = std::fs::metadata(&base_path)
            .expect("metadata")
            .modified()
            .expect("mtime");
        let avatar_dir = storage.paths.avatar_dir();
        std::fs::set_permissions(&avatar_dir, std::fs::Permissions::from_mode(0o500))
            .expect("read-only avatar dir");
        storage.shorten_sender_avatar_ttl(sender, AVATAR_TRANSIENT_MISS_TTL);
        std::fs::set_permissions(&avatar_dir, std::fs::Permissions::from_mode(0o700))
            .expect("restore avatar dir");
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(sender),
            Some((base.clone(), SenderAvatarFreshness::Stale)),
            "failed sidecar write must leave stale bytes stale-servable"
        );
        assert_eq!(
            std::fs::metadata(&base_path)
                .expect("metadata")
                .modified()
                .expect("mtime"),
            stale_modified,
            "failed sidecar write must not refresh the base mtime"
        );
        assert!(!storage
            .paths
            .sender_avatar_ttl_file(sender)
            .expect("ttl path")
            .exists());

        // A successful shorten writes only the sidecar: the base mtime keeps
        // the original fetch age for the 30-day maximum.
        storage.shorten_sender_avatar_ttl(sender, AVATAR_TRANSIENT_MISS_TTL);
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(sender),
            Some((base, SenderAvatarFreshness::Fresh))
        );
        assert_eq!(
            std::fs::metadata(&base_path)
                .expect("metadata")
                .modified()
                .expect("mtime"),
            stale_modified,
            "backoff sidecar must not refresh the base mtime"
        );
    }

    #[tokio::test]
    async fn sender_avatar_backoff_does_not_resurrect_past_max_age_bytes() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let base = vec![1u8, 2, 3, 4];

        // >30d base with a valid backoff sidecar must be treated as expired and
        // must never have its mtime extended by shorten/fallback.
        let expired_sender = "expired-backoff@s.whatsapp.net";
        storage
            .store_sender_avatar(expired_sender, &base)
            .expect("sender store");
        let expired_base = storage
            .paths
            .sender_avatar_file(expired_sender)
            .expect("expired base path");
        let expired_mtime = SystemTime::now() - Duration::from_secs(31 * 24 * 60 * 60);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&expired_base)
            .expect("open expired base")
            .set_modified(expired_mtime)
            .expect("expire base");
        storage.shorten_sender_avatar_ttl(expired_sender, AVATAR_TRANSIENT_MISS_TTL);
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(expired_sender),
            None,
            ">30d base must not be served fresh via a backoff sidecar"
        );
        assert!(storage.cached_sender_avatar(expired_sender).is_none());
        assert!(
            storage
                .sender_avatar_backoff_fallback(expired_sender)
                .is_none(),
            ">30d base must not be resurrected after backoff expiry"
        );
        assert_eq!(
            std::fs::metadata(&expired_base)
                .expect("metadata")
                .modified()
                .expect("mtime"),
            expired_mtime,
            "shorten/fallback must not extend a >30d base mtime"
        );

        // Within 30d: active sidecar serves as fresh, expired sidecar falls
        // back to the cached stale bytes until a fresh fetch replaces them.
        let fresh_sender = "within-max-backoff@s.whatsapp.net";
        storage
            .store_sender_avatar(fresh_sender, &base)
            .expect("sender store");
        let base_path = storage
            .paths
            .sender_avatar_file(fresh_sender)
            .expect("base path");
        let within_mtime = SystemTime::now() - Duration::from_secs(8 * 24 * 60 * 60);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&base_path)
            .expect("open base")
            .set_modified(within_mtime)
            .expect("backdate within max");
        storage.shorten_sender_avatar_ttl(fresh_sender, AVATAR_TRANSIENT_MISS_TTL);
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(fresh_sender),
            Some((base.clone(), SenderAvatarFreshness::Fresh))
        );
        let ttl_path = storage
            .paths
            .sender_avatar_ttl_file(fresh_sender)
            .expect("ttl path");
        std::fs::OpenOptions::new()
            .write(true)
            .open(&ttl_path)
            .expect("open ttl")
            .set_modified(
                SystemTime::now() - Duration::from_secs(AVATAR_TRANSIENT_MISS_TTL.as_secs() + 5),
            )
            .expect("expire backoff");
        assert_eq!(
            storage.cached_sender_avatar_with_freshness(fresh_sender),
            None
        );
        assert_eq!(
            storage.sender_avatar_backoff_fallback(fresh_sender),
            Some(base),
            "within-30d stale bytes remain eligible as backoff fallback"
        );
        assert_eq!(
            std::fs::metadata(&base_path)
                .expect("metadata")
                .modified()
                .expect("mtime"),
            within_mtime
        );
    }

    #[tokio::test]
    async fn transient_avatar_ttl_and_variant_freshness_never_promote_stale_cache() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-ttl-order", "Avatar").await;
        let base = vec![1u8, 2, 3, 4];
        let variant = vec![9u8, 8, 7];
        let digest = "0123456789abcdef";

        storage
            .store_avatar_transient(chat.id, &base)
            .expect("transient store");
        assert_eq!(storage.cached_avatar(chat.id), Some(base.clone()));
        let ttl_path = storage
            .paths
            .avatar_ttl_file(&chat.id.to_string())
            .expect("ttl path");
        assert_eq!(
            std::fs::read_to_string(&ttl_path).expect("ttl"),
            AVATAR_TRANSIENT_MISS_TTL.as_secs().to_string()
        );
        storage
            .store_avatar_variant(chat.id, 64, &variant, digest)
            .expect("variant");
        assert_eq!(
            storage.cached_avatar_variant(chat.id, 64, digest),
            Some(variant.clone())
        );

        // Expire the base by age; the freshly-written variant must not
        // resurrect the expired base.
        let base_path = storage
            .paths
            .avatar_file(&chat.id.to_string())
            .expect("avatar path");
        let old = SystemTime::now() - Duration::from_secs(120);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&base_path)
            .expect("open base")
            .set_modified(old)
            .expect("backdate base");
        assert!(storage.cached_avatar(chat.id).is_none());
        assert!(
            storage.cached_avatar_variant(chat.id, 64, digest).is_none(),
            "variant must respect the base's transient expiry"
        );

        // Invalid / zero sidecars expire instead of falling back to 7 days.
        for raw in ["0", "not-a-number", "", "-5"] {
            storage
                .store_avatar(chat.id, &base)
                .expect("permanent store");
            std::fs::write(&ttl_path, raw).expect("corrupt ttl");
            assert!(
                storage.cached_avatar(chat.id).is_none(),
                "invalid ttl {raw:?} must not promote cache to the long window"
            );
        }
        // A permanent store removes the old short TTL only after the base lands.
        storage
            .store_avatar(chat.id, &base)
            .expect("permanent store clears ttl");
        assert!(!ttl_path.exists());
        assert_eq!(storage.cached_avatar(chat.id), Some(base));

        // Malformed/legacy variants are ignored, and invalid writes rejected.
        let variant_path = storage
            .paths
            .avatar_variant_file(&chat.id.to_string(), 64)
            .expect("variant path");
        std::fs::write(&variant_path, b"legacy-raw-bytes").expect("legacy raw");
        assert!(storage.cached_avatar_variant(chat.id, 64, digest).is_none());
        std::fs::write(&variant_path, format!("v1:{digest}\n")).expect("empty body");
        assert!(storage.cached_avatar_variant(chat.id, 64, digest).is_none());
        std::fs::write(&variant_path, format!("v1:{digest}\nbody")).expect("valid");
        assert_eq!(
            storage.cached_avatar_variant(chat.id, 64, digest),
            Some(b"body".to_vec())
        );
        assert!(storage
            .store_avatar_variant(chat.id, 128, &variant, "short")
            .is_err());
        assert!(storage
            .store_avatar_variant(chat.id, 128, &[], digest)
            .is_err());
    }

    #[tokio::test]
    async fn failed_transient_store_does_not_replace_base_and_failed_permanent_keeps_short_ttl() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-ttl-failure", "Avatar").await;
        let old = vec![1u8, 2, 3];
        let new = vec![4u8, 5, 6];
        storage.store_avatar(chat.id, &old).expect("old base");
        let ttl_path = storage
            .paths
            .avatar_ttl_file(&chat.id.to_string())
            .expect("ttl path");
        let base_path = storage
            .paths
            .avatar_file(&chat.id.to_string())
            .expect("base path");
        // Make the TTL sidecar write fail before touching the base.
        std::fs::create_dir(&ttl_path).expect("ttl dir");
        assert!(storage.store_avatar_transient(chat.id, &new).is_err());
        assert_eq!(
            std::fs::read(&base_path).expect("base"),
            old,
            "TTL write failure must abort before replacing the base"
        );
        std::fs::remove_dir(&ttl_path).expect("remove ttl dir");

        // A failed permanent base write must leave the old short TTL intact.
        let chat2 = make_chat(&storage, "jid-ttl-failure-2", "Avatar").await;
        storage
            .store_avatar_transient(chat2.id, &old)
            .expect("transient base");
        let ttl_path2 = storage
            .paths
            .avatar_ttl_file(&chat2.id.to_string())
            .expect("ttl path");
        let base_path2 = storage
            .paths
            .avatar_file(&chat2.id.to_string())
            .expect("base path");
        std::fs::remove_file(&base_path2).expect("remove base");
        std::fs::create_dir(&base_path2).expect("base dir");
        assert!(storage.store_avatar(chat2.id, &new).is_err());
        assert_eq!(
            std::fs::read_to_string(&ttl_path2).expect("ttl"),
            AVATAR_TRANSIENT_MISS_TTL.as_secs().to_string(),
            "failed permanent store must not remove the short TTL sidecar"
        );
    }

    #[tokio::test]
    async fn unchanged_avatar_url_writes_do_not_touch_updated_at() {
        let (_dir, _manager, _user, storage) = test_storage().await;
        let chat = make_chat(&storage, "jid-avatar-no-churn", "Avatar").await;
        storage
            .set_chat_avatar_url(chat.id, Some("https://cdn.example/a.jpg"))
            .await
            .expect("seed");
        sqlx::query("UPDATE chats SET updated_at = 1 WHERE id = ?")
            .bind(chat.id.to_string())
            .execute(storage.pool())
            .await
            .expect("freeze updated_at");
        let unchanged = storage
            .set_chat_avatar_url(chat.id, Some("https://cdn.example/a.jpg"))
            .await
            .expect("noop set");
        assert_eq!(unchanged.updated_at.timestamp_millis(), 1);
        assert!(storage
            .set_chat_avatar_url_if(
                chat.id,
                Some("https://cdn.example/a.jpg"),
                Some("https://cdn.example/a.jpg"),
            )
            .await
            .expect("noop cas"));
        let row = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!(row.updated_at.timestamp_millis(), 1);
    }
    #[test]
    fn failed_atomic_write_removes_only_its_own_temp_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("target.bin");
        std::fs::create_dir(&target).expect("target dir forces rename failure");
        let foreign_tmp = dir.path().join(".target.bin.tmp.foreign");
        std::fs::write(&foreign_tmp, b"other writer").expect("foreign temp");
        assert!(atomic_write_private(&target, b"payload").is_err());
        assert_eq!(
            std::fs::read(&foreign_tmp).expect("foreign temp"),
            b"other writer",
            "a failed write must not delete another writer's temp file"
        );
        let leftovers: Vec<_> = std::fs::read_dir(dir.path())
            .expect("read dir")
            .flatten()
            .filter(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                name.starts_with(".target.bin.tmp.") && name != ".target.bin.tmp.foreign"
            })
            .collect();
        assert!(
            leftovers.is_empty(),
            "our own temp must be cleaned up on error: {leftovers:?}"
        );
    }

    /// A bridge message can be written at the same moment (accounts reconnect
    /// on unlock too). The rename waits for it instead of getting lost.
    #[tokio::test]
    async fn local_names_wait_for_a_concurrent_writer() {
        let (_dir, _manager, user, storage) = test_storage().await;
        let peer = Uuid::new_v4();
        let (low, high) = (user.id.min(peer), user.id.max(peer));
        let chat = make_chat(&storage, &format!("ppipac:dm:{low}:{high}"), "bob").await;
        let mut writer = storage
            .pool()
            .begin_with("BEGIN IMMEDIATE")
            .await
            .expect("writer");
        sqlx::query("UPDATE chats SET unread_count = 3 WHERE id = ?")
            .bind(chat.id.to_string())
            .execute(&mut *writer)
            .await
            .expect("write");
        let names = HashMap::from([(peer, "Bobby".to_owned())]);
        let renaming = storage.sync_local_names_once(user.id, &names);
        let finishing = async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            writer.commit().await.expect("commit");
        };
        let (changed, ()) = tokio::join!(renaming, finishing);
        assert_eq!(changed.expect("first attempt succeeds"), [chat.id]);
        let row = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert_eq!((row.title.as_str(), row.unread_count), ("Bobby", 3));
    }
}
