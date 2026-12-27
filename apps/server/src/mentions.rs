//! `@mention` resolution, kept pure so ingestion and notifications agree.
//!
//! `WhatsApp` puts the user part of the mentioned person's JID into the text
//! (`@125413296730353`), which is unreadable. The server knows names from the
//! member list, contacts and earlier messages in the chat, so it localizes the
//! token at ingest and stores the resolved names with the message.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// One resolved mention stored with a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MentionRef {
    /// Network user part: `125413296730353` (from `…@lid`) or a username.
    pub token: String,
    /// Display name known at ingest. Empty values are never stored.
    pub name: String,
}

/// One person a name index can be built from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NameSource {
    /// Network id (`123@lid`, `123@s.whatsapp.net`, `@user:server`).
    pub id: String,
    pub name: Option<String>,
    /// Phone number in any format; only its digits matter.
    pub phone: Option<String>,
}

/// The part of a JID `WhatsApp` puts in a mention token: `123@s.whatsapp.net`
/// becomes `123`, and `123:4@lid` becomes `123`.
#[must_use]
pub fn mention_token(remote_id: &str) -> &str {
    remote_id
        .split(['@', ':'])
        .next()
        .filter(|token| !token.is_empty())
        .unwrap_or(remote_id)
}

fn digits_only(value: &str) -> String {
    value.chars().filter(char::is_ascii_digit).collect()
}

/// Names that are really a masked phone number (`+420∙∙∙∙∙∙∙56`) are not names.
fn clean_name(value: &str) -> Option<&str> {
    let name = value.trim();
    if name.is_empty() || !name.chars().any(char::is_alphabetic) {
        return None;
    }
    Some(name)
}

fn is_group_jid(id: &str) -> bool {
    id.ends_with("@g.us")
        || id.ends_with("@broadcast")
        || id.ends_with("@newsletter")
        || id == "status@broadcast"
}

/// Whether a participant id can be sent to `WhatsApp` as a mention JID.
///
/// Group, broadcast and newsletter JIDs are not people; neither are empty or
/// malformed ids (`@lid`, `123@`, ids with whitespace). Device-suffixed lids
/// such as `123:4@lid` are valid.
#[must_use]
pub fn is_mentionable_jid(id: &str) -> bool {
    if id.is_empty() || is_group_jid(id) {
        return false;
    }
    if id.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return false;
    }
    let Some((user, server)) = id.split_once('@') else {
        return false;
    };
    if server.is_empty() || server.contains('@') {
        return false;
    }
    let user = user.split(':').next().unwrap_or("");
    let valid_user = !user.is_empty()
        && user
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'));
    let valid_server = server
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-'));
    valid_user && valid_server
}

/// True when `text` contains `@token` as a standalone, boundary-delimited
/// mention. `token` must already be lowercased and `text_lower` lowercased by
/// the caller. A trailing `-` or `_` continues the token (`@anna-b` must not
/// match `anna`); a dot only ends the token when it is sentence punctuation,
/// not the start of a longer domain-like handle (`@anna.com`).
#[must_use]
pub fn contains_at_token(text_lower: &str, token_lower: &str) -> bool {
    if token_lower.is_empty() {
        return false;
    }
    let needle = format!("@{token_lower}");
    text_lower.match_indices(&needle).any(|(at, _)| {
        let before = text_lower[..at].chars().next_back();
        let before_ok = before.is_none_or(|ch| {
            !(ch.is_alphanumeric() || matches!(ch, '@' | '.' | '_' | '+' | '-' | '/' | '\\'))
        });
        let rest = &text_lower[at + needle.len()..];
        let mut after_chars = rest.chars();
        let after_ok = match after_chars.next() {
            None => true,
            Some(ch) if ch.is_alphanumeric() || matches!(ch, '_' | '-' | '+') => false,
            Some('.') => !after_chars
                .next()
                .is_some_and(|next| next.is_alphanumeric() || matches!(next, '_' | '-')),
            Some(_) => true,
        };
        before_ok && after_ok
    })
}

/// True when `text` contains a standalone `@all` token, not the tail of an
/// email (`foo@all`) or the prefix of a longer word (`@allx`). Matching is
/// case-sensitive by design: only lowercase `@all` expands, `@ALL` stays
/// ordinary text.
#[must_use]
pub fn contains_at_all(text: &str) -> bool {
    text.match_indices("@all").any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let before_ok = before.is_none_or(|ch| {
            !(ch.is_alphanumeric() || matches!(ch, '@' | '.' | '_' | '+' | '-' | '/' | '\\'))
        });
        let after = text[at + "@all".len()..].chars().next();
        let after_ok = after.is_none_or(|ch| !(ch.is_alphanumeric() || ch == '_'));
        before_ok && after_ok
    })
}

