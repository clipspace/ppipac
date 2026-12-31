use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, RwLock};

use axum::http::{header, HeaderMap};
use chrono::{DateTime, Utc};
use serde_json::Value;
use tokio::sync::broadcast;

use crate::config::Config;
use crate::error::ApiError;
use crate::models::{RealtimeEvent, User};
use crate::store::{Store, DEFAULT_ACTOR_ID};

pub const EVENT_CHANNEL_CAPACITY: usize = 512;
pub const EVENT_LOG_CAPACITY: usize = 1000;

#[derive(Debug, Default)]
pub struct EventLog {
    pub next_seq: u64,
    pub events: VecDeque<RealtimeEvent>,
}

#[derive(Clone)]
pub struct AppState {
    pub store: Arc<RwLock<Store>>,
    pub events: broadcast::Sender<RealtimeEvent>,
    pub event_log: Arc<Mutex<EventLog>>,
    pub active_ws: Arc<Mutex<HashMap<String, usize>>>,
    pub config: Arc<Config>,
    pub started_at: DateTime<Utc>,
}

impl AppState {
    pub fn new(config: Config) -> Self {
        let (events, _) = broadcast::channel(EVENT_CHANNEL_CAPACITY);
        Self {
            store: Arc::new(RwLock::new(Store::seeded())),
            events,
            event_log: Arc::new(Mutex::new(EventLog::default())),
            active_ws: Arc::new(Mutex::new(HashMap::new())),
            config: Arc::new(config),
            started_at: Utc::now(),
        }
    }

    pub fn open_demo_mode(&self) -> bool {
        !self.config.require_auth
    }

    pub fn subscribe(&self) -> broadcast::Receiver<RealtimeEvent> {
        self.events.subscribe()
    }

    /// Assigns the next sequence number, appends the envelope to the bounded
    /// replay log and broadcasts it to live WebSocket/SSE subscribers.
    pub fn publish(&self, event_type: &str, chat_id: Option<String>, data: Value) -> RealtimeEvent {
        let event = {
            let mut log = self.event_log.lock().expect("event log lock poisoned");
            log.next_seq += 1;
            let event = RealtimeEvent {
                seq: log.next_seq,
                event_type: event_type.to_string(),
                ts: Utc::now(),
                chat_id,
                data,
            };
            log.events.push_back(event.clone());
            while log.events.len() > EVENT_LOG_CAPACITY {
                log.events.pop_front();
            }
            event
        };
        let _ = self.events.send(event.clone());
        event
    }

    fn event_visible_to(&self, event: &RealtimeEvent, viewer: Option<&str>) -> bool {
        let Some(viewer) = viewer else {
            return true;
        };
        match event.chat_id.as_deref() {
            None => true,
            Some(conversation_id) => {
                let store = self.store.read().expect("store lock poisoned");
                store.is_conversation_member(conversation_id, viewer)
            }
        }
    }

    /// Returns replay state for `?since=seq`: `(events, latest_seq, sync_required)`.
    /// When `viewer` is set, only events in conversations that user belongs to
    /// (plus global events) are returned, so private chat events never leak.
    pub fn events_since(
        &self,
        since: u64,
        viewer: Option<&str>,
    ) -> (Vec<RealtimeEvent>, u64, bool) {
        let log = self.event_log.lock().expect("event log lock poisoned");
        let latest_seq = log.next_seq;
        let oldest_seq = log.events.front().map(|event| event.seq);
        let effective_since = since.min(latest_seq);
        let wants_all = viewer.is_none();
        let events: Vec<RealtimeEvent> = log
            .events
            .iter()
            .filter(|event| event.seq > effective_since)
            .filter(|event| wants_all || self.event_visible_to(event, viewer))
            .cloned()
            .collect();
        let sync_required = since > 0
            && oldest_seq.is_some_and(|oldest| oldest > 1 && effective_since < oldest - 1);
        (events, latest_seq, sync_required)
    }

    pub fn event_visible(&self, event: &RealtimeEvent, viewer: &str) -> bool {
        self.event_visible_to(event, Some(viewer))
    }

    pub fn latest_seq(&self) -> u64 {
        self.event_log
            .lock()
            .expect("event log lock poisoned")
            .next_seq
    }

    /// Tracks a live WebSocket connection for presence. Returns true when the
    /// user transitioned from offline to online.
    pub fn ws_connected(&self, user_id: &str) -> bool {
        let mut active = self.active_ws.lock().expect("presence lock poisoned");
        let count = active.entry(user_id.to_string()).or_insert(0);
        *count += 1;
        let transitioned = *count == 1;
        drop(active);
        if transitioned {
            if let Ok(mut store) = self.store.write() {
                if let Some(user) = store.user_record_mut(user_id) {
                    user.online = true;
                }
            }
        }
        transitioned
    }

    /// Returns true when the user's last WebSocket connection closed.
    pub fn ws_disconnected(&self, user_id: &str) -> bool {
        let mut active = self.active_ws.lock().expect("presence lock poisoned");
        let Some(count) = active.get_mut(user_id) else {
            return false;
        };
        *count = count.saturating_sub(1);
        if *count > 0 {
            return false;
        }
        active.remove(user_id);
        drop(active);
        let now = Utc::now();
        if let Ok(mut store) = self.store.write() {
            if let Some(user) = store.user_record_mut(user_id) {
                user.online = false;
                user.last_seen_at = Some(now);
            }
        }
        true
    }

