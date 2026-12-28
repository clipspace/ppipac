//! Shared helpers for the unified "New chat" directory search.
//!
//! The aggregator itself lives in `api` because it needs storage, bridge
//! clients and the WebSocket hub. This module holds the pure ranking logic and
//! the short-lived per-bridge result cache so both can be unit tested without
//! spinning up an HTTP server.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use uuid::Uuid;

use crate::bridge::BridgeDirectoryContact;
use crate::models::Source;

/// Bridge directory results are reused briefly for search-as-you-type. The
/// cache stays per server state, never shared across users or instances.
pub const DIRECTORY_CACHE_TTL: Duration = Duration::from_secs(15);
/// Upper bound on cached bridge results; evicts the oldest entry when full.
pub const DIRECTORY_CACHE_MAX_ENTRIES: usize = 256;
/// Local direct chats plus their resolved contact identities are aggregated
/// with a handful of queries per chat, so a short per-user snapshot keeps
/// search-as-you-type cheap. New direct chats created through the API
/// invalidate the user's snapshot immediately; bridge-driven inserts become
/// visible within the TTL.
pub const LOCAL_DIRECTORY_CACHE_TTL: Duration = Duration::from_secs(10);
/// Upper bound on per-user local directory snapshots.
pub const LOCAL_DIRECTORY_CACHE_MAX_ENTRIES: usize = 64;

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

/// One local direct chat with the contact identity already resolved from the
/// contacts/participants/alias tables. Query ranking runs in memory over this
/// snapshot, so a search never repeats the per-chat N+1 lookups.
#[derive(Debug, Clone)]
pub struct CachedLocalDirectChat {
    pub chat_id: Uuid,
    pub source: Source,
    pub account_id: Option<Uuid>,
    pub remote_id: Option<String>,
    /// Stored chat title; the response title falls back to the phone/peer id
    /// when it is empty.
    pub title: String,
    pub contact_name: Option<String>,
    pub phone: Option<String>,
    pub avatar_url: Option<String>,
    pub recency: i64,
    pub alias_ids: Vec<String>,
}

impl CachedLocalDirectChat {
    /// Display title shared by the cached row and the directory entry.
    #[must_use]
    pub fn display_title(&self) -> String {
        if !self.title.trim().is_empty() {
            return self.title.trim().to_owned();
        }
        [self.phone.as_deref(), self.remote_id.as_deref()]
            .into_iter()
            .flatten()
            .map(str::trim)
            .find(|value| !value.is_empty())
            .unwrap_or("Unknown contact")
            .to_owned()
    }
}

/// Short-lived per-user snapshot of the local direct chats. Bounded like the
/// bridge cache: oldest entry is evicted when the map is full and entries
/// expire after [`LOCAL_DIRECTORY_CACHE_TTL`].
#[derive(Debug, Default)]
pub struct LocalDirectoryCache {
    entries: HashMap<Uuid, (Instant, Vec<CachedLocalDirectChat>)>,
}

impl LocalDirectoryCache {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn get(&mut self, user_id: Uuid) -> Option<Vec<CachedLocalDirectChat>> {
        let now = Instant::now();
        self.entries
            .retain(|_, (at, _)| now.duration_since(*at) < LOCAL_DIRECTORY_CACHE_TTL);
        self.entries.get(&user_id).map(|(_, chats)| chats.clone())
    }

