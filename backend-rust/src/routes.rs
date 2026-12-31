//! Canonical route table + slow-network middleware stack.
//!
//! REST base `/api/v1` (plus `/api` alias), WebSocket `/api/v1/ws` (aliases
//! `/ws`, `/api/ws`), SSE `/api/v1/events`, root `/health`, permissive CORS
//! and optional static serving of `Config::web_dir` (default `../web`) with
//! SPA fallback.
//!
//! Layer order (outermost first): trace, CORS, timeout, compression, cache,
//! body limit, routes. Compression is outside caching so ETags are computed
//! over the canonical uncompressed representation and 304s skip compression.

use std::{path::PathBuf, time::Duration};

use axum::{
    extract::DefaultBodyLimit,
    http::{Method, StatusCode},
    middleware,
    routing::{get, post, put},
    Router,
};
use tower_http::{
    compression::CompressionLayer,
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
    timeout::TimeoutLayer,
    trace::TraceLayer,
};

use crate::cache::cache_middleware;
use crate::config::{REQUEST_TIMEOUT_SECS, UPLOAD_BODY_LIMIT_BYTES};
use crate::error::ApiError;
use crate::handlers::health;
use crate::models::API_BASE;
use crate::state::AppState;
use crate::{
    auth, calls, channels, chats, feed, location, media, messages, polls, search, settings,
    stories, threads, users, ws,
};

async fn api_not_found() -> ApiError {
    ApiError::route_not_found()
}

async fn root_not_found() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "not_found", "Route not found")
}

