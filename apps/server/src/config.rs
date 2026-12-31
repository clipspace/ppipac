use std::env;
use std::fmt;
use std::path::PathBuf;

#[cfg(test)]
use std::path::Path;
use std::str::FromStr;

use anyhow::{Context, Result};
use http::HeaderValue;

/// Default maximum upload size: 50 MiB.
pub const DEFAULT_MAX_UPLOAD_BYTES: usize = 52_428_800;

/// Default account limit for a fresh instance. `0` means unlimited.
pub const DEFAULT_MAX_USERS: u32 = 0;

/// Default speed limit for uploading media files to Google Drive: 1 MB/s for
/// the whole server, so a home connection stays usable.
pub const DEFAULT_DRIVE_MEDIA_BYTES_PER_SEC: u64 = 1_000_000;
const DEFAULT_DRIVE_CACHE_MAX_BYTES: u64 = 512 * 1024 * 1024;
/// Slowest accepted limit. Anything lower could not finish one chunk before
/// the request times out.
pub const MIN_DRIVE_MEDIA_BYTES_PER_SEC: u64 = 16 * 1024;

/// Browser and native-client origins allowed by CORS out of the box.
///
/// Covers the web app (`:3000`), the Tauri Vite dev server (`:1420`) and its
/// production origins, and the Expo dev server (`:8081`). Deployments can
/// override the whole list with `WEB_ORIGIN`.
pub const DEFAULT_WEB_ORIGINS: &str = "http://localhost:3000,http://127.0.0.1:3000,\
http://localhost:1420,http://127.0.0.1:1420,tauri://localhost,http://tauri.localhost,\
http://localhost:8081,http://127.0.0.1:8081";

