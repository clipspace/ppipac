//! Acting-user extractors plus auth route handlers.
//!
//! `Actor` resolves a bearer token, or falls back to the demo user when the
//! server runs in open showcase mode. `StrictActor` always requires a real
//! access token (used by `/me`-style and session endpoints).

use std::future::Future;

use axum::{extract::FromRequestParts, http::request::Parts};

use crate::error::ApiError;
use crate::state::AppState;

pub use crate::handlers::auth::{demo_users, login, logout, refresh, register, ws_ticket};

/// Acting user for showcase content endpoints.
pub struct Actor(pub crate::models::User);

impl FromRequestParts<AppState> for Actor {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let result = state.resolve_actor(&parts.headers).map(Actor);
        async move { result }
    }
}

/// Acting user with a strictly validated bearer access token.
pub struct StrictActor(pub crate::models::User);

impl FromRequestParts<AppState> for StrictActor {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let result = state.resolve_strict_actor(&parts.headers).map(StrictActor);
        async move { result }
    }
}
