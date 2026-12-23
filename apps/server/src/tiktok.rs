//! Authenticated public TikTok oEmbed proxy for the experimental feed.
//!
//! `GET /api/v1/tiktok/oembed?url=...` validates that the caller supplied an
//! http(s) TikTok video URL on a fixed host allowlist, then asks TikTok's own
//! oEmbed endpoint for the public metadata. The server never connects to any
//! user-supplied host: the upstream base URL is fixed, redirects are disabled,
//! the request has a short timeout, the response body is capped, results are
//! cached for 15 minutes in a bounded map, concurrent identical lookups share
//! one fetch and each user has a simple request budget.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use futures_util::StreamExt;
use reqwest::redirect::Policy;
use serde::{Deserialize, Serialize};
use url::Url;
use uuid::Uuid;

use crate::api::AuthUser;
use crate::error::AppError;
use crate::state::AppState;

const MAX_URL_CHARS: usize = 512;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_BODY_BYTES: usize = 256 * 1024;
const CACHE_TTL: Duration = Duration::from_mins(15);
const CACHE_MAX_ENTRIES: usize = 512;
const RATE_BURST: f64 = 30.0;
const RATE_REFILL_PER_SEC: f64 = 30.0 / 60.0;
const RATE_MAX_KEYS: usize = 1_024;
const USER_AGENT: &str = concat!("ppipac-server/", env!("CARGO_PKG_VERSION"));

const ALLOWED_HOSTS: &[&str] = &[
    "www.tiktok.com",
    "tiktok.com",
    "m.tiktok.com",
    "vm.tiktok.com",
    "vt.tiktok.com",
];
const SHORT_HOSTS: &[&str] = &["vm.tiktok.com", "vt.tiktok.com"];

#[derive(Debug, Deserialize)]
pub struct TiktokOEmbedQuery {
    pub url: Option<String>,
}

/// Public oEmbed response. Optional fields are omitted when TikTok did not
/// return them; `provider_name`/`type` are parsed for validation/logging but
/// are not part of the mobile feed contract.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TiktokOEmbedResponse {
    pub status: String,
    pub url: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
}

/// Internal failure kind kept cloneable so concurrent waiters can share one
/// result (including errors) without cloning `AppError` itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OEmbedFailure {
    InvalidUrl(&'static str),
    Rejected,
    NotFound,
    RateLimited,
    Upstream,
}

