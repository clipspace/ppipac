//! Server-side rich link previews for URLs shared in chat messages.
//!
//! `GET /api/v1/link-preview?url=...` fetches an HTML page and
//! `GET /api/v1/link-preview/image?url=...` proxies its preview image or
//! favicon through the server. Both share a strict SSRF guard (public http(s)
//! targets only, validated before every redirect hop and at DNS resolution
//! time), a hard timeout, a strict response size/content-type cap, an in-memory
//! LRU cache and per-account rate limiting. Preview images never load directly
//! on the phone from a third-party host.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::Query;
use axum::http::header::{CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE};
use axum::http::{HeaderName, HeaderValue};
use axum::response::Response;
use axum::Json;
use bytes::Bytes;
use encoding_rs::Encoding;
use futures_util::StreamExt;
use reqwest::redirect::Policy;
use serde::{Deserialize, Serialize};
use url::{Host, Url};

use crate::api::AuthUser;
use crate::error::AppError;

const MAX_URL_LENGTH: usize = 2_048;
const MAX_REDIRECTS: usize = 3;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_BODY_BYTES: usize = 1_048_576;
const MAX_IMAGE_BYTES: usize = 2 * 1024 * 1024;
const CACHE_TTL: Duration = Duration::from_mins(30);
const CACHE_CAPACITY: usize = 256;
const IMAGE_CACHE_CAPACITY: usize = 64;
const IMAGE_CACHE_TOTAL_BYTES: usize = 24 * 1024 * 1024;
const RATE_BURST: f64 = 60.0;
const RATE_REFILL_PER_SEC: f64 = 4.0;
const RATE_MAX_KEYS: usize = 1_024;
const USER_AGENT: &str = "Mozilla/5.0 (compatible; ppipac-link-preview/1.0)";
const HTML_ACCEPT: &str = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1";
const IMAGE_ACCEPT: &str = "image/jpeg,image/png,image/webp,image/gif,image/x-icon,image/vnd.microsoft.icon;q=0.9,*/*;q=0.1";

/// Coarse category derived from `og:type` and the Twitter card type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewKind {
    Website,
    Video,
    Image,
    Article,
}

/// The JSON payload of the link-preview endpoint. Absent fields are `null`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkPreview {
    pub url: String,
    pub final_url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub site_name: Option<String>,
    pub image_url: Option<String>,
    pub favicon_url: Option<String>,
    pub kind: PreviewKind,
}

#[derive(Debug, Deserialize)]
pub struct LinkPreviewQuery {
    pub url: String,
}

/// Internal failure reasons, mapped to honest public error messages.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PreviewError {
    InvalidUrl,
    BlockedHost,
    NotFound,
    NotHtml,
    NotImage,
    TooLarge,
    ImageTooLarge,
    TooManyRedirects,
    NotResolved,
    Timeout,
    Upstream,
}

impl PreviewError {
    fn into_app_error(self) -> AppError {
        match self {
            Self::InvalidUrl => AppError::bad_request("Enter an absolute http(s) link."),
            Self::BlockedHost => {
                AppError::forbidden("That link points to a private or local address.")
            }
            Self::NotFound => AppError::not_found("That page could not be found."),
            // Upstream content-shape failures are gateway errors: the request
            // itself was valid, the remote page just was not previewable HTML.
            Self::NotHtml => AppError::bad_gateway("That link is not an HTML page."),
            Self::NotImage => AppError::bad_gateway("That link is not an allowed image."),
            Self::TooLarge => AppError::payload_too_large("That page is too large to preview."),
            Self::ImageTooLarge => {
                AppError::payload_too_large("That image is too large to preview.")
            }
            Self::TooManyRedirects => {
                AppError::bad_gateway("The website redirected too many times.")
            }
            Self::NotResolved => AppError::bad_gateway("The website could not be found."),
            Self::Timeout => AppError::bad_gateway("The website took too long to respond."),
            Self::Upstream => AppError::bad_gateway("The website did not return a preview."),
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Route handler                                                             */
/* ------------------------------------------------------------------------- */

fn cache_hit_or_charge<T>(
    cached: Option<T>,
    limiter: &Mutex<RateLimiter>,
    account_key: &str,
    now: Instant,
) -> Result<Option<T>, ()> {
    // Cache hits are free: scrolling a long chat over already-seen links must
    // never consume the account's outbound fetch budget.
    if cached.is_some() {
        return Ok(cached);
    }
    let allowed = limiter.lock().map_or_else(
        |poisoned| poisoned.into_inner().allow(account_key, now),
        |mut limiter| limiter.allow(account_key, now),
    );
    if allowed {
        Ok(None)
    } else {
        Err(())
    }
}

/// `GET /api/v1/link-preview?url=...`
pub async fn link_preview(
    AuthUser(session): AuthUser,
    Query(query): Query<LinkPreviewQuery>,
) -> Result<Json<LinkPreview>, AppError> {
    let url = parse_request_url(&query.url).map_err(PreviewError::into_app_error)?;
    let key = url.to_string();
    let account_key = format!("user:{}", session.user.id);

    let cached = global_cache().lock().map_or_else(
        |poisoned| poisoned.into_inner().get(&key, Instant::now()),
        |mut cache| cache.get(&key, Instant::now()),
    );
    let cached = cache_hit_or_charge(cached, global_limiter(), &account_key, Instant::now())
        .map_err(|()| {
            AppError::too_many_requests("Link previews are rate limited; try again shortly.")
        })?;
    if let Some(preview) = cached {
        return Ok(Json(preview));
    }

    let preview = tokio::time::timeout(REQUEST_TIMEOUT, fetch_preview(&url))
        .await
        .map_err(|_| PreviewError::Timeout.into_app_error())?
        .map_err(PreviewError::into_app_error)?;

    let stored = preview.clone();
    let now = Instant::now();
    match global_cache().lock() {
        Ok(mut cache) => cache.insert(key, stored, now),
        Err(poisoned) => poisoned.into_inner().insert(key, stored, now),
    }

    Ok(Json(preview))
}

/// `GET /api/v1/link-preview/image?url=...`: proxy a preview image or favicon
/// through the same SSRF guard so the phone never contacts the third party.
pub async fn link_preview_image(
    AuthUser(session): AuthUser,
    Query(query): Query<LinkPreviewQuery>,
) -> Result<Response, AppError> {
    let url = parse_request_url(&query.url).map_err(PreviewError::into_app_error)?;
    let key = url.to_string();
    let account_key = format!("user:{}", session.user.id);

    let cached = global_image_cache().lock().map_or_else(
        |poisoned| poisoned.into_inner().get(&key, Instant::now()),
        |mut cache| cache.get(&key, Instant::now()),
    );
    let cached = cache_hit_or_charge(cached, global_limiter(), &account_key, Instant::now())
        .map_err(|()| {
            AppError::too_many_requests("Link previews are rate limited; try again shortly.")
        })?;
    let image = if let Some(image) = cached {
        image
    } else {
        let fetched = tokio::time::timeout(REQUEST_TIMEOUT, fetch_image(&url))
            .await
            .map_err(|_| PreviewError::Timeout.into_app_error())?
            .map_err(PreviewError::into_app_error)?;
        let now = Instant::now();
        match global_image_cache().lock() {
            Ok(mut cache) => cache.insert(key, fetched.clone(), now),
            Err(poisoned) => poisoned.into_inner().insert(key, fetched.clone(), now),
        }
        fetched
    };

    Ok(image_response(&image))
}

fn global_cache() -> &'static Mutex<PreviewCache> {
    static CACHE: OnceLock<Mutex<PreviewCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(PreviewCache::new(CACHE_CAPACITY, CACHE_TTL)))
}

fn global_image_cache() -> &'static Mutex<ImageCache> {
    static CACHE: OnceLock<Mutex<ImageCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        Mutex::new(ImageCache::new(
            IMAGE_CACHE_CAPACITY,
            CACHE_TTL,
            IMAGE_CACHE_TOTAL_BYTES,
        ))
    })
}

fn global_limiter() -> &'static Mutex<RateLimiter> {
    static LIMITER: OnceLock<Mutex<RateLimiter>> = OnceLock::new();
    LIMITER.get_or_init(|| Mutex::new(RateLimiter::new(RATE_BURST, RATE_REFILL_PER_SEC)))
}

/* ------------------------------------------------------------------------- */
/* URL validation and SSRF guard                                             */
/* ------------------------------------------------------------------------- */

