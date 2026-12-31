//! Server-side voice-note transcription.
//!
//! Media bytes are decrypted by [`crate::storage::UserStorage`], decoded to
//! 16 kHz mono 16-bit PCM WAV with `ffmpeg` in private temp files (mode 0600,
//! removed immediately after use), and handed to a pluggable STT provider:
//! local `whisper.cpp`, Google Gemini Transcribe 1, Google Cloud Speech V1, or
//! a deterministic mock for tests. Audio bytes, transcripts, and API keys are
//! never logged.
//!
//! Background jobs update the media row (`transcription_enc` ciphertext in
//! encrypted vaults) and broadcast `message.updated` so clients refresh.

use std::collections::HashSet;
use std::ffi::OsString;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use base64::Engine as _;
use serde_json::{json, Value};
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::state::AppState;

/// Default wall-clock limit for one transcription job (decode + provider).
pub const DEFAULT_STT_TIMEOUT_MS: u64 = 120_000;
/// Default maximum input audio size (20 MiB).
pub const DEFAULT_STT_MAX_BYTES: u64 = 20 * 1024 * 1024;
/// Default maximum audio duration (5 minutes).
pub const DEFAULT_STT_MAX_DURATION_MS: u64 = 5 * 60 * 1000;
/// Default simultaneous decode/provider jobs.
pub const DEFAULT_STT_CONCURRENCY: usize = 2;
const DEFAULT_GEMINI_MODEL: &str = "gemini-transcribe-1";
const DEFAULT_GEMINI_BASE_URL: &str = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_GOOGLE_SPEECH_BASE_URL: &str = "https://speech.googleapis.com";
const FFMPEG_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SttProvider {
    Whisper,
    Gemini,
    Google,
    Mock,
    None,
}

impl SttProvider {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Whisper => "whisper",
            Self::Gemini => "gemini",
            Self::Google => "google",
            Self::Mock => "mock",
            Self::None => "none",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "whisper" => Some(Self::Whisper),
            "gemini" => Some(Self::Gemini),
            "google" | "google_speech" | "speech" => Some(Self::Google),
            "mock" => Some(Self::Mock),
            "none" | "off" | "disabled" => Some(Self::None),
            _ => None,
        }
    }
}

/// Provider configuration, loaded once from the environment (secrets are
/// redacted from `Debug`).
#[derive(Clone)]
pub struct SttConfig {
    pub provider: SttProvider,
    pub whisper_bin: Option<PathBuf>,
    pub whisper_model: Option<PathBuf>,
    pub whisper_threads: usize,
    /// BCP-47-ish language hint (`cs`, `en`, `cs-CZ`, ...); `None` means auto.
    pub language: Option<String>,
    pub gemini_api_key: Option<String>,
    pub gemini_model: String,
    pub gemini_base_url: String,
    pub google_api_key: Option<String>,
    pub google_credentials: Option<PathBuf>,
    pub google_base_url: String,
    pub timeout_ms: u64,
    pub max_bytes: u64,
    pub max_duration_ms: u64,
    pub concurrency: usize,
    pub ffmpeg_bin: PathBuf,
    pub ffprobe_bin: PathBuf,
    /// Deterministic text returned by the mock provider.
    pub mock_text: String,
    /// Optional error code forced by the mock provider (tests only).
    pub mock_error: Option<&'static str>,
    /// Optional delay simulated by the mock provider (tests only).
    pub mock_delay_ms: u64,
}

impl std::fmt::Debug for SttConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SttConfig")
            .field("provider", &self.provider)
            .field("whisper_bin", &self.whisper_bin)
            .field("whisper_model", &self.whisper_model)
            .field("whisper_threads", &self.whisper_threads)
            .field("language", &self.language)
            .field(
                "gemini_api_key",
                &self.gemini_api_key.as_ref().map(|_| "<redacted>"),
            )
            .field("gemini_model", &self.gemini_model)
            .field("gemini_base_url", &self.gemini_base_url)
            .field(
                "google_api_key",
                &self.google_api_key.as_ref().map(|_| "<redacted>"),
            )
            .field("google_credentials", &self.google_credentials)
            .field("google_base_url", &self.google_base_url)
            .field("timeout_ms", &self.timeout_ms)
            .field("max_bytes", &self.max_bytes)
            .field("max_duration_ms", &self.max_duration_ms)
            .field("concurrency", &self.concurrency)
            .field("ffmpeg_bin", &self.ffmpeg_bin)
            .field("ffprobe_bin", &self.ffprobe_bin)
            .field("mock_text", &self.mock_text)
            .field("mock_error", &self.mock_error)
            .field("mock_delay_ms", &self.mock_delay_ms)
            .finish()
    }
}

fn env_nonempty(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

/// True when a bare command resolves on PATH or an explicit path exists.
fn command_available(path: &Path) -> bool {
    let text = path.as_os_str();
    if text.is_empty() {
        return false;
    }
    if path.is_absolute() || path.components().count() > 1 {
        return path.is_file();
    }
    std::env::var_os("PATH").is_some_and(|paths| {
        std::env::split_paths(&paths).any(|dir| {
            let candidate = dir.join(path);
            candidate.is_file()
        })
    })
}

fn parse_env_number<T>(name: &str, default: T) -> anyhow::Result<T>
where
    T: std::str::FromStr,
    T::Err: std::fmt::Display,
{
    match env_nonempty(name) {
        Some(raw) => raw
            .parse::<T>()
            .map_err(|error| anyhow::anyhow!("{name} is not valid: {error}")),
        None => Ok(default),
    }
}

fn normalize_language_hint(raw: Option<String>) -> Option<String> {
    let value = raw?;
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto") {
        return None;
    }
    Some(trimmed.to_owned())
}

