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
//!
//! APKs are served with byte-range support. A phone that loses the network
//! halfway through a 40 MB download must be able to ask for the rest with
//! `Range: bytes=<offset>-` instead of starting from zero. The body is always
//! streamed, never buffered: a range only moves the read offset and caps how
//! much is read.

use std::{
    io,
    path::{Path, PathBuf},
};

use axum::{
    body::Body,
    extract::Path as UrlPath,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use bytes::Bytes;
use futures_util::{stream, Stream};
use tokio::io::{AsyncReadExt, AsyncSeekExt, Take};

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

async fn latest(headers: HeaderMap) -> Response {
    serve(&directory(), "latest.json", range_header(&headers)).await
}

async fn apk(UrlPath(file): UrlPath<String>, headers: HeaderMap) -> Response {
    if !valid_apk_name(&file) {
        return StatusCode::NOT_FOUND.into_response();
    }
    serve(&directory(), &file, range_header(&headers)).await
}

fn range_header(headers: &HeaderMap) -> Option<&str> {
    headers.get(header::RANGE)?.to_str().ok()
}

/// What a `Range` request asked for, after being checked against the file size.
///
/// Only single ranges are answered. A multi-range request is legal HTTP, but the
/// answer would be a `multipart/byteranges` body that no updater asks for and
/// that would be easy to get subtly wrong; RFC 9110 allows ignoring the header
/// and sending the whole file, which is what happens here.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RangeRequest {
    /// No usable range: answer `200` with the whole file.
    Full,
    /// Satisfiable inclusive byte indices, already clamped to the file length.
    Partial { start: u64, end: u64 },
    /// Syntactically a range, but outside the file: answer `416`.
    Unsatisfiable,
}

fn parse_range(header: Option<&str>, len: u64) -> RangeRequest {
    let Some(value) = header else {
        return RangeRequest::Full;
    };
    let Some((unit, spec)) = value.split_once('=') else {
        return RangeRequest::Full;
    };
    if !unit.trim().eq_ignore_ascii_case("bytes") || spec.contains(',') {
        return RangeRequest::Full;
    }
    let spec = spec.trim();
    let Some((first, last)) = spec.split_once('-') else {
        return RangeRequest::Full;
    };
    let number = |value: &str| value.trim().parse::<u64>().ok();
    let (start, end) = match (first.trim(), last.trim()) {
        // `bytes=-` is not a range.
        ("", "") => return RangeRequest::Full,
        // `bytes=-N`: the last N bytes. N == 0 selects nothing.
        ("", suffix) => {
            let Some(suffix) = number(suffix) else {
                return RangeRequest::Full;
            };
            if suffix == 0 || len == 0 {
                return RangeRequest::Unsatisfiable;
            }
            (len.saturating_sub(suffix), len - 1)
        }
        // `bytes=N-`: from N to the end.
        (start, "") => {
            let Some(start) = number(start) else {
                return RangeRequest::Full;
            };
            if start >= len {
                return RangeRequest::Unsatisfiable;
            }
            (start, len - 1)
        }
        // `bytes=N-M`: clamped to the last byte, per RFC 9110.
        (start, end) => {
            let (Some(start), Some(end)) = (number(start), number(end)) else {
                return RangeRequest::Full;
            };
            if start > end || start >= len {
                return RangeRequest::Unsatisfiable;
            }
            (start, end.min(len - 1))
        }
    };
    RangeRequest::Partial { start, end }
}

