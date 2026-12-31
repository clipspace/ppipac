use axum::{
    extract::{Path, State},
    Json,
};

use super::auth::validate_handle;
use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    FollowResponse, Settings, SettingsPatch, UpdateMeRequest, User, UsersResponse,
};
use crate::state::AppState;
use crate::store::UserRecord;

pub async fn get_me(Actor(actor): Actor) -> Json<User> {
    Json(actor)
}

pub async fn update_me(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<UpdateMeRequest>,
) -> Result<Json<User>, ApiError> {
    // Validate every field before taking the write lock so a bad request never
    // leaves a half-applied profile behind.
    let name = match request.name.as_deref() {
        Some(raw) => {
            let value = raw.trim();
            let count = value.chars().count();
            if count == 0 || count > 60 {
                return Err(ApiError::validation(
                    "name must be between 1 and 60 characters",
                ));
            }
            Some(value.to_string())
        }
        None => None,
    };
    let handle = request.handle.as_deref().map(validate_handle).transpose()?;
    let bio = match request.bio.as_deref() {
        Some(raw) => {
            let value = raw.trim();
            if value.chars().count() > 280 {
                return Err(ApiError::validation("bio must be 280 characters or fewer"));
            }
            Some(value.to_string())
        }
        None => None,
    };
    if let Some(color_key) = request.color_key {
        if !(1..=6).contains(&color_key) {
            return Err(ApiError::validation("colorKey must be between 1 and 6"));
        }
    }

    let mut store = state.store.write().expect("store lock poisoned");
    if let Some(new_handle) = handle.as_deref() {
        let taken = store
            .users
            .iter()
            .any(|user| user.id != actor.id && user.handle.eq_ignore_ascii_case(new_handle));
        if taken {
            return Err(ApiError::conflict("That handle is already taken."));
        }
    }

    let record = store
        .user_record_mut(&actor.id)
        .ok_or_else(|| ApiError::internal("Acting user is missing"))?;
    if let Some(value) = name {
        record.name = value;
    }
    if let Some(value) = handle {
        record.handle = value;
    }
    if let Some(value) = bio {
        record.bio = value;
    }
    if let Some(value) = request.color_key {
        record.color_key = value;
    }
    Ok(Json(record.to_private()))
}

pub async fn list_users(State(state): State<AppState>) -> Json<UsersResponse> {
    let store = state.store.read().expect("store lock poisoned");
    Json(UsersResponse {
        items: store.public_users(),
    })
}

pub async fn get_user(
    State(state): State<AppState>,
    Path(handle): Path<String>,
) -> Result<Json<User>, ApiError> {
    let key = handle.trim().trim_start_matches('@');
    let store = state.store.read().expect("store lock poisoned");
    let record = store.user_record(key).or_else(|| {
        store
            .users
            .iter()
            .find(|user| user.handle.eq_ignore_ascii_case(key))
    });
    let user = record.ok_or_else(|| ApiError::not_found("User"))?;
    Ok(Json(user.to_public()))
}

fn find_target_id(store: &crate::store::Store, handle: &str) -> Result<String, ApiError> {
    let key = handle.trim().trim_start_matches('@');
    let record = store.user_record(key).or_else(|| {
        store
            .users
            .iter()
            .find(|user| user.handle.eq_ignore_ascii_case(key))
    });
    record
        .map(|user| user.id.clone())
        .ok_or_else(|| ApiError::not_found("User"))
}

pub async fn follow_user(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(handle): Path<String>,
) -> Result<Json<FollowResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    let target_id = find_target_id(&store, &handle)?;
    if target_id == actor.id {
        return Err(ApiError::validation("You cannot follow yourself"));
    }

    let inserted = store
        .following
        .entry(actor.id.clone())
        .or_default()
        .insert(target_id.clone());
    if inserted {
        if let Some(actor_record) = store.user_record_mut(&actor.id) {
            actor_record.following = actor_record.following.saturating_add(1);
        }
        if let Some(target) = store.user_record_mut(&target_id) {
            target.followers = target.followers.saturating_add(1);
        }
    }
    let user = store
        .user_record(&target_id)
        .map(UserRecord::to_public)
        .ok_or_else(|| ApiError::not_found("User"))?;
    Ok(Json(FollowResponse {
        user,
        following: true,
    }))
}

pub async fn unfollow_user(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(handle): Path<String>,
) -> Result<Json<FollowResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    let target_id = find_target_id(&store, &handle)?;
    if target_id == actor.id {
        return Err(ApiError::validation("You cannot unfollow yourself"));
    }

    let removed = store
        .following
        .get_mut(&actor.id)
        .is_some_and(|set| set.remove(&target_id));
    if removed {
        if let Some(actor_record) = store.user_record_mut(&actor.id) {
            actor_record.following = actor_record.following.saturating_sub(1);
        }
        if let Some(target) = store.user_record_mut(&target_id) {
            target.followers = target.followers.saturating_sub(1);
        }
    }
    let user = store
        .user_record(&target_id)
        .map(UserRecord::to_public)
        .ok_or_else(|| ApiError::not_found("User"))?;
    Ok(Json(FollowResponse {
        user,
        following: false,
    }))
}

pub async fn get_settings(State(state): State<AppState>, Actor(actor): Actor) -> Json<Settings> {
    let store = state.store.read().expect("store lock poisoned");
    Json(store.settings_for(&actor.id))
}

pub async fn patch_settings(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(mut patch): ApiJson<SettingsPatch>,
) -> Result<Json<Settings>, ApiError> {
    if let Some(language) = patch.language.as_deref() {
        let value = language.trim().to_ascii_lowercase();
        if value.is_empty() || value.chars().count() > 16 {
            return Err(ApiError::validation(
                "language must be between 1 and 16 characters",
            ));
        }
        patch.language = Some(value);
    }

    let mut store = state.store.write().expect("store lock poisoned");
    let mut settings = store.settings_for(&actor.id);
    if let Some(value) = patch.theme {
        settings.theme = value;
    }
    if let Some(value) = patch.bubble_density {
        settings.bubble_density = value;
    }
    if let Some(value) = patch.reduce_motion {
        settings.reduce_motion = value;
    }
    if let Some(value) = patch.notifications_push {
        settings.notifications_push = value;
    }
    if let Some(value) = patch.notifications_sounds {
        settings.notifications_sounds = value;
    }
    if let Some(value) = patch.notifications_previews {
        settings.notifications_previews = value;
    }
    if let Some(value) = patch.auto_download_media {
        settings.auto_download_media = value;
    }
    if let Some(value) = patch.save_to_gallery {
        settings.save_to_gallery = value;
    }
    if let Some(value) = patch.show_read_receipts {
        settings.show_read_receipts = value;
    }
    if let Some(value) = patch.show_online_status {
        settings.show_online_status = value;
    }
    if let Some(value) = patch.private_account {
        settings.private_account = value;
    }
    if let Some(value) = patch.allow_message_requests {
        settings.allow_message_requests = value;
    }
    if let Some(value) = patch.language {
        settings.language = value;
    }
    store.settings.insert(actor.id.clone(), settings.clone());
    Ok(Json(settings))
}
