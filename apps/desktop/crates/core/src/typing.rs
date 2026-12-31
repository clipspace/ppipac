//! Per-chat, per-user remote typing state.
//!
//! The realtime socket carries `user_id` on every typing event, so a group can
//! show several people typing without one person's `is_typing: false` (or TTL
//! expiry) wiping out everyone else. The store keeps monotonic `Instant`
//! timestamps for each sender and filters the signed-in user's own echo so a
//! second device never renders our own typing as an incoming bubble.

use std::collections::HashMap;
use std::time::{Duration, Instant};

/// How long a remote typing signal stays visible without a refresh.
pub const TYPING_TTL: Duration = Duration::from_secs(5);

/// Active typing senders keyed by chat, then by sender user id.
#[derive(Debug, Clone, Default)]
pub struct TypingStore {
    chats: HashMap<String, HashMap<String, Instant>>,
}

impl TypingStore {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Apply one `typing` realtime event. `is_typing: false` stops only that
    /// sender; own-user events are ignored both ways.
    pub fn record(
        &mut self,
        chat_id: &str,
        user_id: &str,
        is_typing: bool,
        now: Instant,
        own_user_id: Option<&str>,
    ) {
        let chat_id = chat_id.trim();
        let user_id = user_id.trim();
        if chat_id.is_empty() || user_id.is_empty() {
            return;
        }
        if own_user_id.is_some_and(|own| own.trim() == user_id) {
            return;
        }
        if is_typing {
            self.chats
                .entry(chat_id.to_owned())
                .or_default()
                .insert(user_id.to_owned(), now);
        } else {
            self.stop_user(chat_id, user_id);
        }
    }

    /// Remove one sender without touching other typers in the same chat.
    pub fn stop_user(&mut self, chat_id: &str, user_id: &str) {
        let chat_id = chat_id.trim();
        let user_id = user_id.trim();
        let remove_chat = if let Some(users) = self.chats.get_mut(chat_id) {
            users.remove(user_id);
            users.is_empty()
        } else {
            false
        };
        if remove_chat {
            self.chats.remove(chat_id);
        }
    }

    /// Drop all typing state for a chat (leaving a conversation or deleting it).
    pub fn clear_chat(&mut self, chat_id: &str) {
        self.chats.remove(chat_id);
    }

    /// Drop every chat's typing state (lock, logout, session loss).
    pub fn clear(&mut self) {
        self.chats.clear();
    }

    /// Drop expired senders and empty chats.
    pub fn prune(&mut self, now: Instant, ttl: Duration) {
        self.chats.retain(|_, users| {
            users.retain(|_, at| is_fresh(now, *at, ttl));
            !users.is_empty()
        });
    }

    /// Stable, sorted sender ids currently typing in `chat_id`.
    #[must_use]
    pub fn typing_users(&self, chat_id: &str, now: Instant) -> Vec<String> {
        self.typing_users_with_ttl(chat_id, now, TYPING_TTL)
    }

    /// Sorted sender ids still inside a custom freshness window.
    #[must_use]
    pub fn typing_users_with_ttl(&self, chat_id: &str, now: Instant, ttl: Duration) -> Vec<String> {
        let Some(users) = self.chats.get(chat_id) else {
            return Vec::new();
        };
        let mut ids: Vec<String> = users
            .iter()
            .filter(|(_, at)| is_fresh(now, **at, ttl))
            .map(|(id, _)| id.clone())
            .collect();
        ids.sort();
        ids
    }

    /// Whether anyone is visibly typing in `chat_id`.
    #[must_use]
    pub fn is_typing(&self, chat_id: &str, now: Instant, ttl: Duration) -> bool {
        self.typing_users_with_ttl(chat_id, now, ttl)
            .first()
            .is_some()
    }

    /// Whether any chat has a fresh typer; drives the animation frame loop.
    #[must_use]
    pub fn has_active(&self, now: Instant, ttl: Duration) -> bool {
        self.chats
            .values()
            .any(|users| users.values().any(|at| is_fresh(now, *at, ttl)))
    }
}

fn is_fresh(now: Instant, at: Instant, ttl: Duration) -> bool {
    now.saturating_duration_since(at) < ttl
}

