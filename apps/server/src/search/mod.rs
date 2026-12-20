//! Per-user in-memory full-text search.
//!
//! Each user owns a private SQLite `:memory:` database with an FTS5 trigram
//! table. The index is built from decrypted message rows after unlock, updated
//! incrementally on message mutations, and dropped on lock. Ciphertext never
//! touches this database: only plaintext that is already in the server's
//! memory while the vault is unlocked is indexed.
//!
//! Queries shorter than three characters cannot be served by a trigram index
//! and callers should use the bounded decrypt scan in [`crate::storage`].

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use tokio::sync::{Mutex, RwLock};
use uuid::Uuid;

use crate::error::AppError;
use crate::models::{ChatKind, Message, MessageKind, Source};
use crate::storage::UserStorage;

/// Minimum query length a trigram index can serve.
pub const MIN_INDEXED_QUERY_CHARS: usize = 3;
/// Highlight sentinel inserted before a matching span in a snippet.
pub const SNIPPET_MARK_START: char = '\u{1}';
/// Highlight sentinel inserted after a matching span in a snippet.
pub const SNIPPET_MARK_END: char = '\u{2}';

const BUILD_WAIT: Duration = Duration::from_secs(5);
const INSERT_CHUNK: usize = 250;

/// One message prepared for indexing. `text` is plaintext and must never be
/// written outside the in-memory index.
#[derive(Debug, Clone)]
pub struct SearchDocument {
    pub message_id: Uuid,
    pub chat_id: Uuid,
    pub chat_title: String,
    pub chat_kind: ChatKind,
    pub source: Source,
    pub account_id: Option<Uuid>,
    pub kind: MessageKind,
    pub text: String,
    pub sender_name: String,
    pub has_media: bool,
    pub starred: bool,
    pub deleted: bool,
    pub timestamp: i64,
}

impl SearchDocument {
    /// Build a document from a message and its chat metadata.
    #[must_use]
    pub fn from_message(message: &Message, chat_title: &str, chat_kind: ChatKind) -> Option<Self> {
        // A view-once caption is as private as its media: the inbox preview and
        // Media tab hide it, so the search index and snippets must not retain it.
        if message.view_once {
            return None;
        }
        let text = message.text.clone().unwrap_or_default();
        let sender_name = message.sender_name.clone().unwrap_or_default();
        if text.trim().is_empty() && sender_name.trim().is_empty() {
            return None;
        }
        Some(Self {
            message_id: message.id,
            chat_id: message.chat_id,
            chat_title: chat_title.to_owned(),
            chat_kind,
            source: message.source,
            account_id: message.account_id,
            kind: message.kind,
            text,
            sender_name,
            has_media: message.media.is_some(),
            starred: message.starred,
            deleted: message.deleted,
            timestamp: message.timestamp.timestamp_millis(),
        })
    }
}

/// Optional filters shared by indexed and scan search.
#[derive(Debug, Clone, Default)]
pub struct SearchFilters {
    pub source: Option<Source>,
    pub account_id: Option<Uuid>,
    pub chat_id: Option<Uuid>,
    pub kind: Option<MessageKind>,
    pub has_media: Option<bool>,
    pub starred: Option<bool>,
    pub is_group: Option<bool>,
    pub since_ms: Option<i64>,
    pub until_ms: Option<i64>,
}

impl SearchFilters {
    /// True when nothing narrows the result set.
    #[must_use]
    #[allow(dead_code)]
    pub const fn is_empty(&self) -> bool {
        self.source.is_none()
            && self.account_id.is_none()
            && self.chat_id.is_none()
            && self.kind.is_none()
            && self.has_media.is_none()
            && self.starred.is_none()
            && self.is_group.is_none()
            && self.since_ms.is_none()
            && self.until_ms.is_none()
    }
}

