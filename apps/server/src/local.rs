//Co-created by ai DeepSeek V4.1 Flash 1017
//! Server-local conversations.
//!
//! A chat whose `remote_id` starts with `ppipac:` never leaves the instance.
//! There are two kinds: the shared lobby every account joins, and 1:1 direct
//! rooms between two accounts. In both cases a message is copied into each
//! participant's own (individually encrypted) storage. If a participant's
//! vault is locked the copy is held in memory and delivered on their next
//! unlock. A second copy, sealed so that only the recipient's vault key can
//! open it, goes to the server database so a restart does not lose a message
//! the phone was already notified about. Nothing is written as plaintext.
//!
//! Local rooms without a single peer (the lobby) carry text only.
//! `Capabilities::TEXT_ONLY` is enforced on the server, so media, replies and
//! polls do not pretend to fan out there. A 1:1 room advertises
//! `Capabilities::local_dm()` and mirrors the actions that only touch the two
//! participants: read receipts, typing, edits, deletes, reactions and media.
//! Media bytes are read from the sender's vault and re-stored with a fresh id
//! in each recipient's own vault (plain for the assistant, encrypted for people);
//! each action updates the other account's own copy and broadcasts the event
//! there; none of them is a network claim.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::crypto::{self, UserKey};
use crate::db::Database;
use crate::error::AppError;
use crate::models::{
    Chat, ChatKind, DeliveryStatus, Direction, MediaKind, Message, MessageKind, NewChat, NewMedia,
    NewMessage, Source, StorageMode, User,
};
use crate::state::AppState;
use crate::storage::UserStorage;

/// Display name of the shared room.
pub const LOBBY_TITLE: &str = "ppipac lobby";

/// Prefix that marks a chat as instance-local.
pub const LOCAL_PREFIX: &str = "ppipac:";
/// Stable room id for the shared lobby.
pub const LOBBY_ROOM: &str = "ppipac:lobby";
/// Prefix for 1:1 rooms (`ppipac:dm:<uuid-a>:<uuid-b>`).
const DM_PREFIX: &str = "ppipac:dm:";

/// Media bytes read from the sender's vault, ready to be re-encrypted into a
/// recipient's own vault. Kept in memory with a copy waiting for a locked vault;
/// it is never written to disk unencrypted.
#[derive(Clone, Serialize, Deserialize)]
pub struct PendingMedia {
    pub kind: MediaKind,
    pub mime_type: String,
    pub file_name: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub view_once: bool,
    pub ephemeral: bool,
    pub expires_at: Option<chrono::DateTime<chrono::Utc>>,
    pub voice_note: bool,
    pub waveform: Option<Vec<u32>>,
    pub transcription: Option<String>,
    pub transcription_status: Option<String>,
    /// Sealed behind the JSON header instead of inside it.
    #[serde(skip, default = "no_bytes")]
    pub bytes: Arc<[u8]>,
}

fn no_bytes() -> Arc<[u8]> {
    Arc::from(Vec::new())
}

impl fmt::Debug for PendingMedia {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PendingMedia")
            .field("kind", &self.kind)
            .field("mime_type", &self.mime_type)
            .field("size_bytes", &self.bytes.len())
            .finish_non_exhaustive()
    }
}

/// A copy waiting for a locked vault.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingLocal {
    /// Row of the sealed copy on disk, once there is one.
    #[serde(skip)]
    pub inbox_id: Option<i64>,
    pub room: String,
    /// Title of the recipient's copy (`ppipac lobby`, or the sender's name).
    pub chat_title: String,
    pub source_message_id: Uuid,
    pub sender_id: Uuid,
    pub sender_name: String,
    pub text: Option<String>,
    pub kind: MessageKind,
    pub timestamp: chrono::DateTime<chrono::Utc>,
    /// Media bytes copied from the sender's vault, when the message carries
    /// media that could be read at fan-out time.
    pub media: Option<PendingMedia>,
}

impl PendingLocal {
    fn media_bytes(&self) -> usize {
        self.media.as_ref().map_or(0, |media| media.bytes.len())
    }

    /// Give up the held attachment bytes when the per-user budget is full,
    /// keeping the caption or a `[attachment]` marker in its place.
    fn degrade_attachment(&mut self) {
        if self.media.take().is_some() {
            self.kind = MessageKind::Text;
            if self
                .text
                .as_deref()
                .is_none_or(|value| value.trim().is_empty())
            {
                self.text = Some("[attachment]".to_owned());
            }
        }
    }
}

/// A follow-up action that belongs to a copy already in the recipient's vault.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum LocalMutationAction {
    Edit { text: String },
    Delete { reason: String },
    React { emoji: String, remove: bool },
}

/// An edit/delete/reaction waiting for a locked vault.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingMutation {
    #[serde(skip)]
    pub inbox_id: Option<i64>,
    pub room: String,
    /// The actor's id; reactions are stored under it on both sides.
    pub actor_id: Uuid,
    /// Id of the same message in the recipient's vault.
    pub target_id: Uuid,
    pub action: LocalMutationAction,
}

/// An inbound bridge message whose account was locked. It cannot be decrypted
/// or stored yet, so the raw event waits in memory and is replayed on unlock.
/// The phone is notified right away; on disk the event exists only sealed.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingBridgeMessage {
    #[serde(skip)]
    pub inbox_id: Option<i64>,
    /// `"message"` or `"call"`; the unlock replay dispatches on it.
    pub kind: String,
    pub data: serde_json::Value,
    pub source: Source,
    pub account_id: Option<Uuid>,
    /// When the bridge received the event, in milliseconds. It keeps the queue
    /// ordered: the queue drops the oldest context, so an event older than
    /// everything waiting is refused instead of evicting a fresher one. The
    /// replay also judges a message's age against it.
    pub timestamp_ms: i64,
}

/// Cap on queued copies and bridge events per locked account. The queues keep
/// the newest entries: a very long offline stretch drops the oldest context
/// rather than eating the heap.
const MAX_QUEUED: usize = 500;

/// Per-user budget for plaintext media bytes held in the locked-vault queue.
/// Attachments that would push a user's queue past this budget are degraded to
/// the `[attachment]` text marker instead of keeping their bytes in memory.
const MAX_QUEUED_MEDIA_BYTES: usize = 32 * 1024 * 1024;

/// Sealed follow-ups kept on disk per account.
const MAX_SEALED_MUTATIONS: usize = 2000;

/// The three queues as they are named in the `vault_inbox` table.
#[derive(Debug, Clone, Copy)]
enum Lane {
    Copy,
    Mutation,
    Bridge,
}

impl Lane {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Copy => "copy",
            Self::Mutation => "mutation",
            Self::Bridge => "bridge",
        }
    }

    const fn keep(self) -> i64 {
        match self {
            Self::Copy | Self::Bridge => MAX_QUEUED as i64,
            Self::Mutation => MAX_SEALED_MUTATIONS as i64,
        }
    }

    /// Binds a sealed item to its owner and queue.
    fn aad(self, user_id: Uuid) -> String {
        format!("ppipac:v1:inbox:{user_id}:{}", self.as_str())
    }
}

/// `header length (u32 LE) || JSON header || attachment bytes`.
fn encode_item<T: Serialize>(item: &T, bytes: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let header = Zeroizing::new(serde_json::to_vec(item).ok()?);
    let length = u32::try_from(header.len()).ok()?;
    let mut output = Zeroizing::new(Vec::with_capacity(4 + header.len() + bytes.len()));
    output.extend_from_slice(&length.to_le_bytes());
    output.extend_from_slice(&header);
    output.extend_from_slice(bytes);
    Some(output)
}

fn decode_item<T: serde::de::DeserializeOwned>(plain: &[u8]) -> Option<(T, &[u8])> {
    let (length, rest) = plain.split_first_chunk::<4>()?;
    let length = usize::try_from(u32::from_le_bytes(*length)).ok()?;
    let (header, bytes) = rest.split_at_checked(length)?;
    Some((serde_json::from_slice(header).ok()?, bytes))
}

