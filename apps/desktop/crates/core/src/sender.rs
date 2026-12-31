//! Pure sender label, identity and initials rules, ported from the mobile
//! `lib/sender-label.ts` and `lib/format.ts`.
//!
//! The desktop surface renders coloured initials avatars next to group bubbles,
//! chat rows and poll voters. Keeping the label validation and colour hash out
//! of the view means an unreadable JID, phone placeholder or masked name can
//! never become a displayed person, while emoji-only names and Instagram
//! numeric user pks still resolve honestly.

use crate::models::{ChatParticipant, Contact, Message};

pub const UNKNOWN_MEMBER: &str = "Unknown member";
pub const SOMEONE: &str = "Someone";

/// Sources whose bridge delivers chat and participant profile photos.
#[must_use]
pub fn source_has_profile_photos(source: Option<&str>) -> bool {
    matches!(source, Some("whatsapp" | "instagram"))
}

/// Whether a sender id can address `/chats/{id}/senders/{sender}/avatar`.
#[must_use]
pub fn can_fetch_sender_avatar(sender_id: &str, enabled: bool) -> bool {
    if !enabled {
        return false;
    }
    let id = sender_id.trim();
    id.contains('@') || (!id.is_empty() && id.chars().all(|ch| ch.is_ascii_digit()))
}

/// True for a WhatsApp group or channel id.
#[must_use]
pub fn is_group_jid(value: &str) -> bool {
    let value = value.trim().to_ascii_lowercase();
    value.ends_with("@g.us") || value.ends_with("@newsletter")
}

/// True when `value` can name one person.
#[must_use]
pub fn is_person_jid(value: &str) -> bool {
    let value = value.trim().to_ascii_lowercase();
    ["@s.whatsapp.net", "@lid", "@hosted.lid", "@hosted", "@c.us"]
        .iter()
        .any(|suffix| value.ends_with(suffix))
}

/// True when the row should draw a sender avatar at all.
///
/// WhatsApp people are JIDs; Instagram identifies people by numeric user pk.
/// Only sources whose bridge delivers profile photos may use a numeric sender
/// id, and local/system/SMS/unknown sources never draw sender avatars.
#[must_use]
pub fn has_sender_identity(message: &Message, source: Option<&str>) -> bool {
    if message.direction == "outgoing" {
        return false;
    }
    let sender_id = message.sender_id.trim();
    if sender_id.is_empty() {
        return false;
    }
    if is_person_jid(sender_id) {
        return true;
    }
    let resolved_source = source.or_else(|| Some(message.source.as_str()));
    source_has_profile_photos(resolved_source)
        && resolved_source != Some("whatsapp")
        && !sender_id.is_empty()
        && sender_id.chars().all(|ch| ch.is_ascii_digit())
}

fn looks_like_masked(value: &str) -> bool {
    value
        .chars()
        .any(|ch| matches!(ch, '\u{2219}' | '\u{2022}' | '*' | '●' | '▪' | '…'))
}

fn is_phone_only(value: &str) -> bool {
    let mut has_digit = false;
    for ch in value.chars() {
        if ch.is_ascii_digit() {
            has_digit = true;
        } else if !matches!(ch, '+' | '-' | '(' | ')' | '.' | '/' | ' ' | '\t' | '\n') {
            return false;
        }
    }
    has_digit
}

fn is_uuid_shape(value: &str) -> bool {
    let parts: Vec<&str> = value.split('-').collect();
    if parts.len() != 5 {
        return false;
    }
    let lengths = [8, 4, 4, 4, 12];
    parts
        .iter()
        .zip(lengths)
        .all(|(part, length)| part.len() == length && part.chars().all(|ch| ch.is_ascii_hexdigit()))
}

fn is_any_jid(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    [
        "@s.whatsapp.net",
        "@lid",
        "@hosted.lid",
        "@hosted",
        "@c.us",
        "@g.us",
        "@broadcast",
        "@newsletter",
    ]
    .iter()
    .any(|suffix| lower.ends_with(suffix))
}

fn is_emoji_char(ch: char) -> bool {
    let code = ch as u32;
    (0x1F000..=0x1FAFF).contains(&code)
        || (0x2600..=0x27BF).contains(&code)
        || (0x2300..=0x23FF).contains(&code)
        || matches!(code, 0x2B00..=0x2BFF | 0x2190..=0x21FF | 0x25A0..=0x25FF)
        || (0xFE00..=0xFE0F).contains(&code)
}

