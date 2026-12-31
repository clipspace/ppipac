//! Proxy Instagram feed/reel/story media through ppipac.
//!
//! Instagram's signed Meta CDN URLs are sometimes unreachable from mobile
//! carriers (DNS/UnknownHostException) and expire while a client still holds a
//! cached feed payload. This module exposes a stable, authenticated streaming
//! URL on ppipac that resolves and fetches the CDN server-side, forwards byte
//! ranges for `ExoPlayer`, and refreshes an expired signed URL through the
//! bridge's `instagram/media?shortcode=` lookup when available.

use std::collections::HashMap;
use std::net::IpAddr;
use std::pin::Pin;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::header::{
    ACCEPT_RANGES, AUTHORIZATION, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE,
    CONTENT_TYPE, RANGE,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use bytes::Bytes;
use futures_util::{Stream, StreamExt};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::bridge::{
    InstagramFeedItem, InstagramFeedMedia, InstagramFeedPage, InstagramMediaResponse,
    InstagramPostMedia, InstagramReelItem, InstagramReelsPage, InstagramStoriesResponse,
    InstagramStoryItem,
};
use crate::error::AppError;
use crate::models::Source;
use crate::state::AppState;

const MEDIA_STREAM_PATH: &str = "/api/v1/instagram/media/stream";
const MEDIA_TOKEN_TTL_MS: i64 = 24 * 60 * 60 * 1_000;
const MEDIA_TOKEN_DOMAIN: &[u8] = b"ppipac-instagram-media-v1";
const MAX_MEDIA_URL_LENGTH: usize = 4_096;
const MAX_MEDIA_REDIRECTS: u8 = 3;
const MAX_MEDIA_BYTES: u64 = 512 * 1024 * 1024;
const MEDIA_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MEDIA_READ_TIMEOUT: Duration = Duration::from_secs(20);
const REFRESH_CACHE_TTL: Duration = Duration::from_mins(10);
const REFRESH_CACHE_CAPACITY: usize = 256;
const MEDIA_CACHE_CONTROL: &str = "private, max-age=3600, no-transform";
const SHORTCODE_ALPHABET: &[u8] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/* ------------------------------------------------------------------------- */
/* URL allowlist / SSRF guard                                                */
/* ------------------------------------------------------------------------- */

fn media_host_allowlisted(host: &str) -> bool {
    const DOMAINS: [&str; 3] = ["cdninstagram.com", "fbcdn.net", "fbsbx.com"];
    DOMAINS.iter().any(|domain| {
        host == *domain
            || host
                .strip_suffix(domain)
                .is_some_and(|prefix| prefix.ends_with('.'))
    })
}

fn media_local_test_host(host: &str) -> bool {
    host == "localhost" || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// Whether an Instagram media URL is safe to fetch. Production requires HTTPS
/// on a Meta CDN host with no embedded credentials; test mode additionally
/// permits loopback HTTP mocks. Private/loopback literals and DNS resolution
/// are checked separately in [`instagram_media_url_safe`].
pub(super) fn instagram_media_url_allowed(raw: &str, allow_private: bool) -> bool {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > MAX_MEDIA_URL_LENGTH {
        return false;
    }
    let Ok(url) = reqwest::Url::parse(raw) else {
        return false;
    };
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if media_local_test_host(&host) {
        return allow_private && matches!(url.scheme(), "http" | "https");
    }
    if url.scheme() != "https" {
        return false;
    }
    if url.port().is_some() && url.port() != Some(443) {
        return false;
    }
    media_host_allowlisted(&host)
}

async fn instagram_media_url_safe(url: &reqwest::Url, allow_private: bool) -> bool {
    if !instagram_media_url_allowed(url.as_str(), allow_private) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.');
    if allow_private && media_local_test_host(host) {
        return true;
    }
    if host.parse::<IpAddr>().is_ok() {
        return false;
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let lookup = tokio::time::timeout(
        Duration::from_secs(3),
        tokio::net::lookup_host((host, port)),
    )
    .await;
    let Ok(Ok(addrs)) = lookup else {
        return false;
    };
    let mut any = false;
    for addr in addrs {
        any = true;
        if super::avatar_ip_forbidden(addr.ip()) {
            return false;
        }
    }
    any
}

/* ------------------------------------------------------------------------- */
/* Shortcode derivation and signed stream tokens                             */
/* ------------------------------------------------------------------------- */

/// Encode a decimal Instagram media pk into its URL shortcode (base64url-like
/// alphabet over the decimal integer). Returns `None` for malformed or
/// implausibly short pks (fixture ids) that cannot be valid shortcodes.
pub(super) fn instagram_shortcode_from_pk(pk: &str) -> Option<String> {
    let pk = pk.trim();
    if pk.is_empty() || pk.len() > 30 || !pk.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let mut digits: Vec<u8> = pk.bytes().map(|byte| byte - b'0').collect();
    while digits.first() == Some(&0) {
        digits.remove(0);
    }
    if digits.is_empty() {
        return None;
    }
    let mut reversed = Vec::new();
    while !digits.is_empty() {
        let mut remainder = 0_u32;
        let mut quotient = Vec::new();
        for digit in digits {
            let current = remainder * 10 + u32::from(digit);
            let next = current / 64;
            remainder = current % 64;
            if !quotient.is_empty() || next != 0 {
                quotient.push(u8::try_from(next).unwrap_or(0));
            }
        }
        reversed.push(SHORTCODE_ALPHABET[usize::try_from(remainder).unwrap_or(0)] as char);
        digits = quotient;
    }
    reversed.reverse();
    let shortcode: String = reversed.into_iter().collect();
    super::is_instagram_shortcode(&shortcode).then_some(shortcode)
}

/// Derive a shortcode from a media id: a numeric pk, a full `pk_authorid` id,
/// or an already-formed shortcode.
pub(super) fn instagram_shortcode_from_media_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return None;
    }
    if trimmed.contains('_') {
        return instagram_shortcode_from_pk(trimmed.split('_').next().unwrap_or(""));
    }
    if trimmed.bytes().all(|byte| byte.is_ascii_digit()) {
        return instagram_shortcode_from_pk(trimmed);
    }
    super::is_instagram_shortcode(trimmed).then(|| trimmed.to_owned())
}

pub(super) fn media_resource_key(
    shortcode: Option<&str>,
    media_id: Option<&str>,
    url: Option<&str>,
) -> String {
    if let Some(shortcode) = shortcode.map(str::trim).filter(|value| !value.is_empty()) {
        format!("s:{shortcode}")
    } else if let Some(media_id) = media_id.map(str::trim).filter(|value| !value.is_empty()) {
        format!("m:{media_id}")
    } else {
        format!("u:{}", url.unwrap_or("").trim())
    }
}

pub(super) fn instagram_media_signature(
    secret: &str,
    user_id: Uuid,
    account_id: Uuid,
    resource: &str,
    expires_at_ms: i64,
) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes())
        .expect("HMAC accepts a key of any length");
    mac.update(MEDIA_TOKEN_DOMAIN);
    mac.update(user_id.as_bytes());
    mac.update(account_id.as_bytes());
    mac.update(
        &u32::try_from(resource.len())
            .unwrap_or(u32::MAX)
            .to_be_bytes(),
    );
    mac.update(resource.as_bytes());
    mac.update(&expires_at_ms.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let mut signature = String::with_capacity(32);
    for byte in &digest[..16] {
        use std::fmt::Write as _;
        let _ = write!(signature, "{byte:02x}");
    }
    signature
}

