//! Authenticated HTTP client for the ppipac API.
//!
//! Every public route lives under `/api/v1`. The bearer token is held in
//! memory only; persistence is the job of [`crate::config`].

use std::sync::{Arc, RwLock};
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::header::{ACCEPT, AUTHORIZATION};
use reqwest::multipart::{Form, Part};
use reqwest::{Method, RequestBuilder, Response, StatusCode};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::error::{CoreError, Result};
use crate::models::{
    AccountCreateRequest, AccountLoginResult, AccountLoginVerifyRequest, AccountResponse,
    AccountUpdateRequest, AccountsResponse, AuthResponse, BootstrapResponse, BridgeAccount, Chat,
    ChatParticipant, ChatParticipantsResponse, ChatPatchResponse, ChatUpdateRequest,
    ChatWithLastMessage, ChatsResponse, ContactsResponse, DirectStartRequest, DirectStartResponse,
    DirectorySearchResponse, DriveBackupStatus, DriveConnectResponse, Health, LoginQrStart,
    LoginQrStatus, LoginRequest, LoginResponse, MediaResponse, Message, MessageContext,
    MessageCreate, MessagePage, MessagePatch, PinRequest, PollActionResult, PollCreateRequest,
    PollVoteRequest, ReactionCreate, RegisterRequest, SavedMessages, ServerBackupDeleteResult,
    ServerBackupMoveResult, ServerBackupStatus, SessionResponse, SourcesResponse, StarRequest,
    SyncResponse, TranscriptResponse, UnlockRequest, UserPreferences, UsernameCheck,
    WhatsAppStatus,
};

const API_PREFIX: &str = "api/v1";
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Clone)]
pub struct ApiClient {
    inner: Arc<Inner>,
}

struct Inner {
    http: reqwest::Client,
    base: Url,
    token: RwLock<Option<String>>,
}

impl std::fmt::Debug for ApiClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ApiClient")
            .field("base", &self.inner.base)
            .field(
                "token",
                &self
                    .inner
                    .token
                    .read()
                    .ok()
                    .and_then(|t| t.clone())
                    .map(|_| "<redacted>"),
            )
            .finish()
    }
}

