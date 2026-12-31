//! Realtime WebSocket (`/api/v1/ws`), SSE fallback (`/events`) and `/sync`.

pub use crate::handlers::ws::{sse_events, sync, ws_handler};
