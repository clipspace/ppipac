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

/// Return the trimmed name when it is a plausible human/saved contact name.
///
/// Rejects empty strings, masked phone placeholders (`+420∙∙∙∙∙∙∙66`),
/// phone-number-only values, digits, JIDs (including group/broadcast/newsletter
/// ids), values without any letter and generic placeholders such as `Unknown`.
#[must_use]
pub fn valid_contact_name(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return None;
    }
    if trimmed.chars().any(is_mask_character) {
        return None;
    }
    if contains_jid(trimmed) {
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
        ] {
            assert_eq!(valid_contact_name(raw), None, "{raw:?}");
            assert!(is_placeholder_name(raw), "{raw:?}");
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
