use std::io::Cursor;

use axum::{
    extract::{Multipart, Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::Utc;
use image::ImageFormat;
use uuid::Uuid;

use crate::auth::Actor;
use crate::error::ApiError;
use crate::media::{avatar_svg, cover_svg, gallery_for, waveform_for};
use crate::models::{
    normalize_limit, GalleryQuery, Media, MediaKind, MediaListResponse, MediaPage, MediaQuery,
    DEFAULT_PAGE_LIMIT,
};
use crate::state::AppState;
use crate::store::StoredUpload;

const MAX_UPLOAD_BYTES: usize = 10 * 1024 * 1024;

fn svg_response(body: String) -> Response {
    (
        [
            (header::CONTENT_TYPE, "image/svg+xml; charset=utf-8"),
            (header::CACHE_CONTROL, "public, max-age=3600"),
        ],
        body,
    )
        .into_response()
}

fn bytes_response(bytes: Vec<u8>, content_type: &str) -> Response {
    (
        [
            (header::CONTENT_TYPE, content_type.to_string()),
            (header::CACHE_CONTROL, "public, max-age=3600".to_string()),
        ],
        bytes,
    )
        .into_response()
}

/// `GET /api/v1/media/gallery?kind=&chatId=&limit=&cursor=` — cursor-paginated
/// media picker / gallery. With `chatId` only media attached to that
/// conversation is returned; otherwise it lists seeded + uploaded assets.
pub async fn list_gallery(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<GalleryQuery>,
) -> Result<Json<MediaPage>, ApiError> {
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let store = state.store.read().expect("store lock poisoned");
    if let Some(chat_id) = query.chat_id.as_deref() {
        super::chats::ensure_conversation_member(&store, chat_id, &actor.id)?;
    }
    let page = gallery_for(
        &store,
        &actor.id,
        query.chat_id.as_deref(),
        query.kind,
        limit,
        query.cursor.as_deref(),
        Utc::now(),
    )?;
    Ok(Json(page))
}

pub async fn list_media(
    State(state): State<AppState>,
    Query(query): Query<MediaQuery>,
) -> Json<MediaListResponse> {
    let store = state.store.read().expect("store lock poisoned");
    let mut items: Vec<Media> = store
        .media
        .values()
        .filter(|asset| query.kind.map(|kind| asset.kind == kind).unwrap_or(true))
        .cloned()
        .collect();
    items.sort_by(|a, b| a.id.cmp(&b.id));
    Json(MediaListResponse { items })
}

pub async fn get_media_meta(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Media>, ApiError> {
    let key = id.strip_suffix(".svg").unwrap_or(&id);
    let store = state.store.read().expect("store lock poisoned");
    let asset = store
        .media(key)
        .ok_or_else(|| ApiError::not_found("Media"))?;
    Ok(Json(asset.clone()))
}

/// Serves media bytes: seeded assets render as local SVG posters, uploaded
/// assets return their stored bytes. This is the URL exposed as `Media.url`.
pub async fn serve_media(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let key = id.strip_suffix(".svg").unwrap_or(&id);
    let store = state.store.read().expect("store lock poisoned");
    if let Some(upload) = store.uploads.get(key) {
        return Ok(bytes_response(upload.bytes.clone(), &upload.content_type));
    }
    if let Some(asset) = store.media(key) {
        return Ok(svg_response(cover_svg(asset)));
    }
    Err(ApiError::not_found("Media"))
}

/// 512px thumbnail for uploads (or the generated SVG poster for seeded assets).
pub async fn serve_media_thumb(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let key = id.strip_suffix(".svg").unwrap_or(&id);
    let store = state.store.read().expect("store lock poisoned");
    if let Some(upload) = store.uploads.get(key) {
        return Ok(bytes_response(
            upload.thumb_bytes.clone(),
            &upload.thumb_content_type,
        ));
    }
    if let Some(asset) = store.media(key) {
        return Ok(svg_response(cover_svg(asset)));
    }
    Err(ApiError::not_found("Media"))
}

/// Legacy alias: `/api/v1/media/cover/{id}.svg`.
pub async fn media_cover(
    State(state): State<AppState>,
    Path(file): Path<String>,
) -> Result<Response, ApiError> {
    let key = file.strip_suffix(".svg").unwrap_or(&file);
    let store = state.store.read().expect("store lock poisoned");
    let asset = store
        .media(key)
        .ok_or_else(|| ApiError::not_found("Media"))?;
    Ok(svg_response(cover_svg(asset)))
}

/// Initials avatar for a user (handle or id), a chat id, or any fallback key.
pub async fn media_avatar(
    State(state): State<AppState>,
    Path(file): Path<String>,
) -> Result<Response, ApiError> {
    let key = file.strip_suffix(".svg").unwrap_or(&file);
    if key.is_empty() {
        return Err(ApiError::not_found("Avatar"));
    }
    let store = state.store.read().expect("store lock poisoned");
    let record = store.user_record(key).or_else(|| {
        store
            .users
            .iter()
            .find(|user| user.handle.eq_ignore_ascii_case(key))
    });
    if let Some(user) = record {
        return Ok(svg_response(avatar_svg(&user.name, user.color_key)));
    }
    if let Some(chat) = store.chat(key) {
        let title = chat.title.clone().unwrap_or_else(|| "Chat".to_string());
        return Ok(svg_response(avatar_svg(&title, chat.avatar_color_key)));
    }
    // Deterministic fallback: stable pseudo colour key from the key hash.
    let hash = key.bytes().fold(0u32, |acc, byte| {
        acc.wrapping_mul(31).wrapping_add(u32::from(byte))
    });
    let color_key = (hash % 6 + 1) as u8;
    let name = key.replace(['_', '-', '.'], " ");
    Ok(svg_response(avatar_svg(&name, color_key)))
}

fn infer_content_type(filename: Option<&str>, provided: Option<&str>) -> Option<String> {
    let clean = |value: &str| -> Option<String> {
        let base = value.split(';').next()?.trim().to_ascii_lowercase();
        let valid = !base.is_empty()
            && base.contains('/')
            && base
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '/' | '+' | '-' | '.'));
        if valid && base != "application/octet-stream" {
            Some(base)
        } else {
            None
        }
    };
    if let Some(value) = provided.and_then(clean) {
        return Some(value);
    }
    let filename = filename?.to_ascii_lowercase();
    let ext = filename.rsplit('.').next().unwrap_or_default();
    let mapped = match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        _ => return None,
    };
    Some(mapped.to_string())
}

