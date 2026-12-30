//Co-created by ai DeepSeek V4.1 Flash 1017
//! Firebase Cloud Messaging (HTTP v1) delivery.
//!
//! Android's own notification system requires Google Play services, so the
//! app registers its FCM token with this server and the server sends one
//! message per inbound chat message. The service account JSON is read once at
//! startup; without it the feature stays off and ntfy remains the fallback.
//!
//! Nothing here talks to Expo's push service. The request goes straight to
//! `fcm.googleapis.com` with an OAuth token minted from the service account.
//!
//! Messages are **data-only**. FCM's declarative `notification.image` is a
//! single picture: the Firebase SDK paints it as both the large icon and the
//! expanded big picture (`DisplayNotification.waitForAndApplyImageDownload`
//! calls `setLargeIcon` *and* `BigPictureStyle.bigPicture` with the same
//! bitmap), and `expo-notifications` only ever uses it as the large icon. A
//! Beeper-style banner needs two different pictures — the chat photo on the
//! left and the attachment on the right — so the phone builds the notification
//! itself from the data keys below.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{RwLock, Semaphore};
use uuid::Uuid;

use crate::config::Config;
use crate::db::Database;

const SCOPE: &str = "https://www.googleapis.com/auth/firebase.messaging";
const DEFAULT_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
const FCM_BASE: &str = "https://fcm.googleapis.com/v1/projects";

#[derive(Debug, thiserror::Error)]
pub enum PushError {
    #[error("service account is unreadable: {0}")]
    Config(String),
    #[error("push transport failed: {0}")]
    Transport(String),
    #[error("push was rejected: {0}")]
    Rejected(String),
    #[error("the device token is no longer valid")]
    InvalidToken,
}

#[derive(Debug, Deserialize)]
struct ServiceAccount {
    project_id: String,
    client_email: String,
    private_key: String,
    #[serde(default)]
    private_key_id: Option<String>,
    #[serde(default)]
    token_uri: Option<String>,
}

#[derive(Debug)]
struct CachedToken {
    value: String,
    expires_at: i64,
}

/// A configured FCM sender. Cloning is cheap because the HTTP client and the
/// signing key are shared.
#[derive(Clone)]
pub struct Fcm {
    project_id: String,
    client_email: String,
    token_uri: String,
    key: EncodingKey,
    key_id: Option<String>,
    http: reqwest::Client,
    cached: Arc<RwLock<Option<CachedToken>>>,
}

impl std::fmt::Debug for Fcm {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Fcm")
            .field("project_id", &self.project_id)
            .field("client_email", &self.client_email)
            .finish_non_exhaustive()
    }
}

impl Fcm {
    /// Read and validate a Google service account JSON file.
    pub fn from_file(path: &Path) -> Result<Self, PushError> {
        let bytes = std::fs::read(path)
            .map_err(|error| PushError::Config(format!("{}: {error}", path.display())))?;
        let account: ServiceAccount = serde_json::from_slice(&bytes)
            .map_err(|error| PushError::Config(format!("{}: {error}", path.display())))?;
        if account.project_id.trim().is_empty()
            || account.client_email.trim().is_empty()
            || !account.private_key.contains("PRIVATE KEY")
        {
            return Err(PushError::Config(
                "service account JSON is missing project_id, client_email or private_key"
                    .to_owned(),
            ));
        }
        Self::new(
            account.project_id,
            account.client_email,
            account.private_key,
            account.private_key_id,
            account.token_uri,
        )
    }

    fn new(
        project_id: String,
        client_email: String,
        private_key: String,
        key_id: Option<String>,
        token_uri: Option<String>,
    ) -> Result<Self, PushError> {
        let key = EncodingKey::from_rsa_pem(private_key.as_bytes())
            .map_err(|error| PushError::Config(format!("private key: {error}")))?;
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(8))
            .build()
            .map_err(|error| PushError::Transport(error.to_string()))?;
        Ok(Self {
            project_id,
            client_email,
            token_uri: token_uri.unwrap_or_else(|| DEFAULT_TOKEN_URI.to_owned()),
            key,
            key_id,
            http,
            cached: Arc::new(RwLock::new(None)),
        })
    }

    #[must_use]
    pub fn project_id(&self) -> &str {
        &self.project_id
    }

    async fn access_token(&self) -> Result<String, PushError> {
        let now = unix_now();
        {
            let cached = self.cached.read().await;
            if let Some(token) = cached.as_ref() {
                if token.expires_at > now + 60 {
                    return Ok(token.value.clone());
                }
            }
        }

        let mut header = Header::new(Algorithm::RS256);
        header.kid = self.key_id.clone();
        let claims = json!({
            "iss": self.client_email,
            "scope": SCOPE,
            "aud": self.token_uri,
            "iat": now,
            "exp": now + 3600,
        });
        let assertion = jsonwebtoken::encode(&header, &claims, &self.key).map_err(|error| {
            PushError::Config(format!("could not sign the OAuth assertion: {error}"))
        })?;

        let response = self
            .http
            .post(&self.token_uri)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
                ("assertion", assertion.as_str()),
            ])
            .send()
            .await
            .map_err(|error| PushError::Transport(error.to_string()))?;
        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(PushError::Rejected(format!(
                "OAuth {status}: {}",
                truncate(&body)
            )));
        }
        let body: Value = response
            .json()
            .await
            .map_err(|error| PushError::Transport(error.to_string()))?;
        let value = body
            .get("access_token")
            .and_then(Value::as_str)
            .ok_or_else(|| PushError::Rejected("OAuth response has no access_token".to_owned()))?
            .to_owned();
        let expires_at = body
            .get("expires_in")
            .and_then(Value::as_i64)
            .map(|seconds| now + seconds)
            .unwrap_or(now + 3000);
        *self.cached.write().await = Some(CachedToken {
            value: value.clone(),
            expires_at,
        });
        Ok(value)
    }

    /// Send one banner to one device token. The phone reads the data payload
    /// and builds the notification; see [`Banner`] for the fields.
    pub async fn send(&self, token: &str, banner: &Banner<'_>) -> Result<(), PushError> {
        let message = payload(token, banner);
        self.send_payload(&message).await
    }

    /// Send a silent, high-priority data-only message. Used to wake the SMS
    /// gateway phone without posting a notification banner.
    pub async fn send_sms_command(&self, token: &str, command_id: &str) -> Result<(), PushError> {
        let message = sms_command_payload(token, command_id);
        self.send_payload(&message).await
    }

    async fn send_payload(&self, message: &Value) -> Result<(), PushError> {
        let access = self.access_token().await?;
        let response = self
            .http
            .post(format!("{FCM_BASE}/{}/messages:send", self.project_id))
            .bearer_auth(access)
            .json(message)
            .send()
            .await
            .map_err(|error| PushError::Transport(error.to_string()))?;
        let status = response.status();
        if status.is_success() {
            return Ok(());
        }
        let text = response.text().await.unwrap_or_default();
        if is_invalid_token(&text) {
            return Err(PushError::InvalidToken);
        }
        Err(PushError::Rejected(format!(
            "FCM {status}: {}",
            truncate(&text)
        )))
    }
}