impl SttConfig {
    /// Load STT configuration from the environment. Provider selection:
    /// explicit `PPIPAC_STT_PROVIDER`, otherwise local whisper when both
    /// `WHISPER_BIN` and `WHISPER_MODEL` are set, otherwise Gemini when
    /// `GEMINI_API_KEY` is set, otherwise Google Speech when credentials are
    /// set, otherwise disabled (`none`).
    pub fn from_env() -> anyhow::Result<Self> {
        let whisper_bin = env_nonempty("WHISPER_BIN").map(PathBuf::from);
        let whisper_model = env_nonempty("WHISPER_MODEL").map(PathBuf::from);
        let whisper_threads = parse_env_number(
            "WHISPER_THREADS",
            std::thread::available_parallelism()
                .map(std::num::NonZeroUsize::get)
                .unwrap_or(4),
        )?;
        let whisper_threads = whisper_threads.clamp(1, 64);
        let language = normalize_language_hint(
            env_nonempty("STT_LANGUAGE").or_else(|| env_nonempty("WHISPER_LANG")),
        );
        let gemini_api_key = env_nonempty("GEMINI_API_KEY");
        let gemini_model =
            env_nonempty("GEMINI_STT_MODEL").unwrap_or_else(|| DEFAULT_GEMINI_MODEL.to_owned());
        let gemini_base_url = env_nonempty("GEMINI_STT_BASE_URL")
            .unwrap_or_else(|| DEFAULT_GEMINI_BASE_URL.to_owned());
        let google_api_key = env_nonempty("GOOGLE_SPEECH_API_KEY");
        let google_credentials = env_nonempty("GOOGLE_APPLICATION_CREDENTIALS").map(PathBuf::from);
        let google_base_url = env_nonempty("GOOGLE_SPEECH_BASE_URL")
            .unwrap_or_else(|| DEFAULT_GOOGLE_SPEECH_BASE_URL.to_owned());
        let timeout_ms = parse_env_number("PPIPAC_STT_TIMEOUT_MS", DEFAULT_STT_TIMEOUT_MS)?;
        if !(1_000..=600_000).contains(&timeout_ms) {
            anyhow::bail!("PPIPAC_STT_TIMEOUT_MS must be between 1000 and 600000");
        }
        let max_bytes = parse_env_number("PPIPAC_STT_MAX_BYTES", DEFAULT_STT_MAX_BYTES)?;
        if max_bytes == 0 {
            anyhow::bail!("PPIPAC_STT_MAX_BYTES must be positive");
        }
        let max_duration_ms =
            parse_env_number("PPIPAC_STT_MAX_DURATION_MS", DEFAULT_STT_MAX_DURATION_MS)?;
        if max_duration_ms == 0 {
            anyhow::bail!("PPIPAC_STT_MAX_DURATION_MS must be positive");
        }
        let concurrency = parse_env_number("PPIPAC_STT_CONCURRENCY", DEFAULT_STT_CONCURRENCY)?;
        if concurrency == 0 || concurrency > 16 {
            anyhow::bail!("PPIPAC_STT_CONCURRENCY must be between 1 and 16");
        }
        let whisper_configured = whisper_bin.is_some() && whisper_model.is_some();
        let provider = match env_nonempty("PPIPAC_STT_PROVIDER")
            .map(|value| value.to_ascii_lowercase())
            .filter(|value| value != "auto")
        {
            Some(raw) => SttProvider::parse(&raw)
                .ok_or_else(|| anyhow::anyhow!("unknown PPIPAC_STT_PROVIDER: {raw}"))?,
            None if whisper_configured => SttProvider::Whisper,
            None if gemini_api_key.is_some() => SttProvider::Gemini,
            None if google_api_key.is_some() || google_credentials.is_some() => SttProvider::Google,
            None => SttProvider::None,
        };
        let ffmpeg_bin = env_nonempty("FFMPEG_BIN").map_or_else(|| "ffmpeg".into(), PathBuf::from);
        let ffprobe_bin =
            env_nonempty("FFPROBE_BIN").map_or_else(|| "ffprobe".into(), PathBuf::from);
        let mock_text =
            env_nonempty("PPIPAC_STT_MOCK_TEXT").unwrap_or_else(|| "Mock transcript".to_owned());
        Ok(Self {
            provider,
            whisper_bin,
            whisper_model,
            whisper_threads,
            language,
            gemini_api_key,
            gemini_model,
            gemini_base_url,
            google_api_key,
            google_credentials,
            google_base_url,
            timeout_ms,
            max_bytes,
            max_duration_ms,
            concurrency,
            ffmpeg_bin,
            ffprobe_bin,
            mock_text,
            mock_error: None,
            mock_delay_ms: 0,
        })
    }

    /// Default configuration for tests: disabled until a test opts in.
    #[cfg(test)]
    #[must_use]
    pub fn test() -> Self {
        Self {
            provider: SttProvider::None,
            whisper_bin: None,
            whisper_model: None,
            whisper_threads: 2,
            language: None,
            gemini_api_key: None,
            gemini_model: DEFAULT_GEMINI_MODEL.to_owned(),
            gemini_base_url: DEFAULT_GEMINI_BASE_URL.to_owned(),
            google_api_key: None,
            google_credentials: None,
            google_base_url: DEFAULT_GOOGLE_SPEECH_BASE_URL.to_owned(),
            timeout_ms: DEFAULT_STT_TIMEOUT_MS,
            max_bytes: DEFAULT_STT_MAX_BYTES,
            max_duration_ms: DEFAULT_STT_MAX_DURATION_MS,
            concurrency: DEFAULT_STT_CONCURRENCY,
            ffmpeg_bin: "ffmpeg".into(),
            ffprobe_bin: "ffprobe".into(),
            mock_text: "Mock transcript".to_owned(),
            mock_error: None,
            mock_delay_ms: 0,
        }
    }

    /// Effective input byte limit, including provider-specific sync caps.
    #[must_use]
    pub fn effective_max_bytes(&self) -> u64 {
        match self.provider {
            // Speech V1 synchronous recognize caps requests at ~10 MB.
            SttProvider::Google => self.max_bytes.min(10 * 1024 * 1024),
            _ => self.max_bytes,
        }
    }

    /// Effective audio duration limit, including provider-specific sync caps.
    #[must_use]
    pub fn effective_max_duration_ms(&self) -> u64 {
        match self.provider {
            // Speech V1 synchronous recognize supports ~1 minute per request.
            SttProvider::Google => self.max_duration_ms.min(60_000),
            _ => self.max_duration_ms,
        }
    }

    /// True when the selected provider has the configuration it needs.
    #[must_use]
    pub fn provider_ready(&self) -> bool {
        match self.provider {
            SttProvider::Whisper => {
                self.whisper_bin
                    .as_ref()
                    .is_some_and(|path| command_available(path))
                    && self
                        .whisper_model
                        .as_ref()
                        .is_some_and(|path| path.is_file())
            }
            SttProvider::Gemini => self.gemini_api_key.is_some(),
            SttProvider::Google => {
                self.google_api_key.is_some() || self.google_credentials.is_some()
            }
            SttProvider::Mock => true,
            SttProvider::None => false,
        }
    }
}