/// Queued copies for one locked account plus the media bytes they currently
/// account for.
#[derive(Debug, Default)]
struct QueuedCopies {
    entries: VecDeque<PendingLocal>,
    media_bytes: usize,
    budget_logged: bool,
}

/// Queue of copies for users whose vault is locked, mirrored to disk in sealed
/// form. At-least-once: insertion deduplicates by `remote_id`, so a replay
/// cannot double-post.
///
/// An account that has not unlocked since sealing was introduced has no public
/// key yet; its items wait in memory only, as they always did.
pub struct LocalQueue {
    /// `None` only in unit tests of the in-memory rules.
    db: Option<Arc<Database>>,
    /// One replay per account at a time; see [`flush_inbox`].
    replays: Mutex<HashMap<Uuid, Arc<Mutex<()>>>>,
    pending: Mutex<HashMap<Uuid, QueuedCopies>>,
    mutations: Mutex<HashMap<Uuid, Vec<PendingMutation>>>,
    bridge: Mutex<HashMap<Uuid, VecDeque<PendingBridgeMessage>>>,
    media_budget: usize,
}

impl Default for LocalQueue {
    fn default() -> Self {
        Self {
            db: None,
            replays: Mutex::new(HashMap::new()),
            pending: Mutex::new(HashMap::new()),
            mutations: Mutex::new(HashMap::new()),
            bridge: Mutex::new(HashMap::new()),
            media_budget: MAX_QUEUED_MEDIA_BYTES,
        }
    }
}

impl fmt::Debug for LocalQueue {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_struct("LocalQueue").finish_non_exhaustive()
    }
}

impl LocalQueue {
    #[must_use]
    pub fn new(db: Arc<Database>) -> Self {
        Self {
            db: Some(db),
            ..Self::default()
        }
    }

    async fn replay_lock(&self, user_id: Uuid) -> Arc<Mutex<()>> {
        Arc::clone(self.replays.lock().await.entry(user_id).or_default())
    }

    /// Seal one item for its owner. `None` when it can only wait in memory.
    async fn seal<T: Serialize>(
        &self,
        user_id: Uuid,
        lane: Lane,
        item: &T,
        bytes: &[u8],
    ) -> Option<(&Arc<Database>, Vec<u8>)> {
        let db = self.db.as_ref()?;
        let public = match db.inbox_key(user_id).await {
            Ok(Some(public)) => <[u8; crypto::INBOX_KEY_LEN]>::try_from(public).ok()?,
            Ok(None) => {
                tracing::debug!(%user_id, "no inbox key yet; a queued item waits in memory only");
                return None;
            }
            Err(error) => {
                tracing::warn!(%user_id, code = error.code(), "could not read an inbox key");
                return None;
            }
        };
        let plain = encode_item(item, bytes)?;
        match crypto::seal_inbox(&public, &plain, lane.aad(user_id).as_bytes()) {
            Ok(sealed) => Some((db, sealed)),
            Err(error) => {
                tracing::warn!(%user_id, %error, "could not seal a queued item");
                None
            }
        }
    }

    /// Write the sealed copy of an item, returning its row id.
    async fn persist<T: Serialize>(
        &self,
        user_id: Uuid,
        lane: Lane,
        item: &T,
        bytes: &[u8],
    ) -> Option<i64> {
        let (db, sealed) = self.seal(user_id, lane, item, bytes).await?;
        match db
            .push_inbox(user_id, lane.as_str(), &sealed, lane.keep())
            .await
        {
            Ok(id) => Some(id),
            Err(error) => {
                tracing::warn!(%user_id, code = error.code(), "could not store a queued item");
                None
            }
        }
    }

    /// Forget the sealed copy of an item that was delivered or given up.
    pub async fn settle(&self, inbox_id: Option<i64>) {
        let (Some(db), Some(id)) = (self.db.as_ref(), inbox_id) else {
            return;
        };
        if let Err(error) = db.delete_inbox(id).await {
            // Harmless: the next replay is deduplicated by remote id.
            tracing::warn!(
                code = error.code(),
                "could not remove a delivered queue item"
            );
        }
    }

    /// Rows of one lane that are not in memory, opened with the vault key.
    async fn load_sealed<T: serde::de::DeserializeOwned>(
        &self,
        user_id: Uuid,
        lane: Lane,
        key: &UserKey,
        known: &HashSet<i64>,
        mut accept: impl FnMut(i64, T, &[u8]),
    ) -> Result<(), AppError> {
        let Some(db) = self.db.as_ref() else {
            return Ok(());
        };
        let aad = lane.aad(user_id);
        for id in db.inbox_ids(user_id, lane.as_str()).await? {
            if known.contains(&id) {
                continue;
            }
            let Some(sealed) = db.inbox_item(id).await? else {
                continue;
            };
            let opened = crypto::open_inbox(key, &sealed, aad.as_bytes()).ok();
            if let Some((item, bytes)) = opened.as_deref().and_then(|plain| decode_item(plain)) {
                accept(id, item, bytes);
            } else {
                // Keep the row: dropping it would hide a real message loss.
                tracing::warn!(%user_id, id, "a sealed queue item could not be opened");
            }
        }
        Ok(())
    }

    /// Bring back what a previous server process had queued. Everything on
    /// disk that is not in memory is older than what is in memory, so it goes
    /// in front.
    async fn restore(&self, user_id: Uuid, key: &UserKey) -> Result<(), AppError> {
        {
            let mut pending = self.pending.lock().await;
            let queue = pending.entry(user_id).or_default();
            let known = queue.entries.iter().filter_map(|i| i.inbox_id).collect();
            let mut found: Vec<PendingLocal> = Vec::new();
            self.load_sealed(
                user_id,
                Lane::Copy,
                key,
                &known,
                |id, mut item: PendingLocal, bytes| {
                    item.inbox_id = Some(id);
                    if let Some(media) = item.media.as_mut() {
                        media.bytes = Arc::from(bytes);
                    }
                    found.push(item);
                },
            )
            .await?;
            for item in found.into_iter().rev() {
                queue.media_bytes = queue.media_bytes.saturating_add(item.media_bytes());
                queue.entries.push_front(item);
            }
        }
        {
            let mut mutations = self.mutations.lock().await;
            let entries = mutations.entry(user_id).or_default();
            let known = entries.iter().filter_map(|i| i.inbox_id).collect();
            let mut found: Vec<PendingMutation> = Vec::new();
            self.load_sealed(
                user_id,
                Lane::Mutation,
                key,
                &known,
                |id, mut item: PendingMutation, _| {
                    item.inbox_id = Some(id);
                    found.push(item);
                },
            )
            .await?;
            entries.splice(0..0, found);
        }
        let mut bridge = self.bridge.lock().await;
        let entries = bridge.entry(user_id).or_default();
        let known = entries.iter().filter_map(|i| i.inbox_id).collect();
        let mut found: Vec<PendingBridgeMessage> = Vec::new();
        self.load_sealed(
            user_id,
            Lane::Bridge,
            key,
            &known,
            |id, mut item: PendingBridgeMessage, _| {
                item.inbox_id = Some(id);
                found.push(item);
            },
        )
        .await?;
        for item in found.into_iter().rev() {
            entries.push_front(item);
        }
        Ok(())
    }

    /// Whether anything waits for this account, in memory or on disk.
    async fn has_waiting(&self, user_id: Uuid) -> bool {
        if self
            .pending
            .lock()
            .await
            .get(&user_id)
            .is_some_and(|queue| !queue.entries.is_empty())
            || self
                .mutations
                .lock()
                .await
                .get(&user_id)
                .is_some_and(|entries| !entries.is_empty())
            || self
                .bridge
                .lock()
                .await
                .get(&user_id)
                .is_some_and(|entries| !entries.is_empty())
        {
            return true;
        }
        match self.db.as_ref() {
            Some(db) => db.inbox_waiting(user_id).await.unwrap_or(false),
            None => false,
        }
    }

    #[cfg(test)]
    fn with_media_budget(media_budget: usize) -> Self {
        Self {
            media_budget,
            ..Self::default()
        }
    }