fn is_opaque_handle(value: &str) -> bool {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_whitespace) {
        return false;
    }
    if !trimmed
        .chars()
        .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, '.' | '_' | '-'))
    {
        return false;
    }
    let length = trimmed.chars().count();
    if length < 12 {
        return false;
    }
    if trimmed.chars().any(|ch| ch.is_ascii_digit()) {
        return true;
    }
    let has_vowel = trimmed
        .chars()
        .any(|ch| matches!(ch, 'a' | 'e' | 'i' | 'o' | 'u' | 'y'));
    (length >= 18 && !has_vowel) || length >= 24
}

fn is_fallback_name(value: &str) -> bool {
    matches!(
        value.trim().to_lowercase().as_str(),
        "unknown"
            | "unknown member"
            | "unknown user"
            | "unknown contact"
            | "unknown person"
            | "contact"
            | "contact name"
            | "whatsapp"
            | "whatsapp user"
            | "user"
            | "unnamed"
            | "no name"
            | "null"
            | "undefined"
            | "none"
            | "n/a"
            | "na"
            | "pending"
            | "deleted"
            | "someone"
            | "somebody"
            | "anonymous"
            | "nobody"
            | "you"
            | "member"
            | "neznamy"
            | "neznamy clen"
            | "neznámý"
            | "neznámý člen"
            | "neznámá"
            | "neznámé"
            | "nekdo"
            | "někdo"
            | "neznámy"
            | "neznámy člen"
            | "niekto"
            | "unbekannt"
            | "unbekanntes mitglied"
            | "jemand"
            | "membre inconnu"
            | "quelqu'un"
            | "desconocido"
            | "miembro desconocido"
            | "alguien"
            | "sconosciuto"
            | "membro sconosciuto"
            | "qualcuno"
            | "nieznany"
            | "nieznany czlonek"
            | "ktoś"
            | "desconhecido"
            | "membro desconhecido"
            | "alguém"
            | "неизвестный"
            | "неизвестный участник"
            | "кто-то"
            | "невідомий"
            | "невідомий учасник"
            | "хтось"
            | "onbekend"
            | "onbekend lid"
            | "iemand"
            | "bilinmeyen"
            | "bilinmeyen üye"
            | "biri"
            | "不明"
            | "不明なメンバー"
            | "誰か"
            | "알 수 없음"
            | "알 수 없는 멤버"
            | "누군가"
            | "未知"
            | "未知成员"
            | "某人"
            | "tidak dikenal"
            | "anggota tidak dikenal"
            | "seseorang"
            | "không rõ"
            | "thành viên không rõ"
            | "một người"
    )
}

/// A display-ready human name, or `None` for a placeholder, raw id, phone
/// number, email/JID, UUID, opaque handle or generic fallback. Emoji-only
/// names and names with diacritics are allowed.
#[must_use]
pub fn valid_display_name(value: Option<&str>) -> Option<String> {
    let name = value?.trim();
    if name.is_empty() || name.chars().count() > 200 {
        return None;
    }
    if looks_like_masked(name)
        || is_phone_only(name)
        || is_uuid_shape(name)
        || is_any_jid(name)
        || (name.contains('@') && name.chars().count() > 2)
        || is_opaque_handle(name)
        || is_fallback_name(name)
    {
        return None;
    }
    if !name
        .chars()
        .any(|ch| ch.is_alphabetic() || is_emoji_char(ch))
    {
        return None;
    }
    Some(name.to_owned())
}

fn digits(value: &str) -> String {
    value.chars().filter(char::is_ascii_digit).collect()
}

fn jid_user_digits(value: &str) -> String {
    let user = value.split('@').next().unwrap_or(value);
    digits(user)
}

fn valid_phone(value: Option<&str>) -> Option<String> {
    let raw = value?.trim();
    if raw.is_empty() {
        return None;
    }
    let compact: String = raw
        .chars()
        .filter(|ch| !matches!(ch, ' ' | '(' | ')' | '.' | '-'))
        .collect();
    let digits_only = compact.strip_prefix('+').unwrap_or(&compact);
    if !compact.starts_with('+')
        || digits_only.len() < 6
        || digits_only.len() > 15
        || !digits_only.chars().all(|ch| ch.is_ascii_digit())
    {
        return None;
    }
    Some(raw.to_owned())
}

