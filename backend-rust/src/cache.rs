//! Slow-network response caching: compact ETags, `If-None-Match` -> 304 and
//! `Cache-Control` policy for API pages, media and static showcase files.
//!
//! Layer order matters: this middleware runs **inside** `CompressionLayer`,
//! so the ETag is computed over the canonical uncompressed body and the same
//! tag matches regardless of the client's `Accept-Encoding`. Compressed
//! responses carry `Vary: Accept-Encoding` from tower-http.

use axum::{
    body::Body,
    extract::Request,
    http::{header, HeaderMap, Method, StatusCode},
    middleware::Next,
    response::Response,
};
use sha2::{Digest, Sha256};

const MAX_CACHEABLE_BODY: usize = 32 * 1024 * 1024;

/// Strong ETag derived from the response body (SHA-256, 128-bit hex).
pub fn etag_for(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(34);
    hex.push('"');
    for byte in &digest[..16] {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex.push('"');
    hex
}

/// RFC 9110 weak comparison for `If-None-Match` lists (`*` matches anything).
pub fn if_none_match(headers: &HeaderMap, etag: &str) -> bool {
    let Some(value) = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    let target = etag.trim_start_matches("W/");
    value.split(',').any(|candidate| {
        let candidate = candidate.trim();
        candidate == "*" || candidate.trim_start_matches("W/") == target
    })
}

fn cache_control_for(path: &str, content_type: &str) -> &'static str {
    if path.starts_with("/api/") {
        "private, max-age=0, must-revalidate"
    } else if content_type.starts_with("text/html") || path.ends_with(".html") {
        // Entry document must revalidate so deploys are picked up immediately.
        "no-cache"
    } else {
        // Showcase assets (photos, video, fonts, icons, JS/CSS) are immutable.
        "public, max-age=31536000, immutable"
    }
}

/// Central cache middleware for GET/HEAD 200 responses.
pub async fn cache_middleware(req: Request, next: Next) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let request_headers = req.headers().clone();

    if method != Method::GET && method != Method::HEAD {
        return next.run(req).await;
    }
    // SSE must stream; never buffer it.
    if path.ends_with("/events") {
        return next.run(req).await;
    }

    let response = next.run(req).await;
    if response.status() != StatusCode::OK {
        return response;
    }
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    if content_type.starts_with("text/event-stream") {
        return response;
    }

    let (mut parts, body) = response.into_parts();
    let bytes = match axum::body::to_bytes(body, MAX_CACHEABLE_BODY).await {
        Ok(bytes) => bytes,
        Err(_) => {
            parts.status = StatusCode::INTERNAL_SERVER_ERROR;
            return Response::from_parts(parts, Body::empty());
        }
    };

    let etag = parts
        .headers
        .get(header::ETAG)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .unwrap_or_else(|| etag_for(&bytes));

    let cache_control = parts
        .headers
        .get(header::CACHE_CONTROL)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .unwrap_or_else(|| cache_control_for(&path, &content_type).to_string());

    if if_none_match(&request_headers, &etag) {
        let mut not_modified = Response::new(Body::empty());
        *not_modified.status_mut() = StatusCode::NOT_MODIFIED;
        not_modified
            .headers_mut()
            .insert(header::ETAG, etag.parse().expect("valid header"));
        not_modified.headers_mut().insert(
            header::CACHE_CONTROL,
            cache_control.parse().expect("valid header"),
        );
        return not_modified;
    }

    parts
        .headers
        .insert(header::ETAG, etag.parse().expect("valid header"));
    parts.headers.insert(
        header::CACHE_CONTROL,
        cache_control.parse().expect("valid header"),
    );
    let len = bytes.len();
    parts.headers.insert(
        header::CONTENT_LENGTH,
        len.to_string().parse().expect("valid header"),
    );
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(bytes)
    };
    Response::from_parts(parts, body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn etag_is_stable_strong_and_quoted() {
        let a = etag_for(b"orbit");
        let b = etag_for(b"orbit");
        let c = etag_for(b"orbit!");
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert!(a.starts_with('"') && a.ends_with('"'));
        assert_eq!(a.len(), 34);
    }

    #[test]
    fn if_none_match_handles_lists_weak_and_star() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::IF_NONE_MATCH,
            "\"other\", W/\"abc\"".parse().unwrap(),
        );
        assert!(if_none_match(&headers, "\"abc\""));
        assert!(!if_none_match(&headers, "\"zzz\""));
        headers.insert(header::IF_NONE_MATCH, "*".parse().unwrap());
        assert!(if_none_match(&headers, "\"anything\""));
    }
}
