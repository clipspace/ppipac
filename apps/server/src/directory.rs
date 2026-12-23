//! Shared helpers for the unified "New chat" directory search.
//!
//! The aggregator itself lives in `api` because it needs storage, bridge
//! clients and the WebSocket hub. This module holds the pure ranking logic and
//! the short-lived per-bridge result cache so both can be unit tested without
//! spinning up an HTTP server.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::bridge::BridgeDirectoryContact;

/// Bridge directory results are reused briefly for search-as-you-type. The
/// cache stays per server state, never shared across users or instances.
pub const DIRECTORY_CACHE_TTL: Duration = Duration::from_secs(15);
/// Upper bound on cached bridge results; evicts the oldest entry when full.
pub const DIRECTORY_CACHE_MAX_ENTRIES: usize = 256;

/// Cache key: one bridge target (account or legacy session), normalized query
/// and per-bridge limit. Including the limit keeps a later larger request from
/// silently receiving a truncated cached list.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct DirectoryCacheKey {
    pub target: String,
    pub query: String,
    pub limit: u32,
}

impl DirectoryCacheKey {
    #[must_use]
    pub fn new(target: impl Into<String>, query: &str, limit: u32) -> Self {
        Self {
            target: target.into(),
            query: query.trim().to_lowercase(),
            limit,
        }
    }
}

#[derive(Debug, Default)]
pub struct DirectoryCache {
    entries: HashMap<DirectoryCacheKey, (Instant, Vec<BridgeDirectoryContact>)>,
}

impl DirectoryCache {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn get(&mut self, key: &DirectoryCacheKey) -> Option<Vec<BridgeDirectoryContact>> {
        let now = Instant::now();
        self.entries
            .retain(|_, (at, _)| now.duration_since(*at) < DIRECTORY_CACHE_TTL);
        self.entries.get(key).map(|(_, contacts)| contacts.clone())
    }

    pub fn put(&mut self, key: DirectoryCacheKey, contacts: Vec<BridgeDirectoryContact>) {
        let now = Instant::now();
        self.entries
            .retain(|_, (at, _)| now.duration_since(*at) < DIRECTORY_CACHE_TTL);
        if !self.entries.contains_key(&key) && self.entries.len() >= DIRECTORY_CACHE_MAX_ENTRIES {
            if let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(key, _)| key.clone())
            {
                self.entries.remove(&oldest);
            }
        }
        self.entries.insert(key, (now, contacts));
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }
}

fn digits_only(value: &str) -> String {
    value.chars().filter(char::is_ascii_digit).collect()
}

fn looks_like_phone_query(value: &str) -> bool {
    !value.is_empty()
        && value.chars().all(|character| {
            character.is_ascii_digit()
                || matches!(character, '+' | ' ' | '-' | '(' | ')' | '.' | '/')
        })
}

/// Rank one query against the display/identity fields of a contact or chat.
///
/// Returns `None` when nothing matches; otherwise `0` for an exact match on a
/// phone, username, remote/user/thread id or title, `1` for a prefix and `2`
/// for a substring. Phone numbers are compared by digits when the query looks
/// like a phone number (at least four digits), so `+420 777` matches
/// `420777123456` even across formatting.
#[must_use]
pub fn query_rank(needle: &str, fields: &[Option<&str>]) -> Option<u8> {
    let needle = needle.trim();
    if needle.is_empty() {
        return None;
    }
    let lower = needle.to_lowercase();
    let without_at = lower.strip_prefix('@').unwrap_or(&lower);
    let stripped = (!without_at.is_empty()).then_some(without_at);
    let phone_digits = if looks_like_phone_query(needle) {
        let digits = digits_only(needle);
        (digits.len() >= 4).then_some(digits)
    } else {
        None
    };

    let mut best: Option<u8> = None;
    let mut consider = |rank: u8| {
        if best.is_none_or(|current| rank < current) {
            best = Some(rank);
        }
    };

    for field in fields.iter().flatten() {
        let value = field.trim();
        if value.is_empty() {
            continue;
        }
        let value_lower = value.to_lowercase();
        if value_lower == lower || stripped == Some(value_lower.as_str()) {
            consider(0);
            continue;
        }
        if value_lower.starts_with(&lower)
            || stripped.is_some_and(|query| value_lower.starts_with(query))
        {
            consider(1);
            continue;
        }
        if value_lower.contains(&lower) || stripped.is_some_and(|query| value_lower.contains(query))
        {
            consider(2);
        }
        if let Some(query_digits) = phone_digits.as_deref() {
            let field_digits = digits_only(value);
            if field_digits.is_empty() {
                continue;
            }
            if field_digits == query_digits {
                consider(0);
            } else if field_digits.starts_with(query_digits) {
                consider(1);
            } else if field_digits.contains(query_digits) {
                consider(2);
            }
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranking_prefers_exact_then_prefix_then_substring() {
        let fields = |values: &[&'static str]| {
            let owned: Vec<Option<&'static str>> =
                values.iter().map(|value| Some(*value)).collect();
            owned
        };
        assert_eq!(query_rank("Alice", &fields(&["alice"])), Some(0));
        assert_eq!(query_rank("@alice", &fields(&["alice"])), Some(0));
        assert_eq!(query_rank("ali", &fields(&["alice"])), Some(1));
        assert_eq!(query_rank("lic", &fields(&["alice"])), Some(2));
        assert_eq!(query_rank("bob", &fields(&["alice"])), None);
    }

    #[test]
    fn ranking_matches_phone_digits_across_formatting() {
        let fields = [Some("+420 777 123 456")];
        assert_eq!(query_rank("+420777123456", &fields), Some(0));
        assert_eq!(query_rank("420 777", &fields), Some(1));
        assert_eq!(query_rank("777 123", &fields), Some(2));
        // Short digit queries are treated as text, not phone numbers.
        assert_eq!(query_rank("420", &fields), Some(2));
    }

    #[test]
    fn cache_is_bounded_and_evicts_oldest() {
        let mut cache = DirectoryCache::new();
        for index in 0..(DIRECTORY_CACHE_MAX_ENTRIES + 5) {
            cache.put(
                DirectoryCacheKey::new("target", &format!("q{index}"), 20),
                Vec::new(),
            );
        }
        assert_eq!(cache.len(), DIRECTORY_CACHE_MAX_ENTRIES);
        assert!(cache
            .get(&DirectoryCacheKey::new("target", "q0", 20))
            .is_none());
        assert!(cache
            .get(&DirectoryCacheKey::new("target", "Q260", 20))
            .is_some());
    }
}
