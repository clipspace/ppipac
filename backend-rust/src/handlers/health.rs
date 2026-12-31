use axum::{extract::State, Json};
use chrono::Utc;

use crate::models::{HealthResponse, API_BASE};
use crate::state::AppState;

pub async fn health(State(state): State<AppState>) -> Json<HealthResponse> {
    let now = Utc::now();
    let uptime_seconds = (now - state.started_at).num_seconds().max(0) as u64;
    Json(HealthResponse {
        status: "ok".to_string(),
        service: "orbit-server".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        time: now,
        uptime_seconds,
        open_demo_mode: state.open_demo_mode(),
        ws_path: format!("{API_BASE}/ws"),
        api_base: API_BASE.to_string(),
    })
}
