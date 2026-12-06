//Co-created by ai DeepSeek V4.1 Flash 1017
//! Self-update downloads served by the API itself.
//!
//! The Android client fetches `<server>/downloads/latest.json` and then the
//! APK from the same origin. Serving both from the API means the update works
//! on whatever address the client already uses (Tailscale, LAN, tunnel or the
//! public domain) instead of depending on a separate web server.
//!
//! Files live in `DOWNLOAD_DIR` (default `./downloads`). Only `latest.json`
//! and `*.apk` files with a conservative name are served: no directories, no
//! dots at the start, no traversal.

use std::{
    io,
    path::{Path, PathBuf},
};

use axum::{
    body::Body,
    extract::Path as UrlPath,
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use bytes::Bytes;
use futures_util::{stream, Stream};
use tokio::io::AsyncReadExt;

const APK_TYPE: &str = "application/vnd.android.package-archive";
const CHUNK: usize = 64 * 1024;

/// Directory configured by `DOWNLOAD_DIR`, falling back to `./downloads`
/// next to the server process.
pub fn directory() -> PathBuf {
    std::env::var_os("DOWNLOAD_DIR")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| PathBuf::from("downloads"))
}

pub fn router() -> Router {
    Router::new()
        .route("/downloads/latest.json", get(latest))
        .route("/downloads/{file}", get(apk))
}

async fn latest() -> Response {
    serve(&directory(), "latest.json").await
}

async fn apk(UrlPath(file): UrlPath<String>) -> Response {
    if !valid_apk_name(&file) {
        return StatusCode::NOT_FOUND.into_response();
    }
    serve(&directory(), &file).await
}

fn valid_apk_name(name: &str) -> bool {
    name.len() > 4
        && name.ends_with(".apk")
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

async fn serve(dir: &Path, name: &str) -> Response {
    if name != "latest.json" && !valid_apk_name(name) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let path = dir.join(name);
    // Resolve symlinks once and refuse anything that escapes DOWNLOAD_DIR. The
    // download directory can be group-writable, so a stray symlink named
    // `*.apk` must not become a read of an arbitrary host file.
    let (Ok(root), Ok(resolved)) = (
        tokio::fs::canonicalize(dir).await,
        tokio::fs::canonicalize(&path).await,
    ) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !resolved.starts_with(&root) {
        tracing::warn!(file = %path.display(), "download file resolves outside DOWNLOAD_DIR");
        return StatusCode::NOT_FOUND.into_response();
    }
    let metadata = match tokio::fs::metadata(&resolved).await {
        Ok(metadata) if metadata.is_file() => metadata,
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let file = match tokio::fs::File::open(&resolved).await {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return StatusCode::NOT_FOUND.into_response();
        }
        Err(error) => {
            tracing::warn!(%error, file = %path.display(), "download file could not be opened");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };

    let is_json = name.ends_with(".json");
    let body = Body::from_stream(file_stream(file));
    let mut response = body.into_response();
    if let Some(length) = HeaderValue::from_str(&metadata.len().to_string()).ok() {
        response
            .headers_mut()
            .insert(header::CONTENT_LENGTH, length);
    }
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(if is_json {
            "application/json"
        } else {
            APK_TYPE
        }),
    );
    // Release files are versioned, but `latest.json` and the `-latest` alias
    // change in place.
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if is_json || name.contains("latest") {
            "no-cache"
        } else {
            "public, max-age=300"
        }),
    );
    response
}

/// Stream the file in fixed chunks so a 100 MB APK never has to fit in memory.
fn file_stream(file: tokio::fs::File) -> impl Stream<Item = Result<Bytes, io::Error>> {
    stream::unfold(file, |mut file| async move {
        let mut buffer = vec![0_u8; CHUNK];
        match file.read(&mut buffer).await {
            Ok(0) => None,
            Ok(read) => {
                buffer.truncate(read);
                Some((Ok(Bytes::from(buffer)), file))
            }
            Err(error) => Some((Err(error), file)),
        }
    })
}

/// The router is stateless, so tests exercise `serve` directly against a
/// temporary directory instead of racing on a process-wide env var.
#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    #[test]
    fn apk_names_are_conservative() {
        assert!(valid_apk_name("ppipac-mobile-0.2.2-beta.apk"));
        assert!(valid_apk_name("ppipac-mobile-latest.apk"));
        assert!(!valid_apk_name("app.apk/../secret"));
        assert!(!valid_apk_name("../app.apk"));
        assert!(!valid_apk_name(".hidden.apk"));
        assert!(!valid_apk_name("latest.json"));
        assert!(!valid_apk_name("app.apk "));
    }

    #[tokio::test]
    async fn serves_latest_json_and_apks() {
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(
            dir.path().join("latest.json"),
            br#"{"version":"0.2.2","versionCode":5}"#,
        )
        .expect("manifest");
        std::fs::write(dir.path().join("app.apk"), b"apk-bytes").expect("apk");

        let json = serve(dir.path(), "latest.json").await;
        assert_eq!(json.status(), StatusCode::OK);
        assert_eq!(json.headers()[header::CONTENT_TYPE], "application/json");
        assert_eq!(json.headers()[header::CACHE_CONTROL], "no-cache");
        assert_eq!(json.headers()[header::CONTENT_LENGTH], "35");
        let body = to_bytes(json.into_body(), 1024).await.expect("body");
        assert_eq!(&body[..], br#"{"version":"0.2.2","versionCode":5}"#);

        let apk = serve(dir.path(), "app.apk").await;
        assert_eq!(apk.status(), StatusCode::OK);
        assert_eq!(apk.headers()[header::CONTENT_TYPE], APK_TYPE);
        let body = to_bytes(apk.into_body(), 1024).await.expect("body");
        assert_eq!(&body[..], b"apk-bytes");
    }

    #[tokio::test]
    async fn missing_or_unsafe_files_are_not_served() {
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(dir.path().join("secret.txt"), b"nope").expect("file");

        assert_eq!(
            serve(dir.path(), "missing.apk").await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            serve(dir.path(), "secret.txt").await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            serve(dir.path(), "..").await.status(),
            StatusCode::NOT_FOUND
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn symlinks_out_of_the_download_directory_are_not_served() {
        let dir = tempfile::tempdir().expect("temp dir");
        let outside = tempfile::tempdir().expect("outside dir");
        let secret = outside.path().join("secret.apk");
        std::fs::write(&secret, b"not yours").expect("secret");
        std::os::unix::fs::symlink(&secret, dir.path().join("evil.apk")).expect("symlink");

        let response = serve(dir.path(), "evil.apk").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
}