    /// Hold one inbound bridge message for a locked vault.
    ///
    /// The queue keeps the newest [`MAX_QUEUED`] events. At capacity the oldest
    /// entry is dropped so a long offline stretch cannot eat the heap; the drop
    /// is logged with its count and reason, because the phone was already woken
    /// for that message.
    ///
    /// Returns `false` when the event was refused: it is older than everything
    /// already waiting, so accepting it would evict fresher context for staler
    /// context. A refused event was not queued anywhere, so the caller must not
    /// record it as applied — the bridge's retry can still deliver it.
    pub async fn push_bridge(&self, user_id: Uuid, mut item: PendingBridgeMessage) -> bool {
        let mut bridge = self.bridge.lock().await;
        let entries = bridge.entry(user_id).or_default();
        if entries.len() >= MAX_QUEUED {
            let oldest = entries.front().map_or(i64::MAX, |entry| entry.timestamp_ms);
            if item.timestamp_ms <= oldest {
                tracing::warn!(
                    %user_id,
                    event_timestamp_ms = item.timestamp_ms,
                    oldest_queued_ms = oldest,
                    "locked-vault queue refused an out-of-order bridge message"
                );
                return false;
            }
            if let Some(dropped) = entries.pop_front() {
                self.settle(dropped.inbox_id).await;
            }
            tracing::warn!(
                %user_id,
                capacity = MAX_QUEUED,
                dropped = 1,
                reason = "queue at capacity",
                "locked-vault queue is full — dropped the oldest queued message"
            );
        }
        if item.inbox_id.is_none() {
            item.inbox_id = self.persist(user_id, Lane::Bridge, &item, &[]).await;
        }
        entries.push_back(item);
        true
    }

    pub async fn take_bridge(&self, user_id: Uuid) -> Vec<PendingBridgeMessage> {
        let mut bridge = self.bridge.lock().await;
        bridge
            .remove(&user_id)
            .unwrap_or_default()
            .into_iter()
            .collect()
    }

    /// Hold a copy until the recipient's vault unlocks. Returns the stored
    /// copy, which may have had its attachment degraded to text when the
    /// per-user media byte budget was full.
    pub async fn push(&self, user_id: Uuid, item: PendingLocal) -> PendingLocal {
        let mut pending = self.pending.lock().await;
        let queue = pending.entry(user_id).or_default();
        if queue.entries.len() >= MAX_QUEUED {
            if let Some(dropped) = queue.entries.pop_front() {
                queue.media_bytes = queue.media_bytes.saturating_sub(dropped.media_bytes());
                self.settle(dropped.inbox_id).await;
            }
            tracing::warn!(
                %user_id,
                capacity = MAX_QUEUED,
                dropped = 1,
                reason = "queue at capacity",
                "locked-vault queue is full — dropped the oldest queued copy"
            );
        }
        let mut item = item;
        let bytes = item.media_bytes();
        // After a restart the memory is empty but the sealed attachments still
        // take their share. An item that already has a row was admitted before.
        let mut held = queue.media_bytes;
        if bytes > 0 && item.inbox_id.is_none() {
            if let Some(db) = self.db.as_ref() {
                let sealed = db
                    .inbox_bytes(user_id, Lane::Copy.as_str())
                    .await
                    .unwrap_or(0);
                held = held.max(usize::try_from(sealed).unwrap_or(0));
            }
        }
        if bytes > 0 && item.inbox_id.is_none() && held.saturating_add(bytes) > self.media_budget {
            item.degrade_attachment();
            if !queue.budget_logged {
                queue.budget_logged = true;
                tracing::warn!(
                    %user_id,
                    attachment_bytes = bytes,
                    queued_media_bytes = queue.media_bytes,
                    media_budget = self.media_budget,
                    "locked-vault media queue budget exceeded — degraded queued attachment to text"
                );
            }
        } else {
            queue.media_bytes = queue.media_bytes.saturating_add(bytes);
        }
        if item.inbox_id.is_none() {
            let bytes = item.media.as_ref().map(|media| Arc::clone(&media.bytes));
            item.inbox_id = self
                .persist(user_id, Lane::Copy, &item, bytes.as_deref().unwrap_or(&[]))
                .await;
        }
        queue.entries.push_back(item.clone());
        item
    }

    /// Take every queued copy for a user, freeing both the count slot and the
    /// media bytes accounted to them.
    pub async fn take(&self, user_id: Uuid) -> Vec<PendingLocal> {
        let mut pending = self.pending.lock().await;
        match pending.remove(&user_id) {
            Some(queue) => queue.entries.into_iter().collect(),
            None => Vec::new(),
        }
    }

    /// Queue an edit/delete/reaction for a locked vault. Repeated edits of the
    /// same message collapse into the latest text so a long offline stretch
    /// cannot flood the queue with stale drafts.
    pub async fn push_mutation(&self, user_id: Uuid, mut item: PendingMutation) {
        let mut pending = self.mutations.lock().await;
        let entries = pending.entry(user_id).or_default();
        if matches!(item.action, LocalMutationAction::Edit { .. }) {
            if let Some(existing) = entries.iter_mut().rev().find(|entry| {
                entry.target_id == item.target_id
                    && entry.room == item.room
                    && matches!(entry.action, LocalMutationAction::Edit { .. })
            }) {
                existing.action = item.action;
                // Same place in the order, newest text. A row left over from a
                // requeue of the newer edit itself is no longer needed.
                if item.inbox_id != existing.inbox_id {
                    self.settle(item.inbox_id).await;
                }
                if let Some(id) = existing.inbox_id {
                    if let Some((db, sealed)) =
                        self.seal(user_id, Lane::Mutation, existing, &[]).await
                    {
                        if let Err(error) = db.replace_inbox(id, &sealed).await {
                            tracing::warn!(code = error.code(), "could not update a queued edit");
                        }
                    }
                }
                return;
            }
        }
        if entries.len() >= 500 && matches!(item.action, LocalMutationAction::Edit { .. }) {
            return;
        }
        if item.inbox_id.is_none() {
            item.inbox_id = self.persist(user_id, Lane::Mutation, &item, &[]).await;
        }
        entries.push(item);
    }

    pub async fn take_mutations(&self, user_id: Uuid) -> Vec<PendingMutation> {
        let mut pending = self.mutations.lock().await;
        pending.remove(&user_id).unwrap_or_default()
    }
}

/// Create the shared lobby chat if this account does not have it yet.
pub async fn ensure_lobby(storage: &UserStorage) -> Result<Chat, AppError> {
    storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(LOBBY_ROOM.to_owned()),
            title: LOBBY_TITLE.to_owned(),
            kind: ChatKind::Group,
            avatar_url: None,
            source: Source::Local,
            account_id: None,
        })
        .await
}

/// True when the chat is an instance-local room rather than a bridged chat.
#[must_use]
pub fn is_local_chat(chat: &Chat) -> bool {
    chat.account_id.is_none()
        && chat
            .remote_id
            .as_deref()
            .is_some_and(|remote| remote.starts_with(LOCAL_PREFIX))
}

/// Stable room id for a 1:1 conversation between two accounts.
///
/// The ids are sorted so both sides derive the same value without a lookup
/// table, and the room id reveals nothing beyond the two participant UUIDs.
#[must_use]
pub fn dm_room(a: Uuid, b: Uuid) -> String {
    let (first, second) = if a <= b { (a, b) } else { (b, a) };
    format!("{DM_PREFIX}{first}:{second}")
}

/// Parse a 1:1 room id into its two participant ids.
#[must_use]
pub fn dm_participants(room: &str) -> Option<(Uuid, Uuid)> {
    let rest = room.strip_prefix(DM_PREFIX)?;
    let (a, b) = rest.split_once(':')?;
    let a = Uuid::parse_str(a).ok()?;
    let b = Uuid::parse_str(b).ok()?;
    if a == b {
        return None;
    }
    Some(if a <= b { (a, b) } else { (b, a) })
}