pub(super) fn instagram_media_token(
    secret: &str,
    user_id: Uuid,
    account_id: Uuid,
    resource: &str,
    expires_at_ms: i64,
) -> String {
    let signature = instagram_media_signature(secret, user_id, account_id, resource, expires_at_ms);
    format!("{expires_at_ms:x}.{signature}")
}

struct StreamUrlBuilder<'a> {
    state: &'a AppState,
    user_id: Uuid,
    account_id: Uuid,
    expires_at_ms: i64,
    allow_private: bool,
}

impl StreamUrlBuilder<'_> {
    fn stream_url(
        &self,
        upstream_url: &str,
        shortcode: Option<&str>,
        media_id: Option<&str>,
        index: Option<u32>,
    ) -> Option<String> {
        let upstream_url = upstream_url.trim();
        if upstream_url.is_empty() || !instagram_media_url_allowed(upstream_url, self.allow_private)
        {
            return None;
        }
        let resource = media_resource_key(shortcode, media_id, Some(upstream_url));
        let token = instagram_media_token(
            &self.state.config.bridge_token,
            self.user_id,
            self.account_id,
            &resource,
            self.expires_at_ms,
        );
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        query.append_pair("account_id", &self.account_id.to_string());
        query.append_pair("user_id", &self.user_id.to_string());
        if let Some(shortcode) = shortcode.filter(|value| !value.trim().is_empty()) {
            query.append_pair("shortcode", shortcode.trim());
        }
        if let Some(media_id) = media_id.filter(|value| !value.trim().is_empty()) {
            query.append_pair("media_id", media_id.trim());
        }
        if let Some(index) = index {
            query.append_pair("index", &index.to_string());
        }
        query.append_pair("url", upstream_url);
        query.append_pair("token", &token);
        let base = self.state.config.public_url.trim_end_matches('/');
        let mut url = String::with_capacity(base.len() + MEDIA_STREAM_PATH.len() + 512);
        url.push_str(base);
        url.push_str(MEDIA_STREAM_PATH);
        url.push('?');
        url.push_str(&query.finish());
        Some(url)
    }
}