/// At most one notification per conversation in this window. A burst of
/// messages (a reconnect replay, a busy group) shows the first banner update
/// immediately and coalesces the rest into one trailing banner carrying the
/// newest content. This is deliberately short: a human conversation may have
/// several messages a minute, but each phone should wake once per burst.
pub const PUSH_COALESCE_WINDOW: Duration = Duration::from_secs(10);
/// Upper bound on simultaneous FCM HTTP sends across all conversations.
pub const MAX_CONCURRENT_FCM_SENDS: usize = 4;

/// The chat a locked-vault banner belongs to. The chat row cannot be looked up
/// (or may not exist yet), so the phone resolves this after the unlock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LockedChat {
    pub remote_id: String,
    pub account_id: Option<Uuid>,
}

/// "Unlock to read" in every interface language of the app.
const UNLOCK_HINTS: &[(&str, &str)] = &[
    ("en", "Unlock ppipac to read it"),
    ("cs", "Odemkni ppipac a zpráva se ti ukáže"),
    ("de", "Entsperre ppipac, um sie zu lesen"),
    ("es", "Desbloquea ppipac para leerlo"),
    ("fr", "Déverrouille ppipac pour le lire"),
    ("genz", "unlock ppipac to see it fr"),
    ("id", "Buka kunci ppipac untuk membacanya"),
    ("it", "Sblocca ppipac per leggerlo"),
    ("ja", "ppipac のロックを解除すると読めます"),
    ("ko", "ppipac 잠금을 해제하면 읽을 수 있어요"),
    ("nl", "Ontgrendel ppipac om het te lezen"),
    ("pl", "Odblokuj ppipac, aby przeczytać"),
    ("pt", "Desbloqueia o ppipac para ler"),
    ("ru", "Разблокируйте ppipac, чтобы прочитать"),
    ("sk", "Odomkni ppipac a správa sa ti zobrazí"),
    ("tr", "Okumak için ppipac kilidini aç"),
    ("uk", "Розблокуйте ppipac, щоб прочитати"),
    ("vi", "Mở khóa ppipac để đọc"),
    ("zh", "解锁 ppipac 即可查看"),
];

#[must_use]
pub fn is_supported_locale(locale: &str) -> bool {
    UNLOCK_HINTS.iter().any(|(code, _)| *code == locale)
}

fn unlock_hint(locale: Option<&str>) -> &'static str {
    UNLOCK_HINTS
        .iter()
        .find(|(code, _)| Some(*code) == locale)
        .map_or(UNLOCK_HINTS[0].1, |(_, hint)| *hint)
}

/// An owned banner for the coalescing queue, which outlives the ingest call.
#[derive(Debug, Default, Clone)]
pub struct OwnedBanner {
    pub title: String,
    pub body: String,
    pub chat_id: Option<String>,
    pub message_id: Option<String>,
    /// Set only while the vault is locked.
    pub locked_chat: Option<LockedChat>,
    pub avatar: Option<String>,
    pub picture: Option<String>,
    /// Media row metadata for the phone's notification-seeded bubble, when
    /// the message has an attachment that is safe to describe in the shade.
    pub media: Option<OwnedMediaMeta>,
    pub is_group: Option<bool>,
    pub source: Option<String>,
    pub unread: Option<u32>,
    pub text: Option<String>,
    pub sender: OwnedSender,
}

/// Owned copy of a media row's non-content metadata for the push queue.
#[derive(Debug, Default, Clone)]
pub struct OwnedMediaMeta {
    pub id: String,
    pub kind: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub file_name: Option<String>,
    pub thumbnail_available: bool,
}

#[derive(Debug, Default, Clone)]
pub struct OwnedSender {
    pub name: Option<String>,
    pub id: Option<String>,
    pub kind: Option<String>,
    pub timestamp: Option<String>,
    pub avatar: Option<String>,
}

impl OwnedBanner {
    /// A locked-vault banner says that the message waits behind the unlock;
    /// without it the message seems to be missing from the app.
    #[must_use]
    fn with_unlock_hint(&self, locale: Option<&str>) -> Self {
        let mut banner = self.clone();
        if banner.locked_chat.is_some() {
            let hint = unlock_hint(locale);
            banner.body = format!("{}\n🔒 {hint}", banner.body);
            banner.text = banner.text.map(|text| format!("{text}\n🔒 {hint}"));
        }
        banner
    }

