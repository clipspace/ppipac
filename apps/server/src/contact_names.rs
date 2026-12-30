//! Shared validity rules for display names that come from WhatsApp contacts,
//! chat titles, participants and message senders.
//!
//! WhatsApp occasionally reports a masked phone number (`+420∙∙∙∙∙∙∙66`), a raw
//! JID or a generic placeholder where a person's name should be. Those values
//! must never overwrite a real saved contact name or become a chat title.

/// Characters WhatsApp uses to mask digits in a phone placeholder.
fn is_mask_character(character: char) -> bool {
    matches!(character, '∙' | '•' | '*' | '●' | '▪' | '…')
}

/// True when the value is a group, broadcast, newsletter or status JID rather
/// than a person.
#[must_use]
pub fn is_non_person_jid(id: &str) -> bool {
    let lower = id.trim().to_ascii_lowercase();
    lower.ends_with("@g.us")
        || lower.ends_with("@broadcast")
        || lower.ends_with("@newsletter")
        || lower == "status@broadcast"
}

/// True when the value looks like a JID at all (person or group).
#[must_use]
pub fn contains_jid(value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    lower.contains('@')
        && (is_non_person_jid(&lower)
            || lower.ends_with("@s.whatsapp.net")
            || lower.ends_with("@c.us")
            || lower.ends_with("@lid")
            || lower.ends_with("@hosted")
            || lower.ends_with("@hosted.lid")
            || lower.ends_with("@g.us"))
}

const PLACEHOLDER_NAMES: &[&str] = &[
    "unknown",
    "unknown contact",
    "contact",
    "contact name",
    "whatsapp",
    "whatsapp user",
    "user",
    "unnamed",
    "no name",
    "null",
    "undefined",
    "none",
    "n/a",
    "na",
    "pending",
    "deleted",
];

/// True for an opaque username/contact handle (`d5ifzkzfxtjnzas5yrrzslrzs`)
/// rather than a human name. Mirrors the bridge/mobile rule: a long single
/// lowercase alphanumeric token (with digits, or a very long lowercase id) is
/// not a display name. Human names with spaces, capitals or diacritics stay.
#[must_use]
pub fn looks_like_opaque_contact_token(value: &str) -> bool {
    let trimmed = value.trim();
    let trimmed = trimmed.strip_prefix('@').unwrap_or(trimmed);
    if trimmed.is_empty() || trimmed.chars().any(char::is_whitespace) {
        return false;
    }
    if !trimmed.chars().all(|character| {
        character.is_ascii_lowercase()
            || character.is_ascii_digit()
            || matches!(character, '.' | '_' | '-')
    }) {
        return false;
    }
    let length = trimmed.chars().count();
    if length < 12 {
        return false;
    }
    if trimmed.chars().any(|character| character.is_ascii_digit()) {
        return true;
    }
    let has_vowel = trimmed
        .chars()
        .any(|character| matches!(character, 'a' | 'e' | 'i' | 'o' | 'u' | 'y'));
    (length >= 18 && !has_vowel) || length >= 24
}

/// True for a raw LID/JID-shaped token even when the domain is not one of the
/// known WhatsApp suffixes (`166279759564999@lid`, `123:0@hosted.lid`,
/// `166279759564999@something`).
fn looks_like_lid_or_jid_token(value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    if contains_jid(&lower) {
        return true;
    }
    let Some((user, domain)) = lower.split_once('@') else {
        return false;
    };
    if user.is_empty()
        || domain.is_empty()
        || lower.chars().any(char::is_whitespace)
        || !domain
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '-'))
    {
        return false;
    }
    domain == "lid"
        || domain.ends_with(".lid")
        || user
            .chars()
            .all(|character| character.is_ascii_digit() || matches!(character, ':' | '_' | '-'))
}

/// True for a formatted phone label (`+420722716449`) that is safe to show as
/// a notification sender fallback. Bare digit strings (raw LID digits) and
/// masked numbers are deliberately rejected; they are opaque ids, not phones.
#[must_use]
pub fn valid_sender_phone_label(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.len() < 8 || trimmed.len() > 32 {
        return None;
    }
    let rest = trimmed.strip_prefix('+')?;
    if !rest.chars().all(|character| {
        character.is_ascii_digit() || matches!(character, ' ' | '-' | '(' | ')' | '.')
    }) {
        return None;
    }
    let digits = rest.chars().filter(char::is_ascii_digit).count();
    (digits >= 6).then(|| trimmed.to_owned())
}

/// Best safe display label for a notification sender: a plausible human name
/// first, otherwise a formatted phone number. Raw LID/JID ids, opaque username
/// tokens and bare digits return `None` so callers fall back to neutral.
#[must_use]
pub fn valid_sender_label(value: &str) -> Option<String> {
    valid_contact_name(value).or_else(|| valid_sender_phone_label(value))
}