/// Build `token -> name` from every source available for one chat.
///
/// The phone-number twin of a LID borrows its name, because a message can
/// mention either form and `WhatsApp` groups are migrating to LIDs.
#[must_use]
pub fn name_index(sources: &[NameSource]) -> HashMap<String, String> {
    let mut index: HashMap<String, String> = HashMap::new();
    let mut phone_names: HashMap<String, String> = HashMap::new();

    for source in sources {
        if source.id.is_empty() || is_group_jid(&source.id) {
            continue;
        }
        let Some(name) = source.name.as_deref().and_then(clean_name) else {
            continue;
        };
        let token = mention_token(&source.id);
        if !token.is_empty() {
            index
                .entry(token.to_owned())
                .or_insert_with(|| name.to_owned());
        }
        if let Some(phone) = source.phone.as_deref() {
            let phone = digits_only(phone);
            if phone.len() >= 7 {
                phone_names.entry(phone).or_insert_with(|| name.to_owned());
            }
        }
        let digits = digits_only(token);
        if digits == token && digits.len() >= 7 {
            phone_names.entry(digits).or_insert_with(|| name.to_owned());
        }
    }

    for source in sources {
        if source.id.is_empty() || is_group_jid(&source.id) {
            continue;
        }
        let token = mention_token(&source.id);
        if token.is_empty() || index.contains_key(token) {
            continue;
        }
        let phone = source.phone.as_deref().map(digits_only);
        let name = phone
            .as_deref()
            .and_then(|phone| phone_names.get(phone))
            .or_else(|| phone_names.get(token));
        if let Some(name) = name {
            index.insert(token.to_owned(), name.clone());
        }
    }

    for (phone, name) in phone_names {
        index.entry(phone).or_insert(name);
    }
    index
}

/// Replace `@<token>` with `@<replacement>`, but only when the token ends at a
/// word boundary. `@123` must not rewrite the prefix of `@1234`.
#[must_use]
pub fn replace_at_token(text: &str, token: &str, replacement: &str) -> Option<String> {
    if token.is_empty() {
        return None;
    }
    let needle = format!("@{token}");
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    let mut replaced = false;
    while let Some(index) = rest.find(&needle) {
        let after = rest[index + needle.len()..].chars().next();
        let boundary = after.is_none_or(|next| !next.is_alphanumeric());
        out.push_str(&rest[..index]);
        if boundary {
            out.push('@');
            out.push_str(replacement);
            replaced = true;
        } else {
            out.push_str(&needle);
        }
        rest = &rest[index + needle.len()..];
    }
    out.push_str(rest);
    replaced.then_some(out)
}

/// Localize every known `@token` in `text` and report the names that were used.
///
/// Unknown tokens are left untouched: the client (and the notification body)
/// shortens them at display time, and a member sync can resolve them later.
#[must_use]
pub fn localize(text: &str, names: &HashMap<String, String>) -> (String, Vec<MentionRef>) {
    if !text.contains('@') || names.is_empty() {
        return (text.to_owned(), Vec::new());
    }
    let mut entries = names
        .iter()
        .filter(|(token, name)| !token.is_empty() && !name.trim().is_empty())
        .collect::<Vec<_>>();
    // Longest token first: `@420123456` must never be eaten by `@420`.
    entries.sort_by_key(|(token, _)| std::cmp::Reverse(token.len()));

    let mut localized = text.to_owned();
    let mut mentions: Vec<MentionRef> = Vec::new();
    for (token, name) in entries {
        // Long names are already the display form; do not re-wrap them.
        if token == name {
            continue;
        }
        let Some(next) = replace_at_token(&localized, token, name) else {
            continue;
        };
        localized = next;
        if !mentions
            .iter()
            .any(|mention| mention.token == *token && mention.name == *name)
        {
            mentions.push(MentionRef {
                token: token.clone(),
                name: name.clone(),
            });
        }
    }
    mentions.sort_by(|left, right| left.token.cmp(&right.token));
    (localized, mentions)
}

/// Byte span of a numeric mention token at `at`, if the `@` really starts one.
fn digit_token_at(text: &str, at: usize) -> Option<(usize, &str)> {
    if at > 0 {
        let before = text[..at].chars().next_back()?;
        if before.is_ascii_alphanumeric()
            || matches!(before, '@' | '.' | '_' | '+' | '-' | '/' | '\\')
        {
            return None;
        }
    }
    let rest = &text[at + 1..];
    let length = rest
        .chars()
        .take_while(char::is_ascii_digit)
        .map(char::len_utf8)
        .sum::<usize>();
    if !(7..=20).contains(&length) {
        return None;
    }
    let token = &rest[..length];
    let after = rest[length..].chars().next();
    if after.is_some_and(|next| next.is_ascii_digit()) {
        return None;
    }
    Some((at + 1 + length, token))
}

