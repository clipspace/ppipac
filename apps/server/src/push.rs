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

    /// Send one notification to one device token. `chat_id`/`message_id` are
    /// absent for messages that arrived while the vault was locked, when the
    /// server has no stored chat to point at. `image` is a session-free URL to
    /// the chat photo, which FCM downloads and shows in the expanded banner.
    pub async fn send(
        &self,
        token: &str,
        title: &str,
        body: &str,
        chat_id: Option<&str>,
        message_id: Option<&str>,
        image: Option<&str>,
    ) -> Result<(), PushError> {
        let access = self.access_token().await?;
        let mut data = serde_json::Map::new();
        if let Some(id) = chat_id {
            data.insert("chat_id".to_owned(), Value::String(id.to_owned()));
        }
        if let Some(id) = message_id {
            data.insert("message_id".to_owned(), Value::String(id.to_owned()));
        }
        let mut android_notification = json!({
            "channel_id": "messages",
            "sound": "default",
        });
        if let Some(id) = chat_id {
            // One tag per chat: a new message replaces the previous banner
            // from the same conversation instead of stacking.
            android_notification["tag"] = Value::String(id.to_owned());
        }
        if let Some(url) = image {
            // Android downloads this itself and paints it into the expanded
            // notification; a failed fetch just leaves the plain banner.
            android_notification["image"] = Value::String(url.to_owned());
        }
        let message = json!({
            "message": {
                "token": token,
                "notification": { "title": title, "body": body },
                "data": data,
                "android": {
                    "priority": "high",
                    "notification": android_notification,
                },
            }
        });
        let response = self
            .http
            .post(format!("{FCM_BASE}/{}/messages:send", self.project_id))
            .bearer_auth(access)
            .json(&message)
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
        fcm.send(&token, "ppipac", "Test notification", None, None, None)
            .await
            .expect("FCM accepted the message");
    }
}