fn parse_request_url(raw: &str) -> Result<Url, PreviewError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err(PreviewError::InvalidUrl);
    }
    // Accept a scheme-less `host.tld[/path]` pasted from a chat by defaulting
    // to https, then run the exact same scheme/credential/SSRF/public-IP
    // validation below (so `localhost`, loopback and private hosts stay blocked).
    let candidate = if trimmed.contains("://") {
        trimmed.to_owned()
    } else if let Some(rest) = trimmed.strip_prefix("//") {
        format!("https://{rest}")
    } else {
        format!("https://{trimmed}")
    };
    if candidate.len() > MAX_URL_LENGTH {
        return Err(PreviewError::InvalidUrl);
    }
    let mut url = Url::parse(&candidate).map_err(|_| PreviewError::InvalidUrl)?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(PreviewError::InvalidUrl);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(PreviewError::InvalidUrl);
    }
    if url.host().is_none() {
        return Err(PreviewError::InvalidUrl);
    }
    url.set_fragment(None);
    validate_public_url(&url)?;
    Ok(url)
}

fn resolve_redirect(current: &Url, location: &str) -> Result<Url, PreviewError> {
    let mut next = current
        .join(location)
        .map_err(|_| PreviewError::InvalidUrl)?;
    if !matches!(next.scheme(), "http" | "https")
        || !next.username().is_empty()
        || next.password().is_some()
        || next.host().is_none()
    {
        return Err(PreviewError::InvalidUrl);
    }
    next.set_fragment(None);
    validate_public_url(&next)?;
    Ok(next)
}

fn validate_public_url(url: &Url) -> Result<(), PreviewError> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(PreviewError::InvalidUrl);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(PreviewError::InvalidUrl);
    }
    match url.host() {
        Some(Host::Ipv4(ip)) => {
            if is_public_ip(IpAddr::V4(ip)) {
                Ok(())
            } else {
                Err(PreviewError::BlockedHost)
            }
        }
        Some(Host::Ipv6(ip)) => {
            if is_public_ip(IpAddr::V6(ip)) {
                Ok(())
            } else {
                Err(PreviewError::BlockedHost)
            }
        }
        Some(Host::Domain(domain)) => {
            let host = domain.trim_end_matches('.').to_ascii_lowercase();
            if host.is_empty() {
                return Err(PreviewError::InvalidUrl);
            }
            if host == "localhost"
                || host.ends_with(".localhost")
                || host.rsplit('.').next() == Some("local")
                || host.ends_with(".internal")
                || host.ends_with(".home.arpa")
                || !host.contains('.')
            {
                return Err(PreviewError::BlockedHost);
            }
            // Defensive: the URL parser already turns IP literals into Host::Ip*,
            // but a numeric-looking hostname must never slip past the guard.
            if let Ok(ip) = host.parse::<IpAddr>() {
                return if is_public_ip(ip) {
                    Ok(())
                } else {
                    Err(PreviewError::BlockedHost)
                };
            }
            Ok(())
        }
        None => Err(PreviewError::InvalidUrl),
    }
}

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_ipv4(v4),
        IpAddr::V6(v6) => is_public_ipv6(v6),
    }
}

fn is_public_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
        // Shared address space (RFC 6598), benchmarking (RFC 2544), IETF
        // protocol assignments and reserved Class E space.
        || octets[0] == 0
        || octets[0] == 100 && (64..=127).contains(&octets[1])
        || octets[0] == 192 && octets[1] == 0 && octets[2] == 0
        || octets[0] == 192 && octets[1] == 0 && octets[2] == 2
        || octets[0] == 198 && (octets[1] == 18 || octets[1] == 19)
        || octets[0] == 198 && octets[1] == 51 && octets[2] == 100
        || octets[0] == 192 && octets[1] == 88 && octets[2] == 99
        || octets[0] == 203 && octets[1] == 0 && octets[2] == 113
        || octets[0] >= 240)
}

fn is_public_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
        return false;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_ipv4(v4);
    }
    let segments = ip.segments();
    // Unique local fc00::/7, link-local fe80::/10, deprecated site-local
    // fec0::/10, documentation 2001:db8::/32, discard 100::/64, and the
    // deprecated IPv4-compatible ::x.x.x.x range (covers any non-loopback
    // address compressed into `::`).
    if segments[0] & 0xfe00 == 0xfc00
        || segments[0] & 0xffc0 == 0xfe80
        || segments[0] & 0xffc0 == 0xfec0
        || (segments[0] == 0x2001 && segments[1] == 0x0db8)
        || (segments[0] == 0x2001 && segments[1] == 0)
        || (segments[0] == 0x2001 && segments[1] == 0x0002 && segments[2] == 0)
        || (segments[0] == 0x0100 && segments[1] == 0 && segments[2] == 0 && segments[3] == 0)
        || segments[..6].iter().all(|&segment| segment == 0)
        || (segments[..4].iter().all(|&segment| segment == 0)
            && segments[4] == 0xffff
            && segments[5] == 0)
        || segments[0] == 0x2002
        || (segments[0] == 0x0064 && segments[1] == 0xff9b && segments[2] == 0x0001)
    {
        return false;
    }
    // NAT64 well-known prefix 64:ff9b::/96 embeds an IPv4 target; validate it.
    if segments[0] == 0x0064
        && segments[1] == 0xff9b
        && segments[2] == 0
        && segments[3] == 0
        && segments[4] == 0
        && segments[5] == 0
    {
        let octets = ip.octets();
        let embedded = Ipv4Addr::new(octets[12], octets[13], octets[14], octets[15]);
        return is_public_ipv4(embedded);
    }
    true
}

fn resolved_addrs_are_public(addrs: &[SocketAddr]) -> bool {
    !addrs.is_empty() && addrs.iter().all(|addr| is_public_ip(addr.ip()))
}

async fn ensure_public_resolution(url: &Url) -> Result<(), PreviewError> {
    match url.host() {
        Some(Host::Ipv4(_) | Host::Ipv6(_)) => Ok(()),
        Some(Host::Domain(domain)) => {
            let port = url.port_or_known_default().unwrap_or(80);
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((domain, port))
                .await
                .map_err(|_| PreviewError::NotResolved)?
                .collect();
            if addrs.is_empty() {
                return Err(PreviewError::NotResolved);
            }
            if !resolved_addrs_are_public(&addrs) {
                return Err(PreviewError::BlockedHost);
            }
            Ok(())
        }
        None => Err(PreviewError::InvalidUrl),
    }
}

/// Resolver used by the reqwest client: every address it returns must be
/// public, so a DNS answer that flips to a private address between our check
/// and the connection is still refused.
struct PublicResolver;

impl reqwest::dns::Resolve for PublicResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await
                .map_err(|error| Box::new(error) as Box<dyn std::error::Error + Send + Sync>)?
                .collect();
            if addrs.is_empty() {
                return Err("host did not resolve".into());
            }
            if !resolved_addrs_are_public(&addrs) {
                return Err("blocked private address".into());
            }
            Ok(Box::new(addrs.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/* ------------------------------------------------------------------------- */
/* Fetching                                                                  */
/* ------------------------------------------------------------------------- */

fn http_client() -> Result<reqwest::Client, PreviewError> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(Policy::none())
                .no_proxy()
                .dns_resolver(Arc::new(PublicResolver))
                .timeout(REQUEST_TIMEOUT)
                .connect_timeout(Duration::from_secs(3))
                .user_agent(USER_AGENT)
                .build()
                .map_err(|error| error.to_string())
        })
        .clone()
        .map_err(|_| PreviewError::Upstream)
}

#[derive(Debug, Clone, Copy)]
enum FetchKind {
    Html,
    Image,
}

struct FetchedBody {
    final_url: Url,
    content_type: String,
    body: Vec<u8>,
}

fn error_is_blocked_host(error: &reqwest::Error) -> bool {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(error);
    while let Some(current) = source {
        if current.to_string().contains("blocked private address") {
            return true;
        }
        source = current.source();
    }
    false
}