    pub fn put(&mut self, user_id: Uuid, chats: Vec<CachedLocalDirectChat>) {
        let now = Instant::now();
        self.entries
            .retain(|_, (at, _)| now.duration_since(*at) < LOCAL_DIRECTORY_CACHE_TTL);
        if !self.entries.contains_key(&user_id)
            && self.entries.len() >= LOCAL_DIRECTORY_CACHE_MAX_ENTRIES
        {
            if let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(user_id, _)| *user_id)
            {
                self.entries.remove(&oldest);
            }
        }
        self.entries.insert(user_id, (now, chats));
    }

    pub fn invalidate(&mut self, user_id: Uuid) {
        self.entries.remove(&user_id);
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

/// Case- and diacritic-insensitive folding shared with the clients: strips
/// combining marks and maps letters without a canonical decomposition
/// (`ß -> ss`, `ł -> l`, `đ -> d`, ...). "Jachym Solta" matches "Jáchym Šolta".
fn fold_search(value: &str) -> String {
    let mut folded = String::with_capacity(value.len());
    for character in value.chars().flat_map(char::to_lowercase) {
        match character {
            'ß' => folded.push_str("ss"),
            'æ' => folded.push_str("ae"),
            'œ' => folded.push_str("oe"),
            'ø' => folded.push('o'),
            'đ' | 'ð' | 'ď' => folded.push('d'),
            'ł' | 'ĺ' | 'ľ' => folded.push('l'),
            'ı' => folded.push('i'),
            'þ' => folded.push_str("th"),
            'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' | 'ă' | 'ą' => folded.push('a'),
            'č' | 'ć' | 'ĉ' | 'ċ' | 'ç' => folded.push('c'),
            'é' | 'è' | 'ê' | 'ë' | 'ě' | 'ē' | 'ĕ' | 'ė' | 'ę' => folded.push('e'),
            'í' | 'ì' | 'î' | 'ï' | 'ī' | 'ĭ' | 'į' | 'ǐ' => folded.push('i'),
            'ň' | 'ñ' | 'ń' | 'ņ' => folded.push('n'),
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ő' | 'ō' | 'ŏ' | 'ǒ' => folded.push('o'),
            'ř' | 'ŕ' | 'ŗ' => folded.push('r'),
            'š' | 'ś' | 'ŝ' | 'ş' | 'ș' => folded.push('s'),
            'ť' | 'ţ' | 'ŧ' | 'ț' => folded.push('t'),
            'ú' | 'ù' | 'û' | 'ü' | 'ů' | 'ū' | 'ŭ' | 'ű' | 'ų' => folded.push('u'),
            'ý' | 'ÿ' | 'ŷ' => folded.push('y'),
            'ž' | 'ź' | 'ż' | 'ẑ' => folded.push('z'),
            'ģ' => folded.push('g'),
            'ķ' => folded.push('k'),
            // Combining diacritical marks (already-decomposed input).
            '\u{0300}'..='\u{036f}' => {}
            other => folded.push(other),
        }
    }
    folded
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
    let folded_needle = fold_search(needle);
    let without_at = folded_needle.strip_prefix('@').unwrap_or(&folded_needle);
    let stripped = (!without_at.is_empty()).then_some(without_at.to_owned());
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
        let value_folded = fold_search(value);
        if value_folded == folded_needle || stripped.as_deref() == Some(value_folded.as_str()) {
            consider(0);
            continue;
        }
        if value_folded.starts_with(&folded_needle)
            || stripped
                .as_deref()
                .is_some_and(|query| value_folded.starts_with(query))
        {
            consider(1);
            continue;
        }
        if value_folded.contains(&folded_needle)
            || stripped
                .as_deref()
                .is_some_and(|query| value_folded.contains(query))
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
    fn ranking_folds_case_and_diacritics() {
        let fields = [Some("Jáchym Šolta"), Some("Tadeáš Kótka")];
        assert_eq!(query_rank("Jachym Solta", &fields), Some(0));
        assert_eq!(query_rank("jachym", &fields), Some(1));
        assert_eq!(query_rank("SOLTA", &fields), Some(2));
        assert_eq!(query_rank("Kotka", &[Some("Tadeáš Kótka")]), Some(2));
        // German and Polish special letters fold too.
        assert_eq!(query_rank("strasse", &[Some("Straße")]), Some(0));
        assert_eq!(query_rank("lukasz", &[Some("Łukasz")]), Some(0));
        assert_eq!(query_rank("novak", &[Some("Novák")]), Some(0));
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

    #[test]
    fn local_directory_cache_is_bounded_and_invalidated_per_user() {
        let mut cache = LocalDirectoryCache::new();
        let chat = |index: usize| CachedLocalDirectChat {
            chat_id: Uuid::new_v4(),
            source: Source::Whatsapp,
            account_id: None,
            remote_id: Some(format!("{index}@s.whatsapp.net")),
            title: format!("Chat {index}"),
            contact_name: None,
            phone: None,
            avatar_url: None,
            recency: i64::try_from(index).unwrap_or(0),
            alias_ids: Vec::new(),
        };
        for _ in 0..=LOCAL_DIRECTORY_CACHE_MAX_ENTRIES {
            let user = Uuid::new_v4();
            cache.put(user, vec![chat(0)]);
        }
        assert_eq!(cache.len(), LOCAL_DIRECTORY_CACHE_MAX_ENTRIES);
        let user = Uuid::new_v4();
        cache.put(user, vec![chat(1)]);
        assert_eq!(cache.get(user).expect("cached").len(), 1);
        cache.invalidate(user);
        assert!(cache.get(user).is_none());
    }
}