/// What a notification should show for a token nobody could name: a phone
/// number when the digits look like one, otherwise the first four digits.
#[must_use]
pub fn mention_fallback(token: &str) -> String {
    if token.len() >= 9 && token.len() <= 13 {
        return format!("+{token}");
    }
    let head = token.chars().take(4).collect::<String>();
    format!("@{head}…")
}

/// Shorten every unresolved numeric mention so a banner never prints fifteen
/// digits. Known tokens were already replaced by [`localize`].
#[must_use]
pub fn shorten_unresolved(text: &str) -> String {
    if !text.contains('@') {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0;
    let mut at = 0;
    while let Some(found) = text[at..].find('@').map(|offset| at + offset) {
        match digit_token_at(text, found) {
            Some((end, token)) => {
                out.push_str(&text[cursor..found]);
                out.push_str(&mention_fallback(token));
                cursor = end;
                at = end;
            }
            None => at = found + 1,
        }
    }
    out.push_str(&text[cursor..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(id: &str, name: Option<&str>, phone: Option<&str>) -> NameSource {
        NameSource {
            id: id.to_owned(),
            name: name.map(str::to_owned),
            phone: phone.map(str::to_owned),
        }
    }

    #[test]
    fn a_lid_borrows_the_name_its_phone_twin_carries() {
        let index = name_index(&[
            source("420777627319@s.whatsapp.net", Some("Jakub Sixta"), None),
            source("133616499732656@lid", None, Some("+420777627319")),
        ]);
        assert_eq!(
            index.get("133616499732656").map(String::as_str),
            Some("Jakub Sixta")
        );
        assert_eq!(
            index.get("420777627319").map(String::as_str),
            Some("Jakub Sixta")
        );
    }

    #[test]
    fn masked_numbers_and_group_titles_are_not_names() {
        let index = name_index(&[
            source("420777604766@s.whatsapp.net", Some("+420∙∙∙∙∙∙∙66"), None),
            source("120363041208266147@g.us", Some("Team"), None),
        ]);
        assert!(index.is_empty());
    }

    #[test]
    fn localize_reports_the_name_it_replaced() {
        let mut names = HashMap::new();
        names.insert("125413296730353".to_owned(), "Jakub Sixta".to_owned());
        let (text, mentions) = localize("@125413296730353 ty des taky ight", &names);
        assert_eq!(text, "@Jakub Sixta ty des taky ight");
        assert_eq!(
            mentions,
            vec![MentionRef {
                token: "125413296730353".to_owned(),
                name: "Jakub Sixta".to_owned(),
            }]
        );
    }

    #[test]
    fn localize_respects_word_boundaries() {
        let mut names = HashMap::new();
        names.insert("420".to_owned(), "Anna".to_owned());
        let (text, mentions) = localize("hi @420 and @4201", &names);
        assert_eq!(text, "hi @Anna and @4201");
        assert_eq!(mentions.len(), 1);
    }

    #[test]
    fn shortening_never_prints_a_long_token_or_an_email() {
        assert_eq!(shorten_unresolved("@125413296730353 hi"), "@1254… hi");
        assert_eq!(shorten_unresolved("a@b.com"), "a@b.com");
        assert_eq!(shorten_unresolved("https://x/@user"), "https://x/@user");
        assert_eq!(shorten_unresolved("@420777627319"), "+420777627319");
        assert_eq!(shorten_unresolved("nothing here"), "nothing here");
    }

    #[test]
    fn contains_at_all_matches_only_a_standalone_token() {
        for text in ["@all", "ahoj @all", "@all!", "(@all), jak se mas", "@all\n"] {
            assert!(contains_at_all(text), "{text:?}");
        }
        for text in [
            "@allx",
            "@all_2",
            "foo@all",
            "a@all.com",
            "@all2",
            "@ALL",
            "all",
            "",
        ] {
            assert!(!contains_at_all(text), "{text:?}");
        }
    }

    #[test]
    fn mentionable_jids_are_people_only() {
        for id in [
            "123@s.whatsapp.net",
            "125413296730353@lid",
            "123:4@lid",
            "420777627319@c.us",
        ] {
            assert!(is_mentionable_jid(id), "{id}");
        }
        for id in [
            "",
            "  ",
            "120363041208266147@g.us",
            "status@broadcast",
            "123@newsletter",
            "not-a-jid",
            "@lid",
            "123@",
            "a@b@c",
            "123 @lid",
            "user name@lid",
        ] {
            assert!(!is_mentionable_jid(id), "{id:?}");
        }
    }
}
