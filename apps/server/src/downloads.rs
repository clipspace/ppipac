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
    io::{self, Write},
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
use flate2::{write::GzEncoder, Compression};
use futures_util::{stream, Stream};
use tokio::io::{AsyncReadExt, AsyncSeekExt, Take};

const APK_TYPE: &str = "application/vnd.android.package-archive";
const CHUNK: usize = 64 * 1024;
/// Compressing a file means holding both copies in memory for a moment. The
/// OTA bundle is ~7 MB; this cap keeps a stray huge file from becoming a memory
/// spike while still leaving room for years of bundle growth.
const MAX_COMPRESS: u64 = 64 * 1024 * 1024;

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
        // Expo OTA files (bundle, assets) live under `ota/<runtime>/<platform>`.
        // The proxy may serve them statically too; this route is the origin
        // that can gzip the Hermes bundle on the fly.
        .route("/downloads/ota/{runtime}/{platform}/{*path}", get(ota))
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

async fn ota(
    UrlPath((runtime, platform, path)): UrlPath<(String, String, String)>,
    headers: HeaderMap,
) -> Response {
    if !crate::updates::valid_platform(&platform)
        || !crate::updates::valid_runtime(&runtime)
        || !valid_ota_path(&path)
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let dir = directory().join("ota").join(runtime).join(platform);
    serve_ota(&dir, &path, &headers).await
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

/// Resolve `relative` inside `dir` and open it, refusing anything that escapes.
/// The download directory can be group-writable, so a stray symlink must not
/// become a read of an arbitrary host file.
async fn open_under(
    dir: &Path,
    relative: &str,
) -> Result<(PathBuf, tokio::fs::File, u64), Response> {
    let path = dir.join(relative);
    let (Ok(root), Ok(resolved)) = (
        tokio::fs::canonicalize(dir).await,
        tokio::fs::canonicalize(&path).await,
    ) else {
        return Err(StatusCode::NOT_FOUND.into_response());
    };
    if !resolved.starts_with(&root) {
        tracing::warn!(file = %path.display(), "download file resolves outside DOWNLOAD_DIR");
        return Err(StatusCode::NOT_FOUND.into_response());
    }
    let metadata = match tokio::fs::metadata(&resolved).await {
        Ok(metadata) if metadata.is_file() => metadata,
        _ => return Err(StatusCode::NOT_FOUND.into_response()),
    };
    let file = match tokio::fs::File::open(&resolved).await {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Err(StatusCode::NOT_FOUND.into_response());
        }
        Err(error) => {
            tracing::warn!(%error, file = %path.display(), "download file could not be opened");
            return Err(StatusCode::INTERNAL_SERVER_ERROR.into_response());
        }
    };
    Ok((resolved, file, metadata.len()))
}

async fn serve(dir: &Path, name: &str, range: Option<&str>) -> Response {
    if name != "latest.json" && !valid_apk_name(name) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let (_path, file, length) = match open_under(dir, name).await {
        Ok(opened) => opened,
        Err(response) => return response,
    };
    let is_json = name.ends_with(".json");
    let content_type = if is_json {
        "application/json"
    } else {
        APK_TYPE
    };
    let cache = if is_json || name.contains("latest") {
        "no-cache"
    } else {
        "public, max-age=300"
    };
    ranged(file, length, range, content_type, cache).await
}

/// Serve an OTA file, gzip-encoding it when the client accepts that and the
/// file is worth compressing.
///
/// expo-updates hashes the *decompressed* bytes against the manifest, so gzip
/// is transparent by construction as long as the body decodes exactly. Two
/// rules keep it safe: a `Range` request is answered uncompressed (resume
/// semantics stay intact), and a compressed answer never advertises
/// `Accept-Ranges`, because byte offsets into the gzip stream are meaningless.
pub(crate) async fn serve_ota(dir: &Path, relative: &str, headers: &HeaderMap) -> Response {
    let (resolved, file, length) = match open_under(dir, relative).await {
        Ok(opened) => opened,
        Err(response) => return response,
    };
    let content_type = content_type_for(relative);
    let cache = "public, max-age=300";
    let range = range_header(headers);
    let can_compress = range.is_none()
        && length <= MAX_COMPRESS
        && compressible(relative)
        && accepts_gzip(headers);

    if can_compress {
        let mut file = file;
        let mut bytes = Vec::with_capacity(length as usize);
        if file.read_to_end(&mut bytes).await.is_ok() {
            let original = bytes.len();
            if let Ok(Some(body)) = tokio::task::spawn_blocking(move || gzip_bytes(&bytes)).await {
                if body.len() < original {
                    let encoded_length = body.len();
                    let mut response = Response::new(Body::from(body));
                    let headers = response.headers_mut();
                    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
                    headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
                    if let Ok(value) = HeaderValue::from_str(&encoded_length.to_string()) {
                        headers.insert(header::CONTENT_LENGTH, value);
                    }
                    headers.insert(header::VARY, HeaderValue::from_static("accept-encoding"));
                    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
                    return response;
                }
            }
        }
        // Compression did not pay off (or failed): reopen and send the file.
        let Ok(file) = tokio::fs::File::open(&resolved).await else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        let mut response = ranged(file, length, None, content_type, cache).await;
        response
            .headers_mut()
            .insert(header::VARY, HeaderValue::from_static("accept-encoding"));
        return response;
    }

    let mut response = ranged(file, length, range, content_type, cache).await;
    if compressible(relative) {
        // A cache must not hand a gzip body to a client that did not ask.
        response
            .headers_mut()
            .insert(header::VARY, HeaderValue::from_static("accept-encoding"));
    }
    response
}