impl ApiClient {
    /// `base_url` is the server origin, for example `http://127.0.0.1:8080`.
    /// A trailing `/api/v1` is tolerated and stripped.
    pub fn new(base_url: &str) -> Result<Self> {
        let base = normalize_base(base_url)?;
        let http = reqwest::Client::builder()
            .timeout(DEFAULT_TIMEOUT)
            .user_agent(concat!("ppipac-desktop/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|error| CoreError::Network(error.to_string()))?;
        Ok(Self {
            inner: Arc::new(Inner {
                http,
                base,
                token: RwLock::new(None),
            }),
        })
    }

    #[must_use]
    pub fn base_url(&self) -> &Url {
        &self.inner.base
    }

    #[must_use]
    pub fn token(&self) -> Option<String> {
        self.inner.token.read().ok().and_then(|guard| guard.clone())
    }

    pub fn set_token(&self, token: Option<String>) {
        if let Ok(mut guard) = self.inner.token.write() {
            *guard = token;
        }
    }

    #[must_use]
    pub fn with_token(&self, token: Option<String>) -> Self {
        self.set_token(token);
        self.clone()
    }

    fn url(&self, path: &str) -> Result<Url> {
        let path = path.trim_start_matches('/');
        self.inner
            .base
            .join(&format!("{API_PREFIX}/{path}"))
            .map_err(|error| CoreError::Url(error.to_string()))
    }

    fn request(&self, method: Method, path: &str) -> Result<RequestBuilder> {
        let mut builder = self
            .inner
            .http
            .request(method, self.url(path)?)
            .header(ACCEPT, "application/json");
        if let Some(token) = self.token() {
            builder = builder.header(AUTHORIZATION, format!("Bearer {token}"));
        }
        Ok(builder)
    }

    async fn execute<T: DeserializeOwned>(&self, request: RequestBuilder) -> Result<T> {
        let response = request
            .send()
            .await
            .map_err(|error| CoreError::Network(error.to_string()))?;
        let response = check_response(response).await?;
        let bytes = response
            .bytes()
            .await
            .map_err(|error| CoreError::Decode(error.to_string()))?;
        if payload_has_plain_storage(&bytes) {
            return Err(CoreError::EncryptedStorageRequired);
        }
        serde_json::from_slice::<T>(&bytes).map_err(|error| CoreError::Decode(error.to_string()))
    }

    async fn execute_empty(&self, request: RequestBuilder) -> Result<()> {
        let response = request
            .send()
            .await
            .map_err(|error| CoreError::Network(error.to_string()))?;
        let _ = check_response(response).await?;
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* System and auth                                                       */
    /* --------------------------------------------------------------------- */

    pub async fn health(&self) -> Result<Health> {
        self.execute(self.request(Method::GET, "health")?).await
    }

    pub async fn register(&self, input: &RegisterRequest) -> Result<AuthResponse> {
        let request = self.request(Method::POST, "auth/register")?.json(input);
        let response: AuthResponse = self.execute(request).await?;
        self.set_token(Some(response.token.clone()));
        Ok(response)
    }

    /// Ask whether a name can be registered, before deriving a vault key.
    /// The derivation is deliberately expensive, so a taken name should cost
    /// a round trip rather than a minute of Argon2.
    pub async fn check_username(&self, username: &str) -> Result<UsernameCheck> {
        let body = serde_json::json!({ "username": username });
        self.execute(self.request(Method::POST, "auth/username")?.json(&body))
            .await
    }

    pub async fn login(&self, username: &str, password: &str) -> Result<LoginResponse> {
        let body = LoginRequest {
            username: username.to_owned(),
            password: password.to_owned(),
        };
        let request = self.request(Method::POST, "auth/login")?.json(&body);
        let response: LoginResponse = self.execute(request).await?;
        self.set_token(Some(response.token.clone()));
        Ok(response)
    }

    pub async fn unlock(&self, dek_b64: &str) -> Result<()> {
        let body = UnlockRequest {
            dek_b64: dek_b64.to_owned(),
        };
        let request = self.request(Method::POST, "auth/unlock")?.json(&body);
        self.execute_empty(request).await
    }

    /// Bounded unlock confirmation so offline local unlock falls back to
    /// `serverCheckPending` promptly instead of waiting for the global timeout.
    pub async fn unlock_with_timeout(&self, dek_b64: &str, timeout: Duration) -> Result<()> {
        let body = UnlockRequest {
            dek_b64: dek_b64.to_owned(),
        };
        let request = self
            .request(Method::POST, "auth/unlock")?
            .timeout(timeout)
            .json(&body);
        self.execute_empty(request).await
    }

    pub async fn lock(&self) -> Result<()> {
        self.execute_empty(self.request(Method::POST, "auth/lock")?)
            .await
    }

    pub async fn logout(&self) -> Result<()> {
        self.execute_empty(self.request(Method::POST, "auth/logout")?)
            .await
    }

    pub async fn session(&self) -> Result<SessionResponse> {
        self.execute(self.request(Method::GET, "auth/session")?)
            .await
    }

    /// Bounded session restore used at startup (mirrors mobile's restore
    /// deadline) so an unreachable server opens the local session quickly.
    pub async fn session_with_timeout(&self, timeout: Duration) -> Result<SessionResponse> {
        self.execute(self.request(Method::GET, "auth/session")?.timeout(timeout))
            .await
    }

    /* --------------------------------------------------------------------- */
    /* Bootstrap and sync                                                    */
    /* --------------------------------------------------------------------- */

    /// Fast bootstrap. Falls back to the phase-0 endpoints if `/bootstrap`
    /// is not deployed yet.
    pub async fn bootstrap(&self) -> Result<BootstrapResponse> {
        match self
            .execute::<BootstrapResponse>(self.request(Method::GET, "bootstrap")?)
            .await
        {
            Ok(bootstrap) => Ok(bootstrap),
            Err(CoreError::NotFound) => self.fallback_bootstrap().await,
            Err(error) => Err(error),
        }
    }

    async fn fallback_bootstrap(&self) -> Result<BootstrapResponse> {
        let session = self.session().await?;
        let chats = self.chats().await?;
        let whatsapp = self.whatsapp_status().await.ok();
        let contacts = self
            .whatsapp_contacts()
            .await
            .map(|response| response.contacts)
            .unwrap_or_default();

        Ok(BootstrapResponse {
            user: session.user,
            chats: chats
                .chats
                .into_iter()
                .map(|chat| ChatWithLastMessage {
                    chat,
                    last_message: None,
                })
                .collect(),
            contacts,
            accounts: Vec::new(),
            whatsapp,
            cursor: None,
            server_time: None,
        })
    }

    pub async fn sync(&self, since: Option<&str>) -> Result<SyncResponse> {
        let mut request = self.request(Method::GET, "sync")?;
        if let Some(since) = since {
            request = request.query(&[("since", since)]);
        }
        self.execute(request).await
    }

    /* --------------------------------------------------------------------- */
    /* Preferences                                                           */
    /* --------------------------------------------------------------------- */

    /// Every preference the server knows about, with its current value.
    pub async fn preferences(&self) -> Result<UserPreferences> {
        self.execute(self.request(Method::GET, "preferences")?)
            .await
    }

    /// Patch a subset of preferences. The server validates keys and values,
    /// merges the patch, and returns the complete authoritative object.
    pub async fn update_preferences(&self, patch: &UserPreferences) -> Result<UserPreferences> {
        let request = self.request(Method::PATCH, "preferences")?.json(patch);
        self.execute(request).await
    }

    /* --------------------------------------------------------------------- */
    /* Sources and accounts                                                  */
    /* --------------------------------------------------------------------- */

    pub async fn sources(&self) -> Result<SourcesResponse> {
        self.execute(self.request(Method::GET, "sources")?).await
    }

    pub async fn accounts(&self) -> Result<AccountsResponse> {
        self.execute(self.request(Method::GET, "accounts")?).await
    }

    pub async fn create_account(&self, input: &AccountCreateRequest) -> Result<BridgeAccount> {
        let request = self.request(Method::POST, "accounts")?.json(input);
        let response: AccountResponse = self.execute(request).await?;
        response
            .into_account()
            .ok_or_else(|| CoreError::Decode("the account response was empty".to_owned()))
    }

    pub async fn update_account(
        &self,
        account_id: &str,
        input: &AccountUpdateRequest,
    ) -> Result<BridgeAccount> {
        let request = self
            .request(Method::PATCH, &format!("accounts/{account_id}"))?
            .json(input);
        let response: AccountResponse = self.execute(request).await?;
        response
            .into_account()
            .ok_or_else(|| CoreError::Decode("the account response was empty".to_owned()))
    }

    pub async fn start_account(&self, account_id: &str) -> Result<()> {
        self.execute_empty(self.request(Method::POST, &format!("accounts/{account_id}/start"))?)
            .await
    }

    pub async fn stop_account(&self, account_id: &str) -> Result<()> {
        self.execute_empty(self.request(Method::POST, &format!("accounts/{account_id}/stop"))?)
            .await
    }

    pub async fn logout_account(&self, account_id: &str) -> Result<()> {
        self.execute_empty(self.request(Method::POST, &format!("accounts/{account_id}/logout"))?)
            .await
    }

    pub async fn delete_account(&self, account_id: &str) -> Result<()> {
        self.execute_empty(self.request(Method::DELETE, &format!("accounts/{account_id}"))?)
            .await
    }

    /// Start an interactive sign-in. The server answers `code_sent`,
    /// `password_required`, `connected` or `error`.
    pub async fn start_account_login(&self, account_id: &str) -> Result<AccountLoginResult> {
        self.execute(
            self.request(Method::POST, &format!("accounts/{account_id}/login/start"))?
                .json(&serde_json::json!({})),
        )
        .await
    }

    /// Submit a login code or the two-step password.
    pub async fn verify_account_login(
        &self,
        account_id: &str,
        body: &AccountLoginVerifyRequest,
    ) -> Result<AccountLoginResult> {
        let request = self
            .request(Method::POST, &format!("accounts/{account_id}/login/verify"))?
            .json(body);
        self.execute(request).await
    }

    /// Ask for a QR ticket the platform's own app can scan.
    pub async fn start_login_qr(&self, account_id: &str) -> Result<LoginQrStart> {
        self.execute(
            self.request(Method::POST, &format!("accounts/{account_id}/login/qr"))?
                .json(&serde_json::json!({})),
        )
        .await
    }

    /// Poll a QR ticket. Keeps returning `pending` until the scan lands.
    pub async fn login_qr_status(&self, account_id: &str) -> Result<LoginQrStatus> {
        self.execute(self.request(Method::GET, &format!("accounts/{account_id}/login/qr"))?)
            .await
    }

    /* --------------------------------------------------------------------- */
    /* Chats and messages                                                    */
    /* --------------------------------------------------------------------- */

    pub async fn chats(&self) -> Result<ChatsResponse> {
        self.chats_filtered(None, None).await
    }

    /// Filter the unified inbox. `None` means all sources/accounts.
    pub async fn chats_filtered(
        &self,
        source: Option<&str>,
        account_id: Option<&str>,
    ) -> Result<ChatsResponse> {
        let mut request = self.request(Method::GET, "chats")?;
        if let Some(source) = source {
            request = request.query(&[("source", source)]);
        }
        if let Some(account_id) = account_id {
            request = request.query(&[("account_id", account_id)]);
        }
        self.execute(request).await
    }

    pub async fn chat(&self, chat_id: &str) -> Result<Chat> {
        self.execute(self.request(Method::GET, &format!("chats/{chat_id}"))?)
            .await
    }

    /// Update chat-level settings. The server returns the whole chat plus the
    /// bridge propagation result, and broadcasts `chat.updated` to every other
    /// client of this user.
    pub async fn update_chat(
        &self,
        chat_id: &str,
        patch: &ChatUpdateRequest,
    ) -> Result<ChatPatchResponse> {
        self.execute(
            self.request(Method::PATCH, &format!("chats/{chat_id}"))?
                .json(patch),
        )
        .await
    }

    /// Unified directory search across every connected source. An empty/omitted
    /// query returns recent direct chats only and makes no bridge calls.
    pub async fn directory_search(
        &self,
        query: Option<&str>,
        source: Option<&str>,
        limit: Option<u32>,
    ) -> Result<DirectorySearchResponse> {
        let mut request = self.request(Method::GET, "directory/search")?;
        let term = query.map(str::trim).filter(|value| !value.is_empty());
        if let Some(term) = term {
            request = request.query(&[("q", term)]);
        }
        if let Some(source) = source {
            request = request.query(&[("source", source)]);
        }
        if let Some(limit) = limit {
            request = request.query(&[("limit", limit.to_string())]);
        }
        self.execute(request).await
    }

    /// Open or create a direct chat on one connected source.
    pub async fn start_direct_chat(
        &self,
        input: &DirectStartRequest,
    ) -> Result<DirectStartResponse> {
        let request = self
            .request(Method::POST, "chats/direct/start")?
            .json(input);
        self.execute(request).await
    }

    /// Members of a chat (or the peer of a 1:1), used by the mention picker.
    pub async fn chat_participants(&self, chat_id: &str) -> Result<Vec<ChatParticipant>> {
        let response: ChatParticipantsResponse = self
            .execute(self.request(Method::GET, &format!("chats/{chat_id}/participants"))?)
            .await?;
        Ok(response.participants)
    }

    /// Open or reuse a 1:1 ppipac room by username. Text-only and local to
    /// this instance; older servers answer 404.
    pub async fn open_direct_chat(&self, username: &str) -> Result<Chat> {
        #[derive(Serialize)]
        struct Body<'a> {
            username: &'a str,
        }
        self.execute(
            self.request(Method::POST, "chats/direct")?
                .json(&Body { username }),
        )
        .await
    }

    /// Open or reuse the 1:1 direct chat with the sender of a group message.
    /// The server normalizes WhatsApp LID/PN aliases and never creates a
    /// duplicate; sources without the `private_reply` capability refuse.
    pub async fn open_direct_chat_from_message(&self, message_id: &str) -> Result<Chat> {
        #[derive(Serialize)]
        struct Body<'a> {
            message_id: &'a str,
        }
        self.execute(
            self.request(Method::POST, "chats/direct/from-message")?
                .json(&Body { message_id }),
        )
        .await
    }

    pub async fn messages(
        &self,
        chat_id: &str,
        before: Option<&str>,
        limit: u32,
        include_deleted: bool,
    ) -> Result<MessagePage> {
        let mut request = self
            .request(Method::GET, &format!("chats/{chat_id}/messages"))?
            .query(&[("limit", limit.to_string())]);
        if let Some(before) = before {
            request = request.query(&[("before", before)]);
        }
        if include_deleted {
            request = request.query(&[("include_deleted", "1")]);
        }
        self.execute(request).await
    }

    pub async fn send_message(&self, chat_id: &str, input: &MessageCreate) -> Result<Message> {
        let request = self
            .request(Method::POST, &format!("chats/{chat_id}/messages"))?
            .json(input);
        self.execute(request).await
    }

    pub async fn create_poll(&self, chat_id: &str, input: &PollCreateRequest) -> Result<Message> {
        let request = self
            .request(Method::POST, &format!("chats/{chat_id}/polls"))?
            .json(input);
        self.execute(request).await
    }

    pub async fn vote_poll(
        &self,
        message_id: &str,
        option_ids: &[String],
    ) -> Result<PollActionResult> {
        let body = PollVoteRequest {
            option_ids: option_ids.to_vec(),
        };
        let request = self
            .request(Method::POST, &format!("messages/{message_id}/vote"))?
            .json(&body);
        self.execute(request).await
    }

    pub async fn close_poll(&self, message_id: &str) -> Result<PollActionResult> {
        self.execute(self.request(Method::POST, &format!("messages/{message_id}/poll/close"))?)
            .await
    }

    pub async fn poll(&self, message_id: &str) -> Result<PollActionResult> {
        self.execute(self.request(Method::GET, &format!("messages/{message_id}/poll"))?)
            .await
    }

    /// Add the signed-in user's reaction to a message (`POST /messages/{id}/react`).
    pub async fn react(&self, message_id: &str, emoji: &str) -> Result<Message> {
        let body = ReactionCreate {
            emoji: emoji.to_owned(),
        };
        let request = self
            .request(Method::POST, &format!("messages/{message_id}/react"))?
            .json(&body);
        self.execute(request).await
    }

    pub async fn edit_message(&self, message_id: &str, text: &str) -> Result<Message> {
        let body = MessagePatch {
            text: text.to_owned(),
        };
        let request = self
            .request(Method::PATCH, &format!("messages/{message_id}"))?
            .json(&body);
        self.execute(request).await
    }

    pub async fn delete_message(&self, message_id: &str, for_everyone: bool) -> Result<()> {
        let request = self
            .request(Method::DELETE, &format!("messages/{message_id}"))?
            .query(&[("for_everyone", for_everyone.to_string())]);
        self.execute_empty(request).await
    }

    /// Ask the server to transcribe a voice message. Returns `ready` with the
    /// text, or `pending` while the asynchronous job runs.
    pub async fn transcribe_message(&self, message_id: &str) -> Result<TranscriptResponse> {
        self.execute(self.request(Method::POST, &format!("messages/{message_id}/transcribe"))?)
            .await
    }

    /// Read the current status/transcript for a voice message.
    pub async fn message_transcript(&self, message_id: &str) -> Result<TranscriptResponse> {
        self.execute(self.request(Method::GET, &format!("messages/{message_id}/transcript"))?)
            .await
    }

    pub async fn reveal_message(&self, message_id: &str) -> Result<Message> {
        self.execute(self.request(Method::POST, &format!("messages/{message_id}/reveal"))?)
            .await
    }

    pub async fn mark_viewed(&self, message_id: &str) -> Result<()> {
        self.execute_empty(self.request(Method::POST, &format!("messages/{message_id}/viewed"))?)
            .await
    }

    pub async fn mark_read(&self, chat_id: &str) -> Result<()> {
        self.execute_empty(self.request(Method::POST, &format!("chats/{chat_id}/read"))?)
            .await
    }

    /// Saved (starred) messages across every chat, newest save first.
    pub async fn saved_messages(&self, limit: u32, offset: u32) -> Result<SavedMessages> {
        let request = self
            .request(Method::GET, "messages/starred")?
            .query(&[("limit", limit.to_string()), ("offset", offset.to_string())]);
        self.execute(request).await
    }

    /// Star or unstar a message. The server returns the updated message, whose
    /// `starred` flag is authoritative.
    pub async fn set_starred(&self, message_id: &str, starred: bool) -> Result<Message> {
        let body = StarRequest { starred };
        let request = self
            .request(Method::POST, &format!("messages/{message_id}/star"))?
            .json(&body);
        self.execute(request).await
    }

    /// Pin a message to the chat with a timed expiry. The server returns the
    /// updated message; other clients receive `message.updated`/`chat.updated`.
    pub async fn pin_message(
        &self,
        message_id: &str,
        duration_seconds: Option<u32>,
    ) -> Result<Message> {
        let body = PinRequest {
            pinned: true,
            duration_seconds,
        };
        let request = self
            .request(Method::POST, &format!("messages/{message_id}/pin"))?
            .json(&body);
        self.execute(request).await
    }

    /// Remove a pin via the DELETE alias.
    pub async fn unpin_message(&self, message_id: &str) -> Result<Message> {
        self.execute(self.request(Method::DELETE, &format!("messages/{message_id}/pin"))?)
            .await
    }

    /// Load a window of messages around a specific message for a jump.
    pub async fn message_context(
        &self,
        message_id: &str,
        before: u32,
        after: u32,
    ) -> Result<MessageContext> {
        let request = self
            .request(Method::GET, &format!("messages/{message_id}/context"))?
            .query(&[("before", before.to_string()), ("after", after.to_string())]);
        self.execute(request).await
    }

    pub async fn typing(&self, chat_id: &str, is_typing: bool) -> Result<()> {
        let body = TypingBody { is_typing };
        let request = self
            .request(Method::POST, &format!("chats/{chat_id}/typing"))?
            .json(&body);
        self.execute_empty(request).await
    }

    /* --------------------------------------------------------------------- */
    /* Media                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn upload_media(
        &self,
        bytes: Vec<u8>,
        file_name: &str,
        mime_type: &str,
        kind: Option<&str>,
        view_once: bool,
    ) -> Result<MediaResponse> {
        let (sender, _receiver) = tokio::sync::mpsc::unbounded_channel();
        self.upload_media_with_progress(bytes, file_name, mime_type, kind, view_once, sender)
            .await
    }

    /// Uploads a file while reporting byte progress on `progress` (0.0..=1.0).
    /// The final 1.0 is reported after the server responds.
    pub async fn upload_media_with_progress(
        &self,
        bytes: Vec<u8>,
        file_name: &str,
        mime_type: &str,
        kind: Option<&str>,
        view_once: bool,
        progress: tokio::sync::mpsc::UnboundedSender<f32>,
    ) -> Result<MediaResponse> {
        let total = bytes.len().max(1);
        let progress_stream = progress.clone();
        let stream = futures_util::stream::unfold((bytes, 0_usize), move |(bytes, offset)| {
            let progress = progress_stream.clone();
            async move {
                if offset >= bytes.len() {
                    return None;
                }
                let end = (offset + 64 * 1024).min(bytes.len());
                let chunk = bytes[offset..end].to_vec();
                let ratio = (end as f32 / total as f32).min(0.98);
                let _ = progress.send(ratio);
                Some((Ok::<Vec<u8>, std::io::Error>(chunk), (bytes, end)))
            }
        })
        .fuse();
        let stream = futures_util::StreamExt::boxed(stream);

        let length = total as u64;
        let part = Part::stream_with_length(reqwest::Body::wrap_stream(stream), length)
            .file_name(file_name.to_owned())
            .mime_str(mime_type)
            .map_err(|error| CoreError::Unsupported(error.to_string()))?;
        let mut form = Form::new().part("file", part);
        if let Some(kind) = kind {
            form = form.text("kind", kind.to_owned());
        }
        if view_once {
            form = form.text("view_once", "true");
        }

        let request = self.request(Method::POST, "media")?.multipart(form);
        let response = self.execute(request).await?;
        let _ = progress.send(1.0);
        Ok(response)
    }

    pub async fn download_media(&self, media_id: &str, reveal: bool) -> Result<Vec<u8>> {
        let mut request = self.request(Method::GET, &format!("media/{media_id}"))?;
        if reveal {
            request = request.query(&[("reveal", "1")]);
        }
        let response = request
            .send()
            .await
            .map_err(|error| CoreError::Network(error.to_string()))?;
        let response = check_response(response).await?;
        response
            .bytes()
            .await
            .map(|bytes| bytes.to_vec())
            .map_err(|error| CoreError::Network(error.to_string()))
    }

    /// Downloads a thumbnail. Returns `Ok(None)` when the server has not
    /// deployed thumbnails yet (404); the caller should fall back to the full
    /// media bytes.
    pub async fn download_thumbnail(&self, media_id: &str) -> Result<Option<Vec<u8>>> {
        let request = self.request(Method::GET, &format!("media/{media_id}/thumbnail"))?;
        let response = request
            .send()
            .await
            .map_err(|error| CoreError::Network(error.to_string()))?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let response = check_response(response).await?;
        response
            .bytes()
            .await
            .map(|bytes| Some(bytes.to_vec()))
            .map_err(|error| CoreError::Network(error.to_string()))
    }

    /* --------------------------------------------------------------------- */
    /* Backup policy: Google Drive only, legacy server archive gate         */
    /* --------------------------------------------------------------------- */

    /// Legacy server-backed snapshot status. Older servers answer 404/405.
    pub async fn server_backup_status(&self) -> Result<ServerBackupStatus> {
        self.execute(self.request(Method::GET, "backup/server/status")?)
            .await
    }

    /// Upload a fresh archive to Drive, verify it, then remove the server
    /// copy. The server never deletes anything unless verification succeeds.
    pub async fn move_server_backups(&self) -> Result<ServerBackupMoveResult> {
        self.execute(self.request(Method::POST, "backup/server/move")?)
            .await
    }

    /// Explicitly delete the legacy server backup. Sends `confirm: true` so the
    /// server cannot mistake an accidental empty POST for consent.
    pub async fn delete_server_backups(&self) -> Result<ServerBackupDeleteResult> {
        self.execute(
            self.request(Method::POST, "backup/server/delete")?
                .json(&serde_json::json!({ "confirm": true })),
        )
        .await
    }

    pub async fn drive_backup_status(&self) -> Result<DriveBackupStatus> {
        self.execute(self.request(Method::GET, "backup/drive/status")?)
            .await
    }

    pub async fn drive_backup_connect(&self) -> Result<DriveConnectResponse> {
        self.execute(
            self.request(Method::POST, "backup/drive/connect")?
                .json(&serde_json::json!({})),
        )
        .await
    }

    pub async fn drive_backup_run(&self) -> Result<DriveBackupStatus> {
        self.execute(self.request(Method::POST, "backup/drive/run")?)
            .await
    }

    /* --------------------------------------------------------------------- */
    /* WhatsApp                                                              */
    /* --------------------------------------------------------------------- */

    pub async fn start_whatsapp(&self) -> Result<WhatsAppStatus> {
        self.execute(self.request(Method::POST, "whatsapp/session")?)
            .await
    }

    pub async fn whatsapp_status(&self) -> Result<WhatsAppStatus> {
        self.execute(self.request(Method::GET, "whatsapp/status")?)
            .await
    }

    pub async fn logout_whatsapp(&self) -> Result<()> {
        self.execute_empty(self.request(Method::POST, "whatsapp/logout")?)
            .await
    }

    pub async fn whatsapp_contacts(&self) -> Result<ContactsResponse> {
        self.execute(self.request(Method::GET, "whatsapp/contacts")?)
            .await
    }
}

#[derive(Debug, Serialize)]
struct TypingBody {
    is_typing: bool,
}

#[derive(Debug, Deserialize)]
struct ErrorEnvelope {
    error: ErrorBody,
}

#[derive(Debug, Deserialize)]
struct ErrorBody {
    #[serde(default)]
    code: String,
    #[serde(default)]
    message: String,
}

async fn check_response(response: Response) -> Result<Response> {
    if response.status().is_success() {
        return Ok(response);
    }

    let status = response.status();
    let body = response.text().await.unwrap_or_default();
    let envelope = serde_json::from_str::<ErrorEnvelope>(&body).ok();
    let code = envelope
        .as_ref()
        .map(|envelope| envelope.error.code.clone())
        .filter(|code| !code.is_empty())
        .unwrap_or_else(|| status_code_name(status).to_owned());
    let message = envelope
        .map(|envelope| envelope.error.message)
        .filter(|message| !message.is_empty())
        .unwrap_or_else(|| {
            status
                .canonical_reason()
                .unwrap_or("request failed")
                .to_owned()
        });

    if crate::error::is_plain_storage_code(&code) {
        return Err(CoreError::EncryptedStorageRequired);
    }

    Err(match code.as_str() {
        "unsupported_capability" => CoreError::UnsupportedCapability(message),
        "account_not_found" => CoreError::AccountNotFound,
        "poll_closed" => CoreError::PollClosed,
        "already_voted" => CoreError::AlreadyVoted,
        "bridge_unavailable" | "bad_gateway" => CoreError::BridgeUnavailable,
        _ => match status {
            StatusCode::UNAUTHORIZED => CoreError::Unauthorized,
            StatusCode::FORBIDDEN => CoreError::Http {
                status: status.as_u16(),
                code,
                message,
            },
            StatusCode::NOT_FOUND => match code.as_str() {
                "gone" => CoreError::Gone,
                _ => CoreError::NotFound,
            },
            StatusCode::GONE => CoreError::Gone,
            StatusCode::LOCKED => CoreError::Locked,
            StatusCode::CONFLICT => CoreError::Conflict { code, message },
            _ => CoreError::Http {
                status: status.as_u16(),
                code,
                message,
            },
        },
    })
}

/// Reject any legacy plain-storage payload before typed decoding can silently
/// ignore it. Covers `User.storage_mode == "plain"` and a plain vault object
/// (`{"mode":"plain","version":1}`), including nested login/session/config
/// responses.
fn payload_has_plain_storage(bytes: &[u8]) -> bool {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return false;
    };
    json_has_plain_storage(&value)
}