    /// Conversation used for rate limiting. Two people writing to a locked
    /// vault must not replace each other's banner.
    fn conversation(&self, chat_id: Option<Uuid>) -> Option<Uuid> {
        chat_id.or_else(|| {
            let chat = self.locked_chat.as_ref()?;
            let account = chat.account_id.map(|id| id.to_string()).unwrap_or_default();
            let digest = crate::crypto::sha256(format!("{account}:{}", chat.remote_id).as_bytes());
            Uuid::from_slice(&digest[..16]).ok()
        })
    }

    #[must_use]
    pub fn as_banner(&self) -> Banner<'_> {
        Banner {
            title: &self.title,
            body: &self.body,
            chat_id: self.chat_id.as_deref(),
            message_id: self.message_id.as_deref(),
            locked_chat: self.locked_chat.as_ref(),
            avatar: self.avatar.as_deref(),
            picture: self.picture.as_deref(),
            media: self.media.as_ref().map(|media| MediaMeta {
                id: &media.id,
                kind: &media.kind,
                mime_type: &media.mime_type,
                size_bytes: media.size_bytes,
                width: media.width,
                height: media.height,
                duration_ms: media.duration_ms,
                file_name: media.file_name.as_deref(),
                thumbnail_available: media.thumbnail_available,
            }),
            is_group: self.is_group,
            source: self.source.as_deref(),
            unread: self.unread,
            text: self.text.as_deref(),
            sender: Sender {
                name: self.sender.name.as_deref(),
                id: self.sender.id.as_deref(),
                kind: self.sender.kind.as_deref(),
                timestamp: self.sender.timestamp.as_deref(),
                avatar: self.sender.avatar.as_deref(),
            },
        }
    }
}

#[derive(Debug, Clone)]
struct PushJob {
    user_id: Uuid,
    banner: OwnedBanner,
}

/// The conversation a push belongs to; see [`OwnedBanner::conversation`] for
/// locked-vault pushes, which have no chat id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct PushKey {
    pub user_id: Uuid,
    pub chat_id: Option<Uuid>,
}

/// Outcome of offering one banner to the coalescer.
#[derive(Debug)]
enum PushAdmit {
    /// The window is open: deliver this banner now.
    SendNow(Box<PushJob>),
    /// Store the banner as the pending newest and wake a flusher after `delay`.
    ScheduleFlush(Duration),
    /// A flusher is already scheduled; the pending banner was replaced.
    Queued,
}

/// Outcome of a flusher waking up for one conversation.
#[derive(Debug)]
enum PushTake {
    Ready(Box<PushJob>),
    NotReady(Duration),
    Empty,
}

struct ChatPushState {
    last_sent_at: Option<Instant>,
    /// Boxed so an idle conversation's entry stays small in the map.
    pending: Option<Box<PushJob>>,
    flusher_scheduled: bool,
}

/// Per-conversation push coalescer. Pure state machine so the timing rules
/// can be tested without network or wall-clock sleeps.
struct PushCoalescer {
    window: Duration,
    chats: Mutex<HashMap<PushKey, ChatPushState>>,
}

/// Once the map grows this large, drop entries whose window closed with
/// nothing pending. Without it an idle conversation's entry (only a
/// `last_sent_at`) would stay forever: nothing ever touches that key again.
const PUSH_COALESCER_PRUNE_AT: usize = 1024;

impl PushCoalescer {
    #[must_use]
    pub fn new(window: Duration) -> Self {
        Self {
            window,
            chats: Mutex::new(HashMap::new()),
        }
    }

    fn prune_idle(&self, chats: &mut HashMap<PushKey, ChatPushState>, now: Instant) {
        if chats.len() < PUSH_COALESCER_PRUNE_AT {
            return;
        }
        chats.retain(|_, state| {
            state.pending.is_some()
                || state.flusher_scheduled
                || state
                    .last_sent_at
                    .is_none_or(|last| now.saturating_duration_since(last) < self.window)
        });
    }

    pub fn admit(&self, key: PushKey, job: PushJob, now: Instant) -> PushAdmit {
        let mut chats = self
            .chats
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.prune_idle(&mut chats, now);
        let state = chats.entry(key).or_insert_with(|| ChatPushState {
            last_sent_at: None,
            pending: None,
            flusher_scheduled: false,
        });
        if let Some(last_sent) = state.last_sent_at {
            let elapsed = now.saturating_duration_since(last_sent);
            if elapsed < self.window {
                let remaining = self.window.saturating_sub(elapsed);
                // Newest wins: an older queued banner never survives a newer
                // message, so the trailing push carries the latest content.
                state.pending = Some(Box::new(job));
                if !state.flusher_scheduled {
                    state.flusher_scheduled = true;
                    return PushAdmit::ScheduleFlush(remaining);
                }
                return PushAdmit::Queued;
            }
        }
        // The window is open. A newer banner replaces any stale pending one.
        state.last_sent_at = Some(now);
        state.pending = None;
        PushAdmit::SendNow(Box::new(job))
    }

    pub fn take_due(&self, key: PushKey, now: Instant) -> PushTake {
        let mut chats = self
            .chats
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(state) = chats.get_mut(&key) else {
            return PushTake::Empty;
        };
        if state.pending.is_none() {
            state.flusher_scheduled = false;
            if state
                .last_sent_at
                .is_some_and(|last| now.saturating_duration_since(last) >= self.window)
            {
                chats.remove(&key);
            }
            return PushTake::Empty;
        }
        if let Some(last_sent) = state.last_sent_at {
            let elapsed = now.saturating_duration_since(last_sent);
            if elapsed < self.window {
                return PushTake::NotReady(self.window.saturating_sub(elapsed));
            }
        }
        let job = state.pending.take().expect("checked pending above");
        state.last_sent_at = Some(now);
        PushTake::Ready(job)
    }
}