async fn fetch_guarded(start: &Url, kind: FetchKind) -> Result<FetchedBody, PreviewError> {
    let client = http_client()?;
    let mut current = start.clone();
    let mut redirects = 0usize;
    let max_bytes = match kind {
        FetchKind::Html => MAX_BODY_BYTES,
        FetchKind::Image => MAX_IMAGE_BYTES,
    };
    let accept = match kind {
        FetchKind::Html => HTML_ACCEPT,
        FetchKind::Image => IMAGE_ACCEPT,
    };

    loop {
        validate_public_url(&current)?;
        ensure_public_resolution(&current).await?;

        let response = client
            .get(current.clone())
            .header(reqwest::header::ACCEPT, accept)
            .header(reqwest::header::ACCEPT_LANGUAGE, "en")
            .send()
            .await
            .map_err(|error| {
                if error.is_timeout() {
                    PreviewError::Timeout
                } else if error_is_blocked_host(&error) {
                    PreviewError::BlockedHost
                } else {
                    PreviewError::Upstream
                }
            })?;

        let status = response.status();
        if status.is_redirection() {
            if redirects >= MAX_REDIRECTS {
                return Err(PreviewError::TooManyRedirects);
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or(PreviewError::Upstream)?;
            let next = resolve_redirect(&current, location)?;
            // Validate the hop immediately so the testable redirect guard and
            // the fetch loop share the exact same rule.
            validate_public_url(&next)?;
            current = next;
            redirects += 1;
            continue;
        }

        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(PreviewError::NotFound);
        }
        if !status.is_success() {
            return Err(PreviewError::Upstream);
        }

        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map_or_default(str::to_ascii_lowercase);
        match kind {
            FetchKind::Html => {
                if !(content_type.starts_with("text/html")
                    || content_type.starts_with("application/xhtml+xml"))
                {
                    return Err(PreviewError::NotHtml);
                }
            }
            FetchKind::Image => {
                if allowed_image_type(&content_type).is_none() {
                    return Err(PreviewError::NotImage);
                }
            }
        }
        if response
            .content_length()
            .is_some_and(|length| length > max_bytes as u64)
        {
            return Err(match kind {
                FetchKind::Html => PreviewError::TooLarge,
                FetchKind::Image => PreviewError::ImageTooLarge,
            });
        }

        let mut stream = response.bytes_stream();
        let mut body: Vec<u8> = Vec::new();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| PreviewError::Upstream)?;
            if body.len().saturating_add(chunk.len()) > max_bytes {
                return Err(match kind {
                    FetchKind::Html => PreviewError::TooLarge,
                    FetchKind::Image => PreviewError::ImageTooLarge,
                });
            }
            body.extend_from_slice(&chunk);
        }
        return Ok(FetchedBody {
            final_url: current,
            content_type,
            body,
        });
    }
}

async fn fetch_preview(start: &Url) -> Result<LinkPreview, PreviewError> {
    let fetched = fetch_guarded(start, FetchKind::Html).await?;
    let html = decode_html_body(&fetched.body, &fetched.content_type);
    Ok(parse_preview(&html, start, &fetched.final_url))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CachedImage {
    content_type: &'static str,
    bytes: Bytes,
}

/// Map a remote Content-Type to the strict image allowlist. SVG is rejected
/// because it can carry script, and HTML is never served from the proxy.
fn allowed_image_type(content_type: &str) -> Option<&'static str> {
    let essence = content_type.split(';').next()?.trim().to_ascii_lowercase();
    match essence.as_str() {
        "image/jpeg" | "image/jpg" => Some("image/jpeg"),
        "image/png" => Some("image/png"),
        "image/webp" => Some("image/webp"),
        "image/gif" => Some("image/gif"),
        "image/x-icon" | "image/vnd.microsoft.icon" | "image/ico" => Some("image/x-icon"),
        _ => None,
    }
}

async fn fetch_image(start: &Url) -> Result<CachedImage, PreviewError> {
    let fetched = fetch_guarded(start, FetchKind::Image).await?;
    let content_type = allowed_image_type(&fetched.content_type).ok_or(PreviewError::NotImage)?;
    Ok(CachedImage {
        content_type,
        bytes: Bytes::from(fetched.body),
    })
}

fn image_response(image: &CachedImage) -> Response {
    let mut response = Response::new(Body::from(image.bytes.clone()));
    let headers = response.headers_mut();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static(image.content_type));
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=1800"),
    );
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    if let Ok(length) = HeaderValue::from_str(&image.bytes.len().to_string()) {
        headers.insert(CONTENT_LENGTH, length);
    }
    response
}

/* ------------------------------------------------------------------------- */
/* Charset decoding                                                          */
/* ------------------------------------------------------------------------- */

fn extract_charset_label(value: &str) -> Option<String> {
    let lower = value.to_ascii_lowercase();
    let index = lower.find("charset")?;
    let after = value.get(index + 7..)?.trim_start();
    let after = after.strip_prefix('=')?.trim_start();
    let label = after
        .split(|ch: char| ch == ';' || ch.is_whitespace())
        .next()?
        .trim_matches(|ch| ch == '"' || ch == '\'')
        .to_ascii_lowercase();
    if label.is_empty() {
        None
    } else {
        Some(label)
    }
}

fn encoding_for_label(label: &str) -> Option<&'static Encoding> {
    Encoding::for_label(label.as_bytes())
}

fn sniff_meta_encoding(bytes: &[u8]) -> Option<&'static Encoding> {
    const PREFIX_LIMIT: usize = 4_096;
    let prefix_len = bytes.len().min(PREFIX_LIMIT);
    let prefix = String::from_utf8_lossy(&bytes[..prefix_len]);
    let raw = prefix.as_bytes();
    let mut search = 0usize;
    while let Some(position) = find_ci(raw, b"<meta", search) {
        let after_name = position + 5;
        let valid_boundary = after_name < raw.len()
            && (raw[after_name].is_ascii_whitespace() || raw[after_name] == b'/');
        if valid_boundary {
            let (attrs, next) = parse_attributes(&prefix, after_name);
            if let Some(label) = attr_value(&attrs, "charset").map(str::trim) {
                if let Some(encoding) = encoding_for_label(label) {
                    return Some(encoding);
                }
            }
            if attr_value(&attrs, "http-equiv")
                .is_some_and(|value| value.eq_ignore_ascii_case("content-type"))
            {
                if let Some(content) = attr_value(&attrs, "content") {
                    if let Some(label) = extract_charset_label(content) {
                        if let Some(encoding) = encoding_for_label(&label) {
                            return Some(encoding);
                        }
                    }
                }
            }
            search = next.max(after_name);
        } else {
            search = after_name;
        }
        if search >= raw.len() {
            break;
        }
    }
    None
}

/// Decode HTML bytes honoring BOM, the `Content-Type` charset and `<meta>`
/// charset declarations (common Czech pages are Windows-1250/1252 or ISO-8859-2).
fn decode_html_body(bytes: &[u8], content_type: &str) -> String {
    let encoding = Encoding::for_bom(bytes)
        .map(|(encoding, _)| encoding)
        .or_else(|| {
            extract_charset_label(content_type).and_then(|label| encoding_for_label(&label))
        })
        .or_else(|| sniff_meta_encoding(bytes))
        .unwrap_or(encoding_rs::UTF_8);
    let (decoded, _) = encoding.decode_with_bom_removal(bytes);
    decoded.into_owned()
}