/// The readable phone fallback for a sender id, or `None` when the id is a
/// privacy LID or not a number.
#[must_use]
pub fn sender_phone(
    sender_id: &str,
    participant: Option<&ChatParticipant>,
    contact: Option<&Contact>,
) -> Option<String> {
    let id = sender_id.trim();
    if id.is_empty() {
        return None;
    }
    let lower = id.to_ascii_lowercase();
    if lower.ends_with("@s.whatsapp.net") || lower.ends_with("@c.us") {
        let user = jid_user_digits(id);
        return (!user.is_empty()).then(|| format!("+{user}"));
    }
    if !id.contains('@') {
        let compact: String = id
            .chars()
            .filter(|ch| !matches!(ch, ' ' | '(' | ')' | '.' | '-'))
            .collect();
        if let Some(digits_only) = compact.strip_prefix('+') {
            if (6..=15).contains(&digits_only.len())
                && digits_only.chars().all(|ch| ch.is_ascii_digit())
            {
                return Some(id.to_owned());
            }
        }
    }
    let shared = valid_phone(participant.and_then(|p| p.phone_number.as_deref()));
    let fallback = valid_phone(contact.and_then(|c| c.phone_number.as_deref()));
    if lower.ends_with("@lid") || lower.ends_with("@hosted.lid") {
        let lid = jid_user_digits(id);
        if shared.as_deref().is_some_and(|phone| digits(phone) != lid) {
            return shared;
        }
        if fallback
            .as_deref()
            .is_some_and(|phone| digits(phone) != lid)
        {
            return fallback;
        }
        return None;
    }
    shared.or(fallback)
}

/// Chat/participant/contact context for a sender label.
#[derive(Debug, Clone, Copy)]
pub struct SenderContext<'a> {
    /// The chat's own title; in a group it is never an author name.
    pub chat_title: &'a str,
    /// 1:1 chats know exactly who the other side is.
    pub direct: bool,
    pub participants: &'a [ChatParticipant],
    pub contacts: &'a [Contact],
}

impl<'a> SenderContext<'a> {
    #[must_use]
    pub fn empty(direct: bool) -> Self {
        Self {
            chat_title: "",
            direct,
            participants: &[],
            contacts: &[],
        }
    }

    fn participant(&self, sender_id: &str) -> Option<&ChatParticipant> {
        self.participants
            .iter()
            .find(|participant| participant.id.trim() == sender_id)
    }

    fn contact(&self, sender_id: &str) -> Option<&Contact> {
        self.contacts
            .iter()
            .find(|contact| contact.id.trim() == sender_id)
    }
}

fn stored_name(
    sender_id: &str,
    sender_name: Option<&str>,
    context: &SenderContext<'_>,
) -> Option<String> {
    let name = valid_display_name(sender_name)?;
    if !context.direct && name.trim() == context.chat_title.trim() {
        return None;
    }
    if sender_id.to_ascii_lowercase().ends_with("@lid")
        && digits(&name) == jid_user_digits(sender_id)
    {
        return None;
    }
    Some(name)
}

/// The name printed above a group bubble and on a poll voter.
///
/// Order: contact/member name from metadata, the push name stored with the
/// message, the member's phone number, then an honest placeholder. The id
/// itself is never a label.
#[must_use]
pub fn sender_label(
    sender_id: &str,
    sender_name: Option<&str>,
    context: &SenderContext<'_>,
) -> String {
    let sender_id = sender_id.trim();
    let contact_name = context
        .contact(sender_id)
        .and_then(|contact| valid_display_name(contact.name.as_deref()));
    if let Some(name) = contact_name {
        return name;
    }
    let participant_name = context
        .participant(sender_id)
        .and_then(|participant| valid_display_name(participant.name.as_deref()));
    if let Some(name) = participant_name {
        return name;
    }
    if let Some(name) = stored_name(sender_id, sender_name, context) {
        return name;
    }
    let phone = sender_phone(
        sender_id,
        context.participant(sender_id),
        context.contact(sender_id),
    );
    if let Some(phone) = phone {
        return phone;
    }
    if context.direct {
        if let Some(title) = valid_display_name(Some(context.chat_title)) {
            return title;
        }
        return SOMEONE.to_owned();
    }
    UNKNOWN_MEMBER.to_owned()
}

/// Identity used to decide when consecutive bubbles share one sender block:
/// keyed by the resolved label in groups so legacy rows sharing a group JID
/// are not merged into one person.
#[must_use]
pub fn sender_key(
    sender_id: &str,
    sender_name: Option<&str>,
    context: &SenderContext<'_>,
) -> String {
    if context.direct {
        return sender_id.trim().to_owned();
    }
    sender_label(sender_id, sender_name, context)
}

/// Sender label for a wire message (kept here so both chat rows and bubbles
/// use one rule).
#[must_use]
pub fn message_sender_label(message: &Message, context: &SenderContext<'_>) -> String {
    sender_label(&message.sender_id, message.sender_name(), context)
}

