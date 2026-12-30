//! Source metadata, capabilities, bridge accounts, and connect-form logic.
//!
//! The server is authoritative for `GET /sources`; these definitions mirror the
//! beta contract and provide conservative defaults when an older server does
//! not expose that endpoint yet.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Sources named by the beta contract. WhatsApp is the legacy source; the rest
/// are bridge-backed.
pub const KNOWN_SOURCES: [&str; 9] = [
    "whatsapp",
    "telegram",
    "discord",
    "slack",
    "matrix",
    "instagram",
    "facebook",
    "snapchat",
    "sms",
];

/// Sources owned by the server's phone gateway rather than a connectable bridge.
pub const SERVER_OWNED_SOURCES: [&str; 1] = ["sms"];

/// Capabilities a source advertises. `partial` in the contract is represented
/// as `true` here: the action exists but the UI must state the API limit.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Capabilities {
    pub text: bool,
    pub media: bool,
    pub attachments: bool,
    pub reactions: bool,
    pub replies: bool,
    pub threads: bool,
    pub edits: bool,
    pub deletes: bool,
    pub native_polls: bool,
    /// Whether the network accepts creating a native poll from this account.
    /// `None` on older servers means fall back to `native_polls`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native_poll_create: Option<bool>,
    pub local_polls: bool,
    /// Whether media and text travel in one network message. `None` means
    /// true (older servers); Instagram user sessions send `false` and split
    /// a media+caption send into two linked rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_captions: Option<bool>,
    pub read_receipts: bool,
    pub typing: bool,
    pub presence: bool,
    pub voice: bool,
    pub stickers: bool,
    pub mentions: bool,
    pub private_reply: bool,
    /// Pin a message to the chat with a timed expiry. Only WhatsApp.
    pub pin: bool,
}

/// A single capability, used for gating individual controls.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Capability {
    Text,
    Media,
    Attachments,
    Reactions,
    Replies,
    Threads,
    Edits,
    Deletes,
    NativePolls,
    LocalPolls,
    ReadReceipts,
    Typing,
    Presence,
    Voice,
    Stickers,
    Mentions,
    PrivateReply,
    Pin,
}

impl Capabilities {
    /// Conservative capability matrix from `docs/BETA-CONTRACT.md`. Unknown
    /// sources get only text and local polls so the client never invents a
    /// network feature.
    #[must_use]
    pub fn for_source(source: &str) -> Self {
        let mut caps = Self::default();
        match source {
            "whatsapp" => {
                caps.text = true;
                caps.media = true;
                caps.attachments = true;
                caps.reactions = true;
                caps.replies = true;
                caps.edits = true;
                caps.deletes = true;
                caps.native_polls = true;
                caps.local_polls = true;
                caps.read_receipts = true;
                caps.typing = true;
                caps.presence = true;
                caps.voice = true;
                caps.stickers = true;
                caps.mentions = true;
                caps.private_reply = true;
                caps.pin = true;
            }
            "telegram" => {
                caps.text = true;
                caps.media = true;
                caps.attachments = true;
                caps.reactions = true;
                caps.replies = true;
                caps.edits = true;
                caps.deletes = true;
                caps.native_polls = true;
                caps.local_polls = true;
                caps.typing = true;
                caps.voice = true;
                caps.stickers = true;
                caps.mentions = true;
            }
            "discord" => {
                caps.text = true;
                caps.media = true;
                caps.attachments = true;
                caps.reactions = true;
                caps.replies = true;
                caps.threads = true;
                caps.edits = true;
                caps.deletes = true;
                caps.native_polls = true;
                caps.local_polls = true;
                caps.read_receipts = true;
                caps.typing = true;
                caps.presence = true;
                caps.voice = true;
                caps.stickers = true;
                caps.mentions = true;
            }
            "slack" => {
                caps.text = true;
                caps.media = true;
                caps.attachments = true;
                caps.reactions = true;
                caps.replies = true;
                caps.threads = true;
                caps.edits = true;
                caps.deletes = true;
                caps.local_polls = true;
                caps.read_receipts = true;
                caps.presence = true;
                caps.voice = true;
                caps.mentions = true;
            }
            "matrix" => {
                caps.text = true;
                caps.media = true;
                caps.attachments = true;
                caps.reactions = true;
                caps.replies = true;
                caps.threads = true;
                caps.edits = true;
                caps.deletes = true;
                caps.native_polls = true;
                caps.local_polls = true;
                caps.read_receipts = true;
                caps.typing = true;
                caps.presence = true;
                caps.voice = true;
                caps.stickers = true;
                caps.mentions = true;
            }
            "instagram" => {
                caps.text = true;
                caps.media = true;
                caps.attachments = true;
                caps.reactions = true;
                caps.replies = true;
                caps.local_polls = true;
                caps.read_receipts = true;
                caps.typing = true;
                caps.voice = true;
                caps.mentions = true;
            }
            "facebook" => {
                caps.text = true;
                caps.media = true;
                caps.attachments = true;
                caps.reactions = true;
                caps.replies = true;
                caps.deletes = true;
                caps.local_polls = true;
                caps.read_receipts = true;
                caps.typing = true;
                caps.voice = true;
                caps.mentions = true;
            }
            // Snapchat Web supports text, media and replies only. There are no
            // reactions, edits, polls, attachments, receipts or typing events.
            "snapchat" => {
                caps.text = true;
                caps.media = true;
                caps.replies = true;
            }
            // SMS chats are relayed by the server's phone gateway and are
            // text-only: media, reactions, replies, edits, deletes, typing,
            // presence, receipts and polls are not available.
            "sms" => {
                caps.text = true;
            }
            // Instance-local rooms copy text only; attachments become an
            // `[attachment]` placeholder and the other actions do not fan out.
            "local" => {
                caps.text = true;
            }
            _ => {
                caps.text = true;
                caps.local_polls = true;
            }
        }
        caps.native_poll_create = Some(caps.native_polls);
        caps.media_captions = Some(true);
        caps
    }