impl OEmbedFailure {
    fn into_app_error(self) -> AppError {
        match self {
            Self::InvalidUrl(message) => AppError::bad_request_code("invalid_request", message),
            Self::Rejected => {
                AppError::bad_request_code("invalid_request", "TikTok rejected this video URL.")
            }
            Self::NotFound => AppError::not_found("TikTok video not found."),
            Self::RateLimited => {
                AppError::rate_limited("TikTok is rate limiting requests; try again shortly.")
            }
            Self::Upstream => AppError::bridge_unavailable("TikTok is unavailable right now."),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ValidatedTikTokUrl {
    canonical: String,
    host: String,
    id: String,
}

fn valid_segment(segment: &str, max_len: usize) -> bool {
    !segment.is_empty()
        && segment.len() <= max_len
        && segment
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn validate_tiktok_url(raw: &str) -> Result<ValidatedTikTokUrl, OEmbedFailure> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(OEmbedFailure::InvalidUrl("url is required"));
    }
    if trimmed.chars().count() > MAX_URL_CHARS {
        return Err(OEmbedFailure::InvalidUrl(
            "url must be at most 512 characters",
        ));
    }
    let mut parsed = Url::parse(trimmed)
        .map_err(|_| OEmbedFailure::InvalidUrl("url must be a valid TikTok video URL"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(OEmbedFailure::InvalidUrl("url must use http or https"));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() {
        return Err(OEmbedFailure::InvalidUrl(
            "url must not include credentials or a port",
        ));
    }
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .ok_or(OEmbedFailure::InvalidUrl("url must point to a TikTok host"))?;
    if !ALLOWED_HOSTS.contains(&host.as_str()) {
        return Err(OEmbedFailure::InvalidUrl("url must point to a TikTok host"));
    }

    let path = parsed.path();
    let id = if SHORT_HOSTS.contains(&host.as_str()) {
        let stripped = path.trim_end_matches('/');
        let stripped = stripped
            .strip_prefix('/')
            .ok_or(OEmbedFailure::InvalidUrl("url must be a TikTok video link"))?;
        if stripped.is_empty() || stripped.len() > 256 {
            return Err(OEmbedFailure::InvalidUrl("url must be a TikTok video link"));
        }
        let segments: Vec<&str> = stripped.split('/').collect();
        if segments.len() > 3 || segments.iter().any(|segment| !valid_segment(segment, 128)) {
            return Err(OEmbedFailure::InvalidUrl("url must be a TikTok short link"));
        }
        segments.last().copied().unwrap_or_default().to_owned()
    } else {
        let stripped = path.trim_end_matches('/');
        let mut segments = stripped.split('/');
        if segments.next() != Some("") {
            return Err(OEmbedFailure::InvalidUrl("url must be a TikTok video link"));
        }
        let user_segment = segments
            .next()
            .ok_or(OEmbedFailure::InvalidUrl("url must be a TikTok video link"))?;
        let kind = segments
            .next()
            .ok_or(OEmbedFailure::InvalidUrl("url must be a TikTok video link"))?;
        let video_id = segments
            .next()
            .ok_or(OEmbedFailure::InvalidUrl("url must be a TikTok video link"))?;
        if segments.next().is_some() {
            return Err(OEmbedFailure::InvalidUrl("url must be a TikTok video link"));
        }
        let username = user_segment
            .strip_prefix('@')
            .ok_or(OEmbedFailure::InvalidUrl("url must be a TikTok video link"))?;
        if username.is_empty()
            || username.len() > 64
            || !username
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
        {
            return Err(OEmbedFailure::InvalidUrl("url must be a TikTok video link"));
        }
        if kind != "video" || !valid_segment(video_id, 64) {
            return Err(OEmbedFailure::InvalidUrl("url must be a TikTok video link"));
        }
        video_id.to_owned()
    };
    parsed.set_fragment(None);
    Ok(ValidatedTikTokUrl {
        canonical: parsed.to_string(),
        host,
        id,
    })
}

#[derive(Debug, Deserialize)]
struct UpstreamOEmbed {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    author_name: Option<String>,
    #[serde(default)]
    author_url: Option<String>,
    #[serde(default)]
    thumbnail_url: Option<String>,
    #[serde(default)]
    html: Option<String>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default, rename = "provider_name")]
    _provider_name: Option<String>,
    #[serde(default, rename = "type")]
    _kind: Option<String>,
}

fn clean_field(value: Option<String>) -> Option<String> {
    value
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn http_client() -> Result<reqwest::Client, OEmbedFailure> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(Policy::none())
                .no_proxy()
                .timeout(REQUEST_TIMEOUT)
                .connect_timeout(CONNECT_TIMEOUT)
                .user_agent(USER_AGENT)
                .build()
                .map_err(|error| error.to_string())
        })
        .clone()
        .map_err(|_| OEmbedFailure::Upstream)
}

async fn fetch_oembed_with_timeout(
    base_url: &str,
    canonical_url: &str,
    timeout: Duration,
) -> Result<TiktokOEmbedResponse, OEmbedFailure> {
    let mut target = Url::parse(base_url).map_err(|_| OEmbedFailure::Upstream)?;
    if !matches!(target.scheme(), "http" | "https") {
        return Err(OEmbedFailure::Upstream);
    }
    target.query_pairs_mut().append_pair("url", canonical_url);
    let client = http_client()?;
    let response = tokio::time::timeout(
        timeout,
        client
            .get(target)
            .header(reqwest::header::ACCEPT, "application/json")
            .timeout(timeout)
            .send(),
    )
    .await
    .map_err(|_| OEmbedFailure::Upstream)?
    .map_err(|_| OEmbedFailure::Upstream)?;

    match response.status().as_u16() {
        200 => {}
        400 => return Err(OEmbedFailure::Rejected),
        404 => return Err(OEmbedFailure::NotFound),
        429 => return Err(OEmbedFailure::RateLimited),
        _ => return Err(OEmbedFailure::Upstream),
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_BODY_BYTES as u64)
    {
        return Err(OEmbedFailure::Upstream);
    }
    let mut stream = response.bytes_stream();
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| OEmbedFailure::Upstream)?;
        if body.len().saturating_add(chunk.len()) > MAX_BODY_BYTES {
            return Err(OEmbedFailure::Upstream);
        }
        body.extend_from_slice(&chunk);
    }
    let upstream: UpstreamOEmbed =
        serde_json::from_slice(&body).map_err(|_| OEmbedFailure::Upstream)?;
    let title = clean_field(upstream.title).ok_or(OEmbedFailure::Upstream)?;
    Ok(TiktokOEmbedResponse {
        status: "ok".to_owned(),
        url: canonical_url.to_owned(),
        title,
        author_name: clean_field(upstream.author_name),
        author_url: clean_field(upstream.author_url),
        thumbnail_url: clean_field(upstream.thumbnail_url),
        width: upstream.width,
        height: upstream.height,
        html: clean_field(upstream.html),
    })
}