/// Open (or reuse) the caller's side of a 1:1 room with `peer`.
///
/// The peer's copy is created lazily when the first message is delivered, so
/// merely opening a conversation does not put an empty row in their inbox.
/// `title` is what the caller's inbox shows: the peer's shown name for people,
/// and a friendlier name for the instance's own assistant account.
pub async fn ensure_dm(
    state: &AppState,
    me: &User,
    peer: &User,
    title: &str,
) -> Result<Chat, AppError> {
    let storage = state.storage_for(me).await?;
    storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(dm_room(me.id, peer.id)),
            title: title.to_owned(),
            kind: ChatKind::Direct,
            avatar_url: None,
            source: Source::Local,
            account_id: None,
        })
        .await
}

/// Serialises profile announcements, so two quick renames cannot leave a vault
/// with the older name.
static PROFILE_ANNOUNCEMENTS: Mutex<()> = Mutex::const_new(());

/// The name each person goes by. The assistant is left out: its chats carry a
/// fixed title that is not its username.
fn shown_names(users: &[User]) -> HashMap<Uuid, String> {
    users
        .iter()
        .filter(|user| !crate::assistant::is_reserved(&user.username))
        .map(|user| (user.id, user.shown_name().to_owned()))
        .collect()
}

/// Catch up with names that changed while this vault was locked.
pub async fn refresh_names(state: &AppState, user: &User) {
    let _guard = PROFILE_ANNOUNCEMENTS.lock().await;
    let result = async {
        let names = shown_names(&state.db.list_users().await?);
        let storage = state.storage_for(user).await?;
        apply_names(state, user, &storage, &names).await
    }
    .await;
    if let Err(error) = result {
        tracing::warn!(code = error.code(), "could not refresh local names");
    }
}

/// Write `names` into one vault and tell its owner about the changed chats.
async fn apply_names(
    state: &AppState,
    owner: &User,
    storage: &Arc<UserStorage>,
    names: &HashMap<Uuid, String>,
) -> Result<(), AppError> {
    let changed = storage.sync_local_names(owner.id, names).await?;
    if changed.is_empty() {
        return Ok(());
    }
    state.invalidate_local_directory(owner.id);
    // Titles and sender names are part of every indexed document.
    state.search.drop_user(owner.id).await;
    state.search.prefetch(owner.id, Arc::clone(storage)).await;
    for chat_id in changed {
        if let Some(chat) = storage.get_chat(chat_id).await? {
            crate::api::broadcast_chat_update(state, storage, owner.id, chat).await?;
        }
    }
    Ok(())
}

/// Spread a changed display name: update the copies in every open vault, then
/// send `user.updated` to the user and to the people who share a room with
/// them. A locked vault, whose rooms nobody can see, hears nothing now and
/// catches up in [`refresh_names`] when it opens.
pub async fn announce_profile(state: &AppState, user_id: Uuid) -> Result<(), AppError> {
    let _guard = PROFILE_ANNOUNCEMENTS.lock().await;
    let users = state.db.list_users().await?;
    let Some(user) = users.iter().find(|user| user.id == user_id) else {
        return Ok(());
    };
    let names = shown_names(std::slice::from_ref(user));
    let event = serde_json::json!({
        "type": "user.updated",
        "data": {
            "user_id": user.id,
            "username": user.username,
            "display_name": user.display_name,
        }
    });

    let own_rooms = rename_in_vault(state, user, &names).await;
    state.ws.broadcast(user.id, event.clone());
    for peer in &users {
        if peer.id == user.id || crate::assistant::is_reserved(&peer.username) {
            continue;
        }
        let peer_rooms = rename_in_vault(state, peer, &names).await;
        if shares_room(
            user.id,
            peer.id,
            own_rooms.as_deref(),
            peer_rooms.as_deref(),
        ) {
            state.ws.broadcast(peer.id, event.clone());
        }
    }
    Ok(())
}

/// Apply `names` to one vault and return its local rooms, or `None` when the
/// vault cannot be read right now.
async fn rename_in_vault(
    state: &AppState,
    owner: &User,
    names: &HashMap<Uuid, String>,
) -> Option<Vec<String>> {
    let result = async {
        let storage = state.storage_for(owner).await?;
        let rooms = storage.local_rooms().await?;
        apply_names(state, owner, &storage, names).await?;
        Ok::<_, AppError>(rooms)
    }
    .await;
    match result {
        Ok(rooms) => Some(rooms),
        Err(error) => {
            // A locked vault is the ordinary case, anything else is not.
            if error.code() == "locked" {
                tracing::debug!("a locked vault will learn the new name later");
            } else {
                tracing::warn!(code = error.code(), "could not rename in a vault");
            }
            None
        }
    }
}

/// Whether the peer has a room in which they see `user`: their 1:1 chat, or the
/// lobby when both have joined it. Judged by the peer's own vault, because a 1:1
/// chat opened by one side does not exist for the other until something is said.
fn shares_room(
    user: Uuid,
    peer: Uuid,
    user_rooms: Option<&[String]>,
    peer_rooms: Option<&[String]>,
) -> bool {
    let has = |rooms: Option<&[String]>, wanted: &str| {
        rooms.is_some_and(|rooms| rooms.iter().any(|room| room == wanted))
    };
    has(peer_rooms, &dm_room(user, peer))
        || (has(peer_rooms, LOBBY_ROOM) && has(user_rooms, LOBBY_ROOM))
}

/// Copy a just-sent local message to the other participants.
pub async fn deliver_local_message(
    state: &AppState,
    sender: &User,
    chat: &Chat,
    message: &Message,
) -> Result<(), AppError> {
    deliver_local_message_as(state, sender, sender.shown_name(), chat, message).await
}

/// Same fan-out with an explicit display name for the sender.
///
/// The instance assistant is `clippal` on the wire but presents itself as
/// `clip pal`; using the display name here keeps the recipient's existing chat
/// title (and the notification) from being renamed to the login name.
pub async fn deliver_local_message_as(
    state: &AppState,
    sender: &User,
    sender_name: &str,
    chat: &Chat,
    message: &Message,
) -> Result<(), AppError> {
    let Some(room) = chat.remote_id.as_deref() else {
        return Ok(());
    };
    if room != LOBBY_ROOM && dm_participants(room).is_none() {
        return Ok(());
    }

    let mut kind = message.kind;
    let mut text = message.text.clone();
    let mut media = None;
    if let Some(media_ref) = message.media.as_ref() {
        if let Some(copied) = read_sender_media(state, sender, media_ref.id).await {
            media = Some(copied);
        } else {
            // The bytes are gone or the sender's vault is unavailable:
            // fall back to the text marker instead of dropping the message.
            kind = MessageKind::Text;
            if text.as_deref().is_none_or(|value| value.trim().is_empty()) {
                text = Some("[attachment]".to_owned());
            }
        }
    }
    if crate::storage::is_droppable_system_message(kind, text.as_deref()) {
        // Legacy generic placeholders must not be fanned out into local copies.
        return Ok(());
    }
    let base = PendingLocal {
        inbox_id: None,
        room: room.to_owned(),
        chat_title: String::new(),
        source_message_id: message.id,
        sender_id: sender.id,
        sender_name: sender_name.to_owned(),
        text,
        kind,
        timestamp: message.timestamp,
        media,
    };

    let recipients = if room == LOBBY_ROOM {
        state.db.list_users().await?
    } else {
        let (a, b) = dm_participants(room).expect("checked above");
        if sender.id != a && sender.id != b {
            // A hand-written room id must not fan out to bystanders.
            return Ok(());
        }
        let mut recipients = Vec::new();
        for id in [a, b] {
            if id == sender.id {
                continue;
            }
            if let Some(user) = state.db.find_user_by_id(id).await? {
                recipients.push(user);
            }
        }
        recipients
    };

    for user in recipients {
        if user.id == sender.id {
            continue;
        }
        let mut pending = base.clone();
        pending.chat_title = if room == LOBBY_ROOM {
            LOBBY_TITLE.to_owned()
        } else {
            sender_name.to_owned()
        };
        match state.storage_for(&user).await {
            Ok(storage) => {
                if let Err(error) = deliver_to_storage(state, &user, &storage, &pending, true).await
                {
                    tracing::debug!(
                        code = error.code(),
                        user = %user.username,
                        "could not deliver a local message"
                    );
                }
            }
            Err(error) => {
                // Locked or not yet opened: hold the copy until unlock. A
                // locked vault cannot be read, so the chat mute is unknown;
                // the phone is still woken because the text is readable in the
                // envelope. Replay after unlock passes `notify: false`.
                let locked = error.code() == "locked";
                let stored = state.local.push(user.id, pending).await;
                if locked {
                    crate::api::notify_locked_local(state, &user, &stored).await;
                    state.unlocks.nudge_inbox(user.id);
                }
            }
        }
    }
    Ok(())
}