/// Owned push transport shared with the coalescing flusher tasks.
#[derive(Clone)]
pub struct PushDispatcher {
    inner: Arc<PushDispatcherInner>,
}

struct PushDispatcherInner {
    config: Config,
    db: Arc<Database>,
    fcm: Option<Arc<Fcm>>,
    coalescer: PushCoalescer,
    fcm_permits: Semaphore,
}

impl PushDispatcher {
    #[must_use]
    pub fn new(config: Config, db: Arc<Database>, fcm: Option<Arc<Fcm>>) -> Self {
        Self {
            inner: Arc::new(PushDispatcherInner {
                config,
                db,
                fcm,
                coalescer: PushCoalescer::new(PUSH_COALESCE_WINDOW),
                fcm_permits: Semaphore::new(MAX_CONCURRENT_FCM_SENDS),
            }),
        }
    }

    /// Offer a banner for delivery. The first message in a window is sent
    /// immediately; following messages replace one pending banner and are
    /// flushed once the window closes with the newest content.
    pub fn submit(&self, user_id: Uuid, chat_id: Option<Uuid>, banner: OwnedBanner) {
        let key = PushKey {
            user_id,
            chat_id: banner.conversation(chat_id),
        };
        let job = PushJob { user_id, banner };
        match self.inner.coalescer.admit(key, job, Instant::now()) {
            PushAdmit::SendNow(job) => {
                let dispatcher = self.clone();
                tokio::spawn(async move {
                    dispatcher.send_job(*job).await;
                });
            }
            PushAdmit::ScheduleFlush(delay) => {
                let dispatcher = self.clone();
                tokio::spawn(async move {
                    dispatcher.flush_loop(key, delay).await;
                });
            }
            PushAdmit::Queued => {}
        }
    }

    async fn flush_loop(&self, key: PushKey, mut delay: Duration) {
        loop {
            if !delay.is_zero() {
                tokio::time::sleep(delay).await;
            }
            match self.inner.coalescer.take_due(key, Instant::now()) {
                PushTake::Ready(job) => {
                    self.send_job(*job).await;
                    delay = Duration::ZERO;
                }
                PushTake::NotReady(remaining) => delay = remaining,
                PushTake::Empty => break,
            }
        }
    }

    async fn send_job(&self, job: PushJob) {
        if self.inner.config.ntfy_topic.is_some() {
            let banner = job.banner.with_unlock_hint(None);
            crate::notify::spawn(self.inner.config.clone(), banner.title, banner.body);
        }
        let Some(fcm) = self.inner.fcm.as_ref() else {
            return;
        };
        let tokens = match self.inner.db.list_push_tokens(job.user_id).await {
            Ok(tokens) => tokens,
            Err(error) => {
                tracing::debug!(code = error.code(), "could not read push tokens");
                return;
            }
        };
        if tokens.is_empty() {
            return;
        }
        let locales = if job.banner.locked_chat.is_some() {
            self.inner
                .db
                .push_token_locales(job.user_id)
                .await
                .unwrap_or_default()
        } else {
            HashMap::new()
        };
        let mut dead = Vec::new();
        for token in tokens {
            let Ok(_permit) = self.inner.fcm_permits.acquire().await else {
                return;
            };
            let banner = job
                .banner
                .with_unlock_hint(locales.get(&token).map(String::as_str));
            match fcm.send(&token, &banner.as_banner()).await {
                Ok(()) => {}
                Err(PushError::InvalidToken) => dead.push(token),
                Err(error) => {
                    tracing::debug!(%error, "FCM notification failed");
                }
            }
        }
        if !dead.is_empty() {
            if let Err(error) = self.inner.db.prune_push_tokens(job.user_id, &dead).await {
                tracing::debug!(code = error.code(), "could not prune dead push tokens");
            }
        }
    }
}

/// Who wrote the message, for a `MessagingStyle` banner.
///
/// Every field is optional because a locked vault or an older bridge may not
/// know all of it; the phone falls back to the plain title/body layout.
#[derive(Debug, Default, Clone, Copy)]
pub struct Sender<'a> {
    pub name: Option<&'a str>,
    pub id: Option<&'a str>,
    pub kind: Option<&'a str>,
    /// Epoch milliseconds, as a string (FCM only carries strings).
    pub timestamp: Option<&'a str>,
    /// The sender's photo, a session-free signed URL like `avatar`.
    pub avatar: Option<&'a str>,
}

/// Non-content metadata of the attachment behind a message banner, so the
/// phone can seed the incoming bubble with the real media row id instead of a
/// fabricated placeholder (and fetch the real file once it opens the chat).
#[derive(Debug, Default, Clone, Copy)]
pub struct MediaMeta<'a> {
    pub id: &'a str,
    pub kind: &'a str,
    pub mime_type: &'a str,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub file_name: Option<&'a str>,
    pub thumbnail_available: bool,
}