/// One ranked index match.
#[derive(Debug, Clone)]
pub struct SearchHit {
    pub message_id: Uuid,
    pub chat_id: Uuid,
    pub chat_title: String,
    pub chat_kind: ChatKind,
    pub snippet: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum IndexStatus {
    Building,
    Ready,
    Failed(String),
}

/// A user's private in-memory FTS5 store.
pub struct UserSearchIndex {
    user_id: Uuid,
    pool: SqlitePool,
    status: RwLock<IndexStatus>,
    document_count: AtomicUsize,
    /// Serializes incremental mutations with the transition to `Ready`, so a
    /// write that lands during a build is replayed instead of being lost.
    mutation_lock: Mutex<()>,
    pending: std::sync::Mutex<Vec<SearchMutation>>,
}

/// A write that arrived while the index was still building.
enum SearchMutation {
    Upsert(SearchDocument),
    Remove(Uuid),
    Deleted(Uuid, bool),
    Starred(Uuid, bool),
}

impl std::fmt::Debug for UserSearchIndex {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UserSearchIndex")
            .field("user_id", &self.user_id)
            .field(
                "document_count",
                &self.document_count.load(Ordering::Relaxed),
            )
            .finish_non_exhaustive()
    }
}

impl UserSearchIndex {
    async fn new(user_id: Uuid) -> Result<Self, AppError> {
        let options = SqliteConnectOptions::from_str("sqlite::memory:")
            .map_err(|error| AppError::internal(format_args!("search index options: {error}")))?
            .journal_mode(SqliteJournalMode::Off)
            .foreign_keys(false);
        // A single connection keeps the in-memory database alive for the life
        // of the pool; separate connections would each see a different store.
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .min_connections(1)
            .idle_timeout(None)
            .max_lifetime(None)
            .acquire_timeout(Duration::from_secs(5))
            .connect_with(options)
            .await?;
        sqlx::query("PRAGMA temp_store = MEMORY")
            .execute(&pool)
            .await?;
        sqlx::query(
            "CREATE VIRTUAL TABLE IF NOT EXISTS search_docs USING fts5(
                message_id UNINDEXED,
                chat_id UNINDEXED,
                chat_title UNINDEXED,
                chat_kind UNINDEXED,
                is_group UNINDEXED,
                source UNINDEXED,
                account_id UNINDEXED,
                kind UNINDEXED,
                has_media UNINDEXED,
                starred UNINDEXED,
                deleted UNINDEXED,
                timestamp UNINDEXED,
                sender_name,
                text,
                tokenize = 'trigram'
            )",
        )
        .execute(&pool)
        .await?;
        Ok(Self {
            user_id,
            pool,
            status: RwLock::new(IndexStatus::Building),
            document_count: AtomicUsize::new(0),
            mutation_lock: Mutex::new(()),
            pending: std::sync::Mutex::new(Vec::new()),
        })
    }

    /// Number of messages currently indexed.
    #[must_use]
    pub fn document_count(&self) -> usize {
        self.document_count.load(Ordering::Relaxed)
    }

    async fn status(&self) -> IndexStatus {
        self.status.read().await.clone()
    }

    async fn set_ready(&self, count: usize) {
        self.document_count.store(count, Ordering::Relaxed);
        *self.status.write().await = IndexStatus::Ready;
    }

    async fn set_failed(&self, reason: String) {
        *self.status.write().await = IndexStatus::Failed(reason);
    }

    /// Apply a mutation unless a build is running, in which case queue it for
    /// replay after `replace_all`.
    async fn mutate(&self, mutation: SearchMutation) {
        let _guard = self.mutation_lock.lock().await;
        if !matches!(self.status().await, IndexStatus::Ready) {
            if let Ok(mut pending) = self.pending.lock() {
                pending.push(mutation);
            }
            return;
        }
        if let Err(error) = self.apply_mutation(mutation).await {
            tracing::debug!(%error, "search index mutation failed");
        }
    }

    async fn apply_mutation(&self, mutation: SearchMutation) -> Result<(), AppError> {
        match mutation {
            SearchMutation::Upsert(document) => self.upsert(&document).await,
            SearchMutation::Remove(id) => self.remove(id).await,
            SearchMutation::Deleted(id, deleted) => self.set_deleted(id, deleted).await,
            SearchMutation::Starred(id, starred) => self.set_starred(id, starred).await,
        }
    }

    fn take_pending(&self) -> Vec<SearchMutation> {
        self.pending
            .lock()
            .map(|mut pending| std::mem::take(&mut *pending))
            .unwrap_or_default()
    }

    async fn replace_all(&self, documents: &[SearchDocument]) -> Result<(), AppError> {
        let mut transaction = self.pool.begin().await?;
        sqlx::query("DELETE FROM search_docs")
            .execute(&mut *transaction)
            .await?;
        for chunk in documents.chunks(INSERT_CHUNK) {
            let mut sql = String::from(
                "INSERT INTO search_docs (rowid, message_id, chat_id, chat_title, chat_kind, \
                 is_group, source, account_id, kind, has_media, starred, deleted, timestamp, \
                 sender_name, text) VALUES ",
            );
            for index in 0..chunk.len() {
                if index > 0 {
                    sql.push(',');
                }
                sql.push_str("(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
            }
            let mut query = sqlx::query(&sql);
            for document in chunk {
                query = bind_document(query, document);
            }
            query.execute(&mut *transaction).await?;
        }
        transaction.commit().await?;
        Ok(())
    }

    async fn upsert(&self, document: &SearchDocument) -> Result<(), AppError> {
        sqlx::query("DELETE FROM search_docs WHERE rowid = ?")
            .bind(rowid_for(document.message_id))
            .execute(&self.pool)
            .await?;
        let mut query = sqlx::query(
            "INSERT INTO search_docs \
             (rowid, message_id, chat_id, chat_title, chat_kind, is_group, source, account_id, \
              kind, has_media, starred, deleted, timestamp, sender_name, text) \
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        );
        query = bind_document(query, document);
        query.execute(&self.pool).await?;
        Ok(())
    }

    async fn remove(&self, message_id: Uuid) -> Result<(), AppError> {
        sqlx::query("DELETE FROM search_docs WHERE rowid = ?")
            .bind(rowid_for(message_id))
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    async fn set_deleted(&self, message_id: Uuid, deleted: bool) -> Result<(), AppError> {
        sqlx::query("UPDATE search_docs SET deleted = ? WHERE rowid = ?")
            .bind(i64::from(deleted))
            .bind(rowid_for(message_id))
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    async fn set_starred(&self, message_id: Uuid, starred: bool) -> Result<(), AppError> {
        sqlx::query("UPDATE search_docs SET starred = ? WHERE rowid = ?")
            .bind(i64::from(starred))
            .bind(rowid_for(message_id))
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Run a trigram search. `offset` supports client paging.
    #[allow(clippy::too_many_lines)]
    pub async fn search(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: u32,
        offset: u32,
        include_deleted: bool,
    ) -> Result<Vec<SearchHit>, AppError> {
        let needle = query.trim();
        if needle.is_empty() {
            return Err(AppError::bad_request("search query cannot be empty"));
        }
        let limit = limit.clamp(1, 201);
        let offset = offset.min(100_000);
        let fetch = usize::try_from(limit)
            .unwrap_or(200)
            .saturating_add(usize::try_from(offset).unwrap_or(0))
            .saturating_add(1)
            .min(2000);
        let match_query = format!("\"{}\"", needle.replace('"', "\"\""));
        let mut sql = String::from(
            "SELECT message_id, chat_id, chat_title, chat_kind, timestamp, text, sender_name \
             FROM search_docs WHERE search_docs MATCH ?",
        );
        if !include_deleted {
            sql.push_str(" AND deleted = 0");
        }
        if filters.source.is_some() {
            sql.push_str(" AND source = ?");
        }
        if filters.account_id.is_some() {
            sql.push_str(" AND account_id = ?");
        }
        if filters.chat_id.is_some() {
            sql.push_str(" AND chat_id = ?");
        }
        if filters.kind.is_some() {
            sql.push_str(" AND kind = ?");
        }
        if let Some(has_media) = filters.has_media {
            sql.push_str(if has_media {
                " AND has_media = 1"
            } else {
                " AND has_media = 0"
            });
        }
        if let Some(starred) = filters.starred {
            sql.push_str(if starred {
                " AND starred = 1"
            } else {
                " AND starred = 0"
            });
        }
        if let Some(is_group) = filters.is_group {
            sql.push_str(if is_group {
                " AND is_group = 1"
            } else {
                " AND is_group = 0"
            });
        }
        if filters.since_ms.is_some() {
            sql.push_str(" AND timestamp >= ?");
        }
        if filters.until_ms.is_some() {
            sql.push_str(" AND timestamp <= ?");
        }
        sql.push_str(" ORDER BY bm25(search_docs), timestamp DESC LIMIT ?");

        let mut db_query = sqlx::query(&sql).bind(match_query);
        if let Some(source) = filters.source {
            db_query = db_query.bind(source.as_str().to_owned());
        }
        if let Some(account_id) = filters.account_id {
            db_query = db_query.bind(account_id.to_string());
        }
        if let Some(chat_id) = filters.chat_id {
            db_query = db_query.bind(chat_id.to_string());
        }
        if let Some(kind) = filters.kind {
            db_query = db_query.bind(kind.as_str().to_owned());
        }
        if let Some(since_ms) = filters.since_ms {
            db_query = db_query.bind(since_ms);
        }
        if let Some(until_ms) = filters.until_ms {
            db_query = db_query.bind(until_ms);
        }
        let rows = db_query
            .bind(i64::try_from(fetch).unwrap_or(2000))
            .fetch_all(&self.pool)
            .await?;

        let needle_lower = needle.to_lowercase();
        let mut hits: Vec<RankedHit> = rows
            .iter()
            .map(|row| {
                let text: String = row.try_get("text")?;
                let sender_name: String = row.try_get("sender_name").unwrap_or_default();
                Ok(ranked_hit(row, &text, &sender_name, &needle_lower))
            })
            .collect::<Result<Vec<_>, AppError>>()?;
        hits.sort_by(|left, right| {
            right
                .rank_class
                .cmp(&left.rank_class)
                .then(right.occurrences.cmp(&left.occurrences))
                .then(right.hit.timestamp.cmp(&left.hit.timestamp))
                .then(left.hit.message_id.cmp(&right.hit.message_id))
        });

        let start = usize::try_from(offset).unwrap_or(0);
        Ok(hits
            .into_iter()
            .skip(start)
            .take(usize::try_from(limit).unwrap_or(200))
            .map(|ranked| ranked.hit)
            .collect())
    }
}

struct RankedHit {
    hit: SearchHit,
    rank_class: u8,
    occurrences: usize,
}

fn ranked_hit(
    row: &sqlx::sqlite::SqliteRow,
    text: &str,
    sender_name: &str,
    needle_lower: &str,
) -> RankedHit {
    let message_id = row
        .try_get::<String, _>("message_id")
        .ok()
        .and_then(|value| Uuid::parse_str(&value).ok())
        .unwrap_or_default();
    let chat_id = row
        .try_get::<String, _>("chat_id")
        .ok()
        .and_then(|value| Uuid::parse_str(&value).ok())
        .unwrap_or_default();
    let chat_title = row.try_get("chat_title").unwrap_or_default();
    let chat_kind = row
        .try_get::<String, _>("chat_kind")
        .ok()
        .and_then(|value| ChatKind::parse(&value))
        .unwrap_or(ChatKind::Unknown);
    let timestamp: i64 = row.try_get("timestamp").unwrap_or_default();
    let lower = text.to_lowercase();
    let sender_lower = sender_name.to_lowercase();
    let occurrences =
        lower.matches(needle_lower).count() + sender_lower.matches(needle_lower).count();
    let trimmed = lower.trim();
    let rank_class = if trimmed == needle_lower {
        3
    } else if lower.contains(needle_lower) {
        2
    } else {
        1
    };
    RankedHit {
        hit: SearchHit {
            message_id,
            chat_id,
            chat_title,
            chat_kind,
            snippet: make_snippet(text, needle_lower),
            timestamp,
        },
        rank_class,
        occurrences,
    }
}

fn bind_document<'q>(
    query: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>,
    document: &'q SearchDocument,
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>> {
    query
        .bind(rowid_for(document.message_id))
        .bind(document.message_id.to_string())
        .bind(document.chat_id.to_string())
        .bind(document.chat_title.clone())
        .bind(document.chat_kind.as_str().to_owned())
        .bind(i64::from(document.chat_kind == ChatKind::Group))
        .bind(document.source.as_str().to_owned())
        .bind(document.account_id.map(|id| id.to_string()))
        .bind(document.kind.as_str().to_owned())
        .bind(i64::from(document.has_media))
        .bind(i64::from(document.starred))
        .bind(i64::from(document.deleted))
        .bind(document.timestamp)
        .bind(document.sender_name.clone())
        .bind(document.text.clone())
}

/// Stable positive rowid derived from a UUID. Collisions are vanishingly
/// unlikely; the message id column remains authoritative for callers.
fn rowid_for(id: Uuid) -> i64 {
    let bytes = id.as_bytes();
    let mut buffer = [0_u8; 8];
    buffer.copy_from_slice(&bytes[..8]);
    let value = u64::from_be_bytes(buffer) & 0x7fff_ffff_ffff_ffff;
    i64::try_from(value.max(1)).unwrap_or(i64::MAX)
}

/// Collapse whitespace and return a short excerpt around the first match.
/// Matches are wrapped in [`SNIPPET_MARK_START`] / [`SNIPPET_MARK_END`]; the
/// result is plain text and must be escaped by clients if rendered as HTML.
#[must_use]
pub fn make_snippet(text: &str, needle: &str) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return String::new();
    }
    let needle = needle.trim();
    if needle.is_empty() {
        return take_chars(&collapsed, 160);
    }
    let lower = collapsed.to_lowercase();
    let needle_lower = needle.to_lowercase();
    let Some(found) = lower.find(&needle_lower) else {
        return take_chars(&collapsed, 160);
    };

    let mut match_start = found.min(collapsed.len());
    while match_start > 0 && !collapsed.is_char_boundary(match_start) {
        match_start -= 1;
    }
    let mut match_end = (found + needle_lower.len()).min(collapsed.len());
    while match_end > match_start && !collapsed.is_char_boundary(match_end) {
        match_end -= 1;
    }
    let mut start = match_start.saturating_sub(48);
    while start > 0 && !collapsed.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (match_end + 96).min(collapsed.len());
    while end < collapsed.len() && !collapsed.is_char_boundary(end) {
        end += 1;
    }

    let mut snippet = String::new();
    if start > 0 {
        snippet.push('…');
    }
    snippet.push_str(&collapsed[start..match_start]);
    snippet.push(SNIPPET_MARK_START);
    snippet.push_str(&collapsed[match_start..match_end]);
    snippet.push(SNIPPET_MARK_END);
    snippet.push_str(&collapsed[match_end..end]);
    if end < collapsed.len() {
        snippet.push('…');
    }
    snippet
}

fn take_chars(value: &str, max: usize) -> String {
    let mut result: String = value.chars().take(max).collect();
    if value.chars().count() > max {
        result.push('…');
    }
    result
}

/* ------------------------------------------------------------------------- */
/* Registry                                                                  */
/* ------------------------------------------------------------------------- */

/// Process-wide map of per-user indexes.
pub struct SearchIndexRegistry {
    max_messages: usize,
    indexes: RwLock<HashMap<Uuid, Arc<UserSearchIndex>>>,
}

impl std::fmt::Debug for SearchIndexRegistry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SearchIndexRegistry")
            .field("max_messages", &self.max_messages)
            .finish_non_exhaustive()
    }
}