/// Runtime configuration, loaded once at startup from the environment.
#[derive(Clone)]
pub struct Config {
    pub port: u16,
    pub bind_addr: String,
    pub data_dir: PathBuf,
    pub public_url: String,
    /// Direct server address for the loopback bridge. Must bypass any reverse
    /// proxy because `/internal/*` is blocked there.
    pub internal_url: String,
    pub max_users: u32,
    pub bridge_url: String,
    /// Chat sources (Telegram, Discord, Slack, Matrix).
    pub bridge_chat_url: String,
    /// Meta sources (Instagram, Facebook Messenger).
    pub bridge_meta_url: String,
    /// Experimental Snapchat Web bridge.
    pub bridge_snapchat_url: String,
    /// Public TikTok oEmbed endpoint used by `GET /api/v1/tiktok/oembed`.
    /// Fixed in production; tests override it with a loopback mock server.
    pub tiktok_oembed_url: String,
    pub bridge_token: String,
    /// Optional scoped tokens. When set, a chat bridge cannot use the WhatsApp
    /// token and vice versa.
    pub bridge_token_chat: String,
    pub bridge_token_meta: String,
    pub bridge_token_snapchat: String,
    /// Bearer token for the local agent-notify CLI. Empty disables the route.
    pub agent_token: String,
    pub session_ttl_days: u32,
    pub unlock_idle_minutes: u32,
    /// Run the in-process scheduled-message/reminder worker. Tests disable it
    /// where they drive [`crate::scheduler::tick`] directly.
    pub scheduler_enabled: bool,
    pub max_upload_bytes: usize,
    /// Body limit for the internal bridge routes. Media archived from WhatsApp
    /// is uploaded here, so it must not be smaller than the public media limit;
    /// defaults to `max_upload_bytes` and can be set with
    /// `INTERNAL_MAX_UPLOAD_BYTES`.
    pub internal_max_upload_bytes: usize,
    /// Hard budget for inline rule evaluation, in milliseconds.
    pub rules_timeout_ms: u64,
    /// Overall budget for lazy account-session self-heal on send, in
    /// milliseconds. Kept under the mobile API request timeout so a slow
    /// sidecar start returns a clear error instead of hanging the handler.
    pub send_self_heal_timeout_ms: u64,
    /// How long a transient WhatsApp disconnect keeps the account in
    /// `reconnecting` before the server persists `disconnected`; a reconnect
    /// inside the window cancels the delayed flip.
    pub whatsapp_disconnect_grace_ms: u64,
    /// Test-only escape hatch for the avatar proxy: tests bind mock CDNs on
    /// loopback, while production requires TLS CDN allowlisted hosts with
    /// public resolved addresses. Never loaded from the environment.
    pub avatar_allow_private_network: bool,
    /// Upper bound on messages loaded into a user's in-memory search index.
    pub search_index_max_messages: usize,
    pub rust_log: String,
    pub web_origins: Vec<HeaderValue>,
    /// ntfy/UnifiedPush relay base URL, e.g. `https://ntfy.sh`.
    pub ntfy_url: Option<String>,
    /// Topic the server publishes inbound-message notifications to.
    pub ntfy_topic: Option<String>,
    /// Optional bearer token for a protected ntfy topic.
    pub ntfy_token: Option<String>,
    /// Google service account JSON for Firebase Cloud Messaging. Unset keeps
    /// Android push off; ntfy can still be configured separately.
    pub fcm_service_account: Option<PathBuf>,
    /// Google OAuth client id/secret for per-user Drive backup linking.
    pub google_client_id: String,
    pub google_client_secret: String,
    /// OAuth redirect URI registered in Google Cloud Console. Defaults to
    /// `{PUBLIC_URL}/api/v1/backup/drive/callback`.
    pub google_redirect_uri: String,
    /// 32-byte key that encrypts stored Google refresh tokens at rest.
    /// Absent disables the Drive backup endpoints with `drive_not_configured`.
    pub backup_token_key: Option<crate::crypto::UserKey>,
    /// Google OAuth/Drive endpoints. Fixed in production; tests override them
    /// with loopback mock servers.
    pub google_oauth_url: String,
    pub google_token_url: String,
    pub google_userinfo_url: String,
    pub google_drive_api_url: String,
    pub google_drive_upload_url: String,
    /// Run the background Drive backup watcher. Tests call `backup::tick`
    /// directly instead.
    pub backup_worker_enabled: bool,
    /// Base delay for transient Google API retries (exponential); tests shrink
    /// this to milliseconds.
    pub backup_retry_base_ms: u64,
    /// Upload speed limit for media files going to Google Drive, shared by all
    /// users (`DRIVE_MEDIA_BYTES_PER_SEC`). `0` removes the limit.
    pub drive_media_bytes_per_sec: u64,
    /// Space for files fetched from Drive on demand, over all users.
    pub drive_cache_max_bytes: u64,
    /// Voice-note transcription provider configuration (env-loaded).
    pub stt: crate::stt::SttConfig,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let port = parse_env("PORT", 8080_u16)?;
        let bind_addr = env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1".to_owned());
        let data_dir = PathBuf::from(env::var("DATA_DIR").unwrap_or_else(|_| "./data".to_owned()));
        let public_url = env::var("PUBLIC_URL")
            .unwrap_or_else(|_| format!("http://{bind_addr}:{port}"))
            .trim_end_matches('/')
            .to_owned();
        let internal_url = env::var("INTERNAL_URL")
            .unwrap_or_else(|_| format!("http://127.0.0.1:{port}"))
            .trim_end_matches('/')
            .to_owned();
        // `MAX_USERS` is an optional cap; `0` (the default) means unlimited.
        let max_users = parse_env("MAX_USERS", DEFAULT_MAX_USERS)?;