    pub fn presence_payload(&self, user_id: &str) -> Value {
        let store = self.store.read().expect("store lock poisoned");
        let (online, last_seen_at) = store
            .user_record(user_id)
            .map(|user| (user.online, user.last_seen_at))
            .unwrap_or((false, None));
        serde_json::json!({
            "userId": user_id,
            "online": online,
            "lastSeenAt": last_seen_at,
        })
    }

    fn default_actor(&self) -> Result<User, ApiError> {
        let store = self.store.read().expect("store lock poisoned");
        store
            .user_record(DEFAULT_ACTOR_ID)
            .map(|user| user.to_private())
            .ok_or_else(|| ApiError::internal("Default demo user is missing"))
    }

    fn access_actor(&self, token: &str) -> Result<User, ApiError> {
        let store = self.store.read().expect("store lock poisoned");
        store
            .resolve_access(token, Utc::now())
            .ok_or_else(|| ApiError::unauthorized("Invalid or expired access token"))
    }

    /// Returns the private user plus access-token expiry for a strict bearer token.
    pub fn resolve_session(&self, headers: &HeaderMap) -> Result<(User, DateTime<Utc>), ApiError> {
        let token = extract_bearer(headers)?.ok_or_else(|| {
            ApiError::unauthorized(
                "Authentication required: send Authorization: Bearer <accessToken>",
            )
        })?;
        let store = self.store.read().expect("store lock poisoned");
        store
            .resolve_access_session(&token, Utc::now())
            .ok_or_else(|| ApiError::unauthorized("Invalid or expired access token"))
    }

    /// Resolves the acting user for content endpoints.
    ///
    /// - A present `Authorization` header is always validated strictly.
    /// - Without a header, open demo mode falls back to `usr_mira`.
    /// - With `require_auth`, a header is mandatory.
    pub fn resolve_actor(&self, headers: &HeaderMap) -> Result<User, ApiError> {
        match extract_bearer(headers)? {
            Some(token) => self.access_actor(&token),
            None if self.config.require_auth => Err(ApiError::unauthorized(
                "Authentication required: send Authorization: Bearer <accessToken>",
            )),
            None => self.default_actor(),
        }
    }

    /// Always requires a valid access token, regardless of open demo mode.
    pub fn resolve_strict_actor(&self, headers: &HeaderMap) -> Result<User, ApiError> {
        let token = extract_bearer(headers)?.ok_or_else(|| {
            ApiError::unauthorized(
                "Authentication required: send Authorization: Bearer <accessToken>",
            )
        })?;
        self.access_actor(&token)
    }

    /// WebSocket / SSE auth:
    /// 1. `?ticket=` short-lived ticket from `POST /api/v1/auth/ws-ticket`
    /// 2. `?token=` or `Authorization: Bearer` access token
    /// 3. `?userId=` demo identity (open demo mode only)
    /// 4. default demo user (open demo mode only)
    pub fn resolve_realtime_actor(
        &self,
        headers: &HeaderMap,
        ticket: Option<&str>,
        token: Option<&str>,
        user_id: Option<&str>,
    ) -> Result<User, ApiError> {
        let now = Utc::now();
        if let Some(ticket) = ticket.map(str::trim).filter(|value| !value.is_empty()) {
            let mut store = self.store.write().expect("store lock poisoned");
            let user_id = store
                .consume_ws_ticket(ticket, now)
                .ok_or_else(|| ApiError::unauthorized("Invalid or expired websocket ticket"))?;
            return store
                .public_user(&user_id)
                .ok_or_else(|| ApiError::unauthorized("Unknown websocket user"));
        }
        let header_token = extract_bearer(headers)?;
        let token = match token.map(str::trim) {
            Some(value) if !value.is_empty() => Some(value.to_string()),
            Some(_) => return Err(ApiError::unauthorized("Invalid or expired access token")),
            None => header_token,
        };
        if let Some(token) = token {
            return self.access_actor(&token);
        }
        if let Some(identity) = user_id.map(str::trim).filter(|value| !value.is_empty()) {
            if self.config.require_auth {
                return Err(ApiError::unauthorized(
                    "Authentication required: connect with a websocket ticket or access token",
                ));
            }
            let store = self.store.read().expect("store lock poisoned");
            return store
                .find_user_by_identity(identity)
                .map(|user| user.to_public())
                .ok_or_else(|| ApiError::unauthorized("Unknown demo user"));
        }
        if self.config.require_auth {
            return Err(ApiError::unauthorized(
                "Authentication required: connect with a websocket ticket or access token",
            ));
        }
        self.default_actor()
    }
}

/// Parses `Authorization: Bearer <token>`. Returns `Ok(None)` when the header
/// is absent and `Err(401)` when it is malformed.
pub fn extract_bearer(headers: &HeaderMap) -> Result<Option<String>, ApiError> {
    let Some(value) = headers.get(header::AUTHORIZATION) else {
        return Ok(None);
    };
    let text = value
        .to_str()
        .map_err(|_| ApiError::unauthorized("Invalid Authorization header"))?;
    let mut parts = text.split_whitespace();
    let scheme = parts.next().unwrap_or_default();
    let token = parts.next().unwrap_or_default();
    if !scheme.eq_ignore_ascii_case("bearer") || token.is_empty() || parts.next().is_some() {
        return Err(ApiError::unauthorized(
            "Expected Authorization: Bearer <accessToken>",
        ));
    }
    Ok(Some(token.to_string()))
}