    #[must_use]
    pub fn allows(&self, capability: Capability) -> bool {
        match capability {
            Capability::Text => self.text,
            Capability::Media => self.media,
            Capability::Attachments => self.attachments,
            Capability::Reactions => self.reactions,
            Capability::Replies => self.replies,
            Capability::Threads => self.threads,
            Capability::Edits => self.edits,
            Capability::Deletes => self.deletes,
            Capability::NativePolls => self.native_polls,
            Capability::LocalPolls => self.local_polls,
            Capability::ReadReceipts => self.read_receipts,
            Capability::Typing => self.typing,
            Capability::Presence => self.presence,
            Capability::Voice => self.voice,
            Capability::Stickers => self.stickers,
            Capability::Mentions => self.mentions,
            Capability::PrivateReply => self.private_reply,
            Capability::Pin => self.pin,
        }
    }

    /// True when neither polls nor text is available; used to decide whether a
    /// server payload was actually populated.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }

    #[must_use]
    pub fn polls(&self) -> bool {
        self.native_polls || self.local_polls
    }

    /// Whether the network accepts creating a native poll (older servers omit
    /// `native_poll_create`, so fall back to `native_polls`).
    #[must_use]
    pub fn can_create_native_poll(&self) -> bool {
        self.native_polls && self.native_poll_create.unwrap_or(true)
    }

    /// Whether the composer may create a poll at all: local polls always work;
    /// native creation needs `native_poll_create`.
    #[must_use]
    pub fn can_create_poll_capability(&self) -> bool {
        self.local_polls || self.can_create_native_poll()
    }

    /// True when a source can read/vote native polls but cannot create one
    /// (e.g. Instagram user sessions with `native_polls: true`,
    /// `native_poll_create: false`, `local_polls: false`).
    #[must_use]
    pub fn poll_creation_read_only(&self) -> bool {
        self.native_polls && self.native_poll_create == Some(false) && !self.local_polls
    }

    /// Whether media and text travel together on this source.
    #[must_use]
    pub fn media_captions_supported(&self) -> bool {
        self.media_captions.unwrap_or(true)
    }

    #[must_use]
    pub fn can_send_media(&self) -> bool {
        self.media || self.attachments
    }
}

/// Whether the composer may create a poll in this chat, mirroring the server
/// resolution: local polls first, then native creation gated by
/// `native_polls` + `native_poll_create` and the server-resolved
/// `chat.native_polls` flag (which covers a connected legacy WhatsApp session
/// without an account row).
#[must_use]
pub fn can_create_poll_in_chat(
    capabilities: &Capabilities,
    account_backed: bool,
    chat_native_polls: Option<bool>,
    source: &str,
) -> bool {
    if capabilities.local_polls {
        return true;
    }
    if !capabilities.can_create_native_poll() {
        return false;
    }
    if chat_native_polls == Some(false) {
        return false;
    }
    if chat_native_polls == Some(true) {
        return true;
    }
    if account_backed {
        return true;
    }
    // Older servers omit chat.native_polls; legacy WhatsApp still sends
    // through the user's paired bridge session.
    source == "whatsapp"
}

/// Whether a native poll ballot can be cast from the desktop, mirroring the
/// server vote gate: WhatsApp's paired device or legacy bridge session can
/// always vote (even when `native_polls` is omitted/false on older records),
/// and an account-backed Instagram user session only when its capabilities
/// advertise `native_polls`. Every other source stays read-only.
#[must_use]
pub fn can_vote_native_poll(
    capabilities: &Capabilities,
    source: &str,
    account_backed: bool,
) -> bool {
    if supports_native_poll_voting(source) {
        return true;
    }
    source == "instagram" && capabilities.native_polls && account_backed
}

/// One credential input a source needs. Values are never returned by the API.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CredentialField {
    pub name: String,
    #[serde(default)]
    pub label: String,
    #[serde(rename = "type", alias = "field_type", default = "default_field_type")]
    pub kind: String,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub placeholder: Option<String>,
    #[serde(default)]
    pub help: Option<String>,
    /// `bot` or `user`; `None` (or a missing tag) applies to both sign-in modes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<String>,
}

fn default_field_type() -> String {
    "text".to_owned()
}

/// Sign-in modes the connect form can offer. A source that advertises no
/// `when: "user"` field is bot-only.
pub const SIGN_IN_MODES: [&str; 2] = ["bot", "user"];

/// Sources whose user mode finishes with a code/password conversation, or a
/// browser sign-in followed by cookie verification for Snapchat.
pub const INTERACTIVE_LOGIN_SOURCES: [&str; 4] = ["telegram", "instagram", "discord", "snapchat"];