        let bridge_url = env::var("BRIDGE_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:3001".to_owned())
            .trim_end_matches('/')
            .to_owned();
        let bridge_chat_url = env::var("BRIDGE_CHAT_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:3101".to_owned())
            .trim_end_matches('/')
            .to_owned();
        let bridge_meta_url = env::var("BRIDGE_META_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:3102".to_owned())
            .trim_end_matches('/')
            .to_owned();
        let bridge_snapchat_url = env::var("BRIDGE_SNAPCHAT_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:18103".to_owned())
            .trim_end_matches('/')
            .to_owned();
        let tiktok_oembed_url = "https://www.tiktok.com/oembed".to_owned();
        let bridge_token = env::var("BRIDGE_TOKEN").unwrap_or_default();
        // Scoped tokens must be configured separately. Falling back to the
        // WhatsApp token would make every bridge resolve to the WhatsApp group
        // and defeat the token-group isolation in `bridge_group_for_token`.
        let bridge_token_chat = env::var("BRIDGE_TOKEN_CHAT").unwrap_or_default();
        let bridge_token_meta = env::var("BRIDGE_TOKEN_META").unwrap_or_default();
        let bridge_token_snapchat = env::var("BRIDGE_TOKEN_SNAPCHAT").unwrap_or_default();
        let agent_token = env::var("AGENT_TOKEN").unwrap_or_default();
        if !bridge_token_chat.is_empty() && bridge_token_chat == bridge_token {
            anyhow::bail!("BRIDGE_TOKEN_CHAT must differ from BRIDGE_TOKEN");
        }
        if !bridge_token_meta.is_empty() && bridge_token_meta == bridge_token {
            anyhow::bail!("BRIDGE_TOKEN_META must differ from BRIDGE_TOKEN");
        }
        if !bridge_token_chat.is_empty() && bridge_token_chat == bridge_token_meta {
            anyhow::bail!("BRIDGE_TOKEN_CHAT must differ from BRIDGE_TOKEN_META");
        }
        if !bridge_token_snapchat.is_empty() && bridge_token_snapchat == bridge_token {
            anyhow::bail!("BRIDGE_TOKEN_SNAPCHAT must differ from BRIDGE_TOKEN");
        }
        if !bridge_token_snapchat.is_empty() && bridge_token_snapchat == bridge_token_chat {
            anyhow::bail!("BRIDGE_TOKEN_SNAPCHAT must differ from BRIDGE_TOKEN_CHAT");
        }
        if !bridge_token_snapchat.is_empty() && bridge_token_snapchat == bridge_token_meta {
            anyhow::bail!("BRIDGE_TOKEN_SNAPCHAT must differ from BRIDGE_TOKEN_META");
        }
        let session_ttl_days = parse_env("SESSION_TTL_DAYS", 30_u32)?;
        let unlock_idle_minutes = parse_env("UNLOCK_IDLE_MINUTES", 15_u32)?;
        let max_upload_bytes = parse_env("MAX_UPLOAD_BYTES", DEFAULT_MAX_UPLOAD_BYTES)?;
        // The bridge uploads the same media the public route accepts, so the
        // internal limit follows the public one unless set explicitly. A smaller
        // internal limit silently loses WhatsApp documents that the public route
        // would have stored.
        let internal_max_upload_bytes = parse_env("INTERNAL_MAX_UPLOAD_BYTES", max_upload_bytes)?;
        let rules_timeout_ms = parse_env("RULES_TIMEOUT_MS", 1_500_u64)?;
        if !(100..=10_000).contains(&rules_timeout_ms) {
            anyhow::bail!("RULES_TIMEOUT_MS must be between 100 and 10000");
        }
        let send_self_heal_timeout_ms = parse_env("SEND_SELF_HEAL_TIMEOUT_MS", 15_000_u64)?;
        if !(100..=19_000).contains(&send_self_heal_timeout_ms) {
            anyhow::bail!("SEND_SELF_HEAL_TIMEOUT_MS must be between 100 and 19000");
        }
        let whatsapp_disconnect_grace_ms = parse_env("WHATSAPP_DISCONNECT_GRACE_MS", 15_000_u64)?;
        if whatsapp_disconnect_grace_ms > 600_000 {
            anyhow::bail!("WHATSAPP_DISCONNECT_GRACE_MS must be at most 600000");
        }
        let search_index_max_messages = parse_env("SEARCH_INDEX_MAX_MESSAGES", 200_000_usize)?;
        let rust_log = env::var("RUST_LOG").unwrap_or_else(|_| "info".to_owned());