fn instagram_permalink(shortcode: &str, reel: bool) -> String {
    let segment = if reel { "reel" } else { "p" };
    format!("https://www.instagram.com/{segment}/{shortcode}/")
}

/* ------------------------------------------------------------------------- */
/* Feed / reels / stories payload enrichment                                 */
/* ------------------------------------------------------------------------- */

pub(super) fn enrich_instagram_feed_page(
    state: &AppState,
    user_id: Uuid,
    account_id: Uuid,
    page: &mut InstagramFeedPage,
) {
    let builder = StreamUrlBuilder {
        state,
        user_id,
        account_id,
        expires_at_ms: crate::models::now_ms() + MEDIA_TOKEN_TTL_MS,
        allow_private: state.config.avatar_allow_private_network,
    };
    for item in &mut page.items {
        enrich_feed_item(&builder, item);
    }
}

fn enrich_feed_item(builder: &StreamUrlBuilder<'_>, item: &mut InstagramFeedItem) {
    let shortcode = item
        .shortcode
        .clone()
        .filter(|value| super::is_instagram_shortcode(value))
        .or_else(|| instagram_shortcode_from_media_id(&item.id));
    let media_id = item
        .media_id
        .clone()
        .or_else(|| (!item.id.trim().is_empty()).then(|| item.id.clone()));
    let stream_url = enrich_feed_media(
        builder,
        &mut item.media,
        shortcode.as_deref(),
        media_id.as_deref(),
    );
    item.shortcode.clone_from(&shortcode);
    item.media_id = media_id;
    if let Some(shortcode) = shortcode.as_deref() {
        item.permalink = Some(instagram_permalink(shortcode, false));
    }
    item.stream_url = stream_url.clone();
    item.media_proxy_url = stream_url;
}

fn enrich_feed_media(
    builder: &StreamUrlBuilder<'_>,
    media: &mut [InstagramFeedMedia],
    shortcode: Option<&str>,
    media_id: Option<&str>,
) -> Option<String> {
    let mut top_video = None;
    let mut top_any = None;
    for (index, entry) in media.iter_mut().enumerate() {
        let target = if entry.kind == "video" {
            entry
                .video_url
                .as_deref()
                .filter(|url| !url.trim().is_empty())
                .unwrap_or(entry.url.as_str())
        } else {
            entry.url.as_str()
        };
        let proxy = builder.stream_url(
            target,
            shortcode,
            media_id,
            Some(u32::try_from(index).unwrap_or(u32::MAX)),
        );
        entry.shortcode = shortcode.map(str::to_owned);
        if entry.media_id.is_none() {
            entry.media_id = (!entry.id.trim().is_empty()).then(|| entry.id.clone());
        }
        if let Some(proxy) = proxy {
            entry.stream_url = Some(proxy.clone());
            entry.media_proxy_url = Some(proxy.clone());
            if top_any.is_none() {
                top_any = Some(proxy.clone());
            }
            if entry.kind == "video" && top_video.is_none() {
                top_video = Some(proxy);
            }
        }
    }
    top_video.or(top_any)
}

pub(super) fn enrich_instagram_reels_page(
    state: &AppState,
    user_id: Uuid,
    account_id: Uuid,
    page: &mut InstagramReelsPage,
) {
    let builder = StreamUrlBuilder {
        state,
        user_id,
        account_id,
        expires_at_ms: crate::models::now_ms() + MEDIA_TOKEN_TTL_MS,
        allow_private: state.config.avatar_allow_private_network,
    };
    for item in &mut page.items {
        enrich_reel_item(&builder, item);
    }
}

pub(super) fn enrich_instagram_media_response(
    state: &AppState,
    user_id: Uuid,
    account_id: Uuid,
    response: &mut InstagramMediaResponse,
) {
    let builder = StreamUrlBuilder {
        state,
        user_id,
        account_id,
        expires_at_ms: crate::models::now_ms() + MEDIA_TOKEN_TTL_MS,
        allow_private: state.config.avatar_allow_private_network,
    };
    for item in &mut response.items {
        enrich_reel_item(&builder, item);
    }
}

fn enrich_reel_item(builder: &StreamUrlBuilder<'_>, item: &mut InstagramReelItem) {
    let shortcode = item
        .shortcode
        .clone()
        .filter(|value| super::is_instagram_shortcode(value))
        .or_else(|| instagram_shortcode_from_media_id(&item.id))
        .or_else(|| {
            item.media_id
                .as_deref()
                .and_then(instagram_shortcode_from_media_id)
        });
    let media_id = item
        .media_id
        .clone()
        .or_else(|| (!item.id.trim().is_empty()).then(|| item.id.clone()));
    let top_target = if item.video_url.trim().is_empty() {
        item.media
            .as_ref()
            .and_then(|media| {
                media
                    .iter()
                    .find(|entry| entry.kind == "video")
                    .or_else(|| media.first())
            })
            .map(|entry| entry.url.as_str())
    } else {
        Some(item.video_url.as_str())
    };
    let stream_url = top_target.and_then(|target| {
        builder.stream_url(target, shortcode.as_deref(), media_id.as_deref(), None)
    });
    if let Some(media) = item.media.as_mut() {
        enrich_post_media(builder, media, shortcode.as_deref(), media_id.as_deref());
    }
    item.shortcode.clone_from(&shortcode);
    item.media_id = media_id;
    if let Some(shortcode) = shortcode.as_deref() {
        item.permalink = Some(instagram_permalink(
            shortcode,
            item.kind.as_deref() != Some("post"),
        ));
    }
    item.stream_url = stream_url.clone();
    item.media_proxy_url = stream_url;
}