fn build_image_upload(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>, String), ApiError> {
    let image = image::load_from_memory(bytes)
        .map_err(|_| ApiError::validation("Could not decode image (supported: PNG, JPEG, WebP)"))?;
    let (width, height) = (image.width(), image.height());
    if width == 0 || height == 0 {
        return Err(ApiError::validation("Image has invalid dimensions"));
    }
    let thumb = image.thumbnail(512, 512);
    let mut thumb_bytes = Vec::new();
    let mut cursor = Cursor::new(&mut thumb_bytes);
    thumb
        .write_to(&mut cursor, ImageFormat::Jpeg)
        .map_err(|_| ApiError::internal("Could not encode image thumbnail"))?;
    Ok((width, height, thumb_bytes, "image/jpeg".to_string()))
}

/// Multipart upload (`file` field). Returns 201 `Media`; images get a real
/// 512px JPEG thumbnail, video/audio get a generated SVG poster. Uploaded
/// bytes live in memory for the lifetime of the showcase process.
pub async fn upload_media(
    State(state): State<AppState>,
    _actor: Actor,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<Media>), ApiError> {
    let mut file_name: Option<String> = None;
    let mut provided_type: Option<String> = None;
    let mut data: Option<axum::body::Bytes> = None;
    let mut provided_dur_ms: Option<u64> = None;
    let mut provided_waveform: Vec<u8> = Vec::new();

    loop {
        let field = multipart
            .next_field()
            .await
            .map_err(|error| ApiError::validation(format!("Invalid multipart form: {error}")))?;
        let Some(field) = field else {
            break;
        };
        let name = field.name().unwrap_or_default().to_string();
        if name == "durMs" || name == "dur_ms" {
            if let Ok(text) = field.text().await {
                provided_dur_ms = text.trim().parse::<u64>().ok();
            }
            continue;
        }
        if name == "waveform" {
            if let Ok(text) = field.text().await {
                provided_waveform = crate::media::parse_waveform(&text)?;
            }
            continue;
        }
        if name == "file" || data.is_none() {
            file_name = field.file_name().map(str::to_string);
            provided_type = field.content_type().map(str::to_string);
            let bytes = field.bytes().await.map_err(|error| {
                ApiError::validation(format!("Could not read uploaded file: {error}"))
            })?;
            data = Some(bytes);
            if name == "file" {
                break;
            }
        }
    }

    let data = data.ok_or_else(|| ApiError::validation("Multipart field 'file' is required"))?;
    if data.is_empty() {
        return Err(ApiError::validation("Uploaded file is empty"));
    }
    if data.len() > MAX_UPLOAD_BYTES {
        return Err(ApiError::validation("File must be 10 MB or smaller"));
    }
    let content_type = infer_content_type(file_name.as_deref(), provided_type.as_deref())
        .ok_or_else(|| {
            ApiError::validation("Unsupported media type; send an image, video or audio file")
        })?;
    let kind = if content_type.starts_with("image/") {
        MediaKind::Image
    } else if content_type.starts_with("video/") {
        MediaKind::Video
    } else if content_type.starts_with("audio/") {
        MediaKind::Audio
    } else {
        return Err(ApiError::validation(format!(
            "Unsupported media type: {content_type}"
        )));
    };

    let id = format!("media_{}", Uuid::new_v4().simple());
    let url = format!("/api/v1/media/{id}");
    let alt = file_name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.chars().take(120).collect::<String>())
        .unwrap_or_else(|| match kind {
            MediaKind::Image => "Uploaded photo".to_string(),
            MediaKind::Video => "Uploaded video".to_string(),
            MediaKind::Audio => "Uploaded audio".to_string(),
            MediaKind::File => "Uploaded file".to_string(),
        });

    let (width, height, thumb_bytes, thumb_content_type) = match kind {
        MediaKind::Image => build_image_upload(&data)?,
        MediaKind::Video => {
            let placeholder = Media {
                id: id.clone(),
                kind: MediaKind::Video,
                url: url.clone(),
                poster: None,
                width: 720,
                height: 1280,
                dur_ms: None,
                alt: alt.clone(),
                file_name: file_name.clone(),
                mime_type: Some(content_type.clone()),
                size_bytes: Some(data.len() as u64),
                waveform: None,
            };
            (
                720,
                1280,
                cover_svg(&placeholder).into_bytes(),
                "image/svg+xml; charset=utf-8".to_string(),
            )
        }
        MediaKind::Audio | MediaKind::File => {
            let placeholder = Media {
                id: id.clone(),
                kind,
                url: url.clone(),
                poster: None,
                width: 0,
                height: 0,
                dur_ms: None,
                alt: alt.clone(),
                file_name: file_name.clone(),
                mime_type: Some(content_type.clone()),
                size_bytes: Some(data.len() as u64),
                waveform: None,
            };
            (
                0,
                0,
                cover_svg(&placeholder).into_bytes(),
                "image/svg+xml; charset=utf-8".to_string(),
            )
        }
    };
    let poster = match kind {
        MediaKind::Audio => None,
        _ => Some(format!("/api/v1/media/{id}/thumb")),
    };
    // Voice notes carry a compact waveform (0-100 bars) + duration metadata.
    let waveform = if kind == MediaKind::Audio {
        Some(if provided_waveform.is_empty() {
            waveform_for(&id)
        } else {
            provided_waveform
        })
    } else {
        None
    };
    let dur_ms = if kind == MediaKind::Audio {
        Some(provided_dur_ms.unwrap_or(1000).clamp(1, 3_600_000))
    } else {
        None
    };
    let media = Media {
        id: id.clone(),
        kind,
        url,
        poster,
        width,
        height,
        dur_ms,
        alt,
        file_name: file_name.clone(),
        mime_type: Some(content_type.clone()),
        size_bytes: Some(data.len() as u64),
        waveform,
    };

    let mut store = state.store.write().expect("store lock poisoned");
    store.uploads.insert(
        id.clone(),
        StoredUpload {
            bytes: data.to_vec(),
            content_type,
            thumb_bytes,
            thumb_content_type,
        },
    );
    store.media.insert(id, media.clone());
    Ok((StatusCode::CREATED, Json(media)))
}