impl SearchIndexRegistry {
    #[must_use]
    pub fn new(max_messages: usize) -> Self {
        Self {
            max_messages: max_messages.max(1),
            indexes: RwLock::new(HashMap::new()),
        }
    }

    /// Return a ready index, waiting briefly for a build that just started.
    ///
    /// Returns `409 index_building` when the build is still running so clients
    /// can retry instead of blocking a request on a large vault.
    pub async fn ensure(
        &self,
        user_id: Uuid,
        storage: Arc<UserStorage>,
    ) -> Result<Arc<UserSearchIndex>, AppError> {
        if let Some(index) = self.indexes.read().await.get(&user_id).cloned() {
            return match index.status().await {
                IndexStatus::Ready => Ok(index),
                IndexStatus::Building => self.wait_ready(&index).await,
                IndexStatus::Failed(reason) => {
                    tracing::warn!(%user_id, %reason, "search index failed; rebuilding");
                    self.drop_user(user_id).await;
                    Err(AppError::internal("search index could not be built"))
                }
            };
        }

        let index = Arc::new(UserSearchIndex::new(user_id).await?);
        {
            let mut indexes = self.indexes.write().await;
            if let Some(existing) = indexes.get(&user_id) {
                return match existing.status().await {
                    IndexStatus::Ready => Ok(existing.clone()),
                    IndexStatus::Building => self.wait_ready(existing).await,
                    IndexStatus::Failed(reason) => Err(AppError::internal(format_args!(
                        "search index failed: {reason}"
                    ))),
                };
            }
            indexes.insert(user_id, Arc::clone(&index));
        }
        spawn_build(Arc::clone(&index), storage, self.max_messages);
        self.wait_ready(&index).await
    }