        let origins = env::var("WEB_ORIGIN").unwrap_or_else(|_| DEFAULT_WEB_ORIGINS.to_owned());
        let web_origins = parse_web_origins(&origins)?;

        // Push is off unless both halves are configured; a half-set pair is a
        // misconfiguration that would otherwise fail silently.
        let ntfy_url = optional_env("NTFY_URL").map(|url| url.trim_end_matches('/').to_owned());
        let ntfy_topic = optional_env("NTFY_TOPIC");
        let ntfy_token = optional_env("NTFY_TOKEN");
        let fcm_service_account = optional_env("FCM_SERVICE_ACCOUNT").map(PathBuf::from);
        let google_client_id = optional_env("GOOGLE_CLIENT_ID").unwrap_or_default();
        let google_client_secret = optional_env("GOOGLE_CLIENT_SECRET").unwrap_or_default();
        let google_redirect_uri = optional_env("GOOGLE_REDIRECT_URI")
            .unwrap_or_else(|| format!("{public_url}/api/v1/backup/drive/callback"));
        let backup_token_key = match optional_env("BACKUP_TOKEN_KEY") {
            Some(raw) => {
                let bytes = crate::crypto::b64_decode(&raw)
                    .map_err(|_| anyhow::anyhow!("BACKUP_TOKEN_KEY must be valid base64"))?;
                if bytes.len() != crate::crypto::KEY_LEN {
                    anyhow::bail!("BACKUP_TOKEN_KEY must decode to 32 bytes");
                }
                let key = crate::crypto::UserKey::from_slice(&bytes)
                    .map_err(|_| anyhow::anyhow!("BACKUP_TOKEN_KEY must decode to 32 bytes"))?;
                Some(key)
            }
            None => None,
        };
        let drive_media_bytes_per_sec = parse_env(
            "DRIVE_MEDIA_BYTES_PER_SEC",
            DEFAULT_DRIVE_MEDIA_BYTES_PER_SEC,
        )?;
        if drive_media_bytes_per_sec != 0
            && drive_media_bytes_per_sec < MIN_DRIVE_MEDIA_BYTES_PER_SEC
        {
            anyhow::bail!(
                "DRIVE_MEDIA_BYTES_PER_SEC must be 0 (unlimited) or at least {MIN_DRIVE_MEDIA_BYTES_PER_SEC}"
            );
        }
        let drive_cache_max_bytes =
            parse_env("DRIVE_CACHE_MAX_BYTES", DEFAULT_DRIVE_CACHE_MAX_BYTES)?;
        let stt = crate::stt::SttConfig::from_env()?;
        match (&ntfy_url, &ntfy_topic) {
            (Some(url), Some(topic)) => {
                crate::notify::validate(url, topic).map_err(anyhow::Error::msg)?;
            }
            (None, None) => {}
            _ => anyhow::bail!("set both NTFY_URL and NTFY_TOPIC, or neither"),
        }

        if bridge_token.trim().is_empty() {
            tracing::warn!(
                "BRIDGE_TOKEN is empty; bridge session routes must fail closed until it is configured"
            );
        }
        if bridge_token_chat.is_empty() {
            tracing::warn!(
                "BRIDGE_TOKEN_CHAT is empty; Telegram/Discord/Slack/Matrix bridge events will be rejected"
            );
        }
        if bridge_token_meta.is_empty() {
            tracing::warn!(
                "BRIDGE_TOKEN_META is empty; Instagram/Facebook bridge events will be rejected"
            );
        }
        if bridge_token_snapchat.is_empty() {
            tracing::warn!(
                "BRIDGE_TOKEN_SNAPCHAT is empty; Snapchat bridge events will be rejected"
            );
        }
        if agent_token.is_empty() {
            tracing::warn!(
                "AGENT_TOKEN is empty; /internal/agent/notify will reject requests until it is configured"
            );
        }

        if public_url.starts_with("http://")
            && !bind_addr.starts_with("127.")
            && !bind_addr.starts_with("localhost")
        {
            tracing::warn!(
                %public_url,
                "PUBLIC_URL uses http but the server is reachable beyond loopback; terminate TLS in front of ppipac"
            );
        }

