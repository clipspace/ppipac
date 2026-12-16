//Co-created by ai DeepSeek V4.1 Flash 1017
//! Expo Updates protocol v1 manifest endpoint.
//!
//! The Android app ships `expo-updates`, which polls
//! `/api/v1/updates/manifest` with `expo-platform` and `expo-runtime-version`
//! headers. A JavaScript-only release is published as an *update*: one ~7 MB
//! Hermes bundle plus a few assets, instead of a 40 MB APK. The client downloads
//! it in the background and applies it on the next launch, with no Android
//! installer prompt.
//!
//! Native changes still go through the APK feed in `downloads.rs`; the runtime
//! version in the APK decides which updates it is allowed to run.
//!
//! Files live under `DOWNLOAD_DIR/ota/<runtime>/<platform>/`: `manifest.json`
//! plus the exported bundle and assets. `scripts/publish-ota.mjs` writes them.

use std::{io, path::Path};

use axum::{
    body::Body,
    extract::Path as UrlPath,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde_json::Value;

const PROTOCOL: &str = "1";
const BOUNDARY: &str = "ppipac-updates-boundary";

pub fn router() -> Router {
    Router::new()
        .route("/api/v1/updates/manifest", get(manifest))
        // The manifest's asset URLs are rewritten to this route so the bundle
        // travels through the API (which can gzip it) instead of a static file
        // server that may not compress `application/vnd.hbci`.
        .route(
            "/api/v1/updates/asset/{runtime}/{platform}/{*path}",
            get(asset),
        )
}

async fn manifest(headers: HeaderMap) -> Response {
    let platform = header(&headers, "expo-platform").unwrap_or("android");
    let Some(runtime) = header(&headers, "expo-runtime-version") else {
        return no_update();
    };
    let current = header(&headers, "expo-current-update-id");

    match read_manifest(&crate::downloads::directory(), platform, runtime, current).await {
        Ok(Some(json)) => multipart(json, runtime, platform, &headers),
        Ok(None) => no_update(),
        Err(error) => {
            tracing::warn!(%error, "could not read the update manifest");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn asset(
    UrlPath((runtime, platform, path)): UrlPath<(String, String, String)>,
    headers: HeaderMap,
) -> Response {
    if !valid_platform(&platform)
        || !valid_runtime(&runtime)
        || !crate::downloads::valid_ota_path(&path)
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let dir = crate::downloads::directory()
        .join("ota")
        .join(runtime)
        .join(platform);
    crate::downloads::serve_ota(&dir, &path, &headers).await
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name)?.to_str().ok()
}

/// `runtimeVersion` is developer-controlled but it is also a path segment.
pub(crate) fn valid_runtime(runtime: &str) -> bool {
    !runtime.is_empty()
        && runtime.len() <= 64
        && runtime
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

pub(crate) fn valid_platform(platform: &str) -> bool {
    matches!(platform, "android" | "ios")
}

async fn read_manifest(
    dir: &Path,
    platform: &str,
    runtime: &str,
    current: Option<&str>,
) -> io::Result<Option<String>> {
    if !valid_platform(platform) || !valid_runtime(runtime) {
        return Ok(None);
    }
    let path = dir
        .join("ota")
        .join(runtime)
        .join(platform)
        .join("manifest.json");
    let body = match tokio::fs::read_to_string(&path).await {
        Ok(body) => body,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let manifest: Value = serde_json::from_str(&body)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    // The client sends back the id it is running; serving that same manifest
    // again would make it download the bundle it already has.
    if current.is_some() && current == manifest.get("id").and_then(Value::as_str) {
        return Ok(None);
    }
    Ok(Some(body))
}

fn no_update() -> Response {
    let mut response = StatusCode::NO_CONTENT.into_response();
    response
        .headers_mut()
        .insert("expo-protocol-version", HeaderValue::from_static(PROTOCOL));
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn multipart(manifest: String, runtime: &str, platform: &str, headers: &HeaderMap) -> Response {
    // Point the bundle and assets at the API route, which can gzip the Hermes
    // bundle. The manifest hash is over the decompressed bytes, so the client
    // verifies the same content either way.
    let manifest = rewrite_asset_urls(&manifest, runtime, platform);
    // Protocol v1 answers with multipart/mixed: a `manifest` part and an
    // `extensions` part (empty asset headers are fine).
    let body = format!(
        "--{BOUNDARY}\r\n\
         Content-Disposition: form-data; name=\"manifest\"\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         \r\n\
         {manifest}\r\n\
         --{BOUNDARY}\r\n\
         Content-Disposition: form-data; name=\"extensions\"\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         \r\n\
         {{\"assetRequestHeaders\":{{}}}}\r\n\
         --{BOUNDARY}--\r\n"
    );
    let mut response = if crate::downloads::accepts_gzip(headers) {
        match crate::downloads::gzip_bytes(body.as_bytes()) {
            Some(encoded) if encoded.len() < body.len() => {
                let length = encoded.len();
                let mut response = Response::new(Body::from(encoded));
                response
                    .headers_mut()
                    .insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
                if let Ok(value) = HeaderValue::from_str(&length.to_string()) {
                    response.headers_mut().insert(header::CONTENT_LENGTH, value);
                }
                response
            }
            _ => Response::new(Body::from(body)),
        }
    } else {
        Response::new(Body::from(body))
    };
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("multipart/mixed; boundary=ppipac-updates-boundary"),
    );
    response
        .headers_mut()
        .insert(header::VARY, HeaderValue::from_static("accept-encoding"));
    response
        .headers_mut()
        .insert("expo-protocol-version", HeaderValue::from_static(PROTOCOL));
    response
        .headers_mut()
        .insert("expo-sfv-version", HeaderValue::from_static("0"));
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=0"),
    );
    response
}

/// Rewrite `/downloads/ota/<runtime>/<platform>/…` URLs to the API asset route,
/// keeping scheme and host. Anything that does not match is left alone.
fn rewrite_asset_urls(manifest: &str, runtime: &str, platform: &str) -> String {
    let Ok(mut value) = serde_json::from_str::<Value>(manifest) else {
        return manifest.to_owned();
    };
    let from = format!("/downloads/ota/{runtime}/{platform}/");
    let to = format!("/api/v1/updates/asset/{runtime}/{platform}/");
    fn walk(value: &mut Value, from: &str, to: &str) {
        match value {
            Value::String(text) => {
                if let Some((prefix, rest)) = text.split_once(from) {
                    *text = format!("{prefix}{to}{rest}");
                }
            }
            Value::Array(items) => items.iter_mut().for_each(|item| walk(item, from, to)),
            Value::Object(fields) => fields.values_mut().for_each(|item| walk(item, from, to)),
            _ => {}
        }
    }
    walk(&mut value, &from, &to);
    value.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    fn manifest_file(dir: &Path, runtime: &str, platform: &str, body: &[u8]) {
        let path = dir.join("ota").join(runtime).join(platform);
        std::fs::create_dir_all(&path).expect("manifest dir");
        std::fs::write(path.join("manifest.json"), body).expect("manifest");
    }

    #[tokio::test]
    async fn serves_only_the_matching_runtime_and_skips_the_current_update() {
        let dir = tempfile::tempdir().expect("temp dir");
        manifest_file(
            dir.path(),
            "0.4.20",
            "android",
            br#"{"id":"abc","runtimeVersion":"0.4.20"}"#,
        );

        let body = read_manifest(dir.path(), "android", "0.4.20", None)
            .await
            .expect("read")
            .expect("manifest");
        assert!(body.contains("\"abc\""));
        assert!(read_manifest(dir.path(), "android", "0.4.20", Some("abc"))
            .await
            .expect("read")
            .is_none());
        assert!(read_manifest(dir.path(), "android", "0.4.21", None)
            .await
            .expect("read")
            .is_none());
        assert!(read_manifest(dir.path(), "ios", "0.4.20", None)
            .await
            .expect("read")
            .is_none());
    }

    #[test]
    fn runtime_names_cannot_escape_the_ota_directory() {
        assert!(valid_runtime("0.4.20"));
        assert!(valid_runtime("2026-12-08_1"));
        assert!(!valid_runtime("../etc"));
        assert!(!valid_runtime("a/b"));
        assert!(!valid_runtime(""));
    }

    #[tokio::test]
    async fn multipart_contains_both_parts() {
        let response = multipart(
            r#"{"id":"abc"}"#.to_owned(),
            "0.4.20",
            "android",
            &HeaderMap::new(),
        );
        assert_eq!(response.headers()["expo-protocol-version"], "1");
        assert!(response.headers()[header::CONTENT_TYPE]
            .to_str()
            .expect("header")
            .starts_with("multipart/mixed; boundary="));
        let body = to_bytes(response.into_body(), 4096).await.expect("body");
        let text = String::from_utf8(body.to_vec()).expect("utf8");
        assert!(text.contains("name=\"manifest\""));
        assert!(text.contains("name=\"extensions\""));
        assert!(text.contains("{\"id\":\"abc\"}"));
        assert!(text.ends_with("--ppipac-updates-boundary--\r\n"));
    }

    #[test]
    fn asset_urls_move_to_the_api_route() {
        let manifest = r#"{
            "launchAsset": {"url": "https://ppipac.solta.tech/downloads/ota/0.4.20/android/_expo/static/js/android/index-abc.hbc"},
            "assets": [{"url": "https://ppipac.solta.tech/downloads/ota/0.4.20/android/assets/abc.png"}],
            "extra": {"scopeKey": "https://ppipac.solta.tech"}
        }"#;
        let rewritten = rewrite_asset_urls(manifest, "0.4.20", "android");
        assert!(rewritten.contains(
            "https://ppipac.solta.tech/api/v1/updates/asset/0.4.20/android/_expo/static/js/android/index-abc.hbc"
        ));
        assert!(rewritten.contains(
            "https://ppipac.solta.tech/api/v1/updates/asset/0.4.20/android/assets/abc.png"
        ));
        // The scope key is not an asset URL and must not move.
        assert!(rewritten.contains("\"scopeKey\":\"https://ppipac.solta.tech\""));
        // A different runtime keeps its original URL.
        let other = rewrite_asset_urls(manifest, "0.5.0", "android");
        assert!(other.contains("/downloads/ota/0.4.20/android/"));
    }

    #[tokio::test]
    async fn manifest_is_gzipped_only_when_accepted() {
        use std::io::Read;

        let mut headers = HeaderMap::new();
        headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("gzip"));
        let response = multipart(r#"{"id":"abc"}"#.to_owned(), "0.4.20", "android", &headers);
        assert_eq!(response.headers()[header::CONTENT_ENCODING], "gzip");
        assert_eq!(response.headers()[header::VARY], "accept-encoding");
        let declared: usize = response.headers()[header::CONTENT_LENGTH]
            .to_str()
            .expect("header")
            .parse()
            .expect("number");
        let encoded = to_bytes(response.into_body(), 4096).await.expect("body");
        assert_eq!(
            declared,
            encoded.len(),
            "content-length must describe the encoded body"
        );
        let mut decoded = String::new();
        flate2::read::GzDecoder::new(&encoded[..])
            .read_to_string(&mut decoded)
            .expect("gunzip");
        assert!(decoded.contains("{\"id\":\"abc\"}"));

        let plain = multipart(
            r#"{"id":"abc"}"#.to_owned(),
            "0.4.20",
            "android",
            &HeaderMap::new(),
        );
        assert!(plain.headers().get(header::CONTENT_ENCODING).is_none());
        let body = to_bytes(plain.into_body(), 4096).await.expect("body");
        assert!(String::from_utf8(body.to_vec())
            .expect("utf8")
            .contains("name=\"manifest\""));
    }
}