/// Read a message's media from its sender's vault as plaintext bytes plus the
/// metadata needed to recreate an independent row in a recipient's vault.
pub(crate) async fn read_sender_media(
    state: &AppState,
    sender: &User,
    media_id: Uuid,
) -> Option<PendingMedia> {
    let storage = match state.storage_for(sender).await {
        Ok(storage) => storage,
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                user = %sender.username,
                "could not open the sender vault to copy local media"
            );
            return None;
        }
    };
    let (media, bytes) = match storage.read_media_bytes(media_id).await {
        Ok(result) => result,
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                user = %sender.username,
                "could not read local media for fan-out"
            );
            return None;
        }
    };
    // Unknown counts as transient: the copy then only misses the backup.
    let transient = storage.media_is_transient(media_id).await.unwrap_or(true);
    Some(PendingMedia {
        kind: media.kind,
        mime_type: media.mime_type,
        file_name: media.file_name,
        width: media.width,
        height: media.height,
        duration_ms: media.duration_ms,
        // Local copies are always normal, persistent attachments: the sender's
        // view-once/ephemeral flags and expiry must not leak into the
        // recipient's row (local rooms do not support view-once). `ephemeral`
        // only tells `copy_media_into_storage` to keep the copy out of the
        // recipient's cloud backup.
        view_once: false,
        ephemeral: transient,
        expires_at: None,
        voice_note: media.voice_note,
        waveform: media.waveform,
        transcription: media.transcription,
        transcription_status: media.transcription_status,
        bytes: bytes.into(),
    })
}

/// Re-store one pending attachment in a recipient's vault, returning the new
/// media id or logging why the copy failed so the caller can fall back to text.
pub(crate) async fn copy_media_into_storage(
    storage: &UserStorage,
    user: &User,
    media: &PendingMedia,
) -> Option<Uuid> {
    let new_media = NewMedia {
        id: None,
        kind: media.kind,
        mime_type: media.mime_type.clone(),
        file_name: media.file_name.clone(),
        width: media.width,
        height: media.height,
        duration_ms: media.duration_ms,
        // Defense in depth: a copied media row is always normal and persistent.
        view_once: false,
        ephemeral: false,
        expires_at: None,
        voice_note: media.voice_note,
        waveform: media.waveform.clone(),
        transcription: media.transcription.clone(),
        transcription_status: media.transcription_status.clone(),
    };
    let bytes: &[u8] = &media.bytes;
    match storage.insert_media(new_media, bytes).await {
        Ok(copied) => {
            let transient = media.view_once || media.ephemeral || media.expires_at.is_some();
            if transient && storage.exclude_media_from_cloud(copied.id).await.is_err() {
                let _ = storage.delete_unreferenced_media(copied.id).await;
                return None;
            }
            Some(copied.id)
        }
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                user = %user.username,
                "could not copy local media into a vault"
            );
            None
        }
    }
}

async fn deliver_to_storage(
    state: &AppState,
    user: &User,
    storage: &Arc<UserStorage>,
    pending: &PendingLocal,
    notify: bool,
) -> Result<(), AppError> {
    if crate::storage::is_droppable_system_message(pending.kind, pending.text.as_deref()) {
        // A queued copy from an older build can still carry a generic
        // placeholder; drop it on replay too.
        return Ok(());
    }
    let kind = if dm_participants(&pending.room).is_some() {
        ChatKind::Direct
    } else {
        ChatKind::Group
    };
    let chat = storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(pending.room.clone()),
            title: pending.chat_title.clone(),
            kind,
            avatar_url: None,
            source: Source::Local,
            account_id: None,
        })
        .await?;
    let remote_id = format!("ppipac:msg:{}", pending.source_message_id);
    if storage
        .find_message_by_remote_id(chat.id, &remote_id)
        .await?
        .is_some()
    {
        // At-least-once replay: the copy is already stored, so do not copy its
        // media again (which would orphan the new row) or notify twice.
        return Ok(());
    }
    let is_direct = kind == ChatKind::Direct;
    let copy = insert_local_copy(storage, user, chat.id, pending, &remote_id).await?;
    // Same as every bridged message: without it the chat never looks unread.
    let chat = storage.increment_unread(chat.id).await?;
    crate::api::index_message(state, user.id, storage, &copy).await;
    crate::api::broadcast_message_event(state, user.id, "message.new", &copy);
    let chat_id = chat.id;
    if let Err(error) = crate::api::broadcast_chat_update(state, storage, user.id, chat).await {
        tracing::debug!(code = error.code(), "could not broadcast a local chat");
    }
    // A direct room is already named after the sender, so the notification
    // title does not repeat the name.
    let chat_title = if is_direct {
        ""
    } else {
        pending.chat_title.as_str()
    };
    if notify {
        crate::api::notify_incoming(
            state,
            user,
            chat_id,
            &copy,
            chat_title,
            Some(&pending.sender_name),
        )
        .await;
    }
    Ok(())
}

/// Copy an attachment (if any) and insert the recipient's message row. An
/// attachment copied ahead of a failed or deduped insert is deleted again so
/// a retry cannot leave an orphaned media row or file behind.
async fn insert_local_copy(
    storage: &UserStorage,
    user: &User,
    chat_id: Uuid,
    pending: &PendingLocal,
    remote_id: &str,
) -> Result<Message, AppError> {
    let mut copy_kind = pending.kind;
    let mut copy_text = pending.text.clone();
    let mut media_id = None;
    if let Some(media) = pending.media.as_ref() {
        if let Some(copied) = copy_media_into_storage(storage, user, media).await {
            media_id = Some(copied);
        } else {
            copy_kind = MessageKind::Text;
            if copy_text
                .as_deref()
                .is_none_or(|value| value.trim().is_empty())
            {
                copy_text = Some("[attachment]".to_owned());
            }
        }
    }
    let copy = match storage
        .insert_message(NewMessage {
            client_id: None,
            id: None,
            chat_id,
            remote_id: Some(remote_id.to_owned()),
            sender_id: Some(pending.sender_id.to_string()),
            sender_name: Some(pending.sender_name.clone()),
            sender_avatar: None,
            direction: Direction::Incoming,
            kind: copy_kind,
            text: copy_text,
            media_id,
            timestamp: pending.timestamp,
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Sent,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Local,
            account_id: None,
        })
        .await
    {
        Ok(copy) => copy,
        Err(error) => {
            if let Some(media_id) = media_id {
                if let Err(cleanup) = storage.delete_unreferenced_media(media_id).await {
                    tracing::debug!(
                        code = cleanup.code(),
                        "could not clean up orphaned local media copy"
                    );
                }
            }
            return Err(error);
        }
    };
    if let Some(copied_media) = media_id {
        if copy.media.as_ref().map(|media| media.id) != Some(copied_media) {
            // A concurrent insert won the dedupe race; drop our unused copy.
            if let Err(error) = storage.delete_unreferenced_media(copied_media).await {
                tracing::debug!(
                    code = error.code(),
                    "could not clean up duplicate local media copy"
                );
            }
        }
    }
    Ok(copy)
}