    /// Wait briefly for a build that is already running. A large vault still
    /// returns `409 index_building` so the API never blocks indefinitely.
    async fn wait_ready(
        &self,
        index: &Arc<UserSearchIndex>,
    ) -> Result<Arc<UserSearchIndex>, AppError> {
        let deadline = tokio::time::Instant::now() + BUILD_WAIT;
        loop {
            match index.status().await {
                IndexStatus::Ready => return Ok(Arc::clone(index)),
                IndexStatus::Failed(reason) => {
                    self.drop_user(index.user_id).await;
                    return Err(AppError::internal(format_args!(
                        "search index failed: {reason}"
                    )));
                }
                IndexStatus::Building => {}
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(AppError::index_building(500));
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// Start building an index in the background if one is not already present.
    pub async fn prefetch(&self, user_id: Uuid, storage: Arc<UserStorage>) {
        if self.indexes.read().await.contains_key(&user_id) {
            return;
        }
        let index = match UserSearchIndex::new(user_id).await {
            Ok(index) => Arc::new(index),
            Err(error) => {
                tracing::debug!(%user_id, error = %error, "could not create search index");
                return;
            }
        };
        {
            let mut indexes = self.indexes.write().await;
            if indexes.contains_key(&user_id) {
                return;
            }
            indexes.insert(user_id, Arc::clone(&index));
        }
        spawn_build(index, storage, self.max_messages);
    }

    /// Drop a user's index (lock, logout, or account deletion).
    pub async fn drop_user(&self, user_id: Uuid) {
        self.indexes.write().await.remove(&user_id);
    }

    pub async fn clear(&self) {
        self.indexes.write().await.clear();
    }

    async fn index_for(&self, user_id: Uuid) -> Option<Arc<UserSearchIndex>> {
        self.indexes.read().await.get(&user_id).cloned()
    }

    /// Best-effort incremental insert/update. Index absence or a build in
    /// progress is not an error: the next build reads the row from storage.
    pub async fn upsert_message(&self, user_id: Uuid, document: SearchDocument) {
        if let Some(index) = self.index_for(user_id).await {
            index.mutate(SearchMutation::Upsert(document)).await;
        }
    }

    /// Drop a message from the index when it must no longer be searchable,
    /// e.g. a message merged to view-once, whose plaintext used to be indexed.
    pub async fn remove_message(&self, user_id: Uuid, message_id: Uuid) {
        if let Some(index) = self.index_for(user_id).await {
            index.mutate(SearchMutation::Remove(message_id)).await;
        }
    }

    pub async fn set_deleted(&self, user_id: Uuid, message_id: Uuid, deleted: bool) {
        if let Some(index) = self.index_for(user_id).await {
            index
                .mutate(SearchMutation::Deleted(message_id, deleted))
                .await;
        }
    }

    pub async fn set_starred(&self, user_id: Uuid, message_id: Uuid, starred: bool) {
        if let Some(index) = self.index_for(user_id).await {
            index
                .mutate(SearchMutation::Starred(message_id, starred))
                .await;
        }
    }
}

fn spawn_build(index: Arc<UserSearchIndex>, storage: Arc<UserStorage>, max_messages: usize) {
    tokio::spawn(async move {
        match storage.search_documents(max_messages).await {
            Ok(documents) => match index.replace_all(&documents).await {
                Ok(()) => {
                    let _guard = index.mutation_lock.lock().await;
                    index.set_ready(documents.len()).await;
                    for mutation in index.take_pending() {
                        if let Err(error) = index.apply_mutation(mutation).await {
                            tracing::debug!(%error, "replaying queued search mutation failed");
                        }
                    }
                }
                Err(error) => index.set_failed(error.to_string()).await,
            },
            Err(error) => index.set_failed(error.to_string()).await,
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snippet_marks_the_match_and_never_uses_html() {
        let snippet = make_snippet("The quarterly budget is ready", "budget");
        assert_eq!(snippet, "The quarterly \u{1}budget\u{2} is ready");
        assert!(!snippet.contains('<'));
    }

    #[test]
    fn snippet_falls_back_when_the_index_match_is_not_in_text() {
        let snippet = make_snippet("nothing relevant", "needle");
        assert_eq!(snippet, "nothing relevant");
    }

    #[test]
    fn rowid_is_positive() {
        for _ in 0..32 {
            assert!(rowid_for(Uuid::new_v4()) > 0);
        }
    }
}