/* ------------------------------------------------------------------------- */
/* Bounded cache, in-flight coalescing and per-user rate limiting            */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Default)]
struct OEmbedCache {
    entries: HashMap<String, (Instant, TiktokOEmbedResponse)>,
}

impl OEmbedCache {
    fn get(&mut self, key: &str) -> Option<TiktokOEmbedResponse> {
        let now = Instant::now();
        self.entries
            .retain(|_, (at, _)| now.duration_since(*at) < CACHE_TTL);
        self.entries.get(key).map(|(_, value)| value.clone())
    }

    fn put(&mut self, key: String, value: TiktokOEmbedResponse) {
        let now = Instant::now();
        self.entries
            .retain(|_, (at, _)| now.duration_since(*at) < CACHE_TTL);
        if !self.entries.contains_key(&key) && self.entries.len() >= CACHE_MAX_ENTRIES {
            if let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(key, _)| key.clone())
            {
                self.entries.remove(&oldest);
            }
        }
        self.entries.insert(key, (now, value));
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.len()
    }
}

fn global_cache() -> &'static Mutex<OEmbedCache> {
    static CACHE: OnceLock<Mutex<OEmbedCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(OEmbedCache::default()))
}

fn cache_get(key: &str) -> Option<TiktokOEmbedResponse> {
    global_cache().lock().map_or_else(
        |poisoned| poisoned.into_inner().get(key),
        |mut cache| cache.get(key),
    )
}

fn cache_put(key: String, value: TiktokOEmbedResponse) {
    match global_cache().lock() {
        Ok(mut cache) => cache.put(key, value),
        Err(poisoned) => poisoned.into_inner().put(key, value),
    }
}

type SharedResult = Result<TiktokOEmbedResponse, OEmbedFailure>;

fn global_inflight(
) -> &'static Mutex<HashMap<String, tokio::sync::watch::Receiver<Option<SharedResult>>>> {
    static INFLIGHT: OnceLock<
        Mutex<HashMap<String, tokio::sync::watch::Receiver<Option<SharedResult>>>>,
    > = OnceLock::new();
    INFLIGHT.get_or_init(|| Mutex::new(HashMap::new()))
}

struct InFlightGuard {
    key: String,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        let map = global_inflight();
        let mut guard = match map.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        guard.remove(&self.key);
    }
}

/// Fetch one URL, sharing a single in-flight request between concurrent
/// callers with the same validated URL. A successful result is cached before
/// waiters are notified.
async fn fetch_coalesced(base_url: &str, key: &str) -> SharedResult {
    let (leader_tx, waiting) = {
        let map = global_inflight();
        let mut guard = match map.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        if let Some(receiver) = guard.get(key) {
            (None, Some(receiver.clone()))
        } else {
            let (sender, receiver) = tokio::sync::watch::channel(None);
            guard.insert(key.to_owned(), receiver);
            (Some(sender), None)
        }
    };

    if let Some(mut receiver) = waiting {
        loop {
            let value = receiver.borrow_and_update().clone();
            if let Some(value) = value {
                return value;
            }
            if receiver.changed().await.is_err() {
                return Err(OEmbedFailure::Upstream);
            }
        }
    }

    let sender = leader_tx.expect("leader owns the in-flight sender");
    let _guard = InFlightGuard {
        key: key.to_owned(),
    };
    let result = fetch_oembed_with_timeout(base_url, key, REQUEST_TIMEOUT).await;
    if let Ok(value) = &result {
        cache_put(key.to_owned(), value.clone());
    }
    let _ = sender.send(Some(result.clone()));
    result
}