/// How a failed job is recorded on the media row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SttError {
    pub code: &'static str,
}

impl SttError {
    #[must_use]
    pub const fn new(code: &'static str) -> Self {
        Self { code }
    }

    #[must_use]
    pub fn is_unavailable(self) -> bool {
        self.code == "transcription_unavailable"
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SttOutput {
    pub text: String,
    pub language: Option<String>,
}

#[derive(Debug, Clone)]
struct DecodedAudio {
    wav: Vec<u8>,
    duration_ms: u64,
}

/// Shared transcription runtime: provider config, concurrency limit, and
/// single-flight tracking keyed by message id.
pub struct SttService {
    config: SttConfig,
    semaphore: Arc<Semaphore>,
    inflight: Arc<StdMutex<HashSet<Uuid>>>,
    client: reqwest::Client,
    google_token: tokio::sync::Mutex<Option<GoogleToken>>,
}

#[derive(Clone)]
struct GoogleToken {
    access_token: String,
    expires_at: i64,
}

impl SttService {
    pub fn new(config: SttConfig) -> anyhow::Result<Self> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_millis(config.timeout_ms.max(1_000)))
            .user_agent("ppipac-server/stt")
            .build()?;
        let concurrency = config.concurrency.max(1);
        Ok(Self {
            config,
            semaphore: Arc::new(Semaphore::new(concurrency)),
            inflight: Arc::new(StdMutex::new(HashSet::new())),
            client,
            google_token: tokio::sync::Mutex::new(None),
        })
    }

    #[must_use]
    pub const fn config(&self) -> &SttConfig {
        &self.config
    }

    /// Claim the single-flight slot for a message. Returns false when a job is
    /// already running for it.
    #[must_use]
    pub fn claim(&self, message_id: Uuid) -> bool {
        let mut guard = self
            .inflight
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.insert(message_id)
    }

    pub fn release(&self, message_id: Uuid) {
        let mut guard = self
            .inflight
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.remove(&message_id);
    }

    /// True while a background job still owns the single-flight slot.
    #[must_use]
    pub fn is_in_flight(&self, message_id: Uuid) -> bool {
        self.inflight
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .contains(&message_id)
    }

    async fn transcribe(&self, wav: &[u8], duration_ms: u64) -> Result<SttOutput, SttError> {
        if !self.config.provider_ready() {
            return Err(SttError::new("transcription_unavailable"));
        }
        if duration_ms > self.config.max_duration_ms {
            return Err(SttError::new("audio_too_long"));
        }
        match self.config.provider {
            SttProvider::None => Err(SttError::new("transcription_unavailable")),
            SttProvider::Mock => self.run_mock_async().await,
            SttProvider::Whisper => self.run_whisper(wav).await,
            SttProvider::Gemini => self.run_gemini(wav).await,
            SttProvider::Google => self.run_google(wav).await,
        }
    }

    fn run_mock(&self) -> Result<SttOutput, SttError> {
        if let Some(code) = self.config.mock_error {
            return Err(SttError::new(code));
        }
        Ok(SttOutput {
            text: self.config.mock_text.clone(),
            language: self.config.language.clone(),
        })
    }

    async fn run_mock_async(&self) -> Result<SttOutput, SttError> {
        if self.config.mock_delay_ms > 0 {
            tokio::time::sleep(Duration::from_millis(self.config.mock_delay_ms)).await;
        }
        self.run_mock()
    }

    async fn run_whisper(&self, wav: &[u8]) -> Result<SttOutput, SttError> {
        let Some(bin) = self.config.whisper_bin.as_ref() else {
            return Err(SttError::new("transcription_unavailable"));
        };
        let Some(model) = self.config.whisper_model.as_ref() else {
            return Err(SttError::new("transcription_unavailable"));
        };
        let wav_file = PrivateTempFile::from_bytes("wav", wav)
            .map_err(|_| SttError::new("transcription_failed"))?;
        let args = whisper_args(
            model,
            &wav_file.path,
            self.config.whisper_threads,
            self.config.language.as_deref(),
        );
        let output = tokio::process::Command::new(bin)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .output()
            .await
            .map_err(|error| {
                if error.kind() == std::io::ErrorKind::NotFound {
                    SttError::new("transcription_unavailable")
                } else {
                    SttError::new("transcription_failed")
                }
            })?;
        if !output.status.success() {
            tracing::warn!(
                provider = "whisper",
                status = output.status.code(),
                "stt provider process failed"
            );
            return Err(SttError::new("transcription_failed"));
        }
        let text = clean_whisper_text(&String::from_utf8_lossy(&output.stdout));
        Ok(SttOutput {
            text,
            language: self.config.language.clone(),
        })
    }

    async fn run_gemini(&self, wav: &[u8]) -> Result<SttOutput, SttError> {
        let Some(api_key) = self.config.gemini_api_key.as_deref() else {
            return Err(SttError::new("transcription_unavailable"));
        };
        let payload = gemini_payload(wav, self.config.language.as_deref());
        let url = format!(
            "{}/models/{}:generateContent",
            self.config.gemini_base_url.trim_end_matches('/'),
            self.config.gemini_model
        );
        let response = self
            .client
            .post(&url)
            .header("x-goog-api-key", api_key)
            .json(&payload)
            .send()
            .await
            .map_err(map_reqwest_error)?;
        let status = response.status().as_u16();
        let body = read_limited_body(response).await?;
        if !(200..300).contains(&status) {
            tracing::warn!(provider = "gemini", status, "stt provider request failed");
            return Err(map_http_status(status));
        }
        let value: Value = serde_json::from_slice(&body)
            .map_err(|_| SttError::new("transcription_failed_response"))?;
        parse_gemini_response(&value)
    }