        Ok(Self {
            port,
            bind_addr,
            data_dir,
            public_url,
            internal_url,
            max_users,
            bridge_url,
            bridge_chat_url,
            bridge_meta_url,
            bridge_snapchat_url,
            tiktok_oembed_url,
            bridge_token,
            bridge_token_chat,
            bridge_token_meta,
            bridge_token_snapchat,
            agent_token,
            session_ttl_days,
            unlock_idle_minutes,
            scheduler_enabled: true,
            max_upload_bytes,
            internal_max_upload_bytes,
            rules_timeout_ms,
            send_self_heal_timeout_ms,
            whatsapp_disconnect_grace_ms,
            avatar_allow_private_network: false,
            search_index_max_messages,
            rust_log,
            web_origins,
            ntfy_url,
            ntfy_topic,
            ntfy_token,
            fcm_service_account,
            google_client_id,
            google_client_secret,
            google_redirect_uri,
            backup_token_key,
            google_oauth_url: "https://accounts.google.com/o/oauth2/v2/auth".to_owned(),
            google_token_url: "https://oauth2.googleapis.com/token".to_owned(),
            google_userinfo_url: "https://www.googleapis.com/oauth2/v2/userinfo".to_owned(),
            google_drive_api_url: "https://www.googleapis.com/drive/v3".to_owned(),
            google_drive_upload_url: "https://www.googleapis.com/upload/drive/v3".to_owned(),
            backup_worker_enabled: true,
            backup_retry_base_ms: 500,
            drive_media_bytes_per_sec,
            drive_cache_max_bytes,
            stt,
        })
    }

    /// True when the server has everything needed to link Google Drive.
    #[must_use]
    pub fn drive_configured(&self) -> bool {
        !self.google_client_id.trim().is_empty()
            && !self.google_client_secret.trim().is_empty()
            && self.backup_token_key.is_some()
    }

    /// Create `DATA_DIR` and `DATA_DIR/users` with private permissions if they
    /// do not exist yet.
    pub fn ensure_data_dirs(&self) -> Result<()> {
        crate::storage::create_dir_private(&self.data_dir)?;
        crate::storage::create_dir_private(&self.users_root())?;
        Ok(())
    }

    #[must_use]
    pub fn database_path(&self) -> PathBuf {
        self.data_dir.join("server.db")
    }

    #[must_use]
    pub fn users_root(&self) -> PathBuf {
        self.data_dir.join("users")
    }

    /// Resolve a validated username to its storage directory.
    ///
    /// The username is validated here as well as in auth so a caller cannot
    /// accidentally use this helper with an unvalidated path segment.
    #[must_use]
    #[allow(dead_code)]
    pub fn user_dir(&self, username: &str) -> PathBuf {
        self.users_root().join(username)
    }

    #[must_use]
    #[allow(dead_code)]
    pub fn media_root(&self) -> PathBuf {
        self.users_root()
    }

    #[must_use]
    pub fn unlock_idle(&self) -> std::time::Duration {
        std::time::Duration::from_secs(u64::from(self.unlock_idle_minutes) * 60)
    }

    #[must_use]
    pub fn send_self_heal_budget(&self) -> std::time::Duration {
        std::time::Duration::from_millis(self.send_self_heal_timeout_ms.max(1))
    }

    #[must_use]
    pub fn session_ttl(&self) -> std::time::Duration {
        std::time::Duration::from_secs(u64::from(self.session_ttl_days) * 24 * 60 * 60)
    }

    /// Build a deterministic config for tests. Not available in release builds.
    #[cfg(test)]
    #[must_use]
    pub fn test(data_dir: &Path) -> Self {
        Self {
            port: 0,
            bind_addr: "127.0.0.1".to_owned(),
            data_dir: data_dir.to_path_buf(),
            public_url: "http://127.0.0.1:0".to_owned(),
            internal_url: "http://127.0.0.1:0".to_owned(),
            max_users: DEFAULT_MAX_USERS,
            bridge_url: "http://127.0.0.1:3001".to_owned(),
            bridge_chat_url: "http://127.0.0.1:3101".to_owned(),
            bridge_meta_url: "http://127.0.0.1:3102".to_owned(),
            bridge_snapchat_url: "http://127.0.0.1:18103".to_owned(),
            tiktok_oembed_url: "https://www.tiktok.com/oembed".to_owned(),
            bridge_token: "test-bridge-token".to_owned(),
            bridge_token_chat: "test-chat-token".to_owned(),
            bridge_token_meta: "test-meta-token".to_owned(),
            bridge_token_snapchat: "test-snapchat-token".to_owned(),
            agent_token: "test-agent-token".to_owned(),
            session_ttl_days: 30,
            unlock_idle_minutes: 15,
            scheduler_enabled: true,
            max_upload_bytes: DEFAULT_MAX_UPLOAD_BYTES,
            internal_max_upload_bytes: DEFAULT_MAX_UPLOAD_BYTES,
            rules_timeout_ms: 1_500,
            send_self_heal_timeout_ms: 15_000,
            whatsapp_disconnect_grace_ms: 15_000,
            avatar_allow_private_network: true,
            search_index_max_messages: 200_000,
            rust_log: "info".to_owned(),
            web_origins: Vec::new(),
            ntfy_url: None,
            ntfy_topic: None,
            ntfy_token: None,
            fcm_service_account: None,
            google_client_id: String::new(),
            google_client_secret: String::new(),
            google_redirect_uri: "http://127.0.0.1:0/api/v1/backup/drive/callback".to_owned(),
            backup_token_key: None,
            google_oauth_url: "https://accounts.google.com/o/oauth2/v2/auth".to_owned(),
            google_token_url: "https://oauth2.googleapis.com/token".to_owned(),
            google_userinfo_url: "https://www.googleapis.com/oauth2/v2/userinfo".to_owned(),
            google_drive_api_url: "https://www.googleapis.com/drive/v3".to_owned(),
            google_drive_upload_url: "https://www.googleapis.com/upload/drive/v3".to_owned(),
            backup_worker_enabled: false,
            backup_retry_base_ms: 1,
            drive_media_bytes_per_sec: 0,
            drive_cache_max_bytes: DEFAULT_DRIVE_CACHE_MAX_BYTES,
            stt: crate::stt::SttConfig::test(),
        }
    }
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("port", &self.port)
            .field("bind_addr", &self.bind_addr)
            .field("data_dir", &self.data_dir)
            .field("public_url", &self.public_url)
            .field("internal_url", &self.internal_url)
            .field("max_users", &self.max_users)
            .field("bridge_url", &self.bridge_url)
            .field("bridge_chat_url", &self.bridge_chat_url)
            .field("bridge_meta_url", &self.bridge_meta_url)
            .field("bridge_snapchat_url", &self.bridge_snapchat_url)
            .field("bridge_token", &"<redacted>")
            .field("bridge_token_chat", &"<redacted>")
            .field("bridge_token_meta", &"<redacted>")
            .field("bridge_token_snapchat", &"<redacted>")
            .field("agent_token", &"<redacted>")
            .field("session_ttl_days", &self.session_ttl_days)
            .field("unlock_idle_minutes", &self.unlock_idle_minutes)
            .field("scheduler_enabled", &self.scheduler_enabled)
            .field("max_upload_bytes", &self.max_upload_bytes)
            .field("internal_max_upload_bytes", &self.internal_max_upload_bytes)
            .field("rules_timeout_ms", &self.rules_timeout_ms)
            .field("send_self_heal_timeout_ms", &self.send_self_heal_timeout_ms)
            .field(
                "avatar_allow_private_network",
                &self.avatar_allow_private_network,
            )
            .field("search_index_max_messages", &self.search_index_max_messages)
            .field("rust_log", &self.rust_log)
            .field("web_origins", &self.web_origins)
            .field("ntfy_url", &self.ntfy_url)
            .field("ntfy_topic", &self.ntfy_topic)
            .field(
                "ntfy_token",
                &self.ntfy_token.as_ref().map(|_| "<redacted>"),
            )
            .field("google_client_id", &self.google_client_id)
            .field("google_client_secret", &"<redacted>")
            .field("google_redirect_uri", &self.google_redirect_uri)
            .field(
                "backup_token_key",
                &self.backup_token_key.as_ref().map(|_| "<redacted>"),
            )
            .field("google_oauth_url", &self.google_oauth_url)
            .field("google_token_url", &self.google_token_url)
            .field("google_userinfo_url", &self.google_userinfo_url)
            .field("google_drive_api_url", &self.google_drive_api_url)
            .field("google_drive_upload_url", &self.google_drive_upload_url)
            .field("backup_worker_enabled", &self.backup_worker_enabled)
            .field("backup_retry_base_ms", &self.backup_retry_base_ms)
            .field("drive_media_bytes_per_sec", &self.drive_media_bytes_per_sec)
            .field("drive_cache_max_bytes", &self.drive_cache_max_bytes)
            .field("stt", &self.stt)
            .finish()
    }
}