/* ------------------------------------------------------------------------- */
/* HTML metadata parsing                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Default)]
struct RawMeta {
    og_title: Option<String>,
    og_description: Option<String>,
    og_site_name: Option<String>,
    og_image: Option<String>,
    og_image_secure: Option<String>,
    og_image_url: Option<String>,
    og_type: Option<String>,
    twitter_title: Option<String>,
    twitter_description: Option<String>,
    twitter_image: Option<String>,
    twitter_site: Option<String>,
    twitter_card: Option<String>,
    description: Option<String>,
    application_name: Option<String>,
    title_tag: Option<String>,
    base_href: Option<String>,
    favicon: Option<(u8, String)>,
}

fn parse_preview(html: &str, requested: &Url, final_url: &Url) -> LinkPreview {
    let mut raw = RawMeta::default();
    scan_html(html, &mut raw);

    let base = raw
        .base_href
        .as_deref()
        .and_then(|href| resolve_http_url(final_url, href))
        .and_then(|href| Url::parse(&href).ok())
        .unwrap_or_else(|| final_url.clone());

    let title = raw.og_title.or(raw.twitter_title).or(raw.title_tag);
    let description = raw
        .og_description
        .or(raw.twitter_description)
        .or(raw.description);
    let site_name = raw
        .og_site_name
        .or_else(|| {
            raw.twitter_site
                .map(|site| site.trim_start_matches('@').trim().to_owned())
        })
        .filter(|site| !site.is_empty())
        .or(raw.application_name);
    // Prefer `og:image:secure_url`, then any candidate that resolves to https,
    // then the remaining candidates (og:image:url, og:image, twitter:image).
    let resolved_images: Vec<String> = [
        raw.og_image_secure,
        raw.og_image_url,
        raw.og_image,
        raw.twitter_image,
    ]
    .into_iter()
    .flatten()
    .filter_map(|value| resolve_http_url(&base, &value))
    .collect();
    let image_url = resolved_images
        .iter()
        .find(|url| url.starts_with("https://"))
        .cloned()
        .or_else(|| resolved_images.into_iter().next());
    let favicon_url = raw
        .favicon
        .as_ref()
        .map(|(_, href)| href.as_str())
        .and_then(|href| resolve_http_url(&base, href));
    let kind = preview_kind(raw.og_type.as_deref(), raw.twitter_card.as_deref());

    LinkPreview {
        url: requested.to_string(),
        final_url: final_url.to_string(),
        title,
        description,
        site_name,
        image_url,
        favicon_url,
        kind,
    }
}

fn preview_kind(og_type: Option<&str>, twitter_card: Option<&str>) -> PreviewKind {
    let kind = og_type.unwrap_or("").trim().to_ascii_lowercase();
    if kind.starts_with("video") {
        return PreviewKind::Video;
    }
    if kind.starts_with("image") {
        return PreviewKind::Image;
    }
    if kind == "article"
        || kind.starts_with("article:")
        || kind.starts_with("news")
        || kind.starts_with("blog")
    {
        return PreviewKind::Article;
    }
    if twitter_card.is_some_and(|card| card.trim().eq_ignore_ascii_case("player")) {
        return PreviewKind::Video;
    }
    PreviewKind::Website
}

fn scan_html(html: &str, meta: &mut RawMeta) {
    let bytes = html.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let Some(relative) = bytes[i..].iter().position(|&byte| byte == b'<') else {
            break;
        };
        i += relative;
        if i + 4 <= bytes.len() && bytes[i..i + 4] == *b"<!--" {
            i = find_ci(bytes, b"-->", i + 4).map_or(bytes.len(), |pos| pos + 3);
            continue;
        }
        if i + 2 <= bytes.len() && bytes[i + 1] == b'!' {
            i = find_ci(bytes, b">", i + 2).map_or(bytes.len(), |pos| pos + 1);
            continue;
        }
        if i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            i = find_ci(bytes, b">", i + 2).map_or(bytes.len(), |pos| pos + 1);
            continue;
        }
        if i + 1 >= bytes.len() || !bytes[i + 1].is_ascii_alphabetic() {
            i += 1;
            continue;
        }

        let name_start = i + 1;
        let mut name_end = name_start;
        while name_end < bytes.len()
            && (bytes[name_end].is_ascii_alphanumeric()
                || bytes[name_end] == b'-'
                || bytes[name_end] == b':')
        {
            name_end += 1;
        }
        let tag = html[name_start..name_end].to_ascii_lowercase();
        let (attrs, after_tag) = parse_attributes(html, name_end);
        i = after_tag;

        match tag.as_str() {
            "meta" => handle_meta(&attrs, meta),
            "link" => handle_link(&attrs, meta),
            "base" => {
                if meta.base_href.is_none() {
                    if let Some(href) = attr_value(&attrs, "href").and_then(clean_url_text) {
                        meta.base_href = Some(href);
                    }
                }
            }
            "title" => {
                let (text, after_title) = read_raw_text(html, i, "title");
                i = after_title;
                if meta.title_tag.is_none() {
                    if let Some(clean) = clean_display_text(&text, 300) {
                        meta.title_tag = Some(clean);
                    }
                }
            }
            "script" | "style" | "textarea" | "noscript" | "template" | "xmp" => {
                i = find_closing_tag(html, i, &tag);
            }
            _ => {}
        }
    }
}

fn handle_meta(attrs: &[(String, String)], meta: &mut RawMeta) {
    let key = attr_value(attrs, "property")
        .or_else(|| attr_value(attrs, "name"))
        .or_else(|| attr_value(attrs, "itemprop"))
        .map(|value| value.trim().to_ascii_lowercase());
    let Some(key) = key else { return };
    let Some(content) = attr_value(attrs, "content") else {
        return;
    };
    let key = key.as_str();
    match key {
        "og:title" => set_display(&mut meta.og_title, content, 300),
        "og:description" => set_display(&mut meta.og_description, content, 500),
        "og:site_name" => set_display(&mut meta.og_site_name, content, 120),
        "og:image" => set_url(&mut meta.og_image, content),
        "og:image:url" => set_url(&mut meta.og_image_url, content),
        "og:image:secure_url" => set_url(&mut meta.og_image_secure, content),
        "og:type" => set_display(&mut meta.og_type, content, 80),
        "twitter:title" => set_display(&mut meta.twitter_title, content, 300),
        "twitter:description" => set_display(&mut meta.twitter_description, content, 500),
        "twitter:image" | "twitter:image:src" => set_url(&mut meta.twitter_image, content),
        "twitter:site" => set_display(&mut meta.twitter_site, content, 120),
        "twitter:card" => set_display(&mut meta.twitter_card, content, 80),
        "description" => set_display(&mut meta.description, content, 500),
        "application-name" | "apple-mobile-web-app-title" => {
            set_display(&mut meta.application_name, content, 120);
        }
        _ => {}
    }
}

fn handle_link(attrs: &[(String, String)], meta: &mut RawMeta) {
    let Some(rel) = attr_value(attrs, "rel") else {
        return;
    };
    let tokens: Vec<String> = rel
        .split_whitespace()
        .map(str::to_ascii_lowercase)
        .collect();
    let rank = if tokens.iter().any(|token| token == "icon") {
        u8::from(tokens.iter().any(|token| token == "shortcut"))
    } else if tokens
        .iter()
        .any(|token| token == "apple-touch-icon" || token == "apple-touch-icon-precomposed")
    {
        2u8
    } else {
        return;
    };
    let Some(href) = attr_value(attrs, "href").and_then(clean_url_text) else {
        return;
    };
    if meta
        .favicon
        .as_ref()
        .is_none_or(|(existing_rank, _)| rank < *existing_rank)
    {
        meta.favicon = Some((rank, href));
    }
}

fn attr_value<'a>(attrs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    attrs
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.as_str())
}

fn set_display(slot: &mut Option<String>, raw: &str, limit: usize) {
    if slot.is_none() {
        if let Some(value) = clean_display_text(raw, limit) {
            *slot = Some(value);
        }
    }
}

fn set_url(slot: &mut Option<String>, raw: &str) {
    if slot.is_none() {
        if let Some(value) = clean_url_text(raw) {
            *slot = Some(value);
        }
    }
}

fn parse_attributes(html: &str, start: usize) -> (Vec<(String, String)>, usize) {
    let bytes = html.as_bytes();
    let mut attrs = Vec::new();
    let mut i = start;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        if bytes[i] == b'>' {
            i += 1;
            break;
        }
        let name_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'>'
            && bytes[i] != b'/'
        {
            i += 1;
        }
        if i == name_start {
            i += 1;
            continue;
        }
        let name = html[name_start..i].to_ascii_lowercase();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut value = String::new();
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                i += 1;
                let value_start = i;
                while i < bytes.len() && bytes[i] != quote {
                    i += 1;
                }
                html[value_start..i].clone_into(&mut value);
                if i < bytes.len() {
                    i += 1;
                }
            } else {
                let value_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                html[value_start..i].clone_into(&mut value);
            }
        }
        attrs.push((name, value));
    }
    (attrs, i)
}

fn find_ci(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || from >= haystack.len() || haystack.len() - from < needle.len() {
        return None;
    }
    haystack[from..]
        .windows(needle.len())
        .position(|window| window.eq_ignore_ascii_case(needle))
        .map(|position| position + from)
}

fn find_closing_tag(html: &str, from: usize, tag: &str) -> usize {
    let bytes = html.as_bytes();
    let needle = format!("</{tag}");
    match find_ci(bytes, needle.as_bytes(), from) {
        Some(position) => find_ci(bytes, b">", position).map_or(bytes.len(), |end| end + 1),
        None => bytes.len(),
    }
}

fn read_raw_text(html: &str, from: usize, tag: &str) -> (String, usize) {
    let bytes = html.as_bytes();
    let needle = format!("</{tag}");
    match find_ci(bytes, needle.as_bytes(), from) {
        Some(position) => {
            let text = html[from..position].to_owned();
            let next = find_ci(bytes, b">", position).map_or(bytes.len(), |end| end + 1);
            (text, next)
        }
        None => (html[from..].to_owned(), bytes.len()),
    }
}

fn clean_display_text(raw: &str, limit: usize) -> Option<String> {
    let decoded = decode_entities(raw);
    let cleaned: String = decoded
        .chars()
        .map(|ch| {
            if ch.is_control() && !matches!(ch, '\n' | '\r' | '\t') {
                ' '
            } else {
                ch
            }
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        None
    } else {
        Some(collapsed.chars().take(limit).collect())
    }
}

fn clean_url_text(raw: &str) -> Option<String> {
    let decoded = decode_entities(raw);
    let trimmed = decoded.trim();
    if trimmed.is_empty()
        || trimmed.len() > 4_096
        || trimmed.chars().any(char::is_control)
        || trimmed.chars().any(char::is_whitespace)
    {
        return None;
    }
    Some(trimmed.to_owned())
}

fn resolve_http_url(base: &Url, raw: &str) -> Option<String> {
    let cleaned = clean_url_text(raw)?;
    let joined = base.join(&cleaned).ok()?;
    // Resolved metadata URLs are handed to the phone, so never point them at
    // loopback, private or link-local hosts either.
    if validate_public_url(&joined).is_err() {
        return None;
    }
    Some(joined.to_string())
}

fn decode_entities(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut output = String::with_capacity(input.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let rest = &bytes[i + 1..];
            if let Some(semicolon) = rest.iter().take(12).position(|&byte| byte == b';') {
                let entity = &input[i + 1..i + 1 + semicolon];
                if let Some(decoded) = decode_entity(entity) {
                    output.push_str(&decoded);
                    i += semicolon + 2;
                    continue;
                }
            }
        }
        if let Some(ch) = input[i..].chars().next() {
            output.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    output
}

#[allow(clippy::too_many_lines)]
fn decode_entity(entity: &str) -> Option<String> {
    if let Some(number) = entity.strip_prefix('#') {
        let value = if let Some(hex) = number
            .strip_prefix('x')
            .or_else(|| number.strip_prefix('X'))
        {
            u32::from_str_radix(hex, 16).ok()?
        } else {
            number.parse::<u32>().ok()?
        };
        let ch = char::from_u32(value).filter(|&ch| ch != '\0')?;
        return Some(ch.to_string());
    }
    let decoded = match entity {
        "amp" => "&",
        "lt" => "<",
        "gt" => ">",
        "quot" => "\"",
        "apos" => "'",
        "nbsp" | "ensp" | "emsp" | "thinsp" => " ",
        "ndash" => "–",
        "mdash" => "—",
        "hellip" => "…",
        "lsquo" => "‘",
        "rsquo" => "’",
        "sbquo" => "‚",
        "ldquo" => "“",
        "rdquo" => "”",
        "bdquo" => "„",
        "lsaquo" => "‹",
        "rsaquo" => "›",
        "laquo" => "«",
        "raquo" => "»",
        "copy" => "©",
        "reg" => "®",
        "trade" => "™",
        "euro" => "€",
        "pound" => "£",
        "yen" => "¥",
        "cent" => "¢",
        "sect" => "§",
        "para" => "¶",
        "middot" => "·",
        "bull" => "•",
        "deg" => "°",
        "plusmn" => "±",
        "times" => "×",
        "divide" => "÷",
        "frac12" => "½",
        "frac14" => "¼",
        "frac34" => "¾",
        "sup1" => "¹",
        "sup2" => "²",
        "sup3" => "³",
        "micro" => "µ",
        "ordf" => "ª",
        "ordm" => "º",
        "iexcl" => "¡",
        "iquest" => "¿",
        "permil" => "‰",
        "dagger" => "†",
        "Dagger" => "‡",
        "shy" => "",
        "aacute" => "á",
        "Aacute" => "Á",
        "eacute" => "é",
        "Eacute" => "É",
        "iacute" => "í",
        "Iacute" => "Í",
        "oacute" => "ó",
        "Oacute" => "Ó",
        "uacute" => "ú",
        "Uacute" => "Ú",
        "yacute" => "ý",
        "Yacute" => "Ý",
        "agrave" => "à",
        "Agrave" => "À",
        "egrave" => "è",
        "Egrave" => "È",
        "igrave" => "ì",
        "Igrave" => "Ì",
        "ograve" => "ò",
        "Ograve" => "Ò",
        "ugrave" => "ù",
        "Ugrave" => "Ù",
        "acirc" => "â",
        "Acirc" => "Â",
        "ecirc" => "ê",
        "Ecirc" => "Ê",
        "icirc" => "î",
        "Icirc" => "Î",
        "ocirc" => "ô",
        "Ocirc" => "Ô",
        "ucirc" => "û",
        "Ucirc" => "Û",
        "auml" => "ä",
        "Auml" => "Ä",
        "euml" => "ë",
        "Euml" => "Ë",
        "iuml" => "ï",
        "Iuml" => "Ï",
        "ouml" => "ö",
        "Ouml" => "Ö",
        "uuml" => "ü",
        "Uuml" => "Ü",
        "yuml" => "ÿ",
        "Yuml" => "Ÿ",
        "ntilde" => "ñ",
        "Ntilde" => "Ñ",
        "atilde" => "ã",
        "Atilde" => "Ã",
        "otilde" => "õ",
        "Otilde" => "Õ",
        "ccedil" => "ç",
        "Ccedil" => "Ç",
        "aring" => "å",
        "Aring" => "Å",
        "aelig" => "æ",
        "AElig" => "Æ",
        "oslash" => "ø",
        "Oslash" => "Ø",
        "szlig" => "ß",
        "oelig" => "œ",
        "OElig" => "Œ",
        "ecaron" => "ě",
        "Ecaron" => "Ě",
        "scaron" => "š",
        "Scaron" => "Š",
        "ccaron" => "č",
        "Ccaron" => "Č",
        "rcaron" => "ř",
        "Rcaron" => "Ř",
        "zcaron" => "ž",
        "Zcaron" => "Ž",
        "tcaron" => "ť",
        "Tcaron" => "Ť",
        "dcaron" => "ď",
        "Dcaron" => "Ď",
        "ncaron" => "ň",
        "Ncaron" => "Ň",
        "uring" => "ů",
        "Uring" => "Ů",
        _ => return None,
    };
    Some(decoded.to_owned())
}

/* ------------------------------------------------------------------------- */
/* Cache and rate limiting                                                   */
/* ------------------------------------------------------------------------- */