/// The content of one message banner.
///
/// `title`/`body` are already human-readable the way the shade should show
/// them. `avatar` and `picture` are session-free signed URLs (see
/// `api::notification_avatar_url` / `notification_picture_url`); `chat_id` and
/// `message_id` are absent for messages that arrived while the vault was
/// locked, when the server has no stored chat to point at.
#[derive(Debug, Default, Clone, Copy)]
pub struct Banner<'a> {
    pub title: &'a str,
    pub body: &'a str,
    pub chat_id: Option<&'a str>,
    pub message_id: Option<&'a str>,
    pub locked_chat: Option<&'a LockedChat>,
    /// The conversation photo, drawn as the notification's large icon (left).
    pub avatar: Option<&'a str>,
    /// A message image, drawn as the promoted big picture (right thumbnail).
    pub picture: Option<&'a str>,
    /// Attachment metadata; absent when the message has no media or the
    /// attachment is view-once (never described in the shade).
    pub media: Option<MediaMeta<'a>>,
    /// True for a group (or channel) chat. The phone then shows the chat's
    /// icon as the conversation icon instead of one sender's face; in a 1:1
    /// the sender is the conversation, so the sender photo stays.
    pub is_group: Option<bool>,
    /// The originating network (`whatsapp`, `telegram`, ...), drawn as a small
    /// source badge on the conversation avatar like Beeper does.
    pub source: Option<&'a str>,
    /// Unread messages in the conversation at send time, shown in the
    /// notification's count pill. Absent while the vault is locked or for
    /// payloads that predate the field.
    pub unread: Option<u32>,
    /// The message text without the `Sender: ` prefix the body carries, so a
    /// `MessagingStyle` bubble does not print the name twice.
    pub text: Option<&'a str>,
    pub sender: Sender<'a>,
}

/// Build the FCM HTTP v1 body.
///
/// Deliberately data-only: a `notification` block would be displayed by the
/// Firebase SDK itself (one picture, no attachment/avatar split) before the
/// app's own service ever sees it.
fn payload(token: &str, banner: &Banner<'_>) -> Value {
    let text = |value: &str| Value::String(value.to_owned());
    let mut data = serde_json::Map::new();
    data.insert("title".to_owned(), text(banner.title));
    data.insert("body".to_owned(), text(banner.body));
    for (key, value) in [
        ("chat_id", banner.chat_id),
        ("message_id", banner.message_id),
        ("avatar", banner.avatar),
        ("picture", banner.picture),
        ("text", banner.text),
        ("sender_name", banner.sender.name),
        ("sender_id", banner.sender.id),
        ("kind", banner.sender.kind),
        ("timestamp", banner.sender.timestamp),
        ("sender_avatar", banner.sender.avatar),
        ("source", banner.source),
        (
            "is_group",
            banner
                .is_group
                .map(|group| if group { "true" } else { "false" }),
        ),
    ] {
        if let Some(value) = value {
            data.insert(key.to_owned(), text(value));
        }
    }
    if let Some(chat) = banner.locked_chat {
        data.insert("locked".to_owned(), text("true"));
        data.insert("chat_ref".to_owned(), text(&chat.remote_id));
        if let Some(account) = chat.account_id {
            data.insert("chat_ref_account".to_owned(), text(&account.to_string()));
        }
    }
    if let Some(count) = banner.unread.filter(|count| *count > 0) {
        data.insert("unread".to_owned(), text(&count.to_string()));
    }
    if let Some(media) = banner.media {
        data.insert("media_id".to_owned(), text(media.id));
        data.insert("media_kind".to_owned(), text(media.kind));
        data.insert("media_mime_type".to_owned(), text(media.mime_type));
        data.insert(
            "media_size_bytes".to_owned(),
            text(&media.size_bytes.to_string()),
        );
        data.insert(
            "thumbnail_available".to_owned(),
            text(if media.thumbnail_available {
                "true"
            } else {
                "false"
            }),
        );
        if let Some(width) = media.width {
            data.insert("media_width".to_owned(), text(&width.to_string()));
        }
        if let Some(height) = media.height {
            data.insert("media_height".to_owned(), text(&height.to_string()));
        }
        if let Some(duration_ms) = media.duration_ms {
            data.insert(
                "media_duration_ms".to_owned(),
                text(&duration_ms.to_string()),
            );
        }
        if let Some(file_name) = media.file_name {
            data.insert("media_file_name".to_owned(), text(file_name));
        }
    }
    json!({
        "message": {
            "token": token,
            "data": data,
            // Data messages are low priority by default, which Doze can hold
            // back for minutes; a message banner has to wake the phone.
            "android": { "priority": "high", "ttl": "3600s" },
        },
    })
}

/// Silent wake-up for the Android SMS gateway. Deliberately data-only and
/// carries no banner keys: `MessageNotificationService` dispatches on
/// `type == "sms.command"` and never posts a notification for it.
#[must_use]
pub fn sms_command_payload(token: &str, command_id: &str) -> Value {
    json!({
        "message": {
            "token": token,
            "data": {
                "type": "sms.command",
                "command_id": command_id,
            },
            "android": { "priority": "high", "ttl": "3600s" },
        },
    })
}

/// FCM reports a dead registration as `UNREGISTERED`/`NOT_FOUND`, or as
/// `INVALID_ARGUMENT` with a message about the registration token. A malformed
/// payload also yields `INVALID_ARGUMENT`, so do not prune every token on it.
#[must_use]
pub fn is_invalid_token(body: &str) -> bool {
    body.contains("UNREGISTERED")
        || body.contains("NOT_FOUND")
        || (body.contains("INVALID_ARGUMENT") && body.contains("registration token"))
}