/// Copy a read receipt from the reader's side of a 1:1 room into the sender's
/// own copy.
///
/// Copies are tagged `ppipac:msg:<source id>`, so the reader's incoming rows
/// map straight back to the sender's message id. The update happens in the
/// sender's vault and the event is broadcast to the sender only; a locked
/// sender vault simply means no receipt yet, and the next read can deliver it.
/// Lobby chats have no single peer and are ignored.
pub async fn deliver_read_receipt(
    state: &AppState,
    reader: &User,
    chat: &Chat,
) -> Result<(), AppError> {
    let Some(room) = chat.remote_id.as_deref() else {
        return Ok(());
    };
    let Some((a, b)) = dm_participants(room) else {
        return Ok(());
    };
    if reader.id != a && reader.id != b {
        return Ok(());
    }
    let peer_id = if reader.id == a { b } else { a };
    let Some(peer) = state.db.find_user_by_id(peer_id).await? else {
        return Ok(());
    };

    let reader_storage = state.storage_for(reader).await?;
    let remote_ids = reader_storage
        .remote_ids_for_direction(chat.id, Direction::Incoming, 200)
        .await?;
    if remote_ids.is_empty() {
        return Ok(());
    }
    let Ok(peer_storage) = state.storage_for(&peer).await else {
        return Ok(());
    };
    let Some(peer_chat) = peer_storage.get_chat_by_remote_id(room).await? else {
        return Ok(());
    };

    let mut updated_ids = Vec::new();
    for remote in remote_ids {
        let Some(source) = remote.strip_prefix("ppipac:msg:") else {
            continue;
        };
        let Ok(source_id) = Uuid::parse_str(source) else {
            continue;
        };
        let Some(message) = peer_storage.get_message(source_id).await? else {
            continue;
        };
        if message.chat_id != peer_chat.id
            || message.status == DeliveryStatus::Read
            || message.sender_id != peer.id.to_string()
        {
            continue;
        }
        peer_storage
            .set_status(message.id, DeliveryStatus::Read)
            .await?;
        updated_ids.push(message.id);
        if let Some(message) = peer_storage.get_message(message.id).await? {
            crate::api::broadcast_message_event(state, peer.id, "message.updated", &message);
        }
    }
    if !updated_ids.is_empty() {
        state.ws.broadcast(
            peer.id,
            serde_json::json!({
                "type": "receipt",
                "data": {
                    "chat_id": peer_chat.id,
                    "message_ids": updated_ids,
                    "status": "read",
                    "timestamp": chrono::Utc::now(),
                }
            }),
        );
    }
    Ok(())
}

/// Relay a typing indicator from the sender's side of a 1:1 room to the peer.
///
/// The event is broadcast to the peer account only, addressed to the peer's own
/// chat row for the same room (their local chat id). A missing peer chat row,
/// a locked peer vault or a non-participant room is ignored: there is nothing
/// to show, and typing state is ephemeral rather than queueable. The lobby has
/// no single peer and stays typing-free.
pub async fn deliver_typing(
    state: &AppState,
    sender: &User,
    chat: &Chat,
    is_typing: bool,
) -> Result<(), AppError> {
    let Some(room) = chat.remote_id.as_deref() else {
        return Ok(());
    };
    let Some((a, b)) = dm_participants(room) else {
        return Ok(());
    };
    if sender.id != a && sender.id != b {
        return Ok(());
    }
    let peer_id = if sender.id == a { b } else { a };
    let Some(peer) = state.db.find_user_by_id(peer_id).await? else {
        return Ok(());
    };
    let Ok(peer_storage) = state.storage_for(&peer).await else {
        return Ok(());
    };
    let Some(peer_chat) = peer_storage.get_chat_by_remote_id(room).await? else {
        return Ok(());
    };
    state.ws.broadcast(
        peer.id,
        serde_json::json!({
            "type": "typing",
            "data": {
                "chat_id": peer_chat.id,
                "user_id": sender.id.to_string(),
                "is_typing": is_typing,
                "timestamp": chrono::Utc::now(),
            }
        }),
    );
    Ok(())
}

/// Mirror an edit into the other participant's copy of a 1:1 room.
pub async fn deliver_edit(
    state: &AppState,
    author: &User,
    storage: &UserStorage,
    chat: &Chat,
    message: &Message,
) -> Result<(), AppError> {
    let text = message.text.clone().unwrap_or_default();
    fan_out_mutation(
        state,
        author,
        storage,
        chat,
        message,
        LocalMutationAction::Edit { text },
    )
    .await
}

/// Mirror a delete-for-everyone into the other participant's copy.
pub async fn deliver_delete(
    state: &AppState,
    author: &User,
    storage: &UserStorage,
    chat: &Chat,
    message: &Message,
    reason: &str,
) -> Result<(), AppError> {
    fan_out_mutation(
        state,
        author,
        storage,
        chat,
        message,
        LocalMutationAction::Delete {
            reason: reason.to_owned(),
        },
    )
    .await
}

/// Mirror a reaction into the other participant's copy.
pub async fn deliver_reaction(
    state: &AppState,
    author: &User,
    storage: &UserStorage,
    chat: &Chat,
    message: &Message,
    emoji: &str,
    remove: bool,
) -> Result<(), AppError> {
    fan_out_mutation(
        state,
        author,
        storage,
        chat,
        message,
        LocalMutationAction::React {
            emoji: emoji.to_owned(),
            remove,
        },
    )
    .await
}

/// Resolve the recipient and either apply the action now or hold it until
/// their vault unlocks. The lobby has no single peer, so it is ignored.
async fn fan_out_mutation(
    state: &AppState,
    actor: &User,
    storage: &UserStorage,
    chat: &Chat,
    message: &Message,
    action: LocalMutationAction,
) -> Result<(), AppError> {
    let Some(room) = chat.remote_id.as_deref() else {
        return Ok(());
    };
    let Some((a, b)) = dm_participants(room) else {
        return Ok(());
    };
    if actor.id != a && actor.id != b {
        return Ok(());
    }
    let Some(target_id) = peer_copy_id(storage, message).await else {
        return Ok(());
    };
    let peer_id = if actor.id == a { b } else { a };
    let Some(peer) = state.db.find_user_by_id(peer_id).await? else {
        return Ok(());
    };
    let pending = PendingMutation {
        inbox_id: None,
        room: room.to_owned(),
        actor_id: actor.id,
        target_id,
        action,
    };
    match state.storage_for(&peer).await {
        Ok(storage) => {
            if let Err(error) = apply_mutation(state, &peer, &storage, &pending).await {
                tracing::debug!(
                    code = error.code(),
                    user = %peer.username,
                    "could not mirror a local action"
                );
            }
        }
        // Locked vault: hold it beside the queued message copies.
        Err(error) => {
            state.local.push_mutation(peer.id, pending).await;
            if error.code() == "locked" {
                state.unlocks.nudge_inbox(peer.id);
            }
        }
    }
    Ok(())
}

/// The id of the same message in the other participant's vault. Our outgoing
/// message keeps its id there, while an incoming copy is tagged with the
/// peer's original id.
async fn peer_copy_id(storage: &UserStorage, message: &Message) -> Option<Uuid> {
    match message.direction {
        Direction::Outgoing => Some(message.id),
        Direction::Incoming => storage
            .get_remote_id(message.id)
            .await
            .ok()
            .flatten()
            .and_then(|remote| remote.strip_prefix("ppipac:msg:").map(str::to_owned))
            .and_then(|id| Uuid::parse_str(&id).ok()),
    }
}