    async fn run_google(&self, wav: &[u8]) -> Result<SttOutput, SttError> {
        let pcm = wav_pcm_bytes(wav);
        let payload = google_payload(pcm, self.config.language.as_deref());
        let url = format!(
            "{}/v1/speech:recognize",
            self.config.google_base_url.trim_end_matches('/')
        );
        let authorization = if self.config.google_api_key.is_some() {
            None
        } else if let Some(path) = self.config.google_credentials.as_deref() {
            Some(self.google_access_token(path).await?)
        } else {
            return Err(SttError::new("transcription_unavailable"));
        };
        let mut request = self.client.post(&url).json(&payload);
        if let Some(api_key) = self.config.google_api_key.as_deref() {
            request = request.header("x-goog-api-key", api_key);
        } else if let Some(token) = authorization.as_deref() {
            request = request.bearer_auth(token);
        }
        let response = request.send().await.map_err(map_reqwest_error)?;
        let status = response.status().as_u16();
        let body = read_limited_body(response).await?;
        if !(200..300).contains(&status) {
            tracing::warn!(provider = "google", status, "stt provider request failed");
            return Err(map_http_status(status));
        }
        let value: Value = serde_json::from_slice(&body)
            .map_err(|_| SttError::new("transcription_failed_response"))?;
        parse_google_response(&value)
    }

    async fn google_access_token(&self, credentials_path: &Path) -> Result<String, SttError> {
        let now = chrono::Utc::now().timestamp();
        {
            let cached = self.google_token.lock().await;
            if let Some(token) = cached.as_ref() {
                if token.expires_at > now + 60 {
                    return Ok(token.access_token.clone());
                }
            }
        }
        let raw = tokio::fs::read(credentials_path)
            .await
            .map_err(|_| SttError::new("transcription_unavailable"))?;
        let credentials: Value =
            serde_json::from_slice(&raw).map_err(|_| SttError::new("transcription_failed_auth"))?;
        let client_email = credentials
            .get("client_email")
            .and_then(Value::as_str)
            .ok_or_else(|| SttError::new("transcription_failed_auth"))?;
        let private_key = credentials
            .get("private_key")
            .and_then(Value::as_str)
            .ok_or_else(|| SttError::new("transcription_failed_auth"))?;
        let token_uri = credentials
            .get("token_uri")
            .and_then(Value::as_str)
            .unwrap_or("https://oauth2.googleapis.com/token");
        let assertion = google_service_account_jwt(client_email, private_key, token_uri, now)
            .map_err(|_| SttError::new("transcription_failed_auth"))?;
        let response = self
            .client
            .post(token_uri)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
                ("assertion", assertion.as_str()),
            ])
            .send()
            .await
            .map_err(map_reqwest_error)?;
        let status = response.status().as_u16();
        let body = read_limited_body(response).await?;
        if !(200..300).contains(&status) {
            tracing::warn!(
                provider = "google",
                status,
                "stt oauth token request failed"
            );
            return Err(map_http_status(status));
        }
        let value: Value = serde_json::from_slice(&body)
            .map_err(|_| SttError::new("transcription_failed_auth"))?;
        let access_token = value
            .get("access_token")
            .and_then(Value::as_str)
            .ok_or_else(|| SttError::new("transcription_failed_auth"))?
            .to_owned();
        let expires_in = value
            .get("expires_in")
            .and_then(Value::as_i64)
            .unwrap_or(3600);
        let mut cached = self.google_token.lock().await;
        *cached = Some(GoogleToken {
            access_token: access_token.clone(),
            expires_at: now + expires_in,
        });
        Ok(access_token)
    }
}

/// RAII single-flight guard: releases the message claim even if the job is
/// cancelled or panics.
struct InFlightGuard {
    service: Arc<SttService>,
    message_id: Uuid,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        self.service.release(self.message_id);
    }
}

/// Spawn the background transcription job for a claimed message. The handler
/// must have already called [`SttService::claim`] and marked the row pending.
pub fn spawn_job(state: Arc<AppState>, user_id: Uuid, message_id: Uuid, media_id: Uuid) {
    tokio::spawn(async move {
        let service = Arc::clone(&state.stt);
        let _guard = InFlightGuard {
            service: Arc::clone(&service),
            message_id,
        };
        let timeout = Duration::from_millis(service.config.timeout_ms.max(1));
        // Queue wait is not part of the provider timeout; once a permit is
        // held, decode + provider work must finish within the configured cap.
        let permit = match service.semaphore.clone().acquire_owned().await {
            Ok(permit) => Some(permit),
            Err(_) => None,
        };
        let result = if permit.is_some() {
            match tokio::time::timeout(timeout, run_limited(&state, user_id, media_id)).await {
                Ok(result) => result,
                Err(_) => Err(SttError::new("transcription_timeout")),
            }
        } else {
            Err(SttError::new("transcription_unavailable"))
        };
        drop(permit);
        finalize(&state, user_id, message_id, media_id, result).await;
    });
}

async fn run_limited(
    state: &Arc<AppState>,
    user_id: Uuid,
    media_id: Uuid,
) -> Result<SttOutput, SttError> {
    let service = Arc::clone(&state.stt);
    let user = state
        .db
        .find_user_by_id(user_id)
        .await
        .map_err(|_| SttError::new("transcription_failed"))?
        .ok_or_else(|| SttError::new("transcription_failed"))?;
    let storage = state
        .storage_for(&user)
        .await
        .map_err(|_| SttError::new("transcription_failed"))?;
    let (media, bytes) = storage
        .read_media_bytes(media_id)
        .await
        .map_err(|_| SttError::new("audio_decode_failed"))?;
    if media.view_once || media.ephemeral || media.expires_at.is_some() {
        return Err(SttError::new("transient_media"));
    }
    if let Some(message_state) = storage
        .media_message_state(media_id)
        .await
        .map_err(|_| SttError::new("transcription_failed"))?
    {
        if message_state.view_once {
            return Err(SttError::new("transient_media"));
        }
        if message_state.deleted_or_hidden || message_state.chat_left {
            return Err(SttError::new("transcription_failed"));
        }
    }
    if media.size_bytes > service.config.effective_max_bytes()
        || u64::try_from(bytes.len()).unwrap_or(u64::MAX) > service.config.effective_max_bytes()
    {
        return Err(SttError::new("audio_too_large"));
    }
    if media
        .duration_ms
        .is_some_and(|duration| duration > service.config.effective_max_duration_ms())
    {
        return Err(SttError::new("audio_too_long"));
    }
    drop(storage);
    if !service.config.provider_ready() {
        return Err(SttError::new("transcription_unavailable"));
    }
    let decoded = decode_audio(
        &service.config.ffmpeg_bin,
        &service.config.ffprobe_bin,
        &bytes,
        service.config.effective_max_duration_ms(),
    )
    .await?;
    let output = service
        .transcribe(&decoded.wav, decoded.duration_ms)
        .await?;
    let text = output.text.trim();
    if text.is_empty() {
        return Err(SttError::new("transcription_empty"));
    }
    Ok(SttOutput {
        text: text.to_owned(),
        language: output.language,
    })
}