struct CacheEntry {
    preview: LinkPreview,
    expires_at: Instant,
    last_used: u64,
}

struct PreviewCache {
    entries: HashMap<String, CacheEntry>,
    capacity: usize,
    ttl: Duration,
    tick: u64,
}

impl PreviewCache {
    fn new(capacity: usize, ttl: Duration) -> Self {
        Self {
            entries: HashMap::new(),
            capacity: capacity.max(1),
            ttl,
            tick: 0,
        }
    }

    fn get(&mut self, key: &str, now: Instant) -> Option<LinkPreview> {
        let expired = self
            .entries
            .get(key)
            .is_some_and(|entry| entry.expires_at <= now);
        if expired {
            self.entries.remove(key);
            return None;
        }
        self.tick = self.tick.wrapping_add(1);
        let entry = self.entries.get_mut(key)?;
        entry.last_used = self.tick;
        Some(entry.preview.clone())
    }

    fn insert(&mut self, key: String, preview: LinkPreview, now: Instant) {
        self.entries.retain(|_, entry| entry.expires_at > now);
        if !self.entries.contains_key(&key) && self.entries.len() >= self.capacity {
            if let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(key, _)| key.clone())
            {
                self.entries.remove(&oldest);
            }
        }
        self.tick = self.tick.wrapping_add(1);
        self.entries.insert(
            key,
            CacheEntry {
                preview,
                expires_at: now + self.ttl,
                last_used: self.tick,
            },
        );
    }
}

struct ImageCacheEntry {
    image: CachedImage,
    expires_at: Instant,
    last_used: u64,
}