/// Display initials matching mobile: phone numbers use the last two digits,
/// two-word names use one letter each, and a single word/emoji uses its first
/// character.
#[must_use]
pub fn sender_initials(title: &str) -> String {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return "?".to_owned();
    }
    let compact: String = trimmed
        .chars()
        .filter(|ch| !matches!(ch, ' ' | '(' | ')' | '.' | '-'))
        .collect();
    if compact.starts_with('+') && compact[1..].chars().all(|ch| ch.is_ascii_digit()) {
        let chars: Vec<char> = compact.chars().collect();
        let start = chars.len().saturating_sub(2);
        return chars[start..].iter().collect();
    }
    let words: Vec<&str> = trimmed
        .split_whitespace()
        .filter(|w| !w.is_empty())
        .collect();
    if words.len() <= 1 {
        return words
            .first()
            .and_then(|word| word.chars().next())
            .map(|ch| ch.to_uppercase().collect())
            .unwrap_or_else(|| "?".to_owned());
    }
    let first = words[0].chars().next().unwrap_or('?');
    let second = words[1].chars().next().unwrap_or(' ');
    if second == ' ' {
        first.to_uppercase().collect()
    } else {
        let mut out = String::new();
        out.extend(first.to_uppercase());
        out.extend(second.to_uppercase());
        out
    }
}

/// Mobile's deterministic avatar palette (`AVATAR_COLORS` in format.ts).
const AVATAR_COLORS: [(u8, u8, u8); 8] = [
    (0xE4, 0xB3, 0x63),
    (0x8F, 0xBF, 0x9F),
    (0x88, 0xAE, 0xDB),
    (0xC2, 0x9A, 0xD6),
    (0xDF, 0x9A, 0x9A),
    (0x76, 0xC7, 0xBE),
    (0xCB, 0xB0, 0x7A),
    (0xA3, 0xA0, 0xDE),
];

