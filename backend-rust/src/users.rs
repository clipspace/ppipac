//! Contacts directory and QR profile cards.
//!
//! `GET /api/v1/contacts` lists every Orbit user as a vCard-like `ContactCard`
//! (safe public fields only), `GET /api/v1/contacts/{handle}` returns one,
//! and `GET /api/v1/me/qr` / `GET /api/v1/users/{handle}/qr` return payload +
//! URL; `GET /api/v1/media/qr/{handle}.svg` renders the deterministic SVG.

use axum::{
    extract::{Path, State},
    http::{header, HeaderMap},
    response::{IntoResponse, Response},
    Json,
};

use crate::auth::Actor;
use crate::error::ApiError;
use crate::media::{qr_payload_for, qr_svg, qr_url_for};
use crate::models::{ContactCard, ContactsResponse, QrResponse};
use crate::state::AppState;
use crate::store::UserRecord;

fn qr_for(record: &UserRecord) -> QrResponse {
    QrResponse {
        user_id: record.id.clone(),
        name: record.name.clone(),
        handle: record.handle.clone(),
        payload: qr_payload_for(&record.id, &record.handle),
        qr_url: qr_url_for(&record.handle),
    }
}

fn find_user(state: &AppState, key: &str) -> Result<UserRecord, ApiError> {
    let needle = key.trim().trim_start_matches('@');
    let store = state.store.read().expect("store lock poisoned");
    store
        .users
        .iter()
        .find(|user| {
            user.id.eq_ignore_ascii_case(needle)
                || user.handle.eq_ignore_ascii_case(needle)
                || user.email.eq_ignore_ascii_case(needle)
        })
        .cloned()
        .ok_or_else(|| ApiError::not_found("User"))
}

/// `GET /api/v1/contacts`
pub async fn list_contacts(State(state): State<AppState>) -> Json<ContactsResponse> {
    let store = state.store.read().expect("store lock poisoned");
    let items = store.users.iter().map(UserRecord::to_contact).collect();
    Json(ContactsResponse { items })
}

/// `GET /api/v1/contacts/{handle}`
pub async fn get_contact(
    State(state): State<AppState>,
    Path(handle): Path<String>,
) -> Result<Json<ContactCard>, ApiError> {
    let user = find_user(&state, &handle)?;
    Ok(Json(user.to_contact()))
}

/// `GET /api/v1/me/qr`
pub async fn my_qr(
    State(state): State<AppState>,
    Actor(actor): Actor,
) -> Result<Json<QrResponse>, ApiError> {
    let user = find_user(&state, &actor.id)?;
    Ok(Json(qr_for(&user)))
}

/// `GET /api/v1/users/{handle}/qr`
pub async fn user_qr(
    State(state): State<AppState>,
    Path(handle): Path<String>,
) -> Result<Json<QrResponse>, ApiError> {
    let user = find_user(&state, &handle)?;
    Ok(Json(qr_for(&user)))
}

/// `GET /api/v1/media/qr/{handle}.svg` — deterministic QR illustration (not
/// an error-corrected QR code). Cached publicly for a day.
pub async fn qr_image(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(file): Path<String>,
) -> Result<Response, ApiError> {
    let key = file.strip_suffix(".svg").unwrap_or(&file);
    let user = find_user(&state, key)?;
    let payload = qr_payload_for(&user.id, &user.handle);
    let body = qr_svg(&payload);
    let bytes = body.into_bytes();
    let etag = crate::cache::etag_for(&bytes);
    if crate::cache::if_none_match(&headers, &etag) {
        return Ok((
            axum::http::StatusCode::NOT_MODIFIED,
            [
                (header::ETAG, etag),
                (
                    header::CACHE_CONTROL,
                    "public, max-age=86400, immutable".to_string(),
                ),
            ],
        )
            .into_response());
    }
    Ok((
        [
            (
                header::CONTENT_TYPE,
                "image/svg+xml; charset=utf-8".to_string(),
            ),
            (header::ETAG, etag),
            (
                header::CACHE_CONTROL,
                "public, max-age=86400, immutable".to_string(),
            ),
            (header::CONTENT_LENGTH, bytes.len().to_string()),
        ],
        bytes,
    )
        .into_response())
}