struct ImageCache {
    entries: HashMap<String, ImageCacheEntry>,
    capacity: usize,
    ttl: Duration,
    total_bytes_cap: usize,
    total_bytes: usize,
    tick: u64,
}

impl ImageCache {
    fn new(capacity: usize, ttl: Duration, total_bytes_cap: usize) -> Self {
        Self {
            entries: HashMap::new(),
            capacity: capacity.max(1),
            ttl,
            total_bytes_cap,
            total_bytes: 0,
            tick: 0,
        }
    }

    fn remove(&mut self, key: &str) -> Option<ImageCacheEntry> {
        let entry = self.entries.remove(key)?;
        self.total_bytes = self.total_bytes.saturating_sub(entry.image.bytes.len());
        Some(entry)
    }

    fn get(&mut self, key: &str, now: Instant) -> Option<CachedImage> {
        let expired = self
            .entries
            .get(key)
            .is_some_and(|entry| entry.expires_at <= now);
        if expired {
            self.remove(key);
            return None;
        }
        self.tick = self.tick.wrapping_add(1);
        let entry = self.entries.get_mut(key)?;
        entry.last_used = self.tick;
        Some(entry.image.clone())
    }

    fn insert(&mut self, key: String, image: CachedImage, now: Instant) {
        let expired: Vec<String> = self
            .entries
            .iter()
            .filter(|(_, entry)| entry.expires_at <= now)
            .map(|(key, _)| key.clone())
            .collect();
        for expired_key in expired {
            self.remove(&expired_key);
        }
        self.remove(&key);
        let size = image.bytes.len();
        if size > self.total_bytes_cap {
            return;
        }
        while self.entries.len() >= self.capacity
            || self.total_bytes.saturating_add(size) > self.total_bytes_cap
        {
            let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(key, _)| key.clone())
            else {
                break;
            };
            self.remove(&oldest);
        }
        self.tick = self.tick.wrapping_add(1);
        self.entries.insert(
            key,
            ImageCacheEntry {
                image,
                expires_at: now + self.ttl,
                last_used: self.tick,
            },
        );
        self.total_bytes = self.total_bytes.saturating_add(size);
    }
}

struct RateBucket {
    tokens: f64,
    last_refill: Instant,
}

struct RateLimiter {
    buckets: HashMap<String, RateBucket>,
    burst: f64,
    refill_per_sec: f64,
}

impl RateLimiter {
    fn new(burst: f64, refill_per_sec: f64) -> Self {
        Self {
            buckets: HashMap::new(),
            burst,
            refill_per_sec,
        }
    }