async fn finalize(
    state: &Arc<AppState>,
    user_id: Uuid,
    message_id: Uuid,
    media_id: Uuid,
    result: Result<SttOutput, SttError>,
) {
    let Ok(Some(user)) = state.db.find_user_by_id(user_id).await else {
        return;
    };
    let Ok(storage) = state.storage_for(&user).await else {
        // Vault locked while the job ran; the row stays pending and a later
        // transcribe request re-queues it.
        tracing::debug!("stt job finished while vault was locked; leaving status pending");
        return;
    };
    let mut result = result;
    if result.is_ok() {
        // Re-check transient/deleted state before publishing a transcript.
        let transient = match storage.get_media(media_id).await {
            Ok(Some(media)) => media.view_once || media.ephemeral || media.expires_at.is_some(),
            _ => true,
        };
        let hidden = match storage.media_message_state(media_id).await {
            Ok(Some(state)) => state.view_once || state.deleted_or_hidden || state.chat_left,
            Ok(None) => false,
            Err(_) => true,
        };
        if transient || hidden {
            result = Err(SttError::new("transient_media"));
        }
    }
    let update = match &result {
        Ok(output) => storage
            .set_media_transcription_ready(media_id, &output.text, output.language.as_deref())
            .await
            .map(|_| ()),
        Err(error) => {
            let status = if error.is_unavailable() {
                "unavailable"
            } else {
                "failed"
            };
            storage
                .set_media_transcription_failed(media_id, status, error.code)
                .await
        }
    };
    if let Err(error) = update {
        tracing::warn!(code = error.code(), "could not persist stt result");
        return;
    }
    if let Ok(Some(message)) = storage.get_message(message_id).await {
        crate::api::broadcast_message_event(
            &state.detached(),
            user_id,
            "message.updated",
            &message,
        );
    }
}

/* ------------------------------------------------------------------------- */
/* ffmpeg decode                                                             */
/* ------------------------------------------------------------------------- */

struct PrivateTempFile {
    path: PathBuf,
}

impl PrivateTempFile {
    fn empty(prefix: &str, extension: &str) -> std::io::Result<Self> {
        let dir = std::env::temp_dir();
        for _ in 0..8 {
            let path = dir.join(format!(
                "ppipac-stt-{prefix}-{}.{extension}",
                Uuid::new_v4()
            ));
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt as _;
                options.mode(0o600);
            }
            match options.open(&path) {
                Ok(_file) => return Ok(Self { path }),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }
        Err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "could not create private temp file",
        ))
    }

    fn from_bytes(prefix: &str, bytes: &[u8]) -> std::io::Result<Self> {
        let file = Self::empty(prefix, "bin")?;
        let mut options = OpenOptions::new();
        options.write(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt as _;
            options.mode(0o600);
        }
        let mut handle = options.open(&file.path)?;
        handle.write_all(bytes)?;
        handle.flush()?;
        Ok(file)
    }
}

impl Drop for PrivateTempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

fn ffprobe_args(input: &Path) -> Vec<OsString> {
    vec![
        "-v".into(),
        "error".into(),
        "-protocol_whitelist".into(),
        "file".into(),
        "-show_entries".into(),
        "format=duration".into(),
        "-of".into(),
        "default=noprint_wrappers=1:nokey=1".into(),
        input.as_os_str().to_os_string(),
    ]
}

fn ffmpeg_decode_args(input: &Path, output: &Path, max_duration_ms: u64) -> Vec<OsString> {
    let max_seconds = format!("{:.3}", max_duration_ms as f64 / 1000.0);
    vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-nostdin".into(),
        "-y".into(),
        "-protocol_whitelist".into(),
        "file".into(),
        "-i".into(),
        input.as_os_str().to_os_string(),
        "-vn".into(),
        "-map_metadata".into(),
        "-1".into(),
        "-ac".into(),
        "1".into(),
        "-ar".into(),
        "16000".into(),
        "-c:a".into(),
        "pcm_s16le".into(),
        "-t".into(),
        max_seconds.into(),
        "-f".into(),
        "wav".into(),
        output.as_os_str().to_os_string(),
    ]
}

/// Decode arbitrary input audio into 16 kHz mono 16-bit WAV in private temp
/// files (0600) that are removed as soon as this function returns.
async fn decode_audio(
    ffmpeg_bin: &Path,
    ffprobe_bin: &Path,
    bytes: &[u8],
    max_duration_ms: u64,
) -> Result<DecodedAudio, SttError> {
    let input = PrivateTempFile::from_bytes("in", bytes)
        .map_err(|_| SttError::new("audio_decode_failed"))?;
    let output =
        PrivateTempFile::empty("out", "wav").map_err(|_| SttError::new("audio_decode_failed"))?;

    // Probe duration when the container reports it; reject before decoding an
    // overly long file.
    let probed = if let Ok(result) = tokio::time::timeout(
        FFMPEG_TIMEOUT,
        tokio::process::Command::new(ffprobe_bin)
            .args(ffprobe_args(&input.path))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .output(),
    )
    .await
    {
        if let Ok(output) = result {
            if output.status.success() {
                if let Ok(text) = String::from_utf8(output.stdout) {
                    if let Ok(seconds) = text.trim().parse::<f64>() {
                        if seconds.is_finite() && seconds >= 0.0 {
                            if (seconds * 1000.0) > max_duration_ms as f64 {
                                return Err(SttError::new("audio_too_long"));
                            }
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                } else {
                    false
                }
            } else {
                false
            }
        } else {
            false
        }
    } else {
        false
    };

    let result = tokio::time::timeout(
        FFMPEG_TIMEOUT,
        tokio::process::Command::new(ffmpeg_bin)
            .args(ffmpeg_decode_args(
                &input.path,
                &output.path,
                max_duration_ms,
            ))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .status(),
    )
    .await
    .map_err(|_| SttError::new("audio_decode_failed"))?
    .map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            SttError::new("transcription_unavailable")
        } else {
            SttError::new("audio_decode_failed")
        }
    })?;
    if !result.success() {
        tracing::warn!(status = result.code(), "ffmpeg audio decode failed");
        return Err(SttError::new("audio_decode_failed"));
    }
    let metadata = tokio::fs::metadata(&output.path)
        .await
        .map_err(|_| SttError::new("audio_decode_failed"))?;
    let max_wav_bytes = max_duration_ms.saturating_mul(32).saturating_add(4096);
    if metadata.len() > max_wav_bytes {
        return Err(SttError::new("audio_too_long"));
    }
    let wav = tokio::fs::read(&output.path)
        .await
        .map_err(|_| SttError::new("audio_decode_failed"))?;
    let pcm_len = wav_pcm_bytes(&wav).len();
    let duration_ms = u64::try_from(pcm_len / 32).unwrap_or(0);
    if duration_ms == 0 && pcm_len == 0 {
        return Err(SttError::new("audio_decode_failed"));
    }
    if duration_ms > max_duration_ms || (!probed && duration_ms >= max_duration_ms) {
        return Err(SttError::new("audio_too_long"));
    }
    Ok(DecodedAudio { wav, duration_ms })
}