/// Stable coloured-initials background for a key (remote id, not display name,
/// so renaming someone does not change their colour).
#[must_use]
pub fn avatar_rgb(key: &str) -> (u8, u8, u8) {
    let mut hash: u32 = 2_166_136_261;
    for unit in key.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(16_777_619);
    }
    AVATAR_COLORS[(hash as usize) % AVATAR_COLORS.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn participant(id: &str, name: Option<&str>, phone: Option<&str>) -> ChatParticipant {
        ChatParticipant {
            id: id.to_owned(),
            name: name.map(str::to_owned),
            phone_number: phone.map(str::to_owned),
            admin: None,
        }
    }

    fn contact(id: &str, name: Option<&str>, phone: Option<&str>) -> Contact {
        Contact {
            id: id.to_owned(),
            name: name.map(str::to_owned),
            phone_number: phone.map(str::to_owned),
            avatar_url: None,
        }
    }

    fn message(
        sender_id: &str,
        sender_name: Option<&str>,
        direction: &str,
        source: &str,
    ) -> Message {
        let mut value = serde_json::json!({
            "id": "m1",
            "chat_id": "c1",
            "sender_id": sender_id,
            "direction": direction,
            "kind": "text",
            "text": "hi",
            "timestamp": "2026-12-30T10:00:00Z",
            "source": source
        });
        if let Some(name) = sender_name {
            value["sender_name"] = serde_json::Value::String(name.to_owned());
        }
        serde_json::from_value(value).expect("message")
    }

    #[test]
    fn display_names_allow_emoji_and_reject_placeholders() {
        assert_eq!(
            valid_display_name(Some(" Ada Lovelace ")).as_deref(),
            Some("Ada Lovelace")
        );
        assert_eq!(valid_display_name(Some("🥔")).as_deref(), Some("🥔"));
        assert_eq!(
            valid_display_name(Some("Jan Novák")).as_deref(),
            Some("Jan Novák")
        );
        for rejected in [
            None,
            Some(""),
            Some("   "),
            Some("+420∙∙∙∙∙∙∙66"),
            Some("+420 777 123 456"),
            Some("123456789@s.whatsapp.net"),
            Some("123456@lid"),
            Some("unknown member"),
            Some("Someone"),
            Some("12345678-1234-1234-1234-123456789012"),
            Some("d5ifzkzfxtjnzas5yrrzslrzs"),
        ] {
            assert!(
                valid_display_name(rejected).is_none(),
                "should reject {rejected:?}"
            );
        }
    }

    #[test]
    fn sender_identity_covers_instagram_pks_and_whatsapp_jids_only() {
        let jid = message("1234567890@s.whatsapp.net", None, "incoming", "whatsapp");
        assert!(has_sender_identity(&jid, Some("whatsapp")));
        let ig = message("25025320", Some("🥔"), "incoming", "instagram");
        assert!(has_sender_identity(&ig, Some("instagram")));
        // WhatsApp numeric ids are not people; local numeric ids stay initials.
        let wa_numeric = message("25025320", None, "incoming", "whatsapp");
        assert!(!has_sender_identity(&wa_numeric, Some("whatsapp")));
        let local_numeric = message("25025320", None, "incoming", "local");
        assert!(!has_sender_identity(&local_numeric, Some("local")));
        let outgoing = message("25025320", Some("Ada"), "outgoing", "instagram");
        assert!(!has_sender_identity(&outgoing, Some("instagram")));
        assert!(can_fetch_sender_avatar("123@s.whatsapp.net", true));
        assert!(can_fetch_sender_avatar("25025320", true));
        assert!(!can_fetch_sender_avatar("alice", true));
        assert!(!can_fetch_sender_avatar("25025320", false));
    }

    #[test]
    fn sender_label_hides_group_title_leaks_and_uses_contacts_then_members() {
        let participants = vec![participant("u1", Some("Ada"), Some("+420 777 123 456"))];
        let contacts = vec![contact("u2", Some("Saved Bea"), None)];
        let context = SenderContext {
            chat_title: "Studio",
            direct: false,
            participants: &participants,
            contacts: &contacts,
        };
        assert_eq!(sender_label("u1", Some("Old push"), &context), "Ada");
        assert_eq!(sender_label("u2", Some("Push Bea"), &context), "Saved Bea");
        // A group subject stored as the sender is a leak, not a name.
        assert_eq!(sender_label("u3", Some("Studio"), &context), UNKNOWN_MEMBER);
        assert_eq!(
            sender_label("123456@lid", Some("123456"), &context),
            UNKNOWN_MEMBER
        );
        // Emoji push names are valid author labels.
        assert_eq!(sender_label("u4", Some("🥔"), &context), "🥔");
        // JID phone fallback when no name is known.
        assert_eq!(
            sender_label("420777123456@s.whatsapp.net", None, &context),
            "+420777123456"
        );
    }

    #[test]
    fn direct_fallback_uses_chat_title_then_someone() {
        let context = SenderContext {
            chat_title: "Alice",
            direct: true,
            participants: &[],
            contacts: &[],
        };
        assert_eq!(sender_label("u1", None, &context), "Alice");
        let unnamed = SenderContext::empty(true);
        assert_eq!(sender_label("u1", None, &unnamed), SOMEONE);
        assert_eq!(
            sender_phone("420777123456@s.whatsapp.net", None, None).as_deref(),
            Some("+420777123456")
        );
        assert_eq!(
            sender_phone(
                "123456@lid",
                None,
                Some(&contact("x", None, Some("123456")))
            ),
            None
        );
    }

    #[test]
    fn sender_initials_handle_emoji_phones_and_words() {
        assert_eq!(sender_initials(""), "?");
        assert_eq!(sender_initials("Ada"), "A");
        assert_eq!(sender_initials("Ada Lovelace"), "AL");
        assert_eq!(sender_initials("🥔"), "🥔");
        assert_eq!(sender_initials("+420 777 123 456"), "56");
    }

    #[test]
    fn sender_metadata_survives_deserialization_and_cache_roundtrip() {
        let parsed: Message = serde_json::from_value(serde_json::json!({
            "id": "m1",
            "chat_id": "c1",
            "sender_id": "25025320",
            "sender_name": "🥔",
            "sender_avatar": "https://cdn.example/ig.jpg",
            "direction": "incoming",
            "kind": "text",
            "text": "hi",
            "timestamp": "2026-12-30T10:00:00Z"
        }))
        .expect("message");
        assert_eq!(parsed.sender_name(), Some("🥔"));
        assert_eq!(parsed.sender_avatar(), Some("https://cdn.example/ig.jpg"));
        let cached = serde_json::to_string(&parsed).expect("serialize");
        let restored: Message = serde_json::from_str(&cached).expect("restore");
        assert_eq!(restored.sender_name(), Some("🥔"));
        assert_eq!(restored.sender_avatar(), Some("https://cdn.example/ig.jpg"));
    }

    #[test]
    fn avatar_colors_are_stable_and_renaming_does_not_change_key() {
        assert_eq!(avatar_rgb("u1"), avatar_rgb("u1"));
        let palette = AVATAR_COLORS;
        assert!(palette.contains(&avatar_rgb("1234567890@s.whatsapp.net")));
    }
}