fn truncate(value: &str) -> String {
    value.chars().take(300).collect()
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dead_registrations_are_recognised() {
        assert!(is_invalid_token(
            r#"{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}"#
        ));
        assert!(is_invalid_token(
            r#"{"error":{"status":"INVALID_ARGUMENT","message":"The registration token is not a valid FCM registration token"}}"#
        ));
        // A malformed payload must not wipe every stored token.
        assert!(!is_invalid_token(
            r#"{"error":{"status":"INVALID_ARGUMENT","message":"Invalid JSON payload"}}"#
        ));
        assert!(!is_invalid_token(r#"{"error":{"status":"UNAVAILABLE"}}"#));
    }

    #[test]
    fn a_missing_service_account_is_a_config_error() {
        let error = Fcm::from_file(Path::new("/nonexistent/fcm.json")).unwrap_err();
        assert!(matches!(error, PushError::Config(_)));
    }

    #[test]
    fn a_banner_is_data_only_and_carries_both_pictures() {
        let banner = Banner {
            title: "Team",
            body: "Anna: see you at six",
            chat_id: Some("chat-1"),
            message_id: Some("message-1"),
            locked_chat: None,
            avatar: Some("https://ppipac.test/api/v1/notify/avatar/u/c/t"),
            picture: Some("https://ppipac.test/api/v1/notify/media/u/m/t"),
            media: None,
            text: Some("see you at six"),
            is_group: None,
            source: None,
            unread: None,
            sender: Sender {
                name: Some("Anna"),
                id: Some("anna@s.whatsapp.net"),
                kind: Some("text"),
                timestamp: Some("1765000000000"),
                avatar: Some("https://ppipac.test/api/v1/notify/sender/u/c/616e6e61/t"),
            },
        };
        let message = payload("device-token", &banner);
        let body = &message["message"];

        // A `notification` block would be painted by the Firebase SDK with one
        // picture and never reach the app's own service, so it must not exist.
        assert!(body.get("notification").is_none(), "{message}");
        assert_eq!(body["android"]["priority"], "high");

        let data = &body["data"];
        assert_eq!(data["title"], "Team");
        assert_eq!(data["body"], "Anna: see you at six");
        assert_eq!(data["chat_id"], "chat-1");
        assert_eq!(data["message_id"], "message-1");
        assert_eq!(data["avatar"], banner.avatar.unwrap());
        assert_eq!(data["picture"], banner.picture.unwrap());
        assert_eq!(data["text"], "see you at six");
        assert_eq!(data["sender_name"], "Anna");
        assert_eq!(data["sender_id"], "anna@s.whatsapp.net");
        assert_eq!(data["kind"], "text");
        assert_eq!(data["timestamp"], "1765000000000");
        assert_eq!(data["sender_avatar"], banner.sender.avatar.unwrap());
        // A 1:1 carries no group flag: the sender is the conversation.
        assert!(data.get("is_group").is_none());
        assert!(data.get("source").is_none());
        assert!(data.get("unread").is_none());
        // Every value FCM receives must be a string.
        for value in data.as_object().unwrap().values() {
            assert!(value.is_string(), "{value}");
        }

        // A locked-vault banner points at no chat or message.
        let bare = Banner {
            title: "ppipac",
            body: "New message",
            ..Banner::default()
        };
        let message = payload("device-token", &bare);
        assert_eq!(message["message"]["data"]["title"], "ppipac");
        assert!(message["message"]["data"].get("chat_id").is_none());
        assert!(message["message"]["data"].get("picture").is_none());
        assert!(message["message"]["data"].get("media_id").is_none());
    }

    #[test]
    fn a_media_banner_carries_attachment_metadata_as_strings() {
        let banner = Banner {
            title: "Team",
            body: "Anna: Video",
            chat_id: Some("chat-1"),
            message_id: Some("message-1"),
            media: Some(MediaMeta {
                id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
                kind: "video",
                mime_type: "video/mp4",
                size_bytes: 16_384,
                width: Some(474),
                height: Some(266),
                duration_ms: Some(4_000),
                file_name: Some("clip.mp4"),
                thumbnail_available: true,
            }),
            ..Banner::default()
        };
        let message = payload("device-token", &banner);
        let data = &message["message"]["data"];
        assert_eq!(data["media_id"], "ca7d2498-2b3e-44ff-bea3-7f2950061c66");
        assert_eq!(data["media_kind"], "video");
        assert_eq!(data["media_mime_type"], "video/mp4");
        assert_eq!(data["media_size_bytes"], "16384");
        assert_eq!(data["media_width"], "474");
        assert_eq!(data["media_height"], "266");
        assert_eq!(data["media_duration_ms"], "4000");
        assert_eq!(data["media_file_name"], "clip.mp4");
        assert_eq!(data["thumbnail_available"], "true");
        for value in data.as_object().unwrap().values() {
            assert!(value.is_string(), "{value}");
        }

        // Absent dimensions, duration and name stay absent; the boolean keeps
        // its own key even when false.
        let minimal = Banner {
            media: Some(MediaMeta {
                id: "11111111-1111-1111-1111-111111111111",
                kind: "audio",
                mime_type: "audio/ogg",
                size_bytes: 512,
                width: None,
                height: None,
                duration_ms: None,
                file_name: None,
                thumbnail_available: false,
            }),
            ..banner
        };
        let message = payload("device-token", &minimal);
        let data = &message["message"]["data"];
        assert_eq!(data["media_id"], "11111111-1111-1111-1111-111111111111");
        assert_eq!(data["media_kind"], "audio");
        assert_eq!(data["thumbnail_available"], "false");
        for key in [
            "media_width",
            "media_height",
            "media_duration_ms",
            "media_file_name",
        ] {
            assert!(data.get(key).is_none(), "{key} must stay absent");
        }
    }

    #[test]
    fn every_sender_keeps_its_own_avatar_url() {
        // Jachym's screenshot: three people in one group, one photo on all
        // three rows. The payload must keep a distinct signed URL per sender,
        // and never hand a bubble the group's own icon.
        let chat = "https://ppipac.test/api/v1/notify/avatar/u/c/t";
        let people = [
            (
                "Patrik",
                "patrik@s.whatsapp.net",
                "https://ppipac.test/api/v1/notify/sender/u/c/70617472696b/t1",
            ),
            (
                "Daniel",
                "daniel@s.whatsapp.net",
                "https://ppipac.test/api/v1/notify/sender/u/c/64616e69656c/t2",
            ),
            (
                "Damian",
                "damian@s.whatsapp.net",
                "https://ppipac.test/api/v1/notify/sender/u/c/64616d69616e/t3",
            ),
        ];
        let mut seen = std::collections::HashSet::new();
        for (name, id, avatar) in people {
            let body = format!("{name}: hello");
            let banner = Banner {
                title: "Bacha na ...",
                body: &body,
                avatar: Some(chat),
                is_group: Some(true),
                sender: Sender {
                    name: Some(name),
                    id: Some(id),
                    avatar: Some(avatar),
                    ..Sender::default()
                },
                ..Banner::default()
            };
            let message = payload("device-token", &banner);
            let data = &message["message"]["data"];
            assert_eq!(data["is_group"], "true");
            // The conversation icon stays the group's.
            assert_eq!(data["avatar"], chat);
            // Each sender's photo is their own, not the group photo and not
            // the previous sender's.
            assert_eq!(data["sender_avatar"], avatar);
            assert_ne!(data["sender_avatar"], data["avatar"]);
            assert!(seen.insert(avatar.to_owned()), "avatar reused for {name}");
        }
    }

    #[test]
    fn a_group_banner_carries_the_chat_icon_and_the_group_flag() {
        // Jachym: "ať tady vidím ikonku skupiny a ne člověka který píše na
        // skupinu" -- the phone needs to know it is a group, and it needs the
        // chat photo, to keep the sender's face out of the conversation icon.
        let chat = "https://ppipac.test/api/v1/notify/avatar/u/c/t";
        let sender = "https://ppipac.test/api/v1/notify/sender/u/c/616e6e61/t";
        let banner = Banner {
            title: "Team",
            body: "Anna: see you at six",
            text: Some("see you at six"),
            avatar: Some(chat),
            is_group: Some(true),
            sender: Sender {
                name: Some("Anna"),
                id: Some("anna@s.whatsapp.net"),
                avatar: Some(sender),
                ..Sender::default()
            },
            ..Banner::default()
        };
        let message = payload("device-token", &banner);
        let data = &message["message"]["data"];

        assert_eq!(data["is_group"], "true");
        // Both pictures travel: the chat icon for the conversation, the sender
        // photo only for the per-message bubble.
        assert_eq!(data["avatar"], chat);
        assert_eq!(data["sender_avatar"], sender);
        // The sender name stays, so a group bubble still says who wrote it.
        assert_eq!(data["sender_name"], "Anna");
        assert_eq!(data["text"], "see you at six");
        assert!(data.get("source").is_none());
        assert!(data.get("unread").is_none());
    }

    #[test]
    fn a_banner_carries_the_source_badge_and_unread_count() {
        let banner = Banner {
            title: "Team",
            body: "Anna: hi",
            text: Some("hi"),
            source: Some("whatsapp"),
            unread: Some(8),
            ..Banner::default()
        };
        let message = payload("device-token", &banner);
        let data = &message["message"]["data"];
        assert_eq!(data["source"], "whatsapp");
        assert_eq!(data["unread"], "8");
        assert!(data["unread"].is_string());

        // Zero (or absent) unread keeps the pill empty instead of printing 0.
        let zero = Banner {
            source: Some("telegram"),
            unread: Some(0),
            ..banner
        };
        let message = payload("device-token", &zero);
        let data = &message["message"]["data"];
        assert_eq!(data["source"], "telegram");
        assert!(data.get("unread").is_none());
    }

    #[test]
    fn an_sms_command_push_is_silent_high_priority_data() {
        let message = sms_command_payload("device-token", "command-42");
        let body = &message["message"];
        assert!(body.get("notification").is_none(), "{message}");
        assert_eq!(body["android"]["priority"], "high");
        assert_eq!(body["data"]["type"], "sms.command");
        assert_eq!(body["data"]["command_id"], "command-42");
        assert_eq!(body["data"].as_object().unwrap().len(), 2);
        for value in body["data"].as_object().unwrap().values() {
            assert!(value.is_string(), "{value}");
        }
    }

    #[test]
    fn a_locked_banner_names_its_chat_and_asks_for_the_unlock() {
        let account = Uuid::new_v4();
        let owned = OwnedBanner {
            title: "Jachym".to_owned(),
            body: "hi".to_owned(),
            text: Some("hi".to_owned()),
            locked_chat: Some(LockedChat {
                remote_id: "chat-remote".to_owned(),
                account_id: Some(account),
            }),
            ..OwnedBanner::default()
        };
        let czech = owned.with_unlock_hint(Some("cs"));
        let message = payload("device-token", &czech.as_banner());
        let data = &message["message"]["data"];
        assert_eq!(data["locked"], "true");
        assert_eq!(data["chat_ref"], "chat-remote");
        assert_eq!(data["chat_ref_account"], account.to_string());
        assert!(data.get("chat_id").is_none());
        assert_eq!(data["title"], "Jachym");
        assert_eq!(data["text"], "hi\n🔒 Odemkni ppipac a zpráva se ti ukáže");
        assert!(owned
            .with_unlock_hint(Some("xx"))
            .body
            .ends_with("Unlock ppipac to read it"));

        // Another chat must not share the rate-limit slot.
        let mut other = owned.clone();
        other.locked_chat.as_mut().unwrap().remote_id = "someone-else".to_owned();
        assert_ne!(owned.conversation(None), other.conversation(None));
        assert_eq!(owned.conversation(None), owned.conversation(None));

        // An open vault keeps the plain text.
        let open = OwnedBanner {
            locked_chat: None,
            ..owned
        };
        assert_eq!(open.with_unlock_hint(Some("cs")).body, "hi");
        assert_eq!(UNLOCK_HINTS.len(), 19);
    }

    fn push_job(user_id: Uuid, body: &str) -> PushJob {
        PushJob {
            user_id,
            banner: OwnedBanner {
                title: "Chat".to_owned(),
                body: body.to_owned(),
                ..OwnedBanner::default()
            },
        }
    }

    #[test]
    fn push_coalescer_sends_one_per_chat_per_window_and_keeps_newest() {
        let user_id = Uuid::new_v4();
        let chat_id = Uuid::new_v4();
        let key = PushKey {
            user_id,
            chat_id: Some(chat_id),
        };
        let other = PushKey {
            user_id,
            chat_id: Some(Uuid::new_v4()),
        };
        let window = Duration::from_secs(10);
        let coalescer = PushCoalescer::new(window);
        let t0 = Instant::now();

        // First message opens the window and goes out immediately.
        match coalescer.admit(key, push_job(user_id, "first"), t0) {
            PushAdmit::SendNow(job) => assert_eq!(job.banner.body, "first"),
            other => panic!("expected SendNow, got {other:?}"),
        }
        // A second conversation is independent.
        assert!(matches!(
            coalescer.admit(
                other,
                push_job(user_id, "other"),
                t0 + Duration::from_secs(1)
            ),
            PushAdmit::SendNow(_)
        ));
        // Within the window the pending banner is replaced; newest content wins.
        assert!(matches!(
            coalescer.admit(
                key,
                push_job(user_id, "second"),
                t0 + Duration::from_secs(1)
            ),
            PushAdmit::ScheduleFlush(_)
        ));
        assert!(matches!(
            coalescer.admit(key, push_job(user_id, "third"), t0 + Duration::from_secs(3)),
            PushAdmit::Queued
        ));

        // Before the window closes the flusher waits for the remaining time.
        match coalescer.take_due(key, t0 + Duration::from_secs(5)) {
            PushTake::NotReady(remaining) => {
                assert_eq!(remaining, Duration::from_secs(5));
            }
            other => panic!("expected NotReady, got {other:?}"),
        }
        // At the window edge exactly one trailing push carries the newest body.
        match coalescer.take_due(key, t0 + window) {
            PushTake::Ready(job) => assert_eq!(job.banner.body, "third"),
            other => panic!("expected Ready, got {other:?}"),
        }
        assert!(matches!(
            coalescer.take_due(key, t0 + window),
            PushTake::Empty
        ));
        // After the window, a new message sends immediately again.
        // The trailing push opened a fresh window, so the next message
        // after that window sends immediately again.
        assert!(matches!(
            coalescer.admit(
                key,
                push_job(user_id, "fourth"),
                t0 + window + window + Duration::from_secs(1)
            ),
            PushAdmit::SendNow(_)
        ));
    }

    #[test]
    fn push_coalescer_prunes_idle_conversations() {
        let user_id = Uuid::new_v4();
        let window = Duration::from_secs(10);
        let coalescer = PushCoalescer::new(window);
        let t0 = Instant::now();
        for _ in 0..PUSH_COALESCER_PRUNE_AT {
            let key = PushKey {
                user_id,
                chat_id: Some(Uuid::new_v4()),
            };
            let _ = coalescer.admit(key, push_job(user_id, "burst"), t0);
        }
        assert_eq!(
            coalescer.chats.lock().expect("chats").len(),
            PUSH_COALESCER_PRUNE_AT
        );
        // A later push touches the map again: every idle entry whose window
        // closed is dropped, so it cannot grow forever.
        let key = PushKey {
            user_id,
            chat_id: Some(Uuid::new_v4()),
        };
        let _ = coalescer.admit(
            key,
            push_job(user_id, "later"),
            t0 + window + Duration::from_secs(1),
        );
        assert_eq!(coalescer.chats.lock().expect("chats").len(), 1);
    }

    #[test]
    fn push_coalescer_is_thread_safe_under_concurrent_admission() {
        let user_id = Uuid::new_v4();
        let chat_id = Some(Uuid::new_v4());
        let key = PushKey { user_id, chat_id };
        let window = Duration::from_secs(10);
        let coalescer = Arc::new(PushCoalescer::new(window));
        let now = Instant::now();
        let barrier = Arc::new(std::sync::Barrier::new(8));
        let send_nows = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        let mut handles = Vec::new();
        for index in 0..8 {
            let coalescer = Arc::clone(&coalescer);
            let barrier = Arc::clone(&barrier);
            let send_nows = Arc::clone(&send_nows);
            handles.push(std::thread::spawn(move || {
                barrier.wait();
                if matches!(
                    coalescer.admit(key, push_job(user_id, &format!("m{index}")), now),
                    PushAdmit::SendNow(_)
                ) {
                    send_nows.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                }
            }));
        }
        for handle in handles {
            handle.join().expect("thread");
        }
        assert_eq!(
            send_nows.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "exactly one message opens the window; the rest coalesce"
        );
        assert!(
            matches!(
                coalescer.take_due(key, now + window),
                PushTake::Ready(job) if job.banner.body.starts_with('m')
            ),
            "one pending banner survives with a complete body"
        );
    }

    /// Run by hand once a real phone has registered:
    /// `FCM_SERVICE_ACCOUNT=deploy/firebase/service-account.json \
    ///  PPIPAC_TEST_PUSH_TOKEN=<token from push_tokens> \
    ///  cargo test -p ppipac-server sends_a_real_notification -- --ignored`
    #[tokio::test]
    #[ignore = "needs a real service account and device token"]
    async fn sends_a_real_notification() {
        let path = std::env::var("FCM_SERVICE_ACCOUNT").expect("FCM_SERVICE_ACCOUNT");
        let token = std::env::var("PPIPAC_TEST_PUSH_TOKEN").expect("PPIPAC_TEST_PUSH_TOKEN");
        let fcm = Fcm::from_file(Path::new(&path)).expect("service account");
        let banner = Banner {
            title: "ppipac",
            body: "Anna: Photo",
            ..Banner::default()
        };
        fcm.send(&token, &banner)
            .await
            .expect("FCM accepted the message");
    }
}