fn enrich_post_media(
    builder: &StreamUrlBuilder<'_>,
    media: &mut [InstagramPostMedia],
    shortcode: Option<&str>,
    media_id: Option<&str>,
) {
    for (index, entry) in media.iter_mut().enumerate() {
        let proxy = builder.stream_url(
            &entry.url,
            shortcode,
            media_id,
            Some(u32::try_from(index).unwrap_or(u32::MAX)),
        );
        if let Some(proxy) = proxy {
            entry.stream_url = Some(proxy.clone());
            entry.media_proxy_url = Some(proxy);
        }
    }
}

pub(super) fn enrich_instagram_stories_response(
    state: &AppState,
    user_id: Uuid,
    account_id: Uuid,
    response: &mut InstagramStoriesResponse,
) {
    let builder = StreamUrlBuilder {
        state,
        user_id,
        account_id,
        expires_at_ms: crate::models::now_ms() + MEDIA_TOKEN_TTL_MS,
        allow_private: state.config.avatar_allow_private_network,
    };
    match response {
        InstagramStoriesResponse::Tray(page) => {
            for tray in &mut page.tray {
                enrich_story_items(&builder, &mut tray.items);
            }
        }
        InstagramStoriesResponse::Reel(page) => {
            enrich_story_items(&builder, &mut page.reel.items);
        }
    }
}

fn enrich_story_items(builder: &StreamUrlBuilder<'_>, items: &mut [InstagramStoryItem]) {
    for item in items {
        let proxy = builder.stream_url(&item.url, None, None, None);
        if let Some(proxy) = proxy {
            item.stream_url = Some(proxy.clone());
            item.media_proxy_url = Some(proxy);
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Refresh cache                                                             */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct MediaRefreshKey {
    account_id: Uuid,
    shortcode: String,
    index: Option<u32>,
}

struct CachedMediaUrl {
    url: String,
    expires_at: Instant,
}

static MEDIA_REFRESH_CACHE: OnceLock<Mutex<HashMap<MediaRefreshKey, CachedMediaUrl>>> =
    OnceLock::new();

fn media_refresh_cache() -> &'static Mutex<HashMap<MediaRefreshKey, CachedMediaUrl>> {
    MEDIA_REFRESH_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_get(key: &MediaRefreshKey) -> Option<String> {
    let mut cache = media_refresh_cache().lock().ok()?;
    let now = Instant::now();
    if let Some(entry) = cache.get(key) {
        if entry.expires_at > now {
            return Some(entry.url.clone());
        }
        cache.remove(key);
    }
    None
}

fn cache_put(key: MediaRefreshKey, url: String) {
    let Ok(mut cache) = media_refresh_cache().lock() else {
        return;
    };
    let now = Instant::now();
    cache.retain(|_, entry| entry.expires_at > now);
    if cache.len() >= REFRESH_CACHE_CAPACITY && !cache.contains_key(&key) {
        if let Some(oldest) = cache
            .iter()
            .min_by_key(|(_, entry)| entry.expires_at)
            .map(|(key, _)| key.clone())
        {
            cache.remove(&oldest);
        }
    }
    cache.insert(
        key,
        CachedMediaUrl {
            url,
            expires_at: now + REFRESH_CACHE_TTL,
        },
    );
}

fn cache_remove(key: &MediaRefreshKey) {
    if let Ok(mut cache) = media_refresh_cache().lock() {
        cache.remove(key);
    }
}

/* ------------------------------------------------------------------------- */
/* Streaming handler                                                         */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Default, Deserialize)]
pub(super) struct InstagramMediaStreamQuery {
    account_id: Option<String>,
    account: Option<String>,
    user_id: Option<String>,
    url: Option<String>,
    shortcode: Option<String>,
    media_id: Option<String>,
    index: Option<String>,
    media_index: Option<String>,
    token: Option<String>,
    exp: Option<String>,
    sig: Option<String>,
}

fn unauthorized_token(message: &'static str) -> AppError {
    AppError::unauthorized_code("invalid_media_token", message)
}

fn bearer_token_from_headers(headers: &HeaderMap) -> Result<Option<&str>, AppError> {
    let Some(header) = headers.get(AUTHORIZATION) else {
        return Ok(None);
    };
    let header = header
        .to_str()
        .map_err(|_| AppError::unauthorized("invalid authorization header"))?;
    let token = header
        .strip_prefix("Bearer ")
        .or_else(|| header.strip_prefix("bearer "))
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .ok_or_else(|| AppError::unauthorized("invalid authorization header"))?;
    Ok(Some(token))
}

fn parse_hex_expiry(raw: &str) -> Result<i64, AppError> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 32 {
        return Err(unauthorized_token("invalid media stream token"));
    }
    i64::from_str_radix(raw, 16).map_err(|_| unauthorized_token("invalid media stream token"))
}

