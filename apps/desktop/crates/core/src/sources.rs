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
pub const KNOWN_SOURCES: [&str; 7] = [
    "whatsapp",
    "telegram",
    "discord",
    "slack",
    "matrix",
    "instagram",
    "facebook",
];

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
    pub local_polls: bool,
    pub read_receipts: bool,
    pub typing: bool,
    pub presence: bool,
    pub voice: bool,
    pub stickers: bool,
    pub mentions: bool,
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

    #[must_use]
    pub fn can_send_media(&self) -> bool {
        self.media || self.attachments
    }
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
}

fn default_field_type() -> String {
    "text".to_owned()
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

    #[must_use]
    pub fn is_busy(&self) -> bool {
        self.status == "connecting"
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
            credential_fields: Vec::new(),
            docs_url: None,
            help: None,
        })
        .collect()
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
        "local" => "PP",
        _ => "??",
    }
}

#[must_use]
pub fn account_status_label(status: &str) -> &'static str {
    match status {
        "disconnected" => "Disconnected",
        "connecting" => "Connecting",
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
        }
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

        let facebook = Capabilities::for_source("facebook");
        assert!(!facebook.allows(Capability::Threads));
        assert!(!facebook.allows(Capability::Edits));
        assert!(facebook.allows(Capability::Deletes));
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