fn cors_layer() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([
            Method::GET,
            Method::HEAD,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(Any)
        .expose_headers(Any)
}

fn api_routes() -> Router<AppState> {
    Router::new()
        // Health
        .route("/health", get(health::health))
        // Auth
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/refresh", post(auth::refresh))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/ws-ticket", post(auth::ws_ticket))
        .route("/auth/demo-users", get(auth::demo_users))
        // Me / profile / settings
        .route(
            "/me",
            get(crate::handlers::profile::get_me).patch(crate::handlers::profile::update_me),
        )
        .route("/me/qr", get(users::my_qr))
        .route(
            "/me/settings",
            get(settings::get_settings).patch(settings::patch_settings),
        )
        .route(
            "/settings",
            get(settings::get_settings).patch(settings::patch_settings),
        )
        .route("/users", get(crate::handlers::profile::list_users))
        .route("/users/{handle}", get(crate::handlers::profile::get_user))
        .route("/users/{handle}/qr", get(users::user_qr))
        .route(
            "/users/{handle}/follow",
            post(crate::handlers::profile::follow_user)
                .delete(crate::handlers::profile::unfollow_user),
        )
        // Contacts directory + QR
        .route("/contacts", get(users::list_contacts))
        .route("/contacts/{handle}", get(users::get_contact))
        .route("/media/qr/{file}", get(users::qr_image))
        // Search
        .route("/search", get(search::search))
        // Chats
        .route("/chats", get(chats::list_chats).post(chats::create_chat))
        .route("/chats/{id}", get(chats::get_chat).patch(chats::patch_chat))
        .route(
            "/chats/{id}/messages",
            get(chats::list_messages).post(chats::send_message),
        )
        .route("/chats/{id}/read", post(chats::mark_read))
        .route("/chats/{id}/typing", post(chats::typing))
        .route("/chats/{id}/location", post(location::share_location))
        // Messages: edit/delete/forward/reaction/pin/save/thread
        .route(
            "/messages/{id}",
            axum::routing::patch(chats::edit_message).delete(chats::delete_message),
        )
        .route("/messages/{id}/reactions", put(chats::react_message))
        .route("/messages/{id}/forward", post(messages::forward_message))
        .route("/messages/{id}/pin", post(messages::pin_message))
        .route("/messages/{id}/save", post(messages::save_message))
        .route("/messages/{id}/thread", get(threads::get_thread))
        .route("/messages/{id}/replies", post(threads::post_reply))
        // Feed / posts
        .route("/feed", get(feed::get_feed))
        .route("/posts", get(feed::list_posts).post(feed::create_post))
        .route("/posts/{id}", get(feed::get_post))
        .route("/posts/{id}/like", post(feed::like_post))
        .route("/posts/{id}/save", post(feed::save_post))
        .route("/posts/{id}/share", post(feed::share_post))
        .route(
            "/posts/{id}/comments",
            get(feed::list_post_comments).post(feed::create_post_comment),
        )
        // Stories
        .route(
            "/stories",
            get(stories::list_stories).post(stories::create_story),
        )
        .route("/stories/{story_id}/seen", post(stories::mark_story_seen))
        // Reels
        .route("/reels", get(feed::list_reels).post(feed::create_reel))
        .route("/reels/{id}", get(feed::get_reel))
        .route("/reels/{id}/like", post(feed::like_reel))
        .route("/reels/{id}/save", post(feed::save_reel))
        .route("/reels/{id}/share", post(feed::share_reel))
        .route(
            "/reels/{id}/comments",
            get(feed::list_reel_comments).post(feed::create_reel_comment),
        )
        // Saved + mentions inbox
        .route("/saved", get(feed::list_saved))
        .route("/saved/messages", get(messages::list_saved_messages))
        .route("/mentions", get(messages::list_mentions))
        // Channels + threads
        .route(
            "/channels",
            get(channels::list_channels).post(channels::create_channel),
        )
        .route(
            "/channels/{id}",
            get(channels::get_channel).patch(channels::patch_channel),
        )
        .route("/channels/{id}/join", post(channels::join_channel))
        .route("/channels/{id}/leave", post(channels::leave_channel))
        .route(
            "/channels/{id}/messages",
            get(chats::list_messages).post(chats::send_message),
        )
        .route("/channels/{id}/read", post(chats::mark_read))
        .route("/channels/{id}/typing", post(chats::typing))
        .route("/channels/{id}/pins", get(messages::list_channel_pins))
        .route("/channels/{id}/location", post(location::share_location))
        // Polls
        .route("/polls", get(polls::list_polls).post(polls::create_poll))
        .route("/polls/{id}", get(polls::get_poll))
        .route("/polls/{id}/votes", post(polls::vote_poll))
        .route("/polls/{id}/close", post(polls::close_poll))
        // Media metadata, gallery, uploads and served bytes
        .route("/media", get(media::list_media).post(media::upload_media))
        .route("/media/gallery", get(media::list_gallery))
        .route("/media/avatar/{file}", get(media::media_avatar))
        .route("/media/cover/{file}", get(media::media_cover))
        .route("/media/{id}", get(media::serve_media))
        .route("/media/{id}/meta", get(media::get_media_meta))
        .route("/media/{id}/thumb", get(media::serve_media_thumb))
        // Locations
        .route(
            "/locations/{id}",
            get(location::get_location).patch(location::update_location),
        )
        .route("/locations/{id}/stop", post(location::stop_location))
        // Calls (mock signalling)
        .route("/calls", get(calls::list_calls).post(calls::create_call))
        .route("/calls/ice", get(calls::ice_servers))
        .route("/calls/{id}", get(calls::get_call))
        .route("/calls/{id}/end", post(calls::end_call))
        // Realtime
        .route("/ws", get(ws::ws_handler))
        .route("/events", get(ws::sse_events))
        .route("/sync", get(ws::sync))
        .fallback(api_not_found)
}

/// Builds the complete application with API, realtime, static showcase
/// serving, compression, caching, timeouts, body caps and CORS.
pub fn build_router(state: AppState) -> Router {
    let web_dir = state.config.web_dir.clone();
    let api = api_routes();
    let mut app = Router::new()
        .nest(API_BASE, api.clone())
        .nest("/api", api)
        .route("/health", get(health::health))
        .route("/ws", get(ws::ws_handler))
        .with_state(state);

    app = attach_static_or_fallback(app, web_dir);

    app.layer(DefaultBodyLimit::max(UPLOAD_BODY_LIMIT_BYTES))
        // Cache runs inside compression: ETag hashes the canonical JSON/bytes.
        .layer(middleware::from_fn(cache_middleware))
        .layer(CompressionLayer::new().gzip(true).br(true).deflate(true))
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(REQUEST_TIMEOUT_SECS),
        ))
        .layer(cors_layer())
        .layer(TraceLayer::new_for_http())
}

fn attach_static_or_fallback(app: Router, web_dir: Option<PathBuf>) -> Router {
    let index_file = web_dir
        .as_ref()
        .map(|dir| dir.join("index.html"))
        .filter(|index| index.is_file());
    match (web_dir, index_file) {
        (Some(dir), Some(index)) => {
            let serve_dir = ServeDir::new(dir).fallback(ServeFile::new(index));
            app.fallback_service(serve_dir)
        }
        _ => app.fallback(root_not_found),
    }
}