/// Return the trimmed name when it is a plausible human/saved contact name.
///
/// Rejects empty strings, masked phone placeholders (`+420∙∙∙∙∙∙∙66`),
/// phone-number-only values, digits, JIDs (including group/broadcast/newsletter
/// ids), opaque usernames (`d5ifzkzfxtjnzas5yrrzslrzs`), values without any
/// letter and generic placeholders such as `Unknown`.
#[must_use]
pub fn valid_contact_name(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return None;
    }
    if trimmed.chars().any(is_mask_character) {
        return None;
    }
    if looks_like_lid_or_jid_token(trimmed) {
        return None;
    }
    if looks_like_opaque_contact_token(trimmed) {
        return None;
    }
    if !trimmed.chars().any(char::is_alphabetic) {
        return None;
    }
    let lower = trimmed.to_lowercase();
    if PLACEHOLDER_NAMES.contains(&lower.as_str()) {
        return None;
    }
    Some(trimmed.to_owned())
}

/// True when the value is empty, masked, a phone number, a JID or a generic
/// placeholder rather than a usable contact name.
#[must_use]
pub fn is_placeholder_name(value: &str) -> bool {
    valid_contact_name(value).is_none()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_real_names_including_diacritics_and_symbols() {
        for name in [
            "Jakub Sixta",
            "Tadeáš Kótka",
            "Jana Maršálová",
            "Mariana",
            "Blbýsek 💀",
            "Kubík",
            "A",
        ] {
            assert_eq!(valid_contact_name(name).as_deref(), Some(name));
            assert!(!is_placeholder_name(name), "{name}");
        }
    }

    #[test]
    fn rejects_masked_phones_ids_and_generic_placeholders() {
        for raw in [
            "",
            "   ",
            "+420∙∙∙∙∙∙∙66",
            "+420•••••••56",
            "+420******66",
            "+420777123456",
            "+420 777 123 456",
            "420777123456",
            "123456",
            "420123@s.whatsapp.net",
            "123@lid",
            "123@hosted.lid",
            "120363041208266147@g.us",
            "123@newsletter",
            "status@broadcast",
            "unknown",
            "Unknown",
            "Contact",
            "null",
            "💀💀",
            "---",
            "d5ifzkzfxtjnzas5yrrzslrzs",
            "anna123456789",
            "@d5ifzkzfxtjnzas5yrrzslrzs",
            "166279759564999@lid",
            "166279759564999@something",
            "166279759564999:0@hosted.lid",
            "166279759564999",
        ] {
            assert_eq!(valid_contact_name(raw), None, "{raw:?}");
            assert!(is_placeholder_name(raw), "{raw:?}");
        }
    }

    #[test]
    fn sender_labels_accept_names_or_formatted_phones_only() {
        assert_eq!(valid_sender_label("Kubík").as_deref(), Some("Kubík"));
        assert_eq!(
            valid_sender_label("+420722716449").as_deref(),
            Some("+420722716449")
        );
        assert_eq!(
            valid_sender_label("+420 722 716 449").as_deref(),
            Some("+420 722 716 449")
        );
        for raw in [
            "166279759564999",
            "420722716449",
            "166279759564999@lid",
            "420722716449@s.whatsapp.net",
            "d5ifzkzfxtjnzas5yrrzslrzs",
            "@d5ifzkzfxtjnzas5yrrzslrzs",
            "+420∙∙∙∙∙∙∙66",
            "+420******66",
            "",
        ] {
            assert_eq!(valid_sender_label(raw), None, "{raw:?}");
        }
    }

    #[test]
    fn keeps_human_names_and_rejects_opaque_username_tokens() {
        for name in ["Wookie <3", "Jakub Sixta", "Jana Maršálová", "Marihuana"] {
            assert_eq!(valid_contact_name(name).as_deref(), Some(name));
        }
        for token in [
            "d5ifzkzfxtjnzas5yrrzslrzs",
            "anna123456789",
            "bcdfghjklmnpqrstvwxz",
        ] {
            assert!(looks_like_opaque_contact_token(token), "{token}");
            assert_eq!(valid_contact_name(token), None, "{token}");
        }
    }

    #[test]
    fn non_person_jids_are_classified() {
        for id in [
            "120363041208266147@g.us",
            "123@broadcast",
            "status@broadcast",
            "123@newsletter",
        ] {
            assert!(is_non_person_jid(id), "{id}");
        }
        for id in [
            "420123@s.whatsapp.net",
            "123@lid",
            "123@hosted.lid",
            "local-user",
        ] {
            assert!(!is_non_person_jid(id), "{id}");
        }
    }
}
