//! ppipac desktop — native iced application state and update loop.

mod loading;
mod private_reply;
mod reply_quote;
mod view;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, SecondsFormat, Utc};
use futures_util::{SinkExt, Stream};
use iced::animation::Easing;
use iced::widget::{image, text_editor};
use iced::{window, Animation, Subscription, Task};
use ppipac_desktop_core::api::ApiClient;
use ppipac_desktop_core::backup;
use ppipac_desktop_core::cache::Cache;
use ppipac_desktop_core::config::{AppearanceMode, ConfigStore, DesktopConfig};
use ppipac_desktop_core::directory::{
    build_direct_start_payload, new_chat_error_message, normalize_new_chat_query,
    resolve_contact_action, DIRECTORY_DEBOUNCE_MS,
};
use ppipac_desktop_core::emoji_palette::CustomEmojiPalette;
use ppipac_desktop_core::error::{CoreError, ENCRYPTED_STORAGE_REQUIRED};
use ppipac_desktop_core::media::{self, MediaRefreshReason, MediaRetryState};
use ppipac_desktop_core::models::{
    build_credentials_for_mode, can_create_poll_in_chat, cycle_pin_index,
    default_credential_fields, default_preferences, default_sign_in_mode, default_sources,
    find_caption_for_media, find_media_for_caption, merge_sources, poll_expiry, poll_options,
    poll_question, qr_credentials, source_label, supports_browser_login,
    supports_interactive_login, supports_qr_login, supports_user_mode, validate_display_name,
    whatsapp_is_linked, AccountCreateRequest, AccountLoginResult, AccountLoginVerifyRequest,
    AccountUpdateRequest, AccountsResponse, AuthResponse, BootstrapResponse, BridgeAccount,
    Capabilities, Chat, ChatMeta, ChatParticipant, ChatPatchResponse, ChatUpdateRequest,
    ChatWithLastMessage, Contact, CredentialField, DirectoryContact, DirectorySearchResponse,
    DriveBackupStatus, Health, LoginPhase, LoginQrPhase, LoginQrStart, LoginQrStatus,
    LoginResponse, MediaRef, MediaResponse, MentionRef, Message as WireMessage, MessageContext,
    MessageCreate, MessagePage, NotificationLevel, Poll, PollActionResult, PollCreateRequest,
    SavedMessages, ServerBackupDeleteResult, ServerBackupMoveResult, ServerBackupStatus,
    SessionResponse, SourceInfo, SourcesResponse, StorageMode, SyncResponse, TranscriptResponse,
    User, UserPreferences, Vault, WhatsAppStatus, WsEvent,
};
use ppipac_desktop_core::outbox;
use ppipac_desktop_core::polls::{
    next_poll_ballot, poll_can_close, poll_composer_presentation, same_ballot as same_poll_ballot,
};
use ppipac_desktop_core::realtime::{RealtimeEvent, RealtimeHandle};
use ppipac_desktop_core::share::{self, ShareAction, ShareContext, SharePayload};
use ppipac_desktop_core::sync;
use ppipac_desktop_core::typing::{self, TypingStore};
use ppipac_desktop_core::update;
use ppipac_desktop_core::vault::{self, SecretDek, VaultError};

use crate::qr::QrCanvas;
use crate::sound::Chime;
use crate::theme;
use crate::voice::{
    self, DecodedVoice, PlaybackClock, TranscriptUiState, VoicePlayback, VoicePlayer, VoiceReady,
};

const TYPING_DEBOUNCE: Duration = Duration::from_millis(1500);
const TYPING_TTL: Duration = typing::TYPING_TTL;
const TOAST_TTL: Duration = Duration::from_secs(7);
const SAVED_PAGE_SIZE: u32 = 50;
/// Startup session restore deadline; matches mobile's 6 s restore budget so
/// an unreachable server lands on local unlock instead of a long spinner.
const RESTORE_TIMEOUT: Duration = Duration::from_secs(6);
/// Local unlock's server-confirmation timeout before keeping the key for a
/// later `serverCheckPending` retry.
const UNLOCK_CONFIRM_TIMEOUT: Duration = Duration::from_secs(6);

/// State for one in-flight background transcript poll.
#[derive(Debug, Clone)]
pub struct VoiceTranscriptPoll {
    pub chat_id: String,
    pub attempts: u32,
    pub next_at: Instant,
    pub in_flight: bool,
}

/// Process-relative clock for idle detection. Mouse movement is recorded here
/// instead of as a message, so moving the cursor never forces a redraw.
static INPUT_CLOCK: LazyLock<Instant> = LazyLock::new(Instant::now);
static LAST_INPUT_MS: AtomicU64 = AtomicU64::new(0);

fn mark_input() {
    let now = u64::try_from(INPUT_CLOCK.elapsed().as_millis()).unwrap_or(u64::MAX);
    LAST_INPUT_MS.store(now, Ordering::Relaxed);
}

fn idle_for() -> Duration {
    let now = u64::try_from(INPUT_CLOCK.elapsed().as_millis()).unwrap_or(u64::MAX);
    let last = LAST_INPUT_MS.load(Ordering::Relaxed);
    Duration::from_millis(now.saturating_sub(last))
}

/* ------------------------------------------------------------------------- */
/* Types                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Screen {
    Loading,
    Setup,
    Login,
    Register,
    Unlock,
    Workspace,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkspaceView {
    Conversation,
    NewChat,
    Saved,
    WhatsApp,
    Accounts,
    Settings,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Filter {
    All,
    Unread,
    Archived,
    Starred,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountAction {
    Start,
    Stop,
    Logout,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatMetaAction {
    Pin,
    Archive,
    Mute,
}

#[derive(Debug, Clone)]
pub struct AccountFormState {
    pub source: String,
    pub display_name: String,
    pub values: BTreeMap<String, String>,
    /// `bot` or `user`; the form filters credential fields by this.
    pub mode: String,
}

impl AccountFormState {
    #[must_use]
    pub fn new(source: &str, mode: &str) -> Self {
        Self {
            source: source.to_owned(),
            display_name: source_label(source).to_owned(),
            values: BTreeMap::new(),
            mode: mode.to_owned(),
        }
    }
}

/// The step of an interactive sign-in for one account.
#[derive(Debug, Clone)]
pub struct AccountLoginState {
    pub account_id: String,
    pub display_name: String,
    pub source: String,
    pub phase: LoginPhase,
    pub detail: Option<String>,
    pub error: Option<String>,
    pub code: String,
    pub password: String,
    pub busy: bool,
    /// Present while a QR ticket is on screen.
    pub qr: Option<LoginQrState>,
    /// Present during a browser sign-in (Snapchat): URL the user opens.
    pub login_url: Option<String>,
    /// User agent the server asked the mobile WebView to present.
    pub user_agent: Option<String>,
    /// Cookie domains to harvest from the signed-in browser session.
    pub cookie_domains: Vec<String>,
    /// Pasted cookies (Cookie header or JSON) for `login/verify`.
    pub cookies: String,
}

impl AccountLoginState {
    #[must_use]
    pub fn new(account: &BridgeAccount) -> Self {
        Self {
            account_id: account.id.clone(),
            display_name: account.display_name.clone(),
            source: account.source.clone(),
            phase: LoginPhase::Start,
            detail: None,
            error: None,
            code: String::new(),
            password: String::new(),
            busy: false,
            qr: None,
            login_url: None,
            user_agent: None,
            cookie_domains: Vec::new(),
            cookies: String::new(),
        }
    }

    /// Fold a `login/start` or `login/verify` response into the step machine.
    pub fn apply_result(&mut self, result: AccountLoginResult) {
        let detail = result.detail.filter(|detail| !detail.trim().is_empty());
        let next_phase = LoginPhase::from_state(&result.state);
        // A rejected Snapchat cookie paste stays on the browser step so the
        // user can correct the cookies instead of restarting the sign-in.
        if self.phase == LoginPhase::Browser && next_phase == LoginPhase::Error {
            self.detail = detail.clone();
            self.busy = false;
            self.error =
                Some(detail.unwrap_or_else(|| {
                    "Snapchat did not accept these cookies. Try again.".to_owned()
                }));
            return;
        }
        if next_phase == LoginPhase::Browser {
            self.login_url = result
                .login_url
                .filter(|url| trusted_login_url(url).is_some());
            self.user_agent = result.user_agent.filter(|agent| !agent.trim().is_empty());
            self.cookie_domains = result
                .cookie_domains
                .into_iter()
                .filter(|domain| !domain.trim().is_empty())
                .collect();
        } else {
            self.login_url = None;
            self.user_agent = None;
            self.cookie_domains.clear();
        }
        self.detail = detail.clone();
        self.busy = false;
        self.phase = next_phase;
        self.error = match result.state.as_str() {
            "code_invalid" => Some(
                detail
                    .clone()
                    .unwrap_or_else(|| "That code was not accepted. Try again.".to_owned()),
            ),
            "error" => Some(
                detail
                    .clone()
                    .unwrap_or_else(|| "Sign-in failed. Check the details.".to_owned()),
            ),
            _ => None,
        };
        if self.phase == LoginPhase::Password {
            self.code.clear();
            self.password.clear();
        }
    }
}

/// Accept only HTTPS Snapchat pages returned by `login/start` before showing
/// or opening them in the system browser.
fn trusted_login_url(raw: &str) -> Option<String> {
    let parsed = url::Url::parse(raw.trim()).ok()?;
    if parsed.scheme() != "https" {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host == "snapchat.com" || host.ends_with(".snapchat.com") {
        Some(parsed.to_string())
    } else {
        None
    }
}

/// Trusted browser target: Snapchat sign-in pages or Google's exact OAuth
/// page (Drive connect).
fn trusted_browser_url(raw: &str) -> Option<String> {
    if let Some(url) = trusted_login_url(raw) {
        return Some(url);
    }
    backup::is_safe_drive_auth_url(raw).then(|| raw.trim().to_owned())
}

/// Open a validated sign-in URL in the user's default browser.
fn open_login_url(raw: &str) -> Result<(), String> {
    let url = trusted_browser_url(raw)
        .ok_or_else(|| "The sign-in link is not a trusted HTTPS URL.".to_owned())?;
    let mut command = if cfg!(target_os = "windows") {
        // rundll32 receives args directly (no cmd.exe shell metacharacters).
        let mut command = std::process::Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", &url]);
        command
    } else if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.arg(&url);
        command
    } else {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(&url);
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the browser: {error}"))
}

/// Build the Snapchat `login/verify` body from pasted cookies. Accepts a raw
/// Cookie header, cookie array/map JSON, or a Playwright storage-state object
/// with a `cookies` list.
fn snapchat_login_body(
    raw_cookies: &str,
    user_agent: Option<&str>,
) -> Result<AccountLoginVerifyRequest, String> {
    let mut raw = raw_cookies.trim();
    if raw.is_empty() {
        return Err("Paste the Snapchat cookies first.".to_owned());
    }
    if let Some(prefix) = raw.get(..7) {
        if prefix.eq_ignore_ascii_case("cookie:") {
            raw = raw[7..].trim_start();
        }
    }
    let (cookies, storage_state) = if raw.starts_with('{') || raw.starts_with('[') {
        let parsed: serde_json::Value = serde_json::from_str(raw)
            .map_err(|_| "Cookies must be a Cookie header or valid JSON.".to_owned())?;
        match &parsed {
            serde_json::Value::Object(map) if map.contains_key("cookies") => {
                let cookies = map
                    .get("cookies")
                    .cloned()
                    .filter(|value| !value.is_null())
                    .ok_or_else(|| "The cookie JSON has no cookies list.".to_owned())?;
                (cookies, Some(parsed))
            }
            serde_json::Value::Object(_) | serde_json::Value::Array(_) => (parsed, None),
            _ => {
                return Err("Cookies must be a Cookie header or valid JSON.".to_owned());
            }
        }
    } else {
        (serde_json::Value::String(raw.to_owned()), None)
    };
    Ok(AccountLoginVerifyRequest {
        cookies: Some(cookies),
        user_agent: user_agent
            .map(str::trim)
            .filter(|agent| !agent.is_empty())
            .map(str::to_owned),
        storage_state,
        ..Default::default()
    })
}

/// A QR ticket rendered locally from the URL string the server returned.
#[derive(Debug, Clone)]
pub struct LoginQrState {
    pub payload: String,
    pub phase: LoginQrPhase,
    pub expires_at: Option<DateTime<Utc>>,
    pub detail: Option<String>,
    pub modules: Vec<bool>,
    pub side: usize,
}

impl LoginQrState {
    #[must_use]
    pub fn new(payload: &str, expires_in: Option<i64>) -> Option<Self> {
        let canvas = QrCanvas::new(payload)?;
        Some(Self {
            payload: payload.to_owned(),
            phase: LoginQrPhase::Pending,
            expires_at: expires_in
                .filter(|seconds| *seconds > 0)
                .map(|seconds| Utc::now() + chrono::Duration::seconds(seconds)),
            detail: None,
            modules: canvas.modules,
            side: canvas.side,
        })
    }

    #[must_use]
    pub fn seconds_left(&self) -> i64 {
        self.expires_at
            .map(|expires| (expires - Utc::now()).num_seconds().max(0))
            .unwrap_or(0)
    }
}

#[derive(Debug, Clone)]
pub struct PollFormState {
    pub chat_id: String,
    pub question: String,
    pub options: Vec<String>,
    pub multiple: bool,
    pub anonymous: bool,
    pub expires_hours: String,
}

impl PollFormState {
    #[must_use]
    pub fn new(chat_id: &str) -> Self {
        Self {
            chat_id: chat_id.to_owned(),
            question: String::new(),
            options: vec![String::new(), String::new()],
            multiple: false,
            anonymous: false,
            expires_hours: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncState {
    Idle,
    Syncing,
    Live,
    Offline,
    Reconnecting,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WsState {
    Connecting,
    Live,
    Reconnecting(u32),
    Offline,
    Fatal(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TestState {
    Idle,
    Testing,
    Ok(String),
    Failed(String),
}

/// What the app knows about a newer release. Kept deliberately small: a check
/// must never be the reason the window is busy.
#[derive(Debug, Clone, Default)]
pub enum UpdateUi {
    /// No check has run, or the last one found nothing. Nothing is shown.
    #[default]
    Idle,
    Checking,
    /// A newer release exists; the affordance and the settings row offer it.
    Available(update::Release),
    Installing,
    /// Installed on disk, waiting for a restart.
    Ready {
        version: update::Version,
        /// The path the update was swapped into. Restarting uses this, never
        /// `current_exe()`: after a swap the running inode has no name and on
        /// Linux its old path ends in `" (deleted)"`.
        target: PathBuf,
    },
    Failed(String),
}

#[derive(Debug, Clone)]
pub enum MediaState {
    Loading,
    Thumb(image::Handle),
    Ready(image::Handle),
    Gone(String),
    Failed(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct MediaStartPlan {
    id: String,
    thumbnail_available: bool,
    revealed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToastTone {
    Info,
    Success,
    Error,
}

#[derive(Debug, Clone)]
pub struct Toast {
    pub text: String,
    pub tone: ToastTone,
    pub at: Instant,
}

/// Structured send failure so the outbox can decide between automatic retry,
/// pause for unlock/sign-in, and a permanent failed row.
#[derive(Debug, Clone)]
pub struct SendFailure {
    pub message: String,
    pub kind: outbox::SendFailureKind,
    pub code: String,
}

impl SendFailure {
    fn from_error(error: &CoreError) -> Self {
        Self {
            message: error.user_message(),
            kind: outbox::classify_core_error(error),
            code: outbox::failure_code(error),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Confirm {
    Lock,
    Logout,
    Reveal {
        message_id: String,
        view_once: bool,
    },
    DeleteMessage {
        message_id: String,
        view_once: bool,
    },
    WhatsAppLogout,
    AccountDelete {
        account_id: String,
        display_name: String,
    },
    AccountLogout {
        account_id: String,
        display_name: String,
    },
    ServerBackupDelete,
}

#[derive(Debug, Clone)]
pub struct Attachment {
    pub bytes: Vec<u8>,
    pub file_name: String,
    pub mime_type: String,
    pub kind: String,
}

#[derive(Debug, Clone)]
pub struct RegisterOutcome {
    pub auth: AuthResponse,
    pub vault: Vault,
    pub dek: SecretDek,
}

/// Result of a local vault unlock. `server_check_pending` means the key was
/// verified against the local vault while the server was unreachable (or 5xx);
/// `/auth/unlock` must confirm it once connectivity returns.
#[derive(Debug, Clone)]
pub struct UnlockOutcome {
    pub dek: SecretDek,
    pub server_check_pending: bool,
}

/// A rejected unlock that must not keep key material.
#[derive(Debug, Clone)]
pub struct UnlockFailure {
    pub message: String,
    pub session_ended: bool,
}

type RevealPayload = (WireMessage, Option<(String, Vec<u8>)>);

#[derive(Debug, Clone)]
pub struct QrState {
    pub expires_at: Option<DateTime<Utc>>,
    pub modules: Vec<bool>,
    pub side: usize,
}

/* ------------------------------------------------------------------------- */
/* Messages                                                                  */
/* ------------------------------------------------------------------------- */

#[allow(clippy::enum_variant_names)]
#[derive(Debug, Clone)]
pub enum Message {
    // Setup
    ServerUrlChanged(String),
    TestConnection,
    ConnectionTested(Result<Health, String>),
    SaveServer,
    // Auth
    ShowLogin,
    ShowSetup,
    ShowRegister,
    LoginUsername(String),
    LoginPassword(String),
    SubmitLogin,
    LoginDone(Result<LoginResponse, String>),
    RegisterUsername(String),
    RegisterPassword(String),
    RegisterPin(String),
    RegisterPinConfirm(String),
    SubmitRegister,
    RegisterDone(Result<RegisterOutcome, String>),
    PinInput(String),
    SubmitUnlock,
    UnlockDone {
        epoch: u64,
        result: Result<UnlockOutcome, UnlockFailure>,
    },
    SessionRestored(Result<SessionResponse, CoreError>),
    ServerCheckDone {
        epoch: u64,
        result: Result<(), CoreError>,
    },
    ServerCheckSessionChecked {
        epoch: u64,
        result: Result<(), CoreError>,
    },
    ServerBackupRefresh,
    ServerBackupStatusLoaded(Result<ServerBackupStatus, CoreError>),
    ServerBackupMove,
    ServerBackupMoved(Result<ServerBackupMoveResult, CoreError>),
    ServerBackupDelete,
    ServerBackupDeleted(Result<ServerBackupDeleteResult, CoreError>),
    DriveConnect,
    DriveConnected(Result<String, CoreError>),
    DriveStatusRefresh,
    DriveStatusLoaded(Result<DriveBackupStatus, CoreError>),
    DriveRunBackup,
    DriveBackupDone(Result<DriveBackupStatus, CoreError>),
    // Workspace data
    BootstrapDone(Result<BootstrapResponse, String>),
    SyncDone(Result<SyncResponse, String>),
    SelectChat(String),
    MessagesDone {
        chat_id: String,
        older: bool,
        result: Result<MessagePage, String>,
    },
    LoadOlder,
    ChatInfoLoaded {
        chat_id: String,
        result: Result<Chat, String>,
    },
    SearchChanged(String),
    SetFilter(Filter),
    OpenSaved,
    SavedLoaded {
        append: bool,
        result: Result<SavedMessages, String>,
    },
    LoadOlderSaved,
    RemoveSaved(String),
    StarDone {
        message_id: String,
        previous: bool,
        from_saved: bool,
        result: Result<WireMessage, String>,
    },
    // Composer
    ComposerAction(text_editor::Action),
    Send,
    ToggleMentionPicker,
    ParticipantsLoaded {
        chat_id: String,
        result: Result<Vec<ChatParticipant>, String>,
    },
    InsertMention {
        participant: ChatParticipant,
    },
    InsertMentionAll,
    SendDone {
        local_id: String,
        result: Result<WireMessage, SendFailure>,
    },
    RetrySend(String),
    Reply(String),
    ReplyPrivately(String),
    PrivateReplyOpened {
        token: u64,
        draft: private_reply::PrivateReplyDraft,
        result: Result<Chat, CoreError>,
    },
    CancelPrivateReply,
    JumpToPrivateReplySource {
        chat_id: String,
        message_id: String,
    },
    PrivateReplySourceLoaded {
        chat_id: String,
        message_id: String,
        result: Result<MessageContext, String>,
    },
    CancelReply,
    Edit(String),
    CancelEdit,
    SubmitEdit,
    EditDone {
        message_id: String,
        result: Result<WireMessage, String>,
    },
    ToggleViewOnce,
    AttachmentPathChanged(String),
    ToggleAttach,
    AddAttachment,
    FileDropped(PathBuf),
    AttachmentLoaded(Result<Attachment, String>),
    UploadProgress {
        epoch: u64,
        progress: f32,
    },
    UploadDone {
        epoch: u64,
        result: Result<MediaResponse, String>,
    },
    ClearAttachment,
    // Media and content
    MediaThumb {
        id: String,
        result: Result<Option<Vec<u8>>, String>,
    },
    MediaFull {
        id: String,
        result: Result<Vec<u8>, String>,
    },
    OpenOnce {
        message_id: String,
        media_id: String,
    },
    OpenOnceDone {
        message_id: String,
        media_id: String,
        result: Result<Vec<u8>, String>,
    },
    CloseOnce(String),
    // Layout and panels
    ToggleDetails,
    ToggleRail,
    OpenSettings,
    OpenConversation,
    OpenWhatsApp,
    OpenAccounts,
    SourcesDone(Result<SourcesResponse, String>),
    AccountsDone(Result<AccountsResponse, String>),
    BeginConnect(String),
    CancelConnect,
    AccountNameChanged(String),
    AccountFieldChanged {
        name: String,
        value: String,
    },
    SubmitAccount,
    AccountCreated(Result<BridgeAccount, String>),
    AccountModeChanged(String),
    // Interactive sign-in and QR linking
    StartQrLogin,
    QrLoginStarted(Result<(BridgeAccount, LoginQrStart), String>),
    QrRefresh,
    QrRefreshed(Result<LoginQrStart, String>),
    QrPoll,
    QrPolled(Result<LoginQrStatus, String>),
    StartLogin,
    LoginStarted(Result<AccountLoginResult, String>),
    LoginCodeChanged(String),
    LoginPasswordChanged(String),
    LoginCookiesChanged(String),
    SubmitLoginVerify,
    LoginVerified(Result<AccountLoginResult, String>),
    OpenLoginUrl(String),
    CancelLogin,
    AccountAction {
        account_id: String,
        action: AccountAction,
    },
    AccountActionDone {
        account_id: String,
        action: AccountAction,
        result: Result<AccountsResponse, String>,
    },
    RequestAccountDelete(String),
    RequestAccountLogout(String),
    DeleteAccount(String),
    AccountDeleted(Result<AccountsResponse, String>),
    BeginRenameAccount(String),
    AccountRenameChanged(String),
    SubmitAccountRename,
    AccountRenamed(Result<BridgeAccount, String>),
    SetSourceFilter(Option<String>),
    SetAccountFilter(Option<String>),
    ViewAccountChats(String),
    ToggleChatMeta {
        chat_id: String,
        action: ChatMetaAction,
    },
    /// The server answered a notification-level change. `requested` is what
    /// the UI already shows, `previous` is restored on failure.
    ChatMuteDone {
        chat_id: String,
        requested: NotificationLevel,
        previous: Chat,
        result: Result<ChatPatchResponse, String>,
    },
    SetNotificationLevel {
        chat_id: String,
        level: NotificationLevel,
    },
    DeleteFailed(String),
    // Unified New chat
    OpenNewChat,
    NewChatQueryChanged(String),
    NewChatDebounced {
        token: u64,
    },
    NewChatSearchDone {
        token: u64,
        result: Result<DirectorySearchResponse, String>,
    },
    NewChatRetry,
    NewChatActivate {
        key: String,
        contact: DirectoryContact,
    },
    NewChatStartLocal {
        key: String,
        username: String,
    },
    NewChatRowDone {
        epoch: u64,
        key: String,
        result: Result<Chat, String>,
    },
    TogglePaletteEmoji(String),
    ToggleCustomPaletteEnabled(bool),
    SaveCustomPalette,
    ClearCustomPalette,
    LabelsChanged(String),
    SaveLabels,
    ToggleStar(String),
    ExportConversation,
    ExportDone(Result<String, String>),
    OpenThread(String),
    CloseThread,
    ToggleReactionPicker(String),
    React {
        message_id: String,
        emoji: String,
    },
    ReactionDone {
        message_id: String,
        result: Result<WireMessage, String>,
    },
    TogglePinPicker(String),
    PinMessage {
        message_id: String,
        duration_seconds: u32,
    },
    UnpinMessage(String),
    PinDone {
        chat_id: String,
        message_id: String,
        result: Result<WireMessage, String>,
    },
    PinnedChatRefreshed {
        result: Result<Chat, String>,
    },
    JumpToPinned(String),
    PinnedContextLoaded {
        chat_id: String,
        message_id: String,
        result: Result<MessageContext, String>,
    },
    ReplyContextLoaded {
        chat_id: String,
        target_id: String,
        result: Result<MessageContext, String>,
    },
    CyclePinned(isize),
    TogglePollForm,
    PollQuestionChanged(String),
    PollOptionChanged {
        index: usize,
        value: String,
    },
    AddPollOption,
    RemovePollOption(usize),
    PollMultiple(bool),
    PollAnonymous(bool),
    PollExpiryChanged(String),
    SubmitPoll,
    PollCreated(Result<WireMessage, String>),
    PollSelect {
        message_id: String,
        option_id: String,
    },
    SubmitVote(String),
    TogglePollVotes(String),
    VoteDone {
        message_id: String,
        result: Result<PollActionResult, String>,
    },
    ClosePoll(String),
    PollClosed {
        message_id: String,
        result: Result<PollActionResult, String>,
    },
    DownloadVoice(String),
    VoiceDownloaded {
        media_id: String,
        result: Result<String, String>,
    },
    /// Play/pause a voice note; loads and decodes on first use.
    VoicePlay(String),
    /// Seek a ready voice note by clicking the waveform (0..=1).
    VoiceSeek {
        media_id: String,
        fraction: f32,
    },
    /// Decoded voice note ready for the audio device.
    VoiceReady {
        media_id: String,
        epoch: u64,
        result: Result<DecodedVoice, String>,
    },
    ToggleTranscript(String),
    /// Ask the server to transcribe a voice message (async; may return pending).
    TranscribeVoice(String),
    /// First transcribe response (ready or pending) for a voice message.
    TranscribeVoiceDone {
        message_id: String,
        epoch: u64,
        result: Result<TranscriptResponse, CoreError>,
    },
    /// Background `GET /transcript` poll result while a transcription is pending.
    TranscriptPolled {
        message_id: String,
        epoch: u64,
        result: Result<TranscriptResponse, CoreError>,
    },
    /// 250ms cadence timer used only while a visible transcript is pending.
    TranscriptPollTick(Instant),
    /// Share a prepared payload (desktop fallback copies it to the clipboard).
    Share(SharePayload),
    /// Nothing shareable for the requested item.
    ShareUnavailable,
    SetReduceMotion(bool),
    SetAppearance(AppearanceMode),
    SetAppearanceDark(bool),
    // Updates
    UpdateChecked {
        result: Result<Option<update::Release>, String>,
        manual: bool,
    },
    CheckUpdatesNow,
    SetCheckUpdates(bool),
    InstallUpdate,
    UpdateInstalled(Result<(update::Version, PathBuf), String>),
    RestartForUpdate,
    UpdateLater,
    UpdateSkip,
    PreferencesLoaded(Result<UserPreferences, String>),
    SetPreference {
        key: String,
        value: serde_json::Value,
    },
    PreferenceSaved {
        key: String,
        previous: Option<serde_json::Value>,
        result: Result<UserPreferences, String>,
    },
    SettingsServerUrl(String),
    SaveSettingsServer,
    // Session
    LockNow,
    Locked(Result<(), String>),
    Logout,
    LoggedOut(Result<(), String>),
    RequestConfirm(Confirm),
    CancelConfirm,
    ConfirmAction,
    DeleteMessage {
        message_id: String,
        for_everyone: bool,
    },
    Revealed {
        message_id: String,
        view_once: bool,
        result: Result<RevealPayload, String>,
    },
    DeleteDone {
        message_id: String,
        result: Result<(), String>,
    },
    CopyText(String),
    Noop,
    // WhatsApp
    WhatsAppConnect,
    WhatsAppLogoutConfirmed,
    WhatsAppDone(Result<WhatsAppStatus, String>),
    ForceSync,
    // Realtime / clock / input
    Realtime(RealtimeEvent),
    Frame(Instant),
    Tick(Instant),
    KeyPressed {
        key: iced::keyboard::Key,
        modifiers: iced::keyboard::Modifiers,
    },
    WindowEvent(window::Event),
    DismissToast,
}

/* ------------------------------------------------------------------------- */
/* App                                                                       */
/* ------------------------------------------------------------------------- */

pub struct App {
    // Persistence
    pub config: DesktopConfig,
    pub store: ConfigStore,
    pub cache: Cache,
    pub api: Option<ApiClient>,
    pub media_dir: Option<PathBuf>,

    // Session
    pub screen: Screen,
    pub user: Option<User>,
    pub vault: Option<Vault>,
    pub dek: Option<SecretDek>,
    /// Non-error notice on the unlock screen (offline unlock, pending check).
    pub unlock_notice: Option<String>,
    /// Bumped on every session/lock transition so late unlock or server-check
    /// completions cannot mutate a newer session.
    pub auth_epoch: u64,
    pub server_check_in_flight: bool,
    pub server_check_retry_at: Option<Instant>,
    /// Legacy server-backup gate state. `None` before the first status reply.
    pub server_backup: Option<ServerBackupStatus>,
    pub server_backup_error: Option<String>,
    pub server_backup_load_error: Option<String>,
    pub server_backup_busy: bool,
    pub server_backup_delete_busy: bool,
    pub server_backup_in_flight: bool,
    pub server_backup_next_poll: Option<Instant>,
    pub server_backup_auto_moved: Option<String>,
    pub drive_status: Option<DriveBackupStatus>,
    pub drive_status_in_flight: bool,
    pub drive_busy: bool,
    pub drive_error: Option<String>,
    pub drive_auth_url: Option<String>,

    // Setup form
    pub server_input: String,
    pub test_state: TestState,

    // Auth forms
    pub login_username: String,
    pub login_password: String,
    pub register_username: String,
    pub register_password: String,
    pub register_pin: String,
    pub register_pin_confirm: String,
    pub pin_input: String,
    pub auth_error: Option<String>,
    pub auth_busy: bool,

    // Workspace
    pub workspace_view: WorkspaceView,
    pub preferences: UserPreferences,
    pub preferences_loading: bool,
    pub preferences_error: Option<String>,
    pub chats: Vec<ChatWithLastMessage>,
    pub contacts: Vec<Contact>,
    pub selected_chat: Option<String>,
    pub messages: Vec<WireMessage>,
    pub has_more: bool,
    pub loading_messages: bool,
    pub search: String,
    pub filter: Filter,
    pub search_focused: bool,
    pub presence: HashMap<String, bool>,
    pub sources: Vec<SourceInfo>,
    pub sources_error: Option<String>,
    pub accounts: Vec<BridgeAccount>,
    pub accounts_busy: HashSet<String>,
    pub account_form: Option<AccountFormState>,
    pub account_login: Option<AccountLoginState>,
    pub account_error: Option<String>,
    pub rename_account: Option<(String, String)>,
    pub source_filter: Option<String>,
    pub account_filter: Option<String>,
    pub chat_meta: HashMap<String, ChatMeta>,
    /// Chat whose notification-level request is on the wire, if any.
    pub mute_busy: Option<String>,
    /// Failure from the last notification-level change, shown under the header.
    pub mute_error: Option<String>,
    /// Honest bridge-propagation hint for the last notification change.
    pub mute_notice: Option<String>,
    pub labels_input: String,
    pub starred: HashSet<String>,
    pub starred_chats: HashSet<String>,
    pub saved_messages: Vec<WireMessage>,
    pub saved_next: Option<u32>,
    pub saved_loading: bool,
    pub saved_loading_more: bool,
    pub saved_error: Option<String>,
    pub saved_removing: Option<String>,
    pub search_results: Vec<WireMessage>,
    pub thread_root: Option<String>,
    pub reaction_picker: Option<String>,
    /// Message whose pin duration chooser is open, if any.
    pub pin_picker: Option<String>,
    /// Message with a pin/unpin request in flight.
    pub pin_busy: Option<String>,
    /// Failure from the last pin change, shown under the chat header.
    pub pin_error: Option<String>,
    /// Selected item in the conversation's pinned-message banner.
    pub pinned_index: usize,
    /// Pinned-message jump target, highlighted briefly after a jump.
    pub highlight_message_id: Option<String>,
    pub highlight_until: Option<Instant>,
    /// Reply targets fetched lazily through the context endpoint for replies
    /// whose preview is missing (older servers / pre-preview cached rows).
    pub reply_targets: HashMap<String, WireMessage>,
    /// Target ids already requested for the selected chat, to dedupe fetches.
    pub reply_context_requested: HashSet<String>,
    pub voice_downloads: HashMap<String, String>,
    pub transcripts: HashSet<String>,
    /// Local transcribing / error / unavailable overlay keyed by message id.
    pub voice_transcript_states: HashMap<String, TranscriptUiState>,
    /// Active bounded transcript polls keyed by message id.
    pub voice_transcript_polls: HashMap<String, VoiceTranscriptPoll>,
    /// Poll attempts per message, preserved across focus/chat pauses so a
    /// permanently pending row still hits the hard cap.
    pub voice_transcript_attempts: HashMap<String, u32>,
    /// Bumped whenever transcription polling stops (chat switch, lock, hide)
    /// so late responses cannot mutate the next view/session.
    pub voice_transcript_epoch: u64,
    /// Inline voice-note playback state keyed by media id.
    pub voice_playback: HashMap<String, VoicePlayback>,
    /// Bumped whenever playback is stopped (chat switch, lock, logout) so a
    /// late decode result cannot start playing in the new session/chat.
    pub voice_epoch: u64,

    // Unified New chat
    pub new_chat_query: String,
    pub new_chat_response: Option<DirectorySearchResponse>,
    pub new_chat_loading: bool,
    pub new_chat_error: Option<String>,
    pub new_chat_token: u64,
    /// Lifecycle epoch for New-chat starts; leaving or editing invalidates
    /// stale in-flight results and busy state.
    pub new_chat_epoch: u64,
    pub new_chat_busy_key: Option<String>,
    pub new_chat_row_error: Option<(String, String)>,
    pub custom_palette_input: String,
    pub custom_palette_enabled: bool,

    // Composer
    pub composer: text_editor::Content,
    pub reply_to: Option<WireMessage>,
    /// Active native private-reply draft seeded after opening the DM from a
    /// group message. Cleared on send, cancel or chat switch.
    pub pending_private_reply: Option<private_reply::PrivateReplyDraft>,
    /// Source message id while the resolver request is in flight.
    pub private_reply_opening: Option<String>,
    /// Invalidates stale resolver completions after navigation/cancel.
    pub private_reply_epoch: u64,
    pub editing: Option<WireMessage>,
    pub view_once: bool,
    pub attach_open: bool,
    pub attach_path: String,
    pub pending_attachment: Option<MediaRef>,
    pub uploading: Option<(String, f32)>,
    pub upload_epoch: u64,
    /// Inline retry errors shown on a failed row (missing companion media,
    /// reserved client id, etc.).
    pub failed_retry_errors: HashMap<String, String>,
    /// One outgoing send/retry in flight; blocks double-send from Enter + button.
    pub send_in_flight: bool,
    /// Cached outgoing rows waiting for automatic retry (queued or network failed).
    pub outbox_queued_count: usize,
    /// Queued rows older than the quiet threshold, shown even while online.
    pub outbox_stalled_count: usize,
    /// Cached outgoing rows paused after auth/locked failures until unlock/sign-in.
    pub outbox_paused_count: usize,
    /// True while an automatic outbox retry is in flight.
    pub outbox_retrying: bool,
    /// Per-row backoff gates (keyed by message id) so one chat's retrying head
    /// does not block other chats.
    pub outbox_retry_after: HashMap<String, Instant>,
    /// Per-row retry attempt counters for exponential backoff.
    pub outbox_attempts: HashMap<String, u32>,
    /// Client ids of failed rows the user deleted, so a late failed echo is
    /// suppressed instead of resurrecting the bubble.
    pub failed_tombstones: HashSet<String>,
    pub mention_picker_open: bool,
    pub participants_loading: bool,
    pub participants_chat: Option<String>,
    pub participants: Vec<ChatParticipant>,
    pub pending_mentions: Vec<ChatParticipant>,
    pub pending_mention_all: bool,
    pub last_composer_at: Option<Instant>,
    pub typing_sent_at: Option<Instant>,
    pub poll_form: Option<PollFormState>,
    pub poll_error: Option<String>,
    pub poll_busy: bool,
    pub poll_selections: HashMap<String, HashSet<String>>,
    /// Poll message whose inline votes panel is open, if any.
    pub poll_votes_open: Option<String>,

    // Panels
    pub details_open: bool,
    pub confirm: Option<Confirm>,
    pub toast: Option<Toast>,

    // Status
    pub whatsapp: WhatsAppStatus,
    pub ws_state: WsState,
    pub sync_state: SyncState,
    pub cursor: Option<String>,
    pub remote_typing: TypingStore,

    // WhatsApp pairing
    pub qr: Option<QrState>,
    pub qr_error: Option<String>,
    pub whatsapp_busy: bool,

    // Media
    pub media: HashMap<String, MediaState>,
    /// Per-media automatic retry budgets and backoff gates.
    pub media_retry: HashMap<String, MediaRetryState>,
    pub view_once_open: HashSet<String>,
    pub view_once_opened: HashSet<String>,
    pub revealed: HashSet<String>,
    pub view_once_reveal: HashMap<String, Animation<f32>>,

    // Layout
    pub window_size: iced::Size,
    /// False while the window is unfocused/hidden; background transcript
    /// polling and its redraw timer pause until focus returns.
    pub window_focused: bool,

    // Motion
    pub now: Instant,
    pub anim_origin: Instant,
    pub reduce_motion: bool,
    /// The newest release, if a check found one. See [`UpdateUi`].
    pub update: UpdateUi,
    pub rail: Animation<f32>,
    pub drawer: Animation<f32>,
    pub screen_fade: Animation<f32>,
    pub qr_anim: Animation<f32>,
    pub arrivals: HashMap<String, Animation<f32>>,

    // Notifications
    pub chime: Chime,
}

impl App {
    fn from_parts(
        store: ConfigStore,
        config: DesktopConfig,
        cache: Cache,
        api: Option<ApiClient>,
        media_dir: Option<PathBuf>,
    ) -> Self {
        let reduce_motion = config.reduce_motion;
        let has_config = store.path().exists();
        let screen = if api.is_none() {
            Screen::Setup
        } else if config.token.is_some() {
            Screen::Loading
        } else if has_config {
            Screen::Login
        } else {
            Screen::Setup
        };

        let mut app = Self {
            server_input: config.server_url.clone(),
            config,
            store,
            cache,
            api,
            media_dir,
            screen,
            user: None,
            vault: None,
            dek: None,
            unlock_notice: None,
            auth_epoch: 0,
            server_check_in_flight: false,
            server_check_retry_at: None,
            server_backup: None,
            server_backup_error: None,
            server_backup_load_error: None,
            server_backup_busy: false,
            server_backup_delete_busy: false,
            server_backup_in_flight: false,
            server_backup_next_poll: None,
            server_backup_auto_moved: None,
            drive_status: None,
            drive_status_in_flight: false,
            drive_busy: false,
            drive_error: None,
            drive_auth_url: None,
            test_state: TestState::Idle,
            login_username: String::new(),
            login_password: String::new(),
            register_username: String::new(),
            register_password: String::new(),
            register_pin: String::new(),
            register_pin_confirm: String::new(),
            pin_input: String::new(),
            auth_error: None,
            auth_busy: false,
            workspace_view: WorkspaceView::Conversation,
            preferences: default_preferences(),
            preferences_loading: false,
            preferences_error: None,
            chats: Vec::new(),
            contacts: Vec::new(),
            selected_chat: None,
            messages: Vec::new(),
            has_more: false,
            loading_messages: false,
            search: String::new(),
            filter: Filter::All,
            search_focused: false,
            presence: HashMap::new(),
            sources: default_sources(),
            sources_error: None,
            accounts: Vec::new(),
            accounts_busy: HashSet::new(),
            account_form: None,
            account_login: None,
            account_error: None,
            rename_account: None,
            source_filter: None,
            account_filter: None,
            chat_meta: HashMap::new(),
            mute_busy: None,
            mute_error: None,
            mute_notice: None,
            labels_input: String::new(),
            starred: HashSet::new(),
            starred_chats: HashSet::new(),
            saved_messages: Vec::new(),
            saved_next: None,
            saved_loading: false,
            saved_loading_more: false,
            saved_error: None,
            saved_removing: None,
            search_results: Vec::new(),
            thread_root: None,
            reaction_picker: None,
            pin_picker: None,
            pin_busy: None,
            pin_error: None,
            pinned_index: 0,
            highlight_message_id: None,
            highlight_until: None,
            reply_targets: HashMap::new(),
            reply_context_requested: HashSet::new(),
            voice_downloads: HashMap::new(),
            transcripts: HashSet::new(),
            voice_transcript_states: HashMap::new(),
            voice_transcript_polls: HashMap::new(),
            voice_transcript_attempts: HashMap::new(),
            voice_transcript_epoch: 0,
            voice_playback: HashMap::new(),
            voice_epoch: 0,
            new_chat_query: String::new(),
            new_chat_response: None,
            new_chat_loading: false,
            new_chat_error: None,
            new_chat_token: 0,
            new_chat_epoch: 0,
            new_chat_busy_key: None,
            new_chat_row_error: None,
            custom_palette_input: String::new(),
            custom_palette_enabled: false,
            composer: text_editor::Content::new(),
            reply_to: None,
            pending_private_reply: None,
            private_reply_opening: None,
            private_reply_epoch: 0,
            editing: None,
            view_once: false,
            attach_open: false,
            attach_path: String::new(),
            pending_attachment: None,
            uploading: None,
            upload_epoch: 0,
            failed_retry_errors: HashMap::new(),
            send_in_flight: false,
            outbox_queued_count: 0,
            outbox_stalled_count: 0,
            outbox_paused_count: 0,
            outbox_retrying: false,
            outbox_retry_after: HashMap::new(),
            outbox_attempts: HashMap::new(),
            failed_tombstones: HashSet::new(),
            mention_picker_open: false,
            participants_loading: false,
            participants_chat: None,
            participants: Vec::new(),
            pending_mentions: Vec::new(),
            pending_mention_all: false,
            last_composer_at: None,
            typing_sent_at: None,
            poll_form: None,
            poll_error: None,
            poll_busy: false,
            poll_selections: HashMap::new(),
            poll_votes_open: None,
            details_open: false,
            confirm: None,
            toast: None,
            whatsapp: WhatsAppStatus::default(),
            ws_state: WsState::Offline,
            sync_state: SyncState::Idle,
            cursor: None,
            remote_typing: TypingStore::new(),
            qr: None,
            qr_error: None,
            whatsapp_busy: false,
            media: HashMap::new(),
            media_retry: HashMap::new(),
            view_once_open: HashSet::new(),
            view_once_opened: HashSet::new(),
            revealed: HashSet::new(),
            view_once_reveal: HashMap::new(),
            window_size: iced::Size::new(1280.0, 800.0),
            window_focused: true,
            now: Instant::now(),
            anim_origin: Instant::now(),
            reduce_motion,
            update: UpdateUi::Idle,
            rail: Animation::new(0.0)
                .easing(Easing::EaseOutCubic)
                .duration(Duration::from_millis(240)),
            drawer: Animation::new(0.0)
                .easing(Easing::EaseOutCubic)
                .duration(Duration::from_millis(220)),
            screen_fade: Animation::new(0.0)
                .easing(Easing::EaseOut)
                .duration(Duration::from_millis(260)),
            qr_anim: Animation::new(0.0)
                .easing(Easing::EaseOutCubic)
                .duration(Duration::from_millis(320)),
            arrivals: HashMap::new(),
            chime: Chime::new(),
        };
        app.reduce_motion = app.config.reduce_motion;
        app.user = app.config.user.clone();
        app.vault = app.config.vault.clone();
        if app.config.legacy_plain_storage {
            // A legacy plain-storage session is refused: never open plain
            // storage or delete the stored file; ask the user to migrate and
            // sign in again.
            app.config.token = None;
            app.config.vault = None;
            app.config.user = None;
            app.screen = Screen::Login;
            app.auth_error = Some(ENCRYPTED_STORAGE_REQUIRED.to_owned());
        }
        app
    }

    pub fn boot() -> (Self, Task<Message>) {
        let store_path =
            ConfigStore::default_path().unwrap_or_else(|_| PathBuf::from("ppipac-desktop.json"));
        let store = ConfigStore::new(store_path.clone());
        let config = store.load().unwrap_or_default();
        // The palette is process-global so widget styles can read it without
        // threading a theme through every helper.
        theme::set_appearance(config.appearance, config.appearance_dark);

        let cache = ConfigStore::default_cache_path()
            .and_then(Cache::open)
            .or_else(|_| Cache::open_in_memory())
            .expect("cache");
        let _ = cache.set_setting("server_url", &config.server_url);

        let api = ApiClient::new(&config.server_url)
            .ok()
            .map(|client| client.with_token(config.token.clone()));
        let mut app = Self::from_parts(
            store,
            config,
            cache,
            api,
            ConfigStore::default_media_dir().ok(),
        );

        let task = if app.config.token.is_some() {
            if let Some(api) = app.api.clone() {
                Task::perform(
                    async move { api.session_with_timeout(RESTORE_TIMEOUT).await },
                    Message::SessionRestored,
                )
            } else {
                Task::none()
            }
        } else {
            Task::none()
        };

        // A half-applied replace (`*.old.exe`) is recovered first; only then are
        // leftovers removed. Then, once, a non-blocking startup check. It is
        // bounded by `update::CHECK_TIMEOUT`, only ever contacts api.github.com,
        // and auto-downloads a found release in the background like mobile.
        let mut cleanup_failed = false;
        if let Ok(dir) = update::install_dir() {
            if let Err(error) = update::cleanup_stale(&dir) {
                // The last good binary could not be put back; that is worth
                // showing, not hiding behind the next check's result.
                eprintln!("ppipac: {error}");
                app.update = UpdateUi::Failed(error.to_string());
                cleanup_failed = true;
            }
        }
        let update_task = if cleanup_failed {
            Task::none()
        } else {
            app.maybe_check_update(update::CheckTrigger::Startup)
        };
        let task = Task::batch([task, update_task]);

        (app, task)
    }

    pub fn title(&self) -> String {
        match self.screen {
            Screen::Workspace => {
                if self.workspace_view == WorkspaceView::Saved {
                    return "Saved · ppipac".to_owned();
                }
                if self.workspace_view == WorkspaceView::NewChat {
                    return "New chat · ppipac".to_owned();
                }
                let name = self
                    .selected_chat
                    .as_ref()
                    .and_then(|id| self.chats.iter().find(|entry| &entry.chat.id == id))
                    .map(|entry| entry.chat.title.as_str())
                    .unwrap_or("Workspace");
                format!("{name} · ppipac")
            }
            Screen::Unlock => "Unlock · ppipac".to_owned(),
            Screen::Setup => "Server · ppipac".to_owned(),
            Screen::Login | Screen::Register => "Sign in · ppipac".to_owned(),
            Screen::Loading => "ppipac".to_owned(),
        }
    }

    /* --------------------------------------------------------------------- */
    /* Subscription                                                          */
    /* --------------------------------------------------------------------- */

    pub fn subscription(&self) -> Subscription<Message> {
        let mut subscriptions = vec![iced::event::listen_with(global_event)];

        if self.needs_frames() {
            subscriptions.push(iced::window::frames().map(Message::Frame));
        }

        if self.screen == Screen::Workspace {
            subscriptions.push(iced::time::every(Duration::from_secs(1)).map(Message::Tick));
            if self.window_focused && self.pending_transcript_visible() {
                subscriptions.push(
                    iced::time::every(Duration::from_millis(250)).map(Message::TranscriptPollTick),
                );
            }

            if let (Some(token), true) = (self.config.token.clone(), self.api.is_some()) {
                subscriptions.push(
                    Subscription::run_with(
                        RealtimeKey {
                            base_url: self.config.server_url.clone(),
                            token,
                        },
                        realtime_stream,
                    )
                    .map(Message::Realtime),
                );
            }
        }

        Subscription::batch(subscriptions)
    }

    /// True when the selected chat has a visible voice row still transcribing.
    fn pending_transcript_visible(&self) -> bool {
        let visible: HashSet<&str> = self
            .messages
            .iter()
            .map(|message| message.id.as_str())
            .collect();
        self.voice_transcript_states
            .iter()
            .any(|(message_id, state)| {
                matches!(state, TranscriptUiState::Pending) && visible.contains(message_id.as_str())
            })
            || self
                .voice_transcript_polls
                .keys()
                .any(|message_id| visible.contains(message_id.as_str()))
    }

    pub fn needs_frames(&self) -> bool {
        // The loading mark breathes only when motion is allowed; reduced
        // motion shows the same mark pinned still with no frame loop.
        if self.screen == Screen::Loading && !self.reduce_motion {
            return true;
        }
        let voice_playing = self.voice_playback.values().any(VoicePlayback::is_playing);
        if self.reduce_motion {
            // Transport progress still needs frames even with reduced motion.
            return voice_playing;
        }
        let transcribing = self.window_focused && self.pending_transcript_visible();
        let typing = self.remote_typing.has_active(Instant::now(), TYPING_TTL);
        let arriving = self
            .arrivals
            .values()
            .any(|animation| animation.is_animating(self.now));
        let view_once = self
            .view_once_reveal
            .values()
            .any(|animation| animation.is_animating(self.now));
        let connecting = matches!(
            self.ws_state,
            WsState::Connecting | WsState::Reconnecting(_)
        );
        typing
            || arriving
            || view_once
            || connecting
            || voice_playing
            || transcribing
            || self.rail.is_animating(self.now)
            || self.drawer.is_animating(self.now)
            || self.screen_fade.is_animating(self.now)
            || self.qr_anim.is_animating(self.now)
    }

    /* --------------------------------------------------------------------- */
    /* Update                                                               */
    /* --------------------------------------------------------------------- */

    /// Start an automatic check only when the trigger is due and no update
    /// work is already in flight. Manual checks go through `begin_update_check`
    /// directly so they are never suppressed by the schedule or a snooze.
    fn maybe_check_update(&mut self, trigger: update::CheckTrigger) -> Task<Message> {
        if !update::should_check(
            trigger,
            self.config.check_updates,
            &self.config.update_prefs,
            unix_now(),
        ) {
            return Task::none();
        }
        if matches!(
            self.update,
            UpdateUi::Checking | UpdateUi::Installing | UpdateUi::Available(_)
        ) {
            return Task::none();
        }
        // Once a release is staged, GitHub would keep offering it because this
        // process still runs the old binary until restart. Do not re-download.
        if matches!(self.update, UpdateUi::Ready { .. }) {
            return Task::none();
        }
        self.begin_update_check(false)
    }

    fn begin_update_check(&mut self, manual: bool) -> Task<Message> {
        self.update = UpdateUi::Checking;
        Task::perform(check_for_update(), move |result| Message::UpdateChecked {
            result,
            manual,
        })
    }

    pub fn update(&mut self, message: Message) -> Task<Message> {
        match message {
            Message::ServerUrlChanged(value) => {
                self.server_input = value;
                self.test_state = TestState::Idle;
                Task::none()
            }
            Message::TestConnection => {
                let url = self.server_input.trim().to_owned();
                self.test_state = TestState::Testing;
                Task::perform(
                    async move {
                        let client = ApiClient::new(&url).map_err(|error| error.user_message())?;
                        client.health().await.map_err(|error| error.user_message())
                    },
                    Message::ConnectionTested,
                )
            }
            Message::ConnectionTested(result) => {
                self.test_state = match result {
                    Ok(health) => TestState::Ok(format!("ppipac {}", health.version)),
                    Err(error) => TestState::Failed(error),
                };
                Task::none()
            }
            Message::SaveServer => {
                let url = self.server_input.trim().to_owned();
                match ApiClient::new(&url) {
                    Ok(client) => {
                        self.config.server_url = url;
                        self.config.token = None;
                        self.config.vault = None;
                        self.config.user = None;
                        self.config.server_check_pending = false;
                        self.config.legacy_plain_storage = false;
                        self.api = Some(client);
                        self.reset_backup_state();
                        self.cache.set_seal(None, None);
                        let _ = self.cache.clear();
                        let _ = self
                            .cache
                            .set_setting("server_url", &self.config.server_url);
                        self.chats.clear();
                        self.contacts.clear();
                        self.messages.clear();
                        self.selected_chat = None;
                        let _ = self.store.save(&self.config);
                        self.screen = Screen::Login;
                        self.start_screen_fade();
                        self.toast("Server saved. Sign in to this server.", ToastTone::Success);
                    }
                    Err(error) => {
                        self.toast(error.user_message(), ToastTone::Error);
                    }
                }
                Task::none()
            }
            Message::ShowLogin => {
                self.screen = Screen::Login;
                self.auth_error = None;
                self.start_screen_fade();
                Task::none()
            }
            Message::ShowSetup => {
                self.screen = Screen::Setup;
                self.server_input = self.config.server_url.clone();
                self.auth_error = None;
                self.start_screen_fade();
                Task::none()
            }
            Message::ShowRegister => {
                self.screen = Screen::Register;
                self.auth_error = None;
                self.start_screen_fade();
                Task::none()
            }
            Message::LoginUsername(value) => {
                self.login_username = value;
                Task::none()
            }
            Message::LoginPassword(value) => {
                self.login_password = value;
                Task::none()
            }
            Message::SubmitLogin => {
                if self.auth_busy {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    self.toast("Set a server URL first.", ToastTone::Error);
                    return Task::none();
                };
                let username = self.login_username.trim().to_owned();
                let password = self.login_password.clone();
                if username.is_empty() || password.is_empty() {
                    self.auth_error = Some("Enter your username and password.".to_owned());
                    return Task::none();
                }
                self.auth_busy = true;
                self.auth_error = None;
                Task::perform(
                    async move {
                        api.login(&username, &password)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    Message::LoginDone,
                )
            }
            Message::LoginDone(result) => {
                self.auth_busy = false;
                match result {
                    Ok(login) => {
                        if !login.vault.is_encrypted() {
                            self.auth_error = Some(ENCRYPTED_STORAGE_REQUIRED.to_owned());
                            return Task::none();
                        }
                        self.auth_epoch = self.auth_epoch.wrapping_add(1);
                        self.login_password.clear();
                        self.user = Some(login.user.clone());
                        self.vault = Some(login.vault.clone());
                        self.config.token = Some(login.token.clone());
                        self.config.username = Some(login.user.username.clone());
                        self.config.vault = Some(login.vault.clone());
                        self.config.user = Some(login.user.clone());
                        self.config.server_check_pending = false;
                        self.config.legacy_plain_storage = false;
                        self.unlock_notice = None;
                        if let Some(api) = &self.api {
                            api.set_token(Some(login.token.clone()));
                        }
                        let _ = self.store.save(&self.config);
                        self.cache.set_seal(None, None);
                        self.screen = Screen::Unlock;
                        self.pin_input.clear();
                        self.auth_error = None;
                        self.start_screen_fade();
                        return Task::none();
                    }
                    Err(error) => {
                        self.auth_error = Some(error);
                    }
                }
                Task::none()
            }
            Message::RegisterUsername(value) => {
                self.register_username = value;
                Task::none()
            }
            Message::RegisterPassword(value) => {
                self.register_password = value;
                Task::none()
            }
            Message::RegisterPin(value) => {
                self.register_pin = value;
                Task::none()
            }
            Message::RegisterPinConfirm(value) => {
                self.register_pin_confirm = value;
                Task::none()
            }
            Message::SubmitRegister => {
                if self.auth_busy {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    self.toast("Set a server URL first.", ToastTone::Error);
                    return Task::none();
                };
                let username = self.register_username.trim().to_owned();
                let password = self.register_password.clone();
                if username.is_empty() || password.is_empty() {
                    self.auth_error = Some("Choose a username and password.".to_owned());
                    return Task::none();
                }
                if !vault::pin_meets_minimum(&self.register_pin) {
                    self.auth_error =
                        Some("Use a vault PIN of at least six characters.".to_owned());
                    return Task::none();
                }
                if self.register_pin != self.register_pin_confirm {
                    self.auth_error = Some("The vault PINs do not match.".to_owned());
                    return Task::none();
                }
                let pin = self.register_pin.clone();
                self.auth_busy = true;
                self.auth_error = None;
                Task::perform(
                    async move {
                        // Ask about the name before creating the vault: the
                        // KDF is deliberately slow, and a name that cannot be
                        // registered should not cost that work.
                        let check = api
                            .check_username(&username)
                            .await
                            .map_err(|error| error.user_message())?;
                        if !check.registration_open {
                            return Err(
                                "This server is not taking new accounts. Ask its owner to raise or remove the user limit."
                                    .to_owned(),
                            );
                        }
                        if !check.available {
                            return Err("That username is already taken on this server.".to_owned());
                        }
                        let username_for_vault = username.clone();
                        let created = tokio::task::spawn_blocking(move || {
                            vault::create_vault(
                                &username_for_vault,
                                &pin,
                                vault::KdfCost::default_cost(),
                            )
                        })
                        .await
                        .map_err(|error| format!("Vault creation failed: {error}"))?
                        .map_err(|error| error.to_string())?;

                        let request = ppipac_desktop_core::models::RegisterRequest {
                            username: username.clone(),
                            password,
                            storage_mode: StorageMode::Encrypted,
                            vault: Some(created.vault.clone()),
                        };
                        let auth = api
                            .register(&request)
                            .await
                            .map_err(|error| error.user_message())?;

                        let encoded = created.dek.to_base64();
                        api.unlock(encoded.as_str())
                            .await
                            .map_err(|error| error.user_message())?;

                        Ok(RegisterOutcome {
                            vault: created.vault,
                            dek: created.dek,
                            auth,
                        })
                    },
                    Message::RegisterDone,
                )
            }
            Message::RegisterDone(result) => {
                self.auth_busy = false;
                match result {
                    Ok(outcome) => {
                        self.auth_epoch = self.auth_epoch.wrapping_add(1);
                        self.register_pin.clear();
                        self.register_pin_confirm.clear();
                        self.register_password.clear();
                        self.user = Some(outcome.auth.user.clone());
                        self.vault = Some(outcome.vault.clone());
                        self.dek = Some(outcome.dek);
                        self.config.token = Some(outcome.auth.token.clone());
                        self.config.username = Some(outcome.auth.user.username.clone());
                        self.config.vault = Some(outcome.vault);
                        self.config.user = Some(outcome.auth.user.clone());
                        self.config.server_check_pending = false;
                        self.config.legacy_plain_storage = false;
                        self.unlock_notice = None;
                        if let Some(api) = &self.api {
                            api.set_token(Some(outcome.auth.token));
                        }
                        let _ = self.store.save(&self.config);
                        self.start_screen_fade();
                        self.enter_workspace()
                    }
                    Err(error) => {
                        self.auth_error = Some(error);
                        Task::none()
                    }
                }
            }
            Message::PinInput(value) => {
                self.pin_input = value;
                Task::none()
            }
            Message::SubmitUnlock => {
                if self.auth_busy {
                    return Task::none();
                }
                let (Some(api), Some(vault), Some(user)) =
                    (self.api.clone(), self.vault.clone(), self.user.clone())
                else {
                    self.auth_error = Some("Sign in again to fetch your vault.".to_owned());
                    return Task::none();
                };
                let pin = self.pin_input.clone();
                let epoch = self.auth_epoch;
                self.pin_input.clear();
                self.auth_busy = true;
                self.auth_error = None;
                self.unlock_notice = None;
                Task::perform(
                    async move {
                        let username = user.username.clone();
                        let uses_password = vault::vault_uses_password(&vault);
                        let dek = tokio::task::spawn_blocking(move || {
                            vault::unlock_vault(&vault, &pin, &username)
                        })
                        .await
                        .map_err(|error| UnlockFailure {
                            message: format!("Unlock failed: {error}"),
                            session_ended: false,
                        })?
                        .map_err(|error| UnlockFailure {
                            message: match error {
                                VaultError::WrongPin | VaultError::VerifierMismatch => {
                                    if uses_password {
                                        "That password did not unlock the vault.".to_owned()
                                    } else {
                                        "That PIN did not unlock the vault.".to_owned()
                                    }
                                }
                                other => other.to_string(),
                            },
                            session_ended: false,
                        })?;

                        // Verify the key locally first, then try to confirm it
                        // with the server. Transport/5xx failures keep the key
                        // for offline use with `serverCheckPending`; a server
                        // rejection (401 etc.) zeroizes it and gates access.
                        let mut server_check_pending = false;
                        let encoded = dek.to_base64();
                        match api
                            .unlock_with_timeout(encoded.as_str(), UNLOCK_CONFIRM_TIMEOUT)
                            .await
                        {
                            Ok(()) => {}
                            Err(error) => match vault::decide_unlock_key(Some(&error)) {
                                vault::UnlockKeyDecision::Unlock => {}
                                vault::UnlockKeyDecision::Keep => {
                                    server_check_pending = true;
                                }
                                vault::UnlockKeyDecision::Zeroize => {
                                    if matches!(error, CoreError::Unauthorized) {
                                        let session_ended = matches!(
                                            api.session().await,
                                            Err(CoreError::Unauthorized)
                                        );
                                        return Err(UnlockFailure {
                                            message: if session_ended {
                                                "Your session ended. Sign in again.".to_owned()
                                            } else {
                                                "The server rejected this vault key.".to_owned()
                                            },
                                            session_ended,
                                        });
                                    }
                                    return Err(UnlockFailure {
                                        message: error.user_message(),
                                        session_ended: false,
                                    });
                                }
                            },
                        }
                        Ok(UnlockOutcome {
                            dek,
                            server_check_pending,
                        })
                    },
                    move |result| Message::UnlockDone { epoch, result },
                )
            }
            Message::UnlockDone { epoch, result } => {
                if epoch != self.auth_epoch {
                    return Task::none();
                }
                self.auth_busy = false;
                match result {
                    Ok(outcome) => {
                        self.dek = Some(outcome.dek);
                        self.config.server_check_pending = outcome.server_check_pending;
                        self.unlock_notice = outcome.server_check_pending.then(|| {
                            "Unlocked on this device. The server will confirm the key once you're back online."
                                .to_owned()
                        });
                        if let Some(user) = &self.user {
                            self.config.username = Some(user.username.clone());
                        }
                        let _ = self.store.save(&self.config);
                        self.auth_error = None;
                        self.server_check_retry_at = outcome
                            .server_check_pending
                            .then(|| Instant::now() + Duration::from_secs(5));
                        self.start_screen_fade();
                        self.enter_workspace()
                    }
                    Err(failure) => {
                        if failure.session_ended {
                            self.session_lost();
                            self.auth_error = Some(failure.message);
                        } else {
                            self.auth_error = Some(failure.message);
                        }
                        Task::none()
                    }
                }
            }
            Message::SessionRestored(result) => match result {
                Ok(session) => {
                    self.auth_epoch = self.auth_epoch.wrapping_add(1);
                    self.user = Some(session.user.clone());
                    self.config.user = Some(session.user.clone());
                    self.config.username = Some(session.user.username.clone());
                    let _ = self.store.save(&self.config);
                    self.cache.set_seal(None, None);
                    if self.vault.as_ref().is_some_and(Vault::is_encrypted) {
                        self.screen = Screen::Unlock;
                        self.auth_error = None;
                        self.unlock_notice = self.config.server_check_pending.then(|| {
                            "Unlocked on this device. The server will confirm the key once you're back online."
                                .to_owned()
                        });
                        self.start_screen_fade();
                        Task::none()
                    } else {
                        self.config.token = None;
                        self.config.vault = None;
                        self.config.server_check_pending = false;
                        let _ = self.store.save(&self.config);
                        if let Some(api) = &self.api {
                            api.set_token(None);
                        }
                        self.screen = Screen::Login;
                        self.auth_error = Some("Sign in to fetch your encrypted vault.".to_owned());
                        Task::none()
                    }
                }
                Err(error) if error.is_unauthorized() => {
                    self.session_lost();
                    Task::none()
                }
                Err(error) if matches!(error, CoreError::EncryptedStorageRequired) => {
                    self.plain_session_refused();
                    Task::none()
                }
                Err(error) => {
                    // Server unreachable (or another non-401 failure): keep the
                    // cached session and go to local unlock.
                    self.restore_offline_session(&error)
                }
            },
            Message::ServerCheckDone { epoch, result } => {
                if epoch != self.auth_epoch {
                    return Task::none();
                }
                self.server_check_in_flight = false;
                match result {
                    Ok(()) => {
                        self.config.server_check_pending = false;
                        self.unlock_notice = None;
                        let _ = self.store.save(&self.config);
                        self.toast("Server confirmed your vault key.", ToastTone::Success);
                    }
                    Err(error) => match vault::decide_unlock_key(Some(&error)) {
                        vault::UnlockKeyDecision::Keep => {
                            self.server_check_retry_at =
                                Some(Instant::now() + Duration::from_secs(10));
                        }
                        vault::UnlockKeyDecision::Unlock => {
                            self.config.server_check_pending = false;
                            let _ = self.store.save(&self.config);
                        }
                        vault::UnlockKeyDecision::Zeroize => {
                            if error.is_unauthorized() {
                                // `/auth/unlock` returns 401 for a rejected key
                                // as well as an expired session. Disambiguate
                                // with `/auth/session` before signing out.
                                let Some(api) = self.api.clone() else {
                                    self.session_lost();
                                    return Task::none();
                                };
                                self.server_check_in_flight = true;
                                return Task::perform(
                                    async move {
                                        api.session_with_timeout(UNLOCK_CONFIRM_TIMEOUT)
                                            .await
                                            .map(|_| ())
                                    },
                                    move |result| Message::ServerCheckSessionChecked {
                                        epoch,
                                        result,
                                    },
                                );
                            }
                            self.enter_locked_state();
                            self.auth_error = Some(
                                "The server rejected this vault key. Unlock again.".to_owned(),
                            );
                        }
                    },
                }
                Task::none()
            }
            Message::ServerCheckSessionChecked { epoch, result } => {
                if epoch != self.auth_epoch {
                    return Task::none();
                }
                self.server_check_in_flight = false;
                match result {
                    Err(error) if error.is_unauthorized() => self.session_lost(),
                    Ok(()) => {
                        self.enter_locked_state();
                        self.auth_error =
                            Some("The server rejected this vault key. Unlock again.".to_owned());
                    }
                    Err(_) => {
                        // Could not disambiguate (transport/other); keep the
                        // local session and retry later.
                        self.server_check_retry_at = Some(Instant::now() + Duration::from_secs(10));
                    }
                }
                Task::none()
            }
            Message::ServerBackupRefresh => self.refresh_server_backup(),
            Message::ServerBackupStatusLoaded(result) => {
                self.server_backup_in_flight = false;
                let now = Instant::now();
                match result {
                    Ok(status) => {
                        self.server_backup_load_error = None;
                        let pending = status.pending;
                        let auto_move = backup::should_auto_move_server_backup(Some(&status));
                        let signature = status.signature();
                        self.server_backup = Some(status);
                        self.server_backup_next_poll =
                            Some(now + Duration::from_secs(if pending { 10 } else { 30 }));
                        if pending
                            && auto_move
                            && !self.server_backup_busy
                            && !self.server_backup_delete_busy
                            && self.server_backup_auto_moved.as_deref() != Some(signature.as_str())
                        {
                            self.server_backup_auto_moved = Some(signature);
                            return self.update(Message::ServerBackupMove);
                        }
                        let drive_changed = self.drive_status.as_ref().is_none_or(|drive| {
                            drive.configured
                                != self
                                    .server_backup
                                    .as_ref()
                                    .is_some_and(|status| status.drive_configured)
                                || drive.connected
                                    != self
                                        .server_backup
                                        .as_ref()
                                        .is_some_and(|status| status.drive_connected)
                        });
                        if drive_changed && !self.drive_busy {
                            return self.refresh_drive_status();
                        }
                    }
                    Err(error) if backup::is_server_backup_unsupported_error(&error) => {
                        self.server_backup = Some(ServerBackupStatus::empty());
                        self.server_backup_load_error = None;
                        self.server_backup_next_poll = Some(now + Duration::from_secs(60));
                    }
                    Err(error) => {
                        self.server_backup_load_error =
                            Some(backup::server_backup_error_message(&error));
                        let pending = self
                            .server_backup
                            .as_ref()
                            .is_some_and(|status| status.pending);
                        self.server_backup_next_poll =
                            Some(now + Duration::from_secs(if pending { 10 } else { 30 }));
                    }
                }
                Task::none()
            }
            Message::ServerBackupMove => {
                if self.server_backup_busy || self.server_backup_delete_busy {
                    return Task::none();
                }
                match backup::server_backup_action_mode(self.server_backup.as_ref()) {
                    backup::ServerBackupActionMode::Connect => {
                        return self.update(Message::DriveConnect);
                    }
                    backup::ServerBackupActionMode::Unlock => {
                        self.server_backup_error =
                            Some("Unlock the ppipac vault first, then try again.".to_owned());
                        return Task::none();
                    }
                    backup::ServerBackupActionMode::Blocked => {
                        self.server_backup_error =
                            backup::server_backup_block_reason(self.server_backup.as_ref())
                                .or_else(|| {
                                    Some(
                                "This server backup can't be moved to Google Drive right now."
                                    .to_owned(),
                            )
                                });
                        return Task::none();
                    }
                    backup::ServerBackupActionMode::Move => {}
                }
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                if let Some(status) = &self.server_backup {
                    self.server_backup_auto_moved = Some(status.signature());
                }
                self.server_backup_busy = true;
                self.server_backup_error = None;
                Task::perform(
                    async move { api.move_server_backups().await },
                    Message::ServerBackupMoved,
                )
            }
            Message::ServerBackupMoved(result) => {
                self.server_backup_busy = false;
                match result {
                    Ok(_) => {
                        self.server_backup_error = None;
                        if let Some(status) = &mut self.server_backup {
                            status.pending = false;
                            status.files.clear();
                            status.total_bytes = 0;
                        }
                        // Keep the attempted file-set signature so a stale
                        // refresh cannot start a tight auto-move loop.
                        self.toast(backup::COPY_MOVED, ToastTone::Success);
                        let refresh = self.refresh_server_backup();
                        let drive = self.refresh_drive_status();
                        return Task::batch([refresh, drive]);
                    }
                    Err(error) => {
                        self.server_backup_error =
                            Some(backup::server_backup_error_message(&error));
                        if matches!(error.code(), Some("no_pending_backup"))
                            || backup::is_server_backup_pending_error(&error)
                        {
                            return self.refresh_server_backup();
                        }
                    }
                }
                Task::none()
            }
            Message::ServerBackupDelete => {
                if self.server_backup_busy || self.server_backup_delete_busy {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.server_backup_delete_busy = true;
                self.server_backup_error = None;
                Task::perform(
                    async move { api.delete_server_backups().await },
                    Message::ServerBackupDeleted,
                )
            }
            Message::ServerBackupDeleted(result) => {
                self.server_backup_delete_busy = false;
                self.confirm = None;
                match result {
                    Ok(_) => {
                        self.server_backup_error = None;
                        if let Some(status) = &mut self.server_backup {
                            status.pending = false;
                            status.files.clear();
                            status.total_bytes = 0;
                        }
                        self.server_backup_auto_moved = None;
                        self.toast(backup::COPY_DELETED, ToastTone::Success);
                        return self.refresh_server_backup();
                    }
                    Err(error) => {
                        self.server_backup_error =
                            Some(backup::server_backup_error_message(&error));
                    }
                }
                Task::none()
            }
            Message::DriveConnect => {
                if self.drive_busy || self.server_backup_busy || self.server_backup_delete_busy {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.drive_busy = true;
                self.drive_error = None;
                self.drive_auth_url = None;
                Task::perform(async move { api.drive_backup_connect().await }, |result| {
                    Message::DriveConnected(result.map(|response| response.auth_url))
                })
            }
            Message::DriveConnected(result) => {
                self.drive_busy = false;
                match result {
                    Ok(auth_url) => {
                        if !backup::is_safe_drive_auth_url(&auth_url) {
                            self.drive_error =
                                Some("Could not start Google Drive connection.".to_owned());
                            return Task::none();
                        }
                        self.drive_auth_url = Some(auth_url.clone());
                        match open_login_url(&auth_url) {
                            Ok(()) => {
                                self.toast(
                                    "Continue Google Drive sign-in in your browser, then return here.",
                                    ToastTone::Info,
                                );
                            }
                            Err(error) => {
                                self.drive_error = Some(format!(
                                    "Could not open the browser ({error}). Copy the Google sign-in URL above."
                                ));
                            }
                        }
                        self.server_backup_next_poll =
                            Some(Instant::now() + Duration::from_secs(5));
                    }
                    Err(error) => {
                        self.drive_error = Some(backup::drive_error_message(&error));
                    }
                }
                Task::none()
            }
            Message::DriveStatusRefresh => self.refresh_drive_status(),
            Message::DriveStatusLoaded(result) => {
                self.drive_status_in_flight = false;
                match result {
                    Ok(status) => {
                        self.drive_status = Some(status);
                        self.drive_error = None;
                    }
                    Err(error)
                        if matches!(error.code(), Some("drive_not_configured"))
                            || backup::is_server_backup_unsupported_error(&error) =>
                    {
                        self.drive_status = None;
                        self.drive_error = None;
                    }
                    Err(error) => {
                        self.drive_error = Some(backup::drive_error_message(&error));
                    }
                }
                Task::none()
            }
            Message::DriveRunBackup => {
                if self.drive_busy {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.drive_busy = true;
                self.drive_error = None;
                Task::perform(
                    async move { api.drive_backup_run().await },
                    Message::DriveBackupDone,
                )
            }
            Message::DriveBackupDone(result) => {
                self.drive_busy = false;
                match result {
                    Ok(status) => {
                        self.drive_status = Some(status);
                        self.drive_error = None;
                        self.toast("Backup finished.", ToastTone::Success);
                        let refresh = self.refresh_server_backup();
                        return refresh;
                    }
                    Err(error) => {
                        self.drive_error = Some(backup::drive_error_message(&error));
                    }
                }
                Task::none()
            }
            /* ------------------------------------------------------------- */
            /* Workspace data                                                */
            /* ------------------------------------------------------------- */
            Message::BootstrapDone(result) => match result {
                Ok(bootstrap) => {
                    let _ = sync::apply_bootstrap(&self.cache, &bootstrap);
                    self.user = Some(bootstrap.user.clone());
                    self.config.user = Some(bootstrap.user);
                    if let Some(whatsapp) = &bootstrap.whatsapp {
                        self.adopt_whatsapp_status(whatsapp);
                    }
                    if let Some(cursor) = bootstrap.cursor.clone() {
                        self.cursor = Some(cursor.clone());
                        let _ = self.cache.set_cursor(&cursor);
                    }
                    self.reload_contacts();
                    self.reload_accounts();
                    self.reload_chats();
                    self.sync_state = SyncState::Live;
                    let select_task = if self.selected_chat.is_none() {
                        if let Some(first) = self.filtered_chats().first() {
                            let id = first.chat.id.clone();
                            self.select_chat(id)
                        } else {
                            Task::none()
                        }
                    } else {
                        self.reload_selected_messages();
                        self.schedule_reply_context()
                    };
                    let _ = self.store.save(&self.config);
                    self.outbox_retry_after.clear();
                    self.refresh_outbox_status();
                    let retry = self.maybe_auto_retry();
                    let media = self.ensure_media(MediaRefreshReason::Automatic);
                    Task::batch([select_task, media, retry])
                }
                Err(error) => {
                    self.sync_state = SyncState::Offline;
                    self.report_error(error);
                    Task::none()
                }
            },
            Message::SyncDone(result) => match result {
                Ok(mut page) => {
                    // Drop any row the user discarded locally even if a race
                    // let it back into this sync page.
                    let tombstones = &self.failed_tombstones;
                    page.messages.retain(|message| {
                        !(tombstones.contains(&message.id)
                            || message
                                .client_id
                                .as_deref()
                                .is_some_and(|id| tombstones.contains(id)))
                    });
                    self.heal_media_from_canonical(&page.messages);
                    let _ = sync::apply_sync(&self.cache, &page);
                    if let Some(cursor) = page.cursor.clone() {
                        self.cursor = Some(cursor.clone());
                        let _ = self.cache.set_cursor(&cursor);
                    }
                    if let Some(whatsapp) = page.whatsapp.clone() {
                        self.adopt_whatsapp_status(&whatsapp);
                    }
                    // The server filters overlaps, but an older/misbehaving
                    // server could send an id that is also in `chats`: keep
                    // any chat the same sync upserts.
                    let synced_ids: HashSet<&str> =
                        page.chats.iter().map(|chat| chat.id.as_str()).collect();
                    let deleted_ids: Vec<String> = page
                        .deleted_chat_ids
                        .iter()
                        .filter(|id| !synced_ids.contains(id.as_str()))
                        .cloned()
                        .collect();
                    for deleted in &deleted_ids {
                        self.forget_chat_locally(deleted);
                    }
                    let selected_deleted = self
                        .selected_chat
                        .as_ref()
                        .is_some_and(|id| deleted_ids.contains(id));
                    self.reload_accounts();
                    self.reload_chats();
                    let select_task = if selected_deleted {
                        self.selected_chat = None;
                        self.messages.clear();
                        if let Some(first) = self.filtered_chats().first() {
                            let id = first.chat.id.clone();
                            self.select_chat(id)
                        } else {
                            Task::none()
                        }
                    } else {
                        self.reload_selected_messages();
                        self.schedule_reply_context()
                    };
                    self.sync_state = SyncState::Live;
                    self.refresh_outbox_status();
                    let media = self.ensure_media(MediaRefreshReason::Automatic);
                    if page.has_more {
                        if let Some(api) = self.api.clone() {
                            let since = self.cursor.clone();
                            let more = Task::perform(
                                async move {
                                    api.sync(since.as_deref())
                                        .await
                                        .map_err(|error| error.user_message())
                                },
                                Message::SyncDone,
                            );
                            return Task::batch([select_task, media, more]);
                        }
                    }
                    let retry = self.maybe_auto_retry();
                    Task::batch([select_task, media, retry])
                }
                Err(error) => {
                    self.sync_state = SyncState::Offline;
                    self.report_error(error);
                    Task::none()
                }
            },
            Message::SelectChat(chat_id) => self.select_chat(chat_id),
            Message::ChatInfoLoaded { chat_id, result } => {
                let mut follow_up = Task::none();
                match result {
                    Ok(chat) => {
                        let _ = self.cache.upsert_chat(&chat);
                        self.reload_chats();
                        if self.selected_chat.as_deref() == Some(chat_id.as_str()) {
                            self.labels_input = self
                                .chat_meta
                                .get(&chat_id)
                                .map(|meta| meta.labels.join(", "))
                                .unwrap_or_default();
                            self.reload_selected_messages();
                            follow_up = self.schedule_reply_context();
                        }
                    }
                    Err(error) => {
                        if self.selected_chat.as_deref() == Some(chat_id.as_str()) {
                            self.toast(error, ToastTone::Error);
                        }
                    }
                }
                follow_up
            }
            Message::MessagesDone {
                chat_id,
                older,
                result,
            } => {
                if self.selected_chat.as_deref() != Some(chat_id.as_str()) {
                    return Task::none();
                }
                self.loading_messages = false;
                match result {
                    Ok(page) => {
                        self.heal_media_from_canonical(&page.messages);
                        let _ = self.cache.upsert_messages(&page.messages);
                        let _ = older;
                        self.has_more = page.has_more;
                        self.requeue_cached_failed_outbox();
                        self.reload_selected_messages();
                        let task = self.ensure_media(MediaRefreshReason::Automatic);
                        let read = self.mark_read_if_needed();
                        let replies = self.schedule_reply_context();
                        let retry = self.maybe_auto_retry();
                        return Task::batch([task, read, replies, retry]);
                    }
                    Err(error) => {
                        self.report_error(error);
                    }
                }
                Task::none()
            }
            Message::LoadOlder => {
                let (Some(chat_id), Some(api), true) = (
                    self.selected_chat.clone(),
                    self.api.clone(),
                    self.has_more && !self.loading_messages,
                ) else {
                    return Task::none();
                };
                let before = self
                    .messages
                    .iter()
                    .find(|message| !sync::is_optimistic(message))
                    .map(|message| message.id.clone());
                let Some(before) = before else {
                    return Task::none();
                };
                self.loading_messages = true;
                let requested_chat = chat_id.clone();
                Task::perform(
                    async move {
                        api.messages(&chat_id, Some(&before), 50, false)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::MessagesDone {
                        chat_id: requested_chat,
                        older: true,
                        result,
                    },
                )
            }
            Message::SearchChanged(value) => {
                self.search = value;
                self.search_focused = true;
                self.search_results = if self.search.trim().is_empty() {
                    Vec::new()
                } else {
                    self.cache
                        .search_messages(&self.search, 40)
                        .unwrap_or_default()
                };
                Task::none()
            }
            Message::OpenNewChat => self.open_new_chat(),
            Message::NewChatQueryChanged(value) => self.new_chat_query_changed(value),
            Message::NewChatDebounced { token } => self.new_chat_debounced(token),
            Message::NewChatSearchDone { token, result } => {
                self.new_chat_search_done(token, result)
            }
            Message::NewChatRetry => self.new_chat_retry(),
            Message::NewChatActivate { key, contact } => self.new_chat_activate(key, contact),
            Message::NewChatStartLocal { key, username } => {
                self.new_chat_start_local(key, username)
            }
            Message::NewChatRowDone { epoch, key, result } => {
                self.new_chat_row_done(epoch, key, result)
            }
            Message::SetFilter(filter) => {
                self.filter = filter;
                Task::none()
            }
            /* ------------------------------------------------------------- */
            /* Composer                                                      */
            /* ------------------------------------------------------------- */
            Message::ComposerAction(action) => {
                self.composer.perform(action);
                self.search_focused = false;
                self.last_composer_at = Some(Instant::now());
                let text = self.composer.text();
                self.prune_pending_mentions(&text);
                if let Some(chat_id) = self.selected_chat.clone() {
                    let _ = self.cache.set_draft(&chat_id, &text);
                }
                self.typing_task()
            }
            Message::Send => self.send_current(),
            Message::ToggleMentionPicker => {
                if self.mention_picker_open {
                    self.mention_picker_open = false;
                    return Task::none();
                }
                let Some(chat_id) = self.selected_chat.clone() else {
                    return Task::none();
                };
                if !self.selected_capabilities().mentions {
                    self.toast("This source does not support mentions.", ToastTone::Info);
                    return Task::none();
                }
                self.mention_picker_open = true;
                if self.participants_chat.as_deref() == Some(chat_id.as_str())
                    && !self.participants.is_empty()
                {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.participants_loading = true;
                self.participants_chat = Some(chat_id.clone());
                let call_chat = chat_id.clone();
                Task::perform(
                    async move {
                        api.chat_participants(&call_chat)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::ParticipantsLoaded { chat_id, result },
                )
            }
            Message::ParticipantsLoaded { chat_id, result } => {
                if self.selected_chat.as_deref() == Some(chat_id.as_str()) {
                    self.participants_loading = false;
                    match result {
                        Ok(participants) => self.participants = participants,
                        Err(error) => self.toast(error, ToastTone::Error),
                    }
                }
                Task::none()
            }
            Message::InsertMention { participant } => {
                let Some(name) = participant.mention_name() else {
                    return Task::none();
                };
                let current = self.composer.text();
                let next = if current.chars().last().is_none_or(char::is_whitespace) {
                    format!("{current}@{name} ")
                } else {
                    format!("{current} @{name} ")
                };
                self.composer = text_editor::Content::with_text(&next);
                if !self
                    .pending_mentions
                    .iter()
                    .any(|existing| existing.id == participant.id)
                {
                    self.pending_mentions.push(participant);
                }
                self.mention_picker_open = false;
                self.last_composer_at = Some(Instant::now());
                if let Some(chat_id) = self.selected_chat.clone() {
                    let _ = self.cache.set_draft(&chat_id, &next);
                }
                self.typing_task()
            }
            Message::InsertMentionAll => {
                let current = self.composer.text();
                let next = if current.chars().last().is_none_or(char::is_whitespace) {
                    format!("{current}@all ")
                } else {
                    format!("{current} @all ")
                };
                self.composer = text_editor::Content::with_text(&next);
                self.pending_mention_all = true;
                self.mention_picker_open = false;
                self.last_composer_at = Some(Instant::now());
                if let Some(chat_id) = self.selected_chat.clone() {
                    let _ = self.cache.set_draft(&chat_id, &next);
                }
                self.typing_task()
            }
            Message::SendDone { local_id, result } => {
                self.send_in_flight = false;
                let was_auto = self.outbox_retrying;
                self.outbox_retrying = false;
                match result {
                    Ok(message) => {
                        let message = outbox::accepted_server_message(message);
                        let decision = outbox::decide_send_response(&message);
                        let detail = message.safe_send_error_detail();
                        if let Err(error) =
                            sync::reconcile_optimistic(&self.cache, &local_id, &message)
                        {
                            self.persist_error("Could not persist the sent message", error);
                        }
                        self.failed_retry_errors.remove(&local_id);
                        self.outbox_attempts.remove(&local_id);
                        self.outbox_retry_after.remove(&local_id);
                        let mut requeued = false;
                        match decision.action {
                            outbox::SendResponseAction::Reconcile
                            | outbox::SendResponseAction::Fail => {
                                self.outbox_attempts.remove(&message.id);
                                self.outbox_retry_after.remove(&message.id);
                            }
                            outbox::SendResponseAction::Retry
                            | outbox::SendResponseAction::Uncertain => {
                                if let Err(persist) = sync::mark_outbox_queued(
                                    &self.cache,
                                    &message.id,
                                    &decision.code,
                                ) {
                                    self.persist_error(
                                        "Could not persist the queued message",
                                        persist,
                                    );
                                }
                                let attempts = self.next_outbox_attempt(&message.id);
                                self.outbox_retry_after.insert(
                                    message.id.clone(),
                                    Instant::now() + outbox::retry_backoff(attempts),
                                );
                                requeued = true;
                            }
                            outbox::SendResponseAction::Pause => {
                                self.outbox_retry_after.remove(&message.id);
                                if let Err(persist) = sync::mark_outbox_paused(
                                    &self.cache,
                                    &message.id,
                                    &decision.code,
                                ) {
                                    self.persist_error(
                                        "Could not persist the paused message",
                                        persist,
                                    );
                                }
                            }
                        }
                        self.reload_selected_messages();
                        self.reload_chats();
                        self.typing_sent_at = None;
                        let media_task = self.ensure_media(MediaRefreshReason::Automatic);
                        match decision.action {
                            outbox::SendResponseAction::Fail => {
                                if let Some(detail) = detail {
                                    self.report_error(format!(
                                        "{detail} Retry it from the conversation."
                                    ));
                                }
                            }
                            outbox::SendResponseAction::Pause => {
                                if let Some(detail) = detail {
                                    self.report_error(detail);
                                }
                            }
                            _ if requeued && !was_auto => {
                                self.toast(
                                    "Message queued; it will retry automatically.",
                                    ToastTone::Info,
                                );
                            }
                            _ => {}
                        }
                        self.refresh_outbox_status();
                        let follow_up = self.maybe_auto_retry();
                        Task::batch([media_task, follow_up])
                    }
                    Err(error) => {
                        if private_reply::send_unsupported_code(&error.code) {
                            if let Some(task) = self.convert_private_reply_fallback(&local_id) {
                                return task;
                            }
                        }
                        match error.kind {
                            kind if kind.is_retryable() => {
                                if let Err(persist) =
                                    sync::mark_outbox_queued(&self.cache, &local_id, &error.code)
                                {
                                    self.persist_error(
                                        "Could not persist the queued message",
                                        persist,
                                    );
                                }
                                let attempts = self.next_outbox_attempt(&local_id);
                                self.outbox_retry_after.insert(
                                    local_id.clone(),
                                    Instant::now() + outbox::retry_backoff(attempts),
                                );
                                self.reload_selected_messages();
                                self.reload_chats();
                                if !was_auto {
                                    self.toast(
                                        "No connection. Message queued; it will send when online.",
                                        ToastTone::Info,
                                    );
                                }
                            }
                            kind if kind.is_paused() => {
                                self.outbox_retry_after.remove(&local_id);
                                if let Err(persist) =
                                    sync::mark_outbox_paused(&self.cache, &local_id, &error.code)
                                {
                                    self.persist_error(
                                        "Could not persist the paused message",
                                        persist,
                                    );
                                }
                                self.reload_selected_messages();
                                self.reload_chats();
                                self.report_error(error.message);
                            }
                            _ => {
                                if let Err(persist) =
                                    sync::mark_outbox_failed(&self.cache, &local_id, &error.code)
                                {
                                    self.persist_error(
                                        "Could not persist the failed message",
                                        persist,
                                    );
                                }
                                self.outbox_attempts.remove(&local_id);
                                self.outbox_retry_after.remove(&local_id);
                                self.failed_retry_errors.remove(&local_id);
                                self.reload_selected_messages();
                                self.reload_chats();
                                self.report_error(format!(
                                    "{} Retry it from the conversation.",
                                    error.message
                                ));
                            }
                        }
                        self.refresh_outbox_status();
                        self.maybe_auto_retry()
                    }
                }
            }
            Message::RetrySend(message_id) => self.retry_failed(&message_id),
            Message::DeleteFailed(message_id) => self.delete_failed(&message_id),
            Message::Reply(message_id) => {
                if let Some(message) =
                    self.cache
                        .get_message(&message_id)
                        .ok()
                        .flatten()
                        .or_else(|| {
                            self.messages
                                .iter()
                                .find(|message| message.id == message_id)
                                .cloned()
                        })
                {
                    if !sync::is_optimistic(&message) && message.kind != "system" {
                        self.reply_to = Some(message);
                        self.pending_private_reply = None;
                        self.editing = None;
                        self.search_focused = false;
                    }
                }
                Task::none()
            }
            Message::ReplyPrivately(message_id) => {
                if self.private_reply_opening.is_some() {
                    return Task::none();
                }
                let Some(message) =
                    self.cache
                        .get_message(&message_id)
                        .ok()
                        .flatten()
                        .or_else(|| {
                            self.messages
                                .iter()
                                .find(|message| message.id == message_id)
                                .cloned()
                        })
                else {
                    self.toast("That message is no longer available.", ToastTone::Info);
                    return Task::none();
                };
                let Some(chat) = self
                    .chats
                    .iter()
                    .find(|entry| entry.chat.id == message.chat_id)
                    .map(|entry| entry.chat.clone())
                    .or_else(|| self.cache.get_chat(&message.chat_id).ok().flatten())
                else {
                    self.toast("That group is no longer available.", ToastTone::Info);
                    return Task::none();
                };
                let caps = self.capabilities_for_chat(&chat);
                let me = self.user.as_ref().map(|user| user.id.as_str());
                if let Some(reason) = private_reply::private_reply_unavailable_reason(
                    &caps,
                    &chat.kind,
                    &chat.source,
                    &message,
                    me,
                ) {
                    let _ = reason;
                    self.toast(
                        "Private replies aren't available for this message.",
                        ToastTone::Info,
                    );
                    return Task::none();
                }
                let sender_context = ppipac_desktop_core::sender::SenderContext {
                    chat_title: &chat.title,
                    direct: chat.kind == "direct",
                    participants: &self.participants,
                    contacts: &self.contacts,
                };
                let sender_name =
                    ppipac_desktop_core::sender::message_sender_label(&message, &sender_context);
                let Some(draft) =
                    private_reply::PrivateReplyDraft::from_message(&message, &chat, sender_name)
                else {
                    self.toast(
                        "Private replies aren't available for this message.",
                        ToastTone::Info,
                    );
                    return Task::none();
                };
                let Some(api) = self.api.clone() else {
                    self.toast(
                        "Connect to the server to start a private chat.",
                        ToastTone::Error,
                    );
                    return Task::none();
                };
                self.private_reply_epoch = self.private_reply_epoch.wrapping_add(1);
                let token = self.private_reply_epoch;
                self.private_reply_opening = Some(draft.source_message_id.clone());
                let source_message_id = draft.source_message_id.clone();
                Task::perform(
                    async move { api.open_direct_chat_from_message(&source_message_id).await },
                    move |result| Message::PrivateReplyOpened {
                        token,
                        draft: draft.clone(),
                        result,
                    },
                )
            }
            Message::PrivateReplyOpened {
                token,
                draft,
                result,
            } => {
                if token != self.private_reply_epoch || self.screen != Screen::Workspace {
                    return Task::none();
                }
                self.private_reply_opening = None;
                match result {
                    Ok(chat) => {
                        let _ = self.cache.upsert_chat(&chat);
                        self.reload_chats();
                        let open = self.open_chat_from_new_chat(chat.id.clone());
                        self.reply_to = None;
                        self.pending_private_reply = Some(draft);
                        self.editing = None;
                        open
                    }
                    Err(error) => {
                        self.toast(private_reply::open_error_copy(&error), ToastTone::Error);
                        Task::none()
                    }
                }
            }
            Message::CancelPrivateReply => {
                self.pending_private_reply = None;
                self.private_reply_opening = None;
                self.private_reply_epoch = self.private_reply_epoch.wrapping_add(1);
                Task::none()
            }
            Message::JumpToPrivateReplySource {
                chat_id,
                message_id,
            } => {
                let chat_known = self.chats.iter().any(|entry| entry.chat.id == chat_id)
                    || self.cache.get_chat(&chat_id).ok().flatten().is_some();
                if !chat_known {
                    self.toast("That group chat is no longer available.", ToastTone::Info);
                    return Task::none();
                }
                let mut tasks = Vec::new();
                let already_selected = self.selected_chat.as_deref() == Some(chat_id.as_str());
                if !already_selected {
                    tasks.push(self.select_chat(chat_id.clone()));
                }
                self.workspace_view = WorkspaceView::Conversation;
                self.highlight_message_id = Some(message_id.clone());
                self.highlight_until = Some(Instant::now() + Duration::from_millis(3200));
                let mut loaded = self.messages.iter().any(|message| message.id == message_id);
                if !loaded {
                    if let Ok(Some(cached)) = self.cache.get_message(&message_id) {
                        if cached.chat_id == chat_id {
                            self.reload_selected_messages();
                            loaded = self.messages.iter().any(|message| message.id == message_id);
                        }
                    }
                }
                if !loaded {
                    if let Some(api) = self.api.clone() {
                        let requested_chat = chat_id.clone();
                        let requested_message = message_id.clone();
                        let source_id = requested_message.clone();
                        tasks.push(Task::perform(
                            async move {
                                api.message_context(&source_id, 25, 25)
                                    .await
                                    .map_err(|error| error.user_message())
                            },
                            move |result| Message::PrivateReplySourceLoaded {
                                chat_id: requested_chat.clone(),
                                message_id: requested_message.clone(),
                                result,
                            },
                        ));
                    } else {
                        self.highlight_message_id = None;
                        self.highlight_until = None;
                        self.toast(
                            "The original message isn't available in this chat.",
                            ToastTone::Info,
                        );
                    }
                }
                Task::batch(tasks)
            }
            Message::PrivateReplySourceLoaded {
                chat_id,
                message_id,
                result,
            } => {
                if self.selected_chat.as_deref() != Some(chat_id.as_str())
                    || self.highlight_message_id.as_deref() != Some(message_id.as_str())
                {
                    return Task::none();
                }
                match result {
                    Ok(context) => {
                        let _ = self.cache.upsert_message(&context.message);
                        let _ = self.cache.upsert_messages(&context.before);
                        let _ = self.cache.upsert_messages(&context.after);
                        self.reload_selected_messages();
                        if !self.messages.iter().any(|message| message.id == message_id) {
                            self.highlight_message_id = None;
                            self.highlight_until = None;
                            self.toast(
                                "The original message isn't available in this chat.",
                                ToastTone::Info,
                            );
                        }
                    }
                    Err(_) => {
                        self.highlight_message_id = None;
                        self.highlight_until = None;
                        self.toast(
                            "The original message isn't available in this chat.",
                            ToastTone::Info,
                        );
                    }
                }
                Task::none()
            }
            Message::CancelReply => {
                self.reply_to = None;
                Task::none()
            }
            Message::Edit(message_id) => {
                if let Some(message) = self
                    .messages
                    .iter()
                    .find(|message| message.id == message_id)
                    .cloned()
                {
                    if message.is_outgoing() && !message.deleted {
                        self.composer =
                            text_editor::Content::with_text(message.text.as_deref().unwrap_or(""));
                        self.editing = Some(message);
                        self.reply_to = None;
                        self.view_once = false;
                    }
                }
                Task::none()
            }
            Message::CancelEdit => {
                self.editing = None;
                self.composer = text_editor::Content::new();
                Task::none()
            }
            Message::SubmitEdit => self.submit_edit(),
            Message::EditDone { message_id, result } => match result {
                Ok(message) => {
                    let _ = self.cache.upsert_message(&message);
                    self.reload_selected_messages();
                    self.reload_chats();
                    self.editing = None;
                    self.composer = text_editor::Content::new();
                    let _ = message_id;
                    self.toast("Message edited.", ToastTone::Success);
                    Task::none()
                }
                Err(error) => {
                    self.report_error(error);
                    self.editing = None;
                    Task::none()
                }
            },
            Message::ToggleViewOnce => {
                if self.pending_attachment.is_none() && self.uploading.is_none() {
                    self.view_once = false;
                    self.toast("Attach media before choosing view once.", ToastTone::Info);
                } else {
                    self.view_once = !self.view_once;
                }
                Task::none()
            }
            Message::AttachmentPathChanged(value) => {
                self.attach_path = value;
                Task::none()
            }
            Message::ToggleAttach => {
                self.attach_open = !self.attach_open;
                Task::none()
            }
            Message::AddAttachment => {
                let path = PathBuf::from(self.attach_path.trim());
                if path.as_os_str().is_empty() {
                    return Task::none();
                }
                self.attach_open = false;
                self.load_attachment(path)
            }
            Message::FileDropped(path) => {
                if self.screen == Screen::Workspace {
                    self.load_attachment(path)
                } else {
                    Task::none()
                }
            }
            Message::AttachmentLoaded(result) => match result {
                Ok(attachment) => self.upload_attachment(attachment),
                Err(error) => {
                    self.toast(error, ToastTone::Error);
                    Task::none()
                }
            },
            Message::UploadProgress { epoch, progress } => {
                if epoch == self.upload_epoch {
                    if let Some((_, current)) = &mut self.uploading {
                        *current = progress;
                    }
                }
                Task::none()
            }
            Message::UploadDone { epoch, result } => {
                if epoch != self.upload_epoch {
                    return Task::none();
                }
                self.uploading = None;
                match result {
                    Ok(response) => {
                        self.pending_attachment = Some(response.media);
                        self.toast("File ready. Send it with a message.", ToastTone::Success);
                    }
                    Err(error) => {
                        self.pending_attachment = None;
                        self.toast(format!("Upload failed. {error}"), ToastTone::Error);
                    }
                }
                Task::none()
            }
            Message::ClearAttachment => {
                self.pending_attachment = None;
                self.uploading = None;
                self.view_once = false;
                Task::none()
            }
            /* ------------------------------------------------------------- */
            /* Media                                                         */
            /* ------------------------------------------------------------- */
            Message::MediaThumb { id, result } => {
                match result {
                    Ok(Some(bytes)) => {
                        let handle = image::Handle::from_bytes(bytes);
                        match self.media.get(&id) {
                            Some(MediaState::Ready(_)) => {}
                            _ => {
                                self.media.insert(id, MediaState::Thumb(handle));
                            }
                        }
                    }
                    Ok(None) => {}
                    Err(error) => {
                        if let Some(MediaState::Loading) = self.media.get(&id) {
                            let _ = error;
                        }
                    }
                }
                Task::none()
            }
            Message::MediaFull { id, result } => {
                match result {
                    Ok(bytes) => {
                        let handle = image::Handle::from_bytes(bytes);
                        self.media_retry.remove(&id);
                        self.media.insert(id, MediaState::Ready(handle));
                    }
                    Err(error) => {
                        let gone = error.to_lowercase().contains("gone")
                            || error.contains("already opened");
                        if gone {
                            self.media_retry.remove(&id);
                            self.media.insert(id, MediaState::Gone(error));
                        } else {
                            let retry = self.media_retry.entry(id.clone()).or_default();
                            retry.record_failure(Instant::now());
                            self.media.insert(id, MediaState::Failed(error));
                        }
                    }
                }
                Task::none()
            }
            Message::OpenOnce {
                message_id,
                media_id,
            } => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.view_once_open.insert(message_id.clone());
                self.media_retry.remove(&media_id);
                self.media.insert(media_id.clone(), MediaState::Loading);
                let message = message_id.clone();
                let media = media_id.clone();
                Task::perform(
                    async move {
                        // The media endpoint marks incoming view-once content
                        // as viewed when it serves it. Recording the view first
                        // would make the endpoint return 410.
                        let bytes = api
                            .download_media(&media_id, false)
                            .await
                            .map_err(|error| error.user_message())?;
                        let _ = api.mark_viewed(&message_id).await;
                        Ok(bytes)
                    },
                    move |result| Message::OpenOnceDone {
                        message_id: message,
                        media_id: media,
                        result,
                    },
                )
            }
            Message::OpenOnceDone {
                message_id,
                media_id,
                result,
            } => {
                match result {
                    Ok(bytes) => {
                        let handle = image::Handle::from_bytes(bytes);
                        self.media_retry.remove(&media_id);
                        self.media
                            .insert(media_id.clone(), MediaState::Ready(handle));
                        if let Some(message) = self
                            .messages
                            .iter_mut()
                            .find(|message| message.id == message_id)
                        {
                            message.viewed_at =
                                Some(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
                            let _ = self.cache.upsert_message(message);
                        }
                        if let Some(message) = self.cache.get_message(&message_id).ok().flatten() {
                            let _ = self.cache.upsert_message(&message);
                        }
                        let now = Instant::now();
                        self.now = now;
                        let mut animation = Animation::new(0.0)
                            .easing(Easing::EaseOutCubic)
                            .duration(Duration::from_millis(300));
                        animation.go_mut(1.0, now);
                        self.view_once_reveal.insert(message_id, animation);
                    }
                    Err(error) => {
                        self.view_once_open.remove(&message_id);
                        self.view_once_opened.insert(message_id.clone());
                        self.media_retry.remove(&media_id);
                        self.media.insert(media_id, MediaState::Gone(error.clone()));
                        self.toast(error, ToastTone::Error);
                    }
                }
                Task::none()
            }
            Message::Noop => Task::none(),
            Message::CloseOnce(message_id) => {
                self.view_once_open.remove(&message_id);
                self.view_once_opened.insert(message_id);
                Task::none()
            }
            /* ------------------------------------------------------------- */
            /* Layout and settings                                           */
            /* ------------------------------------------------------------- */
            Message::ToggleDetails => {
                self.details_open = !self.details_open;
                let now = Instant::now();
                self.now = now;
                let target = if self.details_open { 1.0 } else { 0.0 };
                animate(&mut self.drawer, target, self.reduce_motion, now);
                Task::none()
            }
            Message::ToggleRail => {
                let current = self.rail.value();
                let target = if current > 0.5 { 0.0 } else { 1.0 };
                let now = Instant::now();
                self.now = now;
                animate(&mut self.rail, target, self.reduce_motion, now);
                Task::none()
            }
            Message::OpenSettings => {
                self.workspace_view = WorkspaceView::Settings;
                self.close_drawer();
                self.attach_open = false;
                self.refresh_preferences()
            }
            Message::OpenWhatsApp => {
                self.workspace_view = WorkspaceView::WhatsApp;
                self.close_drawer();
                self.attach_open = false;
                self.refresh_whatsapp_status()
            }
            Message::OpenConversation => {
                if self.workspace_view == WorkspaceView::NewChat {
                    self.cancel_new_chat_state();
                }
                self.workspace_view = WorkspaceView::Conversation;
                Task::none()
            }
            Message::OpenAccounts => {
                self.workspace_view = WorkspaceView::Accounts;
                self.close_drawer();
                self.attach_open = false;
                self.account_error = None;
                Task::batch([self.refresh_sources(), self.refresh_accounts()])
            }
            Message::SourcesDone(result) => {
                match result {
                    Ok(response) => {
                        let sources = response.into_sources();
                        if sources.is_empty() {
                            self.sources = default_sources();
                            self.sources_error = Some(
                                "The server listed no sources; showing built-in limits.".to_owned(),
                            );
                        } else {
                            self.sources = merge_sources(sources);
                            self.sources_error = None;
                        }
                    }
                    Err(error) => {
                        self.sources = default_sources();
                        self.sources_error =
                            Some(ppipac_desktop_core::sources::sources_error_note(&error));
                    }
                }
                Task::none()
            }
            Message::AccountsDone(result) => {
                match result {
                    Ok(response) => {
                        let _ = self.cache.replace_accounts(&response.accounts);
                        self.accounts = response.accounts;
                        if self.source_filter.as_ref().is_some_and(|source| {
                            !self.sources.iter().any(|info| &info.id == source)
                        }) {
                            self.source_filter = None;
                        }
                        if self.account_filter.as_ref().is_some_and(|id| {
                            !self.accounts.iter().any(|account| &account.id == id)
                        }) {
                            self.account_filter = None;
                        }
                    }
                    Err(error) => {
                        // Older servers do not have /accounts yet. Keep the
                        // cached list and do not turn that into a session error.
                        if !error.contains("no longer exists") {
                            self.report_error(error);
                        }
                    }
                }
                Task::none()
            }
            Message::BeginConnect(source) => {
                let fields = self.credential_fields(&source);
                let mode = default_sign_in_mode(&fields, &source);
                self.account_form = Some(AccountFormState::new(&source, mode));
                self.account_login = None;
                self.account_error = None;
                Task::none()
            }
            Message::CancelConnect => {
                self.account_form = None;
                self.account_error = None;
                Task::none()
            }
            Message::AccountNameChanged(value) => {
                if let Some(form) = &mut self.account_form {
                    form.display_name = value;
                }
                Task::none()
            }
            Message::AccountFieldChanged { name, value } => {
                if let Some(form) = &mut self.account_form {
                    form.values.insert(name, value);
                }
                Task::none()
            }
            Message::AccountModeChanged(mode) => {
                if let Some(form) = &mut self.account_form {
                    form.mode = mode;
                }
                self.account_error = None;
                Task::none()
            }
            Message::SubmitAccount => self.submit_account(),
            Message::AccountCreated(result) => match result {
                Ok(account) => {
                    let _ = self.cache.upsert_account(&account);
                    self.accounts.retain(|existing| existing.id != account.id);
                    self.accounts.push(account.clone());
                    let waiting_for_browser = self.account_form.as_ref().is_some_and(|form| {
                        supports_browser_login(&form.source)
                            && form
                                .values
                                .get("cookies")
                                .map_or(true, |value| value.trim().is_empty())
                    });
                    self.account_form = None;
                    self.account_error = None;
                    // Interactive sources need one more step before the bridge
                    // can connect; Snapchat waits for its browser sign-in
                    // unless cookies were already pasted in the form.
                    if waiting_for_browser
                        || (supports_interactive_login(&account.source)
                            && !supports_browser_login(&account.source)
                            && account.is_busy())
                    {
                        self.account_login = Some(AccountLoginState::new(&account));
                    } else {
                        self.toast(
                            format!(
                                "{} account created. The bridge is connecting.",
                                source_label(&account.source)
                            ),
                            ToastTone::Success,
                        );
                    }
                    self.refresh_accounts()
                }
                Err(error) => {
                    self.account_error = Some(error);
                    Task::none()
                }
            },
            Message::StartQrLogin => self.start_qr_login(),
            Message::QrLoginStarted(result) => match result {
                Ok((account, start)) => {
                    let _ = self.cache.upsert_account(&account);
                    self.accounts.retain(|existing| existing.id != account.id);
                    self.accounts.push(account.clone());
                    self.account_form = None;
                    self.account_error = None;
                    let mut login = AccountLoginState::new(&account);
                    let qr = start
                        .qr
                        .as_deref()
                        .and_then(|payload| LoginQrState::new(payload, start.expires_in));
                    match qr {
                        Some(qr) => {
                            login.qr = Some(qr);
                            self.account_login = Some(login);
                            return self.schedule_qr_poll();
                        }
                        None => {
                            login.phase = LoginPhase::Error;
                            login.error =
                                Some("The server did not return a QR code. Try again.".to_owned());
                            self.account_login = Some(login);
                        }
                    }
                    self.refresh_accounts()
                }
                Err(error) => {
                    self.account_error = Some(error);
                    Task::none()
                }
            },
            Message::QrRefresh => {
                let Some(login) = &mut self.account_login else {
                    return Task::none();
                };
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                let account_id = login.account_id.clone();
                login.error = None;
                login.phase = LoginPhase::Start;
                Task::perform(
                    async move {
                        api.start_login_qr(&account_id)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    Message::QrRefreshed,
                )
            }
            Message::QrRefreshed(result) => {
                let Some(login) = &mut self.account_login else {
                    return Task::none();
                };
                match result {
                    Ok(start) => {
                        login.qr = start
                            .qr
                            .as_deref()
                            .and_then(|payload| LoginQrState::new(payload, start.expires_in));
                        if login.qr.is_none() {
                            login.phase = LoginPhase::Error;
                            login.error =
                                Some("The server did not return a QR code. Try again.".to_owned());
                            return Task::none();
                        }
                        login.phase = LoginPhase::Start;
                        self.schedule_qr_poll()
                    }
                    Err(error) => {
                        login.phase = LoginPhase::Error;
                        login.error = Some(error);
                        Task::none()
                    }
                }
            }
            Message::QrPoll => {
                let Some(login) = &self.account_login else {
                    return Task::none();
                };
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                let account_id = login.account_id.clone();
                Task::perform(
                    async move {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        api.login_qr_status(&account_id)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    Message::QrPolled,
                )
            }
            Message::QrPolled(result) => match result {
                Ok(status) => {
                    let source = self
                        .account_login
                        .as_ref()
                        .map(|login| login.source.clone())
                        .unwrap_or_default();
                    let Some(login) = &mut self.account_login else {
                        return Task::none();
                    };
                    let phase = LoginQrPhase::from_state(&status.state);
                    let detail = status.detail.filter(|detail| !detail.trim().is_empty());
                    if let Some(qr) = &mut login.qr {
                        qr.phase = phase;
                        qr.detail = detail.clone();
                    }
                    login.phase = match phase {
                        LoginQrPhase::Connected => LoginPhase::Connected,
                        LoginQrPhase::Expired | LoginQrPhase::Error => LoginPhase::Error,
                        LoginQrPhase::Pending => LoginPhase::Start,
                    };
                    login.error = match phase {
                        LoginQrPhase::Expired => Some(
                            detail.unwrap_or_else(|| "The code expired. Get a new one.".to_owned()),
                        ),
                        LoginQrPhase::Error => {
                            Some(detail.unwrap_or_else(|| "The QR sign-in failed.".to_owned()))
                        }
                        _ => None,
                    };
                    if phase == LoginQrPhase::Connected {
                        self.account_login = None;
                        self.toast(
                            format!("{} connected.", source_label(&source)),
                            ToastTone::Success,
                        );
                        return self.refresh_accounts();
                    }
                    if phase.keeps_polling() {
                        return self.schedule_qr_poll();
                    }
                    Task::none()
                }
                Err(error) => {
                    if let Some(login) = &mut self.account_login {
                        login.phase = LoginPhase::Error;
                        login.error = Some(error);
                    }
                    Task::none()
                }
            },
            Message::StartLogin => self.start_account_login(),
            Message::LoginStarted(result) | Message::LoginVerified(result) => match result {
                Ok(result) => {
                    let Some(login) = &mut self.account_login else {
                        return Task::none();
                    };
                    login.apply_result(result);
                    if login.phase == LoginPhase::Connected {
                        let name = login.display_name.clone();
                        self.account_login = None;
                        self.toast(format!("{name} connected."), ToastTone::Success);
                        return self.refresh_accounts();
                    }
                    Task::none()
                }
                Err(error) => {
                    if let Some(login) = &mut self.account_login {
                        login.busy = false;
                        login.error = Some(error);
                    }
                    Task::none()
                }
            },
            Message::LoginCodeChanged(value) => {
                if let Some(login) = &mut self.account_login {
                    login.code = value;
                }
                Task::none()
            }
            Message::LoginPasswordChanged(value) => {
                if let Some(login) = &mut self.account_login {
                    login.password = value;
                }
                Task::none()
            }
            Message::LoginCookiesChanged(value) => {
                if let Some(login) = &mut self.account_login {
                    login.cookies = value;
                }
                Task::none()
            }
            Message::OpenLoginUrl(url) => {
                if let Err(error) = open_login_url(&url) {
                    self.toast(error, ToastTone::Error);
                }
                Task::none()
            }
            Message::SubmitLoginVerify => self.verify_account_login(),
            Message::CancelLogin => {
                self.account_login = None;
                self.account_error = None;
                self.toast(
                    "Account saved. Sign-in was not finished; connect again when you are ready.",
                    ToastTone::Info,
                );
                self.refresh_accounts()
            }
            Message::AccountAction { account_id, action } => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.accounts_busy.insert(account_id.clone());
                let task_id = account_id.clone();
                Task::perform(
                    async move {
                        match action {
                            AccountAction::Start => api.start_account(&account_id).await,
                            AccountAction::Stop => api.stop_account(&account_id).await,
                            AccountAction::Logout => api.logout_account(&account_id).await,
                        }
                        .map_err(|error| error.user_message())?;
                        api.accounts().await.map_err(|error| error.user_message())
                    },
                    move |result| Message::AccountActionDone {
                        account_id: task_id,
                        action,
                        result,
                    },
                )
            }
            Message::AccountActionDone {
                account_id,
                action,
                result,
            } => {
                self.accounts_busy.remove(&account_id);
                match result {
                    Ok(response) => {
                        let _ = self.cache.replace_accounts(&response.accounts);
                        self.accounts = response.accounts;
                        let verb = match action {
                            AccountAction::Start => "started",
                            AccountAction::Stop => "stopped",
                            AccountAction::Logout => "logged out",
                        };
                        self.toast(format!("Account {verb}."), ToastTone::Info);
                    }
                    Err(error) => self.report_error(error),
                }
                Task::none()
            }
            Message::RequestAccountDelete(account_id) => {
                if let Some(account) = self.accounts.iter().find(|a| a.id == account_id) {
                    self.confirm = Some(Confirm::AccountDelete {
                        account_id,
                        display_name: account.display_name.clone(),
                    });
                }
                Task::none()
            }
            Message::RequestAccountLogout(account_id) => {
                if let Some(account) = self.accounts.iter().find(|a| a.id == account_id) {
                    self.confirm = Some(Confirm::AccountLogout {
                        account_id,
                        display_name: account.display_name.clone(),
                    });
                }
                Task::none()
            }
            Message::DeleteAccount(account_id) => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.confirm = None;
                self.accounts_busy.insert(account_id.clone());
                Task::perform(
                    async move {
                        api.delete_account(&account_id)
                            .await
                            .map_err(|error| error.user_message())?;
                        api.accounts().await.map_err(|error| error.user_message())
                    },
                    Message::AccountDeleted,
                )
            }
            Message::AccountDeleted(result) => {
                match result {
                    Ok(response) => {
                        let _ = self.cache.replace_accounts(&response.accounts);
                        self.accounts = response.accounts;
                        self.accounts_busy.clear();
                        self.toast("Account deleted and credentials removed.", ToastTone::Info);
                    }
                    Err(error) => {
                        self.accounts_busy.clear();
                        self.report_error(error);
                    }
                }
                Task::none()
            }
            Message::BeginRenameAccount(account_id) => {
                if let Some(account) = self.accounts.iter().find(|a| a.id == account_id) {
                    self.rename_account = Some((account_id, account.display_name.clone()));
                }
                Task::none()
            }
            Message::AccountRenameChanged(value) => {
                if let Some((_, name)) = &mut self.rename_account {
                    *name = value;
                }
                Task::none()
            }
            Message::SubmitAccountRename => {
                let Some((account_id, name)) = self.rename_account.clone() else {
                    return Task::none();
                };
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                let Ok(name) = validate_display_name(&name) else {
                    self.account_error =
                        Some("Give this account a name you will recognise.".to_owned());
                    return Task::none();
                };
                self.accounts_busy.insert(account_id.clone());
                Task::perform(
                    async move {
                        api.update_account(
                            &account_id,
                            &AccountUpdateRequest {
                                display_name: Some(name),
                            },
                        )
                        .await
                        .map_err(|error| error.user_message())
                    },
                    Message::AccountRenamed,
                )
            }
            Message::AccountRenamed(result) => {
                match result {
                    Ok(account) => {
                        self.accounts_busy.remove(&account.id);
                        let _ = self.cache.upsert_account(&account);
                        self.accounts.retain(|existing| existing.id != account.id);
                        self.accounts.push(account);
                        self.rename_account = None;
                        self.toast("Account renamed.", ToastTone::Success);
                    }
                    Err(error) => {
                        self.accounts_busy.clear();
                        self.account_error = Some(error);
                    }
                }
                Task::none()
            }
            Message::SetSourceFilter(source) => {
                self.source_filter = source;
                self.account_filter = None;
                self.filter = Filter::All;
                Task::none()
            }
            Message::SetAccountFilter(account_id) => {
                self.account_filter = account_id;
                Task::none()
            }
            Message::ViewAccountChats(account_id) => {
                let Some(account) = self.accounts.iter().find(|a| a.id == account_id).cloned()
                else {
                    return Task::none();
                };
                self.source_filter = Some(account.source.clone());
                self.account_filter = Some(account.id.clone());
                self.workspace_view = WorkspaceView::Conversation;
                let chat_id = self
                    .filtered_chats()
                    .first()
                    .map(|entry| entry.chat.id.clone());
                if let Some(chat_id) = chat_id {
                    return self.select_chat(chat_id);
                }
                self.toast(
                    "No chats from this account have synced yet.",
                    ToastTone::Info,
                );
                Task::none()
            }
            Message::ToggleChatMeta { chat_id, action } => match action {
                ChatMetaAction::Mute => self.toggle_chat_mute(chat_id),
                ChatMetaAction::Pin | ChatMetaAction::Archive => {
                    let mut meta = self.chat_meta_for(&chat_id);
                    match action {
                        ChatMetaAction::Pin => meta.pinned = !meta.pinned,
                        _ => meta.archived = !meta.archived,
                    }
                    let _ = self.cache.upsert_chat_meta(&meta);
                    self.chat_meta.insert(chat_id, meta);
                    self.reload_chats();
                    Task::none()
                }
            },
            Message::SetNotificationLevel { chat_id, level } => {
                self.set_notification_level(chat_id, level)
            }
            Message::ChatMuteDone {
                chat_id,
                requested,
                previous,
                result,
            } => {
                if self.mute_busy.as_deref() == Some(chat_id.as_str()) {
                    self.mute_busy = None;
                }
                // A late answer for a chat deleted/merged meanwhile must not
                // resurrect it in the cache or the list.
                let still_exists = self.chats.iter().any(|entry| entry.chat.id == chat_id)
                    || self.cache.get_chat(&chat_id).ok().flatten().is_some();
                if !still_exists {
                    self.mute_error = None;
                    self.mute_notice = None;
                    return Task::none();
                }
                match result {
                    Ok(response) => {
                        // The server answer is authoritative: keep the cache,
                        // the list row and the older local mirror in step.
                        let had_level = response.has_notification_level;
                        let _ = self.cache.upsert_chat(&response.chat);
                        self.reload_chats();
                        self.set_local_mute(&chat_id, response.chat.is_muted_now());
                        self.mute_error = None;
                        let mut notice = response
                            .mute_result
                            .as_ref()
                            .and_then(|result| result.notice(requested));
                        if notice.is_none()
                            && !had_level
                            && requested == NotificationLevel::Mentions
                        {
                            notice = Some(
                                "This server only supports mute on/off, so mentions-only wasn't applied."
                                    .to_owned(),
                            );
                        }
                        self.mute_notice = notice.clone();
                        let (text, tone) = if let Some(notice) = notice {
                            (notice, ToastTone::Info)
                        } else {
                            (
                                format!(
                                    "Notifications for this chat: {}.",
                                    response.chat.effective_level().label().to_lowercase()
                                ),
                                ToastTone::Success,
                            )
                        };
                        self.toast(text, tone);
                    }
                    Err(error) => {
                        // Restore only the notification fields, and only while
                        // the chat still holds this request's optimistic values:
                        // a newer realtime update wins.
                        let optimistic = optimistic_chat(&previous, requested);
                        let current = self
                            .chats
                            .iter()
                            .find(|entry| entry.chat.id == chat_id)
                            .map(|entry| entry.chat.clone())
                            .or_else(|| self.cache.get_chat(&chat_id).ok().flatten());
                        if let Some(current) = current {
                            if same_notification_fields(&current, &optimistic) {
                                let mut restored = current;
                                restored.notification_level = previous.notification_level;
                                restored.muted = previous.muted;
                                restored.muted_until = previous.muted_until.clone();
                                let _ = self.cache.upsert_chat(&restored);
                                self.reload_chats();
                                self.set_local_mute(&chat_id, restored.is_muted_now());
                            }
                        }
                        self.mute_notice = None;
                        if self.selected_chat.as_deref() == Some(chat_id.as_str()) {
                            self.mute_error = Some(error);
                        } else {
                            self.toast(error, ToastTone::Error);
                        }
                    }
                }
                Task::none()
            }
            Message::LabelsChanged(value) => {
                self.labels_input = value;
                Task::none()
            }
            Message::SaveLabels => {
                let Some(chat_id) = self.selected_chat.clone() else {
                    return Task::none();
                };
                let mut meta = self.chat_meta_for(&chat_id);
                meta.labels = self
                    .labels_input
                    .split(',')
                    .map(str::trim)
                    .filter(|label| !label.is_empty())
                    .map(str::to_owned)
                    .take(8)
                    .collect();
                let _ = self.cache.upsert_chat_meta(&meta);
                self.chat_meta.insert(chat_id, meta);
                self.reload_chats();
                self.toast("Labels saved locally.", ToastTone::Success);
                Task::none()
            }
            Message::ToggleStar(message_id) => {
                let Some(message) = self
                    .messages
                    .iter()
                    .find(|message| message.id == message_id)
                    .cloned()
                    .or_else(|| self.cache.get_message(&message_id).ok().flatten())
                else {
                    return Task::none();
                };
                let desired = !self.is_starred(&message);
                self.set_star(message, desired, false)
            }
            Message::OpenSaved => self.open_saved(),
            Message::SavedLoaded { append, result } => {
                if append {
                    self.saved_loading_more = false;
                } else {
                    self.saved_loading = false;
                }
                match result {
                    Ok(page) => {
                        self.saved_error = None;
                        for message in &page.messages {
                            let _ = self.cache.upsert_message(message);
                            if message.starred {
                                self.note_star(message);
                            }
                        }
                        if append {
                            merge_saved(&mut self.saved_messages, page.messages);
                        } else {
                            self.saved_messages = page.messages;
                        }
                        self.saved_next = page.next_offset.filter(|_| page.has_more);
                        Task::none()
                    }
                    Err(error) => {
                        if append {
                            self.report_error(format!(
                                "Could not load older saved messages. {error}"
                            ));
                        } else {
                            self.saved_error = Some(error);
                        }
                        Task::none()
                    }
                }
            }
            Message::LoadOlderSaved => {
                if self.saved_loading_more {
                    return Task::none();
                }
                let (Some(offset), Some(api)) = (self.saved_next, self.api.clone()) else {
                    return Task::none();
                };
                self.saved_loading_more = true;
                Task::perform(
                    async move {
                        api.saved_messages(SAVED_PAGE_SIZE, offset)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    |result| Message::SavedLoaded {
                        append: true,
                        result,
                    },
                )
            }
            Message::RemoveSaved(message_id) => {
                let Some(message) = self
                    .saved_messages
                    .iter()
                    .find(|message| message.id == message_id)
                    .cloned()
                    .or_else(|| self.cache.get_message(&message_id).ok().flatten())
                else {
                    return Task::none();
                };
                self.set_star(message, false, true)
            }
            Message::StarDone {
                message_id,
                previous,
                from_saved,
                result,
            } => {
                self.saved_removing = None;
                match result {
                    Ok(message) => {
                        let starred = message.starred;
                        let _ = self.cache.upsert_message(&message);
                        if starred {
                            self.note_star(&message);
                        } else {
                            self.note_unstar(&message_id);
                            remove_saved_row(
                                &mut self.saved_messages,
                                &mut self.saved_next,
                                &message_id,
                            );
                        }
                        if from_saved && !starred {
                            self.toast("Removed from saved.", ToastTone::Success);
                        }
                        Task::none()
                    }
                    Err(error) => {
                        if let Ok(Some(mut message)) = self.cache.get_message(&message_id) {
                            message.starred = previous;
                            let _ = self.cache.upsert_message(&message);
                        }
                        if previous {
                            if let Ok(Some(message)) = self.cache.get_message(&message_id) {
                                self.note_star(&message);
                            }
                        } else {
                            self.note_unstar(&message_id);
                        }
                        self.report_error(error);
                        Task::none()
                    }
                }
            }
            Message::TogglePinPicker(message_id) => {
                self.pin_picker = if self.pin_picker.as_deref() == Some(message_id.as_str()) {
                    None
                } else {
                    Some(message_id)
                };
                Task::none()
            }
            Message::PinMessage {
                message_id,
                duration_seconds,
            } => {
                if self.pin_busy.is_some() {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    self.pin_error = Some("Connect to the server to pin messages.".to_owned());
                    return Task::none();
                };
                let Some(chat_id) = self.selected_chat.clone() else {
                    return Task::none();
                };
                self.pin_busy = Some(message_id.clone());
                self.pin_picker = None;
                self.pin_error = None;
                let request_message = message_id.clone();
                let request_chat = chat_id.clone();
                Task::perform(
                    async move {
                        api.pin_message(&message_id, Some(duration_seconds))
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::PinDone {
                        chat_id: request_chat,
                        message_id: request_message,
                        result,
                    },
                )
            }
            Message::UnpinMessage(message_id) => {
                if self.pin_busy.is_some() {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    self.pin_error = Some("Connect to the server to unpin messages.".to_owned());
                    return Task::none();
                };
                let Some(chat_id) = self.selected_chat.clone() else {
                    return Task::none();
                };
                self.pin_busy = Some(message_id.clone());
                self.pin_picker = None;
                self.pin_error = None;
                let request_message = message_id.clone();
                let request_chat = chat_id.clone();
                Task::perform(
                    async move {
                        api.unpin_message(&message_id)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::PinDone {
                        chat_id: request_chat,
                        message_id: request_message,
                        result,
                    },
                )
            }
            Message::PinDone {
                chat_id,
                message_id,
                result,
            } => {
                let applies = pin_completion_applies(
                    self.selected_chat.as_deref(),
                    self.pin_busy.as_deref(),
                    &chat_id,
                    &message_id,
                );
                if self.pin_busy.as_deref() == Some(message_id.as_str()) {
                    self.pin_busy = None;
                }
                match result {
                    Ok(message) => {
                        let pinned = message.pinned_at.is_some();
                        let chat_id = message.chat_id.clone();
                        let _ = self.cache.upsert_message(&message);
                        if applies {
                            self.pin_error = None;
                            self.reload_selected_messages();
                            self.toast(
                                if pinned {
                                    "Pinned to chat."
                                } else {
                                    "Unpinned from chat."
                                },
                                ToastTone::Success,
                            );
                        }
                        let Some(api) = self.api.clone() else {
                            return Task::none();
                        };
                        let requested_chat = chat_id.clone();
                        Task::perform(
                            async move {
                                api.chat(&requested_chat)
                                    .await
                                    .map_err(|error| error.user_message())
                            },
                            |result| Message::PinnedChatRefreshed { result },
                        )
                    }
                    Err(error) => {
                        if applies {
                            self.pin_error = Some(error.clone());
                            self.report_error(error);
                        }
                        Task::none()
                    }
                }
            }
            Message::PinnedChatRefreshed { result } => {
                if let Ok(chat) = result {
                    let _ = self.cache.upsert_chat(&chat);
                    self.reload_chats();
                }
                Task::none()
            }
            Message::JumpToPinned(message_id) => {
                let Some(chat_id) = self.selected_chat.clone() else {
                    return Task::none();
                };
                self.pin_error = None;
                self.pin_picker = None;
                self.highlight_message_id = Some(message_id.clone());
                self.highlight_until = Some(Instant::now() + Duration::from_millis(3200));
                if self.messages.iter().any(|message| message.id == message_id) {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                let target = message_id.clone();
                let request_chat = chat_id.clone();
                Task::perform(
                    async move {
                        api.message_context(&target, 25, 25)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::PinnedContextLoaded {
                        chat_id: request_chat,
                        message_id,
                        result,
                    },
                )
            }
            Message::PinnedContextLoaded {
                chat_id,
                message_id,
                result,
            } => {
                if !pinned_jump_completion_applies(
                    self.selected_chat.as_deref(),
                    self.highlight_message_id.as_deref(),
                    &chat_id,
                    &message_id,
                ) {
                    return Task::none();
                }
                let mut follow_up = Task::none();
                match result {
                    Ok(context) => {
                        let _ = self.cache.upsert_message(&context.message);
                        let _ = self.cache.upsert_messages(&context.before);
                        let _ = self.cache.upsert_messages(&context.after);
                        self.reload_selected_messages();
                        follow_up = self.schedule_reply_context();
                        if !self.messages.iter().any(|message| message.id == message_id) {
                            self.pin_error = Some(
                                "This pinned message is not available in this conversation."
                                    .to_owned(),
                            );
                        }
                    }
                    Err(error) => {
                        self.pin_error = Some(error.clone());
                        self.report_error(error);
                    }
                }
                follow_up
            }
            Message::ReplyContextLoaded {
                chat_id,
                target_id,
                result,
            } => {
                if self.selected_chat.as_deref() == Some(chat_id.as_str()) {
                    if let Ok(context) = result {
                        if context.message.chat_id == chat_id && context.message.id == target_id {
                            self.reply_targets.insert(target_id, context.message);
                        }
                    }
                }
                Task::none()
            }
            Message::CyclePinned(delta) => {
                let count = self
                    .selected_chat()
                    .map(|chat| chat.active_pinned_messages(Utc::now()).len())
                    .unwrap_or(0);
                if count > 0 {
                    let current = self.pinned_index.min(count - 1);
                    self.pinned_index = cycle_pin_index(current, count, delta);
                }
                Task::none()
            }
            Message::ExportConversation => self.export_conversation(),
            Message::ExportDone(result) => {
                match result {
                    Ok(path) => self.toast(format!("Exported to {path}"), ToastTone::Success),
                    Err(error) => self.toast(error, ToastTone::Error),
                }
                Task::none()
            }
            Message::OpenThread(message_id) => {
                if self
                    .messages
                    .iter()
                    .any(|message| message.id == message_id && message.kind == "system")
                {
                    return Task::none();
                }
                let root = self
                    .messages
                    .iter()
                    .find(|message| message.id == message_id)
                    .map(|message| message.thread_root().to_owned())
                    .unwrap_or(message_id);
                self.thread_root = Some(root);
                self.workspace_view = WorkspaceView::Conversation;
                Task::none()
            }
            Message::CloseThread => {
                self.thread_root = None;
                Task::none()
            }
            Message::ToggleReactionPicker(message_id) => {
                if self
                    .messages
                    .iter()
                    .any(|message| message.id == message_id && message.kind == "system")
                    || self
                        .cache
                        .get_message(&message_id)
                        .ok()
                        .flatten()
                        .is_some_and(|message| message.kind == "system")
                {
                    return Task::none();
                }
                self.reaction_picker = if self.reaction_picker.as_deref() == Some(&message_id) {
                    None
                } else {
                    Some(message_id)
                };
                Task::none()
            }
            Message::React { message_id, emoji } => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                if self
                    .messages
                    .iter()
                    .any(|message| message.id == message_id && message.kind == "system")
                    || self
                        .cache
                        .get_message(&message_id)
                        .ok()
                        .flatten()
                        .is_some_and(|message| message.kind == "system")
                {
                    return Task::none();
                }
                self.reaction_picker = None;
                let task_id = message_id.clone();
                Task::perform(
                    async move {
                        api.react(&message_id, &emoji)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::ReactionDone {
                        message_id: task_id,
                        result,
                    },
                )
            }
            Message::ReactionDone { message_id, result } => match result {
                Ok(message) => {
                    let _ = self.cache.upsert_message(&message);
                    self.reload_selected_messages();
                    let _ = message_id;
                    self.toast("Reaction sent.", ToastTone::Success);
                    Task::none()
                }
                Err(error) => {
                    if error.contains("no longer exists") {
                        self.toast(
                            "This server has no reaction endpoint yet; reactions are display-only.",
                            ToastTone::Info,
                        );
                    } else {
                        self.report_error(error);
                    }
                    Task::none()
                }
            },
            Message::TogglePollForm => {
                if self.poll_form.is_some() {
                    self.poll_form = None;
                    self.poll_error = None;
                } else if let Some(chat_id) = self.selected_chat.clone() {
                    let caps = self.selected_capabilities();
                    let chat = self.selected_chat();
                    let account_backed = chat.and_then(|chat| chat.account_id.as_deref()).is_some();
                    let native_polls = chat.and_then(|chat| chat.native_polls);
                    let source = chat.map(|chat| chat.source.as_str()).unwrap_or("local");
                    if can_create_poll_in_chat(&caps, account_backed, native_polls, source) {
                        self.poll_form = Some(PollFormState::new(&chat_id));
                        self.poll_error = None;
                    } else if caps.poll_creation_read_only() {
                        self.toast(
                            "Polls are read-only here. You can vote in existing polls, but this account cannot create one.",
                            ToastTone::Info,
                        );
                    } else {
                        self.toast("This source does not support polls.", ToastTone::Info);
                    }
                }
                Task::none()
            }
            Message::PollQuestionChanged(value) => {
                if let Some(form) = &mut self.poll_form {
                    form.question = value;
                }
                Task::none()
            }
            Message::PollOptionChanged { index, value } => {
                if let Some(form) = &mut self.poll_form {
                    if let Some(option) = form.options.get_mut(index) {
                        *option = value;
                    }
                }
                Task::none()
            }
            Message::AddPollOption => {
                if let Some(form) = &mut self.poll_form {
                    if form.options.len() < 10 {
                        form.options.push(String::new());
                    }
                }
                Task::none()
            }
            Message::RemovePollOption(index) => {
                if let Some(form) = &mut self.poll_form {
                    if form.options.len() > 2 {
                        form.options.remove(index);
                    }
                }
                Task::none()
            }
            Message::PollMultiple(value) => {
                if let Some(form) = &mut self.poll_form {
                    form.multiple = value;
                }
                Task::none()
            }
            Message::PollAnonymous(value) => {
                if let Some(form) = &mut self.poll_form {
                    form.anonymous = value;
                }
                Task::none()
            }
            Message::PollExpiryChanged(value) => {
                if let Some(form) = &mut self.poll_form {
                    form.expires_hours = value;
                }
                Task::none()
            }
            Message::SubmitPoll => self.submit_poll(),
            Message::PollCreated(result) => {
                self.poll_busy = false;
                match result {
                    Ok(message) => {
                        let failed = message.is_failed();
                        let _ = self.cache.upsert_message(&message);
                        self.reload_selected_messages();
                        self.reload_chats();
                        if failed {
                            // The server persisted the poll as failed instead
                            // of delivering it; never claim success.
                            let detail = message
                                .safe_send_error_detail()
                                .unwrap_or_else(|| "The poll couldn't be sent.".to_owned());
                            self.poll_error = Some(detail.clone());
                            self.toast(
                                format!("{detail} Retry it from the conversation."),
                                ToastTone::Error,
                            );
                        } else {
                            self.poll_form = None;
                            self.poll_error = None;
                            self.toast("Poll created.", ToastTone::Success);
                        }
                    }
                    Err(error) => self.poll_error = Some(error),
                }
                Task::none()
            }
            Message::PollSelect {
                message_id,
                option_id,
            } => {
                if self.poll_busy {
                    return Task::none();
                }
                let Some((poll, source, _is_mine)) = self.poll_context_for(&message_id) else {
                    return Task::none();
                };
                if !poll.is_open_at_for(&source, Utc::now()) {
                    self.toast("This poll is not open for votes.", ToastTone::Info);
                    return Task::none();
                }
                let me = self
                    .user
                    .as_ref()
                    .map(|user| user.id.as_str())
                    .unwrap_or("you");
                let my_votes = poll.voted_option_ids(me);
                let current: Vec<String> = self
                    .poll_selections
                    .get(&message_id)
                    .map(|set| set.iter().cloned().collect())
                    .unwrap_or_else(|| my_votes.clone());
                let next = next_poll_ballot(&poll, &current, &option_id);
                if same_poll_ballot(&current, &next) {
                    return Task::none();
                }
                // A native single-choice poll is one tap, like the network's
                // own app. Other polls keep an explicit Vote action so a
                // multi-select can be finished or a vote taken back.
                if poll.native && !poll.multiple {
                    self.poll_selections
                        .insert(message_id.clone(), next.iter().cloned().collect());
                    return self.submit_vote(message_id, next);
                }
                if same_poll_ballot(&next, &my_votes) {
                    self.poll_selections.remove(&message_id);
                } else {
                    self.poll_selections
                        .insert(message_id.clone(), next.into_iter().collect());
                }
                Task::none()
            }
            Message::SubmitVote(message_id) => {
                let Some((poll, source, _is_mine)) = self.poll_context_for(&message_id) else {
                    return Task::none();
                };
                if !poll.is_open_at_for(&source, Utc::now()) {
                    self.toast("This poll is not open for votes.", ToastTone::Info);
                    return Task::none();
                }
                let me = self
                    .user
                    .as_ref()
                    .map(|user| user.id.as_str())
                    .unwrap_or("you");
                let my_votes = poll.voted_option_ids(me);
                let selected: Vec<String> = self
                    .poll_selections
                    .get(&message_id)
                    .map(|set| set.iter().cloned().collect())
                    .unwrap_or_else(|| my_votes.clone());
                if selected.is_empty() && my_votes.is_empty() {
                    self.toast("Choose at least one option.", ToastTone::Info);
                    return Task::none();
                }
                if same_poll_ballot(&selected, &my_votes) {
                    return Task::none();
                }
                self.submit_vote(message_id, selected)
            }
            Message::TogglePollVotes(message_id) => {
                self.poll_votes_open =
                    if self.poll_votes_open.as_deref() == Some(message_id.as_str()) {
                        None
                    } else {
                        Some(message_id)
                    };
                Task::none()
            }
            Message::VoteDone { message_id, result } => {
                self.poll_busy = false;
                match result {
                    Ok(action) => {
                        self.apply_poll_action(&message_id, action);
                        self.poll_selections.remove(&message_id);
                        self.reload_selected_messages();
                        self.toast("Vote recorded.", ToastTone::Success);
                    }
                    Err(error) => {
                        // Roll back the optimistic selection so the card never
                        // shows a ballot the server refused.
                        self.poll_selections.remove(&message_id);
                        self.reload_selected_messages();
                        self.report_error(error);
                    }
                }
                Task::none()
            }
            Message::ClosePoll(message_id) => {
                let Some((poll, source, is_mine)) = self.poll_context_for(&message_id) else {
                    return Task::none();
                };
                let caps = self.selected_capabilities();
                if !poll_can_close(&poll, &caps, is_mine, &source, Utc::now()) {
                    self.toast("This poll can't be closed here.", ToastTone::Info);
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.poll_busy = true;
                let task_id = message_id.clone();
                Task::perform(
                    async move {
                        api.close_poll(&message_id)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::PollClosed {
                        message_id: task_id,
                        result,
                    },
                )
            }
            Message::PollClosed { message_id, result } => {
                self.poll_busy = false;
                match result {
                    Ok(action) => {
                        self.apply_poll_action(&message_id, action);
                        self.reload_selected_messages();
                        self.toast("Poll closed.", ToastTone::Info);
                    }
                    Err(error) => self.report_error(error),
                }
                Task::none()
            }
            Message::DownloadVoice(media_id) => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                let media_dir = self.media_dir.clone();
                let task_id = media_id.clone();
                let extension = self
                    .voice_media_mime(&media_id)
                    .map(|mime| voice::download_extension(&mime))
                    .unwrap_or("audio");
                Task::perform(
                    async move {
                        let bytes =
                            load_media_bytes(&api, &media_id, false, media_dir.as_deref()).await?;
                        let Some(dir) = media_dir else {
                            return Ok((bytes.len(), "cached in memory".to_owned()));
                        };
                        tokio::fs::create_dir_all(&dir).await.map_err(|error| {
                            format!("Could not create the media cache: {error}")
                        })?;
                        let path = dir.join(format!("{media_id}.{extension}"));
                        tokio::fs::write(&path, &bytes)
                            .await
                            .map_err(|error| format!("Could not save the voice note: {error}"))?;
                        Ok((bytes.len(), path.to_string_lossy().into_owned()))
                    },
                    move |result| {
                        let result = result.map(|(_, path)| path);
                        Message::VoiceDownloaded {
                            media_id: task_id,
                            result,
                        }
                    },
                )
            }
            Message::VoiceDownloaded { media_id, result } => {
                match result {
                    Ok(path) => {
                        self.voice_downloads.insert(media_id, path.clone());
                        self.toast(format!("Voice note ready at {path}"), ToastTone::Success);
                    }
                    Err(error) => self.toast(error, ToastTone::Error),
                }
                Task::none()
            }
            Message::VoicePlay(media_id) => {
                let was_playing = matches!(
                    self.voice_playback.get(&media_id),
                    Some(VoicePlayback::Ready(ready)) if ready.clock.playing
                );
                if self.voice_playback.contains_key(&media_id) {
                    match self.voice_playback.get(&media_id) {
                        Some(VoicePlayback::Loading) => return Task::none(),
                        Some(VoicePlayback::Failed(_)) => {
                            self.voice_playback.remove(&media_id);
                        }
                        Some(VoicePlayback::Ready(_)) => {
                            if !was_playing {
                                self.pause_other_voices(&media_id);
                            }
                            let outcome = self
                                .voice_playback
                                .get_mut(&media_id)
                                .map(|state| {
                                    if let VoicePlayback::Ready(ready) = state {
                                        if was_playing {
                                            ready.player.pause()?;
                                        } else {
                                            ready.player.play()?;
                                        }
                                        ready.clock.position_ms = ready.player.position_ms();
                                        ready.clock.toggle();
                                    }
                                    Ok(())
                                })
                                .unwrap_or(Ok(()));
                            if let Err(error) = outcome {
                                self.voice_playback
                                    .insert(media_id, VoicePlayback::Failed(error));
                            }
                            return Task::none();
                        }
                        None => {}
                    }
                }
                let Some(api) = self.api.clone() else {
                    self.voice_playback.insert(
                        media_id,
                        VoicePlayback::Failed("Sign in again to play voice notes.".to_owned()),
                    );
                    return Task::none();
                };
                self.pause_other_voices(&media_id);
                let hint = self
                    .voice_media_mime(&media_id)
                    .and_then(|mime| voice::mime_extension(&mime).map(str::to_owned));
                let media_dir = self.media_dir.clone();
                let epoch = self.voice_epoch;
                let task_id = media_id.clone();
                let load_id = task_id.clone();
                self.voice_playback.insert(media_id, VoicePlayback::Loading);
                Task::perform(
                    async move {
                        let bytes =
                            load_media_bytes(&api, &load_id, false, media_dir.as_deref()).await?;
                        tokio::task::spawn_blocking(move || {
                            voice::decode_voice(&bytes, hint.as_deref())
                        })
                        .await
                        .map_err(|_| voice::UNPLAYABLE_AUDIO.to_owned())?
                    },
                    move |result| Message::VoiceReady {
                        media_id: task_id,
                        epoch,
                        result,
                    },
                )
            }
            Message::VoiceReady {
                media_id,
                epoch,
                result,
            } => {
                if epoch != self.voice_epoch
                    || !matches!(
                        self.voice_playback.get(&media_id),
                        Some(VoicePlayback::Loading)
                    )
                {
                    return Task::none();
                }
                match result {
                    Ok(clip) => {
                        self.pause_other_voices(&media_id);
                        match VoicePlayer::new(&clip) {
                            Ok(player) => {
                                let duration = player.duration_ms();
                                let mut clock = PlaybackClock::new(duration);
                                clock.resume();
                                self.voice_playback.insert(
                                    media_id,
                                    VoicePlayback::Ready(VoiceReady { player, clock }),
                                );
                            }
                            Err(error) => {
                                self.voice_playback
                                    .insert(media_id, VoicePlayback::Failed(error));
                            }
                        }
                    }
                    Err(error) => {
                        self.voice_playback
                            .insert(media_id, VoicePlayback::Failed(error));
                    }
                }
                Task::none()
            }
            Message::VoiceSeek { media_id, fraction } => {
                if let Some(VoicePlayback::Ready(ready)) = self.voice_playback.get_mut(&media_id) {
                    ready.clock.seek_ms(voice::seek_position_from_fraction(
                        fraction,
                        ready.clock.duration_ms,
                    ));
                    ready.player.seek_ms(ready.clock.position_ms);
                    if ready.player.is_finished() {
                        ready.clock.reset();
                        ready.player.reset_paused();
                    } else {
                        ready.clock.position_ms = ready.player.position_ms();
                    }
                }
                Task::none()
            }
            Message::ToggleTranscript(message_id) => {
                if !self.transcripts.remove(&message_id) {
                    self.transcripts.insert(message_id);
                }
                Task::none()
            }
            Message::TranscribeVoice(message_id) => {
                if self.screen != Screen::Workspace {
                    return Task::none();
                }
                if matches!(
                    self.voice_transcript_states.get(&message_id),
                    Some(TranscriptUiState::Pending)
                ) || self.voice_transcript_polls.contains_key(&message_id)
                {
                    return Task::none();
                }
                let Some(message) = self
                    .messages
                    .iter()
                    .find(|message| message.id == message_id)
                    .cloned()
                else {
                    return Task::none();
                };
                let Some(media) = message.media.as_ref() else {
                    return Task::none();
                };
                if media.kind != "audio" {
                    return Task::none();
                }
                // Local/outbound unsent rows have no server id to transcribe.
                if sync::is_optimistic(&message)
                    || message.id.starts_with("local-")
                    || (message.is_outgoing()
                        && message.is_pending()
                        && message.remote_id.is_none())
                {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    self.fail_voice_transcript(
                        &message_id,
                        voice::TranscriptFailure::new(
                            "Sign in again to transcribe voice notes.",
                            false,
                        ),
                    );
                    return Task::none();
                };
                self.voice_transcript_states
                    .insert(message_id.clone(), TranscriptUiState::Pending);
                self.transcripts.insert(message_id.clone());
                self.voice_transcript_polls.remove(&message_id);
                self.voice_transcript_attempts.remove(&message_id);
                let epoch = self.voice_transcript_epoch;
                let task_id = message_id.clone();
                Task::perform(
                    async move { api.transcribe_message(&message_id).await },
                    move |result| Message::TranscribeVoiceDone {
                        message_id: task_id,
                        epoch,
                        result,
                    },
                )
            }
            Message::TranscribeVoiceDone {
                message_id,
                epoch,
                result,
            } => {
                if epoch != self.voice_transcript_epoch || self.screen != Screen::Workspace {
                    return Task::none();
                }
                if !self.messages.iter().any(|message| message.id == message_id) {
                    return Task::none();
                }
                match result {
                    Ok(response) => self.apply_transcript_response(&message_id, response, false),
                    Err(error) => {
                        let failure = voice::transcript_failure_from_error(&error);
                        self.fail_voice_transcript(&message_id, failure);
                        Task::none()
                    }
                }
            }
            Message::TranscriptPolled {
                message_id,
                epoch,
                result,
            } => {
                if epoch != self.voice_transcript_epoch || self.screen != Screen::Workspace {
                    return Task::none();
                }
                let Some(poll) = self.voice_transcript_polls.get(&message_id).cloned() else {
                    return Task::none();
                };
                if self.selected_chat.as_deref() != Some(poll.chat_id.as_str()) {
                    return Task::none();
                }
                match result {
                    Ok(response) => {
                        if response.is_pending() {
                            let attempts = poll.attempts.saturating_add(1);
                            self.voice_transcript_attempts
                                .insert(message_id.clone(), attempts);
                            if attempts >= voice::TRANSCRIPT_MAX_POLLS {
                                self.fail_voice_transcript(
                                    &message_id,
                                    voice::TranscriptFailure::new(
                                        voice::transcript_timeout_message(),
                                        true,
                                    ),
                                );
                            } else if let Some(active) =
                                self.voice_transcript_polls.get_mut(&message_id)
                            {
                                active.attempts = attempts;
                                active.in_flight = false;
                                active.next_at = Instant::now() + voice::TRANSCRIPT_POLL_INTERVAL;
                            }
                            Task::none()
                        } else {
                            self.apply_transcript_response(&message_id, response, false)
                        }
                    }
                    Err(error) => {
                        let failure = voice::transcript_failure_from_error(&error);
                        self.fail_voice_transcript(&message_id, failure);
                        Task::none()
                    }
                }
            }
            Message::TranscriptPollTick(now) => {
                if !self.window_focused || self.screen != Screen::Workspace {
                    return Task::none();
                }
                self.maybe_transcript_polls(now)
            }
            Message::Share(payload) => self.perform_share(Some(payload)),
            Message::ShareUnavailable => self.perform_share(None),
            Message::SetReduceMotion(value) => {
                self.reduce_motion = value;
                self.config.reduce_motion = value;
                let _ = self.store.save(&self.config);
                if value {
                    self.rail = Animation::new(self.rail.value());
                    self.drawer = Animation::new(self.drawer.value());
                    self.screen_fade = Animation::new(1.0);
                    self.qr_anim = Animation::new(1.0);
                    self.arrivals.clear();
                    self.view_once_reveal.clear();
                }
                Task::none()
            }
            Message::SetAppearance(mode) => {
                self.config.appearance = mode;
                theme::set_appearance(mode, self.config.appearance_dark);
                let _ = self.store.save(&self.config);
                Task::none()
            }
            Message::SetAppearanceDark(dark) => {
                self.config.appearance_dark = dark;
                theme::set_appearance(self.config.appearance, dark);
                let _ = self.store.save(&self.config);
                Task::none()
            }
            Message::SetCheckUpdates(value) => {
                self.config.check_updates = value;
                let _ = self.store.save(&self.config);
                if !value {
                    return Task::none();
                }
                match &self.update {
                    // An explicit Download prompt was already waiting: turning
                    // automatic updates back on downloads it now.
                    UpdateUi::Available(release) => {
                        let release = release.clone();
                        self.update = UpdateUi::Installing;
                        Task::perform(install_update(release), Message::UpdateInstalled)
                    }
                    UpdateUi::Idle | UpdateUi::Failed(_) => self.begin_update_check(false),
                    UpdateUi::Checking | UpdateUi::Installing | UpdateUi::Ready { .. } => {
                        Task::none()
                    }
                }
            }
            Message::CheckUpdatesNow => {
                // While a staged binary waits for restart the check would just
                // re-offer the running (old) version. Settings shows Restart.
                if matches!(self.update, UpdateUi::Installing | UpdateUi::Ready { .. }) {
                    return Task::none();
                }
                self.begin_update_check(true)
            }
            Message::UpdateChecked { result, manual } => {
                let now = unix_now();
                self.config.update_prefs.mark_checked(now);
                let _ = self.store.save(&self.config);
                match result {
                    Ok(Some(release)) => {
                        let current = update::Version::parse(update::CURRENT_VERSION);
                        let action = match current {
                            Ok(current) => update::decide_update(
                                &release.version,
                                &current,
                                &self.config.update_prefs,
                                self.config.check_updates,
                                manual,
                                now,
                            ),
                            Err(_) => update::UpdateAction::Ask,
                        };
                        match action {
                            update::UpdateAction::Ignore => {
                                self.update = UpdateUi::Idle;
                                Task::none()
                            }
                            update::UpdateAction::Ask => {
                                self.update = UpdateUi::Available(release);
                                Task::none()
                            }
                            update::UpdateAction::Download => {
                                // Silent background download + sha256 verify +
                                // in-place swap; the Ready state then asks for a
                                // restart (or runs on next launch after Later).
                                self.update = UpdateUi::Installing;
                                Task::perform(install_update(release), Message::UpdateInstalled)
                            }
                        }
                    }
                    Ok(None) => {
                        self.update = UpdateUi::Idle;
                        Task::none()
                    }
                    // A failed automatic check stays quiet in the banner; the
                    // settings row keeps the error and a retry button.
                    Err(error) => {
                        self.update = UpdateUi::Failed(error);
                        Task::none()
                    }
                }
            }
            Message::InstallUpdate => match &self.update {
                UpdateUi::Available(release) => {
                    let release = release.clone();
                    self.update = UpdateUi::Installing;
                    Task::perform(install_update(release), Message::UpdateInstalled)
                }
                _ => Task::none(),
            },
            Message::UpdateInstalled(result) => {
                match result {
                    Ok((version, target)) => {
                        // A manual install of a skipped/snoozed version clears
                        // those markers; the new binary is ready to restart.
                        self.config.update_prefs.clear_for_installed(&version);
                        let _ = self.store.save(&self.config);
                        self.update = UpdateUi::Ready { version, target };
                    }
                    Err(error) => self.update = UpdateUi::Failed(error),
                }
                Task::none()
            }
            Message::UpdateLater => {
                match self.update.clone() {
                    UpdateUi::Available(release) => {
                        // Same three-day per-version snooze as mobile.
                        self.config
                            .update_prefs
                            .snooze(&release.version, unix_now());
                        let _ = self.store.save(&self.config);
                        self.update = UpdateUi::Idle;
                    }
                    UpdateUi::Ready { version, .. } => {
                        // The binary is already replaced; hide the restart
                        // banner for this version, keep Settings -> Restart.
                        self.config.update_prefs.dismiss_ready(&version);
                        let _ = self.store.save(&self.config);
                    }
                    _ => {}
                }
                Task::none()
            }
            Message::UpdateSkip => {
                if let UpdateUi::Available(release) = &self.update {
                    let version = release.version.clone();
                    self.config.update_prefs.skip(&version);
                    let _ = self.store.save(&self.config);
                    self.update = UpdateUi::Idle;
                }
                Task::none()
            }
            Message::RestartForUpdate => {
                // The new binary is already on disk; start *that file* and step
                // aside. `current_exe()` cannot be used: after the swap it names
                // an unlinked inode (`…/ppipac-desktop (deleted)`).
                let target = match &self.update {
                    UpdateUi::Ready { target, .. } => target.clone(),
                    _ => match update::install_dir() {
                        Ok(dir) => update::installed_binary(&dir),
                        Err(error) => {
                            self.update = UpdateUi::Failed(error.to_string());
                            return Task::none();
                        }
                    },
                };
                match std::process::Command::new(&target).spawn() {
                    Ok(_) => std::process::exit(0),
                    Err(error) => {
                        // Never exit silently and leave nothing running.
                        self.update = UpdateUi::Failed(format!(
                            "could not start {}: {error}. Start ppipac-desktop again by hand.",
                            target.display()
                        ));
                        Task::none()
                    }
                }
            }
            Message::SetPreference { key, value } => {
                if self.preferences.get(&key) == Some(&value) {
                    return Task::none();
                }
                let previous = self.preferences.insert(key.clone(), value);
                self.preferences_error = None;
                let Some(api) = self.api.clone() else {
                    if let Some(previous) = previous {
                        self.preferences.insert(key, previous);
                    }
                    self.preferences_error = Some("Set a server URL first.".to_owned());
                    return Task::none();
                };
                let mut patch = UserPreferences::new();
                if let Some(value) = self.preferences.get(&key) {
                    patch.insert(key.clone(), value.clone());
                }
                Task::perform(
                    async move {
                        api.update_preferences(&patch)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::PreferenceSaved {
                        key,
                        previous,
                        result,
                    },
                )
            }
            Message::TogglePaletteEmoji(emoji) => {
                let mut tokens: Vec<String> = self
                    .custom_palette_input
                    .split_whitespace()
                    .map(str::to_owned)
                    .collect();
                if let Some(index) = tokens.iter().position(|token| token == &emoji) {
                    tokens.remove(index);
                } else if tokens.len() < 6 {
                    tokens.push(emoji);
                }
                self.custom_palette_input = tokens.join(" ");
                Task::none()
            }
            Message::ToggleCustomPaletteEnabled(enabled) => {
                self.custom_palette_enabled = enabled;
                Task::none()
            }
            Message::SaveCustomPalette => {
                let raw = self
                    .preferences
                    .get("messaging.custom_emoji_palette")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("");
                let existing = CustomEmojiPalette::parse(raw);
                let palette = CustomEmojiPalette::edited_quick_input(
                    &self.custom_palette_input,
                    &existing,
                    self.custom_palette_enabled,
                );
                self.custom_palette_input = palette.quick.join(" ");
                let value = serde_json::Value::String(palette.serialize());
                let key = "messaging.custom_emoji_palette".to_owned();
                if self.preferences.get(&key) == Some(&value) {
                    self.toast(
                        if value.as_str().is_some_and(str::is_empty) {
                            "Custom emoji palette cleared."
                        } else {
                            "Custom emoji palette saved."
                        },
                        ToastTone::Success,
                    );
                    return Task::none();
                }
                self.update(Message::SetPreference { key, value })
            }
            Message::ClearCustomPalette => {
                self.custom_palette_input.clear();
                self.custom_palette_enabled = false;
                let key = "messaging.custom_emoji_palette".to_owned();
                let value = serde_json::Value::String(String::new());
                if self.preferences.get(&key) == Some(&value) {
                    self.toast("Custom emoji palette cleared.", ToastTone::Success);
                    return Task::none();
                }
                self.update(Message::SetPreference { key, value })
            }
            Message::PreferencesLoaded(result) => {
                self.preferences_loading = false;
                match result {
                    Ok(preferences) => {
                        self.preferences = preferences;
                        self.preferences_error = None;
                        self.sync_custom_palette_input();
                    }
                    Err(error) => self.preferences_error = Some(error),
                }
                Task::none()
            }
            Message::PreferenceSaved {
                key,
                previous,
                result,
            } => match result {
                Ok(preferences) => {
                    // The server returns the merged object, so newer keys and
                    // any value it clamped come back authoritative.
                    self.preferences = preferences;
                    self.preferences_error = None;
                    if key == "messaging.custom_emoji_palette" {
                        self.sync_custom_palette_input();
                        let raw = self
                            .preferences
                            .get(&key)
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("");
                        let palette = CustomEmojiPalette::parse(raw);
                        let cleared = palette.quick.is_empty() && palette.emojis.is_empty();
                        self.toast(
                            if cleared {
                                "Custom emoji palette cleared."
                            } else {
                                "Custom emoji palette saved."
                            },
                            ToastTone::Success,
                        );
                    }
                    Task::none()
                }
                Err(error) => {
                    let palette_failed = key == "messaging.custom_emoji_palette";
                    match previous {
                        Some(previous) => {
                            self.preferences.insert(key, previous);
                        }
                        None => {
                            self.preferences.remove(&key);
                        }
                    }
                    self.preferences_error = Some(error.clone());
                    if palette_failed {
                        self.sync_custom_palette_input();
                        self.toast(
                            format!("Could not save the custom emoji palette. {error}"),
                            ToastTone::Error,
                        );
                    }
                    Task::none()
                }
            },
            Message::SettingsServerUrl(value) => {
                self.server_input = value;
                Task::none()
            }
            Message::SaveSettingsServer => {
                let url = self.server_input.trim().to_owned();
                match ApiClient::new(&url) {
                    Ok(client) => {
                        self.config.server_url = url;
                        self.config.token = None;
                        self.config.vault = None;
                        self.config.user = None;
                        self.config.server_check_pending = false;
                        let _ = self.store.save(&self.config);
                        self.api = Some(client);
                        self.dek = None;
                        self.user = None;
                        self.vault = None;
                        self.unlock_notice = None;
                        self.reset_backup_state();
                        self.cache.set_seal(None, None);
                        let _ = self.cache.clear();
                        let _ = self
                            .cache
                            .set_setting("server_url", &self.config.server_url);
                        self.chats.clear();
                        self.contacts.clear();
                        self.messages.clear();
                        self.selected_chat = None;
                        self.screen = Screen::Login;
                        self.start_screen_fade();
                        self.toast("Server changed. Sign in again.", ToastTone::Info);
                    }
                    Err(error) => self.toast(error.user_message(), ToastTone::Error),
                }
                Task::none()
            }
            /* ------------------------------------------------------------- */
            /* Session                                                       */
            /* ------------------------------------------------------------- */
            Message::LockNow => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                Task::perform(
                    async move { api.lock().await.map_err(|error| error.user_message()) },
                    Message::Locked,
                )
            }
            Message::Locked(result) => {
                self.enter_locked_state();
                match result {
                    Ok(()) => self.toast("Vault locked.", ToastTone::Info),
                    Err(error) => self.toast(
                        format!("Locked on this device. The server did not confirm: {error}"),
                        ToastTone::Error,
                    ),
                }
                Task::none()
            }
            Message::Logout => {
                let Some(api) = self.api.clone() else {
                    self.clear_local_session();
                    return Task::none();
                };
                Task::perform(
                    async move { api.logout().await.map_err(|error| error.user_message()) },
                    Message::LoggedOut,
                )
            }
            Message::LoggedOut(result) => {
                if let Err(error) = result {
                    self.toast(
                        format!("Session cleared locally. {error}"),
                        ToastTone::Error,
                    );
                }
                self.clear_local_session();
                Task::none()
            }
            Message::RequestConfirm(confirm) => {
                if let Confirm::Reveal {
                    message_id,
                    view_once,
                } = &confirm
                {
                    if !preference_flag(&self.preferences, "archive.confirm_reveal", true) {
                        return self.reveal_message(message_id.clone(), *view_once);
                    }
                }
                self.confirm = Some(confirm);
                Task::none()
            }
            Message::CancelConfirm => {
                self.confirm = None;
                Task::none()
            }
            Message::ConfirmAction => {
                let Some(confirm) = self.confirm.take() else {
                    return Task::none();
                };
                match confirm {
                    Confirm::Lock => self.update(Message::LockNow),
                    Confirm::Logout => self.update(Message::Logout),
                    Confirm::ServerBackupDelete => self.update(Message::ServerBackupDelete),
                    Confirm::WhatsAppLogout => self.update(Message::WhatsAppLogoutConfirmed),
                    Confirm::AccountDelete { account_id, .. } => {
                        self.update(Message::DeleteAccount(account_id))
                    }
                    Confirm::AccountLogout { account_id, .. } => {
                        self.update(Message::AccountAction {
                            account_id,
                            action: AccountAction::Logout,
                        })
                    }
                    Confirm::Reveal {
                        message_id,
                        view_once,
                    } => self.reveal_message(message_id.to_string(), view_once),
                    Confirm::DeleteMessage { message_id, .. } => {
                        // The dialog exposes both delete scopes directly.
                        let _ = message_id;
                        Task::none()
                    }
                }
            }
            Message::DeleteMessage {
                message_id,
                for_everyone,
            } => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.confirm = None;
                let task_id = message_id.clone();
                Task::perform(
                    async move {
                        api.delete_message(&message_id, for_everyone)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::DeleteDone {
                        message_id: task_id,
                        result,
                    },
                )
            }
            Message::DeleteDone { message_id, result } => {
                match result {
                    Ok(()) => {
                        let _ = self.cache.mark_message_deleted(
                            &message_id,
                            &Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
                            Some("deleted"),
                        );
                        self.reload_selected_messages();
                        self.reload_chats();
                        self.toast("Message deleted.", ToastTone::Info);
                    }
                    Err(error) => self.report_error(error),
                }
                Task::none()
            }
            Message::Revealed {
                message_id,
                view_once,
                result,
            } => {
                match result {
                    Ok((message, media)) => {
                        let _ = self.cache.upsert_message(&message);
                        self.revealed.insert(message_id.clone());
                        if let Some((media_id, bytes)) = media {
                            let handle = image::Handle::from_bytes(bytes);
                            self.media.insert(media_id, MediaState::Ready(handle));
                        }
                        self.reload_selected_messages();
                        let now = Instant::now();
                        self.now = now;
                        let mut animation = Animation::new(0.0)
                            .easing(Easing::EaseOutCubic)
                            .duration(Duration::from_millis(300));
                        animation.go_mut(1.0, now);
                        self.view_once_reveal.insert(message_id.clone(), animation);
                        if view_once {
                            self.view_once_opened.insert(message_id);
                        }
                        self.toast("Archived content revealed.", ToastTone::Info);
                    }
                    Err(error) => self.report_error(error),
                }
                Task::none()
            }
            Message::CopyText(value) => iced::clipboard::write::<Message>(value),
            /* ------------------------------------------------------------- */
            /* WhatsApp                                                      */
            /* ------------------------------------------------------------- */
            Message::WhatsAppConnect => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.whatsapp_busy = true;
                self.qr_error = None;
                Task::perform(
                    async move {
                        api.start_whatsapp()
                            .await
                            .map_err(|error| error.user_message())
                    },
                    Message::WhatsAppDone,
                )
            }
            Message::WhatsAppLogoutConfirmed => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                self.whatsapp_busy = true;
                self.qr = None;
                Task::perform(
                    async move {
                        api.logout_whatsapp()
                            .await
                            .map_err(|error| error.user_message())?;
                        api.whatsapp_status()
                            .await
                            .map_err(|error| error.user_message())
                    },
                    Message::WhatsAppDone,
                )
            }
            Message::WhatsAppDone(result) => {
                self.whatsapp_busy = false;
                match result {
                    Ok(status) => {
                        if self.adopt_whatsapp_status(&status) && status.connected {
                            self.qr = None;
                            self.qr_error = None;
                            self.toast("WhatsApp connected.", ToastTone::Success);
                        }
                    }
                    Err(error) => {
                        self.qr_error = Some(error.clone());
                        self.toast(error, ToastTone::Error);
                    }
                }
                Task::none()
            }
            Message::ForceSync => {
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                let since = self.cursor.clone();
                self.sync_state = SyncState::Syncing;
                Task::perform(
                    async move {
                        api.sync(since.as_deref())
                            .await
                            .map_err(|error| error.user_message())
                    },
                    Message::SyncDone,
                )
            }
            /* ------------------------------------------------------------- */
            /* Realtime and clocks                                           */
            /* ------------------------------------------------------------- */
            Message::Realtime(event) => self.handle_realtime(event),
            Message::Frame(now) => {
                self.now = now;
                self.prune_ephemeral();
                self.sync_voice_playback();
                Task::none()
            }
            Message::Tick(now) => {
                self.now = now;
                self.prune_ephemeral();
                self.sync_voice_playback();
                if self.auto_lock_due() {
                    mark_input();
                    return self.update(Message::LockNow);
                }
                self.refresh_outbox_status();
                let update = self.maybe_check_update(update::CheckTrigger::Periodic);
                let typing = self.typing_stop_task();
                let retry = self.maybe_auto_retry();
                let media = self.ensure_media(MediaRefreshReason::Automatic);
                let check = self.maybe_confirm_server_check();
                let backup = self.maybe_server_backup_poll();
                let transcripts = self.maybe_transcript_polls(now);
                Task::batch([update, typing, retry, media, check, backup, transcripts])
            }
            Message::KeyPressed { key, modifiers } => {
                mark_input();
                self.handle_key(key, modifiers)
            }
            Message::WindowEvent(event) => match event {
                window::Event::Resized(size) => {
                    self.window_size = size;
                    Task::none()
                }
                window::Event::Opened { size, .. } => {
                    self.window_size = size;
                    Task::none()
                }
                window::Event::FileDropped(path) => {
                    if backup::server_backup_gate_open(
                        self.screen == Screen::Workspace,
                        self.server_backup.as_ref(),
                    ) {
                        Task::none()
                    } else {
                        self.update(Message::FileDropped(path))
                    }
                }
                window::Event::Focused => {
                    self.window_focused = true;
                    let update = self.maybe_check_update(update::CheckTrigger::Foreground);
                    if self.screen == Screen::Workspace {
                        // Foreground is a fresh trigger: ignore remaining
                        // per-row backoff and flush immediately.
                        self.outbox_retry_after.clear();
                        self.requeue_cached_failed_outbox();
                        let read = self.mark_read_if_needed();
                        let retry = self.maybe_auto_retry();
                        let media = self.ensure_media(MediaRefreshReason::UserInitiated);
                        self.resume_transcript_polls();
                        let transcripts = self.maybe_transcript_polls(Instant::now());
                        let sync = self.update(Message::ForceSync);
                        Task::batch([update, read, retry, media, transcripts, sync])
                    } else {
                        update
                    }
                }
                window::Event::Unfocused => {
                    // Hidden/unfocused: stop background transcript polls and
                    // the redraw timer; Focused resumes pending rows.
                    self.window_focused = false;
                    self.stop_transcript_polls();
                    Task::none()
                }
                _ => Task::none(),
            },
            Message::DismissToast => {
                self.toast = None;
                Task::none()
            }
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Realtime key and stream                                                   */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, Hash, PartialEq, Eq)]
struct RealtimeKey {
    base_url: String,
    token: String,
}

fn realtime_stream(key: &RealtimeKey) -> impl Stream<Item = RealtimeEvent> {
    let base_url = key.base_url.clone();
    let token = key.token.clone();
    iced::stream::channel(128, async move |mut output| {
        let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel();
        let handle: RealtimeHandle = ppipac_desktop_core::realtime::spawn(base_url, token, sender);
        while let Some(event) = receiver.recv().await {
            if output.send(event).await.is_err() {
                break;
            }
        }
        handle.stop();
    })
}

fn global_event(
    event: iced::Event,
    _status: iced::event::Status,
    _window: window::Id,
) -> Option<Message> {
    match event {
        iced::Event::Keyboard(iced::keyboard::Event::KeyPressed { key, modifiers, .. }) => {
            mark_input();
            Some(Message::KeyPressed { key, modifiers })
        }
        iced::Event::Window(event) => Some(Message::WindowEvent(event)),
        iced::Event::Mouse(iced::mouse::Event::CursorMoved { .. })
        | iced::Event::Mouse(iced::mouse::Event::ButtonPressed(_))
        | iced::Event::Mouse(iced::mouse::Event::WheelScrolled { .. }) => {
            mark_input();
            None
        }
        _ => None,
    }
}

fn animate(animation: &mut Animation<f32>, target: f32, reduce_motion: bool, now: Instant) {
    if reduce_motion {
        *animation = Animation::new(target);
    } else {
        animation.go_mut(target, now);
    }
}

fn mention_blocked_before(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '@' | '.' | '_' | '+' | '-' | '/' | '\\')
}

fn mention_blocked_after(rest: &str) -> bool {
    let mut chars = rest.chars();
    match chars.next() {
        None => false,
        Some(ch) if ch.is_alphanumeric() || matches!(ch, '_' | '-' | '+') => true,
        Some('.') => chars
            .next()
            .is_some_and(|next| next.is_alphanumeric() || matches!(next, '_' | '-')),
        Some(_) => false,
    }
}

/// Server-compatible standalone `@token` check (`mentions.rs`
/// `contains_at_token`). `text_lower` and `token_lower` must already be
/// lowercased; a trailing `-`/`_`/`+` continues the token, and a dot only ends
/// it when it is punctuation rather than the start of a domain-like suffix.
#[must_use]
pub fn contains_at_token(text_lower: &str, token_lower: &str) -> bool {
    let token = token_lower.trim().trim_start_matches('@').trim();
    if token.is_empty() {
        return false;
    }
    let needle = format!("@{token}");
    text_lower.match_indices(&needle).any(|(at, _)| {
        let before_ok = text_lower[..at]
            .chars()
            .next_back()
            .is_none_or(|ch| !mention_blocked_before(ch));
        let rest = &text_lower[at + needle.len()..];
        before_ok && !mention_blocked_after(rest)
    })
}

/// Case-insensitive `@username` match for the readable mention form, using
/// the server's boundary rules so `@anna-b`, `@anna.com`, `@anna_x` and
/// `@anna+1` do not fire for `anna`, while `@anna,` / `@anna!` do.
fn text_mentions(text: &str, username: &str) -> bool {
    let token = username
        .trim()
        .trim_start_matches('@')
        .trim()
        .to_lowercase();
    if token.is_empty() {
        return false;
    }
    contains_at_token(&text.to_lowercase(), &token)
}

const MENTION_ALL_TOKENS: [&str; 4] = ["all", "everyone", "here", "channel"];

/// Case-insensitive provider broadcast mention (`@all`, `@everyone`, `@here`,
/// `@channel`) with the same standalone-token boundary check.
fn text_mentions_broadcast(text: &str) -> bool {
    let lower = text.to_lowercase();
    MENTION_ALL_TOKENS
        .iter()
        .any(|token| contains_at_token(&lower, token))
}

#[derive(Debug, Default)]
struct SelfMentionIdentity {
    tokens: HashSet<String>,
    names: HashSet<String>,
    digits: HashSet<String>,
}

fn mention_token_base(value: &str) -> String {
    value
        .trim_start_matches('@')
        .split(['@', ':'])
        .next()
        .unwrap_or("")
        .to_lowercase()
}

fn mention_phone_digits(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    let bare = trimmed.strip_prefix('+').unwrap_or(trimmed);
    if bare.len() >= 7 && bare.chars().all(|ch| ch.is_ascii_digit()) {
        return Some(bare.to_owned());
    }
    if trimmed
        .chars()
        .all(|ch| ch.is_ascii_digit() || matches!(ch, '+' | ' ' | '-' | '(' | ')' | '.'))
    {
        let digits: String = trimmed.chars().filter(char::is_ascii_digit).collect();
        if digits.len() >= 7 {
            return Some(digits);
        }
    }
    None
}

impl SelfMentionIdentity {
    fn add_identifier(&mut self, raw: &str) {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return;
        }
        let bare = trimmed.trim_start_matches('@').trim();
        for value in [trimmed, bare] {
            let lower = value.to_lowercase();
            if !lower.is_empty() {
                self.tokens.insert(lower);
            }
            let base = mention_token_base(value);
            if !base.is_empty() {
                self.tokens.insert(base);
            }
        }
        if let Some(digits) = mention_phone_digits(trimmed) {
            self.digits.insert(digits.clone());
            self.tokens.insert(digits);
        }
    }

    fn add_name(&mut self, raw: &str) {
        let name = raw.trim().trim_start_matches('@').trim().to_lowercase();
        if !name.is_empty() {
            self.names.insert(name);
        }
    }
}

fn mention_ref_is_self(identity: &SelfMentionIdentity, mention: &MentionRef) -> bool {
    let token = mention.token.trim().trim_start_matches('@');
    let token_lower = token.to_lowercase();
    if token_lower.is_empty() {
        return false;
    }
    if MENTION_ALL_TOKENS.contains(&token_lower.as_str()) {
        return true;
    }
    if identity.tokens.contains(&token_lower) {
        return true;
    }
    let token_base = mention_token_base(token);
    if !token_base.is_empty() && identity.tokens.contains(&token_base) {
        return true;
    }
    let numeric = token
        .strip_prefix('+')
        .unwrap_or(token)
        .chars()
        .all(|ch| ch.is_ascii_digit() || matches!(ch, ' ' | '-' | '(' | ')' | '.'));
    if numeric {
        let digits: String = token.chars().filter(char::is_ascii_digit).collect();
        if digits.len() >= 7 && identity.digits.contains(&digits) {
            return true;
        }
    }
    let name = mention
        .name
        .trim()
        .trim_start_matches('@')
        .trim()
        .to_lowercase();
    if !name.is_empty() && (identity.names.contains(&name) || identity.tokens.contains(&name)) {
        return true;
    }
    false
}

fn mention_text_parts(message: &WireMessage) -> Vec<String> {
    let mut parts = Vec::new();
    if let Some(text) = message.text.as_deref() {
        if !text.trim().is_empty() {
            parts.push(text.to_owned());
        }
    }
    if let Some(poll) = message.poll.as_ref() {
        let mut poll_text = poll.question.clone();
        for option in &poll.options {
            poll_text.push(' ');
            poll_text.push_str(&option.text);
        }
        parts.push(poll_text);
    }
    parts
}

fn message_mentions_self(identity: &SelfMentionIdentity, message: &WireMessage) -> bool {
    if message
        .raw_metadata
        .as_ref()
        .and_then(|metadata| metadata.get("mention_all"))
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
    {
        return true;
    }
    for mention in &message.mentions {
        if mention_ref_is_self(identity, mention) {
            return true;
        }
    }
    for text in mention_text_parts(message) {
        let lower = text.to_lowercase();
        if text_mentions_broadcast(&lower) {
            return true;
        }
        if identity
            .tokens
            .iter()
            .chain(identity.names.iter())
            .any(|token| contains_at_token(&lower, token))
        {
            return true;
        }
    }
    false
}

/// `notifications.mode`: "all" rings for any new message, "mentions" only for a
/// mention, "none" never. Unknown values behave like the contract default.
fn notification_mode_allows(mode: &str, mentioned: bool) -> bool {
    match mode {
        "none" => false,
        "mentions" => mentioned,
        _ => true,
    }
}

/* ------------------------------------------------------------------------- */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------- */

impl App {
    /// Pull real transport positions into the UI clocks and reset finished
    /// clips to the start paused (matching mobile's `didJustFinish`).
    fn sync_voice_playback(&mut self) {
        for state in self.voice_playback.values_mut() {
            if let VoicePlayback::Ready(ready) = state {
                let finished = ready.player.is_finished();
                let playing = ready.player.is_playing();
                let position = ready.player.position_ms();
                ready.clock.sync(position, playing, finished);
                if finished {
                    ready.player.reset_paused();
                    ready.clock.reset();
                }
            }
        }
    }

    /// Pause every other voice note before starting/toggling `keep`.
    fn pause_other_voices(&mut self, keep: &str) {
        for (id, state) in self.voice_playback.iter_mut() {
            if id == keep {
                continue;
            }
            if let VoicePlayback::Ready(ready) = state {
                if ready.clock.playing || ready.player.is_playing() {
                    let _ = ready.player.pause();
                    ready.clock.pause();
                }
            }
        }
    }

    /// Stop all inline playback and invalidate in-flight decode results.
    fn stop_voice_playback(&mut self) {
        self.voice_epoch = self.voice_epoch.wrapping_add(1);
        self.voice_playback.clear();
    }

    /// Stop background transcription polls and invalidate late responses.
    /// Local pending/error overlays stay so the card still explains itself.
    fn stop_transcript_polls(&mut self) {
        self.voice_transcript_epoch = self.voice_transcript_epoch.wrapping_add(1);
        self.voice_transcript_polls.clear();
    }

    /// Stop polls and drop transcript overlays/open panels (lock/logout).
    fn clear_transcript_state(&mut self) {
        self.stop_transcript_polls();
        self.voice_transcript_states.clear();
        self.voice_transcript_attempts.clear();
        self.transcripts.clear();
    }

    fn arm_transcript_poll(&mut self, message_id: &str, chat_id: &str, delay: Duration) {
        if self.screen != Screen::Workspace || !self.window_focused {
            return;
        }
        let attempts = self
            .voice_transcript_attempts
            .get(message_id)
            .copied()
            .unwrap_or(0);
        self.voice_transcript_polls.insert(
            message_id.to_owned(),
            VoiceTranscriptPoll {
                chat_id: chat_id.to_owned(),
                attempts,
                next_at: Instant::now() + delay,
                in_flight: false,
            },
        );
    }

    /// Re-arm polls for visible pending transcripts after the window regains
    /// focus (Unfocused stops polling so a hidden app does no background work).
    fn resume_transcript_polls(&mut self) {
        if self.screen != Screen::Workspace || !self.window_focused {
            return;
        }
        let now = Instant::now();
        let pending: Vec<(String, String)> = self
            .messages
            .iter()
            .filter(|message| {
                let local_pending = matches!(
                    self.voice_transcript_states.get(&message.id),
                    Some(TranscriptUiState::Pending)
                );
                let media_pending = message.media.as_ref().is_some_and(|media| {
                    media.kind == "audio"
                        && voice::normalize_transcript_status(media.transcription_status.as_deref())
                            == "pending"
                });
                (local_pending || media_pending)
                    && !self.voice_transcript_polls.contains_key(&message.id)
            })
            .map(|message| (message.id.clone(), message.chat_id.clone()))
            .collect();
        for (message_id, chat_id) in pending {
            let attempts = self
                .voice_transcript_attempts
                .get(&message_id)
                .copied()
                .unwrap_or(0);
            self.voice_transcript_polls.insert(
                message_id,
                VoiceTranscriptPoll {
                    chat_id,
                    attempts,
                    next_at: now,
                    in_flight: false,
                },
            );
        }
    }

    fn persist_message_transcript(&mut self, message_id: &str, text: Option<&str>, status: &str) {
        let mut message = self
            .messages
            .iter()
            .find(|message| message.id == message_id)
            .cloned()
            .or_else(|| self.cache.get_message(message_id).ok().flatten());
        let Some(media) = message.as_mut().and_then(|message| message.media.as_mut()) else {
            return;
        };
        if let Some(text) = text.map(str::trim).filter(|text| !text.is_empty()) {
            media.transcription = Some(text.to_owned());
        }
        media.transcription_status = Some(status.to_owned());
        let Some(message) = message else {
            return;
        };
        let _ = self.cache.upsert_message(&message);
        if let Some(slot) = self
            .messages
            .iter_mut()
            .find(|existing| existing.id == message_id)
        {
            *slot = message;
        }
    }

    fn fail_voice_transcript(&mut self, message_id: &str, failure: voice::TranscriptFailure) {
        self.voice_transcript_polls.remove(message_id);
        self.voice_transcript_attempts.remove(message_id);
        self.voice_transcript_states
            .insert(message_id.to_owned(), failure.to_state());
    }

    fn apply_transcript_response(
        &mut self,
        message_id: &str,
        response: TranscriptResponse,
        reveal_ready: bool,
    ) -> Task<Message> {
        let status = response.status_kind();
        if status == "ready" {
            if let Some(text) = response.normalized_text() {
                self.persist_message_transcript(message_id, Some(&text), "ready");
                self.voice_transcript_states.remove(message_id);
                self.voice_transcript_polls.remove(message_id);
                self.voice_transcript_attempts.remove(message_id);
                if reveal_ready {
                    self.transcripts.insert(message_id.to_owned());
                }
            } else {
                self.persist_message_transcript(message_id, None, "failed");
                self.fail_voice_transcript(
                    message_id,
                    voice::TranscriptFailure::new(
                        "The server returned an empty transcript. Try again.",
                        true,
                    ),
                );
            }
            return Task::none();
        }
        if status == "none" {
            self.persist_message_transcript(message_id, None, "none");
            self.voice_transcript_states.remove(message_id);
            self.voice_transcript_polls.remove(message_id);
            self.voice_transcript_attempts.remove(message_id);
            return Task::none();
        }
        if response.is_pending() {
            self.voice_transcript_states
                .insert(message_id.to_owned(), TranscriptUiState::Pending);
            self.transcripts.insert(message_id.to_owned());
            self.persist_message_transcript(message_id, None, "pending");
            let chat_id = self
                .messages
                .iter()
                .find(|message| message.id == message_id)
                .map(|message| message.chat_id.clone())
                .or_else(|| self.selected_chat.clone())
                .unwrap_or_default();
            if !chat_id.is_empty() {
                self.arm_transcript_poll(message_id, &chat_id, voice::TRANSCRIPT_POLL_INTERVAL);
            }
            return Task::none();
        }
        if response.is_failed() {
            self.persist_message_transcript(message_id, None, "failed");
            let failure =
                voice::transcript_failure_from_server(response.failure_detail().as_deref());
            self.fail_voice_transcript(message_id, failure);
            return Task::none();
        }
        self.persist_message_transcript(message_id, None, "unavailable");
        self.voice_transcript_polls.remove(message_id);
        self.voice_transcript_attempts.remove(message_id);
        self.voice_transcript_states.insert(
            message_id.to_owned(),
            TranscriptUiState::Unavailable {
                message: voice::transcript_unavailable_message().to_owned(),
            },
        );
        Task::none()
    }

    /// Adopt WS/refetch transcription fields from one canonical message.
    /// Ready transitions from a local pending state auto-open the transcript;
    /// historical already-ready rows stay collapsed.
    fn adopt_voice_transcript_from_message(&mut self, message: &WireMessage) {
        let Some(media) = message.media.as_ref() else {
            return;
        };
        if media.kind != "audio" {
            return;
        }
        let status = voice::normalize_transcript_status(media.transcription_status.as_deref());
        let text = media
            .transcription
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        if let Some(_text) = text {
            let was_pending = matches!(
                self.voice_transcript_states.get(&message.id),
                Some(TranscriptUiState::Pending)
            ) || self.voice_transcript_polls.contains_key(&message.id);
            self.voice_transcript_states.remove(&message.id);
            self.voice_transcript_polls.remove(&message.id);
            self.voice_transcript_attempts.remove(&message.id);
            if was_pending {
                self.transcripts.insert(message.id.clone());
            }
            return;
        }
        match status {
            "ready" => {}
            "pending" => {
                if !matches!(
                    self.voice_transcript_states.get(&message.id),
                    Some(TranscriptUiState::Failed { .. } | TranscriptUiState::Unavailable { .. })
                ) {
                    self.voice_transcript_states
                        .insert(message.id.clone(), TranscriptUiState::Pending);
                    if !self.voice_transcript_polls.contains_key(&message.id) {
                        self.arm_transcript_poll(
                            &message.id,
                            &message.chat_id,
                            voice::TRANSCRIPT_POLL_INTERVAL,
                        );
                    }
                }
            }
            "failed" => {
                // An active local retry wins over a stale snapshot; the poll
                // response carries the detailed failure text.
                if matches!(
                    self.voice_transcript_states.get(&message.id),
                    Some(TranscriptUiState::Pending | TranscriptUiState::Failed { .. })
                ) {
                    return;
                }
                self.voice_transcript_polls.remove(&message.id);
                self.voice_transcript_attempts.remove(&message.id);
                let failure = voice::transcript_failure_from_server(None);
                self.voice_transcript_states
                    .insert(message.id.clone(), failure.to_state());
            }
            "unavailable" => {
                if matches!(
                    self.voice_transcript_states.get(&message.id),
                    Some(TranscriptUiState::Pending | TranscriptUiState::Unavailable { .. })
                ) {
                    return;
                }
                self.voice_transcript_polls.remove(&message.id);
                self.voice_transcript_attempts.remove(&message.id);
                self.voice_transcript_states.insert(
                    message.id.clone(),
                    TranscriptUiState::Unavailable {
                        message: voice::transcript_unavailable_message().to_owned(),
                    },
                );
            }
            _ => {}
        }
    }

    fn merge_transcripts_from_messages(&mut self) {
        let messages = self.messages.clone();
        for message in &messages {
            self.adopt_voice_transcript_from_message(message);
        }
        // Re-arm visible local pending states that survived a chat switch or
        // unfocus pause even when the media status was never persisted.
        if self.screen == Screen::Workspace && self.window_focused {
            let pending: Vec<(String, String)> = self
                .messages
                .iter()
                .filter(|message| {
                    matches!(
                        self.voice_transcript_states.get(&message.id),
                        Some(TranscriptUiState::Pending)
                    ) && !self.voice_transcript_polls.contains_key(&message.id)
                })
                .map(|message| (message.id.clone(), message.chat_id.clone()))
                .collect();
            for (message_id, chat_id) in pending {
                self.arm_transcript_poll(&message_id, &chat_id, voice::TRANSCRIPT_POLL_INTERVAL);
            }
        }
    }

    fn maybe_transcript_polls(&mut self, now: Instant) -> Task<Message> {
        if self.screen != Screen::Workspace || !self.window_focused {
            return Task::none();
        }
        // Drop polls for rows no longer visible in the selected chat.
        let selected = self.selected_chat.clone();
        let visible: HashSet<String> = self
            .messages
            .iter()
            .map(|message| message.id.clone())
            .collect();
        self.voice_transcript_polls.retain(|message_id, poll| {
            selected.as_deref() == Some(poll.chat_id.as_str())
                && visible.contains(message_id)
                && matches!(
                    self.voice_transcript_states.get(message_id),
                    Some(TranscriptUiState::Pending)
                )
        });
        let due: Vec<String> = self
            .voice_transcript_polls
            .iter()
            .filter(|(_, poll)| !poll.in_flight && poll.next_at <= now)
            .map(|(message_id, _)| message_id.clone())
            .collect();
        if due.is_empty() {
            return Task::none();
        }
        let Some(api) = self.api.clone() else {
            for message_id in due {
                self.fail_voice_transcript(
                    &message_id,
                    voice::TranscriptFailure::new(
                        "Sign in again to transcribe voice notes.",
                        false,
                    ),
                );
            }
            return Task::none();
        };
        let epoch = self.voice_transcript_epoch;
        let mut tasks = Vec::with_capacity(due.len());
        for message_id in due {
            if let Some(poll) = self.voice_transcript_polls.get_mut(&message_id) {
                poll.in_flight = true;
            }
            let api = api.clone();
            let request_id = message_id.clone();
            tasks.push(Task::perform(
                async move { api.message_transcript(&request_id).await },
                move |result| Message::TranscriptPolled {
                    message_id: message_id.clone(),
                    epoch,
                    result,
                },
            ));
        }
        Task::batch(tasks)
    }

    fn voice_media_mime(&self, media_id: &str) -> Option<String> {
        self.messages
            .iter()
            .filter_map(|message| message.media.as_ref())
            .find(|media| media.id == media_id)
            .map(|media| media.mime_type.clone())
    }

    fn start_screen_fade(&mut self) {
        self.screen_fade = Animation::new(0.0)
            .easing(Easing::EaseOut)
            .duration(Duration::from_millis(260));
        if !self.reduce_motion {
            let now = Instant::now();
            self.now = now;
            self.screen_fade.go_mut(1.0, now);
        } else {
            self.screen_fade = Animation::new(1.0);
        }
    }

    fn toast(&mut self, text: impl Into<String>, tone: ToastTone) {
        self.toast = Some(Toast {
            text: text.into(),
            tone,
            at: Instant::now(),
        });
    }

    /// Apply a Share result to the toast state with friendly, localized-in-
    /// English copy. Desktop has no native Linux share sheet, so successful
    /// shares land as `Copied`.
    fn apply_share_action(&mut self, action: ShareAction) {
        let tone = if action.is_error() {
            ToastTone::Error
        } else if action.is_confirmation() {
            ToastTone::Success
        } else {
            ToastTone::Info
        };
        self.toast(action.toast_text(), tone);
    }

    /// Copy a share payload to the clipboard asynchronously and acknowledge it.
    /// Missing payloads produce the `Unavailable` message; clipboard failures
    /// flow through `apply_share_action(ShareAction::Failed(_))`.
    fn perform_share(&mut self, payload: Option<SharePayload>) -> Task<Message> {
        let action = share::clipboard_share(payload.as_ref());
        self.apply_share_action(action.clone());
        match (action, payload) {
            (ShareAction::Copied, Some(payload)) => {
                iced::clipboard::write::<Message>(payload.clipboard_text())
            }
            _ => Task::none(),
        }
    }

    fn share_sender_and_chat(&self, message: &WireMessage) -> (String, String) {
        let chat = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == message.chat_id)
            .map(|entry| &entry.chat);
        let chat_title = chat.map(|chat| chat.title.clone()).unwrap_or_default();
        let sender = if message.is_outgoing() {
            "You".to_owned()
        } else if chat.is_some_and(|chat| chat.kind == "direct") {
            if chat_title.trim().is_empty() {
                "Them".to_owned()
            } else {
                chat_title.clone()
            }
        } else {
            message
                .sender_name()
                .map(str::to_owned)
                .or_else(|| {
                    self.participants
                        .iter()
                        .find(|participant| participant.id == message.sender_id)
                        .and_then(|participant| {
                            ppipac_desktop_core::sender::valid_display_name(
                                participant.name.as_deref(),
                            )
                        })
                })
                .or_else(|| {
                    self.contacts
                        .iter()
                        .find(|contact| contact.id == message.sender_id)
                        .and_then(|contact| {
                            ppipac_desktop_core::sender::valid_display_name(contact.name.as_deref())
                        })
                })
                .unwrap_or_else(|| message.sender_id.clone())
        };
        (sender, chat_title)
    }

    fn share_payload_for_text(
        &self,
        message: &WireMessage,
        text: Option<&str>,
    ) -> Option<SharePayload> {
        if message.deleted || message.view_once {
            return None;
        }
        let (sender, chat_title) = self.share_sender_and_chat(message);
        let ctx = ShareContext {
            chat_id: &message.chat_id,
            chat_title: &chat_title,
            sender: &sender,
            base_url: Some(self.config.server_url.as_str()),
            message_id: Some(&message.id),
        };
        share::share_text(text?, &ctx)
    }

    fn share_payload_for_media(
        &self,
        message: &WireMessage,
        media: &MediaRef,
        caption: Option<&str>,
    ) -> Option<SharePayload> {
        if message.deleted || message.view_once {
            return None;
        }
        let (sender, chat_title) = self.share_sender_and_chat(message);
        let ctx = ShareContext {
            chat_id: &message.chat_id,
            chat_title: &chat_title,
            sender: &sender,
            base_url: Some(self.config.server_url.as_str()),
            message_id: Some(&message.id),
        };
        share::share_media_message(message, media, caption, &ctx)
    }

    fn share_payload_for_poll(&self, message: &WireMessage, poll: &Poll) -> Option<SharePayload> {
        if message.deleted || message.view_once {
            return None;
        }
        let (sender, chat_title) = self.share_sender_and_chat(message);
        let ctx = ShareContext {
            chat_id: &message.chat_id,
            chat_title: &chat_title,
            sender: &sender,
            base_url: Some(self.config.server_url.as_str()),
            message_id: Some(&message.id),
        };
        share::share_poll(poll, &ctx)
    }

    fn share_payload_for_transcript(
        &self,
        message: &WireMessage,
        transcript: &str,
    ) -> Option<SharePayload> {
        if message.deleted || message.view_once {
            return None;
        }
        let (sender, chat_title) = self.share_sender_and_chat(message);
        let ctx = ShareContext {
            chat_id: &message.chat_id,
            chat_title: &chat_title,
            sender: &sender,
            base_url: Some(self.config.server_url.as_str()),
            message_id: Some(&message.id),
        };
        share::share_transcript(transcript, &ctx)
    }

    fn share_payload_for_link(&self, message: &WireMessage, url: &str) -> Option<SharePayload> {
        if message.deleted || message.view_once {
            return None;
        }
        let (sender, chat_title) = self.share_sender_and_chat(message);
        let ctx = ShareContext {
            chat_id: &message.chat_id,
            chat_title: &chat_title,
            sender: &sender,
            base_url: Some(self.config.server_url.as_str()),
            message_id: Some(&message.id),
        };
        share::share_link_url(url, None, &ctx)
    }

    fn share_payload_for_message(
        &self,
        message: &WireMessage,
        caption: Option<&WireMessage>,
    ) -> Option<SharePayload> {
        if message.deleted || message.view_once {
            return None;
        }
        let caption_text = caption.and_then(|caption| caption.text.as_deref());
        if let Some(poll) = &message.poll {
            return self.share_payload_for_poll(message, poll);
        }
        if let Some(media) = &message.media {
            return self.share_payload_for_media(
                message,
                media,
                caption_text.or(message.text.as_deref()),
            );
        }
        self.share_payload_for_text(message, caption_text.or(message.text.as_deref()))
    }

    fn share_payload_for_contact(
        &self,
        chat: &Chat,
        contact: Option<&Contact>,
    ) -> Option<SharePayload> {
        let raw_name = contact
            .and_then(|contact| contact.name.as_deref())
            .unwrap_or(chat.title.as_str());
        let name = raw_name.trim();
        let phone = contact
            .and_then(|contact| contact.phone_number.as_deref())
            .map(str::trim)
            .filter(|phone| !phone.is_empty());
        if name.is_empty() && phone.is_none() {
            return None;
        }
        let profile = Contact {
            id: chat.id.clone(),
            name: (!name.is_empty()).then(|| name.to_owned()),
            phone_number: phone.map(str::to_owned),
            avatar_url: None,
        };
        let ctx = ShareContext {
            chat_id: &chat.id,
            chat_title: &chat.title,
            sender: "",
            base_url: Some(self.config.server_url.as_str()),
            message_id: None,
        };
        share::share_contact(&profile, &ctx)
    }

    /// Surface a local SQLite write failure instead of silently pretending the
    /// outbox transition or reconciliation persisted.
    fn persist_error(&mut self, context: &str, error: impl std::fmt::Display) {
        let message = format!("{context}: {error}");
        eprintln!("ppipac: {message}");
        self.toast(
            format!("Could not save the local message state. {message}"),
            ToastTone::Error,
        );
    }

    /// Route typed API failures to the right state instead of leaving the UI
    /// pretending a locked or ended session is still usable.
    fn report_error(&mut self, error: String) {
        if error.contains("vault is locked") || error.contains("Unlock to continue") {
            if self.config.server_check_pending
                && self.dek.is_some()
                && self.screen == Screen::Workspace
            {
                // A server session that has not confirmed our locally opened
                // key answers 423 until `/auth/unlock` succeeds; retry the
                // confirmation instead of dropping the verified key.
                self.server_check_retry_at = None;
                return;
            }
            self.enter_locked_state();
            self.toast(error, ToastTone::Info);
        } else if error.contains("session ended") || error.contains("Sign in again") {
            self.session_lost();
        } else {
            self.toast(error, ToastTone::Error);
        }
    }

    fn prune_ephemeral(&mut self) {
        self.remote_typing.prune(Instant::now(), TYPING_TTL);
        if self.highlight_until.is_some_and(|until| self.now >= until) {
            self.highlight_message_id = None;
            self.highlight_until = None;
        }
        if let Some(toast) = &self.toast {
            if toast.at.elapsed() > TOAST_TTL {
                self.toast = None;
            }
        }
        if let Some(qr) = &self.qr {
            if qr.expires_at.is_some_and(|expires| expires <= Utc::now()) {
                self.qr = None;
                self.qr_error =
                    Some("The pairing code expired. Connect again for a new one.".to_owned());
            }
        }
        let finished: Vec<String> = self
            .arrivals
            .iter()
            .filter(|(_, animation)| !animation.is_animating(self.now))
            .map(|(id, _)| id.clone())
            .collect();
        for id in finished {
            self.arrivals.remove(&id);
        }
    }

    /// Local state after the vault is locked (explicit lock, server lock or
    /// Websocket lock notice). Purges cached conversations/drafts while the
    /// seal is still active so queued outgoing rows stay encrypted.
    fn enter_locked_state(&mut self) {
        self.auth_epoch = self.auth_epoch.wrapping_add(1);
        self.purge_media_cache();
        let _ = self.cache.purge_chat_cache();
        self.config.server_check_pending = false;
        let _ = self.store.save(&self.config);
        self.cache.set_seal(None, None);
        self.dek = None;
        self.screen = Screen::Unlock;
        self.pin_input.clear();
        self.unlock_notice = None;
        self.selected_chat = None;
        self.remote_typing.clear();
        self.messages.clear();
        self.chats.clear();
        self.contacts.clear();
        self.accounts.clear();
        self.chat_meta.clear();
        self.starred.clear();
        self.starred_chats.clear();
        self.saved_messages.clear();
        self.search_results.clear();
        self.thread_root = None;
        self.reply_to = None;
        self.pending_private_reply = None;
        self.private_reply_opening = None;
        self.private_reply_epoch = self.private_reply_epoch.wrapping_add(1);
        self.server_check_in_flight = false;
        self.server_check_retry_at = None;
        self.media.clear();
        self.media_retry.clear();
        self.view_once_open.clear();
        self.view_once_opened.clear();
        self.revealed.clear();
        self.view_once_reveal.clear();
        self.voice_downloads.clear();
        self.clear_transcript_state();
        self.stop_voice_playback();
        self.reset_backup_state();
        self.close_drawer();
        self.start_screen_fade();
    }

    /// Remove decrypted attachment bytes cached on disk. Media caching is
    /// shared across locks, so lock/logout must not leave plaintext files.
    fn purge_media_cache(&self) {
        let Some(dir) = &self.media_dir else {
            return;
        };
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let _ = std::fs::remove_dir_all(&path);
            } else {
                let _ = std::fs::remove_file(&path);
            }
        }
    }

    fn session_lost(&mut self) {
        self.auth_epoch = self.auth_epoch.wrapping_add(1);
        self.stop_voice_playback();
        self.clear_transcript_state();
        self.remote_typing.clear();
        self.cache.set_seal(None, None);
        self.dek = None;
        self.config.token = None;
        self.config.vault = None;
        self.config.user = None;
        self.config.server_check_pending = false;
        let _ = self.store.save(&self.config);
        if let Some(api) = &self.api {
            api.set_token(None);
        }
        self.unlock_notice = None;
        self.server_check_in_flight = false;
        self.server_check_retry_at = None;
        self.reset_backup_state();
        self.screen = Screen::Login;
        self.auth_error = Some("Your session ended. Sign in again.".to_owned());
        self.start_screen_fade();
    }

    /// Refuse a session the server reports as legacy plain storage without
    /// opening plaintext or clearing the local message cache. Only the stale
    /// session token is dropped; the user gets migration guidance.
    fn plain_session_refused(&mut self) {
        self.auth_epoch = self.auth_epoch.wrapping_add(1);
        self.stop_voice_playback();
        self.clear_transcript_state();
        self.remote_typing.clear();
        self.purge_media_cache();
        self.cache.set_seal(None, None);
        self.dek = None;
        self.user = None;
        self.vault = None;
        self.config.token = None;
        self.config.vault = None;
        self.config.user = None;
        self.config.server_check_pending = false;
        self.config.legacy_plain_storage = true;
        let _ = self.store.save(&self.config);
        if let Some(api) = &self.api {
            api.set_token(None);
        }
        self.unlock_notice = None;
        self.server_check_in_flight = false;
        self.server_check_retry_at = None;
        self.reset_backup_state();
        self.screen = Screen::Login;
        self.auth_error = Some(ENCRYPTED_STORAGE_REQUIRED.to_owned());
        self.start_screen_fade();
    }

    fn clear_local_session(&mut self) {
        self.auth_epoch = self.auth_epoch.wrapping_add(1);
        self.remote_typing.clear();
        self.purge_media_cache();
        self.media.clear();
        self.media_retry.clear();
        self.view_once_open.clear();
        self.view_once_opened.clear();
        self.revealed.clear();
        self.view_once_reveal.clear();
        self.voice_downloads.clear();
        self.clear_transcript_state();
        self.stop_voice_playback();
        self.dek = None;
        self.user = None;
        self.vault = None;
        self.config.token = None;
        self.config.vault = None;
        self.config.user = None;
        self.config.server_check_pending = false;
        self.config.legacy_plain_storage = false;
        self.unlock_notice = None;
        self.server_check_in_flight = false;
        self.server_check_retry_at = None;
        let _ = self.store.save(&self.config);
        self.cache.set_seal(None, None);
        let _ = self.cache.clear();
        self.reset_backup_state();
        if let Some(api) = &self.api {
            api.set_token(None);
        }
        self.chats.clear();
        self.contacts.clear();
        self.messages.clear();
        self.accounts.clear();
        self.chat_meta.clear();
        self.starred.clear();
        self.starred_chats.clear();
        self.saved_messages.clear();
        self.saved_next = None;
        self.saved_loading = false;
        self.saved_loading_more = false;
        self.saved_error = None;
        self.saved_removing = None;
        self.search_results.clear();
        self.thread_root = None;
        self.reply_to = None;
        self.pending_private_reply = None;
        self.private_reply_opening = None;
        self.private_reply_epoch = self.private_reply_epoch.wrapping_add(1);
        self.poll_form = None;
        self.poll_error = None;
        self.poll_busy = false;
        self.poll_selections.clear();
        self.poll_votes_open = None;
        self.mute_busy = None;
        self.mute_error = None;
        self.mute_notice = None;
        self.send_in_flight = false;
        self.outbox_queued_count = 0;
        self.outbox_stalled_count = 0;
        self.outbox_paused_count = 0;
        self.outbox_retrying = false;
        self.outbox_retry_after.clear();
        self.outbox_attempts.clear();
        self.failed_tombstones.clear();
        self.mention_picker_open = false;
        self.participants_loading = false;
        self.participants_chat = None;
        self.participants.clear();
        self.pending_mentions.clear();
        self.pending_mention_all = false;
        self.new_chat_query.clear();
        self.new_chat_response = None;
        self.new_chat_loading = false;
        self.new_chat_error = None;
        self.new_chat_busy_key = None;
        self.new_chat_row_error = None;
        self.new_chat_token = self.new_chat_token.wrapping_add(1);
        self.new_chat_epoch = self.new_chat_epoch.wrapping_add(1);
        self.custom_palette_input.clear();
        self.custom_palette_enabled = false;
        self.pending_attachment = None;
        self.uploading = None;
        self.upload_epoch = self.upload_epoch.wrapping_add(1);
        self.failed_retry_errors.clear();
        self.account_form = None;
        self.selected_chat = None;
        self.qr = None;
        self.screen = Screen::Login;
        self.auth_error = None;
        self.start_screen_fade();
    }

    fn close_drawer(&mut self) {
        self.details_open = false;
        let now = Instant::now();
        self.now = now;
        animate(&mut self.drawer, 0.0, self.reduce_motion, now);
    }

    fn enter_workspace(&mut self) -> Task<Message> {
        self.screen = Screen::Workspace;
        mark_input();
        // Enable at-rest cache sealing before any cache read/write so an
        // encrypted account never persists or hydrates plaintext.
        self.apply_cache_seal();
        self.outbox_retrying = false;
        self.outbox_retry_after.clear();
        self.outbox_attempts.clear();
        self.requeue_cached_failed_outbox();
        self.resume_paused_outbox();
        self.refresh_outbox_status();
        self.details_open = false;
        self.drawer = Animation::new(0.0);
        self.workspace_view = WorkspaceView::Conversation;
        self.whatsapp = self
            .cache
            .whatsapp_status()
            .ok()
            .flatten()
            .unwrap_or_default();
        self.cursor = self.cache.cursor().ok().flatten();
        self.reload_contacts();
        self.reload_chats();
        self.reload_accounts();
        self.reload_local_meta();
        // Hydrate the first cached conversation immediately so an offline
        // startup shows readable messages before any network attempt settles.
        let hydrate = if self.selected_chat.is_none() {
            if let Some(first) = self.filtered_chats().first() {
                let id = first.chat.id.clone();
                self.select_chat(id)
            } else {
                Task::none()
            }
        } else {
            self.reload_selected_messages();
            Task::none()
        };
        self.sync_state = SyncState::Syncing;
        self.start_screen_fade();

        let backup = self.refresh_server_backup();
        let drive = self.refresh_drive_status();
        let check = self.maybe_confirm_server_check();
        let Some(api) = self.api.clone() else {
            return Task::batch([hydrate, backup, drive, check]);
        };
        let retry = self.maybe_auto_retry();
        Task::batch([
            Task::perform(
                async move { api.bootstrap().await.map_err(|error| error.user_message()) },
                Message::BootstrapDone,
            ),
            self.refresh_sources(),
            self.refresh_accounts(),
            self.refresh_preferences(),
            self.mark_read_if_needed(),
            retry,
            hydrate,
            backup,
            drive,
            check,
        ])
    }

    fn apply_cache_seal(&self) {
        match (&self.dek, &self.user) {
            (Some(dek), Some(user)) => {
                self.cache.set_seal(Some(dek), Some(&user.id));
            }
            _ => {
                self.cache.set_seal(None, None);
            }
        }
    }

    fn reset_backup_state(&mut self) {
        self.server_backup = None;
        self.server_backup_error = None;
        self.server_backup_load_error = None;
        self.server_backup_busy = false;
        self.server_backup_delete_busy = false;
        self.server_backup_in_flight = false;
        self.server_backup_next_poll = None;
        self.server_backup_auto_moved = None;
        self.drive_status = None;
        self.drive_status_in_flight = false;
        self.drive_busy = false;
        self.drive_error = None;
        self.drive_auth_url = None;
    }

    /// Restore the last known session when `/auth/session` cannot be reached.
    /// Only a missing session, a 401, or a missing encrypted vault sends the
    /// person back to sign in; everything else goes to local unlock.
    fn restore_offline_session(&mut self, error: &CoreError) -> Task<Message> {
        let Some(user) = self.config.user.clone() else {
            self.screen = Screen::Login;
            self.auth_error = Some(error.user_message());
            self.start_screen_fade();
            return Task::none();
        };
        self.user = Some(user);
        if !self.vault.as_ref().is_some_and(Vault::is_encrypted) {
            self.config.token = None;
            self.config.vault = None;
            self.config.server_check_pending = false;
            let _ = self.store.save(&self.config);
            if let Some(api) = &self.api {
                api.set_token(None);
            }
            self.screen = Screen::Login;
            self.auth_error = Some("Sign in to fetch your encrypted vault.".to_owned());
            self.start_screen_fade();
            return Task::none();
        }
        self.cache.set_seal(None, None);
        self.screen = Screen::Unlock;
        self.auth_error = None;
        self.unlock_notice = Some(
            "Server unreachable. Unlock on this device; the server will confirm your key once you're back online."
                .to_owned(),
        );
        self.start_screen_fade();
        Task::none()
    }

    fn refresh_server_backup(&mut self) -> Task<Message> {
        if self.server_backup_in_flight || self.screen != Screen::Workspace {
            return Task::none();
        }
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        self.server_backup_in_flight = true;
        Task::perform(
            async move { api.server_backup_status().await },
            Message::ServerBackupStatusLoaded,
        )
    }

    fn refresh_drive_status(&mut self) -> Task<Message> {
        if self.screen != Screen::Workspace || self.drive_status_in_flight || self.drive_busy {
            return Task::none();
        }
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        self.drive_status_in_flight = true;
        Task::perform(
            async move { api.drive_backup_status().await },
            Message::DriveStatusLoaded,
        )
    }

    fn maybe_confirm_server_check(&mut self) -> Task<Message> {
        if !self.config.server_check_pending
            || self.screen != Screen::Workspace
            || self.server_check_in_flight
        {
            return Task::none();
        }
        if self
            .server_check_retry_at
            .is_some_and(|retry_at| Instant::now() < retry_at)
        {
            return Task::none();
        }
        let (Some(dek), Some(api)) = (self.dek.clone(), self.api.clone()) else {
            return Task::none();
        };
        let epoch = self.auth_epoch;
        self.server_check_in_flight = true;
        self.server_check_retry_at = None;
        Task::perform(
            async move {
                let encoded = dek.to_base64();
                api.unlock_with_timeout(encoded.as_str(), UNLOCK_CONFIRM_TIMEOUT)
                    .await
            },
            move |result| Message::ServerCheckDone { epoch, result },
        )
    }

    fn maybe_server_backup_poll(&mut self) -> Task<Message> {
        if self.screen != Screen::Workspace || self.server_backup_in_flight {
            return Task::none();
        }
        if self
            .server_backup_next_poll
            .is_some_and(|next| Instant::now() < next)
        {
            return Task::none();
        }
        let task = self.refresh_server_backup();
        if self.server_backup_in_flight {
            // While a Drive OAuth round trip is in flight, poll faster so the
            // gate resolves as soon as the browser callback completes.
            let interval = if self
                .server_backup
                .as_ref()
                .is_some_and(|status| status.pending)
            {
                5
            } else {
                30
            };
            self.server_backup_next_poll = Some(Instant::now() + Duration::from_secs(interval));
        }
        task
    }

    fn reload_chats(&mut self) {
        self.chats = self.cache.load_chats().unwrap_or_default();
    }

    fn reload_contacts(&mut self) {
        self.contacts = self.cache.load_contacts().unwrap_or_default();
    }

    fn reload_accounts(&mut self) {
        self.accounts = self.cache.load_accounts().unwrap_or_default();
    }

    fn reload_local_meta(&mut self) {
        self.chat_meta = self
            .cache
            .load_chat_meta()
            .unwrap_or_default()
            .into_iter()
            .map(|meta| (meta.chat_id.clone(), meta))
            .collect();
        self.starred = self
            .cache
            .load_starred()
            .unwrap_or_default()
            .into_iter()
            .collect();
        self.recompute_starred_chats();
        if let Some(chat_id) = self.selected_chat.clone() {
            self.labels_input = self
                .chat_meta
                .get(&chat_id)
                .map(|meta| meta.labels.join(", "))
                .unwrap_or_default();
        }
    }

    fn recompute_starred_chats(&mut self) {
        self.starred_chats.clear();
        for message_id in &self.starred {
            if let Ok(Some(message)) = self.cache.get_message(message_id) {
                self.starred_chats.insert(message.chat_id);
            }
        }
    }

    /// The message menu treats either the server flag or the local cache set
    /// as starred, so a star from another client shows up even before the
    /// cache table is rebuilt.
    #[must_use]
    pub fn is_starred(&self, message: &WireMessage) -> bool {
        message.starred || self.starred.contains(&message.id)
    }

    fn note_star(&mut self, message: &WireMessage) {
        let _ = self.cache.set_starred(&message.id, &message.chat_id, true);
        self.starred.insert(message.id.clone());
        self.starred_chats.insert(message.chat_id.clone());
        if let Some(row) = self.messages.iter_mut().find(|row| row.id == message.id) {
            row.starred = true;
        }
        if let Some(row) = self
            .saved_messages
            .iter_mut()
            .find(|row| row.id == message.id)
        {
            row.starred = true;
        }
    }

    fn note_unstar(&mut self, message_id: &str) {
        self.starred.remove(message_id);
        let _ = self.cache.set_starred(message_id, "", false);
        if let Ok(Some(mut message)) = self.cache.get_message(message_id) {
            message.starred = false;
            let _ = self.cache.upsert_message(&message);
        }
        if let Some(row) = self.messages.iter_mut().find(|row| row.id == message_id) {
            row.starred = false;
        }
        if let Some(row) = self
            .saved_messages
            .iter_mut()
            .find(|row| row.id == message_id)
        {
            row.starred = false;
        }
        self.recompute_starred_chats();
    }

    fn set_star(&mut self, message: WireMessage, starred: bool, from_saved: bool) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            self.toast("Set a server URL first.", ToastTone::Error);
            return Task::none();
        };
        let previous = !starred;
        let mut optimistic = message.clone();
        optimistic.starred = starred;
        let _ = self.cache.upsert_message(&optimistic);
        if starred {
            self.note_star(&optimistic);
        } else {
            self.note_unstar(&optimistic.id);
        }
        if from_saved && !starred {
            self.saved_removing = Some(optimistic.id.clone());
        }
        let message_id = optimistic.id;
        let task_id = message_id.clone();
        Task::perform(
            async move {
                api.set_starred(&message_id, starred)
                    .await
                    .map_err(|error| error.user_message())
            },
            move |result| Message::StarDone {
                message_id: task_id,
                previous,
                from_saved,
                result,
            },
        )
    }

    fn refresh_preferences(&mut self) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            self.preferences_error = Some("Set a server URL first.".to_owned());
            return Task::none();
        };
        self.preferences_loading = true;
        Task::perform(
            async move {
                api.preferences()
                    .await
                    .map_err(|error| error.user_message())
            },
            Message::PreferencesLoaded,
        )
    }

    fn open_saved(&mut self) -> Task<Message> {
        self.workspace_view = WorkspaceView::Saved;
        self.search_focused = false;
        self.close_drawer();
        self.saved_loading = true;
        self.saved_loading_more = false;
        self.saved_error = None;
        self.saved_removing = None;
        self.saved_next = None;
        let Some(api) = self.api.clone() else {
            self.saved_loading = false;
            self.saved_error = Some("Set a server URL first.".to_owned());
            return Task::none();
        };
        Task::perform(
            async move {
                api.saved_messages(SAVED_PAGE_SIZE, 0)
                    .await
                    .map_err(|error| error.user_message())
            },
            |result| Message::SavedLoaded {
                append: false,
                result,
            },
        )
    }

    pub fn chat_meta_for(&self, chat_id: &str) -> ChatMeta {
        self.chat_meta
            .get(chat_id)
            .cloned()
            .unwrap_or_else(|| ChatMeta::new(chat_id))
    }

    /// Flip between Muted and All (used by Ctrl+M and the compact header
    /// control). Mentions stays untouched unless explicitly chosen.
    fn toggle_chat_mute(&mut self, chat_id: String) -> Task<Message> {
        let Some(chat) = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == chat_id)
            .map(|entry| entry.chat.clone())
        else {
            return Task::none();
        };
        let target = if chat.effective_level() == NotificationLevel::None {
            NotificationLevel::All
        } else {
            NotificationLevel::None
        };
        self.set_notification_level(chat_id, target)
    }

    /// Optimistically apply a notification level, PATCH it, then reconcile or
    /// roll back with an honest bridge-propagation hint.
    fn set_notification_level(
        &mut self,
        chat_id: String,
        level: NotificationLevel,
    ) -> Task<Message> {
        if self.mute_busy.as_deref() == Some(chat_id.as_str()) {
            return Task::none();
        }
        let Some(previous) = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == chat_id)
            .map(|entry| entry.chat.clone())
        else {
            return Task::none();
        };
        let Some(api) = self.api.clone() else {
            self.mute_error =
                Some("Connect to the server to change notifications for this chat.".to_owned());
            return Task::none();
        };
        let optimistic = optimistic_chat(&previous, level);
        let _ = self.cache.upsert_chat(&optimistic);
        if let Some(entry) = self.chats.iter_mut().find(|entry| entry.chat.id == chat_id) {
            entry.chat = optimistic;
        }
        self.set_local_mute(&chat_id, level == NotificationLevel::None);
        self.mute_busy = Some(chat_id.clone());
        self.mute_error = None;
        self.mute_notice = None;
        let call_chat = chat_id.clone();
        Task::perform(
            async move {
                // Send the legacy `muted` flag alongside the level so old
                // servers still apply on/off; new servers let the explicit
                // notification_level win.
                let patch = ChatUpdateRequest {
                    muted: Some(level == NotificationLevel::None),
                    notification_level: Some(level),
                };
                api.update_chat(&call_chat, &patch)
                    .await
                    .map_err(|error| error.user_message())
            },
            move |result| Message::ChatMuteDone {
                chat_id,
                requested: level,
                previous,
                result,
            },
        )
    }

    /// Keep the local-only mirror aligned with the effective mute. The stored
    /// `Chat.muted` flag is deliberately left alone: it is the user's local
    /// mute flag, so overwriting it with an effective platform mute would
    /// break `muted_until` expiry (`none` with `muted=false` returns to `all`
    /// once the deadline passes).
    fn set_local_mute(&mut self, chat_id: &str, muted: bool) {
        let mut meta = self.chat_meta_for(chat_id);
        if meta.muted != muted {
            meta.muted = muted;
            let _ = self.cache.upsert_chat_meta(&meta);
            self.chat_meta.insert(chat_id.to_owned(), meta);
        }
    }

    /// Drop a deleted/merged chat from every in-memory view: local metadata,
    /// saved rows, search hits, and the starred caches. The cache rows are
    /// already removed by `sync::apply_*`, so reload starred ids from it.
    fn forget_chat_locally(&mut self, chat_id: &str) {
        self.remote_typing.clear_chat(chat_id);
        self.chat_meta.remove(chat_id);
        let removed_saved = self
            .saved_messages
            .iter()
            .filter(|message| message.chat_id == chat_id)
            .count();
        if removed_saved > 0 {
            self.saved_messages
                .retain(|message| message.chat_id != chat_id);
            if let Some(next) = self.saved_next.as_mut() {
                *next = next.saturating_sub(removed_saved as u32);
            }
        }
        self.search_results
            .retain(|message| message.chat_id != chat_id);
        self.starred_chats.remove(chat_id);
        self.starred = self
            .cache
            .load_starred()
            .unwrap_or_default()
            .into_iter()
            .collect();
        self.recompute_starred_chats();
    }

    /// Remove pending mention refs whose standalone `@Name` was edited out of
    /// the composer text, and drop `pending_mention_all` when `@all` is gone.
    fn prune_pending_mentions(&mut self, text: &str) {
        let lower = text.to_lowercase();
        self.pending_mentions.retain(|participant| {
            participant
                .mention_name()
                .is_some_and(|name| contains_at_token(&lower, &name.to_lowercase()))
        });
        if self.pending_mention_all && !contains_at_token(&lower, "all") {
            self.pending_mention_all = false;
        }
    }

    /* --------------------------------------------------------------------- */
    /* Unified New chat                                                      */
    /* --------------------------------------------------------------------- */

    /// Invalidate the New-chat dialog lifecycle: stale search/start responses
    /// are ignored and any half-finished busy row lock is released.
    fn cancel_new_chat_state(&mut self) {
        self.new_chat_epoch = self.new_chat_epoch.wrapping_add(1);
        self.new_chat_busy_key = None;
        self.new_chat_row_error = None;
        self.new_chat_loading = false;
    }

    fn open_new_chat(&mut self) -> Task<Message> {
        self.workspace_view = WorkspaceView::NewChat;
        self.search_focused = false;
        self.close_drawer();
        self.cancel_new_chat_state();
        self.new_chat_query.clear();
        self.new_chat_response = None;
        self.new_chat_error = None;
        self.new_chat_token = self.new_chat_token.wrapping_add(1);
        self.new_chat_search()
    }

    fn new_chat_query_changed(&mut self, value: String) -> Task<Message> {
        let capped: String = value.chars().take(256).collect();
        self.new_chat_query = capped;
        self.cancel_new_chat_state();
        self.new_chat_token = self.new_chat_token.wrapping_add(1);
        let token = self.new_chat_token;
        self.new_chat_response = None;
        self.new_chat_error = None;
        let normalized = normalize_new_chat_query(&self.new_chat_query);
        if normalized.is_empty() {
            return self.new_chat_search();
        }
        self.new_chat_loading = true;
        Task::perform(
            async move {
                tokio::time::sleep(Duration::from_millis(DIRECTORY_DEBOUNCE_MS)).await;
            },
            move |()| Message::NewChatDebounced { token },
        )
    }

    fn new_chat_debounced(&mut self, token: u64) -> Task<Message> {
        if token != self.new_chat_token || self.workspace_view != WorkspaceView::NewChat {
            return Task::none();
        }
        self.new_chat_search()
    }

    fn new_chat_retry(&mut self) -> Task<Message> {
        self.cancel_new_chat_state();
        self.new_chat_token = self.new_chat_token.wrapping_add(1);
        self.new_chat_error = None;
        self.new_chat_search()
    }

    fn new_chat_search(&mut self) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            self.new_chat_loading = false;
            self.new_chat_error = Some("Set a server URL first.".to_owned());
            return Task::none();
        };
        let token = self.new_chat_token;
        let normalized = normalize_new_chat_query(&self.new_chat_query);
        self.new_chat_loading = true;
        self.new_chat_error = None;
        Task::perform(
            async move {
                let query = (!normalized.is_empty()).then_some(normalized.as_str());
                api.directory_search(query, None, None)
                    .await
                    .map_err(|error| new_chat_error_message(&error))
            },
            move |result| Message::NewChatSearchDone { token, result },
        )
    }

    fn new_chat_search_done(
        &mut self,
        token: u64,
        result: Result<DirectorySearchResponse, String>,
    ) -> Task<Message> {
        if token != self.new_chat_token {
            return Task::none();
        }
        self.new_chat_loading = false;
        match result {
            Ok(response) => {
                self.new_chat_response = Some(response);
                self.new_chat_error = None;
            }
            Err(error) => {
                self.new_chat_response = None;
                self.new_chat_error = Some(error);
            }
        }
        Task::none()
    }

    fn new_chat_activate(&mut self, key: String, contact: DirectoryContact) -> Task<Message> {
        match resolve_contact_action(&contact) {
            "open" => {
                if let Some(chat_id) = contact.chat_id {
                    return self.open_chat_from_new_chat(chat_id);
                }
                Task::none()
            }
            "create" => {
                if self.new_chat_busy_key.is_some() {
                    return Task::none();
                }
                let Some(api) = self.api.clone() else {
                    self.new_chat_row_error =
                        Some((key, "Connect to the server to start a chat.".to_owned()));
                    return Task::none();
                };
                let Some(payload) = build_direct_start_payload(&contact) else {
                    self.new_chat_row_error =
                        Some((key, "This source can't start a new chat.".to_owned()));
                    return Task::none();
                };
                let epoch = self.new_chat_epoch;
                self.new_chat_busy_key = Some(key.clone());
                self.new_chat_row_error = None;
                Task::perform(
                    async move {
                        api.start_direct_chat(&payload)
                            .await
                            .map(|response| response.chat)
                            .map_err(|error| new_chat_error_message(&error))
                    },
                    move |result| Message::NewChatRowDone { epoch, key, result },
                )
            }
            _ => Task::none(),
        }
    }

    fn new_chat_start_local(&mut self, key: String, username: String) -> Task<Message> {
        if self.new_chat_busy_key.is_some() {
            return Task::none();
        }
        let Some(api) = self.api.clone() else {
            self.new_chat_row_error =
                Some((key, "Connect to the server to start a chat.".to_owned()));
            return Task::none();
        };
        let epoch = self.new_chat_epoch;
        self.new_chat_busy_key = Some(key.clone());
        self.new_chat_row_error = None;
        Task::perform(
            async move {
                api.open_direct_chat(&username)
                    .await
                    .map_err(|error| new_chat_error_message(&error))
            },
            move |result| Message::NewChatRowDone { epoch, key, result },
        )
    }

    fn new_chat_row_done(
        &mut self,
        epoch: u64,
        key: String,
        result: Result<Chat, String>,
    ) -> Task<Message> {
        if epoch != self.new_chat_epoch || self.workspace_view != WorkspaceView::NewChat {
            if self.new_chat_busy_key.as_deref() == Some(key.as_str()) {
                self.new_chat_busy_key = None;
            }
            return Task::none();
        }
        if self.new_chat_busy_key.as_deref() == Some(key.as_str()) {
            self.new_chat_busy_key = None;
        }
        match result {
            Ok(chat) => {
                let _ = self.cache.upsert_chat(&chat);
                self.reload_chats();
                self.new_chat_row_error = None;
                self.open_chat_from_new_chat(chat.id)
            }
            Err(error) => {
                self.new_chat_row_error = Some((key, error));
                Task::none()
            }
        }
    }

    fn open_chat_from_new_chat(&mut self, chat_id: String) -> Task<Message> {
        self.workspace_view = WorkspaceView::Conversation;
        self.cancel_new_chat_state();
        let select = self.select_chat(chat_id.clone());
        let known = self.chats.iter().any(|entry| entry.chat.id == chat_id);
        if known {
            return select;
        }
        let Some(api) = self.api.clone() else {
            return select;
        };
        let task_chat = chat_id.clone();
        let fetch = Task::perform(
            async move {
                match tokio::time::timeout(Duration::from_secs(15), api.chat(&task_chat)).await {
                    Ok(result) => result.map_err(|error| new_chat_error_message(&error)),
                    Err(_) => Err("Loading the chat took too long. Try again.".to_owned()),
                }
            },
            move |result| Message::ChatInfoLoaded { chat_id, result },
        );
        Task::batch([select, fetch])
    }

    fn sync_custom_palette_input(&mut self) {
        let raw = self
            .preferences
            .get("messaging.custom_emoji_palette")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        let palette = CustomEmojiPalette::parse(raw);
        self.custom_palette_input = palette.quick.join(" ");
        self.custom_palette_enabled = palette.enabled;
    }

    pub fn custom_quick_emojis(&self) -> Vec<String> {
        let raw = self
            .preferences
            .get("messaging.custom_emoji_palette")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        CustomEmojiPalette::parse(raw)
            .active_quick()
            .unwrap_or_else(|| {
                ["👍", "❤️", "😂", "🎉", "👀", "🙏"]
                    .iter()
                    .map(|emoji| (*emoji).to_owned())
                    .collect()
            })
    }

    pub fn account_for(&self, account_id: Option<&str>) -> Option<&BridgeAccount> {
        let account_id = account_id?;
        self.accounts
            .iter()
            .find(|account| account.id == account_id)
    }

    /// Mirror the server's single-account adoption: an account-scoped chat
    /// uses its owner; an account-less legacy chat adopts the one connected
    /// account of the same source, and stays ambiguous with zero or several.
    pub fn account_for_chat(&self, chat: &Chat) -> Option<&BridgeAccount> {
        if let Some(account) = self.account_for(chat.account_id.as_deref()) {
            return Some(account);
        }
        if chat.account_id.is_some() || matches!(chat.source.as_str(), "local" | "sms") {
            return None;
        }
        let mut candidates = self
            .accounts
            .iter()
            .filter(|account| account.source == chat.source && account.is_linked());
        let first = candidates.next()?;
        candidates.next().is_none().then_some(first)
    }

    pub fn capabilities_for_chat(&self, chat: &Chat) -> Capabilities {
        let account = self.account_for_chat(chat);
        let info = self.sources.iter().find(|info| info.id == chat.source);
        let mut capabilities =
            ppipac_desktop_core::models::capabilities_for(&chat.source, account, info);
        // A 1:1 ppipac room mirrors receipts, edits, deletes and reactions
        // into the other account's own vault; the lobby has no single peer and
        // stays text-only.
        if chat.source == "local" && chat.kind == "direct" {
            capabilities.read_receipts = true;
            capabilities.edits = true;
            capabilities.deletes = true;
            capabilities.reactions = true;
            capabilities.mentions = true;
        }
        capabilities
    }

    pub fn selected_capabilities(&self) -> Capabilities {
        self.selected_chat()
            .map(|chat| self.capabilities_for_chat(chat))
            .unwrap_or_else(|| Capabilities::for_source("local"))
    }

    pub fn capabilities_for_message(&self, message: &WireMessage) -> Capabilities {
        if let Some(account) = self.account_for(message.account_id.as_deref()) {
            let caps = account.effective_capabilities();
            if !caps.is_empty() {
                return caps;
            }
        }
        if let Some(chat) = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == message.chat_id)
            .map(|entry| &entry.chat)
        {
            return self.capabilities_for_chat(chat);
        }
        Capabilities::for_source(&message.source)
    }

    /// Whether the message action row may offer "Reply privately".
    #[must_use]
    pub fn can_reply_privately_for(&self, message: &WireMessage, caps: &Capabilities) -> bool {
        let Some(chat) = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == message.chat_id)
            .map(|entry| &entry.chat)
            .or_else(|| self.selected_chat())
        else {
            return false;
        };
        let me = self.user.as_ref().map(|user| user.id.as_str());
        private_reply::can_reply_privately(caps, &chat.kind, &chat.source, message, me)
    }

    fn refresh_sources(&mut self) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        Task::perform(
            async move { api.sources().await.map_err(|error| error.user_message()) },
            Message::SourcesDone,
        )
    }

    fn refresh_accounts(&mut self) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        Task::perform(
            async move { api.accounts().await.map_err(|error| error.user_message()) },
            Message::AccountsDone,
        )
    }

    fn submit_account(&mut self) -> Task<Message> {
        let Some(form) = self.account_form.clone() else {
            return Task::none();
        };
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        let fields = self.credential_fields(&form.source);
        let display_name = match validate_display_name(&form.display_name) {
            Ok(name) => name,
            Err(error) => {
                self.account_error = Some(error);
                return Task::none();
            }
        };
        if form.mode == "user" && !supports_user_mode(&fields) {
            self.account_error =
                Some("This source can only sign in with a bot or API token.".to_owned());
            return Task::none();
        }
        let credentials = match build_credentials_for_mode(&fields, &form.values, &form.mode) {
            Ok(credentials) => credentials,
            Err(missing) => {
                self.account_error = Some(format!(
                    "Fill in the required fields: {}.",
                    missing.join(", ")
                ));
                return Task::none();
            }
        };
        if credentials.is_empty() && !fields.is_empty() {
            self.account_error =
                Some("This source needs credentials before it can connect.".to_owned());
            return Task::none();
        }
        self.account_error = None;
        let source = form.source.clone();
        Task::perform(
            async move {
                api.create_account(&AccountCreateRequest {
                    source,
                    display_name,
                    credentials,
                })
                .await
                .map_err(|error| error.user_message())
            },
            Message::AccountCreated,
        )
    }

    /// Credential fields for a source: the server's shape, or the local
    /// Discord fallback when `/sources` was not available.
    fn credential_fields(&self, source: &str) -> Vec<CredentialField> {
        let remote = self
            .sources
            .iter()
            .find(|info| info.id == source)
            .map(|info| info.credential_fields.clone())
            .unwrap_or_default();
        if remote.is_empty() {
            default_credential_fields(source)
        } else {
            remote
        }
    }

    /// Link a Discord account by QR code: create the user-mode account first,
    /// then ask the server for a ticket the phone app can scan.
    fn start_qr_login(&mut self) -> Task<Message> {
        let Some(form) = self.account_form.clone() else {
            return Task::none();
        };
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        if !supports_qr_login(&form.source) {
            self.account_error = Some("This source does not offer a QR sign-in.".to_owned());
            return Task::none();
        }
        let display_name = match validate_display_name(&form.display_name) {
            Ok(name) => name,
            Err(error) => {
                self.account_error = Some(error);
                return Task::none();
            }
        };
        self.account_error = None;
        let source = form.source.clone();
        Task::perform(
            async move {
                let account = api
                    .create_account(&AccountCreateRequest {
                        source,
                        display_name,
                        credentials: qr_credentials(),
                    })
                    .await
                    .map_err(|error| error.user_message())?;
                let start = api
                    .start_login_qr(&account.id)
                    .await
                    .map_err(|error| error.user_message())?;
                Ok((account, start))
            },
            Message::QrLoginStarted,
        )
    }

    fn schedule_qr_poll(&mut self) -> Task<Message> {
        if self.account_login.is_none() {
            return Task::none();
        }
        Task::perform(async {}, |()| Message::QrPoll)
    }

    fn start_account_login(&mut self) -> Task<Message> {
        let Some(login) = &mut self.account_login else {
            return Task::none();
        };
        if login.busy {
            return Task::none();
        }
        login.busy = true;
        login.error = None;
        let account_id = login.account_id.clone();
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        Task::perform(
            async move {
                api.start_account_login(&account_id)
                    .await
                    .map_err(|error| error.user_message())
            },
            Message::LoginStarted,
        )
    }

    fn verify_account_login(&mut self) -> Task<Message> {
        let Some(login) = &mut self.account_login else {
            return Task::none();
        };
        if login.busy {
            return Task::none();
        }
        let body = match login.phase {
            LoginPhase::Code => {
                let code = login.code.trim();
                if code.is_empty() {
                    login.error = Some("Enter the code first.".to_owned());
                    return Task::none();
                }
                AccountLoginVerifyRequest {
                    code: Some(code.to_owned()),
                    ..Default::default()
                }
            }
            LoginPhase::Password => {
                if login.password.is_empty() {
                    login.error = Some("Enter the password first.".to_owned());
                    return Task::none();
                }
                AccountLoginVerifyRequest {
                    password: Some(login.password.clone()),
                    ..Default::default()
                }
            }
            LoginPhase::Browser => {
                let raw = login.cookies.clone();
                match snapchat_login_body(&raw, login.user_agent.as_deref()) {
                    Ok(body) => body,
                    Err(error) => {
                        login.error = Some(error);
                        return Task::none();
                    }
                }
            }
            LoginPhase::Start | LoginPhase::Connected | LoginPhase::Error => {
                return Task::none();
            }
        };
        login.busy = true;
        login.error = None;
        let account_id = login.account_id.clone();
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        Task::perform(
            async move {
                api.verify_account_login(&account_id, &body)
                    .await
                    .map_err(|error| error.user_message())
            },
            Message::LoginVerified,
        )
    }

    fn submit_poll(&mut self) -> Task<Message> {
        let Some(form) = self.poll_form.clone() else {
            return Task::none();
        };
        if self.poll_busy {
            return Task::none();
        }
        let question = match poll_question(&form.question) {
            Ok(question) => question,
            Err(error) => {
                self.poll_error = Some(error);
                return Task::none();
            }
        };
        let options = match poll_options(&form.options) {
            Ok(options) => options,
            Err(error) => {
                self.poll_error = Some(error);
                return Task::none();
            }
        };
        let form_chat = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == form.chat_id)
            .map(|entry| entry.chat.clone());
        let (native, source) = match &form_chat {
            Some(chat) => {
                let caps = self.capabilities_for_chat(chat);
                let account_backed = self.account_for_chat(chat).is_some();
                let native = chat.native_polls.unwrap_or_else(|| {
                    caps.can_create_native_poll() && (account_backed || chat.source == "whatsapp")
                });
                (native, chat.source.clone())
            }
            None => (false, "local".to_owned()),
        };
        let expires_at =
            match poll_expiry_for_form(native, &source, &form.expires_hours, Utc::now()) {
                Ok(expires_at) => expires_at,
                Err(error) => {
                    self.poll_error = Some(error);
                    return Task::none();
                }
            };
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        self.poll_busy = true;
        self.poll_error = None;
        Task::perform(
            async move {
                api.create_poll(
                    &form.chat_id,
                    &PollCreateRequest {
                        question,
                        options,
                        multiple: form.multiple,
                        anonymous: form.anonymous,
                        expires_at,
                    },
                )
                .await
                .map_err(|error| error.user_message())
            },
            Message::PollCreated,
        )
    }

    fn submit_vote(&mut self, message_id: String, option_ids: Vec<String>) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        if self.poll_busy {
            return Task::none();
        }
        self.poll_busy = true;
        let task_id = message_id.clone();
        Task::perform(
            async move {
                api.vote_poll(&message_id, &option_ids)
                    .await
                    .map_err(|error| error.user_message())
            },
            move |result| Message::VoteDone {
                message_id: task_id,
                result,
            },
        )
    }

    fn poll_context_for(&self, message_id: &str) -> Option<(Poll, String, bool)> {
        let message = self
            .messages
            .iter()
            .find(|message| message.id == message_id)
            .cloned()
            .or_else(|| self.cache.get_message(message_id).ok().flatten());
        let poll = message
            .as_ref()
            .and_then(|message| message.poll.clone())
            .or_else(|| self.cache.load_poll(message_id).ok().flatten())?;
        let source = message
            .as_ref()
            .and_then(|message| {
                self.chats
                    .iter()
                    .find(|entry| entry.chat.id == message.chat_id)
                    .map(|entry| entry.chat.source.clone())
                    .or_else(|| Some(message.source.clone()))
            })
            .or_else(|| self.selected_chat().map(|chat| chat.source.clone()))
            .unwrap_or_else(|| "local".to_owned());
        let me = self
            .user
            .as_ref()
            .map(|user| user.id.as_str())
            .unwrap_or("you");
        let is_mine = message
            .as_ref()
            .is_some_and(|message| message.is_outgoing() || message.sender_id == me);
        Some((poll, source, is_mine))
    }

    fn apply_poll_action(&mut self, message_id: &str, action: PollActionResult) {
        if let Some(message) = action.clone().into_message() {
            let _ = self.cache.upsert_message(&message);
            return;
        }
        if let Some(poll) = action.into_poll() {
            let _ = self.cache.apply_poll(message_id, &poll);
        }
    }

    fn export_conversation(&mut self) -> Task<Message> {
        if backup::server_backup_gate_open(true, self.server_backup.as_ref())
            || self
                .server_backup
                .as_ref()
                .is_some_and(|status| status.pending)
        {
            self.toast(backup::COPY_EXPORT_BLOCKED, ToastTone::Error);
            return Task::none();
        }
        let Some(chat) = self.selected_chat().cloned() else {
            return Task::none();
        };
        let messages = self.cache.load_all_messages(&chat.id).unwrap_or_default();
        Task::perform(
            async move {
                let dir =
                    ConfigStore::default_export_dir().map_err(|error| error.user_message())?;
                tokio::fs::create_dir_all(&dir)
                    .await
                    .map_err(|error| format!("Could not create the export folder: {error}"))?;
                let safe_title: String = chat
                    .title
                    .chars()
                    .map(|character| {
                        if character.is_alphanumeric() || character == '-' || character == '_' {
                            character
                        } else {
                            '-'
                        }
                    })
                    .take(60)
                    .collect();
                let stamp = Utc::now().format("%Y%m%d-%H%M%S");
                let path = dir.join(format!("{safe_title}-{stamp}.json"));
                let document = serde_json::json!({
                    "chat": chat,
                    "messages": messages,
                    "exported_at": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
                    "note": "Exported locally by the ppipac desktop client. Deleted content stays redacted.",
                });
                let bytes = serde_json::to_vec_pretty(&document)
                    .map_err(|error| format!("Could not serialize the export: {error}"))?;
                tokio::fs::write(&path, bytes)
                    .await
                    .map_err(|error| format!("Could not write the export: {error}"))?;
                Ok(path.to_string_lossy().into_owned())
            },
            Message::ExportDone,
        )
    }

    pub fn filtered_chats(&self) -> Vec<&ChatWithLastMessage> {
        let query = self.search.trim().to_lowercase();
        let mut chats: Vec<&ChatWithLastMessage> = self
            .chats
            .iter()
            .filter(|entry| {
                if let Some(source) = &self.source_filter {
                    if &entry.chat.source != source {
                        return false;
                    }
                }
                if let Some(account_id) = &self.account_filter {
                    if entry.chat.account_id.as_deref() != Some(account_id.as_str()) {
                        return false;
                    }
                }
                let meta = self.chat_meta.get(&entry.chat.id);
                let archived = meta.is_some_and(|meta| meta.archived) || entry.chat.archived;
                match self.filter {
                    Filter::Archived => archived,
                    Filter::Starred => !archived && self.starred_chats.contains(&entry.chat.id),
                    Filter::Unread => !archived && entry.chat.unread_count > 0,
                    Filter::All => !archived,
                }
            })
            .filter(|entry| {
                if query.is_empty() {
                    return true;
                }
                if entry.chat.title.to_lowercase().contains(&query)
                    || entry
                        .chat
                        .last_message_preview
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains(&query)
                    || entry
                        .last_message
                        .as_ref()
                        .and_then(|message| message.text.as_deref())
                        .unwrap_or("")
                        .to_lowercase()
                        .contains(&query)
                {
                    return true;
                }
                self.search_results
                    .iter()
                    .any(|message| message.chat_id == entry.chat.id)
            })
            .collect();
        chats.sort_by(|left, right| {
            let left_pinned = self
                .chat_meta
                .get(&left.chat.id)
                .is_some_and(|meta| meta.pinned);
            let right_pinned = self
                .chat_meta
                .get(&right.chat.id)
                .is_some_and(|meta| meta.pinned);
            right_pinned
                .cmp(&left_pinned)
                .then_with(|| activity_key(right).cmp(activity_key(left)))
                .then_with(|| left.chat.id.cmp(&right.chat.id))
        });
        chats
    }

    fn select_chat(&mut self, chat_id: String) -> Task<Message> {
        self.stop_voice_playback();
        self.stop_transcript_polls();
        if let Some(previous) = self.selected_chat.clone() {
            let text = self.composer.text();
            let _ = self.cache.set_draft(&previous, &text);
            if previous != chat_id {
                self.remote_typing.clear_chat(&previous);
            }
        }
        self.selected_chat = Some(chat_id.clone());
        self.workspace_view = WorkspaceView::Conversation;
        self.close_drawer();
        self.search_focused = false;
        self.reply_to = None;
        self.pending_private_reply = None;
        self.private_reply_opening = None;
        self.private_reply_epoch = self.private_reply_epoch.wrapping_add(1);
        self.editing = None;
        self.thread_root = None;
        self.poll_form = None;
        self.poll_error = None;
        self.poll_selections.clear();
        self.poll_votes_open = None;
        self.mute_error = None;
        self.mute_notice = None;
        self.reaction_picker = None;
        self.pin_picker = None;
        self.pin_busy = None;
        self.pin_error = None;
        self.pinned_index = 0;
        self.highlight_message_id = None;
        self.highlight_until = None;
        self.reply_targets.clear();
        self.reply_context_requested.clear();
        self.mention_picker_open = false;
        self.participants_loading = false;
        self.participants_chat = None;
        self.participants.clear();
        self.pending_mentions.clear();
        self.pending_mention_all = false;
        self.upload_epoch = self.upload_epoch.wrapping_add(1);
        self.pending_attachment = None;
        self.uploading = None;
        self.view_once = false;
        self.attach_open = false;
        self.composer = self
            .cache
            .draft(&chat_id)
            .ok()
            .flatten()
            .map_or_else(text_editor::Content::new, |draft| {
                text_editor::Content::with_text(&draft)
            });
        self.labels_input = self
            .chat_meta
            .get(&chat_id)
            .map(|meta| meta.labels.join(", "))
            .unwrap_or_default();
        self.messages = self.cache.load_all_messages(&chat_id).unwrap_or_default();
        sync::sort_messages(&mut self.messages);
        self.merge_transcripts_from_messages();
        self.has_more = true;
        self.loading_messages = true;
        let task = self.ensure_media(MediaRefreshReason::UserInitiated);
        let read = self.mark_read_if_needed();
        let focus = Task::none();
        let replies = self.schedule_reply_context();

        let Some(api) = self.api.clone() else {
            return Task::batch([task, read, focus, replies]);
        };
        let requested_chat = chat_id.clone();
        let load = Task::perform(
            async move {
                api.messages(&chat_id, None, 50, false)
                    .await
                    .map_err(|error| error.user_message())
            },
            move |result| Message::MessagesDone {
                chat_id: requested_chat,
                older: false,
                result,
            },
        );
        Task::batch([task, read, focus, load, replies])
    }

    /// Schedule at most a few lazy context lookups for replies whose target is
    /// neither in the loaded page nor already hydrated. Failed/unavailable
    /// targets stay on the honest placeholder and are not retried in a loop.
    fn schedule_reply_context(&mut self) -> Task<Message> {
        let (Some(chat_id), Some(api)) = (self.selected_chat.clone(), self.api.clone()) else {
            return Task::none();
        };
        let candidates = reply_quote::plan_reply_context_targets(
            &self.messages,
            &self.reply_context_requested,
            4,
        );
        if candidates.is_empty() {
            return Task::none();
        }
        let mut tasks = Vec::new();
        for target_id in candidates {
            if self.reply_targets.contains_key(&target_id)
                || self.cache.get_message(&target_id).ok().flatten().is_some()
            {
                continue;
            }
            self.reply_context_requested.insert(target_id.clone());
            let target_for_request = target_id.clone();
            let target_for_event = target_id;
            let request_chat = chat_id.clone();
            let client = api.clone();
            tasks.push(Task::perform(
                async move {
                    client
                        .message_context(&target_for_request, 0, 0)
                        .await
                        .map_err(|error| error.user_message())
                },
                move |result| Message::ReplyContextLoaded {
                    chat_id: request_chat.clone(),
                    target_id: target_for_event.clone(),
                    result,
                },
            ));
        }
        Task::batch(tasks)
    }

    fn reload_selected_messages(&mut self) {
        let Some(chat_id) = self.selected_chat.clone() else {
            self.messages.clear();
            return;
        };
        let previous_ready: HashMap<String, String> = self
            .messages
            .iter()
            .filter_map(|message| {
                let media = message.media.as_ref()?;
                let text = media
                    .transcription
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())?;
                Some((message.id.clone(), text.to_owned()))
            })
            .collect();
        self.messages = self.cache.load_all_messages(&chat_id).unwrap_or_default();
        sync::sort_messages(&mut self.messages);
        // Older servers or stale in-flight pages may omit transcription
        // fields; keep an already visible local transcript instead of
        // downgrading the card back to "Transcribe".
        let mut restored = Vec::new();
        for message in &mut self.messages {
            let Some(text) = previous_ready.get(&message.id) else {
                continue;
            };
            let Some(media) = message.media.as_mut() else {
                continue;
            };
            if media.kind != "audio" {
                continue;
            }
            let has_text = media
                .transcription
                .as_deref()
                .is_some_and(|value| !value.trim().is_empty());
            if !has_text {
                media.transcription = Some(text.clone());
                media.transcription_status = Some("ready".to_owned());
                restored.push(message.clone());
            }
        }
        for message in restored {
            let _ = self.cache.upsert_message(&message);
        }
        self.merge_transcripts_from_messages();
    }

    /// True when the workspace has been idle long enough to lock the vault.
    /// `0` disables the idle lock.
    fn auto_lock_due(&self) -> bool {
        let minutes = self
            .preferences
            .get("system.auto_lock_minutes")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(0);
        self.screen == Screen::Workspace && idle_lock_due(minutes, idle_for())
    }

    /// The desktop equivalent of `navigator.onLine`: only auto-flush while
    /// signed in, unlocked, and connected to the server.
    fn outbox_can_auto_send(&self) -> bool {
        self.screen == Screen::Workspace
            && self.user.is_some()
            && self.dek.is_some()
            && self
                .config
                .token
                .as_deref()
                .is_some_and(|token| !token.trim().is_empty())
            && self.api.is_some()
            && (matches!(self.sync_state, SyncState::Live)
                || matches!(self.ws_state, WsState::Live))
    }

    fn refresh_outbox_status(&mut self) {
        let mut queued = 0;
        let mut stalled = 0;
        let mut paused = 0;
        let messages = self
            .cache
            .load_outgoing_unsettled_messages()
            .unwrap_or_default();
        let now = Utc::now();
        for message in &messages {
            if outbox::is_paused(message) {
                paused += 1;
            } else if auto_retry_eligible(message) {
                queued += 1;
                if outbox::queued_row_stalled(message, now) {
                    stalled += 1;
                }
            }
        }
        // Reset per-row backoff state once a row settles (success/delete).
        let unsettled: HashSet<&str> = messages
            .iter()
            .flat_map(|message| {
                std::iter::once(message.id.as_str()).chain(message.client_id.as_deref())
            })
            .collect();
        self.outbox_attempts
            .retain(|key, _| unsettled.contains(key.as_str()));
        self.outbox_retry_after
            .retain(|key, _| unsettled.contains(key.as_str()));
        self.outbox_queued_count = queued;
        self.outbox_stalled_count = stalled;
        self.outbox_paused_count = paused;
    }

    fn requeue_cached_failed_outbox(&mut self) {
        match sync::requeue_retryable_outbox_failed(&self.cache) {
            Ok(0) => {}
            Ok(_) => {
                self.reload_selected_messages();
                self.reload_chats();
                self.refresh_outbox_status();
            }
            Err(error) => {
                eprintln!("ppipac: could not requeue failed outbox rows: {error}");
            }
        }
    }

    /// Promote paused auth/locked rows back to the queue only when auth state
    /// actually changes (unlock, sign-in, session restore — `enter_workspace`).
    /// Sync/bootstrap passes deliberately leave paused rows alone.
    fn resume_paused_outbox(&mut self) {
        if self.screen != Screen::Workspace || self.user.is_none() || self.dek.is_none() {
            return;
        }
        if let Ok(resumed) = sync::resume_outbox_paused(&self.cache) {
            if resumed > 0 {
                self.outbox_attempts.clear();
                self.outbox_retry_after.clear();
            }
        }
        self.refresh_outbox_status();
    }

    fn next_outbox_attempt(&mut self, key: &str) -> u32 {
        let attempts = self.outbox_attempts.entry(key.to_owned()).or_insert(0);
        *attempts = attempts.saturating_add(1);
        *attempts
    }

    /// Single sequential worker: pick the oldest retryable row and resend it
    /// with its original client_id via `retry_failed`. Network failures set a
    /// backoff gate; reconnects clear it.
    fn maybe_auto_retry(&mut self) -> Task<Message> {
        if self.send_in_flight || self.outbox_retrying || !self.outbox_can_auto_send() {
            return Task::none();
        }
        let now = Instant::now();
        let messages: Vec<WireMessage> = self
            .cache
            .load_outgoing_unsettled_messages()
            .unwrap_or_default()
            .into_iter()
            .filter(|message| {
                !self.failed_tombstones.contains(&message.id)
                    && message
                        .client_id
                        .as_deref()
                        .is_none_or(|id| !self.failed_tombstones.contains(id))
            })
            .collect();
        let Some(candidate) =
            select_retry_candidate(&messages, &self.outbox_retry_after, now).cloned()
        else {
            self.refresh_outbox_status();
            return Task::none();
        };
        let message_id = candidate.id.clone();
        self.failed_retry_errors.remove(&message_id);
        let task = self.retry_failed(&message_id);
        if self.send_in_flight {
            self.outbox_retrying = true;
            self.refresh_outbox_status();
            task
        } else {
            // `retry_failed` rejected the candidate (e.g. missing companion).
            // Back off instead of spinning on the same row.
            self.failed_retry_errors.remove(&message_id);
            self.outbox_retry_after.insert(
                message_id.clone(),
                Instant::now() + outbox::retry_backoff(1),
            );
            Task::none()
        }
    }

    fn mark_read_if_needed(&mut self) -> Task<Message> {
        let (Some(chat_id), Some(api)) = (self.selected_chat.clone(), self.api.clone()) else {
            return Task::none();
        };
        let has_unread = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == chat_id)
            .is_some_and(|entry| entry.chat.unread_count > 0);
        if let Some(entry) = self.chats.iter_mut().find(|entry| entry.chat.id == chat_id) {
            entry.chat.unread_count = 0;
        }
        let _ = self.cache.set_unread(&chat_id, 0);
        let _ = has_unread;
        Task::perform(async move { api.mark_read(&chat_id).await }, |_| {
            Message::Noop
        })
    }

    fn typing_task(&mut self) -> Task<Message> {
        let (Some(chat_id), Some(api)) = (self.selected_chat.clone(), self.api.clone()) else {
            return Task::none();
        };
        let should_send = self
            .typing_sent_at
            .is_none_or(|at| at.elapsed() > TYPING_DEBOUNCE);
        if !should_send {
            return Task::none();
        }
        self.typing_sent_at = Some(Instant::now());
        Task::perform(async move { api.typing(&chat_id, true).await }, |_| {
            Message::Noop
        })
    }

    fn typing_stop_task(&mut self) -> Task<Message> {
        let Some(sent_at) = self.typing_sent_at else {
            return Task::none();
        };
        let idle = self
            .last_composer_at
            .is_none_or(|at| at.elapsed() > TYPING_TTL);
        if !idle || sent_at.elapsed() < TYPING_DEBOUNCE {
            return Task::none();
        }
        let (Some(chat_id), Some(api)) = (self.selected_chat.clone(), self.api.clone()) else {
            return Task::none();
        };
        self.typing_sent_at = None;
        Task::perform(async move { api.typing(&chat_id, false).await }, |_| {
            Message::Noop
        })
    }

    fn send_current(&mut self) -> Task<Message> {
        if self.editing.is_some() {
            return self.submit_edit();
        }
        let text = self.composer.text().trim().to_owned();
        self.prune_pending_mentions(&text);
        let attachment = self.pending_attachment.clone();
        if text.is_empty() && attachment.is_none() {
            return Task::none();
        }
        if self.uploading.is_some() {
            self.toast("Wait for the file to finish uploading.", ToastTone::Info);
            return Task::none();
        }
        let (Some(chat_id), Some(api)) = (self.selected_chat.clone(), self.api.clone()) else {
            self.toast("Open a conversation first.", ToastTone::Error);
            return Task::none();
        };

        let private_reply_draft = self.pending_private_reply.clone();
        let reply_to = if private_reply_draft.is_some() {
            None
        } else {
            self.reply_to.as_ref().map(|message| message.id.clone())
        };
        let view_once = self.view_once && attachment.is_some();
        let kind = attachment
            .as_ref()
            .map(|media| media.kind.clone())
            .unwrap_or_else(|| "text".to_owned());
        let chat = self.selected_chat().cloned();
        let source = chat
            .as_ref()
            .map(|chat| chat.source.clone())
            .unwrap_or_else(|| "local".to_owned());
        let account_id = chat.as_ref().and_then(|chat| chat.account_id.clone());
        let thread_id = self.thread_root.clone();
        let client_id = uuid::Uuid::new_v4().to_string();
        let mentions: Vec<String> = self
            .pending_mentions
            .iter()
            .map(|participant| participant.id.clone())
            .collect();
        let mention_all = self.pending_mention_all;

        let mut optimistic = sync::optimistic_message_in(
            &chat_id,
            &text,
            reply_to.clone(),
            view_once,
            &source,
            account_id,
            thread_id.clone(),
        );
        optimistic.client_id = Some(client_id.clone());
        optimistic.kind = kind;
        optimistic.media = attachment.clone();
        if let Some(draft) = &private_reply_draft {
            optimistic.reply = Some(draft.reply_preview());
        }
        if let Some(metadata) = optimistic.raw_metadata.as_mut() {
            if let Some(object) = metadata.as_object_mut() {
                if !mentions.is_empty() {
                    object.insert(
                        "pending_mentions".to_owned(),
                        serde_json::json!(mentions.clone()),
                    );
                }
                if mention_all {
                    object.insert("mention_all".to_owned(), serde_json::json!(true));
                }
                if let Some(draft) = &private_reply_draft {
                    object.insert(
                        private_reply::PRIVATE_REPLY_META_KEY.to_owned(),
                        draft.metadata_value(),
                    );
                }
            }
        }

        let local_id = optimistic.id.clone();
        let _ = self.cache.upsert_message(&optimistic);
        let _ = sync::mark_outbox_queued(&self.cache, &local_id, "");
        self.messages = self.cache.load_all_messages(&chat_id).unwrap_or_default();
        sync::sort_messages(&mut self.messages);
        let now = Instant::now();
        self.now = now;
        let mut arrival = Animation::new(0.0)
            .easing(Easing::EaseOutCubic)
            .duration(Duration::from_millis(220));
        arrival.go_mut(1.0, now);
        self.arrivals.insert(local_id.clone(), arrival);

        self.composer = text_editor::Content::new();
        self.pending_attachment = None;
        self.reply_to = None;
        self.pending_private_reply = None;
        self.view_once = false;
        self.attach_open = false;
        self.last_composer_at = None;
        self.typing_sent_at = None;
        if let Some(chat_id) = self.selected_chat.clone() {
            self.remote_typing.clear_chat(&chat_id);
        }
        self.mention_picker_open = false;
        self.pending_mentions.clear();
        self.pending_mention_all = false;

        let _ = self.cache.clear_draft(&chat_id);
        let stop_typing = {
            let api2 = api;
            let chat = chat_id;
            Task::perform(async move { api2.typing(&chat, false).await }, |_| {
                Message::Noop
            })
        };
        // Queue immediately and let the single outbox worker send it with its
        // original client_id; a slow/hung request never blocks the composer or
        // the next message.
        let retry = self.maybe_auto_retry();
        Task::batch([stop_typing, retry])
    }

    fn retry_error(&mut self, message_id: &str, text: &str) -> Task<Message> {
        self.failed_retry_errors
            .insert(message_id.to_owned(), text.to_owned());
        Task::none()
    }

    /// A server/bridge rejected native `private_reply_message_id` (legacy or
    /// unsupported source). Rewrite the queued/failed row into a clean normal
    /// message with the fallback quote prefix and resend it once, keeping the
    /// client_id for idempotency and the original user body intact.
    fn convert_private_reply_fallback(&mut self, local_id: &str) -> Option<Task<Message>> {
        let mut local = self.cache.get_message(local_id).ok().flatten()?;
        let draft = private_reply::PrivateReplyDraft::from_message_metadata(&local)?;
        let original = local.text.clone().unwrap_or_default();
        local.text = Some(draft.fallback_text(&original));
        local.reply = None;
        local.reply_to = None;
        local.status = "pending".to_owned();
        if let Some(object) = local
            .raw_metadata
            .as_mut()
            .and_then(serde_json::Value::as_object_mut)
        {
            object.remove(private_reply::PRIVATE_REPLY_META_KEY);
            object.remove("send_error");
            object.remove("outbox");
        }
        if let Err(error) = self.cache.upsert_message(&local) {
            self.persist_error("Could not persist the private-reply fallback", error);
            return None;
        }
        self.failed_retry_errors.remove(local_id);
        self.outbox_attempts.remove(local_id);
        self.outbox_retry_after.remove(local_id);
        self.reload_selected_messages();
        self.toast(private_reply::FALLBACK_TOAST, ToastTone::Info);
        let task = self.retry_failed(local_id);
        self.send_in_flight.then_some(task)
    }

    /// Retry a failed outgoing row in place, reusing its original client id,
    /// reply/thread, media, view-once flag and mentions. A failed linked
    /// caption row retries the original media send (the server resumes the
    /// pair and resends only the caption) because caption client ids are
    /// reserved server-side. Failed polls are resent as poll payloads, not as
    /// their question text.
    fn retry_failed(&mut self, message_id: &str) -> Task<Message> {
        self.failed_retry_errors.remove(message_id);
        if self.send_in_flight {
            return self.retry_error(message_id, "Wait for the current send to finish.");
        }
        let Some(local) = self
            .cache
            .get_message(message_id)
            .ok()
            .flatten()
            .or_else(|| {
                self.messages
                    .iter()
                    .find(|message| message.id == message_id)
                    .cloned()
            })
        else {
            return self.retry_error(message_id, "That message is no longer available.");
        };
        if !retry_allowed(&local, self.send_in_flight) {
            return self.retry_error(
                message_id,
                "Only failed, queued or interrupted outgoing messages can be retried.",
            );
        }
        let optimistic = sync::is_optimistic(&local);
        let (mentions, mention_all) = retry_mentions(&local, &self.participants);
        let private_reply_draft = private_reply::PrivateReplyDraft::from_message_metadata(&local);
        let mut input = MessageCreate {
            client_id: local.client_id.clone(),
            text: local.text.clone(),
            media_ids: local
                .media
                .as_ref()
                .map(|media| vec![media.id.clone()])
                .unwrap_or_default(),
            reply_to: if private_reply_draft.is_some() {
                None
            } else {
                local.reply_to.clone()
            },
            private_reply_message_id: private_reply_draft
                .as_ref()
                .map(|draft| draft.private_reply_message_id().to_owned()),
            view_once: local.view_once,
            poll: None,
            thread_id: local.thread_id.clone(),
            mentions,
            mention_all,
        };
        let mut hidden_old: Option<String> = None;
        let reserved = local
            .client_id
            .as_deref()
            .map(str::trim)
            .is_some_and(is_reserved_client_id);
        if local.is_linked_caption() || reserved {
            if !local.is_linked_caption() {
                return self.retry_error(message_id, "That message can't be retried.");
            }
            let media = find_media_for_caption(&local, &self.messages)
                .cloned()
                .or_else(|| {
                    self.cache
                        .load_all_messages(&local.chat_id)
                        .ok()
                        .and_then(|all| find_media_for_caption(&local, &all).cloned())
                });
            let Some(media) = media else {
                return self.retry_error(
                    message_id,
                    "The attachment for this caption is missing, so it can't be retried.",
                );
            };
            if media.deleted || media.is_failed() {
                return self
                    .retry_error(message_id, "Retry the attachment first, then the caption.");
            }
            let Some(media_id) = media.media.as_ref().map(|media| media.id.clone()) else {
                return self.retry_error(
                    message_id,
                    "The attachment for this caption is missing, so it can't be retried.",
                );
            };
            let Some(client_id) = media
                .client_id
                .as_deref()
                .map(str::trim)
                .filter(|id| !id.is_empty() && !is_reserved_client_id(id))
                .map(str::to_owned)
            else {
                return self.retry_error(
                    message_id,
                    "The attachment has no retry key, so this caption can't be retried safely.",
                );
            };
            input.client_id = Some(client_id);
            input.media_ids = vec![media_id];
            input.text = local.text.clone();
            let media_private = private_reply::PrivateReplyDraft::from_message_metadata(&media);
            input.reply_to = if media_private.is_some() {
                None
            } else {
                media.reply_to.clone()
            };
            input.private_reply_message_id =
                media_private.map(|draft| draft.private_reply_message_id().to_owned());
            input.thread_id = media.thread_id.clone();
            input.view_once = media.view_once;
            input.poll = None;
        } else if local.is_poll() {
            let Some(poll) = local.poll.as_ref() else {
                return self.retry_error(message_id, "This poll has no payload to retry.");
            };
            let options: Vec<String> = poll
                .options
                .iter()
                .map(|option| option.text.trim().to_owned())
                .filter(|text| !text.is_empty())
                .collect();
            if options.len() < 2 {
                return self
                    .retry_error(message_id, "This poll needs at least two options to retry.");
            }
            // The failed row may be server-created without a client_id, and
            // the server's retry-existing path does not refresh the poll
            // payload; send a fresh poll row and hide the old failed row.
            let chat = self
                .chats
                .iter()
                .find(|entry| entry.chat.id == local.chat_id)
                .map(|entry| entry.chat.clone());
            let (native, source) = match chat {
                Some(chat) => {
                    let caps = self.capabilities_for_chat(&chat);
                    let account_backed = self.account_for_chat(&chat).is_some();
                    let native = chat.native_polls.unwrap_or_else(|| {
                        caps.can_create_native_poll()
                            && (account_backed || chat.source == "whatsapp")
                    });
                    (native, chat.source)
                }
                None => (poll.native, local.source.clone()),
            };
            let expires_at = if poll_composer_presentation(native, &source).show_expiry_options {
                poll.expires_at.clone()
            } else {
                None
            };
            input.client_id = Some(uuid::Uuid::new_v4().to_string());
            input.text = None;
            input.media_ids.clear();
            input.mentions.clear();
            input.mention_all = false;
            input.private_reply_message_id = None;
            input.poll = Some(PollCreateRequest {
                question: poll.question.clone(),
                options,
                multiple: poll.multiple,
                anonymous: poll.anonymous,
                expires_at,
            });
            if !optimistic {
                hidden_old = Some(local.id.clone());
            }
        } else {
            let client_id = match local
                .client_id
                .as_deref()
                .map(str::trim)
                .filter(|id| !id.is_empty() && !is_reserved_client_id(id))
            {
                Some(id) => id.to_owned(),
                None if optimistic => uuid::Uuid::new_v4().to_string(),
                _ => {
                    return self.retry_error(
                        message_id,
                        "That message has no retry key and can't be retried safely.",
                    );
                }
            };
            input.client_id = Some(client_id);
            if local.is_linked_media() {
                let companion = find_caption_for_media(&local, &self.messages)
                    .cloned()
                    .or_else(|| {
                        self.cache
                            .load_all_messages(&local.chat_id)
                            .ok()
                            .and_then(|all| find_caption_for_media(&local, &all).cloned())
                    });
                let Some(caption) = companion else {
                    return self.retry_error(
                        message_id,
                        "The caption for this attachment isn't loaded, so it can't be retried safely.",
                    );
                };
                if let Some(text) = caption
                    .text
                    .as_deref()
                    .map(str::trim)
                    .filter(|text| !text.is_empty())
                {
                    input.text = Some(text.to_owned());
                }
                let (caption_mentions, caption_all) = retry_mentions(&caption, &self.participants);
                if input.mentions.is_empty() {
                    input.mentions = caption_mentions;
                }
                if !input.mention_all {
                    input.mention_all = caption_all;
                }
            }
        }
        if input.text.is_none() && input.media_ids.is_empty() && input.poll.is_none() {
            return self.retry_error(message_id, "That message has no retry data.");
        }
        let Some(api) = self.api.clone() else {
            return self.retry_error(message_id, "Connect to the server to retry.");
        };
        let client_id = input
            .client_id
            .clone()
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        input.client_id = Some(client_id.clone());
        let mut pending = local.clone();
        pending.status = "pending".to_owned();
        pending.client_id = Some(client_id);
        if let Some(metadata) = pending.raw_metadata.as_mut() {
            if let Some(object) = metadata.as_object_mut() {
                object.remove("send_error");
                object.remove("outbox");
            }
        }
        if let Err(error) = self.cache.upsert_message(&pending) {
            return self.retry_error(
                message_id,
                &format!("Could not save the retry locally: {error}"),
            );
        }
        self.reload_selected_messages();
        let chat_id = local.chat_id.clone();
        let local_id = local.id.clone();
        self.send_in_flight = true;
        let send = Task::perform(
            async move {
                api.send_message(&chat_id, &input)
                    .await
                    .map_err(|error| SendFailure::from_error(&error))
            },
            move |result| Message::SendDone { local_id, result },
        );
        let hide = if let Some(old_id) = hidden_old {
            self.failed_tombstones.insert(old_id.clone());
            if let Some(api) = self.api.clone() {
                Task::perform(
                    async move {
                        // First delete creates the tombstone; the second marks
                        // it hidden for me so /sync filters it out.
                        if api.delete_message(&old_id, false).await.is_ok() {
                            let _ = api.delete_message(&old_id, false).await;
                        }
                    },
                    |()| Message::Noop,
                )
            } else {
                Task::none()
            }
        } else {
            Task::none()
        };
        Task::batch([send, hide])
    }

    /// Delete a failed outgoing row locally; its client id and server id are
    /// tombstoned so a late failed echo or sync page cannot resurrect the
    /// bubble. A server-owned failed row is hidden for me (two deletes: the
    /// first tombstones it, the second sets the per-user hidden marker so
    /// listings and /sync drop it).
    fn delete_failed(&mut self, message_id: &str) -> Task<Message> {
        self.failed_retry_errors.remove(message_id);
        let Some(local) = self.cache.get_message(message_id).ok().flatten() else {
            return Task::none();
        };
        if local.direction != "outgoing"
            || !(local.is_failed() || outbox::is_queued(&local) || outbox::is_paused(&local))
        {
            return Task::none();
        }
        self.outbox_attempts.remove(message_id);
        self.outbox_retry_after.remove(message_id);
        if let Some(client_id) = local.client_id.clone() {
            self.failed_tombstones.insert(client_id);
        }
        self.failed_tombstones.insert(local.id.clone());
        let optimistic = sync::is_optimistic(&local);
        if let Err(error) = self.cache.remove_message(&local.id) {
            self.persist_error("Could not remove the queued message locally", error);
            return Task::none();
        }
        if let Err(error) = self.cache.refresh_chat_last(&local.chat_id) {
            self.persist_error("Could not refresh the chat preview", error);
        }
        self.reload_selected_messages();
        self.reload_chats();
        self.refresh_outbox_status();
        if optimistic {
            Task::none()
        } else if let Some(api) = self.api.clone() {
            let owned_id = message_id.to_owned();
            Task::perform(
                async move {
                    let _ = api.delete_message(&owned_id, false).await;
                    let _ = api.delete_message(&owned_id, false).await;
                },
                |()| Message::Noop,
            )
        } else {
            Task::none()
        }
    }

    fn submit_edit(&mut self) -> Task<Message> {
        let Some(editing) = self.editing.clone() else {
            return Task::none();
        };
        let text = self.composer.text().trim().to_owned();
        if text.is_empty() {
            self.toast("An edited message needs text.", ToastTone::Info);
            return Task::none();
        }
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        let message_id = editing.id;
        let task_id = message_id.clone();
        Task::perform(
            async move {
                api.edit_message(&message_id, &text)
                    .await
                    .map_err(|error| error.user_message())
            },
            move |result| Message::EditDone {
                message_id: task_id,
                result,
            },
        )
    }

    fn load_attachment(&mut self, path: PathBuf) -> Task<Message> {
        Task::perform(
            async move {
                let bytes = tokio::fs::read(&path)
                    .await
                    .map_err(|error| format!("Could not read that file: {error}"))?;
                if bytes.len() > 25 * 1024 * 1024 {
                    return Err("That file is larger than 25 MB.".to_owned());
                }
                let file_name = path
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "attachment".to_owned());
                let (mime_type, kind) = mime_for_path(&path);
                Ok(Attachment {
                    bytes,
                    file_name,
                    mime_type,
                    kind,
                })
            },
            Message::AttachmentLoaded,
        )
    }

    fn upload_attachment(&mut self, attachment: Attachment) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel::<f32>();
        let epoch = self.upload_epoch;
        self.uploading = Some((attachment.file_name.clone(), 0.0));
        let file_name = attachment.file_name.clone();
        let mime = attachment.mime_type.clone();
        let kind = attachment.kind.clone();
        let view_once = self.view_once;
        let bytes_len = attachment.bytes.len();

        let upload = Task::perform(
            async move {
                let _ = sender.send(0.02);
                let result = api
                    .upload_media_with_progress(
                        attachment.bytes,
                        &file_name,
                        &mime,
                        Some(&kind),
                        view_once,
                        sender,
                    )
                    .await;
                result.map_err(|error| {
                    let _ = bytes_len;
                    error.user_message()
                })
            },
            move |result| Message::UploadDone { epoch, result },
        );
        let progress = Task::run(
            tokio_stream::wrappers::UnboundedReceiverStream::new(receiver),
            move |progress| Message::UploadProgress { epoch, progress },
        );
        Task::batch([upload, progress])
    }

    fn ensure_media(&mut self, reason: MediaRefreshReason) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        let plans = self.plan_media_starts(reason, Instant::now());
        let mut tasks = Vec::new();

        for plan in plans {
            let MediaStartPlan {
                id,
                thumbnail_available,
                revealed,
            } = plan;
            if thumbnail_available {
                let api = api.clone();
                let id = id.clone();
                let task_id = id.clone();
                tasks.push(Task::perform(
                    async move {
                        api.download_thumbnail(&id)
                            .await
                            .map_err(|error| error.user_message())
                    },
                    move |result| Message::MediaThumb {
                        id: task_id,
                        result,
                    },
                ));
            }

            let api = api.clone();
            let task_id = id.clone();
            let media_dir = self.media_dir.clone();
            tasks.push(Task::perform(
                async move { load_media_bytes(&api, &id, revealed, media_dir.as_deref()).await },
                move |result| Message::MediaFull {
                    id: task_id,
                    result,
                },
            ));
        }

        Task::batch(tasks)
    }

    /// Decide which visible media ids need a fetch now. Healthy, in-flight,
    /// terminal (`Gone`), placeholder and still-backed-off entries are skipped;
    /// failed entries have a bounded retry budget and duplicate ids start once.
    fn plan_media_starts(
        &mut self,
        reason: MediaRefreshReason,
        now: Instant,
    ) -> Vec<MediaStartPlan> {
        let mut candidates = Vec::new();
        for message in &self.messages {
            let Some(media) = &message.media else {
                continue;
            };
            if !matches!(media.kind.as_str(), "image" | "sticker") {
                continue;
            }
            if !media.mime_type.starts_with("image/") {
                continue;
            }
            if media::is_placeholder_media(media) {
                continue;
            }
            let is_view_once = message.view_once;
            let opened = self.view_once_open.contains(&message.id);
            let revealed = self.revealed.contains(&message.id);
            if is_view_once && !opened && !revealed && !message.is_outgoing() {
                continue;
            }
            candidates.push((media.id.clone(), media.thumbnail_available, revealed));
        }

        let mut planned = HashSet::new();
        let mut starts = Vec::new();
        for (id, thumbnail_available, revealed) in candidates {
            if !planned.insert(id.clone()) {
                continue;
            }
            let start = match self.media.get(&id) {
                Some(
                    MediaState::Loading
                    | MediaState::Thumb(_)
                    | MediaState::Ready(_)
                    | MediaState::Gone(_),
                ) => false,
                Some(MediaState::Failed(_)) => self
                    .media_retry
                    .entry(id.clone())
                    .or_default()
                    .allows_retry(now, reason),
                None => {
                    // A fresh media id starts with a clean retry budget.
                    self.media_retry.remove(&id);
                    true
                }
            };
            if !start {
                continue;
            }
            self.media.insert(id.clone(), MediaState::Loading);
            starts.push(MediaStartPlan {
                id,
                thumbnail_available,
                revealed,
            });
        }
        starts
    }

    /// A canonical sync row heals a cached missing/placeholder/failed media
    /// state: drop the stale placeholder/failure entry so a fresh fetch runs
    /// against the real server media id.
    fn heal_media_from_canonical(&mut self, incoming: &[WireMessage]) {
        let mut canonical: HashMap<&str, &MediaRef> = HashMap::new();
        for message in incoming {
            if !media::is_canonical_media_message(message) {
                continue;
            }
            if let Some(media) = message.media.as_ref() {
                canonical.insert(message.id.as_str(), media);
            }
        }
        if canonical.is_empty() {
            return;
        }
        let old_media: HashMap<&str, Option<String>> = self
            .messages
            .iter()
            .map(|message| {
                (
                    message.id.as_str(),
                    message.media.as_ref().map(|media| media.id.clone()),
                )
            })
            .collect();
        let mut stale = HashSet::new();
        for (message_id, new_media) in canonical {
            let new_id = new_media.id.clone();
            if let Some(Some(old_id)) = old_media.get(message_id) {
                if old_id != &new_id {
                    stale.insert(old_id.clone());
                }
            }
            if self
                .media
                .get(&new_id)
                .is_some_and(|state| matches!(state, MediaState::Failed(_)))
            {
                stale.insert(new_id);
            }
        }
        for id in stale {
            self.media.remove(&id);
            self.media_retry.remove(&id);
        }
    }

    /// Apply a status only when it is not older than what the UI already
    /// shows. Returns whether the visible status changed.
    fn adopt_whatsapp_status(&mut self, status: &WhatsAppStatus) -> bool {
        if !sync::should_apply_whatsapp_status(Some(&self.whatsapp), status) {
            return false;
        }
        self.whatsapp = status.clone();
        let _ = self.cache.set_whatsapp_status(status);
        true
    }

    fn refresh_whatsapp_status(&mut self) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        Task::perform(
            async move {
                api.whatsapp_status()
                    .await
                    .map_err(|error| error.user_message())
            },
            Message::WhatsAppDone,
        )
    }

    fn reveal_message(&mut self, message_id: String, view_once: bool) -> Task<Message> {
        let Some(api) = self.api.clone() else {
            return Task::none();
        };
        let task_id = message_id.clone();
        Task::perform(
            async move {
                let message = api
                    .reveal_message(&message_id)
                    .await
                    .map_err(|error| error.user_message())?;
                let media_id = message.media.as_ref().map(|media| media.id.clone());
                if let Some(media_id) = media_id {
                    let bytes = api
                        .download_media(&media_id, true)
                        .await
                        .map_err(|error| error.user_message())?;
                    Ok((message, Some((media_id, bytes))))
                } else {
                    Ok((message, None))
                }
            },
            move |result| Message::Revealed {
                message_id: task_id,
                view_once,
                result,
            },
        )
    }

    fn handle_realtime(&mut self, event: RealtimeEvent) -> Task<Message> {
        match event {
            RealtimeEvent::Connecting { .. } => {
                self.ws_state = WsState::Connecting;
                self.sync_state = SyncState::Reconnecting;
                Task::none()
            }
            RealtimeEvent::Connected => {
                self.ws_state = WsState::Live;
                self.sync_state = SyncState::Syncing;
                // Reconnected: clear per-row backoff so queued sends flush now.
                self.outbox_retry_after.clear();
                let Some(api) = self.api.clone() else {
                    return Task::none();
                };
                let since = self.cursor.clone();
                let retry = self.maybe_auto_retry();
                Task::batch([
                    Task::perform(
                        async move {
                            api.sync(since.as_deref())
                                .await
                                .map_err(|error| error.user_message())
                        },
                        Message::SyncDone,
                    ),
                    retry,
                ])
            }
            RealtimeEvent::Disconnected { .. } => {
                self.ws_state = WsState::Offline;
                self.sync_state = SyncState::Offline;
                Task::none()
            }
            RealtimeEvent::Reconnecting { attempt, .. } => {
                self.ws_state = WsState::Reconnecting(attempt);
                self.sync_state = SyncState::Reconnecting;
                Task::none()
            }
            RealtimeEvent::Fatal { reason } => {
                self.ws_state = WsState::Fatal(reason.clone());
                self.sync_state = SyncState::Offline;
                if reason.contains("session") {
                    self.session_lost();
                } else {
                    self.toast(reason, ToastTone::Error);
                }
                Task::none()
            }
            RealtimeEvent::Event(event) => self.handle_ws_event(*event),
        }
    }

    fn handle_ws_event(&mut self, event: WsEvent) -> Task<Message> {
        if let WsEvent::MessageNew(message) | WsEvent::MessageUpdated(message) = &event {
            if (message.is_failed() || message.deleted)
                && (self.failed_tombstones.contains(&message.id)
                    || message
                        .client_id
                        .as_deref()
                        .is_some_and(|id| self.failed_tombstones.contains(id)))
            {
                return Task::none();
            }
        }
        if let Err(error) = sync::apply_ws_event(&self.cache, &event) {
            self.toast(format!("Cache update failed: {error}"), ToastTone::Error);
        }
        if matches!(
            &event,
            WsEvent::MessageNew(_)
                | WsEvent::MessageUpdated(_)
                | WsEvent::MessageDeleted { .. }
                | WsEvent::Receipt { .. }
                | WsEvent::ChatDeleted { .. }
        ) {
            self.refresh_outbox_status();
        }

        match event {
            WsEvent::MessageNew(message) => {
                if message.direction != "outgoing" {
                    self.remote_typing
                        .stop_user(&message.chat_id, &message.sender_id);
                }
                let selected = self.selected_chat.as_deref() == Some(message.chat_id.as_str());
                let chime = self.should_chime(&message);
                if chime {
                    self.chime.play();
                }
                if selected {
                    self.heal_media_from_canonical(std::slice::from_ref(&message));
                    self.reload_selected_messages();
                    if !sync::is_optimistic(&message) {
                        let now = Instant::now();
                        self.now = now;
                        let animation = Animation::new(0.0)
                            .easing(Easing::EaseOutCubic)
                            .duration(Duration::from_millis(240));
                        self.arrivals.insert(message.id.clone(), animation);
                        if let Some(anim) = self.arrivals.get_mut(&message.id) {
                            anim.go_mut(1.0, now);
                        }
                    }
                    self.reload_chats();
                    let media = self.ensure_media(MediaRefreshReason::Automatic);
                    let read = self.mark_read_if_needed();
                    let replies = self.schedule_reply_context();
                    let retry = if message.direction == "outgoing" {
                        self.maybe_auto_retry()
                    } else {
                        Task::none()
                    };
                    return Task::batch([media, read, replies, retry]);
                }
                self.reload_chats();
                if message.direction == "outgoing" {
                    self.maybe_auto_retry()
                } else {
                    Task::none()
                }
            }
            WsEvent::MessageUpdated(message) => {
                if message.starred {
                    self.note_star(&message);
                } else {
                    self.note_unstar(&message.id);
                    remove_saved_row(&mut self.saved_messages, &mut self.saved_next, &message.id);
                }
                self.heal_media_from_canonical(std::slice::from_ref(&message));
                self.reload_selected_messages();
                self.reload_chats();
                let media = self.ensure_media(MediaRefreshReason::Automatic);
                let replies = self.schedule_reply_context();
                let retry = if message.direction == "outgoing" {
                    self.maybe_auto_retry()
                } else {
                    Task::none()
                };
                Task::batch([media, replies, retry])
            }
            WsEvent::MessageDeleted { .. } | WsEvent::Receipt { .. } => {
                self.reload_selected_messages();
                self.reload_chats();
                let media = self.ensure_media(MediaRefreshReason::Automatic);
                let replies = self.schedule_reply_context();
                Task::batch([media, replies])
            }
            WsEvent::ChatUpdated(chat) => {
                // Mute is server-owned, so a toggle from another client wins.
                // Keep the local mirror aligned or the chime check would stay
                // quiet after an unmute elsewhere.
                if self
                    .chat_meta
                    .get(&chat.id)
                    .is_some_and(|meta| meta.muted != chat.is_muted_now())
                {
                    self.set_local_mute(&chat.id, chat.is_muted_now());
                }
                self.reload_chats();
                self.reload_selected_messages();
                Task::none()
            }
            WsEvent::ChatDeleted {
                chat_id,
                canonical_chat_id,
            } => {
                self.forget_chat_locally(&chat_id);
                let was_selected = self.selected_chat.as_deref() == Some(chat_id.as_str());
                self.chats.retain(|entry| entry.chat.id != chat_id);
                if was_selected {
                    self.selected_chat = None;
                    self.messages.clear();
                    if let Some(canonical) = canonical_chat_id.filter(|id| id != &chat_id) {
                        let open = self.select_chat(canonical);
                        let sync = self.update(Message::ForceSync);
                        return Task::batch([open, sync]);
                    }
                    self.reload_chats();
                    if let Some(first) = self.filtered_chats().first() {
                        let id = first.chat.id.clone();
                        return self.select_chat(id);
                    }
                }
                self.reload_chats();
                Task::none()
            }
            WsEvent::Typing {
                chat_id,
                user_id,
                is_typing,
                ..
            } => {
                let own = self.user.as_ref().map(|user| user.id.clone());
                self.remote_typing.record(
                    &chat_id,
                    &user_id,
                    is_typing,
                    Instant::now(),
                    own.as_deref(),
                );
                Task::none()
            }
            WsEvent::Presence {
                chat_id, status, ..
            } => {
                self.presence.insert(chat_id, status == "online");
                Task::none()
            }
            WsEvent::WhatsAppQr { qr, expires_at } => {
                let expires = DateTime::parse_from_rfc3339(&expires_at)
                    .ok()
                    .map(|value| value.with_timezone(&Utc));
                let canvas = QrCanvas::new(&qr);
                self.qr = Some(QrState {
                    expires_at: expires,
                    modules: canvas
                        .as_ref()
                        .map(|qr| qr.modules.clone())
                        .unwrap_or_default(),
                    side: canvas.as_ref().map(|qr| qr.side).unwrap_or(0),
                });
                self.qr_error = None;
                let now = Instant::now();
                self.now = now;
                self.qr_anim = Animation::new(0.0)
                    .easing(Easing::EaseOutCubic)
                    .duration(Duration::from_millis(320));
                self.qr_anim.go_mut(1.0, now);
                Task::none()
            }
            WsEvent::WhatsAppStatus(status) => {
                if self.adopt_whatsapp_status(&status) {
                    if status.connected {
                        self.qr = None;
                    }
                    if whatsapp_is_linked(&status.state) && self.qr_error.is_some() {
                        self.qr_error = None;
                    }
                }
                Task::none()
            }
            WsEvent::AccountUpdated(_) | WsEvent::AccountConnection { .. } => {
                self.reload_accounts();
                Task::none()
            }
            WsEvent::PollUpdated(_) => {
                self.reload_selected_messages();
                self.reload_chats();
                Task::none()
            }
            WsEvent::VaultLocked => {
                if self.user.is_some() {
                    self.enter_locked_state();
                    self.toast(
                        "The vault locked. Unlock to read and send messages.",
                        ToastTone::Info,
                    );
                } else {
                    self.dek = None;
                }
                Task::none()
            }
            WsEvent::VaultUnlocked => {
                self.toast(
                    "The vault was unlocked elsewhere. Enter your PIN here to continue.",
                    ToastTone::Info,
                );
                Task::none()
            }
            WsEvent::Error { message, .. } => {
                self.toast(message, ToastTone::Error);
                Task::none()
            }
            WsEvent::Ready { .. } | WsEvent::Pong | WsEvent::Unknown { .. } => Task::none(),
        }
    }

    fn self_mention_identity(&self, chat: Option<&Chat>) -> SelfMentionIdentity {
        let mut identity = SelfMentionIdentity::default();
        if let Some(user) = self.user.as_ref() {
            identity.add_identifier(&user.username);
            identity.add_name(&user.username);
            if !user.id.is_empty() {
                identity.add_identifier(&user.id);
            }
        }
        if let Some(chat) = chat {
            if let Some(account) = self.account_for_chat(chat) {
                if let Some(remote) = account.remote_account_id.as_deref() {
                    identity.add_identifier(remote);
                }
                let display_name = account.display_name.trim();
                if !display_name.is_empty()
                    && !display_name.eq_ignore_ascii_case(source_label(&account.source))
                {
                    identity.add_name(display_name);
                }
            }
            if chat.source == "whatsapp" {
                if let Some(phone) = self.whatsapp.phone_number.as_deref() {
                    identity.add_identifier(phone);
                }
            }
        }
        identity
    }

    /// Mirror the server's `is_mentioned_self`: direct chats always count,
    /// otherwise stored mention refs, account/LID/phone/display-name
    /// identities, standalone `@username` text (including poll question and
    /// options) and provider broadcast tokens decide.
    #[must_use]
    pub fn is_mentioned_self(&self, chat: Option<&Chat>, message: &WireMessage) -> bool {
        if chat.is_some_and(|chat| chat.kind == "direct") {
            return true;
        }
        if self.user.is_none() {
            return false;
        }
        let identity = self.self_mention_identity(chat);
        message_mentions_self(&identity, message)
    }

    /// Does the message mention the signed-in user? Matches stored mention
    /// refs, the readable `@username` form, poll text, account identities and
    /// provider broadcast tokens.
    #[must_use]
    pub fn message_mentions_me(&self, message: &WireMessage) -> bool {
        if self.user.is_none() {
            return false;
        }
        let chat = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == message.chat_id)
            .map(|entry| &entry.chat);
        let identity = self.self_mention_identity(chat);
        message_mentions_self(&identity, message)
    }

    /// The notification sound decision, in one place: own messages never ring,
    /// the account preference gates it, snoozed/muted chats stay quiet, a
    /// mentions-only chat rings only for self mentions/@all/DMs, and a message
    /// in the conversation already on screen is not an interruption.
    fn should_chime(&self, message: &WireMessage) -> bool {
        if message.is_outgoing() || sync::is_optimistic(message) {
            return false;
        }
        if let Some(user) = &self.user {
            if !user.id.is_empty() && message.sender_id == user.id {
                return false;
            }
        }
        if !self
            .preferences
            .get("notifications.sound")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(true)
        {
            return false;
        }
        let now = Utc::now();
        let chat = self
            .chats
            .iter()
            .find(|entry| entry.chat.id == message.chat_id);
        if chat.is_some_and(|entry| entry.chat.is_snoozed_at(now)) {
            return false;
        }
        let chat_ref = chat.map(|entry| &entry.chat);
        let direct = chat_ref.is_some_and(|chat| chat.kind == "direct");
        let mentioned = self.is_mentioned_self(chat_ref, message);
        let mentioned_or_direct = mentioned || direct;
        let mode = self
            .preferences
            .get("notifications.mode")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("all");
        if !notification_mode_allows(mode, mentioned_or_direct) {
            return false;
        }
        if let Some(chat) = chat_ref {
            match chat.effective_level_at(now) {
                NotificationLevel::None => return false,
                NotificationLevel::Mentions if !mentioned_or_direct => return false,
                NotificationLevel::Mentions | NotificationLevel::All => {}
            }
        } else if self
            .chat_meta
            .get(&message.chat_id)
            .is_some_and(|meta| meta.muted)
        {
            return false;
        }
        !(self.workspace_view == WorkspaceView::Conversation
            && self.selected_chat.as_deref() == Some(message.chat_id.as_str()))
    }

    fn handle_key(
        &mut self,
        key: iced::keyboard::Key,
        modifiers: iced::keyboard::Modifiers,
    ) -> Task<Message> {
        use iced::keyboard::Key;

        // The pending-backup gate is non-dismissible and blocks keyboard
        // shortcuts too (except while its own confirmation dialog is open).
        if backup::server_backup_gate_open(
            self.screen == Screen::Workspace,
            self.server_backup.as_ref(),
        ) && self.confirm.is_none()
        {
            return Task::none();
        }

        match key {
            Key::Named(iced::keyboard::key::Named::Escape) => {
                if self.confirm.is_some() {
                    self.confirm = None;
                } else if self.details_open {
                    self.details_open = false;
                    let now = Instant::now();
                    self.now = now;
                    animate(&mut self.drawer, 0.0, self.reduce_motion, now);
                } else if self.workspace_view == WorkspaceView::NewChat {
                    self.cancel_new_chat_state();
                    self.workspace_view = WorkspaceView::Conversation;
                } else if self.pending_private_reply.is_some() {
                    self.pending_private_reply = None;
                    self.private_reply_opening = None;
                    self.private_reply_epoch = self.private_reply_epoch.wrapping_add(1);
                } else if self.reply_to.is_some() || self.editing.is_some() {
                    self.reply_to = None;
                    self.editing = None;
                    self.composer = text_editor::Content::new();
                } else if self.screen == Screen::Workspace
                    && self.workspace_view != WorkspaceView::Conversation
                {
                    self.workspace_view = WorkspaceView::Conversation;
                } else if self.attach_open {
                    self.attach_open = false;
                }
                Task::none()
            }
            Key::Named(iced::keyboard::key::Named::Enter)
                if self.screen == Screen::Workspace
                    && self.workspace_view == WorkspaceView::Conversation
                    && self.confirm.is_none()
                    && !self.search_focused
                    && !self.attach_open
                    && !modifiers.shift() =>
            {
                self.send_current()
            }
            Key::Character(value) => {
                let text = value.as_str();
                if self.screen == Screen::Workspace && (modifiers.command() || modifiers.control())
                {
                    match text.to_lowercase().as_str() {
                        "l" => return self.update(Message::LockNow),
                        "n" => return self.update(Message::OpenNewChat),
                        "s" if modifiers.shift() => return self.update(Message::OpenSaved),
                        "m" if !modifiers.shift()
                            && self.workspace_view == WorkspaceView::Conversation =>
                        {
                            if let Some(chat_id) = self.selected_chat.clone() {
                                return self.update(Message::ToggleChatMeta {
                                    chat_id,
                                    action: ChatMetaAction::Mute,
                                });
                            }
                        }
                        "k" => {
                            self.search_focused = true;
                            return Task::none();
                        }
                        _ => {}
                    }
                }
                Task::none()
            }
            Key::Named(iced::keyboard::key::Named::ArrowDown)
                if self.screen == Screen::Workspace
                    && self.confirm.is_none()
                    && self.search_focused =>
            {
                self.move_chat_selection(1)
            }
            Key::Named(iced::keyboard::key::Named::ArrowUp)
                if self.screen == Screen::Workspace
                    && self.confirm.is_none()
                    && self.search_focused =>
            {
                self.move_chat_selection(-1)
            }
            _ => Task::none(),
        }
    }

    fn move_chat_selection(&mut self, delta: i32) -> Task<Message> {
        let filtered = self.filtered_chats();
        if filtered.is_empty() {
            return Task::none();
        }
        let current = self
            .selected_chat
            .as_ref()
            .and_then(|id| filtered.iter().position(|entry| &entry.chat.id == id));
        let next = match (current, delta.is_negative()) {
            (Some(index), true) => index.saturating_sub(1),
            (Some(index), false) => (index + 1).min(filtered.len() - 1),
            (None, _) => 0,
        };
        let id = filtered[next].chat.id.clone();
        self.select_chat(id)
    }

    pub fn selected_chat(&self) -> Option<&Chat> {
        let id = self.selected_chat.as_ref()?;
        self.chats
            .iter()
            .find(|entry| &entry.chat.id == id)
            .map(|entry| &entry.chat)
    }

    pub fn selected_contact(&self) -> Option<&Contact> {
        let chat = self.selected_chat()?;
        self.contacts.iter().find(|contact| {
            contact
                .name
                .as_deref()
                .is_some_and(|name| name == chat.title)
                || contact
                    .phone_number
                    .as_deref()
                    .is_some_and(|phone| chat.title.contains(phone))
        })
    }

    /// Active remote typing sender ids in a chat, sorted and stable.
    pub fn typing_users(&self, chat_id: &str) -> Vec<String> {
        self.remote_typing.typing_users(chat_id, Instant::now())
    }

    pub fn composer_height(&self) -> f32 {
        let lines = self.composer.text().lines().count().clamp(1, 8);
        34.0 + lines as f32 * 18.0
    }
}

/* ------------------------------------------------------------------------- */
/* Free helpers                                                              */
/* ------------------------------------------------------------------------- */

/// Append a page of saved messages without repeating ids already on screen.
fn merge_saved(existing: &mut Vec<WireMessage>, page: Vec<WireMessage>) {
    let mut seen: HashSet<String> = existing.iter().map(|message| message.id.clone()).collect();
    for message in page {
        if seen.insert(message.id.clone()) {
            existing.push(message);
        }
    }
}

/// Removing an already-loaded row shifts every later offset by one.
fn remove_saved_row(
    messages: &mut Vec<WireMessage>,
    next_offset: &mut Option<u32>,
    message_id: &str,
) {
    if let Some(index) = messages.iter().position(|message| message.id == message_id) {
        messages.remove(index);
        *next_offset = next_offset.map(|offset| offset.saturating_sub(1));
    }
}

async fn load_media_bytes(
    api: &ApiClient,
    media_id: &str,
    reveal: bool,
    media_dir: Option<&std::path::Path>,
) -> Result<Vec<u8>, String> {
    if let Some(dir) = media_dir {
        let suffix = if reveal { "reveal" } else { "normal" };
        let path = dir.join(format!("{media_id}.{suffix}"));
        if let Ok(bytes) = tokio::fs::read(&path).await {
            return Ok(bytes);
        }
        let bytes = api
            .download_media(media_id, reveal)
            .await
            .map_err(|error| error.user_message())?;
        if tokio::fs::create_dir_all(dir).await.is_ok() {
            let _ = tokio::fs::write(&path, &bytes).await;
        }
        return Ok(bytes);
    }

    api.download_media(media_id, reveal)
        .await
        .map_err(|error| error.user_message())
}

fn mime_for_path(path: &std::path::Path) -> (String, String) {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_lowercase();
    let (mime, kind) = match extension.as_str() {
        "png" => ("image/png", "image"),
        "jpg" | "jpeg" => ("image/jpeg", "image"),
        "gif" => ("image/gif", "image"),
        "webp" => ("image/webp", "image"),
        "svg" => ("image/svg+xml", "image"),
        "mp4" | "m4v" => ("video/mp4", "video"),
        "mov" => ("video/quicktime", "video"),
        "webm" => ("video/webm", "video"),
        "mp3" => ("audio/mpeg", "audio"),
        "m4a" => ("audio/mp4", "audio"),
        "ogg" | "oga" => ("audio/ogg", "audio"),
        "wav" => ("audio/wav", "audio"),
        "pdf" => ("application/pdf", "document"),
        "txt" => ("text/plain", "document"),
        "webp_sticker" => ("image/webp", "sticker"),
        _ => ("application/octet-stream", "document"),
    };
    (mime.to_owned(), kind.to_owned())
}

pub fn format_time(value: &str) -> String {
    DateTime::parse_from_rfc3339(value)
        .map(|time| time.with_timezone(&Local).format("%H:%M").to_string())
        .unwrap_or_default()
}

pub fn format_day(value: &str) -> String {
    DateTime::parse_from_rfc3339(value)
        .map(|time| {
            let local = time.with_timezone(&Local);
            local.format("%A, %-d %B").to_string()
        })
        .unwrap_or_default()
}

pub fn day_key(value: &str) -> String {
    DateTime::parse_from_rfc3339(value)
        .map(|time| time.with_timezone(&Local).format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

pub fn format_size(bytes: u64) -> String {
    if bytes >= 1024 * 1024 {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    } else if bytes >= 1024 {
        format!("{:.1} kB", bytes as f64 / 1024.0)
    } else {
        format!("{bytes} B")
    }
}

pub fn initials(name: &str) -> String {
    let mut chars = name.chars().filter(|c| c.is_alphanumeric());
    let first = chars.next().unwrap_or('?');
    let second = chars.next().unwrap_or(' ');
    if second == ' ' {
        first.to_uppercase().to_string()
    } else {
        format!("{}{}", first.to_uppercase(), second.to_uppercase())
    }
}

fn activity_key(entry: &ChatWithLastMessage) -> &str {
    entry
        .last_message
        .as_ref()
        .map(|message| message.timestamp.as_str())
        .or(entry.chat.last_message_at.as_deref())
        .unwrap_or("")
}

fn unix_now() -> i64 {
    Utc::now().timestamp()
}

/// Ask GitHub for a newer desktop release. Bounded by [`update::CHECK_TIMEOUT`]
/// so a slow or offline machine cannot hold anything up.
async fn check_for_update() -> Result<Option<update::Release>, String> {
    update::check(update::CHECK_TIMEOUT)
        .await
        .map_err(|error| error.to_string())
}

/// Download, verify, and swap in the release. The running process keeps its
/// file handle; the caller then offers a restart at the returned path.
async fn install_update(release: update::Release) -> Result<(update::Version, PathBuf), String> {
    let staged = update::install(&release, update::host_target())
        .await
        .map_err(|error| error.to_string())?;
    Ok((staged.version, staged.target))
}

/// Read a boolean preference from the flat server map, falling back to the
/// contract default when the key is missing or has the wrong type.
fn preference_flag(preferences: &UserPreferences, key: &str, fallback: bool) -> bool {
    preferences
        .get(key)
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(fallback)
}

fn is_reserved_client_id(client_id: &str) -> bool {
    let trimmed = client_id.trim();
    trimmed.starts_with("ppipac:") || trimmed.starts_with("caption:")
}

/// The retry handler accepts failed, queued, paused, or interrupted optimistic
/// pending rows (same eligibility as the auto worker), but never while another
/// send is actively in flight in this process.
/// Resolve the composer's expiry input using the same presentation gate as the
/// form: WhatsApp native polls wire no expiry field at all.
fn poll_expiry_for_form(
    native: bool,
    source: &str,
    expires_hours: &str,
    now: DateTime<Utc>,
) -> Result<Option<String>, String> {
    let presentation = poll_composer_presentation(native, source);
    if !presentation.show_expiry_options {
        return Ok(None);
    }
    poll_expiry(expires_hours, now)
}

fn retry_allowed(local: &WireMessage, send_in_flight: bool) -> bool {
    !send_in_flight && local.direction == "outgoing" && outbox::can_retry(local)
}

/// Pick the next retry candidate: strict per-chat FIFO heads, with per-row
/// backoff so one chat's retrying head does not stall other chats.
fn select_retry_candidate<'a>(
    messages: &'a [WireMessage],
    retry_after: &HashMap<String, Instant>,
    now: Instant,
) -> Option<&'a WireMessage> {
    outbox::select_auto_retry_head(messages, |message| {
        auto_retry_eligible(message) && retry_after.get(&message.id).is_none_or(|at| now >= *at)
    })
}

/// Auto-retry only plain text/media rows with a reusable client id. Linked
/// caption pairs, polls and reserved client ids stay manual-retry only.
fn auto_retry_eligible(message: &WireMessage) -> bool {
    if !outbox::should_auto_retry(message) {
        return false;
    }
    if message.is_linked_caption() || message.is_linked_media() || message.is_poll() {
        return false;
    }
    let client_id = message.client_id.as_deref().map(str::trim).unwrap_or("");
    if client_id.is_empty() || is_reserved_client_id(client_id) {
        return false;
    }
    let has_text = message
        .text
        .as_deref()
        .is_some_and(|text| !text.trim().is_empty());
    let has_media = message
        .media
        .as_ref()
        .is_some_and(|media| !media.id.trim().is_empty());
    has_text || has_media
}

fn retry_mentions(local: &WireMessage, participants: &[ChatParticipant]) -> (Vec<String>, bool) {
    let mut mentions = local.pending_mentions();
    if mentions.is_empty() {
        for mention in &local.mentions {
            let token = mention.token.trim();
            if token.is_empty() {
                continue;
            }
            if let Some(participant) = participants.iter().find(|participant| {
                participant.id == token || participant.id.starts_with(&format!("{token}@"))
            }) {
                if !mentions.contains(&participant.id) {
                    mentions.push(participant.id.clone());
                }
            }
        }
    }
    if mentions.is_empty() {
        mentions = local
            .raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("mention_jids"))
            .and_then(serde_json::Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(serde_json::Value::as_str)
                    .filter(|value| !value.trim().is_empty())
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
    }
    let raw = local.raw_metadata.as_ref();
    let mention_all = local.pending_mention_all()
        || raw
            .and_then(|metadata| metadata.get("pending_mention_all"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
    (mentions, mention_all)
}

/// The optimistic copy of a notification-level change, matching the web
/// client's `withNotificationLevel` / legacy `muted` patch semantics.
fn optimistic_chat(previous: &Chat, level: NotificationLevel) -> Chat {
    let mut optimistic = previous.clone();
    optimistic.notification_level = level;
    optimistic.muted = level == NotificationLevel::None;
    if level == NotificationLevel::All {
        optimistic.muted_until = None;
    }
    optimistic
}

fn same_notification_fields(left: &Chat, right: &Chat) -> bool {
    left.notification_level == right.notification_level
        && left.muted == right.muted
        && left.muted_until == right.muted_until
}

/// A late pin completion may only touch UI state when its chat is still open
/// and the in-flight request is still the one this app is tracking.
fn pin_completion_applies(
    selected_chat: Option<&str>,
    pin_busy: Option<&str>,
    request_chat: &str,
    message_id: &str,
) -> bool {
    selected_chat == Some(request_chat) && pin_busy == Some(message_id)
}

/// A late pinned-context fetch may only update the UI when the chat and jump
/// target are still current.
fn pinned_jump_completion_applies(
    selected_chat: Option<&str>,
    highlight_message_id: Option<&str>,
    request_chat: &str,
    message_id: &str,
) -> bool {
    selected_chat == Some(request_chat) && highlight_message_id == Some(message_id)
}

/// Idle-lock arithmetic, split from `App` so the boundary is testable.
///
/// `0` disables the idle lock, and the deadline is inclusive: exactly N
/// minutes of inactivity locks.
fn idle_lock_due(minutes: u64, idle: Duration) -> bool {
    minutes > 0 && idle >= Duration::from_secs(minutes * 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saved(id: &str) -> WireMessage {
        WireMessage {
            id: id.to_owned(),
            chat_id: "c1".to_owned(),
            client_id: None,
            sender_id: "alice".to_owned(),
            direction: "incoming".to_owned(),
            kind: "text".to_owned(),
            text: Some(format!("Saved {id}")),
            mentions: Vec::new(),
            media: None,
            timestamp: "2026-12-03T12:00:00Z".to_owned(),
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
            source: "local".to_owned(),
            account_id: None,
            remote_id: None,
            status: "sent".to_owned(),
            starred: true,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            raw_metadata: None,
        }
    }

    fn test_cache() -> Cache {
        let cache = Cache::open_in_memory().expect("cache");
        let dek = SecretDek::new([9_u8; 32]);
        cache.set_seal(Some(&dek), Some("alice"));
        cache
    }

    fn test_app() -> App {
        let store = ConfigStore::new(std::env::temp_dir().join(format!(
            "ppipac-desktop-media-test-{}.json",
            std::process::id()
        )));
        let cache = test_cache();
        let api = ApiClient::new("http://127.0.0.1:9").ok();
        App::from_parts(store, DesktopConfig::default(), cache, api, None)
    }

    fn media_wire(id: &str, media_id: &str) -> WireMessage {
        let mut message = saved(id);
        message.kind = "image".to_owned();
        message.text = None;
        message.media = Some(MediaRef {
            id: media_id.to_owned(),
            kind: "image".to_owned(),
            mime_type: "image/png".to_owned(),
            file_name: None,
            size_bytes: 10,
            width: Some(640),
            height: Some(480),
            duration_ms: None,
            thumbnail_available: false,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        });
        message
    }

    #[test]
    fn media_plan_dedupes_in_flight_and_skips_healthy_or_placeholder_entries() {
        let mut app = test_app();
        let mut placeholder = media_wire("m2", "");
        placeholder.id = "m2".to_owned();
        app.messages = vec![
            media_wire("m1", "media-1"),
            media_wire("m1-dup", "media-1"),
            placeholder,
        ];
        let now = Instant::now();
        let plans = app.plan_media_starts(MediaRefreshReason::Automatic, now);
        assert_eq!(
            plans
                .iter()
                .map(|plan| plan.id.as_str())
                .collect::<Vec<_>>(),
            vec!["media-1"]
        );
        assert!(matches!(
            app.media.get("media-1"),
            Some(MediaState::Loading)
        ));
        assert!(!app.media.contains_key(""));

        // A second call while the fetch is in flight is a no-op.
        assert!(app
            .plan_media_starts(MediaRefreshReason::Automatic, now)
            .is_empty());

        // Healthy media is never re-fetched.
        app.media.insert(
            "media-1".to_owned(),
            MediaState::Ready(image::Handle::from_bytes(vec![1, 2, 3])),
        );
        assert!(app
            .plan_media_starts(MediaRefreshReason::Automatic, now)
            .is_empty());

        // Failed media respects the retry backoff gate.
        app.media.insert(
            "media-1".to_owned(),
            MediaState::Failed("offline".to_owned()),
        );
        let mut retry = MediaRetryState::default();
        assert!(retry.record_failure(now));
        app.media_retry.insert("media-1".to_owned(), retry);
        assert!(app
            .plan_media_starts(MediaRefreshReason::Automatic, now + Duration::from_secs(1))
            .is_empty());
        assert_eq!(
            app.plan_media_starts(MediaRefreshReason::Automatic, now + Duration::from_secs(2))
                .len(),
            1
        );
    }

    #[test]
    fn media_failures_are_bounded_and_foreground_resets_the_budget() {
        let mut app = test_app();
        app.messages = vec![media_wire("m1", "media-1")];
        app.media.insert("media-1".to_owned(), MediaState::Loading);
        for attempt in 1..=media::MEDIA_RETRY_MAX_ATTEMPTS {
            let _ = app.update(Message::MediaFull {
                id: "media-1".to_owned(),
                result: Err("connection lost".to_owned()),
            });
            assert!(matches!(
                app.media.get("media-1"),
                Some(MediaState::Failed(_))
            ));
            assert_eq!(
                app.media_retry.get("media-1").map(|state| state.attempts),
                Some(attempt)
            );
        }
        let now = Instant::now();
        assert!(app
            .plan_media_starts(
                MediaRefreshReason::Automatic,
                now + Duration::from_secs(300)
            )
            .is_empty());
        let plans = app.plan_media_starts(MediaRefreshReason::UserInitiated, now);
        assert_eq!(plans.len(), 1);
        assert!(matches!(
            app.media.get("media-1"),
            Some(MediaState::Loading)
        ));
        assert_eq!(
            app.media_retry.get("media-1").map(|state| state.attempts),
            Some(0)
        );
    }

    #[test]
    fn window_focus_refreshes_sync_and_retries_failed_media() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        app.cursor = Some("cursor-1".to_owned());
        app.messages = vec![media_wire("m1", "media-1")];
        app.media.insert(
            "media-1".to_owned(),
            MediaState::Failed("offline".to_owned()),
        );
        let mut retry = MediaRetryState::default();
        retry.attempts = media::MEDIA_RETRY_MAX_ATTEMPTS;
        app.media_retry.insert("media-1".to_owned(), retry);

        let _ = app.update(Message::WindowEvent(window::Event::Focused));

        assert_eq!(app.sync_state, SyncState::Syncing);
        assert!(matches!(
            app.media.get("media-1"),
            Some(MediaState::Loading)
        ));
        assert_eq!(
            app.media_retry.get("media-1").map(|state| state.attempts),
            Some(0)
        );
    }

    #[test]
    fn sync_done_heals_placeholder_and_failed_media_from_canonical_rows() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        app.selected_chat = Some("c1".to_owned());

        // One cached row still carries an old push placeholder id, one has no
        // attachment at all, and another is a failed download of the canonical
        // id.
        let placeholder = media_wire("m-placeholder", "");
        let mut missing = media_wire("m-missing", "");
        missing.media = None;
        let failed = media_wire("m-failed", "media-failed");
        app.cache.upsert_message(&placeholder).expect("placeholder");
        app.cache.upsert_message(&missing).expect("missing");
        app.cache.upsert_message(&failed).expect("failed");
        app.messages = vec![placeholder, missing, failed];
        app.media
            .insert(String::new(), MediaState::Failed("placeholder".to_owned()));
        app.media.insert(
            "media-failed".to_owned(),
            MediaState::Failed("offline".to_owned()),
        );
        let mut exhausted = MediaRetryState::default();
        exhausted.attempts = media::MEDIA_RETRY_MAX_ATTEMPTS;
        app.media_retry.insert("media-failed".to_owned(), exhausted);

        let canonical_placeholder = media_wire("m-placeholder", "media-real");
        let canonical_missing = media_wire("m-missing", "media-missing");
        let canonical_failed = media_wire("m-failed", "media-failed");
        let _ = app.update(Message::SyncDone(Ok(SyncResponse {
            chats: Vec::new(),
            messages: vec![canonical_placeholder, canonical_missing, canonical_failed],
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: None,
            cursor: Some("cursor-2".to_owned()),
            has_more: false,
            deleted_chat_ids: Vec::new(),
        })));

        assert_eq!(
            app.messages
                .iter()
                .find(|message| message.id == "m-placeholder")
                .and_then(|message| message.media.as_ref())
                .map(|media| media.id.as_str()),
            Some("media-real")
        );
        assert!(matches!(
            app.media.get("media-real"),
            Some(MediaState::Loading)
        ));
        assert!(matches!(
            app.media.get("media-missing"),
            Some(MediaState::Loading)
        ));
        assert!(!app.media.contains_key(""));
        assert!(!app.media_retry.contains_key("media-failed"));
        assert!(matches!(
            app.media.get("media-failed"),
            Some(MediaState::Loading)
        ));
    }

    #[test]
    fn auto_retry_eligible_filters_rows_and_keeps_reusable_client_ids() {
        let mut pending = saved("local-1");
        pending.direction = "outgoing".to_owned();
        pending.status = "pending".to_owned();
        pending.client_id = Some("client-1".to_owned());
        pending.raw_metadata = Some(serde_json::json!({ "optimistic": true }));
        assert!(auto_retry_eligible(&pending));

        let mut failed = pending.clone();
        failed.status = "failed".to_owned();
        failed.raw_metadata = Some(serde_json::json!({
            "outbox": { "queued": false, "retryable": true }
        }));
        assert!(auto_retry_eligible(&failed));

        let mut permanent = failed.clone();
        permanent.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "http_400", "message": "", "at": "2026-12-27T10:00:00Z" }
        }));
        assert!(!auto_retry_eligible(&permanent));

        let mut caption = failed.clone();
        caption.client_id = Some("caption:1".to_owned());
        assert!(!auto_retry_eligible(&caption));

        let mut poll = failed.clone();
        poll.kind = "poll".to_owned();
        poll.text = None;
        poll.poll = Some(Poll {
            id: "p1".to_owned(),
            question: "Q?".to_owned(),
            options: Vec::new(),
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: true,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
            counts_partial: false,
        });
        assert!(!auto_retry_eligible(&poll));

        let mut media = failed.clone();
        media.text = None;
        media.media = Some(MediaRef {
            id: "media-1".to_owned(),
            kind: "image".to_owned(),
            mime_type: "image/png".to_owned(),
            file_name: None,
            size_bytes: 10,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: false,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        });
        assert!(auto_retry_eligible(&media));
    }

    #[test]
    fn optimistic_queued_send_and_uncertain_server_pending_are_auto_retryable() {
        let cache = test_cache();
        let mut optimistic =
            sync::optimistic_message_in("c1", "hi", None, false, "local", None, None);
        optimistic.client_id = Some("client-1".to_owned());
        cache.upsert_message(&optimistic).expect("optimistic");
        let queued = sync::mark_outbox_queued(&cache, &optimistic.id, "")
            .expect("queue")
            .expect("row");
        assert!(outbox::is_queued(&queued));
        assert_eq!(
            outbox::waiting_outbox_copy(&queued),
            "Queued · waiting to send"
        );
        assert!(auto_retry_eligible(&queued));
        assert!(retry_allowed(&queued, false));

        let mut server_pending = saved("m1");
        server_pending.direction = "outgoing".to_owned();
        server_pending.status = "pending".to_owned();
        server_pending.client_id = Some("client-2".to_owned());
        server_pending.raw_metadata = None;
        assert!(outbox::is_uncertain_pending(&server_pending));
        assert!(auto_retry_eligible(&server_pending));

        let mut dispatched = server_pending.clone();
        dispatched.remote_id = Some("wa-remote-1".to_owned());
        assert!(!auto_retry_eligible(&dispatched));
    }

    #[test]
    fn send_failure_keeps_retry_classification_and_safe_message() {
        let network = SendFailure::from_error(&CoreError::Network("boom".to_owned()));
        assert!(network.kind.is_retryable());
        assert_eq!(network.code, "network_error");
        assert!(network.message.contains("Could not reach"));

        let locked = SendFailure::from_error(&CoreError::Locked);
        assert!(locked.kind.is_paused());
        assert_eq!(locked.code, "locked");

        let permanent = SendFailure::from_error(&CoreError::Http {
            status: 413,
            code: "file_too_large".to_owned(),
            message: "too big".to_owned(),
        });
        assert_eq!(permanent.kind, outbox::SendFailureKind::Permanent);
        assert!(!permanent.kind.is_retryable());
    }

    #[test]
    fn merging_saved_pages_deduplicates_by_id() {
        let mut existing = vec![saved("m1"), saved("m2")];
        merge_saved(&mut existing, vec![saved("m2"), saved("m3")]);
        assert_eq!(
            existing
                .iter()
                .map(|message| message.id.as_str())
                .collect::<Vec<_>>(),
            vec!["m1", "m2", "m3"]
        );
    }

    #[test]
    fn removing_a_saved_row_shifts_the_next_offset() {
        let mut messages = vec![saved("m1"), saved("m2")];
        let mut next_offset = Some(5);
        remove_saved_row(&mut messages, &mut next_offset, "m1");
        assert_eq!(messages.len(), 1);
        assert_eq!(next_offset, Some(4));

        let mut none = None;
        remove_saved_row(&mut messages, &mut none, "m2");
        assert!(messages.is_empty());
        assert_eq!(none, None);
    }

    #[test]
    fn idle_lock_fires_at_the_boundary_and_can_be_disabled() {
        use std::time::Duration;
        assert!(!idle_lock_due(15, Duration::from_mins(14)));
        assert!(idle_lock_due(15, Duration::from_mins(15)));
        assert!(idle_lock_due(15, Duration::from_mins(16)));
        assert!(!idle_lock_due(0, Duration::from_hours(48)));
    }

    #[test]
    fn preference_flags_fall_back_to_the_contract_default() {
        let mut prefs = UserPreferences::new();
        assert!(preference_flag(&prefs, "archive.confirm_reveal", true));
        prefs.insert(
            "archive.confirm_reveal".to_owned(),
            serde_json::json!(false),
        );
        assert!(!preference_flag(&prefs, "archive.confirm_reveal", true));
        prefs.insert("archive.confirm_reveal".to_owned(), serde_json::json!("no"));
        assert!(preference_flag(&prefs, "archive.confirm_reveal", true));
    }

    #[test]
    fn mentions_match_the_readable_username_form() {
        assert!(text_mentions("hey @Anna can you look?", "anna"));
        assert!(text_mentions("@anna", "Anna"));
        assert!(!text_mentions("email me at anna@example.com", "anna"));
        assert!(!text_mentions("hey @annabelle", "anna"));
        assert!(!text_mentions("@anna", ""));
    }

    #[test]
    fn mentions_follow_server_boundaries_and_allow_punctuation() {
        assert!(text_mentions("hey @Anna, look", "anna"));
        assert!(text_mentions("@anna!", "anna"));
        assert!(text_mentions("(@anna)", "anna"));
        assert!(!text_mentions("hey @anna-b", "anna"));
        assert!(!text_mentions("hey @anna.com", "anna"));
        assert!(!text_mentions("hey @anna_x", "anna"));
        assert!(!text_mentions("hey @anna+1", "anna"));
        assert!(!text_mentions("hey @annabelle", "anna"));
        assert!(!text_mentions("foo@anna", "anna"));
        assert!(!text_mentions_broadcast("@all_2"));
        assert!(!text_mentions_broadcast("foo@all"));
        assert!(text_mentions_broadcast("@all, please"));
        assert!(contains_at_token("hi @420777123456!", "420777123456"));
    }

    #[test]
    fn self_mention_identity_covers_account_phone_and_poll_text() {
        let mut identity = SelfMentionIdentity::default();
        identity.add_identifier("alice");
        identity.add_name("Alice");
        identity.add_identifier("+420 777 123 456");
        identity.add_identifier("123456789@lid");
        let direct = WireMessage {
            chat_id: "c1".to_owned(),
            kind: "poll".to_owned(),
            poll: Some(Poll {
                id: "p1".to_owned(),
                question: "Lunch with @alice?".to_owned(),
                options: Vec::new(),
                multiple: false,
                anonymous: false,
                expires_at: None,
                closed: false,
                native: true,
                votes: Vec::new(),
                voters: Vec::new(),
                totals: Vec::new(),
                counts_partial: false,
            }),
            ..saved("m1")
        };
        assert!(message_mentions_self(&identity, &direct));
        let by_phone = WireMessage {
            text: Some("call @420777123456".to_owned()),
            poll: None,
            ..saved("m2")
        };
        assert!(message_mentions_self(&identity, &by_phone));
        let ref_msg = WireMessage {
            text: None,
            mentions: vec![MentionRef {
                token: "123456789".to_owned(),
                name: String::new(),
            }],
            poll: None,
            ..saved("m3")
        };
        assert!(message_mentions_self(&identity, &ref_msg));
        let plain = WireMessage {
            text: Some("hello".to_owned()),
            poll: None,
            ..saved("m4")
        };
        assert!(!message_mentions_self(&identity, &plain));
    }

    #[test]
    fn optimistic_mute_rollback_only_matches_unchanged_fields() {
        let chat: Chat = serde_json::from_value(serde_json::json!({
            "id": "c1", "title": "Alice", "kind": "group", "source": "whatsapp",
            "notification_level": "all", "muted": false, "muted_until": null
        }))
        .expect("chat");
        let optimistic = optimistic_chat(&chat, NotificationLevel::None);
        assert!(same_notification_fields(&optimistic, &optimistic));
        assert_eq!(optimistic.muted, true);
        let mut newer = optimistic.clone();
        newer.notification_level = NotificationLevel::Mentions;
        assert!(!same_notification_fields(&newer, &optimistic));
    }

    #[test]
    fn late_pin_and_jump_completions_only_apply_to_the_current_chat() {
        assert!(pin_completion_applies(Some("c1"), Some("m1"), "c1", "m1"));
        assert!(!pin_completion_applies(Some("c2"), Some("m1"), "c1", "m1"));
        assert!(!pin_completion_applies(Some("c1"), Some("m2"), "c1", "m1"));
        assert!(!pin_completion_applies(None, None, "c1", "m1"));

        assert!(pinned_jump_completion_applies(
            Some("c1"),
            Some("m1"),
            "c1",
            "m1"
        ));
        assert!(!pinned_jump_completion_applies(
            Some("c2"),
            Some("m1"),
            "c1",
            "m1"
        ));
        assert!(!pinned_jump_completion_applies(
            Some("c1"),
            Some("m9"),
            "c1",
            "m1"
        ));
        assert!(!pinned_jump_completion_applies(
            Some("c1"),
            None,
            "c1",
            "m1"
        ));
    }

    #[test]
    fn notification_mode_gates_the_sound() {
        assert!(notification_mode_allows("all", false));
        assert!(notification_mode_allows("mentions", true));
        assert!(!notification_mode_allows("mentions", false));
        assert!(!notification_mode_allows("none", true));
        // Unknown values follow the contract default ("all").
        assert!(notification_mode_allows("loud", false));
    }

    #[test]
    fn broadcast_mentions_need_a_boundary_and_are_case_insensitive() {
        assert!(text_mentions_broadcast("hey @all please read"));
        assert!(text_mentions_broadcast("@Everyone"));
        assert!(text_mentions_broadcast("ping @here!"));
        assert!(!text_mentions_broadcast("mail me at all@example.com"));
        assert!(!text_mentions_broadcast("@ally"));
        assert!(!text_mentions_broadcast("nothing to see"));
    }

    #[test]
    fn message_create_serializes_client_id_mentions_and_flags() {
        let input = MessageCreate {
            client_id: Some("client-1".to_owned()),
            text: Some("hi @Anna".to_owned()),
            media_ids: Vec::new(),
            reply_to: None,
            private_reply_message_id: None,
            view_once: false,
            poll: None,
            thread_id: None,
            mentions: vec!["p1".to_owned()],
            mention_all: false,
        };
        let value = serde_json::to_value(&input).expect("json");
        assert_eq!(value["client_id"], "client-1");
        assert_eq!(value["mentions"], serde_json::json!(["p1"]));
        assert!(value.get("mention_all").is_none());
        assert!(value.get("private_reply_message_id").is_none());
    }

    #[test]
    fn snapchat_login_body_accepts_a_cookie_header_or_json() {
        let header =
            snapchat_login_body(" Cookie: sc-main=abc; sc-aux=def ", Some(" Mozilla/5.0 "))
                .expect("header");
        assert_eq!(
            header.cookies,
            Some(serde_json::json!("sc-main=abc; sc-aux=def"))
        );
        assert_eq!(header.user_agent.as_deref(), Some("Mozilla/5.0"));
        assert!(header.storage_state.is_none());

        let array = snapchat_login_body(
            r#"[{"name":"sc-main","value":"abc","domain":".snapchat.com"}]"#,
            None,
        )
        .expect("array");
        assert_eq!(
            array.cookies,
            Some(serde_json::json!([{"name":"sc-main","value":"abc","domain":".snapchat.com"}]))
        );
        assert!(array.storage_state.is_none());

        let state = snapchat_login_body(
            r#"{"cookies":[{"name":"sc-main","value":"abc"}],"origins":[]}"#,
            None,
        )
        .expect("storage state");
        assert_eq!(
            state.cookies,
            Some(serde_json::json!([{"name":"sc-main","value":"abc"}]))
        );
        assert_eq!(
            state.storage_state,
            Some(serde_json::json!({"cookies":[{"name":"sc-main","value":"abc"}],"origins":[]}))
        );

        assert!(snapchat_login_body("   ", None).is_err());
        assert!(snapchat_login_body("{not json", None).is_err());
    }

    #[test]
    fn snapchat_login_urls_must_be_https_under_snapchat_com() {
        assert_eq!(
            trusted_login_url("https://accounts.snapchat.com/v2/login").as_deref(),
            Some("https://accounts.snapchat.com/v2/login")
        );
        assert!(trusted_login_url("https://web.snapchat.com/").is_some());
        assert!(trusted_login_url("http://accounts.snapchat.com/v2/login").is_none());
        assert!(trusted_login_url("https://accounts.snapchat.com.evil.test/").is_none());
        assert!(trusted_login_url("javascript:alert(1)").is_none());
    }

    #[test]
    fn snapchat_browser_login_keeps_the_browser_step_after_rejected_cookies() {
        let account = BridgeAccount {
            id: "a1".to_owned(),
            source: "snapchat".to_owned(),
            display_name: "Snapchat".to_owned(),
            remote_account_id: None,
            status: "connecting".to_owned(),
            last_error: None,
            capabilities: Capabilities::for_source("snapchat"),
            created_at: String::new(),
            updated_at: String::new(),
        };
        let mut login = AccountLoginState::new(&account);
        login.apply_result(AccountLoginResult {
            state: "browser_required".to_owned(),
            detail: Some("Sign in to Snapchat in the browser.".to_owned()),
            login_url: Some("https://accounts.snapchat.com/v2/login".to_owned()),
            user_agent: Some("Mozilla/5.0 SnapWeb".to_owned()),
            cookie_domains: vec![
                "accounts.snapchat.com".to_owned(),
                ".snapchat.com".to_owned(),
            ],
        });
        assert_eq!(login.phase, LoginPhase::Browser);
        assert_eq!(
            login.login_url.as_deref(),
            Some("https://accounts.snapchat.com/v2/login")
        );
        assert_eq!(login.cookie_domains.len(), 2);

        login.cookies = "sc-main=abc".to_owned();
        login.apply_result(AccountLoginResult {
            state: "error".to_owned(),
            detail: Some("Snapchat did not accept these cookies.".to_owned()),
            login_url: None,
            user_agent: None,
            cookie_domains: Vec::new(),
        });
        assert_eq!(login.phase, LoginPhase::Browser);
        assert_eq!(login.cookies, "sc-main=abc");
        assert_eq!(
            login.error.as_deref(),
            Some("Snapchat did not accept these cookies.")
        );
        assert!(login.login_url.is_some());
    }

    #[test]
    fn retry_allowed_accepts_interrupted_optimistic_but_not_in_flight() {
        let mut interrupted = saved("local-1");
        interrupted.direction = "outgoing".to_owned();
        interrupted.status = "pending".to_owned();
        interrupted.client_id = Some("client-1".to_owned());
        interrupted.raw_metadata = Some(serde_json::json!({ "optimistic": true }));
        assert!(auto_retry_eligible(&interrupted));
        assert!(retry_allowed(&interrupted, false));
        // An active send in this process must never be duplicated by the worker.
        assert!(!retry_allowed(&interrupted, true));

        let mut queued = interrupted.clone();
        queued.raw_metadata = Some(serde_json::json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "paused": false }
        }));
        assert!(auto_retry_eligible(&queued));
        assert!(retry_allowed(&queued, false));

        let mut paused = interrupted.clone();
        paused.raw_metadata = Some(serde_json::json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "paused": true, "code": "locked" }
        }));
        assert!(!auto_retry_eligible(&paused));
        assert!(retry_allowed(&paused, false));
    }

    #[test]
    fn paused_outbox_rows_wait_for_unlock_or_connect() {
        let mut paused = saved("local-1");
        paused.direction = "outgoing".to_owned();
        paused.status = "pending".to_owned();
        paused.kind = "text".to_owned();
        paused.text = Some("hello".to_owned());
        paused.client_id = Some("client-1".to_owned());
        paused.raw_metadata = Some(serde_json::json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "paused": true, "code": "unauthorized" }
        }));
        assert!(!auto_retry_eligible(&paused));

        let mut resumed = paused.clone();
        resumed.raw_metadata = Some(serde_json::json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "paused": false, "code": "unauthorized" }
        }));
        assert!(auto_retry_eligible(&resumed));
    }

    #[test]
    fn desktop_auto_retry_respects_per_chat_fifo_heads() {
        let mut failed_head = saved("local-1");
        failed_head.direction = "outgoing".to_owned();
        failed_head.status = "failed".to_owned();
        failed_head.chat_id = "c1".to_owned();
        failed_head.client_id = Some("client-1".to_owned());
        failed_head.timestamp = "2026-12-27T10:00:00Z".to_owned();
        failed_head.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "http_400", "message": "", "at": "x" }
        }));

        let mut later_same_chat = failed_head.clone();
        later_same_chat.id = "local-2".to_owned();
        later_same_chat.status = "pending".to_owned();
        later_same_chat.client_id = Some("client-2".to_owned());
        later_same_chat.timestamp = "2026-12-27T10:00:01Z".to_owned();
        later_same_chat.raw_metadata = Some(serde_json::json!({ "optimistic": true }));

        let mut other_chat = later_same_chat.clone();
        other_chat.id = "local-3".to_owned();
        other_chat.chat_id = "c2".to_owned();
        other_chat.client_id = Some("client-3".to_owned());
        other_chat.timestamp = "2026-12-27T10:00:02Z".to_owned();

        let rows = vec![failed_head, later_same_chat, other_chat];
        let picked = outbox::select_auto_retry_head(&rows, |message| auto_retry_eligible(message))
            .expect("other chat head");
        assert_eq!(picked.chat_id, "c2");
        assert_eq!(picked.id, "local-3");
    }

    #[test]
    fn backed_off_chat_head_does_not_stall_other_chats() {
        let mut chat_a = saved("local-a");
        chat_a.direction = "outgoing".to_owned();
        chat_a.status = "pending".to_owned();
        chat_a.chat_id = "c1".to_owned();
        chat_a.client_id = Some("client-a".to_owned());
        chat_a.timestamp = "2026-12-27T10:00:00Z".to_owned();
        chat_a.raw_metadata = Some(serde_json::json!({ "optimistic": true }));

        let mut chat_b = chat_a.clone();
        chat_b.id = "local-b".to_owned();
        chat_b.chat_id = "c2".to_owned();
        chat_b.client_id = Some("client-b".to_owned());
        chat_b.timestamp = "2026-12-27T10:00:01Z".to_owned();

        let now = Instant::now();
        let mut retry_after = HashMap::new();
        retry_after.insert("local-a".to_owned(), now + Duration::from_secs(30));
        let rows = vec![chat_a, chat_b];
        let picked = select_retry_candidate(&rows, &retry_after, now).expect("chat b");
        assert_eq!(picked.id, "local-b");
        let picked_after =
            select_retry_candidate(&rows, &retry_after, now + Duration::from_secs(31))
                .expect("chat a after backoff");
        assert_eq!(picked_after.id, "local-a");

        // Reconnect/foreground/auth unlock clears the gate, flushing now.
        retry_after.clear();
        let immediate = select_retry_candidate(&rows, &retry_after, now).expect("immediate");
        assert_eq!(immediate.id, "local-a");
    }

    #[test]
    fn accepted_pending_rows_settle_and_stay_quiet_online() {
        let mut accepted = saved("m-accepted");
        accepted.direction = "outgoing".to_owned();
        accepted.status = "pending".to_owned();
        accepted.client_id = Some("client-accepted".to_owned());
        accepted.remote_id = Some("wa-remote-9".to_owned());
        assert!(outbox::is_accepted_pending(&accepted));
        assert!(!auto_retry_eligible(&accepted));
        assert!(!retry_allowed(&accepted, false));
        let sent = outbox::accepted_server_message(accepted.clone());
        assert_eq!(sent.status, "sent");

        let mut queued = saved("local-q");
        queued.direction = "outgoing".to_owned();
        queued.status = "pending".to_owned();
        queued.client_id = Some("client-q".to_owned());
        queued.timestamp = "2026-12-30T12:00:00Z".to_owned();
        queued.raw_metadata = Some(serde_json::json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "code": "unconfirmed", "at": "2026-12-30T12:00:00Z" }
        }));
        let fresh = chrono::DateTime::parse_from_rfc3339("2026-12-30T12:00:02Z")
            .expect("fresh")
            .with_timezone(&Utc);
        let stalled = chrono::DateTime::parse_from_rfc3339("2026-12-30T12:00:13Z")
            .expect("stalled")
            .with_timezone(&Utc);
        assert!(!outbox::outbox_wait_detail_visible(&queued, true, fresh));
        assert!(outbox::outbox_wait_detail_visible(&queued, true, stalled));
        assert!(outbox::outbox_wait_detail_visible(&queued, false, fresh));
    }

    #[test]
    fn poll_composer_expiry_hidden_for_whatsapp_native_but_kept_elsewhere() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-30T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        assert_eq!(
            poll_expiry_for_form(true, "whatsapp", "not a number", now).expect("hidden"),
            None
        );
        assert_eq!(
            poll_expiry_for_form(false, "whatsapp", "1", now)
                .expect("local expiry")
                .as_deref(),
            Some("2026-12-30T13:00:00Z")
        );
        assert_eq!(
            poll_expiry_for_form(true, "matrix", "not a number", now).expect("hidden"),
            None
        );
        assert_eq!(
            poll_expiry_for_form(false, "matrix", "1", now)
                .expect("local expiry")
                .as_deref(),
            Some("2026-12-30T13:00:00Z")
        );
        assert_eq!(
            poll_expiry_for_form(true, "telegram", "", now).expect("blank"),
            None
        );
        assert!(poll_expiry_for_form(true, "telegram", "nope", now).is_err());
        let form = PollFormState::new("c1");
        assert_eq!(form.options, vec![String::new(), String::new()]);
        assert!(!form.multiple);
        assert!(!form.anonymous);
        assert!(form.expires_hours.is_empty());
    }

    #[test]
    fn stale_cached_whatsapp_native_poll_resolves_open_and_votable() {
        use ppipac_desktop_core::polls::{
            poll_expiry_text, poll_vote_affordance, PollVoteAffordance,
        };

        let app = test_app();
        let at = Utc::now();
        let stale: Poll = serde_json::from_value(serde_json::json!({
            "id": "p1",
            "question": "Lunch?",
            "options": [{"id": "a", "text": "Yes"}, {"id": "b", "text": "No"}],
            "native": true,
            "closed": true,
            "expires_at": (at - chrono::Duration::hours(1)).to_rfc3339(),
            "votes": [],
            "totals": []
        }))
        .expect("poll");
        let mut message = saved("m-poll");
        message.kind = "poll".to_owned();
        message.text = None;
        message.source = "whatsapp".to_owned();
        message.poll = Some(stale);
        app.cache.upsert_message(&message).expect("cache");

        // The cached row is not in the loaded page; resolve through the cache.
        let (poll, source, is_mine) = app.poll_context_for("m-poll").expect("poll");
        assert_eq!(source, "whatsapp");
        assert!(!is_mine);
        assert!(poll.is_open_at_for(&source, at));
        assert!(poll.can_vote_at_for(&source, at));
        assert_eq!(poll.state_label_for(&source, at), "Open");
        assert_eq!(poll_expiry_text(&poll, &source, at), "");
        assert_eq!(
            poll_vote_affordance(&poll, "you", true, &source, at),
            PollVoteAffordance::Vote
        );
    }
    #[test]
    fn trusted_browser_url_accepts_snapchat_and_google_oauth_only() {
        assert!(trusted_browser_url("https://accounts.snapchat.com/v2/login").is_some());
        assert!(
            trusted_browser_url("https://accounts.google.com/o/oauth2/v2/auth?client_id=x")
                .is_some()
        );
        assert!(trusted_browser_url("http://accounts.google.com/o/oauth2/v2/auth").is_none());
        assert!(
            trusted_browser_url("https://accounts.google.com.evil.test/o/oauth2/v2/auth").is_none()
        );
        assert!(trusted_browser_url("https://evil.test/auth").is_none());
        assert!(trusted_browser_url("javascript:alert(1)").is_none());
    }

    fn voice_wire(id: &str) -> WireMessage {
        let mut message = saved(id);
        message.kind = "audio".to_owned();
        message.text = None;
        message.source = "whatsapp".to_owned();
        message.media = Some(MediaRef {
            id: format!("media-{id}"),
            kind: "audio".to_owned(),
            mime_type: "audio/ogg".to_owned(),
            file_name: Some("voice.ogg".to_owned()),
            size_bytes: 128,
            width: None,
            height: None,
            duration_ms: Some(2_000),
            thumbnail_available: false,
            voice_note: true,
            waveform: None,
            transcription: None,
            transcription_status: None,
        });
        message
    }

    fn transcript_response(
        message_id: &str,
        status: &str,
        text: Option<&str>,
        error: Option<&str>,
    ) -> TranscriptResponse {
        TranscriptResponse {
            message_id: message_id.to_owned(),
            status: status.to_owned(),
            text: text.map(str::to_owned),
            language: None,
            error: error.map(str::to_owned),
        }
    }

    fn app_with_voice(id: &str) -> (App, WireMessage) {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        app.selected_chat = Some("c1".to_owned());
        let message = voice_wire(id);
        app.cache.upsert_message(&message).expect("cache");
        app.messages = vec![message.clone()];
        (app, message)
    }

    #[test]
    fn transcribe_voice_pending_polls_to_ready_and_persists_cache() {
        let (mut app, _) = app_with_voice("v1");
        let epoch = app.voice_transcript_epoch;
        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v1".to_owned(),
            epoch,
            result: Ok(transcript_response("v1", "pending", None, None)),
        });
        assert!(matches!(
            app.voice_transcript_states.get("v1"),
            Some(TranscriptUiState::Pending)
        ));
        assert!(app.voice_transcript_polls.contains_key("v1"));
        assert!(app.transcripts.contains("v1"));
        assert_eq!(
            app.messages[0]
                .media
                .as_ref()
                .and_then(|media| media.transcription_status.as_deref()),
            Some("pending")
        );

        let _ = app.update(Message::TranscriptPolled {
            message_id: "v1".to_owned(),
            epoch,
            result: Ok(transcript_response("v1", "pending", None, None)),
        });
        let poll = app.voice_transcript_polls.get("v1").expect("poll");
        assert_eq!(poll.attempts, 1);
        assert!(!poll.in_flight);
        assert!(poll.next_at > Instant::now());

        let _ = app.update(Message::TranscriptPolled {
            message_id: "v1".to_owned(),
            epoch,
            result: Ok(transcript_response(
                "v1",
                "ready",
                Some("  hello world "),
                None,
            )),
        });
        assert!(app.voice_transcript_states.get("v1").is_none());
        assert!(!app.voice_transcript_polls.contains_key("v1"));
        assert!(app.transcripts.contains("v1"));
        let media = app.messages[0].media.as_ref().expect("media");
        assert_eq!(media.transcription.as_deref(), Some("hello world"));
        assert_eq!(media.transcription_status.as_deref(), Some("ready"));
        let cached = app.cache.get_message("v1").expect("cache").expect("row");
        let cached_media = cached.media.expect("cached media");
        assert_eq!(cached_media.transcription.as_deref(), Some("hello world"));
        assert_eq!(cached_media.transcription_status.as_deref(), Some("ready"));
    }

    #[test]
    fn transcript_errors_are_friendly_bounded_and_retryable() {
        let (mut app, _) = app_with_voice("v2");
        let epoch = app.voice_transcript_epoch;
        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v2".to_owned(),
            epoch,
            result: Err(CoreError::Locked),
        });
        match app.voice_transcript_states.get("v2") {
            Some(TranscriptUiState::Failed { message, retryable }) => {
                assert!(!retryable);
                assert!(message.to_lowercase().contains("locked"));
            }
            other => panic!("unexpected state: {other:?}"),
        }

        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v2".to_owned(),
            epoch,
            result: Err(CoreError::Network("offline".into())),
        });
        assert!(matches!(
            app.voice_transcript_states.get("v2"),
            Some(TranscriptUiState::Failed {
                retryable: true,
                ..
            })
        ));

        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v2".to_owned(),
            epoch,
            result: Err(CoreError::Http {
                status: 400,
                code: "not_audio".into(),
                message: "not a voice note".into(),
            }),
        });
        match app.voice_transcript_states.get("v2") {
            Some(TranscriptUiState::Failed { message, retryable }) => {
                assert!(!retryable);
                assert!(message.contains("voice notes"));
            }
            other => panic!("unexpected state: {other:?}"),
        }

        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v2".to_owned(),
            epoch,
            result: Ok(transcript_response("v2", "unavailable", None, None)),
        });
        assert!(matches!(
            app.voice_transcript_states.get("v2"),
            Some(TranscriptUiState::Unavailable { .. })
        ));

        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v2".to_owned(),
            epoch,
            result: Ok(transcript_response("v2", "failed", None, Some("no speech"))),
        });
        match app.voice_transcript_states.get("v2") {
            Some(TranscriptUiState::Failed { message, retryable }) => {
                assert!(retryable);
                assert!(message.contains("no speech"));
            }
            other => panic!("unexpected failed state: {other:?}"),
        }

        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v2".to_owned(),
            epoch,
            result: Ok(transcript_response("v2", "none", None, None)),
        });
        assert!(app.voice_transcript_states.get("v2").is_none());
        assert!(!app.voice_transcript_polls.contains_key("v2"));
        assert_eq!(
            app.messages[0]
                .media
                .as_ref()
                .and_then(|media| media.transcription_status.as_deref()),
            Some("none")
        );

        // A pending poll is bounded and ends with a retryable timeout error.
        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v2".to_owned(),
            epoch,
            result: Ok(transcript_response("v2", "pending", None, None)),
        });
        app.voice_transcript_polls
            .get_mut("v2")
            .expect("poll")
            .attempts = voice::TRANSCRIPT_MAX_POLLS - 1;
        let _ = app.update(Message::TranscriptPolled {
            message_id: "v2".to_owned(),
            epoch,
            result: Ok(transcript_response("v2", "pending", None, None)),
        });
        assert!(!app.voice_transcript_polls.contains_key("v2"));
        match app.voice_transcript_states.get("v2") {
            Some(TranscriptUiState::Failed {
                retryable: true, ..
            }) => {}
            other => panic!("unexpected timeout state: {other:?}"),
        }
    }

    #[test]
    fn transcript_polls_stop_on_hide_chat_switch_lock_and_merge_ws() {
        let (mut app, _) = app_with_voice("v3");
        let epoch = app.voice_transcript_epoch;
        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v3".to_owned(),
            epoch,
            result: Ok(transcript_response("v3", "pending", None, None)),
        });
        assert!(app.voice_transcript_polls.contains_key("v3"));

        // One pending poll records its attempt count.
        let _ = app.update(Message::TranscriptPolled {
            message_id: "v3".to_owned(),
            epoch,
            result: Ok(transcript_response("v3", "pending", None, None)),
        });
        assert_eq!(app.voice_transcript_attempts.get("v3").copied(), Some(1));

        // Hidden/unfocused window stops polling and rejects late replies.
        let _ = app.update(Message::WindowEvent(window::Event::Unfocused));
        assert!(!app.window_focused);
        assert!(app.voice_transcript_polls.is_empty());
        assert_ne!(app.voice_transcript_epoch, epoch);
        let _ = app.update(Message::TranscriptPolled {
            message_id: "v3".to_owned(),
            epoch,
            result: Ok(transcript_response("v3", "ready", Some("late"), None)),
        });
        assert_eq!(
            app.messages[0]
                .media
                .as_ref()
                .and_then(|media| media.transcription.as_deref()),
            None
        );

        // Focus restores the pending poll and preserves the attempt budget.
        app.window_focused = true;
        app.resume_transcript_polls();
        assert_eq!(
            app.voice_transcript_polls
                .get("v3")
                .expect("resumed poll")
                .attempts,
            1
        );

        // Switching away stops polls; returning re-arms local pending rows
        // even if the initial POST result never landed.
        let _ = app.update(Message::SelectChat("c2".to_owned()));
        assert!(app.voice_transcript_polls.is_empty());
        let _ = app.update(Message::SelectChat("c1".to_owned()));
        assert!(app.voice_transcript_polls.contains_key("v3"));

        // WS/refetch merge adopts a ready transcript and opens the panel.
        let (mut app, mut message) = app_with_voice("v4");
        let epoch = app.voice_transcript_epoch;
        let _ = app.update(Message::TranscribeVoiceDone {
            message_id: "v4".to_owned(),
            epoch,
            result: Ok(transcript_response("v4", "pending", None, None)),
        });
        let media = message.media.as_mut().expect("media");
        media.transcription = Some("from websocket".to_owned());
        media.transcription_status = Some("ready".to_owned());
        let task = app.handle_ws_event(WsEvent::MessageUpdated(message));
        drop(task);
        assert!(app.voice_transcript_states.get("v4").is_none());
        assert!(!app.voice_transcript_polls.contains_key("v4"));
        assert!(app.transcripts.contains("v4"));

        // Lock/logout clears transcript overlays and open panels.
        app.enter_locked_state();
        assert!(app.voice_transcript_states.is_empty());
        assert!(app.transcripts.is_empty());
        assert!(app.voice_transcript_polls.is_empty());
    }

    fn share_test_models() -> (Chat, Contact, Poll, WireMessage) {
        let chat = Chat {
            id: "c1".to_owned(),
            title: "Team chat".to_owned(),
            kind: "group".to_owned(),
            avatar_url: None,
            last_message_at: None,
            unread_count: 0,
            archived: false,
            muted: false,
            notification_level: NotificationLevel::All,
            muted_until: None,
            native_polls: None,
            snoozed_until: None,
            remote_id: None,
            source: "local".to_owned(),
            account_id: None,
            last_message_preview: None,
            disappearing_seconds: None,
            pinned_messages: Vec::new(),
        };
        let contact = Contact {
            id: "alice".to_owned(),
            name: Some("Alice".to_owned()),
            phone_number: Some("+420 123".to_owned()),
            avatar_url: None,
        };
        let poll = Poll {
            id: "poll-1".to_owned(),
            question: "Lunch?".to_owned(),
            options: vec![
                ppipac_desktop_core::models::PollOption {
                    id: "o1".to_owned(),
                    text: "Thai".to_owned(),
                },
                ppipac_desktop_core::models::PollOption {
                    id: "o2".to_owned(),
                    text: "Pizza".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
            counts_partial: false,
        };
        let mut message = saved("m1");
        message.chat_id = "c1".to_owned();
        message.sender_id = "alice".to_owned();
        message.raw_metadata = Some(serde_json::json!({ "desktop_sender_name": "Alice" }));
        (chat, contact, poll, message)
    }

    #[test]
    fn share_action_toasts_confirmations_and_friendly_errors() {
        let mut app = test_app();

        app.apply_share_action(ShareAction::Copied);
        let toast = app.toast.as_ref().expect("toast");
        assert_eq!(toast.tone, ToastTone::Success);
        assert!(toast.text.contains("Copied to clipboard"));

        app.apply_share_action(ShareAction::Shared);
        let toast = app.toast.as_ref().expect("toast");
        assert_eq!(toast.tone, ToastTone::Success);
        assert_eq!(toast.text, "Shared.");

        app.apply_share_action(ShareAction::Unavailable);
        let toast = app.toast.as_ref().expect("toast");
        assert_eq!(toast.tone, ToastTone::Info);
        assert_eq!(toast.text, "Nothing to share here.");

        app.apply_share_action(ShareAction::Failed("clipboard busy".to_owned()));
        let toast = app.toast.as_ref().expect("toast");
        assert_eq!(toast.tone, ToastTone::Error);
        assert!(toast.text.contains("Couldn't share: clipboard busy"));
    }

    #[test]
    fn share_message_copies_payload_and_marks_confirmation_toast() {
        let (chat, _, _, message) = share_test_models();
        let mut app = test_app();
        app.chats = vec![ChatWithLastMessage {
            chat,
            last_message: None,
        }];
        app.selected_chat = Some("c1".to_owned());
        app.messages = vec![message.clone()];

        let payload = app
            .share_payload_for_message(&message, None)
            .expect("payload");
        let clipboard = payload.clipboard_text();
        assert!(clipboard.contains("Alice in Team chat:"));
        assert!(clipboard.contains("Saved m1"));
        assert!(clipboard.contains("https://ppipac.solta.tech/app/chat/c1?message=m1"));

        let _ = app.update(Message::Share(payload));
        let toast = app.toast.as_ref().expect("toast");
        assert_eq!(toast.tone, ToastTone::Success);
        assert!(toast.text.contains("Copied to clipboard"));

        let _ = app.update(Message::ShareUnavailable);
        let toast = app.toast.as_ref().expect("toast");
        assert_eq!(toast.tone, ToastTone::Info);
        assert_eq!(toast.text, "Nothing to share here.");
    }

    #[test]
    fn share_payloads_cover_media_poll_transcript_contact_and_link() {
        let (chat, contact, poll, mut message) = share_test_models();
        let mut app = test_app();
        app.chats = vec![ChatWithLastMessage {
            chat: chat.clone(),
            last_message: None,
        }];
        app.contacts = vec![contact.clone()];

        // Media with caption and filename.
        let mut media_message = message.clone();
        media_message.text = None;
        media_message.kind = "image".to_owned();
        media_message.media = Some(MediaRef {
            id: "media-42".to_owned(),
            kind: "image".to_owned(),
            mime_type: "image/jpeg".to_owned(),
            file_name: Some("holiday.jpg".to_owned()),
            size_bytes: 10,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: false,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        });
        let media_payload = app
            .share_payload_for_media(
                &media_message,
                media_message.media.as_ref().unwrap(),
                Some("Day 1"),
            )
            .expect("media payload");
        let media_text = media_payload.clipboard_text();
        assert!(media_text.contains("Photo: holiday.jpg"));
        assert!(media_text.contains("Day 1"));
        assert!(!media_text.contains("media-42"));

        // Poll.
        let mut poll_message = message.clone();
        poll_message.poll = Some(poll.clone());
        let poll_payload = app
            .share_payload_for_poll(&poll_message, &poll)
            .expect("poll payload");
        let poll_text = poll_payload.clipboard_text();
        assert!(poll_text.contains("Poll: Lunch?"));
        assert!(poll_text.contains("1. Thai"));
        assert!(poll_text.contains("2. Pizza"));

        // Transcript.
        let transcript_payload = app
            .share_payload_for_transcript(&message, "Spoken words")
            .expect("transcript payload");
        let transcript_text = transcript_payload.clipboard_text();
        assert!(transcript_text.contains("Voice note transcript"));
        assert!(transcript_text.contains("Spoken words"));

        // Contact/profile.
        let contact_payload = app
            .share_payload_for_contact(&chat, Some(&contact))
            .expect("contact payload");
        let contact_text = contact_payload.clipboard_text();
        assert!(contact_text.contains("FN:Alice"));
        assert!(contact_text.contains("TEL:+420 123"));
        assert!(contact_text.contains("/app/chat/c1"));

        // Link extraction/sharing.
        message.text = Some("Read https://example.com/post.".to_owned());
        let url = share::first_link(message.text.as_deref().unwrap()).expect("link");
        let link_payload = app
            .share_payload_for_link(&message, &url)
            .expect("link payload");
        let link_text = link_payload.clipboard_text();
        assert!(link_text.contains("https://example.com/post"));
        assert!(link_text.contains("Link from Alice in Team chat"));

        // Deleted and view-once items are not shareable.
        let mut deleted = message.clone();
        deleted.deleted = true;
        assert!(app.share_payload_for_message(&deleted, None).is_none());
        let mut view_once = message;
        view_once.view_once = true;
        assert!(app.share_payload_for_message(&view_once, None).is_none());
    }

    #[test]
    fn transcript_reload_preserves_ready_text_and_failure_detail() {
        let (mut app, _) = app_with_voice("v5");
        // Local ready text survives a refetch snapshot that lacks transcription.
        app.messages[0].media.as_mut().expect("media").transcription =
            Some("already transcribed".to_owned());
        app.messages[0]
            .media
            .as_mut()
            .expect("media")
            .transcription_status = Some("ready".to_owned());
        app.reload_selected_messages();
        let media = app.messages[0].media.as_ref().expect("media");
        assert_eq!(media.transcription.as_deref(), Some("already transcribed"));
        assert_eq!(media.transcription_status.as_deref(), Some("ready"));
        let cached = app.cache.get_message("v5").expect("cache").expect("row");
        assert_eq!(
            cached.media.expect("media").transcription.as_deref(),
            Some("already transcribed")
        );

        // Detailed local failure copy is not replaced by generic server copy.
        app.voice_transcript_states.insert(
            "v5".to_owned(),
            TranscriptUiState::Failed {
                message: "detailed failure".to_owned(),
                retryable: true,
            },
        );
        let mut failed = app.messages[0].clone();
        let failed_media = failed.media.as_mut().expect("media");
        failed_media.transcription = None;
        failed_media.transcription_status = Some("failed".to_owned());
        app.cache.upsert_message(&failed).expect("cache");
        // Reload from cache would drop local ready text; restore it first,
        // then exercise adoption of the failed media status.
        app.messages[0] = failed.clone();
        app.adopt_voice_transcript_from_message(&failed);
        match app.voice_transcript_states.get("v5") {
            Some(TranscriptUiState::Failed { message, .. }) => {
                assert_eq!(message, "detailed failure");
            }
            other => panic!("unexpected state: {other:?}"),
        }
    }
    fn private_chat(id: &str, title: &str, kind: &str, source: &str) -> Chat {
        serde_json::from_value(serde_json::json!({
            "id": id,
            "title": title,
            "kind": kind,
            "source": source
        }))
        .expect("chat")
    }

    fn private_group_message() -> WireMessage {
        let mut message = saved("gm-1");
        message.chat_id = "group-1".to_owned();
        message.sender_id = "alice@s.whatsapp.net".to_owned();
        message.source = "whatsapp".to_owned();
        message.text = Some("group secret".to_owned());
        message
    }

    fn private_draft(message: &WireMessage, chat: &Chat) -> private_reply::PrivateReplyDraft {
        private_reply::PrivateReplyDraft::from_message(message, chat, "Alice".to_owned())
            .expect("draft")
    }

    #[test]
    fn private_reply_action_gates_group_incoming_whatsapp_messages_only() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        app.user = Some(User {
            id: "me".to_owned(),
            username: "me".to_owned(),
            storage_mode: StorageMode::Encrypted,
            created_at: "2026-12-03T12:00:00Z".to_owned(),
        });
        let group = private_chat("group-1", "Studio", "group", "whatsapp");
        app.chats = vec![
            ChatWithLastMessage {
                chat: group.clone(),
                last_message: None,
            },
            ChatWithLastMessage {
                chat: private_chat("dm-1", "Alice", "direct", "whatsapp"),
                last_message: None,
            },
            ChatWithLastMessage {
                chat: private_chat("tg-1", "Telegram group", "group", "telegram"),
                last_message: None,
            },
        ];
        let caps = Capabilities::for_source("whatsapp");
        let message = private_group_message();
        assert!(app.can_reply_privately_for(&message, &caps));

        let mut outgoing = message.clone();
        outgoing.direction = "outgoing".to_owned();
        assert!(!app.can_reply_privately_for(&outgoing, &caps));

        let mut deleted = message.clone();
        deleted.deleted = true;
        assert!(!app.can_reply_privately_for(&deleted, &caps));

        let mut own = message.clone();
        own.sender_id = "me".to_owned();
        assert!(!app.can_reply_privately_for(&own, &caps));

        let mut direct = message.clone();
        direct.chat_id = "dm-1".to_owned();
        assert!(!app.can_reply_privately_for(&direct, &caps));

        let telegram = Capabilities::for_source("telegram");
        let mut telegram_message = message.clone();
        telegram_message.chat_id = "tg-1".to_owned();
        assert!(!app.can_reply_privately_for(&telegram_message, &telegram));
    }

    #[test]
    fn private_reply_opened_selects_dm_and_seeds_quote_without_rewriting_draft() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        let group = private_chat("group-1", "Studio", "group", "whatsapp");
        app.chats = vec![ChatWithLastMessage {
            chat: group.clone(),
            last_message: None,
        }];
        app.selected_chat = Some("group-1".to_owned());
        app.composer = text_editor::Content::with_text("group draft");
        app.cache
            .set_draft("dm-1", "existing dm draft")
            .expect("draft");
        let message = private_group_message();
        let draft = private_draft(&message, &group);
        let token = app.private_reply_epoch;
        let dm = private_chat("dm-1", "Alice", "direct", "whatsapp");

        let _ = app.update(Message::PrivateReplyOpened {
            token,
            draft: draft.clone(),
            result: Ok(dm),
        });
        assert_eq!(app.selected_chat.as_deref(), Some("dm-1"));
        assert_eq!(app.workspace_view, WorkspaceView::Conversation);
        assert_eq!(app.pending_private_reply.as_ref(), Some(&draft));
        assert!(app.reply_to.is_none());
        assert_eq!(app.composer.text(), "existing dm draft");
        assert!(app.cache.get_chat("dm-1").expect("cache").is_some());

        // The source chat draft is still saved when switching away.
        assert_eq!(
            app.cache.draft("group-1").expect("cached draft").as_deref(),
            Some("group draft")
        );
    }

    #[test]
    fn private_reply_open_failure_keeps_source_chat_and_draft() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        let group = private_chat("group-1", "Studio", "group", "whatsapp");
        app.chats = vec![ChatWithLastMessage {
            chat: group.clone(),
            last_message: None,
        }];
        app.selected_chat = Some("group-1".to_owned());
        app.composer = text_editor::Content::with_text("group draft");
        let draft = private_draft(&private_group_message(), &group);
        let token = app.private_reply_epoch;
        let _ = app.update(Message::PrivateReplyOpened {
            token,
            draft: draft.clone(),
            result: Err(CoreError::UnsupportedCapability("no".to_owned())),
        });
        assert_eq!(app.selected_chat.as_deref(), Some("group-1"));
        assert_eq!(app.composer.text(), "group draft");
        assert!(app.pending_private_reply.is_none());
        let toast = app.toast.as_ref().expect("toast");
        assert_eq!(toast.tone, ToastTone::Error);
        assert!(toast.text.contains("doesn't support private replies"));
    }

    #[test]
    fn private_reply_send_queues_source_id_and_offline_retry_keeps_it() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        let group = private_chat("group-1", "Studio", "group", "whatsapp");
        let dm = private_chat("dm-1", "Alice", "direct", "whatsapp");
        app.cache.upsert_chat(&group).expect("group cache");
        app.cache.upsert_chat(&dm).expect("dm cache");
        app.reload_chats();
        app.selected_chat = Some("dm-1".to_owned());
        let draft = private_draft(&private_group_message(), &group);
        app.pending_private_reply = Some(draft.clone());
        app.composer = text_editor::Content::with_text("my answer");

        let _ = app.update(Message::Send);
        assert!(app.pending_private_reply.is_none());
        assert_eq!(app.composer.text(), "");
        let messages = app.cache.load_all_messages("dm-1").expect("messages");
        assert_eq!(messages.len(), 1);
        let local = &messages[0];
        assert_eq!(local.text.as_deref(), Some("my answer"));
        assert!(local.reply_to.is_none());
        let preview = local.reply.as_ref().expect("optimistic quote");
        assert!(preview.private_reply);
        assert_eq!(preview.source_sender_name.as_deref(), Some("Alice"));
        assert_eq!(preview.source_chat_title.as_deref(), Some("Studio"));
        assert_eq!(
            private_reply::PrivateReplyDraft::from_message_metadata(local),
            Some(draft.clone())
        );

        // Offline / retryable failure leaves the row queued with the source id.
        let local_id = local.id.clone();
        let _ = app.update(Message::SendDone {
            local_id: local_id.clone(),
            result: Err(SendFailure {
                message: "offline".to_owned(),
                kind: outbox::SendFailureKind::Network,
                code: "network_error".to_owned(),
            }),
        });
        let queued = app
            .cache
            .get_message(&local_id)
            .expect("cache")
            .expect("queued row");
        assert!(outbox::is_queued(&queued));
        assert_eq!(
            private_reply::PrivateReplyDraft::from_message_metadata(&queued),
            Some(draft)
        );
    }

    #[test]
    fn private_reply_unsupported_falls_back_to_clean_normal_message() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        let group = private_chat("group-1", "Studio", "group", "whatsapp");
        let dm = private_chat("dm-1", "Alice", "direct", "whatsapp");
        app.cache.upsert_chat(&group).expect("group cache");
        app.cache.upsert_chat(&dm).expect("dm cache");
        app.reload_chats();
        app.selected_chat = Some("dm-1".to_owned());
        let draft = private_draft(&private_group_message(), &group);
        app.pending_private_reply = Some(draft);
        app.composer = text_editor::Content::with_text("my answer");
        let _ = app.update(Message::Send);
        let local = app
            .cache
            .load_all_messages("dm-1")
            .expect("messages")
            .remove(0);
        let local_id = local.id.clone();

        let _ = app.update(Message::SendDone {
            local_id: local_id.clone(),
            result: Err(SendFailure {
                message: "legacy server".to_owned(),
                kind: outbox::SendFailureKind::Permanent,
                code: "private_reply_unsupported".to_owned(),
            }),
        });
        let fallback = app
            .cache
            .get_message(&local_id)
            .expect("cache")
            .expect("row");
        let text = fallback.text.as_deref().expect("fallback text");
        assert_eq!(text, "↪︎ Alice (Studio): group secret\n\nmy answer");
        assert!(!text.contains("> "));
        assert!(fallback.reply.is_none());
        assert!(fallback.reply_to.is_none());
        assert!(private_reply::PrivateReplyDraft::from_message_metadata(&fallback).is_none());
        let toast = app.toast.as_ref().expect("fallback toast");
        assert_eq!(toast.text, private_reply::FALLBACK_TOAST);
        assert!(app.send_in_flight);
    }

    #[test]
    fn private_reply_quote_jump_opens_source_group_and_reports_missing() {
        let mut app = test_app();
        app.screen = Screen::Workspace;
        let group = private_chat("group-1", "Studio", "group", "whatsapp");
        let dm = private_chat("dm-1", "Alice", "direct", "whatsapp");
        app.cache.upsert_chat(&group).expect("group cache");
        app.cache.upsert_chat(&dm).expect("dm cache");
        let message = private_group_message();
        app.cache.upsert_message(&message).expect("message cache");
        app.reload_chats();
        app.selected_chat = Some("dm-1".to_owned());

        let _ = app.update(Message::JumpToPrivateReplySource {
            chat_id: "group-1".to_owned(),
            message_id: "gm-1".to_owned(),
        });
        assert_eq!(app.selected_chat.as_deref(), Some("group-1"));
        assert_eq!(app.highlight_message_id.as_deref(), Some("gm-1"));
        assert!(app.messages.iter().any(|row| row.id == "gm-1"));

        // Missing chat keeps the current selection and shows a friendly notice.
        let _ = app.update(Message::JumpToPrivateReplySource {
            chat_id: "ghost".to_owned(),
            message_id: "gm-x".to_owned(),
        });
        assert_eq!(app.selected_chat.as_deref(), Some("group-1"));
        assert_eq!(
            app.toast.as_ref().map(|toast| toast.text.as_str()),
            Some("That group chat is no longer available.")
        );

        // Missing message context reports a friendly notice instead of crashing.
        app.highlight_message_id = Some("gm-missing".to_owned());
        let _ = app.update(Message::PrivateReplySourceLoaded {
            chat_id: "group-1".to_owned(),
            message_id: "gm-missing".to_owned(),
            result: Err("not found".to_owned()),
        });
        assert!(app.highlight_message_id.is_none());
        assert_eq!(
            app.toast.as_ref().map(|toast| toast.text.as_str()),
            Some("The original message isn't available in this chat.")
        );
    }

    #[test]
    fn register_always_requires_vault_pin_and_confirmation() {
        let mut app = test_app();
        app.screen = Screen::Register;
        app.register_username = "alice".to_owned();
        app.register_password = "password".to_owned();

        app.register_pin = "123".to_owned();
        app.register_pin_confirm = "123".to_owned();
        let _ = app.update(Message::SubmitRegister);
        assert_eq!(
            app.auth_error.as_deref(),
            Some("Use a vault PIN of at least six characters.")
        );
        assert!(!app.auth_busy);

        app.register_pin = "correct horse".to_owned();
        app.register_pin_confirm = "different horse".to_owned();
        let _ = app.update(Message::SubmitRegister);
        assert_eq!(
            app.auth_error.as_deref(),
            Some("The vault PINs do not match.")
        );
        assert!(!app.auth_busy);
    }

    #[test]
    fn encrypted_login_goes_to_unlock_and_unlock_enters_workspace() {
        let mut app = test_app();
        app.screen = Screen::Login;
        let created = vault::create_vault("alice", "correct horse", vault::KdfCost::testing())
            .expect("vault");
        let user = User {
            id: "u1".to_owned(),
            username: "alice".to_owned(),
            storage_mode: StorageMode::Encrypted,
            created_at: "2026-12-03T12:00:00Z".to_owned(),
        };
        let _ = app.update(Message::LoginDone(Ok(LoginResponse {
            user: user.clone(),
            token: "pp_secret".to_owned(),
            vault: created.vault.clone(),
        })));
        assert_eq!(app.screen, Screen::Unlock);
        assert!(
            app.dek.is_none(),
            "login must never enter workspace unlocked"
        );
        assert_eq!(app.vault.as_ref(), Some(&created.vault));
        assert_eq!(app.config.token.as_deref(), Some("pp_secret"));

        let epoch = app.auth_epoch;
        let _ = app.update(Message::UnlockDone {
            epoch,
            result: Ok(UnlockOutcome {
                dek: created.dek,
                server_check_pending: false,
            }),
        });
        assert_eq!(app.screen, Screen::Workspace);
        assert!(app.dek.is_some());
    }

    #[test]
    fn plain_session_restore_is_refused_with_migration_guidance() {
        let mut app = test_app();
        app.screen = Screen::Loading;
        app.config.token = Some("pp_legacy".to_owned());
        app.user = Some(User {
            id: "u1".to_owned(),
            username: "alice".to_owned(),
            storage_mode: StorageMode::Encrypted,
            created_at: "2026-12-03T12:00:00Z".to_owned(),
        });
        let _ = app.update(Message::SessionRestored(Err(
            CoreError::EncryptedStorageRequired,
        )));
        assert_eq!(app.screen, Screen::Login);
        assert_eq!(app.auth_error.as_deref(), Some(ENCRYPTED_STORAGE_REQUIRED));
        assert!(app.user.is_none());
        assert!(app.vault.is_none());
        assert_eq!(app.config.token, None);
        assert!(app.config.legacy_plain_storage);
    }

    #[test]
    fn legacy_plain_config_shows_guidance_without_deleting_file() {
        let path = std::env::temp_dir().join(format!(
            "ppipac-desktop-legacy-plain-{}.json",
            std::process::id()
        ));
        let raw = r#"{"server_url":"https://pp.example","token":"pp_secret","username":"alice","user":{"id":"u1","username":"alice","storage_mode":"plain","created_at":"2026-12-02T18:00:00Z"},"vault":{"mode":"plain","version":1}}"#;
        std::fs::write(&path, raw).expect("write");
        let store = ConfigStore::new(&path);
        let config = store.load().expect("load");
        let cache = test_cache();
        let api = ApiClient::new("http://127.0.0.1:9").ok();
        let app = App::from_parts(store, config, cache, api, None);
        assert_eq!(app.screen, Screen::Login);
        assert_eq!(app.auth_error.as_deref(), Some(ENCRYPTED_STORAGE_REQUIRED));
        assert_eq!(app.config.token, None);
        assert_eq!(std::fs::read_to_string(&path).expect("raw"), raw);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn ui_has_no_plain_storage_options_or_labels() {
        let view = include_str!("view.rs");
        let model = include_str!("mod.rs");
        let needles = [
            ["storage", "_choice"].concat(),
            ["Register", "Mode"].concat(),
            ["Plain", " mode"].concat(),
            ["Plain", " storage"].concat(),
            ["Storage", " mode"].concat(),
            ["StorageMode::", "Plain"].concat(),
            ["Vault::", "plain"].concat(),
            ["storage", "_label"].concat(),
        ];
        for needle in needles {
            assert!(!view.contains(&needle), "view.rs still contains {needle}");
            assert!(!model.contains(&needle), "mod.rs still contains {needle}");
        }
        assert!(view.contains("Encrypted at rest"));
    }

    #[test]
    fn loading_screen_title_is_the_brand_only() {
        let mut app = test_app();
        app.screen = Screen::Loading;
        assert_eq!(app.title(), "ppipac");
    }

    #[test]
    fn loading_screen_requests_frames_only_while_motion_is_allowed() {
        let mut app = test_app();
        app.screen = Screen::Loading;
        app.reduce_motion = false;
        assert!(app.needs_frames());
        app.reduce_motion = true;
        assert!(!app.needs_frames());

        app.screen = Screen::Unlock;
        app.reduce_motion = false;
        assert!(!app.needs_frames());
    }

    #[test]
    fn loading_view_is_logo_only_with_no_verbose_copy() {
        let view = include_str!("view.rs");
        let start = view.find("fn loading_view").expect("loading view");
        let tail = &view[start..];
        let end = tail
            .find("\n    fn setup_view")
            .expect("setup view follows");
        let loading = &tail[..end];
        assert!(
            loading.contains("LoadingMark"),
            "loading view uses the brand mark canvas"
        );
        assert!(
            loading.contains("loading_mark_color"),
            "mark follows the active palette"
        );
        assert!(loading.contains("loading_breath"));
        for forbidden in ["label(", "reading(", "text(", "server_url", "Connecting to"] {
            assert!(
                !loading.contains(forbidden),
                "loading view still contains visible copy/progress hint: {forbidden}"
            );
        }
        assert!(!view.contains("Connecting to your server"));
    }
}