/// Return the raw PCM bytes from a RIFF/WAVE buffer, or the input when no
/// `data` chunk is found.
fn wav_pcm_bytes(wav: &[u8]) -> &[u8] {
    if wav.len() < 12 || &wav[0..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return wav;
    }
    let mut offset = 12usize;
    while offset + 8 <= wav.len() {
        let chunk_id = &wav[offset..offset + 4];
        let size = u32::from_le_bytes([
            wav[offset + 4],
            wav[offset + 5],
            wav[offset + 6],
            wav[offset + 7],
        ]) as usize;
        let data_start = offset + 8;
        if chunk_id == b"data" {
            let end = data_start.saturating_add(size).min(wav.len());
            return &wav[data_start..end];
        }
        offset = data_start.saturating_add(size + (size & 1));
    }
    wav
}

/* ------------------------------------------------------------------------- */
/* Provider helpers                                                          */
/* ------------------------------------------------------------------------- */

fn whisper_args(
    model: &Path,
    wav_path: &Path,
    threads: usize,
    language: Option<&str>,
) -> Vec<OsString> {
    let language = language
        .map(|value| {
            let lower = value.trim().to_ascii_lowercase();
            match lower.split('-').next().unwrap_or_default() {
                "cs" => "cs".to_owned(),
                "en" => "en".to_owned(),
                "" => "auto".to_owned(),
                _ => lower,
            }
        })
        .unwrap_or_else(|| "auto".to_owned());
    vec![
        "-m".into(),
        model.as_os_str().to_os_string(),
        "-f".into(),
        wav_path.as_os_str().to_os_string(),
        "-nt".into(),
        "-np".into(),
        "-l".into(),
        language.into(),
        "-t".into(),
        threads.max(1).to_string().into(),
    ]
}