    fn allow(&mut self, key: &str, now: Instant) -> bool {
        if self.buckets.len() >= RATE_MAX_KEYS && !self.buckets.contains_key(key) {
            let stale: Vec<String> = self
                .buckets
                .iter()
                .filter(|(_, bucket)| {
                    now.duration_since(bucket.last_refill).as_secs_f64() * self.refill_per_sec
                        >= self.burst
                })
                .map(|(key, _)| key.clone())
                .collect();
            for stale_key in stale {
                self.buckets.remove(&stale_key);
            }
            if self.buckets.len() >= RATE_MAX_KEYS {
                // Evict only the least recently used bucket; clearing the whole
                // map would reset every account's quota.
                if let Some(victim) = self
                    .buckets
                    .iter()
                    .min_by_key(|(_, bucket)| bucket.last_refill)
                    .map(|(key, _)| key.clone())
                {
                    self.buckets.remove(&victim);
                }
            }
        }
        let bucket = self.buckets.entry(key.to_owned()).or_insert(RateBucket {
            tokens: self.burst,
            last_refill: now,
        });
        let elapsed = now
            .saturating_duration_since(bucket.last_refill)
            .as_secs_f64();
        bucket.tokens = (bucket.tokens + elapsed * self.refill_per_sec).min(self.burst);
        bucket.last_refill = now;
        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::StatusCode;

    fn preview_for(html: &str, url: &str) -> LinkPreview {
        let parsed = Url::parse(url).expect("url");
        parse_preview(html, &parsed, &parsed)
    }

    #[test]
    fn parses_open_graph_metadata_and_resolves_relative_urls() {
        let html = r#"<!doctype html>
        <html><head>
          <title>Fallback title</title>
          <meta property="og:title" content="Hello &amp; world">
          <meta property="og:description" content="A short description">
          <meta property="og:site_name" content="Example Site">
          <meta property="og:image" content="/img/hero.png">
          <meta property="og:type" content="article">
          <link rel="icon" href="favicon.png">
        </head><body><p>Body</p></body></html>"#;
        let preview = preview_for(html, "https://example.com/post/1");
        assert_eq!(preview.title.as_deref(), Some("Hello & world"));
        assert_eq!(preview.description.as_deref(), Some("A short description"));
        assert_eq!(preview.site_name.as_deref(), Some("Example Site"));
        assert_eq!(
            preview.image_url.as_deref(),
            Some("https://example.com/img/hero.png")
        );
        assert_eq!(
            preview.favicon_url.as_deref(),
            Some("https://example.com/post/favicon.png")
        );
        assert_eq!(preview.kind, PreviewKind::Article);
        assert_eq!(preview.url, "https://example.com/post/1");
        assert_eq!(preview.final_url, "https://example.com/post/1");
    }

    #[test]
    fn parses_twitter_card_fallbacks_and_protocol_relative_image() {
        let html = r#"<html><head>
          <meta name="twitter:title" content="Tweet title">
          <meta name="twitter:description" content="Tweet description">
          <meta name="twitter:image" content="//cdn.example.com/card.jpg">
          <meta name="twitter:site" content="@Example">
          <meta name="twitter:card" content="player">
        </head></html>"#;
        let preview = preview_for(html, "https://news.example.com/story");
        assert_eq!(preview.title.as_deref(), Some("Tweet title"));
        assert_eq!(preview.description.as_deref(), Some("Tweet description"));
        assert_eq!(preview.site_name.as_deref(), Some("Example"));
        assert_eq!(
            preview.image_url.as_deref(),
            Some("https://cdn.example.com/card.jpg")
        );
        assert!(preview.favicon_url.is_none());
        assert_eq!(preview.kind, PreviewKind::Video);
    }

    #[test]
    fn falls_back_to_title_and_meta_description_with_reversed_attributes() {
        let html = r#"<html><head>
          <!-- <meta property="og:title" content="Commented out"> -->
          <meta content="Plain description" name="DESCRIPTION">
          <title>  Page &amp; Title  </title>
          <link rel="apple-touch-icon" sizes="180x180" href="/apple-icon.png">
        </head></html>"#;
        let preview = preview_for(html, "https://example.org/a");
        assert_eq!(preview.title.as_deref(), Some("Page & Title"));
        assert_eq!(preview.description.as_deref(), Some("Plain description"));
        assert_eq!(
            preview.favicon_url.as_deref(),
            Some("https://example.org/apple-icon.png")
        );
        assert!(preview.image_url.is_none());
        assert_eq!(preview.kind, PreviewKind::Website);
    }

    #[test]
    fn relative_urls_resolve_against_base_and_reject_bad_schemes() {
        let html = r#"<html><head>
          <base href="https://cdn.example.net/assets/">
          <meta property="og:image" content="img/pic.png">
          <link rel="shortcut icon" href="data:image/png;base64,AAAA">
        </head></html>"#;
        let preview = preview_for(html, "https://example.net/page");
        assert_eq!(
            preview.image_url.as_deref(),
            Some("https://cdn.example.net/assets/img/pic.png")
        );
        assert!(preview.favicon_url.is_none());
    }

    #[test]
    fn absent_metadata_stays_null_and_malformed_markup_does_not_panic() {
        let html = "<html><head><meta property=og:title content=SingleQuotes><link rel='icon' href=/i.ico>";
        let preview = preview_for(html, "https://example.com/");
        assert_eq!(preview.title.as_deref(), Some("SingleQuotes"));
        assert_eq!(
            preview.favicon_url.as_deref(),
            Some("https://example.com/i.ico")
        );
        let empty = preview_for(
            "<html><body>nothing here</body></html>",
            "https://example.com/",
        );
        assert!(empty.title.is_none());
        assert!(empty.description.is_none());
        assert!(empty.site_name.is_none());
        assert!(empty.image_url.is_none());
        assert!(empty.favicon_url.is_none());
        assert_eq!(empty.kind, PreviewKind::Website);
    }

    #[test]
    fn rejects_private_metadata_urls_and_falls_back_to_next_image_candidate() {
        let html = r#"<html><head>
          <meta property="og:image" content="http://127.0.0.1/secret.png">
          <meta property="og:image:secure_url" content="https://cdn.example.com/real.jpg">
          <link rel="icon" href="http://169.254.169.254/favicon.ico">
        </head></html>"#;
        let preview = preview_for(html, "https://example.com/");
        assert_eq!(
            preview.image_url.as_deref(),
            Some("https://cdn.example.com/real.jpg")
        );
        assert!(preview.favicon_url.is_none());

        let local = preview_for(
            r#"<html><head><meta property="og:image" content="/img.png"></head></html>"#,
            "http://localhost/",
        );
        assert!(local.image_url.is_none());
    }

    #[test]
    fn decodes_entities_and_ignores_script_content() {
        let html = r#"<html><head>
          <script>var x = '<meta property="og:title" content="Fake">';</script>
          <meta property="og:title" content="Caf&#233; &#x2014; news">
          <meta property="og:description" content="Line one
            line two">
        </head></html>"#;
        let preview = preview_for(html, "https://example.com/");
        assert_eq!(preview.title.as_deref(), Some("Café — news"));
        assert_eq!(preview.description.as_deref(), Some("Line one line two"));
    }

    #[test]
    fn rejects_localhost_loopback_private_link_local_and_multicast_targets() {
        for raw in [
            "http://localhost/",
            "http://localhost:8080/admin",
            "http://printer.local/",
            "http://service.internal/",
            "http://intranet/",
            "http://127.0.0.1/",
            "http://[::1]/",
            "http://169.254.169.254/latest/meta-data",
            "http://10.0.0.1/",
            "http://172.16.0.1/",
            "http://192.168.1.1/",
            "http://0.0.0.0/",
            "http://0.1.2.3/",
            "http://100.64.0.1/",
            "http://224.0.0.1/",
            "http://255.255.255.255/",
            "http://[fc00::1]/",
            "http://[fe80::1]/",
            "http://[fe80::1%25eth0]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:169.254.169.254]/",
            "http://[::127.0.0.1]/",
            "http://[::ffff:0:127.0.0.1]/",
            "http://[2002:7f00:1::]/",
            "http://[2001::1]/",
            "http://[64:ff9b::7f00:1]/",
            "http://[64:ff9b:1::7f00:1]/",
            "http://[2001:2::1]/",
            "http://2130706433/",
            "http://0x7f000001/",
        ] {
            if let Ok(parsed) = Url::parse(raw) {
                assert!(
                    matches!(
                        validate_public_url(&parsed),
                        Err(PreviewError::BlockedHost | PreviewError::InvalidUrl)
                    ),
                    "{raw} must be blocked, got {:?}",
                    validate_public_url(&parsed)
                );
            }
            assert!(parse_request_url(raw).is_err(), "{raw} must be rejected");
        }
    }

    #[test]
    fn rejects_non_http_schemes_and_credentials() {
        for raw in [
            "file:///etc/passwd",
            "data:text/html,<h1>hi</h1>",
            "gopher://example.com/",
            "ftp://example.com/file",
            "javascript:alert(1)",
            "https://user:pass@example.com/",
            "https://user@example.com/",
            "not a url",
            "",
            // Scheme-less input goes through the same SSRF/credential guard.
            "localhost:8080/admin",
            "127.0.0.1:8080/admin",
            "10.0.0.5/secret",
            "192.168.1.10/",
            "example.com@127.0.0.1/",
        ] {
            assert!(parse_request_url(raw).is_err(), "{raw} must be rejected");
        }
    }

    #[test]
    fn accepts_public_http_and_https_targets() {
        for raw in [
            "https://example.com/path?q=1#fragment",
            "http://93.184.216.34/",
            "https://8.8.8.8:8443/x",
            "https://[2606:4700:4700::1111]/",
            // Scheme-less host.tld is treated as https.
            "example.com/path?q=1#fragment",
            "www.example.org",
            "//example.net/a",
        ] {
            let url = parse_request_url(raw).unwrap_or_else(|_| panic!("{raw}"));
            assert!(validate_public_url(&url).is_ok(), "{raw}");
        }
        let cleaned = parse_request_url("https://example.com/path?q=1#fragment").unwrap();
        assert_eq!(cleaned.as_str(), "https://example.com/path?q=1");
        let schemeless = parse_request_url("example.com/path?q=1#fragment").unwrap();
        assert_eq!(schemeless.as_str(), "https://example.com/path?q=1");
        let protocol_relative = parse_request_url("//example.net/a").unwrap();
        assert_eq!(protocol_relative.as_str(), "https://example.net/a");
    }

    #[test]
    fn redirect_to_private_targets_is_blocked() {
        let current = Url::parse("https://example.com/start").unwrap();
        for location in [
            "http://127.0.0.1/admin",
            "http://localhost/",
            "http://169.254.169.254/latest",
            "http://10.0.0.5/",
            "http://192.168.0.1/",
            "http://[::1]/",
            "file:///etc/passwd",
            "gopher://example.com/",
            "https://user:pass@example.com/",
        ] {
            assert!(
                resolve_redirect(&current, location).is_err(),
                "redirect to {location} must be rejected"
            );
        }
        let next = resolve_redirect(&current, "/next?x=1").unwrap();
        assert_eq!(next.as_str(), "https://example.com/next?x=1");
        let external = resolve_redirect(&current, "https://other.example/path").unwrap();
        assert_eq!(external.as_str(), "https://other.example/path");
    }

    #[test]
    fn resolved_addresses_must_all_be_public() {
        let public: SocketAddr = "93.184.216.34:443".parse().unwrap();
        let private: SocketAddr = "10.0.0.1:443".parse().unwrap();
        let loopback: SocketAddr = "127.0.0.1:80".parse().unwrap();
        assert!(resolved_addrs_are_public(&[public]));
        assert!(!resolved_addrs_are_public(&[public, private]));
        assert!(!resolved_addrs_are_public(&[loopback]));
        assert!(!resolved_addrs_are_public(&[]));
    }

    #[test]
    fn cache_serves_hits_evicts_lru_and_expires() {
        let mut cache = PreviewCache::new(2, Duration::from_secs(60));
        let now = Instant::now();
        let make = |url: &str| LinkPreview {
            url: url.to_owned(),
            final_url: url.to_owned(),
            title: Some(url.to_owned()),
            description: None,
            site_name: None,
            image_url: None,
            favicon_url: None,
            kind: PreviewKind::Website,
        };
        cache.insert("a".into(), make("a"), now);
        cache.insert("b".into(), make("b"), now);
        assert!(cache.get("a", now + Duration::from_secs(1)).is_some());
        cache.insert("c".into(), make("c"), now + Duration::from_secs(2));
        assert!(cache.get("a", now + Duration::from_secs(3)).is_some());
        assert!(cache.get("b", now + Duration::from_secs(3)).is_none());
        assert!(cache.get("c", now + Duration::from_secs(3)).is_some());
        assert!(cache.get("a", now + Duration::from_secs(120)).is_none());
    }

    #[test]
    fn rate_limiter_honors_burst_refill_and_refills_over_time() {
        let mut limiter = RateLimiter::new(2.0, 1.0);
        let now = Instant::now();
        assert!(limiter.allow("user:a", now));
        assert!(limiter.allow("user:a", now));
        assert!(!limiter.allow("user:a", now));
        // Another account has its own bucket.
        assert!(limiter.allow("user:b", now));
        assert!(limiter.allow("user:a", now + Duration::from_secs(1)));
    }

    #[test]
    fn cached_previews_do_not_charge_the_rate_limiter() {
        let limiter = Mutex::new(RateLimiter::new(1.0, 0.0));
        let now = Instant::now();
        // A cache hit is free even when the account's bucket is empty.
        for _ in 0..10 {
            assert_eq!(
                cache_hit_or_charge(Some("cached"), &limiter, "user:a", now),
                Ok(Some("cached"))
            );
        }
        // A miss consumes the one token, and the next miss is limited.
        assert_eq!(
            cache_hit_or_charge::<&str>(None, &limiter, "user:a", now),
            Ok(None)
        );
        assert_eq!(
            cache_hit_or_charge::<&str>(None, &limiter, "user:a", now),
            Err(())
        );
    }

    #[test]
    fn prefers_secure_url_and_https_for_the_preview_image() {
        let secure = r#"<html><head>
          <meta property="og:image" content="http://cdn.example.com/plain.jpg">
          <meta property="og:image:secure_url" content="https://cdn.example.com/secure.jpg">
        </head></html>"#;
        assert_eq!(
            preview_for(secure, "https://example.com/")
                .image_url
                .as_deref(),
            Some("https://cdn.example.com/secure.jpg")
        );

        let https_wins = r#"<html><head>
          <meta property="og:image" content="http://cdn.example.com/plain.jpg">
          <meta property="og:image:url" content="https://cdn.example.com/url.jpg">
        </head></html>"#;
        assert_eq!(
            preview_for(https_wins, "https://example.com/")
                .image_url
                .as_deref(),
            Some("https://cdn.example.com/url.jpg")
        );

        let only_http = r#"<html><head>
          <meta property="og:image" content="http://cdn.example.com/plain.jpg">
        </head></html>"#;
        assert_eq!(
            preview_for(only_http, "https://example.com/")
                .image_url
                .as_deref(),
            Some("http://cdn.example.com/plain.jpg")
        );
    }

    #[test]
    fn decodes_more_named_entities() {
        let html = r#"<html><head>
          <meta property="og:title" content="Caf&eacute; &amp; &scaron; &ecaron; &nbsp;&raquo; &quot;x&quot;">
          <meta property="og:description" content="&Aacute;&scaron;&Ccaron;&Rcaron;&Zcaron;&yacute;&iacute;&eacute;">
        </head></html>"#;
        let preview = preview_for(html, "https://example.com/");
        // The raw NBSP collapses to a single space by clean_display_text.
        assert_eq!(preview.title.as_deref(), Some("Café & š ě » \"x\""));
        assert_eq!(preview.description.as_deref(), Some("ÁšČŘŽýíé"));
    }

    #[test]
    fn decodes_windows_1252_windows_1250_and_iso_8859_2_html() {
        // Windows-1252 via Content-Type header (Café, em dash, euro sign).
        let html_1252 = r#"<html><head>
          <meta property="og:title" content="Café — €10">
        </head></html>"#;
        let (bytes_1252, _, _) = encoding_rs::WINDOWS_1252.encode(html_1252);
        let decoded_1252 = decode_html_body(&bytes_1252, "text/html; charset=\"windows-1252\"");
        assert_eq!(
            preview_for(&decoded_1252, "https://example.com/")
                .title
                .as_deref(),
            Some("Café — €10")
        );
        // Wrong default UTF-8 decode would have produced replacement characters.
        assert!(!decoded_1252.contains('\u{FFFD}'));

        // Windows-1250 (common Czech) sniffed from <meta charset>.
        let czech_1250 = "Příliš žluťoučký kůň úpěl ďábelské ódy: ěščřžýáíé";
        let html_1250 = format!(
            r#"<html><head><meta charset="windows-1250"><title>{czech_1250}</title></head></html>"#
        );
        let (bytes_1250, _, _) = encoding_rs::WINDOWS_1250.encode(&html_1250);
        let decoded_1250 = decode_html_body(&bytes_1250, "text/html");
        assert_eq!(
            preview_for(&decoded_1250, "https://example.com/")
                .title
                .as_deref(),
            Some(czech_1250)
        );
        assert!(!decoded_1250.contains('\u{FFFD}'));

        // ISO-8859-2 via http-equiv meta declaration, including ěščřžýáíé.
        let czech_8859 = "ěščřžýáíé ČŘŠŽĚ";
        let html_8859 = format!(
            r#"<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-2"><meta property="og:title" content="{czech_8859}"></head></html>"#
        );
        let (bytes_8859, _, _) = encoding_rs::ISO_8859_2.encode(&html_8859);
        let decoded_8859 = decode_html_body(&bytes_8859, "text/html");
        assert_eq!(
            preview_for(&decoded_8859, "https://example.com/")
                .title
                .as_deref(),
            Some(czech_8859)
        );
        assert!(!decoded_8859.contains('\u{FFFD}'));
    }

    #[test]
    fn image_allowlist_and_response_headers_are_strict() {
        assert_eq!(allowed_image_type("image/jpeg"), Some("image/jpeg"));
        assert_eq!(
            allowed_image_type("IMAGE/PNG; charset=binary"),
            Some("image/png")
        );
        assert_eq!(allowed_image_type("image/webp"), Some("image/webp"));
        assert_eq!(allowed_image_type("image/gif"), Some("image/gif"));
        assert_eq!(allowed_image_type("image/x-icon"), Some("image/x-icon"));
        assert_eq!(
            allowed_image_type("image/vnd.microsoft.icon"),
            Some("image/x-icon")
        );
        assert_eq!(allowed_image_type("text/html"), None);
        assert_eq!(allowed_image_type("image/svg+xml"), None);
        assert_eq!(allowed_image_type("application/octet-stream"), None);
        assert_eq!(allowed_image_type(""), None);

        let image = CachedImage {
            content_type: "image/png",
            bytes: Bytes::from_static(b"\x89PNG\r\n\x1a\nfake"),
        };
        let response = image_response(&image);
        assert_eq!(
            response
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            response
                .headers()
                .get(CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("private, max-age=1800")
        );
        assert_eq!(
            response
                .headers()
                .get("x-content-type-options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        let expected_len = image.bytes.len().to_string();
        assert_eq!(
            response
                .headers()
                .get(CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok()),
            Some(expected_len.as_str())
        );
    }

    #[tokio::test]
    async fn image_fetch_rejects_private_and_non_http_targets_before_connecting() {
        let loopback = Url::parse("http://127.0.0.1/pixel.png").unwrap();
        assert_eq!(fetch_image(&loopback).await, Err(PreviewError::BlockedHost));
        let metadata = Url::parse("http://169.254.169.254/latest").unwrap();
        assert_eq!(fetch_image(&metadata).await, Err(PreviewError::BlockedHost));
        let localhost = Url::parse("http://localhost/pixel.png").unwrap();
        assert_eq!(
            fetch_image(&localhost).await,
            Err(PreviewError::BlockedHost)
        );
        let file = Url::parse("file:///etc/passwd").unwrap();
        assert_eq!(fetch_image(&file).await, Err(PreviewError::InvalidUrl));
    }

    #[test]
    fn image_cache_honors_ttl_lru_and_memory_cap() {
        let make = |bytes: &[u8]| CachedImage {
            content_type: "image/png",
            bytes: Bytes::copy_from_slice(bytes),
        };
        let ttl = Duration::from_secs(60);
        let now = Instant::now();
        let mut cache = ImageCache::new(10, ttl, 10);
        cache.insert("a".into(), make(&[1, 2, 3, 4]), now);
        cache.insert("b".into(), make(&[1, 2, 3, 4]), now);
        assert!(cache.get("a", now + Duration::from_secs(1)).is_some());
        // Capacity is generous, but the 10-byte memory cap forces the oldest
        // (b) out to fit c.
        cache.insert(
            "c".into(),
            make(&[1, 2, 3, 4]),
            now + Duration::from_secs(2),
        );
        assert!(cache.get("b", now + Duration::from_secs(2)).is_none());
        assert!(cache.get("a", now + Duration::from_secs(2)).is_some());
        assert!(cache.get("c", now + Duration::from_secs(2)).is_some());
        // Oversized entries are served once but never cached.
        cache.insert("huge".into(), make(&[0; 11]), now + Duration::from_secs(3));
        assert!(cache.get("huge", now + Duration::from_secs(3)).is_none());
        // TTL expiry clears everything.
        assert!(cache.get("a", now + Duration::from_secs(120)).is_none());
    }

    #[test]
    fn upstream_conditions_map_to_gateway_or_payload_statuses() {
        assert_eq!(
            PreviewError::InvalidUrl.into_app_error().status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            PreviewError::BlockedHost.into_app_error().status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            PreviewError::NotFound.into_app_error().status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            PreviewError::NotHtml.into_app_error().status(),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(
            PreviewError::NotImage.into_app_error().status(),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(
            PreviewError::TooLarge.into_app_error().status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
        assert_eq!(
            PreviewError::ImageTooLarge.into_app_error().status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
        assert_eq!(
            PreviewError::Timeout.into_app_error().status(),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(
            PreviewError::TooManyRedirects.into_app_error().status(),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(
            PreviewError::Upstream.into_app_error().status(),
            StatusCode::BAD_GATEWAY
        );
    }
}