#[derive(Debug)]
struct RateBucket {
    tokens: f64,
    last_refill: Instant,
}

#[derive(Debug)]
struct UserRateLimiter {
    buckets: HashMap<Uuid, RateBucket>,
}

impl UserRateLimiter {
    fn new() -> Self {
        Self {
            buckets: HashMap::new(),
        }
    }

    fn allow(&mut self, user_id: Uuid, now: Instant) -> bool {
        self.buckets.retain(|_, bucket| {
            now.saturating_duration_since(bucket.last_refill) < Duration::from_mins(10)
        });
        if !self.buckets.contains_key(&user_id) && self.buckets.len() >= RATE_MAX_KEYS {
            if let Some(oldest) = self
                .buckets
                .iter()
                .min_by_key(|(_, bucket)| bucket.last_refill)
                .map(|(user_id, _)| *user_id)
            {
                self.buckets.remove(&oldest);
            }
        }
        let bucket = self.buckets.entry(user_id).or_insert(RateBucket {
            tokens: RATE_BURST,
            last_refill: now,
        });
        let elapsed = now
            .saturating_duration_since(bucket.last_refill)
            .as_secs_f64();
        bucket.tokens = (bucket.tokens + elapsed * RATE_REFILL_PER_SEC).min(RATE_BURST);
        bucket.last_refill = now;
        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

fn global_limiter() -> &'static Mutex<UserRateLimiter> {
    static LIMITER: OnceLock<Mutex<UserRateLimiter>> = OnceLock::new();
    LIMITER.get_or_init(|| Mutex::new(UserRateLimiter::new()))
}

fn allow_user(user_id: Uuid) -> bool {
    let now = Instant::now();
    match global_limiter().lock() {
        Ok(mut limiter) => limiter.allow(user_id, now),
        Err(poisoned) => poisoned.into_inner().allow(user_id, now),
    }
}

/// `GET /api/v1/tiktok/oembed?url=...`
pub async fn tiktok_oembed(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<TiktokOEmbedQuery>,
) -> Result<axum::Json<TiktokOEmbedResponse>, AppError> {
    let validated = validate_tiktok_url(query.url.as_deref().unwrap_or(""))
        .map_err(|failure| failure.into_app_error())?;
    let key = validated.canonical.clone();
    if let Some(cached) = cache_get(&key) {
        return Ok(axum::Json(cached));
    }
    if !allow_user(session.user.id) {
        return Err(AppError::rate_limited(
            "TikTok lookups are rate limited; try again shortly.",
        ));
    }
    tracing::debug!(host = %validated.host, id = %validated.id, "tiktok oembed lookup");
    let result = fetch_coalesced(&state.config.tiktok_oembed_url, &key)
        .await
        .map_err(OEmbedFailure::into_app_error)?;
    Ok(axum::Json(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;
    use axum::{Json, Router};
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn validates_tiktok_urls_and_rejects_other_hosts_and_paths() {
        let full =
            validate_tiktok_url("https://www.tiktok.com/@alice/video/1234567890123?is_from=1")
                .expect("full");
        assert_eq!(full.host, "www.tiktok.com");
        assert_eq!(full.id, "1234567890123");
        assert!(validate_tiktok_url("https://tiktok.com/@a.b_c-d/video/42/").is_ok());
        assert!(validate_tiktok_url("http://m.tiktok.com/@alice/video/42").is_ok());
        let short = validate_tiktok_url("https://vm.tiktok.com/ZM8abc123/").expect("short");
        assert_eq!(short.host, "vm.tiktok.com");
        assert_eq!(short.id, "ZM8abc123");
        assert!(validate_tiktok_url("https://vt.tiktok.com/ZS123abc").is_ok());

        for bad in [
            "",
            "   ",
            "ftp://www.tiktok.com/@alice/video/42",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://evil.com/@alice/video/42",
            "https://www.tiktok.com.evil.com/@alice/video/42",
            "https://sub.www.tiktok.com/@alice/video/42",
            "https://www.tiktok.com@evil.com/@alice/video/42",
            "https://user:pass@www.tiktok.com/@alice/video/42",
            "https://www.tiktok.com:8443/@alice/video/42",
            "https://www.tiktok.com/@alice/photo/42",
            "https://www.tiktok.com/@alice/video/",
            "https://www.tiktok.com/@/video/42",
            "https://www.tiktok.com/@alice/video/42/extra",
            "https://www.tiktok.com/user/alice",
            "https://vm.tiktok.com/",
        ] {
            assert!(
                validate_tiktok_url(bad).is_err(),
                "expected rejection for {bad}"
            );
        }
        for bad in [
            format!("https://www.tiktok.com/@alice/video/{}", "1".repeat(65)),
            format!("https://vm.tiktok.com/{}", "a".repeat(300)),
            format!(
                "https://www.tiktok.com/@alice/video/42?x={}",
                "a".repeat(500)
            ),
        ] {
            assert!(
                validate_tiktok_url(&bad).is_err(),
                "expected rejection for {bad}"
            );
        }
        // Fragments are ignored rather than treated as part of the video id.
        let with_fragment =
            validate_tiktok_url("https://www.tiktok.com/@alice/video/42#frag").expect("fragment");
        assert_eq!(
            with_fragment.canonical,
            "https://www.tiktok.com/@alice/video/42"
        );
        assert_eq!(
            validate_tiktok_url("ftp://www.tiktok.com/@a/video/1").unwrap_err(),
            OEmbedFailure::InvalidUrl("url must use http or https")
        );
        assert_eq!(
            validate_tiktok_url("https://evil.com/x").unwrap_err(),
            OEmbedFailure::InvalidUrl("url must point to a TikTok host")
        );
    }

    #[test]
    fn cache_is_bounded_and_evicts_oldest() {
        let mut cache = OEmbedCache::default();
        let response = |index: usize| TiktokOEmbedResponse {
            status: "ok".to_owned(),
            url: format!("https://www.tiktok.com/@u/video/{index}"),
            title: format!("t{index}"),
            author_name: None,
            author_url: None,
            thumbnail_url: None,
            width: None,
            height: None,
            html: None,
        };
        for index in 0..(CACHE_MAX_ENTRIES + 3) {
            cache.put(format!("k{index}"), response(index));
        }
        assert_eq!(cache.len(), CACHE_MAX_ENTRIES);
        assert!(cache.get("k0").is_none());
        assert!(cache.get(&format!("k{}", CACHE_MAX_ENTRIES + 2)).is_some());
    }

    #[test]
    fn rate_limiter_enforces_burst_and_refills() {
        let mut limiter = UserRateLimiter::new();
        let user = Uuid::new_v4();
        let start = Instant::now();
        for index in 0..30 {
            assert!(
                limiter.allow(user, start + Duration::from_millis(index)),
                "{index}"
            );
        }
        assert!(!limiter.allow(user, start + Duration::from_secs(1)));
        assert!(limiter.allow(
            user,
            start + Duration::from_secs(2) + Duration::from_millis(10)
        ));
    }

    async fn spawn_mock_oembed(
        handler: impl Fn(Option<String>, usize) -> (u16, String) + Send + Sync + Clone + 'static,
    ) -> (String, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let route_calls = Arc::clone(&calls);
        let route = Router::new().route(
            "/oembed",
            get(move |Query(query): Query<HashMap<String, String>>| {
                let calls = Arc::clone(&route_calls);
                let handler = handler.clone();
                async move {
                    let call = calls.fetch_add(1, Ordering::SeqCst);
                    let requested = query.get("url").cloned();
                    if requested
                        .as_deref()
                        .is_some_and(|url| url.contains("/video/777"))
                    {
                        tokio::time::sleep(Duration::from_millis(100)).await;
                    }
                    let (status, body) = handler(requested, call);
                    (
                        axum::http::StatusCode::from_u16(status).expect("status"),
                        [(axum::http::header::CONTENT_TYPE, "application/json")],
                        body,
                    )
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, route).await;
        });
        (format!("http://{addr}/oembed"), calls)
    }

    #[tokio::test]
    async fn fetches_parses_and_maps_upstream_statuses() {
        let (base, calls) = spawn_mock_oembed(|requested, _| {
            let url = requested.unwrap_or_default();
            if url.contains("/video/404") {
                return (404, json!({"error": "missing"}).to_string());
            }
            if url.contains("/video/400") {
                return (400, json!({"error": "bad"}).to_string());
            }
            if url.contains("/video/429") {
                return (429, json!({"error": "slow"}).to_string());
            }
            if url.contains("/video/500") {
                return (500, json!({"error": "down"}).to_string());
            }
            (
                200,
                json!({
                    "title": "A clip",
                    "author_name": "Alice",
                    "author_url": "https://www.tiktok.com/@alice",
                    "thumbnail_url": "https://cdn.example/t.jpg",
                    "html": "<blockquote>clip</blockquote>",
                    "width": 325,
                    "height": 578,
                    "provider_name": "TikTok",
                    "type": "video"
                })
                .to_string(),
            )
        })
        .await;
        let url = "https://www.tiktok.com/@alice/video/42";
        let response = fetch_oembed_with_timeout(&base, url, Duration::from_secs(2))
            .await
            .expect("ok");
        assert_eq!(response.status, "ok");
        assert_eq!(response.url, url);
        assert_eq!(response.title, "A clip");
        assert_eq!(response.author_name.as_deref(), Some("Alice"));
        assert_eq!(response.width, Some(325));
        assert_eq!(response.height, Some(578));
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        let missing = "https://www.tiktok.com/@alice/video/404";
        assert_eq!(
            fetch_oembed_with_timeout(&base, missing, Duration::from_secs(2)).await,
            Err(OEmbedFailure::NotFound)
        );
        assert_eq!(
            fetch_oembed_with_timeout(
                &base,
                "https://www.tiktok.com/@alice/video/400",
                Duration::from_secs(2)
            )
            .await,
            Err(OEmbedFailure::Rejected)
        );
        assert_eq!(
            fetch_oembed_with_timeout(
                &base,
                "https://www.tiktok.com/@alice/video/429",
                Duration::from_secs(2)
            )
            .await,
            Err(OEmbedFailure::RateLimited)
        );
        assert_eq!(
            fetch_oembed_with_timeout(
                &base,
                "https://www.tiktok.com/@alice/video/500",
                Duration::from_secs(2)
            )
            .await,
            Err(OEmbedFailure::Upstream)
        );
    }

    #[tokio::test]
    async fn rejects_huge_bodies_and_timeouts() {
        let (huge_base, _) = spawn_mock_oembed(|_, _| {
            (
                200,
                format!("{{\"title\":\"{}\"}}", "x".repeat(MAX_BODY_BYTES)),
            )
        })
        .await;
        assert_eq!(
            fetch_oembed_with_timeout(
                &huge_base,
                "https://www.tiktok.com/@alice/video/1",
                Duration::from_secs(2)
            )
            .await,
            Err(OEmbedFailure::Upstream)
        );

        let slow_route = Router::new().route(
            "/oembed",
            get(|| async {
                tokio::time::sleep(Duration::from_millis(300)).await;
                Json(json!({"title": "late"}))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, slow_route).await;
        });
        assert_eq!(
            fetch_oembed_with_timeout(
                &format!("http://{addr}/oembed"),
                "https://www.tiktok.com/@alice/video/2",
                Duration::from_millis(50)
            )
            .await,
            Err(OEmbedFailure::Upstream)
        );
    }

    #[tokio::test]
    async fn coalesces_concurrent_fetches_and_caches_success() {
        let (base, calls) = spawn_mock_oembed(|_, _| {
            (200, json!({"title": "Coalesced", "width": 100}).to_string())
        })
        .await;
        let url = "https://www.tiktok.com/@alice/video/777";
        let (first, second) =
            tokio::join!(fetch_coalesced(&base, url), fetch_coalesced(&base, url),);
        assert_eq!(first, second);
        assert_eq!(first.expect("first").title, "Coalesced");
        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "concurrent identical requests share one upstream fetch"
        );
        let cached = cache_get(url).expect("cached");
        assert_eq!(cached.title, "Coalesced");

        // A different URL is a fresh fetch and gets its own cached result.
        let key = "https://www.tiktok.com/@alice/video/888";
        let result = fetch_coalesced(&base, key).await.expect("second");
        assert_eq!(result.title, "Coalesced");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        let cached = cache_get(key).expect("cached second");
        assert_eq!(cached, result);
    }
}
