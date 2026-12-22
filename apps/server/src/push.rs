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

use std::path::Path;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::RwLock;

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
    /// The conversation photo, drawn as the notification's large icon (left).
    pub avatar: Option<&'a str>,
    /// A message image, drawn as the promoted big picture (right thumbnail).
    pub picture: Option<&'a str>,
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
    if let Some(count) = banner.unread.filter(|count| *count > 0) {
        data.insert("unread".to_owned(), text(&count.to_string()));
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
            avatar: Some("https://ppipac.test/api/v1/notify/avatar/u/c/t"),
            picture: Some("https://ppipac.test/api/v1/notify/media/u/m/t"),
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