async fn apply_mutation(
    state: &AppState,
    owner: &User,
    storage: &UserStorage,
    pending: &PendingMutation,
) -> Result<(), AppError> {
    let Some(chat) = storage.get_chat_by_remote_id(&pending.room).await? else {
        return Ok(());
    };
    // An outgoing message keeps its id in the receiver's vault only when the
    // receiver stored it first; the general case is the copy tagged after our
    // id, so fall back to that tag when the id does not resolve here.
    let message = match storage.get_message(pending.target_id).await? {
        Some(message) if message.chat_id == chat.id => message,
        _ => {
            let tag = format!("ppipac:msg:{}", pending.target_id);
            let Some(message) = storage.find_message_by_remote_id(chat.id, &tag).await? else {
                return Ok(());
            };
            message
        }
    };

    match &pending.action {
        LocalMutationAction::Edit { text } => {
            let updated = storage
                .update_message_text(message.id, text, chrono::Utc::now())
                .await?;
            crate::api::index_message(state, owner.id, storage, &updated).await;
            crate::api::broadcast_message_event(state, owner.id, "message.updated", &updated);
        }
        LocalMutationAction::Delete { reason } => {
            let deleted = storage.mark_deleted(message.id, Some(reason)).await?;
            state.search.set_deleted(owner.id, deleted.id, true).await;
            let deleted_at = deleted.deleted_at;
            let deleted_reason = deleted.deleted_reason.clone();
            state.ws.broadcast(
                owner.id,
                serde_json::json!({
                    "type": "message.deleted",
                    "data": {
                        "message_id": deleted.id,
                        "chat_id": deleted.chat_id,
                        "deleted_at": deleted_at,
                        "deleted_reason": deleted_reason,
                    }
                }),
            );
        }
        LocalMutationAction::React { emoji, remove } => {
            let actor = pending.actor_id.to_string();
            let mut reactions = message.reactions.clone();
            // One reaction per person, as in WhatsApp: a new emoji replaces
            // the old one and a removal clears the sender's only chip.
            reactions.retain(|reaction| reaction.sender_id != actor);
            if !remove {
                reactions.push(crate::models::Reaction {
                    emoji: emoji.clone(),
                    sender_id: actor,
                    timestamp: chrono::Utc::now()
                        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                });
            }
            let value = serde_json::to_value(&reactions)
                .map_err(|error| AppError::internal(format_args!("invalid reactions: {error}")))?;
            storage.set_reactions(message.id, &value).await?;
            if let Some(updated) = storage.get_message(message.id).await? {
                crate::api::broadcast_message_event(state, owner.id, "message.updated", &updated);
            }
        }
    }
    if let Err(error) = crate::api::broadcast_chat_update(state, storage, owner.id, chat).await {
        tracing::debug!(
            code = error.code(),
            "could not broadcast a mirrored local action"
        );
    }
    Ok(())
}

/// Deliver queued copies one by one. On the first transient failure, put the
/// failed item and every item after it back in order so none of the taken
/// queue is lost.
async fn flush_pending_items<F, Fut>(
    queue: &LocalQueue,
    user_id: Uuid,
    pending: Vec<PendingLocal>,
    mut deliver: F,
) -> bool
where
    F: FnMut(PendingLocal) -> Fut,
    Fut: std::future::Future<Output = Result<(), AppError>>,
{
    let mut items = pending.into_iter();
    while let Some(item) = items.next() {
        // The phone already saw a banner when this copy was queued; replaying
        // it must not notify a second time.
        let attempt = item.clone();
        if let Err(error) = deliver(attempt).await {
            tracing::debug!(code = error.code(), "could not replay a local message");
            queue.push(user_id, item).await;
            for remaining in items {
                queue.push(user_id, remaining).await;
            }
            return false;
        }
        queue.settle(item.inbox_id).await;
    }
    true
}

/// Replay everything that waited for this vault: first what this process holds
/// in memory together with what an earlier process left sealed on disk, then
/// the bridge events. Does nothing while the vault is locked.
pub async fn flush_inbox(state: &Arc<AppState>, user: &User) {
    let lock = state.local.replay_lock(user.id).await;
    let _replay = lock.lock().await;
    if user.storage_mode == StorageMode::Encrypted {
        let Some(key) = state.unlocks.peek_key(user.id) else {
            return;
        };
        if let Err(error) = state
            .db
            .set_inbox_key(user.id, &crypto::inbox_public_key(&key))
            .await
        {
            tracing::warn!(code = error.code(), "could not publish an inbox key");
        }
        if let Err(error) = state.local.restore(user.id, &key).await {
            tracing::warn!(code = error.code(), "could not read the sealed queue");
        }
    }
    flush_pending(state, user.clone()).await;
    crate::api::flush_pending_bridge(state, user).await;
}

/// How long a read waits for a replay that is still running.
const REPLAY_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// Let a just-unlocked client read its inbox only after the waiting messages
/// are stored, so the first chat list already contains them.
///
/// The replay runs in its own task: a client that disconnects must not cancel
/// it halfway through.
pub async fn wait_for_inbox(state: &Arc<AppState>, user: &User) {
    let lock = state.local.replay_lock(user.id).await;
    if lock.try_lock().is_ok() && !state.local.has_waiting(user.id).await {
        return;
    }
    let (task_state, task_user) = (Arc::clone(state), user.clone());
    let replay = tokio::spawn(async move { flush_inbox(&task_state, &task_user).await });
    if tokio::time::timeout(REPLAY_WAIT, replay).await.is_err() {
        tracing::debug!(user_id = %user.id, "queued messages are still being stored");
    }
}

/// Deliver copies that waited for this user's vault to unlock.
async fn flush_pending(state: &AppState, user: User) {
    let pending = state.local.take(user.id).await;
    let mutations = state.local.take_mutations(user.id).await;
    if pending.is_empty() && mutations.is_empty() {
        return;
    }
    let Ok(storage) = state.storage_for(&user).await else {
        for item in pending {
            state.local.push(user.id, item).await;
        }
        for item in mutations {
            state.local.push_mutation(user.id, item).await;
        }
        return;
    };
    let delivered = flush_pending_items(&state.local, user.id, pending, |item| {
        let storage = Arc::clone(&storage);
        let user = user.clone();
        async move { deliver_to_storage(state, &user, &storage, &item, false).await }
    })
    .await;
    if !delivered {
        // Do not consume follow-ups whose message is still queued.
        for item in mutations {
            state.local.push_mutation(user.id, item).await;
        }
        return;
    }
    // A message is delivered before the edits and deletes that reference it,
    // so replaying the queues in order reproduces what the sender saw.
    flush_pending_mutations(&state.local, user.id, mutations, |item| {
        let storage = Arc::clone(&storage);
        let user = user.clone();
        async move { apply_mutation(state, &user, &storage, &item).await }
    })
    .await;
}