async fn ranged(
    mut file: tokio::fs::File,
    length: u64,
    range: Option<&str>,
    content_type: &'static str,
    cache: &'static str,
) -> Response {
    let requested = parse_range(range, length);
    // A range with no bytes to send never opens a body.
    let unsatisfiable = requested == RangeRequest::Unsatisfiable;
    let mut content_range = None;
    if let RangeRequest::Partial { start, end } = requested {
        content_range = Some(format!("bytes {start}-{end}/{length}"));
        if start > 0 {
            if let Err(error) = file.seek(io::SeekFrom::Start(start)).await {
                tracing::warn!(%error, "download file could not be seeked");
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
        }
    }
    let body_length = match requested {
        RangeRequest::Full => length,
        RangeRequest::Partial { start, end } => end - start + 1,
        RangeRequest::Unsatisfiable => 0,
    };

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
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    response
}

/// `true` when the request explicitly accepts `gzip` (or `*`) with q > 0.
pub(crate) fn accepts_gzip(headers: &HeaderMap) -> bool {
    let Some(value) = headers.get(header::ACCEPT_ENCODING) else {
        return false;
    };
    let Ok(value) = value.to_str() else {
        return false;
    };
    let mut gzip = None;
    let mut any = None;
    for item in value.split(',') {
        let mut parts = item.trim().split(';');
        let name = parts.next().unwrap_or("").trim();
        let mut quality = 1.0_f32;
        for parameter in parts {
            if let Some((key, value)) = parameter.trim().split_once('=') {
                if key.trim().eq_ignore_ascii_case("q") {
                    quality = value.trim().parse().unwrap_or(0.0);
                }
            }
        }
        if name.eq_ignore_ascii_case("gzip") || name.eq_ignore_ascii_case("x-gzip") {
            gzip = Some(quality);
        } else if name == "*" {
            any = Some(quality);
        }
    }
    gzip.or(any).unwrap_or(0.0) > 0.0
}

/// Gzip `bytes` at maximum compression. `None` only when the encoder fails.
pub(crate) fn gzip_bytes(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(bytes).ok()?;
    encoder.finish().ok()
}

/// A relative OTA path: no empty, hidden or traversing segments.
pub(crate) fn valid_ota_path(path: &str) -> bool {
    !path.is_empty()
        && path.split('/').all(|segment| {
            !segment.is_empty()
                && !segment.starts_with('.')
                && segment
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
        })
}

/// Extensions that are text-like enough that gzip reliably shrinks them.
/// Images, fonts and archives are already compressed and are left alone.
fn compressible(name: &str) -> bool {
    matches!(
        extension(name).as_str(),
        "hbc" | "js" | "mjs" | "json" | "xml" | "svg" | "txt" | "html" | "css" | "map"
    )
}

fn extension(name: &str) -> String {
    name.rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default()
}

fn content_type_for(name: &str) -> &'static str {
    match extension(name).as_str() {
        "hbc" | "js" | "mjs" => "application/javascript",
        "json" | "map" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "xml" => "application/xml",
        _ => "application/octet-stream",
    }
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

    async fn collected(response: Response, limit: usize) -> (StatusCode, HeaderMap, Vec<u8>) {
        let status = response.status();
        let headers = response.headers().clone();
        let body = to_bytes(response.into_body(), limit)
            .await
            .expect("body")
            .to_vec();
        (status, headers, body)
    }

    async fn ota_response(
        dir: &Path,
        name: &str,
        headers: HeaderMap,
    ) -> (StatusCode, HeaderMap, Vec<u8>) {
        collected(serve_ota(dir, name, &headers).await, 1 << 20).await
    }

    fn gzip_headers() -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("gzip"));
        headers
    }

    #[tokio::test]
    async fn ota_bundle_is_gzipped_only_when_accepted() {
        use std::io::Read;

        let body = b"console.log('ppipac');\n".repeat(512);
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(dir.path().join("bundle.hbc"), &body).expect("bundle");

        let (status, headers, encoded) =
            ota_response(dir.path(), "bundle.hbc", gzip_headers()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[header::CONTENT_ENCODING], "gzip");
        assert_eq!(headers[header::VARY], "accept-encoding");
        assert!(
            headers.get(header::ACCEPT_RANGES).is_none(),
            "byte offsets into a gzip stream are meaningless"
        );
        let declared: usize = headers[header::CONTENT_LENGTH]
            .to_str()
            .expect("header")
            .parse()
            .expect("number");
        assert_eq!(declared, encoded.len(), "content-length is the encoded one");
        assert!(encoded.len() < body.len());
        let mut decoded = Vec::new();
        flate2::read::GzDecoder::new(&encoded[..])
            .read_to_end(&mut decoded)
            .expect("gunzip");
        assert_eq!(decoded, body, "the client hashes the decompressed bytes");

        // Without the header the file is sent as-is, ranges included.
        let (status, headers, plain) =
            ota_response(dir.path(), "bundle.hbc", HeaderMap::new()).await;
        assert_eq!(status, StatusCode::OK);
        assert!(headers.get(header::CONTENT_ENCODING).is_none());
        assert_eq!(headers[header::ACCEPT_RANGES], "bytes");
        assert_eq!(
            headers[header::CONTENT_LENGTH],
            body.len().to_string().as_str()
        );
        assert_eq!(plain, body);
    }

    #[tokio::test]
    async fn ota_ranges_and_binary_assets_stay_uncompressed() {
        let body = b"0123456789abcdefghij".repeat(8);
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(dir.path().join("bundle.hbc"), &body).expect("bundle");
        std::fs::write(dir.path().join("icon.png"), &body).expect("icon");

        let mut headers = gzip_headers();
        headers.insert(header::RANGE, HeaderValue::from_static("bytes=0-9"));
        let (status, headers, ranged) = ota_response(dir.path(), "bundle.hbc", headers).await;
        assert_eq!(status, StatusCode::PARTIAL_CONTENT);
        assert!(headers.get(header::CONTENT_ENCODING).is_none());
        assert_eq!(headers[header::CONTENT_RANGE], "bytes 0-9/160");
        assert_eq!(ranged, b"0123456789");

        // A PNG is already compressed; gzip would only waste CPU.
        let (status, headers, image) = ota_response(dir.path(), "icon.png", gzip_headers()).await;
        assert_eq!(status, StatusCode::OK);
        assert!(headers.get(header::CONTENT_ENCODING).is_none());
        assert_eq!(headers[header::CONTENT_TYPE], "image/png");
        assert_eq!(image, body);
    }

    #[tokio::test]
    async fn ota_paths_cannot_escape_the_ota_directory() {
        let dir = tempfile::tempdir().expect("temp dir");
        let outside = tempfile::tempdir().expect("outside dir");
        std::fs::write(outside.path().join("secret.hbc"), b"not yours").expect("secret");

        let safe = valid_ota_path("_expo/static/js/android/index-abc.hbc");
        assert!(safe);
        for bad in ["", "../secret.hbc", "_expo//x.hbc", ".hidden/x.hbc", "a\\b"] {
            assert!(!valid_ota_path(bad), "{bad}");
        }

        // Even if a caller skips the name check, canonicalization refuses it.
        let response = serve_ota(dir.path(), "../secret.hbc", &HeaderMap::new()).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn gzip_is_negotiated_from_the_header() {
        let mut headers = HeaderMap::new();
        assert!(!accepts_gzip(&headers));
        headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("br, gzip;q=0.8"),
        );
        assert!(accepts_gzip(&headers));
        headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("gzip;q=0"),
        );
        assert!(!accepts_gzip(&headers));
        headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("*"));
        assert!(accepts_gzip(&headers));
        headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("identity"),
        );
        assert!(!accepts_gzip(&headers));
    }

    /// `/downloads/{file}` and `/downloads/ota/...` share a prefix; matchit
    /// would panic here if the two patterns conflicted.
    #[test]
    fn the_ota_route_sits_next_to_the_apk_route() {
        let _ = router();
    }
}