fn json_has_plain_storage(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::Object(map) => {
            if map
                .get("storage_mode")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|mode| mode.eq_ignore_ascii_case("plain"))
            {
                return true;
            }
            let mode_plain = map
                .get("mode")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|mode| mode.eq_ignore_ascii_case("plain"));
            if mode_plain
                && (map.contains_key("version")
                    || map.contains_key("kdf")
                    || map.contains_key("wrapped_dek_b64"))
            {
                return true;
            }
            map.values().any(json_has_plain_storage)
        }
        serde_json::Value::Array(items) => items.iter().any(json_has_plain_storage),
        _ => false,
    }
}

fn status_code_name(status: StatusCode) -> &'static str {
    match status {
        StatusCode::BAD_REQUEST => "bad_request",
        StatusCode::UNAUTHORIZED => "unauthorized",
        StatusCode::FORBIDDEN => "forbidden",
        StatusCode::NOT_FOUND => "not_found",
        StatusCode::CONFLICT => "conflict",
        StatusCode::GONE => "gone",
        StatusCode::LOCKED => "locked",
        StatusCode::PAYLOAD_TOO_LARGE => "payload_too_large",
        StatusCode::BAD_GATEWAY => "bad_gateway",
        _ => "request_failed",
    }
}

fn normalize_base(base_url: &str) -> Result<Url> {
    let trimmed = base_url.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Url("server URL is empty".to_owned()));
    }
    let mut url = Url::parse(trimmed).map_err(|error| CoreError::Url(error.to_string()))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(CoreError::Url(
            "server URL must start with http:// or https://".to_owned(),
        ));
    }
    if url.host_str().is_none() {
        return Err(CoreError::Url("server URL has no host".to_owned()));
    }

    let path = url.path().trim_end_matches('/').to_owned();
    let path = path.strip_suffix("/api/v1").unwrap_or(&path).to_owned();
    let normalized_path = if path.is_empty() {
        "/".to_owned()
    } else {
        format!("{path}/")
    };
    url.set_path(&normalized_path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

/// Derived WebSocket URL for `/api/v1/ws?token=...`.
pub fn websocket_url(base_url: &str, token: &str) -> Result<String> {
    let mut url = normalize_base(base_url)?;
    url.set_scheme(match url.scheme() {
        "https" => "wss",
        _ => "ws",
    })
    .map_err(|()| CoreError::Url("could not derive a WebSocket scheme".to_owned()))?;
    url.set_path("/api/v1/ws");
    url.query_pairs_mut().append_pair("token", token);
    Ok(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_base_urls() {
        assert_eq!(
            normalize_base("http://127.0.0.1:8080")
                .expect("url")
                .as_str(),
            "http://127.0.0.1:8080/"
        );
        assert_eq!(
            normalize_base("https://ppipac.example.com/")
                .expect("url")
                .as_str(),
            "https://ppipac.example.com/"
        );
        assert_eq!(
            normalize_base("http://localhost:8080/api/v1")
                .expect("url")
                .as_str(),
            "http://localhost:8080/"
        );
    }

    #[test]
    fn rejects_non_http_schemes() {
        assert!(matches!(
            normalize_base("ftp://example.com"),
            Err(CoreError::Url(_))
        ));
    }

    #[test]
    fn derives_websocket_url() {
        let url = websocket_url("http://127.0.0.1:8080", "pp_abc").expect("url");
        assert_eq!(url, "ws://127.0.0.1:8080/api/v1/ws?token=pp_abc");
        let url = websocket_url("https://example.com", "pp_abc").expect("url");
        assert_eq!(url, "wss://example.com/api/v1/ws?token=pp_abc");
    }

    #[tokio::test]
    async fn pin_unpin_and_context_use_documented_routes() {
        use wiremock::matchers::{body_json, method, path, query_param};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        let pinned = serde_json::json!({
            "id": "m1", "chat_id": "c1", "sender_id": "alice",
            "direction": "outgoing", "kind": "text", "text": "hello",
            "timestamp": "2026-12-26T10:00:00Z",
            "pinned_at": "2026-12-26T11:00:00Z",
            "pinned_until": "2027-01-02T11:00:00Z",
            "pinned_by": "me"
        });
        Mock::given(method("POST"))
            .and(path("/api/v1/messages/m1/pin"))
            .and(body_json(serde_json::json!({
                "pinned": true, "duration_seconds": 604800
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(pinned.clone()))
            .mount(&server)
            .await;
        Mock::given(method("DELETE"))
            .and(path("/api/v1/messages/m1/pin"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "id": "m1", "chat_id": "c1", "sender_id": "alice",
                "direction": "outgoing", "kind": "text", "text": "hello",
                "timestamp": "2026-12-26T10:00:00Z"
            })))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/api/v1/messages/m1/context"))
            .and(query_param("before", "25"))
            .and(query_param("after", "25"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "message": pinned,
                "before": [],
                "after": [],
                "has_more_before": false,
                "has_more_after": true
            })))
            .mount(&server)
            .await;

        let client = ApiClient::new(&server.uri()).expect("client");
        let message = client.pin_message("m1", Some(604_800)).await.expect("pin");
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-26T12:00:00Z")
            .expect("time")
            .with_timezone(&chrono::Utc);
        assert!(message.is_pinned_at(now));
        let unpinned = client.unpin_message("m1").await.expect("unpin");
        assert_eq!(unpinned.pinned_at, None);
        let context = client.message_context("m1", 25, 25).await.expect("context");
        assert_eq!(context.message.id, "m1");
        assert!(context.has_more_after);
    }

    #[tokio::test]
    async fn private_reply_resolves_direct_chat_and_sends_native_quote() {
        use wiremock::matchers::{body_json, method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/api/v1/chats/direct/from-message"))
            .and(body_json(serde_json::json!({ "message_id": "gm-1" })))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "id": "dm-1",
                "title": "Alice",
                "kind": "direct",
                "source": "whatsapp"
            })))
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/api/v1/chats/dm-1/messages"))
            .and(body_json(serde_json::json!({
                "text": "hello privately",
                "media_ids": [],
                "private_reply_message_id": "gm-1",
                "view_once": false
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "id": "dm-msg-1",
                "chat_id": "dm-1",
                "sender_id": "me",
                "direction": "outgoing",
                "kind": "text",
                "text": "hello privately",
                "timestamp": "2026-12-26T12:00:00Z",
                "reply_to": "dm-msg-0",
                "reply": {
                    "id": "gm-1",
                    "direction": "incoming",
                    "sender_id": "alice@s.whatsapp.net",
                    "sender_name": "Alice",
                    "kind": "text",
                    "text": "group secret",
                    "deleted": false,
                    "created_at": "2026-12-26T11:00:00Z",
                    "private_reply": true,
                    "source_chat_id": "group-1",
                    "source_chat_title": "Studio",
                    "source_sender_name": "Alice",
                    "source_sender_id": "alice@s.whatsapp.net",
                    "source_message_id": "gm-1",
                    "source_remote_id": "wa-gm-1",
                    "source_kind": "text",
                    "source_text_snapshot": "group secret"
                }
            })))
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/api/v1/chats/direct/from-message"))
            .and(body_json(
                serde_json::json!({ "message_id": "gm-unsupported" }),
            ))
            .respond_with(ResponseTemplate::new(409).set_body_json(serde_json::json!({
                "error": {
                    "code": "private_reply_unsupported",
                    "message": "this source cannot open a private chat"
                }
            })))
            .mount(&server)
            .await;

        let client = ApiClient::new(&server.uri()).expect("client");
        let resolved = client
            .open_direct_chat_from_message("gm-1")
            .await
            .expect("resolved chat");
        assert_eq!(resolved.id, "dm-1");
        assert_eq!(resolved.kind, "direct");

        let input = MessageCreate {
            text: Some("hello privately".to_owned()),
            private_reply_message_id: Some("gm-1".to_owned()),
            ..Default::default()
        };
        let sent = client.send_message("dm-1", &input).await.expect("sent");
        let reply = sent.reply.expect("hydrated quote");
        assert!(reply.private_reply);
        assert!(reply.is_private_reply());
        assert_eq!(reply.source_chat_id.as_deref(), Some("group-1"));
        assert_eq!(reply.source_chat_title.as_deref(), Some("Studio"));
        assert_eq!(reply.source_sender_name.as_deref(), Some("Alice"));
        assert_eq!(
            reply.source_sender_id.as_deref(),
            Some("alice@s.whatsapp.net")
        );
        assert_eq!(reply.source_message_id.as_deref(), Some("gm-1"));
        assert_eq!(reply.source_remote_id.as_deref(), Some("wa-gm-1"));
        assert_eq!(reply.source_kind.as_deref(), Some("text"));
        assert_eq!(reply.source_text_snapshot.as_deref(), Some("group secret"));

        let error = client
            .open_direct_chat_from_message("gm-unsupported")
            .await
            .expect_err("unsupported");
        assert!(matches!(error, CoreError::Conflict { .. }));
        assert_eq!(error.code(), Some("private_reply_unsupported"));
        assert_eq!(error.http_status(), Some(409));

        let omitted = serde_json::to_value(MessageCreate::default()).expect("json");
        assert!(omitted.get("private_reply_message_id").is_none());
    }

    #[tokio::test]
    async fn pin_limit_conflict_surfaces_server_message() {
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/api/v1/messages/m1/pin"))
            .respond_with(ResponseTemplate::new(409).set_body_json(serde_json::json!({
                "error": {
                    "code": "pin_limit",
                    "message": "a chat can have at most 3 pinned messages"
                }
            })))
            .mount(&server)
            .await;
        let client = ApiClient::new(&server.uri()).expect("client");
        let error = client.pin_message("m1", None).await.expect_err("limit");
        assert!(matches!(error, CoreError::Conflict { .. }));
        assert_eq!(error.code(), Some("pin_limit"));
        assert!(error.user_message().contains("at most 3"));
    }

    #[tokio::test]
    async fn transcribe_routes_parse_states_and_map_errors() {
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/api/v1/messages/m-pending/transcribe"))
            .respond_with(ResponseTemplate::new(202).set_body_json(serde_json::json!({
                "message_id": "m-pending",
                "status": "pending"
            })))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/api/v1/messages/m-pending/transcript"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "message_id": "m-pending",
                "status": "ready",
                "text": "  hi from the server  ",
                "language": "en"
            })))
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/api/v1/messages/m-ready/transcribe"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "message_id": "m-ready",
                "status": "ready",
                "text": "instant text"
            })))
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/api/v1/messages/m-locked/transcribe"))
            .respond_with(ResponseTemplate::new(423).set_body_json(serde_json::json!({
                "error": { "code": "locked", "message": "vault is locked" }
            })))
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/api/v1/messages/m-note/transcribe"))
            .respond_with(ResponseTemplate::new(400).set_body_json(serde_json::json!({
                "error": { "code": "not_audio", "message": "message is not a voice note" }
            })))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/api/v1/messages/m-failed/transcript"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "message_id": "m-failed",
                "status": "failed",
                "error": "provider timeout"
            })))
            .mount(&server)
            .await;

        let client = ApiClient::new(&server.uri()).expect("client");
        let pending = client
            .transcribe_message("m-pending")
            .await
            .expect("pending post");
        assert!(pending.is_pending());
        let ready = client
            .message_transcript("m-pending")
            .await
            .expect("ready get");
        assert!(ready.is_ready());
        assert_eq!(
            ready.normalized_text().as_deref(),
            Some("hi from the server")
        );
        assert_eq!(ready.language.as_deref(), Some("en"));
        let instant = client
            .transcribe_message("m-ready")
            .await
            .expect("ready post");
        assert!(instant.is_ready());
        assert_eq!(instant.normalized_text().as_deref(), Some("instant text"));
        let failed = client
            .message_transcript("m-failed")
            .await
            .expect("failed get");
        assert!(failed.is_failed());
        assert_eq!(failed.failure_detail().as_deref(), Some("provider timeout"));

        let locked = client
            .transcribe_message("m-locked")
            .await
            .expect_err("locked");
        assert!(matches!(locked, CoreError::Locked));
        assert_eq!(locked.http_status(), Some(423));
        let not_audio = client
            .transcribe_message("m-note")
            .await
            .expect_err("not audio");
        assert_eq!(not_audio.code(), Some("not_audio"));
        assert_eq!(not_audio.http_status(), Some(400));

        let offline = ApiClient::new("http://127.0.0.1:1").expect("client");
        let network = offline
            .message_transcript("m-pending")
            .await
            .expect_err("offline");
        assert!(matches!(network, CoreError::Network(_)));
    }
}