/// Apply queued follow-ups in order, re-queueing the failed action and every
/// action after it on the first transient failure.
async fn flush_pending_mutations<F, Fut>(
    queue: &LocalQueue,
    user_id: Uuid,
    mutations: Vec<PendingMutation>,
    mut apply: F,
) where
    F: FnMut(PendingMutation) -> Fut,
    Fut: std::future::Future<Output = Result<(), AppError>>,
{
    let mut items = mutations.into_iter();
    while let Some(item) = items.next() {
        let attempt = item.clone();
        if let Err(error) = apply(attempt).await {
            tracing::debug!(code = error.code(), "could not replay a local action");
            queue.push_mutation(user_id, item).await;
            for remaining in items {
                queue.push_mutation(user_id, remaining).await;
            }
            return;
        }
        queue.settle(item.inbox_id).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dm_rooms_are_sorted_and_stable() {
        let a = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        let b = Uuid::parse_str("22222222-2222-2222-2222-222222222222").unwrap();
        assert_eq!(dm_room(a, b), dm_room(b, a));
        assert_eq!(
            dm_room(a, b),
            "ppipac:dm:11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222"
        );
        assert_eq!(dm_participants(&dm_room(a, b)), Some((a, b)));
    }

    #[test]
    fn malformed_room_ids_are_rejected() {
        assert_eq!(dm_participants("ppipac:lobby"), None);
        assert_eq!(dm_participants("ppipac:dm:not-a-uuid:also-not"), None);
        let a = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        assert_eq!(dm_participants(&dm_room(a, a)), None);
    }

    fn pending_bridge(timestamp_ms: i64) -> PendingBridgeMessage {
        PendingBridgeMessage {
            inbox_id: None,
            kind: "message".to_owned(),
            data: serde_json::json!({ "timestamp_ms": timestamp_ms }),
            source: Source::Whatsapp,
            account_id: None,
            timestamp_ms,
        }
    }

    #[tokio::test]
    async fn bridge_queue_keeps_the_newest_and_evicts_the_oldest() {
        let queue = LocalQueue::default();
        let user = Uuid::new_v4();
        for timestamp_ms in 0..=i64::try_from(MAX_QUEUED).unwrap() {
            assert!(
                queue.push_bridge(user, pending_bridge(timestamp_ms)).await,
                "an in-order push must be accepted"
            );
        }
        let queued = queue.take_bridge(user).await;
        assert_eq!(queued.len(), MAX_QUEUED);
        // The documented end is the oldest: the first event was evicted.
        assert_eq!(queued.first().map(|item| item.timestamp_ms), Some(1));
        assert_eq!(
            queued.last().map(|item| item.timestamp_ms),
            Some(i64::try_from(MAX_QUEUED).unwrap())
        );
    }

    #[tokio::test]
    async fn bridge_queue_refuses_an_event_older_than_everything_queued() {
        let queue = LocalQueue::default();
        let user = Uuid::new_v4();
        for timestamp_ms in 100..100 + i64::try_from(MAX_QUEUED).unwrap() {
            assert!(queue.push_bridge(user, pending_bridge(timestamp_ms)).await);
        }
        // Refused: accepting this would evict fresher context for staler context.
        assert!(!queue.push_bridge(user, pending_bridge(99)).await);
        let queued = queue.take_bridge(user).await;
        assert_eq!(queued.len(), MAX_QUEUED);
        assert_eq!(queued.first().map(|item| item.timestamp_ms), Some(100));
    }

    fn pending_copy(index: usize) -> PendingLocal {
        PendingLocal {
            inbox_id: None,
            room: "ppipac:lobby".to_owned(),
            chat_title: LOBBY_TITLE.to_owned(),
            source_message_id: Uuid::new_v4(),
            sender_id: Uuid::new_v4(),
            sender_name: format!("sender {index}"),
            text: Some(format!("copy {index}")),
            kind: MessageKind::Text,
            timestamp: chrono::Utc::now(),
            media: None,
        }
    }

    fn pending_photo(text: Option<&str>, bytes: usize) -> PendingLocal {
        PendingLocal {
            inbox_id: None,
            room: "ppipac:dm:11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222".to_owned(),
            chat_title: "sender".to_owned(),
            source_message_id: Uuid::new_v4(),
            sender_id: Uuid::new_v4(),
            sender_name: "sender".to_owned(),
            text: text.map(str::to_owned),
            kind: MessageKind::Image,
            timestamp: chrono::Utc::now(),
            media: Some(PendingMedia {
                kind: MediaKind::Image,
                mime_type: "image/png".to_owned(),
                file_name: Some("photo.png".to_owned()),
                width: Some(1),
                height: Some(1),
                duration_ms: None,
                view_once: false,
                ephemeral: false,
                expires_at: None,
                voice_note: false,
                waveform: None,
                transcription: None,
                transcription_status: None,
                bytes: Arc::from(vec![7_u8; bytes]),
            }),
        }
    }

    #[tokio::test]
    async fn local_copy_queue_media_budget_degrades_and_frees_bytes() {
        let queue = LocalQueue::with_media_budget(10);
        let user = Uuid::new_v4();

        let first = queue.push(user, pending_photo(None, 6)).await;
        assert!(first.media.is_some(), "first attachment fits the budget");

        // 6 + 6 exceeds the 10-byte budget: bytes are not retained and the
        // copy degrades to the text marker.
        let overflow = queue.push(user, pending_photo(None, 6)).await;
        assert!(overflow.media.is_none(), "overflowing bytes were dropped");
        assert_eq!(overflow.kind, MessageKind::Text);
        assert_eq!(overflow.text.as_deref(), Some("[attachment]"));
        let overflow_id = overflow.source_message_id;

        // A caption is preserved when its attachment is degraded.
        let captioned = queue.push(user, pending_photo(Some("holiday"), 6)).await;
        assert!(captioned.media.is_none());
        assert_eq!(captioned.kind, MessageKind::Text);
        assert_eq!(captioned.text.as_deref(), Some("holiday"));

        // Remaining budget is still usable after the degraded items.
        let last = queue.push(user, pending_photo(None, 4)).await;
        assert!(last.media.is_some(), "remaining budget still fits");

        let queued = queue.take(user).await;
        assert_eq!(queued.len(), 4);
        assert!(queued[0].media.is_some());
        assert!(queued[1].media.is_none());
        assert!(queued[2].media.is_none());
        assert!(queued[3].media.is_some());

        // The degraded copy delivers as an ordinary text message; taking the
        // queue released the budget for the next locked stretch.
        let delivered = flush_pending_items(&queue, user, queued, move |item| async move {
            if item.source_message_id == overflow_id {
                assert_eq!(item.kind, MessageKind::Text);
                assert_eq!(item.text.as_deref(), Some("[attachment]"));
                assert!(item.media.is_none());
            }
            Ok(())
        })
        .await;
        assert!(delivered);
        assert!(queue.take(user).await.is_empty());
        let after_release = queue.push(user, pending_photo(None, 10)).await;
        assert!(
            after_release.media.is_some(),
            "budget was released on flush"
        );
    }

    #[tokio::test]
    async fn flush_pending_items_requeues_failed_and_remaining_in_order() {
        let queue = LocalQueue::default();
        let user = Uuid::new_v4();
        let items: Vec<PendingLocal> = (0..3).map(pending_copy).collect();
        let fail_id = items[1].source_message_id;
        let delivered = flush_pending_items(&queue, user, items, move |item| {
            let failed = item.source_message_id == fail_id;
            async move {
                if failed {
                    Err(AppError::internal("transient storage failure"))
                } else {
                    Ok(())
                }
            }
        })
        .await;
        assert!(!delivered);
        let queued = queue.take(user).await;
        let texts: Vec<&str> = queued
            .iter()
            .filter_map(|item| item.text.as_deref())
            .collect();
        assert_eq!(
            texts,
            vec!["copy 1", "copy 2"],
            "failed item and everything after it stay queued in order"
        );
    }

    #[tokio::test]
    async fn flush_pending_mutations_requeues_failed_and_remaining_in_order() {
        let queue = LocalQueue::default();
        let user = Uuid::new_v4();
        let make = |index: usize| {
            PendingMutation {
            inbox_id: None,
            room: "ppipac:dm:11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222".to_owned(),
            actor_id: Uuid::new_v4(),
            target_id: Uuid::from_u128(index as u128 + 1),
            action: LocalMutationAction::Edit {
                text: format!("edit {index}"),
            },
        }
        };
        let items: Vec<PendingMutation> = (0..3).map(make).collect();
        let fail_id = items[1].target_id;
        flush_pending_mutations(&queue, user, items, move |item| {
            let failed = item.target_id == fail_id;
            async move {
                if failed {
                    Err(AppError::internal("transient storage failure"))
                } else {
                    Ok(())
                }
            }
        })
        .await;
        let queued = queue.take_mutations(user).await;
        let target_ids: Vec<Uuid> = queued.iter().map(|item| item.target_id).collect();
        assert_eq!(
            target_ids,
            vec![Uuid::from_u128(2), Uuid::from_u128(3)],
            "failed mutation and everything after it stay queued in order"
        );
    }

    #[tokio::test]
    async fn local_copy_queue_keeps_the_newest() {
        let queue = LocalQueue::default();
        let user = Uuid::new_v4();
        let item = pending_copy;
        for index in 0..=MAX_QUEUED {
            queue.push(user, item(index)).await;
        }
        let queued = queue.take(user).await;
        assert_eq!(queued.len(), MAX_QUEUED);
        assert_eq!(
            queued.first().and_then(|entry| entry.text.as_deref()),
            Some("copy 1")
        );
        assert_eq!(
            queued.last().and_then(|entry| entry.text.clone()),
            Some(format!("copy {MAX_QUEUED}"))
        );
    }
}