fn parse_web_origins(origins: &str) -> Result<Vec<HeaderValue>> {
    origins
        .split(',')
        .map(str::trim)
        .filter(|origin| !origin.is_empty())
        .map(|origin| {
            HeaderValue::from_str(origin)
                .with_context(|| format!("WEB_ORIGIN contains an invalid origin: {origin}"))
        })
        .collect()
}

fn parse_env<T>(name: &str, default: T) -> Result<T>
where
    T: FromStr,
    T::Err: std::error::Error + Send + Sync + 'static,
{
    match env::var(name) {
        Ok(raw) if !raw.trim().is_empty() => raw
            .trim()
            .parse::<T>()
            .with_context(|| format!("{name} has an invalid value: {raw}")),
        _ => Ok(default),
    }
}

/// Read an optional string, treating blank values as unset.
fn optional_env(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_dir_stays_under_users_root() {
        let config = Config::test(Path::new("/tmp/ppipac"));
        assert_eq!(
            config.user_dir("alice"),
            PathBuf::from("/tmp/ppipac/users/alice")
        );
        assert_eq!(
            config.database_path(),
            PathBuf::from("/tmp/ppipac/server.db")
        );
    }

    #[test]
    fn default_web_origins_are_parsed_for_all_clients() {
        let origins = parse_web_origins(DEFAULT_WEB_ORIGINS).expect("defaults");
        let values: Vec<&str> = origins
            .iter()
            .map(|value| value.to_str().unwrap())
            .collect();
        for expected in [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:1420",
            "http://127.0.0.1:1420",
            "tauri://localhost",
            "http://tauri.localhost",
            "http://localhost:8081",
            "http://127.0.0.1:8081",
        ] {
            assert!(values.contains(&expected), "missing {expected}");
        }
    }

    #[test]
    fn max_users_zero_means_unlimited_and_has_no_upper_cap() {
        assert_eq!(DEFAULT_MAX_USERS, 0);
        let previous = env::var("MAX_USERS").ok();
        env::remove_var("MAX_USERS");
        assert_eq!(Config::from_env().expect("default").max_users, 0);
        env::set_var("MAX_USERS", "0");
        assert_eq!(Config::from_env().expect("unlimited").max_users, 0);
        env::set_var("MAX_USERS", "1001");
        assert_eq!(Config::from_env().expect("large").max_users, 1001);
        env::set_var("MAX_USERS", "4294967295");
        assert_eq!(Config::from_env().expect("u32 max").max_users, u32::MAX);
        match previous {
            Some(value) => env::set_var("MAX_USERS", value),
            None => env::remove_var("MAX_USERS"),
        }
    }

    #[test]
    fn invalid_web_origin_is_rejected() {
        assert!(parse_web_origins("http://localhost:3000,bad\norigin").is_err());
    }
}