/// Sources whose interactive login opens the platform website and finishes by
/// verifying cookies harvested from that signed-in browser session.
pub const BROWSER_LOGIN_SOURCES: [&str; 1] = ["snapchat"];

/// Sources that can link an account by showing a QR code to the platform app.
pub const QR_LOGIN_SOURCES: [&str; 1] = ["discord"];

/// Sources whose bridge can cast a native-poll ballot as the account holder.
///
/// Only WhatsApp: the linked device *is* the owner's own client, so its ballot
/// is a real vote. Every other source is a bot with no vote endpoint, and its
/// native polls stay read-only. Mirrors `Source::supports_bot_voting` on the
/// server.
pub const NATIVE_POLL_VOTING_SOURCES: [&str; 1] = ["whatsapp"];

#[must_use]
pub fn supports_interactive_login(source: &str) -> bool {
    INTERACTIVE_LOGIN_SOURCES.contains(&source)
}

#[must_use]
pub fn supports_browser_login(source: &str) -> bool {
    BROWSER_LOGIN_SOURCES.contains(&source)
}

#[must_use]
pub fn supports_native_poll_voting(source: &str) -> bool {
    NATIVE_POLL_VOTING_SOURCES.contains(&source)
}

#[must_use]
pub fn supports_qr_login(source: &str) -> bool {
    QR_LOGIN_SOURCES.contains(&source)
}

/// True when the form should offer a mode selector: the source has user-mode
/// fields and at least one field that can be used in bot mode. Discord is
/// user-only, so it opens straight in `user` mode without the selector.
#[must_use]
pub fn shows_mode_selector(fields: &[CredentialField]) -> bool {
    supports_user_mode(fields)
        && fields
            .iter()
            .any(|field| field.when.as_deref() != Some("user"))
}

/// The mode the form should open in: `user` for a user-only or QR source,
/// `bot` when both modes exist (matching the web client).
#[must_use]
pub fn default_sign_in_mode(fields: &[CredentialField], source: &str) -> &'static str {
    if supports_user_mode(fields) && (!shows_mode_selector(fields) || supports_qr_login(source)) {
        "user"
    } else {
        "bot"
    }
}

/// True when the source advertises at least one user-mode credential.
#[must_use]
pub fn supports_user_mode(fields: &[CredentialField]) -> bool {
    fields
        .iter()
        .any(|field| field.when.as_deref() == Some("user"))
}

/// Fields for one sign-in mode. Untagged fields apply to both; the synthetic
/// `mode` field is never rendered.
#[must_use]
pub fn fields_for_mode<'a>(fields: &'a [CredentialField], mode: &str) -> Vec<&'a CredentialField> {
    fields
        .iter()
        .filter(|field| field.name != "mode")
        .filter(|field| match field.when.as_deref() {
            None => true,
            Some(when) => when == mode,
        })
        .collect()
}

impl CredentialField {
    #[must_use]
    pub fn is_secret(&self) -> bool {
        matches!(
            self.kind.to_lowercase().as_str(),
            "password" | "secret" | "token" | "api_key" | "apikey"
        )
    }

    #[must_use]
    pub fn display_label(&self) -> String {
        if self.label.trim().is_empty() {
            humanize(&self.name)
        } else {
            self.label.clone()
        }
    }
}

/// Static metadata for one source, from `GET /sources`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceInfo {
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub capabilities: Capabilities,
    #[serde(default)]
    pub credential_fields: Vec<CredentialField>,
    #[serde(default)]
    pub docs_url: Option<String>,
    #[serde(default)]
    pub help: Option<String>,
}

impl SourceInfo {
    #[must_use]
    pub fn display_label(&self) -> String {
        if self.label.trim().is_empty() {
            source_label(&self.id).to_owned()
        } else {
            self.label.clone()
        }
    }

    #[must_use]
    pub fn effective_capabilities(&self) -> Capabilities {
        if self.capabilities.is_empty() {
            Capabilities::for_source(&self.id)
        } else {
            self.capabilities
        }
    }
}

/// A bridge account. The public API never includes credentials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BridgeAccount {
    pub id: String,
    pub source: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub remote_account_id: Option<String>,
    #[serde(default = "default_account_status")]
    pub status: String,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub capabilities: Capabilities,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_account_status() -> String {
    "disconnected".to_owned()
}

impl BridgeAccount {
    #[must_use]
    pub fn status_label(&self) -> &'static str {
        account_status_label(&self.status)
    }

    #[must_use]
    pub fn is_connected(&self) -> bool {
        self.status == "connected"
    }

    /// Still linked while a transient socket reconnect is in progress.
    #[must_use]
    pub fn is_linked(&self) -> bool {
        matches!(
            self.status.as_str(),
            "connected" | "reconnecting" | "connecting"
        )
    }

    #[must_use]
    pub fn is_busy(&self) -> bool {
        matches!(self.status.as_str(), "connecting" | "reconnecting")
    }

    #[must_use]
    pub fn effective_capabilities(&self) -> Capabilities {
        if self.capabilities.is_empty() {
            Capabilities::for_source(&self.source)
        } else {
            self.capabilities
        }
    }
}

/// `GET /sources` answers with either a bare array of source metadata or a
/// wrapper object (`{ "sources": [...] }` / `{ "items": [...] }`). Servers that
/// have not shipped the wrapper mode still work, and the client accepts both.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SourcesResponse {
    List(Vec<SourceInfo>),
    Wrapped {
        #[serde(default, alias = "items")]
        sources: Vec<SourceInfo>,
    },
}