fn parse_separate_expiry(raw: &str) -> Result<i64, AppError> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 32 {
        return Err(unauthorized_token("invalid media stream token"));
    }
    if let Ok(value) = raw.parse::<i64>() {
        return Ok(value);
    }
    i64::from_str_radix(raw, 16).map_err(|_| unauthorized_token("invalid media stream token"))
}

fn verify_signed_stream_token(
    state: &AppState,
    query: &InstagramMediaStreamQuery,
    account_id: Uuid,
    shortcode: Option<&str>,
    media_id: Option<&str>,
    upstream_url: Option<&str>,
) -> Result<Uuid, AppError> {
    let secret = &state.config.bridge_token;
    if secret.trim().is_empty() {
        return Err(AppError::unauthorized(
            "Instagram media stream authentication is not configured",
        ));
    }
    let query_user = query
        .user_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(Uuid::parse_str)
        .transpose()
        .map_err(|_| unauthorized_token("invalid media stream token"))?;
    let (token_user, expires_at_ms, signature) = if let Some(token) = query
        .token
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let parts: Vec<&str> = token.split('.').collect();
        match parts.as_slice() {
            [exp, sig] => (None, parse_hex_expiry(exp)?, (*sig).to_owned()),
            [user, exp, sig] => (
                Some(
                    Uuid::parse_str(user)
                        .map_err(|_| unauthorized_token("invalid media stream token"))?,
                ),
                parse_hex_expiry(exp)?,
                (*sig).to_owned(),
            ),
            _ => return Err(unauthorized_token("invalid media stream token")),
        }
    } else if let (Some(exp), Some(sig)) = (
        query
            .exp
            .as_deref()
            .filter(|value| !value.trim().is_empty()),
        query
            .sig
            .as_deref()
            .filter(|value| !value.trim().is_empty()),
    ) {
        (None, parse_separate_expiry(exp)?, sig.trim().to_owned())
    } else {
        return Err(AppError::unauthorized("missing bearer token"));
    };
    let user_id = query_user
        .or(token_user)
        .ok_or_else(|| unauthorized_token("missing media stream token identity"))?;
    let resource = media_resource_key(shortcode, media_id, upstream_url);
    let expected = instagram_media_signature(secret, user_id, account_id, &resource, expires_at_ms);
    if signature.len() != expected.len()
        || !bool::from(signature.as_bytes().ct_eq(expected.as_bytes()))
    {
        return Err(unauthorized_token("invalid media stream token"));
    }
    if expires_at_ms <= crate::models::now_ms() {
        return Err(AppError::unauthorized_code(
            "media_token_expired",
            "media stream token expired; refresh the feed and try again",
        ));
    }
    Ok(user_id)
}