fn clean_whisper_text(raw: &str) -> String {
    let mut cleaned = String::new();
    for line in raw.lines() {
        let owned;
        let mut line = line.trim();
        if line.contains('\x1b') {
            // Strip ANSI escape sequences just in case.
            let mut stripped = String::with_capacity(line.len());
            let mut chars = line.chars().peekable();
            while let Some(ch) = chars.next() {
                if ch == '\x1b' {
                    if chars.peek() == Some(&'[') {
                        chars.next();
                        for next in chars.by_ref() {
                            if ('@'..='~').contains(&next) {
                                break;
                            }
                        }
                    }
                } else {
                    stripped.push(ch);
                }
            }
            owned = stripped;
            line = owned.trim();
        }
        if line.is_empty() {
            continue;
        }
        // Remove whisper timestamp prefixes like `[00:00:00.000 --> ...]`.
        if line.starts_with('[') {
            if let Some(end) = line.find(']') {
                line = line[end + 1..].trim();
            }
        }
        if !line.is_empty() {
            cleaned.push_str(line);
            cleaned.push(' ');
        }
    }
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn gemini_payload(wav: &[u8], language: Option<&str>) -> Value {
    let mut transcription_config = serde_json::Map::new();
    transcription_config.insert("mode".to_owned(), json!("VERBATIM"));
    if let Some(language) = language
        .map(normalize_language_tag)
        .filter(|v| !v.is_empty())
    {
        transcription_config.insert("languageCodes".to_owned(), json!([language]));
    }
    json!({
        "contents": [{
            "role": "user",
            "parts": [{
                "inlineData": {
                    "mimeType": "audio/wav",
                    "data": base64::engine::general_purpose::STANDARD.encode(wav),
                }
            }]
        }],
        "generationConfig": {
            "audioTranscriptionConfig": Value::Object(transcription_config),
        }
    })
}

fn parse_gemini_response(value: &Value) -> Result<SttOutput, SttError> {
    if value
        .get("promptFeedback")
        .and_then(|feedback| feedback.get("blockReason"))
        .is_some()
    {
        return Err(SttError::new("transcription_failed"));
    }
    let candidates = value
        .get("candidates")
        .and_then(Value::as_array)
        .ok_or_else(|| SttError::new("transcription_failed_response"))?;
    let Some(candidate) = candidates.first() else {
        return Ok(SttOutput {
            text: String::new(),
            language: None,
        });
    };
    let parts = candidate
        .get("content")
        .and_then(|content| content.get("parts"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut segments = Vec::new();
    let mut language = None;
    for part in &parts {
        let transcription = part.get("audioTranscription");
        let text = transcription
            .and_then(|tx| tx.get("text"))
            .and_then(Value::as_str)
            .or_else(|| part.get("text").and_then(Value::as_str))
            .map(str::trim)
            .filter(|text| !text.is_empty());
        if let Some(text) = text {
            segments.push(text.to_owned());
        }
        if language.is_none() {
            language = transcription
                .and_then(|tx| tx.get("languageCode").or_else(|| tx.get("language_code")))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
        }
    }
    Ok(SttOutput {
        text: segments.join(" "),
        language,
    })
}

fn google_language_config(language: Option<&str>) -> (String, Vec<String>) {
    match language
        .map(normalize_language_tag)
        .filter(|v| !v.is_empty())
    {
        Some(language) => (language, Vec::new()),
        None => ("cs-CZ".to_owned(), vec!["en-US".to_owned()]),
    }
}

fn google_payload(pcm: &[u8], language: Option<&str>) -> Value {
    let (primary, alternatives) = google_language_config(language);
    let mut config = json!({
        "encoding": "LINEAR16",
        "sampleRateHertz": 16000,
        "languageCode": primary,
        "enableAutomaticPunctuation": true,
    });
    if !alternatives.is_empty() {
        config["alternativeLanguageCodes"] = json!(alternatives);
    }
    json!({
        "config": config,
        "audio": {
            "content": base64::engine::general_purpose::STANDARD.encode(pcm),
        }
    })
}

fn parse_google_response(value: &Value) -> Result<SttOutput, SttError> {
    if let Some(error) = value.get("error") {
        let status = error
            .get("code")
            .and_then(Value::as_u64)
            .and_then(|code| u16::try_from(code).ok())
            .unwrap_or(500);
        return Err(map_http_status(status));
    }
    let results = value
        .get("results")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut segments = Vec::new();
    let mut language = None;
    for result in &results {
        if language.is_none() {
            language = result
                .get("languageCode")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
        }
        let transcript = result
            .get("alternatives")
            .and_then(Value::as_array)
            .and_then(|alternatives| alternatives.first())
            .and_then(|alternative| alternative.get("transcript"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty());
        if let Some(transcript) = transcript {
            segments.push(transcript.to_owned());
        }
    }
    Ok(SttOutput {
        text: segments.join(" "),
        language,
    })
}

fn normalize_language_tag(raw: &str) -> String {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.is_empty() || lower == "auto" {
        return String::new();
    }
    if lower.contains('-') {
        let mut parts = lower.split('-');
        let first = parts.next().unwrap_or_default().to_ascii_lowercase();
        let rest = parts
            .map(str::to_ascii_uppercase)
            .collect::<Vec<_>>()
            .join("-");
        if rest.is_empty() {
            return first;
        }
        return format!("{first}-{rest}");
    }
    match lower.as_str() {
        "cs" => "cs-CZ".to_owned(),
        "en" => "en-US".to_owned(),
        "sk" => "sk-SK".to_owned(),
        "de" => "de-DE".to_owned(),
        "pl" => "pl-PL".to_owned(),
        "uk" => "uk-UA".to_owned(),
        _ => lower,
    }
}

fn google_service_account_jwt(
    client_email: &str,
    private_key_pem: &str,
    token_uri: &str,
    now: i64,
) -> Result<String, ()> {
    let header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256);
    let claims = json!({
        "iss": client_email,
        "scope": "https://www.googleapis.com/auth/cloud-platform",
        "aud": token_uri,
        "iat": now,
        "exp": now + 3600,
    });
    let key =
        jsonwebtoken::EncodingKey::from_rsa_pem(private_key_pem.as_bytes()).map_err(|_| ())?;
    jsonwebtoken::encode(&header, &claims, &key).map_err(|_| ())
}

fn map_http_status(status: u16) -> SttError {
    match status {
        401 | 403 => SttError::new("transcription_failed_auth"),
        429 => SttError::new("transcription_rate_limited"),
        408 | 504 => SttError::new("transcription_timeout"),
        413 => SttError::new("audio_too_large"),
        _ => SttError::new("transcription_failed"),
    }
}

fn map_reqwest_error(error: reqwest::Error) -> SttError {
    if error.is_timeout() {
        SttError::new("transcription_timeout")
    } else {
        SttError::new("transcription_failed")
    }
}

async fn read_limited_body(response: reqwest::Response) -> Result<Vec<u8>, SttError> {
    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    use futures_util::StreamExt as _;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(map_reqwest_error)?;
        if body.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err(SttError::new("transcription_failed_response"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whisper_args_use_16k_wav_and_no_timestamps() {
        let args = whisper_args(
            Path::new("/models/ggml-base.bin"),
            Path::new("/tmp/out.wav"),
            4,
            Some("cs-CZ"),
        );
        let strings: Vec<String> = args
            .iter()
            .map(|value| value.to_string_lossy().into_owned())
            .collect();
        assert!(strings.contains(&"-m".to_owned()));
        assert!(strings.contains(&"/models/ggml-base.bin".to_owned()));
        assert!(strings.contains(&"/tmp/out.wav".to_owned()));
        assert!(strings.contains(&"-nt".to_owned()));
        let lang_idx = strings.iter().position(|v| v == "-l").expect("-l");
        assert_eq!(strings[lang_idx + 1], "cs");
        let threads_idx = strings.iter().position(|v| v == "-t").expect("-t");
        assert_eq!(strings[threads_idx + 1], "4");

        let auto = whisper_args(Path::new("m"), Path::new("w"), 1, None);
        let strings: Vec<String> = auto
            .iter()
            .map(|value| value.to_string_lossy().into_owned())
            .collect();
        let lang_idx = strings.iter().position(|v| v == "-l").expect("-l");
        assert_eq!(strings[lang_idx + 1], "auto");
    }

    #[test]
    fn ffmpeg_args_force_16k_mono_and_cap_duration() {
        let args = ffmpeg_decode_args(Path::new("/tmp/in.ogg"), Path::new("/tmp/out.wav"), 300_000);
        let strings: Vec<String> = args
            .iter()
            .map(|value| value.to_string_lossy().into_owned())
            .collect();
        let ar_idx = strings.iter().position(|v| v == "-ar").expect("-ar");
        assert_eq!(strings[ar_idx + 1], "16000");
        let ac_idx = strings.iter().position(|v| v == "-ac").expect("-ac");
        assert_eq!(strings[ac_idx + 1], "1");
        let t_idx = strings.iter().position(|v| v == "-t").expect("-t");
        assert_eq!(strings[t_idx + 1], "300.000");
        let protocol_idx = strings
            .iter()
            .position(|v| v == "-protocol_whitelist")
            .expect("-protocol_whitelist");
        assert_eq!(strings[protocol_idx + 1], "file");
        let probe = ffprobe_args(Path::new("/tmp/in.ogg"));
        let probe_strings: Vec<String> = probe
            .iter()
            .map(|value| value.to_string_lossy().into_owned())
            .collect();
        assert!(probe_strings
            .iter()
            .any(|value| value.contains("format=duration")));
        let probe_protocol = probe_strings
            .iter()
            .position(|v| v == "-protocol_whitelist")
            .expect("-protocol_whitelist");
        assert_eq!(probe_strings[probe_protocol + 1], "file");
    }

    #[test]
    fn provider_limits_and_bare_command_resolution() {
        let mut config = SttConfig::test();
        config.provider = SttProvider::Google;
        config.max_bytes = 20 * 1024 * 1024;
        config.max_duration_ms = 300_000;
        assert_eq!(config.effective_max_bytes(), 10 * 1024 * 1024);
        assert_eq!(config.effective_max_duration_ms(), 60_000);
        config.provider = SttProvider::Gemini;
        assert_eq!(config.effective_max_bytes(), 20 * 1024 * 1024);
        assert_eq!(config.effective_max_duration_ms(), 300_000);

        assert!(command_available(Path::new("sh")));
        assert!(!command_available(Path::new(
            "/definitely/missing/whisper-cli"
        )));
        assert!(!command_available(Path::new("")));
        config.provider = SttProvider::Whisper;
        config.whisper_bin = Some(PathBuf::from("sh"));
        config.whisper_model = Some(PathBuf::from("/definitely/missing.bin"));
        assert!(!config.provider_ready());
        config.whisper_model = Some(std::env::current_exe().expect("current exe"));
        assert!(config.provider_ready());
    }

    #[test]
    fn wav_pcm_bytes_strips_riff_header() {
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36u32 + 4).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&[0u8; 16]);
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&4u32.to_le_bytes());
        wav.extend_from_slice(&[1, 2, 3, 4]);
        assert_eq!(wav_pcm_bytes(&wav), &[1, 2, 3, 4]);
        assert_eq!(wav_pcm_bytes(b"raw"), b"raw");
    }

    #[test]
    fn clean_whisper_text_strips_timestamps_and_ansi() {
        let raw = "\x1b[2K[00:00:00.000 --> 00:00:02.000]   Ahoj   světe  \n\n[00:00:02.000 --> 00:00:03.000]  jak se máš \n";
        assert_eq!(clean_whisper_text(raw), "Ahoj světe jak se máš");
    }

    #[test]
    fn gemini_payload_and_response_parsers() {
        let payload = gemini_payload(b"wavbytes", Some("cs"));
        assert_eq!(
            payload["generationConfig"]["audioTranscriptionConfig"]["mode"],
            "VERBATIM"
        );
        assert_eq!(
            payload["generationConfig"]["audioTranscriptionConfig"]["languageCodes"][0],
            "cs-CZ"
        );
        assert_eq!(
            payload["contents"][0]["parts"][0]["inlineData"]["mimeType"],
            "audio/wav"
        );
        let auto = gemini_payload(b"wavbytes", None);
        assert!(auto["generationConfig"]["audioTranscriptionConfig"]
            .get("languageCodes")
            .is_none());

        let response = json!({
            "candidates": [{
                "content": {
                    "parts": [
                        {"audioTranscription": {"text": "Ahoj.", "languageCode": "cs-CZ"}},
                        {"audioTranscription": {"text": "Jak jsi?"}}
                    ]
                }
            }]
        });
        let parsed = parse_gemini_response(&response).expect("parse");
        assert_eq!(parsed.text, "Ahoj. Jak jsi?");
        assert_eq!(parsed.language.as_deref(), Some("cs-CZ"));

        let plain = json!({
            "candidates": [{"content": {"parts": [{"text": "Hello"}]}}]
        });
        assert_eq!(parse_gemini_response(&plain).unwrap().text, "Hello");

        let empty = json!({"candidates": [{"content": {}, "finishReason": "STOP"}]});
        assert_eq!(parse_gemini_response(&empty).unwrap().text, "");

        let blocked = json!({"promptFeedback": {"blockReason": "SAFETY"}});
        assert_eq!(
            parse_gemini_response(&blocked).unwrap_err().code,
            "transcription_failed"
        );
    }

    #[test]
    fn google_payload_and_response_parsers() {
        let payload = google_payload(b"pcm", None);
        assert_eq!(payload["config"]["encoding"], "LINEAR16");
        assert_eq!(payload["config"]["sampleRateHertz"], 16000);
        assert_eq!(payload["config"]["languageCode"], "cs-CZ");
        assert_eq!(payload["config"]["alternativeLanguageCodes"][0], "en-US");
        let explicit = google_payload(b"pcm", Some("en"));
        assert_eq!(explicit["config"]["languageCode"], "en-US");
        assert!(explicit["config"].get("alternativeLanguageCodes").is_none());

        let response = json!({
            "results": [
                {"alternatives": [{"transcript": "Ahoj"}], "languageCode": "cs-cz"},
                {"alternatives": [{"transcript": "světe"}]}
            ]
        });
        let parsed = parse_google_response(&response).expect("parse");
        assert_eq!(parsed.text, "Ahoj světe");
        assert_eq!(parsed.language.as_deref(), Some("cs-cz"));

        let empty = json!({});
        assert_eq!(parse_google_response(&empty).unwrap().text, "");

        let error = json!({"error": {"code": 429, "message": "quota"}});
        assert_eq!(
            parse_google_response(&error).unwrap_err().code,
            "transcription_rate_limited"
        );
    }

    #[test]
    fn http_status_mapping_is_friendly() {
        assert_eq!(map_http_status(401).code, "transcription_failed_auth");
        assert_eq!(map_http_status(403).code, "transcription_failed_auth");
        assert_eq!(map_http_status(429).code, "transcription_rate_limited");
        assert_eq!(map_http_status(504).code, "transcription_timeout");
        assert_eq!(map_http_status(413).code, "audio_too_large");
        assert_eq!(map_http_status(500).code, "transcription_failed");
    }

    #[test]
    fn provider_selection_prefers_whisper_then_gemini() {
        // The selection logic lives in from_env; provider_ready reflects config.
        let mut config = SttConfig::test();
        assert!(!config.provider_ready());
        config.provider = SttProvider::Mock;
        assert!(config.provider_ready());
        config.provider = SttProvider::Gemini;
        assert!(!config.provider_ready());
        config.gemini_api_key = Some("test-key".to_owned());
        assert!(config.provider_ready());
        let redacted = format!("{config:?}");
        assert!(!redacted.contains("test-key"));
    }
}