impl SourcesResponse {
    #[must_use]
    pub fn into_sources(self) -> Vec<SourceInfo> {
        match self {
            Self::List(sources) | Self::Wrapped { sources } => sources,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountsResponse {
    #[serde(default, alias = "items")]
    pub accounts: Vec<BridgeAccount>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountCreateRequest {
    pub source: String,
    pub display_name: String,
    pub credentials: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AccountUpdateRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
}

/// A `PATCH /accounts/:id` response can be the account itself or a wrapper.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum AccountResponse {
    Account(BridgeAccount),
    Wrapped {
        #[serde(default)]
        account: Option<BridgeAccount>,
    },
}

impl AccountResponse {
    #[must_use]
    pub fn into_account(self) -> Option<BridgeAccount> {
        match self {
            Self::Account(account) => Some(account),
            Self::Wrapped { account } => account,
        }
    }
}

/// Build the credential blob for `POST /accounts` from field metadata. Returns
/// the labels of missing required fields, in display order.
pub fn build_credentials(
    fields: &[CredentialField],
    values: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, Vec<String>> {
    let mut credentials = BTreeMap::new();
    let mut missing = Vec::new();
    for field in fields {
        let value = values.get(&field.name).map_or("", String::as_str).trim();
        if value.is_empty() {
            if field.required {
                missing.push(field.display_label());
            }
            continue;
        }
        credentials.insert(field.name.clone(), value.to_owned());
    }
    if missing.is_empty() {
        Ok(credentials)
    } else {
        Err(missing)
    }
}

/// Build the credential blob for one sign-in mode: fields tagged for the other
/// mode are dropped and `mode` is added. Returns missing-field labels on
/// failure; every Discord user field is optional, so an empty account is valid
/// and finished through the `login/*` callbacks.
pub fn build_credentials_for_mode(
    fields: &[CredentialField],
    values: &BTreeMap<String, String>,
    mode: &str,
) -> Result<BTreeMap<String, String>, Vec<String>> {
    let mut credentials = BTreeMap::new();
    let mut missing = Vec::new();
    for field in fields_for_mode(fields, mode) {
        let value = values.get(&field.name).map_or("", String::as_str).trim();
        if value.is_empty() {
            if field.required {
                missing.push(field.display_label());
            }
            continue;
        }
        credentials.insert(field.name.clone(), value.to_owned());
    }
    if !missing.is_empty() {
        return Err(missing);
    }
    credentials.insert("mode".to_owned(), mode.to_owned());
    Ok(credentials)
}

/// Credentials for a QR sign-in: a user-mode account with nothing typed yet.
#[must_use]
pub fn qr_credentials() -> BTreeMap<String, String> {
    BTreeMap::from([("mode".to_owned(), "user".to_owned())])
}

/// Trim and validate a display name for a new account.
pub fn validate_display_name(value: &str) -> Result<String, String> {
    let name = value.trim();
    if name.is_empty() {
        return Err("Give this account a name you will recognise.".to_owned());
    }
    if name.chars().count() > 80 {
        return Err("Keep the account name under 80 characters.".to_owned());
    }
    Ok(name.to_owned())
}

/// The built-in source catalog, used when `/sources` is not deployed. It is
/// intentionally explicit about limits and has no fake credentials.
#[must_use]
pub fn default_sources() -> Vec<SourceInfo> {
    KNOWN_SOURCES
        .iter()
        .map(|id| SourceInfo {
            id: (*id).to_owned(),
            label: source_label(id).to_owned(),
            capabilities: Capabilities::for_source(id),
            credential_fields: default_credential_fields(id),
            docs_url: None,
            help: None,
        })
        .collect()
}

/// Merge `GET /sources` with the built-in catalog. Server-owned sources such as
/// SMS are not connectable bridges, so a live server may omit them from its
/// source list; keep their fallback metadata and capabilities available for
/// chats. Server entries win for every id they publish.
#[must_use]
pub fn merge_sources(remote: Vec<SourceInfo>) -> Vec<SourceInfo> {
    if remote.is_empty() {
        return default_sources();
    }
    let mut merged = remote;
    for id in SERVER_OWNED_SOURCES {
        if !merged.iter().any(|info| info.id == id) {
            merged.push(SourceInfo {
                id: id.to_owned(),
                label: source_label(id).to_owned(),
                capabilities: Capabilities::for_source(id),
                credential_fields: default_credential_fields(id),
                docs_url: None,
                help: None,
            });
        }
    }
    merged.sort_by_key(|info| {
        KNOWN_SOURCES
            .iter()
            .position(|known| *known == info.id)
            .unwrap_or(KNOWN_SOURCES.len())
    });
    merged
}

fn credential(
    name: &str,
    label: &str,
    kind: &str,
    required: bool,
    when: Option<&str>,
    help: &str,
) -> CredentialField {
    CredentialField {
        name: name.to_owned(),
        label: label.to_owned(),
        kind: kind.to_owned(),
        required,
        placeholder: None,
        help: Some(help.to_owned()),
        when: when.map(str::to_owned),
    }
}

/// Field shapes the client can supply locally, mirroring `GET /sources` for
/// Discord and Snapchat: user-only, all optional, because the account is
/// finished through `login/*`. Other sources wait for the server's field list.
#[must_use]
pub fn default_credential_fields(source: &str) -> Vec<CredentialField> {
    match source {
        "discord" => vec![
            credential(
                "username",
                "Username or email",
                "text",
                false,
                Some("user"),
                "Used once to sign in. Only the session token is kept.",
            ),
            credential(
                "password",
                "Password",
                "password",
                false,
                Some("user"),
                "Used once to sign in and never stored. Discord may ask for a two-factor code.",
            ),
            credential(
                "user_token",
                "Account token (optional)",
                "password",
                false,
                Some("user"),
                "Only if you already have one from a sign-in.",
            ),
        ],
        "snapchat" => vec![
            credential(
                "cookies",
                "Cookies",
                "secret",
                false,
                Some("user"),
                "Cookies from a signed-in Snapchat web session; normally harvested by the mobile app's in-app browser.",
            ),
            credential(
                "user_agent",
                "Browser user agent",
                "text",
                false,
                Some("user"),
                "User agent of the browser that produced the cookies.",
            ),
            credential(
                "storage_state",
                "Browser storage state",
                "secret",
                false,
                Some("user"),
                "Optional saved browser storage state for the bridge.",
            ),
        ],
        _ => Vec::new(),
    }
}

/// Only WhatsApp and Instagram are stable in 1.0; every other network is marked
/// experimental. Local ppipac rooms are not a network.
#[must_use]
pub fn is_experimental_source(source: &str) -> bool {
    !matches!(source, "whatsapp" | "instagram" | "local")
}

#[must_use]
pub fn source_label(source: &str) -> &'static str {
    match source {
        "whatsapp" => "WhatsApp",
        "telegram" => "Telegram",
        "discord" => "Discord",
        "slack" => "Slack",
        "matrix" => "Matrix",
        "instagram" => "Instagram",
        "facebook" => "Facebook",
        "snapchat" => "Snapchat",
        "sms" => "SMS",
        "local" => "ppipac",
        _ => "Other source",
    }
}

#[must_use]
pub fn source_short(source: &str) -> &'static str {
    match source {
        "whatsapp" => "WA",
        "telegram" => "TG",
        "discord" => "DC",
        "slack" => "SL",
        "matrix" => "MX",
        "instagram" => "IG",
        "facebook" => "FB",
        "snapchat" => "SC",
        "sms" => "SM",
        "local" => "PP",
        _ => "??",
    }
}

#[must_use]
pub fn account_status_label(status: &str) -> &'static str {
    match status {
        "disconnected" => "Disconnected",
        "connecting" => "Connecting",
        "reconnecting" => "Reconnecting…",
        "connected" => "Connected",
        "error" => "Error",
        _ => "Unknown",
    }
}

/// Humanise a machine name (`bot_token` → `Bot token`).
#[must_use]
pub fn humanize(value: &str) -> String {
    let mut out = String::new();
    for (index, character) in value.chars().enumerate() {
        if index == 0 {
            out.extend(character.to_uppercase());
        } else if character == '_' || character == '-' {
            out.push(' ');
        } else {
            out.push(character);
        }
    }
    out
}

/// React to a source that is unavailable on older servers with an honest note
/// rather than a silent empty list.
#[must_use]
pub fn sources_error_note(error: &str) -> String {
    format!(
        "This server does not publish source metadata yet ({error}). Showing built-in limits; connecting accounts needs a newer server."
    )
}

/// Identify the account record for a chat. Chats from the legacy WhatsApp
/// bridge have no account id and use the source-level capabilities.
#[must_use]
pub fn capabilities_for(
    source: &str,
    account: Option<&BridgeAccount>,
    source_info: Option<&SourceInfo>,
) -> Capabilities {
    if let Some(account) = account {
        let caps = account.effective_capabilities();
        if !caps.is_empty() {
            return caps;
        }
    }
    if let Some(info) = source_info {
        let caps = info.effective_capabilities();
        if !caps.is_empty() {
            return caps;
        }
    }
    Capabilities::for_source(source)
}

/// Serialise credentials explicitly. Kept public so tests can assert that
/// secrets are only ever part of the request body.
#[must_use]
pub fn credentials_value(credentials: &BTreeMap<String, String>) -> Value {
    serde_json::to_value(credentials).unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(name: &str, required: bool) -> CredentialField {
        CredentialField {
            name: name.to_owned(),
            label: String::new(),
            kind: "text".to_owned(),
            required,
            placeholder: None,
            help: None,
            when: None,
        }
    }

    fn tagged(name: &str, required: bool, when: &str) -> CredentialField {
        CredentialField {
            when: Some(when.to_owned()),
            ..field(name, required)
        }
    }

    #[test]
    fn fields_filter_by_mode_and_untagged_fields_apply_to_both() {
        let fields = vec![
            field("homeserver_url", true),
            tagged("access_token", true, "bot"),
            tagged("username", true, "user"),
        ];
        let bot: Vec<&str> = fields_for_mode(&fields, "bot")
            .into_iter()
            .map(|field| field.name.as_str())
            .collect();
        assert_eq!(bot, vec!["homeserver_url", "access_token"]);
        let user: Vec<&str> = fields_for_mode(&fields, "user")
            .into_iter()
            .map(|field| field.name.as_str())
            .collect();
        assert_eq!(user, vec!["homeserver_url", "username"]);
    }

    #[test]
    fn capability_matrix_matches_the_contract() {
        assert!(Capabilities::for_source("whatsapp").native_polls);
        assert!(!Capabilities::for_source("whatsapp").threads);
        assert!(!Capabilities::for_source("telegram").threads);
        assert!(Capabilities::for_source("discord").threads);
        assert!(Capabilities::for_source("slack").threads);
        assert!(!Capabilities::for_source("slack").native_polls);
        assert!(Capabilities::for_source("slack").local_polls);
        assert!(Capabilities::for_source("matrix").threads);
        assert!(!Capabilities::for_source("instagram").native_polls);
        assert!(!Capabilities::for_source("facebook").edits);
        assert!(Capabilities::for_source("facebook").deletes);
        let snapchat = Capabilities::for_source("snapchat");
        assert!(snapchat.text);
        assert!(snapchat.media);
        assert!(snapchat.replies);
        assert!(!snapchat.attachments);
        assert!(!snapchat.reactions);
        assert!(!snapchat.threads);
        assert!(!snapchat.edits);
        assert!(!snapchat.deletes);
        assert!(!snapchat.native_polls);
        assert!(!snapchat.local_polls);
        assert!(!snapchat.read_receipts);
        assert!(!snapchat.typing);
        assert!(!snapchat.presence);
        assert!(!snapchat.voice);
        assert!(!snapchat.stickers);
        assert!(!snapchat.mentions);
        assert!(!snapchat.private_reply);
        assert!(!snapchat.polls());
        let sms = Capabilities::for_source("sms");
        assert!(sms.text);
        assert!(!sms.media);
        assert!(!sms.attachments);
        assert!(!sms.reactions);
        assert!(!sms.replies);
        assert!(!sms.threads);
        assert!(!sms.edits);
        assert!(!sms.deletes);
        assert!(!sms.native_polls);
        assert!(!sms.local_polls);
        assert!(!sms.read_receipts);
        assert!(!sms.typing);
        assert!(!sms.presence);
        assert!(!sms.voice);
        assert!(!sms.stickers);
        assert!(!sms.mentions);
        assert!(!sms.private_reply);
        assert!(!sms.pin);
        assert!(!sms.polls());
    }

    #[test]
    fn native_poll_creation_and_voting_follow_server_gates() {
        let ig_user = Capabilities {
            text: true,
            native_polls: true,
            native_poll_create: Some(false),
            local_polls: false,
            media_captions: Some(false),
            ..Capabilities::default()
        };
        assert!(ig_user.polls(), "can read/vote");
        assert!(ig_user.poll_creation_read_only());
        assert!(!ig_user.can_create_poll_capability());
        assert!(!ig_user.can_create_native_poll());
        assert!(!ig_user.media_captions_supported());
        assert!(!can_create_poll_in_chat(
            &ig_user,
            true,
            Some(false),
            "instagram"
        ));
        assert!(can_vote_native_poll(&ig_user, "instagram", true));
        assert!(!can_vote_native_poll(&ig_user, "instagram", false));
        assert!(!can_vote_native_poll(&ig_user, "telegram", true));

        let legacy = Capabilities::default();
        let whatsapp = Capabilities {
            native_polls: true,
            ..Capabilities::default()
        };
        assert!(whatsapp.can_create_poll_capability());
        assert!(can_create_poll_in_chat(&whatsapp, false, None, "whatsapp"));
        assert!(can_create_poll_in_chat(
            &whatsapp,
            true,
            Some(true),
            "whatsapp"
        ));
        assert!(!can_create_poll_in_chat(
            &whatsapp,
            true,
            Some(false),
            "whatsapp"
        ));
        assert!(can_vote_native_poll(&whatsapp, "whatsapp", false));
        // Legacy WhatsApp still votes through its paired bridge session even
        // when the record omits native_polls.
        assert!(can_vote_native_poll(&legacy, "whatsapp", false));
        assert!(!can_vote_native_poll(
            &Capabilities::for_source("telegram"),
            "telegram",
            true
        ));

        let older: Capabilities = serde_json::from_value(serde_json::json!({
            "text": true,
            "native_polls": true,
            "local_polls": false
        }))
        .expect("caps");
        assert!(older.can_create_native_poll());
        assert!(older.media_captions_supported());
    }

    #[test]
    fn only_whatsapp_bridges_cast_native_votes() {
        assert!(supports_native_poll_voting("whatsapp"));
        for source in [
            "telegram",
            "discord",
            "slack",
            "matrix",
            "instagram",
            "facebook",
            "snapchat",
        ] {
            assert!(!supports_native_poll_voting(source), "{source}");
        }
        // Native poll messages can exist on sources that cannot vote on them.
        assert!(Capabilities::for_source("telegram").native_polls);
        assert!(!supports_native_poll_voting("telegram"));
    }

    #[test]
    fn unknown_sources_get_a_safe_minimum() {
        let caps = Capabilities::for_source("carrier-pigeon");
        assert!(caps.text);
        assert!(caps.local_polls);
        assert!(!caps.threads);
        assert!(!caps.native_polls);
        assert!(!caps.media);
    }

    #[test]
    fn capability_gating_hides_unsupported_actions() {
        let slack = Capabilities::for_source("slack");
        assert!(slack.allows(Capability::Threads));
        assert!(!slack.allows(Capability::NativePolls));
        assert!(slack.allows(Capability::LocalPolls));
        assert!(!slack.allows(Capability::PrivateReply));
        assert!(Capabilities::for_source("whatsapp").allows(Capability::PrivateReply));
        assert!(!Capabilities::for_source("telegram").allows(Capability::PrivateReply));
        assert!(!Capabilities::for_source("facebook").allows(Capability::PrivateReply));

        let facebook = Capabilities::for_source("facebook");
        assert!(!facebook.allows(Capability::Threads));
        assert!(!facebook.allows(Capability::Edits));
        assert!(facebook.allows(Capability::Deletes));

        assert!(Capabilities::for_source("whatsapp").allows(Capability::Pin));
        for source in [
            "telegram",
            "discord",
            "slack",
            "matrix",
            "instagram",
            "facebook",
            "snapchat",
            "sms",
            "local",
        ] {
            assert!(!Capabilities::for_source(source).pin, "{source}");
        }
    }

    #[test]
    fn account_form_requires_only_required_fields() {
        let fields = vec![field("bot_token", true), field("app_id", false)];
        let mut values = BTreeMap::new();
        values.insert("bot_token".to_owned(), "  tok  ".to_owned());
        let credentials = build_credentials(&fields, &values).expect("credentials");
        assert_eq!(
            credentials.get("bot_token").map(String::as_str),
            Some("tok")
        );
        assert!(!credentials.contains_key("app_id"));
    }

    #[test]
    fn account_form_reports_missing_labels() {
        let fields = vec![field("bot_token", true), field("homeserver_url", true)];
        let values = BTreeMap::new();
        let missing = build_credentials(&fields, &values).expect_err("missing");
        assert_eq!(missing, vec!["Bot token", "Homeserver url"]);
    }

    #[test]
    fn display_names_are_trimmed_and_bounded() {
        assert_eq!(validate_display_name("  Work  ").as_deref(), Ok("Work"));
        assert!(validate_display_name("   ").is_err());
        assert!(validate_display_name(&"x".repeat(81)).is_err());
    }

    #[test]
    fn discord_fallback_form_asks_for_an_account_not_only_a_token() {
        let fields = default_credential_fields("discord");
        let names: Vec<&str> = fields_for_mode(&fields, "user")
            .into_iter()
            .map(|field| field.name.as_str())
            .collect();
        assert_eq!(names, vec!["username", "password", "user_token"]);
        assert!(fields.iter().all(|field| !field.required));
        assert!(supports_user_mode(&fields));
        assert!(!shows_mode_selector(&fields));
        assert_eq!(default_sign_in_mode(&fields, "discord"), "user");

        // Discord is user-only: there is no bot form to switch to.
        assert!(fields_for_mode(&fields, "bot").is_empty());

        // Sources with both field sets keep opening in bot mode, like the web.
        let matrix = vec![
            tagged("username", true, "user"),
            tagged("access_token", true, "bot"),
        ];
        assert!(shows_mode_selector(&matrix));
        assert_eq!(default_sign_in_mode(&matrix, "matrix"), "bot");
        assert_eq!(default_sign_in_mode(&[], "telegram"), "bot");
    }

    #[test]
    fn discord_does_not_need_a_risk_checkbox_and_offers_a_qr_login() {
        assert!(supports_qr_login("discord"));
        assert!(!supports_qr_login("slack"));
        assert!(supports_interactive_login("discord"));
        assert!(supports_interactive_login("snapchat"));
        assert!(!supports_interactive_login("facebook"));
        assert!(supports_browser_login("snapchat"));
        assert!(!supports_browser_login("discord"));
        // The fallback catalog describes Discord and Snapchat; other sources wait for /sources.
        assert!(default_credential_fields("slack").is_empty());
        let snapchat_fields = default_credential_fields("snapchat");
        let names: Vec<&str> = snapchat_fields
            .iter()
            .map(|field| field.name.as_str())
            .collect();
        assert_eq!(names, vec!["cookies", "user_agent", "storage_state"]);
        assert!(snapchat_fields.iter().all(|field| !field.required));
        assert!(snapchat_fields
            .iter()
            .all(|field| field.when.as_deref() == Some("user")));
        assert!(supports_user_mode(&snapchat_fields));
        assert!(!shows_mode_selector(&snapchat_fields));
        assert_eq!(default_sign_in_mode(&snapchat_fields, "snapchat"), "user");
    }

    #[test]
    fn user_mode_credentials_drop_the_other_modes_fields() {
        let fields = default_credential_fields("discord");
        let mut values = BTreeMap::new();
        values.insert("username".to_owned(), "  yourname ".to_owned());
        values.insert("password".to_owned(), " hunter2 ".to_owned());
        values.insert("bot_token".to_owned(), "ignored".to_owned());
        let credentials =
            build_credentials_for_mode(&fields, &values, "user").expect("credentials");
        assert_eq!(
            credentials.get("username").map(String::as_str),
            Some("yourname")
        );
        assert_eq!(
            credentials.get("password").map(String::as_str),
            Some("hunter2")
        );
        assert_eq!(credentials.get("mode").map(String::as_str), Some("user"));
        assert!(!credentials.contains_key("bot_token"));
    }

    #[test]
    fn an_empty_discord_account_is_finished_by_the_login_callbacks() {
        let fields = default_credential_fields("discord");
        let empty = build_credentials_for_mode(&fields, &BTreeMap::new(), "user")
            .expect("the fields are optional");
        assert_eq!(empty.get("mode").map(String::as_str), Some("user"));
        assert_eq!(empty.len(), 1);

        let mut token = BTreeMap::new();
        token.insert("user_token".to_owned(), " tok ".to_owned());
        let credentials = build_credentials_for_mode(&fields, &token, "user").expect("credentials");
        assert_eq!(
            credentials.get("user_token").map(String::as_str),
            Some("tok")
        );
        assert!(!credentials.contains_key("password"));
    }

    #[test]
    fn a_qr_sign_in_sends_only_the_mode_tag() {
        let credentials = qr_credentials();
        assert_eq!(credentials.get("mode").map(String::as_str), Some("user"));
        assert_eq!(credentials.len(), 1);
    }

    #[test]
    fn credential_when_tags_round_trip_through_the_wire() {
        let fields = default_credential_fields("discord");
        let json = serde_json::to_value(&fields).expect("json");
        let parsed: Vec<CredentialField> = serde_json::from_value(json).expect("fields");
        assert_eq!(parsed, fields);
        assert_eq!(
            parsed
                .iter()
                .find(|field| field.name == "password")
                .and_then(|field| field.when.as_deref()),
            Some("user")
        );
        // An older server that omits `when` still parses: the field is shared.
        let legacy: CredentialField =
            serde_json::from_value(serde_json::json!({"name": "bot_token", "type": "password"}))
                .expect("legacy field");
        assert_eq!(legacy.when, None);
    }

    #[test]
    fn account_capabilities_fall_back_to_source() {
        let mut account = BridgeAccount {
            id: "a1".to_owned(),
            source: "discord".to_owned(),
            display_name: "Studio".to_owned(),
            remote_account_id: None,
            status: "connected".to_owned(),
            last_error: None,
            capabilities: Capabilities::default(),
            created_at: String::new(),
            updated_at: String::new(),
        };
        assert!(account.effective_capabilities().threads);
        account.capabilities.threads = false;
        account.capabilities.text = true;
        assert!(!account.effective_capabilities().threads);
    }

    #[test]
    fn default_catalog_covers_every_known_source() {
        let sources = default_sources();
        assert_eq!(sources.len(), KNOWN_SOURCES.len());
        assert!(sources.iter().all(|source| !source.capabilities.is_empty()));
        assert_eq!(source_short("whatsapp"), "WA");
        assert_eq!(source_label("sms"), "SMS");
        assert_eq!(source_short("sms"), "SM");
        assert_eq!(source_label("snapchat"), "Snapchat");
        assert_eq!(source_short("snapchat"), "SC");
    }

    #[test]
    fn merge_sources_keeps_server_owned_sms_when_the_server_omits_it() {
        let remote = vec![SourceInfo {
            id: "whatsapp".to_owned(),
            label: "WhatsApp".to_owned(),
            capabilities: Capabilities::for_source("whatsapp"),
            credential_fields: Vec::new(),
            docs_url: None,
            help: None,
        }];
        let merged = merge_sources(remote);
        assert_eq!(
            merged
                .iter()
                .map(|info| info.id.as_str())
                .collect::<Vec<_>>(),
            vec!["whatsapp", "sms"]
        );
        let sms = merged
            .iter()
            .find(|info| info.id == "sms")
            .expect("sms source");
        assert_eq!(sms.display_label(), "SMS");
        assert!(sms.credential_fields.is_empty());
        assert!(sms.capabilities.text);
        assert!(!sms.capabilities.local_polls);

        // A server that does publish SMS keeps its own metadata.
        let custom = SourceInfo {
            id: "sms".to_owned(),
            label: "Phone SMS".to_owned(),
            capabilities: Capabilities::for_source("sms"),
            credential_fields: Vec::new(),
            docs_url: None,
            help: None,
        };
        let merged = merge_sources(vec![custom]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].label, "Phone SMS");
        assert_eq!(merge_sources(Vec::new()).len(), KNOWN_SOURCES.len());
    }