#[allow(clippy::too_many_lines)]
pub(super) async fn instagram_media_stream(
    State(state): State<std::sync::Arc<AppState>>,
    Query(query): Query<InstagramMediaStreamQuery>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let raw_account = query
        .account_id
        .as_deref()
        .or(query.account.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::bad_request("account_id is required"))?;
    let account_id = Uuid::parse_str(raw_account)
        .map_err(|_| AppError::bad_request("account_id must be a UUID"))?;
    let raw_media_id = query
        .media_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if raw_media_id
        .as_deref()
        .is_some_and(|value| value.chars().count() > 256)
    {
        return Err(AppError::bad_request(
            "media_id must be at most 256 characters",
        ));
    }
    let explicit_shortcode = query
        .shortcode
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(shortcode) = explicit_shortcode {
        if !super::is_instagram_shortcode(shortcode) {
            return Err(AppError::bad_request(
                "shortcode is not a valid Instagram media code",
            ));
        }
    }
    let shortcode = explicit_shortcode.map(str::to_owned).or_else(|| {
        raw_media_id
            .as_deref()
            .and_then(instagram_shortcode_from_media_id)
    });
    let raw_url = query
        .url
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if raw_url
        .as_deref()
        .is_some_and(|value| value.len() > MAX_MEDIA_URL_LENGTH)
    {
        return Err(AppError::bad_request("url is too long"));
    }
    if raw_url.is_none() && shortcode.is_none() {
        return Err(AppError::bad_request(
            "url or shortcode/media_id is required",
        ));
    }
    let raw_index = query
        .index
        .as_deref()
        .or(query.media_index.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let index = raw_index
        .map(|value| {
            let parsed = value
                .parse::<u32>()
                .map_err(|_| AppError::bad_request("index must be a non-negative integer"))?;
            if parsed > 1_000 {
                return Err(AppError::bad_request("index is too large"));
            }
            Ok(parsed)
        })
        .transpose()?;

    let user_id = if let Some(bearer) = bearer_token_from_headers(&headers)? {
        state.auth.validate_token(bearer).await?.user.id
    } else {
        verify_signed_stream_token(
            &state,
            &query,
            account_id,
            shortcode.as_deref(),
            raw_media_id.as_deref(),
            raw_url.as_deref(),
        )?
    };
    super::instagram_browse_account(&state, user_id, account_id).await?;

    let allow_private = state.config.avatar_allow_private_network;
    if let Some(url) = raw_url.as_deref() {
        if !instagram_media_url_allowed(url, allow_private) {
            return Err(AppError::bad_request_code(
                "invalid_media_url",
                "media URL is not an allowed Instagram CDN URL",
            ));
        }
    }

    let range = match headers.get(RANGE).and_then(|value| value.to_str().ok()) {
        Some(value) => {
            let value = value.trim();
            if value.is_empty() {
                None
            } else if value.len() > 128 {
                return Err(AppError::bad_request("Range header is too long"));
            } else {
                Some(value.to_owned())
            }
        }
        None => None,
    };

    let cache_key = shortcode.as_ref().map(|shortcode| MediaRefreshKey {
        account_id,
        shortcode: shortcode.clone(),
        index,
    });
    let mut candidate = cache_key.as_ref().and_then(cache_get);
    if candidate.is_none() {
        candidate = raw_url.clone();
    }
    if candidate.is_none() {
        let shortcode = shortcode
            .as_deref()
            .ok_or_else(|| AppError::bad_request("url or shortcode/media_id is required"))?;
        let refreshed = refresh_instagram_media_url(&state, account_id, shortcode, index).await?;
        if let Some(key) = &cache_key {
            cache_put(key.clone(), refreshed.clone());
        }
        candidate = Some(refreshed);
    }
    let mut current_url =
        candidate.ok_or_else(|| AppError::bad_request("url or shortcode/media_id is required"))?;

    let refresh_capable = shortcode.is_some();
    let mut last_failure = None;
    for attempt in 0..2 {
        match fetch_upstream_media(&current_url, range.as_deref(), allow_private).await {
            Ok(FetchedUpstream::Success(response)) => return success_response(response),
            Ok(FetchedUpstream::RangeNotSatisfiable(response)) => {
                return Ok(range_not_satisfiable_response(&response));
            }
            Err(failure) => {
                if attempt == 0 && failure.retryable() && refresh_capable {
                    if let Some(key) = &cache_key {
                        cache_remove(key);
                    }
                    let shortcode = shortcode.as_deref().unwrap_or_default();
                    match refresh_instagram_media_url(&state, account_id, shortcode, index).await {
                        Ok(refreshed) => {
                            if let Some(key) = &cache_key {
                                cache_put(key.clone(), refreshed.clone());
                            }
                            current_url = refreshed;
                            last_failure = Some(failure);
                            continue;
                        }
                        Err(error) => {
                            if matches!(error.code(), "instagram_session_expired" | "rate_limited")
                            {
                                return Err(error);
                            }
                            return Err(stream_failure_error(failure));
                        }
                    }
                }
                return Err(stream_failure_error(failure));
            }
        }
    }
    Err(stream_failure_error(
        last_failure.unwrap_or(UpstreamFailure::Transport),
    ))
}

/* ------------------------------------------------------------------------- */
/* Upstream fetch and response plumbing                                      */
/* ------------------------------------------------------------------------- */

enum FetchedUpstream {
    Success(reqwest::Response),
    RangeNotSatisfiable(reqwest::Response),
}

#[derive(Debug, Clone, Copy)]
enum UpstreamFailure {
    Expired,
    InvalidContent,
    Transport,
    Blocked,
    TooManyRedirects,
    TooLarge,
    Status(StatusCode),
}

impl UpstreamFailure {
    const fn retryable(self) -> bool {
        matches!(self, Self::Expired | Self::InvalidContent | Self::Transport)
    }
}

fn stream_failure_error(failure: UpstreamFailure) -> AppError {
    match failure {
        UpstreamFailure::Expired => AppError::bad_gateway_code(
            "upstream_expired",
            "Instagram media link expired. Refresh the feed and try again.",
        ),
        UpstreamFailure::InvalidContent => AppError::bad_gateway_code(
            "upstream_invalid_response",
            "Instagram media server returned an unexpected response.",
        ),
        UpstreamFailure::Transport => AppError::bad_gateway_code(
            "upstream_unavailable",
            "Instagram media could not be reached right now.",
        ),
        UpstreamFailure::Blocked => AppError::forbidden_code(
            "blocked_media_url",
            "Instagram media redirected to a blocked address.",
        ),
        UpstreamFailure::TooManyRedirects => AppError::bad_gateway_code(
            "upstream_invalid_response",
            "Instagram media redirected too many times.",
        ),
        UpstreamFailure::TooLarge => AppError::bad_gateway_code(
            "upstream_too_large",
            "Instagram media is too large to stream.",
        ),
        UpstreamFailure::Status(status) => {
            tracing::warn!(%status, "Instagram media upstream failed");
            AppError::bad_gateway_code(
                "upstream_unavailable",
                "Instagram media server is unavailable right now.",
            )
        }
    }
}

static MEDIA_HTTP_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

fn media_http_client() -> Result<reqwest::Client, UpstreamFailure> {
    let cached = MEDIA_HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(MEDIA_CONNECT_TIMEOUT)
            .read_timeout(MEDIA_READ_TIMEOUT)
            .user_agent(concat!("ppipac-server/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|error| error.to_string())
    });
    match cached {
        Ok(client) => Ok(client.clone()),
        Err(error) => {
            tracing::warn!(%error, "could not build Instagram media HTTP client");
            Err(UpstreamFailure::Transport)
        }
    }
}

fn content_type_allowed(raw: &str) -> bool {
    let essence = raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    essence.starts_with("video/")
        || essence.starts_with("audio/")
        || essence.starts_with("image/")
        || matches!(
            essence.as_str(),
            "application/octet-stream"
                | "binary/octet-stream"
                | "application/mp4"
                | "application/ogg"
        )
}

fn validate_upstream_media_headers(response: &reqwest::Response) -> Result<(), UpstreamFailure> {
    if let Some(encoding) = response.headers().get(CONTENT_ENCODING) {
        let encoding = encoding
            .to_str()
            .map_err(|_| UpstreamFailure::InvalidContent)?;
        let encoding = encoding.trim();
        if !encoding.is_empty() && !encoding.eq_ignore_ascii_case("identity") {
            return Err(UpstreamFailure::InvalidContent);
        }
    }
    if let Some(content_type) = response.headers().get(CONTENT_TYPE) {
        let content_type = content_type
            .to_str()
            .map_err(|_| UpstreamFailure::InvalidContent)?;
        if !content_type_allowed(content_type) {
            return Err(UpstreamFailure::InvalidContent);
        }
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_MEDIA_BYTES)
    {
        return Err(UpstreamFailure::TooLarge);
    }
    Ok(())
}

async fn fetch_upstream_media(
    raw_url: &str,
    range: Option<&str>,
    allow_private: bool,
) -> Result<FetchedUpstream, UpstreamFailure> {
    let client = media_http_client()?;
    let mut url = reqwest::Url::parse(raw_url).map_err(|_| UpstreamFailure::InvalidContent)?;
    if !instagram_media_url_allowed(url.as_str(), allow_private) {
        return Err(UpstreamFailure::Blocked);
    }
    let mut redirects: u8 = 0;
    loop {
        if !instagram_media_url_safe(&url, allow_private).await {
            return Err(UpstreamFailure::Blocked);
        }
        let mut request = client
            .get(url.clone())
            .header(reqwest::header::ACCEPT_ENCODING, "identity");
        if let Some(range) = range {
            request = request.header(reqwest::header::RANGE, range);
        }
        let response = match request.send().await {
            Ok(response) => response,
            Err(error) => {
                tracing::warn!(%error, "Instagram media upstream request failed");
                return Err(UpstreamFailure::Transport);
            }
        };
        let status = response.status();
        if status.is_redirection() {
            if redirects >= MAX_MEDIA_REDIRECTS {
                return Err(UpstreamFailure::TooManyRedirects);
            }
            let Some(location) = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
            else {
                return Err(UpstreamFailure::InvalidContent);
            };
            let Ok(next) = url.join(location) else {
                return Err(UpstreamFailure::InvalidContent);
            };
            if !instagram_media_url_allowed(next.as_str(), allow_private) {
                return Err(UpstreamFailure::Blocked);
            }
            url = next;
            redirects += 1;
            continue;
        }
        if status == StatusCode::RANGE_NOT_SATISFIABLE {
            return Ok(FetchedUpstream::RangeNotSatisfiable(response));
        }
        if matches!(
            status,
            StatusCode::FORBIDDEN | StatusCode::NOT_FOUND | StatusCode::GONE
        ) {
            return Err(UpstreamFailure::Expired);
        }
        if status != StatusCode::OK && status != StatusCode::PARTIAL_CONTENT {
            return Err(UpstreamFailure::Status(status));
        }
        validate_upstream_media_headers(&response)?;
        return Ok(FetchedUpstream::Success(response));
    }
}

async fn refresh_instagram_media_url(
    state: &AppState,
    account_id: Uuid,
    shortcode: &str,
    index: Option<u32>,
) -> Result<String, AppError> {
    let item = state
        .bridge_for(Source::Instagram)
        .instagram_media_account(account_id, shortcode)
        .await
        .map_err(super::instagram_media_error)?;
    let index_usize = index.and_then(|value| usize::try_from(value).ok());
    let candidate = if let Some(index) = index_usize {
        item.media
            .as_ref()
            .and_then(|media| media.get(index))
            .map(|media| media.url.trim().to_owned())
            .filter(|url| !url.is_empty())
            .or_else(|| {
                if index == 0 {
                    non_empty_media_url(&item.video_url)
                } else {
                    None
                }
            })
    } else {
        non_empty_media_url(&item.video_url).or_else(|| {
            item.media
                .as_ref()
                .and_then(|media| media.first())
                .map(|media| media.url.trim().to_owned())
                .filter(|url| !url.is_empty())
        })
    };
    let candidate = candidate.ok_or_else(|| {
        AppError::bad_gateway_code(
            "upstream_expired",
            "Instagram media link expired. Refresh the feed and try again.",
        )
    })?;
    if !instagram_media_url_allowed(&candidate, state.config.avatar_allow_private_network) {
        return Err(AppError::bad_gateway_code(
            "upstream_invalid_response",
            "Instagram returned an unsupported media URL.",
        ));
    }
    Ok(candidate)
}

fn non_empty_media_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn copy_header(
    source: &reqwest::header::HeaderMap,
    name: reqwest::header::HeaderName,
    target: &mut axum::http::HeaderMap,
) {
    if let Some(value) = source.get(&name).and_then(|value| value.to_str().ok()) {
        if let Ok(value) = HeaderValue::from_str(value) {
            target.insert(name, value);
        }
    }
}

fn range_not_satisfiable_response(response: &reqwest::Response) -> Response {
    let mut out = Response::new(Body::empty());
    *out.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
    let headers = out.headers_mut();
    copy_header(response.headers(), CONTENT_RANGE, headers);
    headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    headers.insert(CACHE_CONTROL, HeaderValue::from_static(MEDIA_CACHE_CONTROL));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    out
}

fn success_response(response: reqwest::Response) -> Result<Response, AppError> {
    let status = StatusCode::from_u16(response.status().as_u16())
        .map_err(|_| AppError::internal("invalid upstream media status"))?;
    let upstream_headers = response.headers().clone();
    let content_type = upstream_headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map_or_else(|| "application/octet-stream".to_owned(), str::to_owned);
    let content_length = upstream_headers
        .get(CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok());
    let content_range = upstream_headers
        .get(CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let body_stream = upstream_media_body_stream(response, MAX_MEDIA_BYTES);
    let mut out = Response::new(Body::from_stream(body_stream));
    *out.status_mut() = status;
    let headers = out.headers_mut();
    if let Ok(value) = HeaderValue::from_str(&content_type) {
        headers.insert(CONTENT_TYPE, value);
    }
    if let Some(length) = content_length {
        if length <= MAX_MEDIA_BYTES {
            if let Ok(value) = HeaderValue::from_str(&length.to_string()) {
                headers.insert(CONTENT_LENGTH, value);
            }
        }
    }
    if let Some(content_range) = content_range {
        if let Ok(value) = HeaderValue::from_str(&content_range) {
            headers.insert(CONTENT_RANGE, value);
        }
    }
    headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    headers.insert(CACHE_CONTROL, HeaderValue::from_static(MEDIA_CACHE_CONTROL));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    Ok(out)
}

fn upstream_media_body_stream(
    response: reqwest::Response,
    max_bytes: u64,
) -> impl Stream<Item = Result<Bytes, std::io::Error>> + Send + 'static {
    type PinnedBody = Pin<Box<dyn Stream<Item = reqwest::Result<Bytes>> + Send + 'static>>;
    let stream: PinnedBody = Box::pin(response.bytes_stream());
    futures_util::stream::unfold(
        (stream, max_bytes),
        |(mut stream, mut remaining)| async move {
            let chunk = stream.next().await?;
            match chunk {
                Ok(bytes) => {
                    let length = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
                    if length > remaining {
                        return Some((
                            Err(std::io::Error::new(
                                std::io::ErrorKind::InvalidData,
                                "Instagram media exceeded streaming size limit",
                            )),
                            (stream, 0),
                        ));
                    }
                    remaining -= length;
                    Some((Ok(bytes), (stream, remaining)))
                }
                Err(error) => Some((
                    Err(std::io::Error::other(format!(
                        "Instagram media stream interrupted: {error}"
                    ))),
                    (stream, remaining),
                )),
            }
        },
    )
}