/// Human-readable typing label. Direct chats stay as just the animated bubble
/// ("typing…"); groups name one or two senders and count larger crowds.
#[must_use]
pub fn typing_label(names: &[String], direct: bool) -> String {
    if direct {
        return "typing…".to_owned();
    }
    let names: Vec<&str> = names
        .iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty())
        .collect();
    match names.as_slice() {
        [] => "typing…".to_owned(),
        [one] => format!("{one} is typing…"),
        [first, second] if first.eq_ignore_ascii_case(second) => "2 people are typing…".to_owned(),
        [first, second] => format!("{first} and {second} are typing…"),
        many => format!("{} people are typing…", many.len()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracks_multiple_users_per_chat_without_collapsing() {
        let mut store = TypingStore::new();
        let now = Instant::now();
        store.record("c1", "u2", true, now, Some("me"));
        store.record("c1", "u1", true, now, Some("me"));
        assert_eq!(
            store.typing_users("c1", now),
            vec!["u1".to_owned(), "u2".to_owned()]
        );
        assert!(store.is_typing("c1", now, TYPING_TTL));

        // One sender stopping keeps the other one visible.
        store.record("c1", "u1", false, now, Some("me"));
        assert_eq!(store.typing_users("c1", now), vec!["u2".to_owned()]);
        store.record("c1", "u2", false, now, Some("me"));
        assert!(store.typing_users("c1", now).is_empty());
        assert!(!store.has_active(now, TYPING_TTL));
    }

    #[test]
    fn refreshes_and_expires_by_ttl() {
        let mut store = TypingStore::new();
        let start = Instant::now();
        store.record("c1", "u1", true, start, None);
        let refreshed = start + Duration::from_secs(3);
        store.record("c1", "u1", true, refreshed, None);

        assert!(store.is_typing("c1", start + Duration::from_secs(4), TYPING_TTL));
        assert!(!store.is_typing("c1", refreshed + TYPING_TTL, TYPING_TTL));
        assert!(store.is_typing(
            "c1",
            refreshed + TYPING_TTL - Duration::from_millis(1),
            TYPING_TTL
        ));

        store.prune(refreshed + TYPING_TTL, TYPING_TTL);
        assert!(store.typing_users("c1", refreshed + TYPING_TTL).is_empty());
        assert!(!store.has_active(refreshed + TYPING_TTL, TYPING_TTL));
    }

    #[test]
    fn ignores_own_user_echoes() {
        let mut store = TypingStore::new();
        let now = Instant::now();
        store.record("c1", "me", true, now, Some("me"));
        assert!(!store.is_typing("c1", now, TYPING_TTL));
        store.record("c1", "me", false, now, Some("me"));
        assert!(!store.is_typing("c1", now, TYPING_TTL));
        assert!(store.typing_users("c1", now).is_empty());
    }

    #[test]
    fn isolates_chats_and_clears_on_leave_or_send() {
        let mut store = TypingStore::new();
        let now = Instant::now();
        store.record("c1", "u1", true, now, None);
        store.record("c2", "u2", true, now, None);
        assert_eq!(store.typing_users("c1", now), vec!["u1".to_owned()]);
        assert_eq!(store.typing_users("c2", now), vec!["u2".to_owned()]);

        store.clear_chat("c1");
        assert!(store.typing_users("c1", now).is_empty());
        assert_eq!(store.typing_users("c2", now), vec!["u2".to_owned()]);

        store.stop_user("c2", "u2");
        assert!(!store.has_active(now, TYPING_TTL));

        store.record("c3", "u3", true, now, None);
        store.clear();
        assert!(store.typing_users("c3", now).is_empty());
    }

    #[test]
    fn ignores_empty_ids_and_handles_whitespace() {
        let mut store = TypingStore::new();
        let now = Instant::now();
        store.record("", "u1", true, now, None);
        store.record("c1", "  ", true, now, None);
        assert!(!store.has_active(now, TYPING_TTL));

        store.record(" c1 ", " u1 ", true, now, None);
        assert_eq!(store.typing_users("c1", now), vec!["u1".to_owned()]);
    }

    #[test]
    fn formats_direct_and_group_labels() {
        let one = vec!["Alice".to_owned()];
        let two = vec!["Alice".to_owned(), "Bob".to_owned()];
        let three = vec!["Alice".to_owned(), "Bob".to_owned(), "Cara".to_owned()];

        assert_eq!(typing_label(&one, true), "typing…");
        assert_eq!(typing_label(&[], true), "typing…");
        assert_eq!(typing_label(&[], false), "typing…");
        assert_eq!(typing_label(&one, false), "Alice is typing…");
        assert_eq!(typing_label(&two, false), "Alice and Bob are typing…");
        assert_eq!(typing_label(&three, false), "3 people are typing…");
        assert_eq!(
            typing_label(&["Alice".to_owned(), " alice ".to_owned()], false),
            "2 people are typing…"
        );
        assert_eq!(
            typing_label(&["".to_owned(), "  ".to_owned()], false),
            "typing…"
        );
    }
}