    #[test]
    fn secret_fields_are_recognised() {
        let mut token = field("token", true);
        assert!(!token.is_secret());
        token.kind = "password".to_owned();
        assert!(token.is_secret());
        token.kind = "api_key".to_owned();
        assert!(token.is_secret());
    }

    fn source_json(id: &str) -> serde_json::Value {
        serde_json::json!({
            "id": id,
            "label": "Discord",
            "capabilities": {
                "text": true, "media": true, "threads": true,
                "native_polls": true, "local_polls": true
            },
            "credential_fields": [],
            "docs_url": "https://example.invalid/discord",
        })
    }

    #[test]
    fn only_whatsapp_and_instagram_are_stable() {
        let stable: Vec<&str> = KNOWN_SOURCES
            .into_iter()
            .filter(|source| !is_experimental_source(source))
            .collect();
        assert_eq!(stable, ["whatsapp", "instagram"]);
        assert!(!is_experimental_source("local"));
    }

    #[test]
    fn sources_response_accepts_a_bare_array() {
        let response: SourcesResponse =
            serde_json::from_value(serde_json::json!([source_json("discord")])).expect("sources");
        assert_eq!(response.into_sources().len(), 1);
    }

    #[test]
    fn sources_response_accepts_a_wrapped_object() {
        let response: SourcesResponse = serde_json::from_value(serde_json::json!({
            "sources": [source_json("telegram")],
        }))
        .expect("sources");
        let sources = response.into_sources();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].id, "telegram");
    }
}