fn valid_apk_name(name: &str) -> bool {
    name.len() > 4
        && name.ends_with(".apk")
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

async fn serve(dir: &Path, name: &str, range: Option<&str>) -> Response {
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
    let mut file = match tokio::fs::File::open(&resolved).await {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return StatusCode::NOT_FOUND.into_response();
        }
        Err(error) => {
            tracing::warn!(%error, file = %path.display(), "download file could not be opened");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };

    let length = metadata.len();
    let requested = parse_range(range, length);
    // A range with no bytes to send never opens a body.
    let unsatisfiable = requested == RangeRequest::Unsatisfiable;
    let mut content_range = None;
    if let RangeRequest::Partial { start, end } = requested {
        content_range = Some(format!("bytes {start}-{end}/{length}"));
        if start > 0 {
            if let Err(error) = file.seek(io::SeekFrom::Start(start)).await {
                tracing::warn!(%error, file = %path.display(), "download file could not be seeked");
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
        }
    }
    let body_length = match requested {
        RangeRequest::Full => length,
        RangeRequest::Partial { start, end } => end - start + 1,
        RangeRequest::Unsatisfiable => 0,
    };

    let is_json = name.ends_with(".json");
    let mut response = if unsatisfiable {
        // RFC 9110 §14.4: an unsatisfied range is `416` and says how long the
        // file actually is, so the client can restart cleanly.
        let mut response = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
        if let Ok(value) = HeaderValue::from_str(&format!("bytes */{length}")) {
            response.headers_mut().insert(header::CONTENT_RANGE, value);
        }
        response
    } else {
        Body::from_stream(file_stream(file.take(body_length))).into_response()
    };
    if !unsatisfiable {
        if let Ok(value) = HeaderValue::from_str(&body_length.to_string()) {
            response.headers_mut().insert(header::CONTENT_LENGTH, value);
        }
        if let Some(content_range) = content_range {
            if let Ok(value) = HeaderValue::from_str(&content_range) {
                response.headers_mut().insert(header::CONTENT_RANGE, value);
            }
            *response.status_mut() = StatusCode::PARTIAL_CONTENT;
        }
    }
    // Say so on every answer, including a full one: that is the signal the
    // updater checks before it decides a partial can be continued.
    response
        .headers_mut()
        .insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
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
/// `take` caps the reader at the requested range length.
fn file_stream(reader: Take<tokio::fs::File>) -> impl Stream<Item = Result<Bytes, io::Error>> {
    stream::unfold(reader, |mut reader| async move {
        let mut buffer = vec![0_u8; CHUNK];
        match reader.read(&mut buffer).await {
            Ok(0) => None,
            Ok(read) => {
                buffer.truncate(read);
                Some((Ok(Bytes::from(buffer)), reader))
            }
            Err(error) => Some((Err(error), reader)),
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

        let json = serve(dir.path(), "latest.json", None).await;
        assert_eq!(json.status(), StatusCode::OK);
        assert_eq!(json.headers()[header::CONTENT_TYPE], "application/json");
        assert_eq!(json.headers()[header::CACHE_CONTROL], "no-cache");
        assert_eq!(json.headers()[header::CONTENT_LENGTH], "35");
        assert_eq!(json.headers()[header::ACCEPT_RANGES], "bytes");
        let body = to_bytes(json.into_body(), 1024).await.expect("body");
        assert_eq!(&body[..], br#"{"version":"0.2.2","versionCode":5}"#);

        let apk = serve(dir.path(), "app.apk", None).await;
        assert_eq!(apk.status(), StatusCode::OK);
        assert_eq!(apk.headers()[header::CONTENT_TYPE], APK_TYPE);
        assert_eq!(apk.headers()[header::ACCEPT_RANGES], "bytes");
        let body = to_bytes(apk.into_body(), 1024).await.expect("body");
        assert_eq!(&body[..], b"apk-bytes");
    }

    #[tokio::test]
    async fn missing_or_unsafe_files_are_not_served() {
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(dir.path().join("secret.txt"), b"nope").expect("file");

        assert_eq!(
            serve(dir.path(), "missing.apk", None).await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            serve(dir.path(), "secret.txt", None).await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            serve(dir.path(), "..", None).await.status(),
            StatusCode::NOT_FOUND
        );
    }

    /// 20 bytes: position 0..=19, so `bytes=5-9` is the literal slice `56789`.
    const RANGE_BODY: &[u8] = b"0123456789abcdefghij";

    /// What `serve` answered, with the stream already collected. `Response` is
    /// not `Clone` and `Body` cannot be read twice, so the tests keep the parts.
    struct Answer {
        status: StatusCode,
        headers: HeaderMap,
    }

    impl Answer {
        fn status(&self) -> StatusCode {
            self.status
        }

        fn headers(&self) -> &HeaderMap {
            &self.headers
        }
    }

    async fn ranged(range: &str) -> (Answer, Vec<u8>) {
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(dir.path().join("app.apk"), RANGE_BODY).expect("apk");
        let response = serve(dir.path(), "app.apk", Some(range)).await;
        let status = response.status();
        let headers = response.headers().clone();
        let body = to_bytes(response.into_body(), 4096)
            .await
            .expect("body")
            .to_vec();
        (Answer { status, headers }, body)
    }

    #[tokio::test]
    async fn a_full_request_is_still_200() {
        let (response, body) = ranged("").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_LENGTH], "20");
        assert!(response.headers().get(header::CONTENT_RANGE).is_none());
        assert_eq!(body, RANGE_BODY);
    }

    #[tokio::test]
    async fn an_open_ended_range_returns_206_from_zero() {
        let (response, body) = ranged("bytes=0-").await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 0-19/20");
        assert_eq!(response.headers()[header::CONTENT_LENGTH], "20");
        assert_eq!(body, RANGE_BODY);
    }

    #[tokio::test]
    async fn a_mid_file_range_returns_exactly_that_slice() {
        let (response, body) = ranged("bytes=5-9").await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 5-9/20");
        assert_eq!(response.headers()[header::CONTENT_LENGTH], "5");
        assert_eq!(body, b"56789");

        // The tail open-ended range is what a paused download asks for.
        let (response, body) = ranged("bytes=10-").await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 10-19/20");
        assert_eq!(body, b"abcdefghij");

        // A single byte is a legal range too.
        let (response, body) = ranged("bytes=0-0").await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 0-0/20");
        assert_eq!(body, b"0");
    }

    #[tokio::test]
    async fn a_range_past_the_end_is_clamped_to_the_file() {
        let (response, body) = ranged("bytes=15-999").await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 15-19/20");
        assert_eq!(body, b"fghij");
    }

    #[tokio::test]
    async fn a_suffix_range_returns_the_last_bytes() {
        let (response, body) = ranged("bytes=-5").await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 15-19/20");
        assert_eq!(response.headers()[header::CONTENT_LENGTH], "5");
        assert_eq!(body, b"fghij");

        // A suffix longer than the file is the whole file, not an error.
        let (response, body) = ranged("bytes=-500").await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 0-19/20");
        assert_eq!(body, RANGE_BODY);
    }

    #[tokio::test]
    async fn an_unsatisfiable_range_is_416_with_the_file_length() {
        for range in ["bytes=20-", "bytes=50-60", "bytes=-0"] {
            let (response, body) = ranged(range).await;
            assert_eq!(
                response.status(),
                StatusCode::RANGE_NOT_SATISFIABLE,
                "{range}"
            );
            assert_eq!(
                response.headers()[header::CONTENT_RANGE],
                "bytes */20",
                "{range}"
            );
            assert!(body.is_empty(), "{range}");
        }

        // A zero-length file cannot satisfy any range either.
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(dir.path().join("empty.apk"), b"").expect("empty");
        let response = serve(dir.path(), "empty.apk", Some("bytes=0-")).await;
        assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes */0");
    }

    #[tokio::test]
    async fn unusable_range_headers_fall_back_to_the_whole_file() {
        // Multi-range would need multipart/byteranges; unknown units, malformed
        // numbers and empty specs are ignored. None of them may 500.
        for range in [
            "bytes=0-1,4-5",
            "items=0-1",
            "bytes=abc-def",
            "bytes=-",
            "bytes",
            "nonsense",
        ] {
            let (response, body) = ranged(range).await;
            assert_eq!(response.status(), StatusCode::OK, "{range}");
            assert_eq!(body, RANGE_BODY, "{range}");
        }
    }

    #[test]
    fn ranges_are_parsed_against_the_file_length() {
        assert_eq!(parse_range(None, 100), RangeRequest::Full);
        assert_eq!(
            parse_range(Some("bytes=0-"), 100),
            RangeRequest::Partial { start: 0, end: 99 }
        );
        assert_eq!(
            parse_range(Some("Bytes=10-19"), 100),
            RangeRequest::Partial { start: 10, end: 19 }
        );
        assert_eq!(
            parse_range(Some("bytes=-10"), 100),
            RangeRequest::Partial { start: 90, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=99-1000"), 100),
            RangeRequest::Partial { start: 99, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=100-"), 100),
            RangeRequest::Unsatisfiable
        );
        assert_eq!(
            parse_range(Some("bytes=20-10"), 100),
            RangeRequest::Unsatisfiable
        );
        assert_eq!(
            parse_range(Some("bytes=-0"), 100),
            RangeRequest::Unsatisfiable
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

        let response = serve(dir.path(), "evil.apk", None).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        // A traversal attempt never even reaches the filesystem: the name check
        // rejects the slash before `valid_apk_name` would allow a lookup.
        let response = serve(dir.path(), "../secret.apk", None).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
}
