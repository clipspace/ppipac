//! Pure classification and formatting for `kind = "system"` timeline rows.
//!
//! Bridges emit several shapes of system rows: generic no-op placeholders
//! (`Chat updated.`), structured activity metadata (`activity_type`), legacy
//! bracket placeholders (`[xma_clip message]`), and plain provider notices.
//! This module decides which rows are hidden noise and how meaningful ones
//! become a concise centered activity label plus an icon hint. It is pure so
//! the desktop view and tests can share the same rules.

use serde_json::Value;

use crate::models::Message;

/// Maximum number of characters kept for a free-form activity label.
pub const SYSTEM_ACTIVITY_MAX_CHARS: usize = 240;

/// Neutral copy used when a caller needs an accessible fallback.
pub const SYSTEM_NOTICE_FALLBACK: &str = "System notice";

/// Classified system/activity row type.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SystemActivityKind {
    GroupCreated,
    MemberJoined,
    MemberAdded,
    MemberLeft,
    TitleChanged,
    PhotoChanged,
    DisappearingTimerChanged,
    Pinned,
    ThemeChanged,
    NicknameChanged,
    Call,
    SharedReel,
    SharedPost,
    SharedStory,
    MentionedInStory,
    SharedProfile,
    SharedLink,
    SharedAttachment,
    WaitingForMessage,
    MediaUnavailable,
    Other,
}

impl SystemActivityKind {
    /// Concise English fallback when the row has metadata but no display text.
    #[must_use]
    pub const fn canonical_label(self) -> &'static str {
        match self {
            Self::GroupCreated => "Group created",
            Self::MemberJoined => "Member joined",
            Self::MemberAdded => "Member added",
            Self::MemberLeft => "Member left",
            Self::TitleChanged => "Chat title changed",
            Self::PhotoChanged => "Chat photo changed",
            Self::DisappearingTimerChanged => "Disappearing messages changed",
            Self::Pinned => "Message pinned",
            Self::ThemeChanged => "Chat theme changed",
            Self::NicknameChanged => "Nickname changed",
            Self::Call => "Call",
            Self::SharedReel => "Shared a reel",
            Self::SharedPost => "Shared a post",
            Self::SharedStory => "Shared a story",
            Self::MentionedInStory => "Mentioned in a story",
            Self::SharedProfile => "Shared a profile",
            Self::SharedLink => "Shared a link",
            Self::SharedAttachment => "Shared an attachment",
            Self::WaitingForMessage => "Waiting for this message…",
            Self::MediaUnavailable => "Media no longer available",
            Self::Other => SYSTEM_NOTICE_FALLBACK,
        }
    }

    /// English structured-activity sentence for metadata-driven rows, using
    /// the actor when the bridge/message carries one (mobile/web parity copy).
    #[must_use]
    pub fn formatted_label(self, actor: Option<&str>) -> String {
        let actor = actor.and_then(sanitize_actor_name);
        let named = actor.as_deref().unwrap_or("Someone");
        match self {
            Self::GroupCreated => format!("{named} created the group"),
            Self::MemberJoined => format!("{named} joined the group"),
            Self::MemberAdded => format!("{named} added someone to the group"),
            Self::MemberLeft => format!("{named} left the group"),
            Self::TitleChanged => format!("{named} changed the chat title"),
            Self::PhotoChanged => format!("{named} changed the chat photo"),
            Self::DisappearingTimerChanged => {
                format!("{named} changed the disappearing messages timer")
            }
            Self::Pinned => format!("{named} pinned a message"),
            Self::ThemeChanged => format!("{named} changed the chat theme"),
            Self::NicknameChanged => format!("{named} changed the chat nickname"),
            Self::Call => match actor {
                Some(actor) => format!("{actor} started a call"),
                None => self.canonical_label().to_owned(),
            },
            Self::SharedReel
            | Self::SharedPost
            | Self::SharedStory
            | Self::MentionedInStory
            | Self::SharedProfile
            | Self::SharedLink
            | Self::SharedAttachment => match actor {
                Some(actor) => format!("{actor} {}", self.canonical_label().to_lowercase()),
                None => self.canonical_label().to_owned(),
            },
            Self::WaitingForMessage | Self::MediaUnavailable | Self::Other => {
                self.canonical_label().to_owned()
            }
        }
    }

    /// Subtle icon hint for the centered divider (decorative; the label carries
    /// the full accessible meaning in iced, which has no semantics layer).
    #[must_use]
    pub const fn icon(self) -> SystemActivityIcon {
        match self {
            Self::GroupCreated => SystemActivityIcon::Group,
            Self::MemberJoined | Self::MemberAdded => SystemActivityIcon::PersonJoin,
            Self::MemberLeft => SystemActivityIcon::PersonLeave,
            Self::TitleChanged | Self::NicknameChanged => SystemActivityIcon::Edit,
            Self::PhotoChanged => SystemActivityIcon::Photo,
            Self::DisappearingTimerChanged | Self::MediaUnavailable => SystemActivityIcon::Timer,
            Self::Pinned => SystemActivityIcon::Pin,
            Self::ThemeChanged => SystemActivityIcon::Theme,
            Self::Call => SystemActivityIcon::Phone,
            Self::SharedReel
            | Self::SharedPost
            | Self::SharedStory
            | Self::SharedProfile
            | Self::SharedLink
            | Self::SharedAttachment => SystemActivityIcon::Share,
            Self::MentionedInStory => SystemActivityIcon::Mention,
            Self::WaitingForMessage => SystemActivityIcon::Wait,
            Self::Other => SystemActivityIcon::Info,
        }
    }
}

/// Stable icon hint for a system activity row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SystemActivityIcon {
    Group,
    PersonJoin,
    PersonLeave,
    Edit,
    Photo,
    Timer,
    Pin,
    Theme,
    Phone,
    Share,
    Mention,
    Wait,
    Info,
}

impl SystemActivityIcon {
    /// Stable identifier for tests and future icon sets.
    #[must_use]
    pub const fn key(self) -> &'static str {
        match self {
            Self::Group => "group",
            Self::PersonJoin => "person_join",
            Self::PersonLeave => "person_leave",
            Self::Edit => "edit",
            Self::Photo => "photo",
            Self::Timer => "timer",
            Self::Pin => "pin",
            Self::Theme => "theme",
            Self::Phone => "phone",
            Self::Share => "share",
            Self::Mention => "mention",
            Self::Wait => "wait",
            Self::Info => "info",
        }
    }

    /// Small typographic glyph used by the desktop divider.
    #[must_use]
    pub const fn glyph(self) -> &'static str {
        match self {
            Self::Group => "◆",
            Self::PersonJoin => "+",
            Self::PersonLeave => "-",
            Self::Edit => "▣",
            Self::Photo => "▣",
            Self::Timer => "○",
            Self::Pin => "◆",
            Self::Theme => "◐",
            Self::Phone => "↗",
            Self::Share => "↗",
            Self::Mention => "@",
            Self::Wait => "…",
            Self::Info => "·",
        }
    }
}

/// A displayable centered system/activity row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SystemActivity {
    pub kind: SystemActivityKind,
    pub icon: SystemActivityIcon,
    /// Sanitized, trimmed English label (never empty).
    pub label: String,
}

impl SystemActivity {
    #[must_use]
    pub fn from_kind(kind: SystemActivityKind) -> Self {
        Self {
            kind,
            icon: kind.icon(),
            label: kind.canonical_label().to_owned(),
        }
    }

    #[must_use]
    pub fn with_label(mut self, label: impl Into<String>) -> Self {
        let label = label.into();
        let sanitized = sanitize_activity_text(&label);
        self.label = if sanitized.is_empty() {
            self.kind.canonical_label().to_owned()
        } else {
            sanitized
        };
        self
    }

    /// Screen-reader-friendly text; the visible label is always complete too.
    #[must_use]
    pub fn accessible_label(&self) -> String {
        format!("Activity: {}", self.label)
    }
}

/// Result of resolving a system row: hide noise or render an activity divider.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SystemActivityOutcome {
    Hidden,
    Activity(SystemActivity),
}

/// Trim, collapse whitespace, strip invisible direction controls and bound the
/// length of free-form system text. Never returns an empty string for non-empty
/// visible input.
#[must_use]
pub fn sanitize_activity_text(value: &str) -> String {
    let mut cleaned = String::with_capacity(value.len());
    let mut pending_space = false;
    for character in value.chars() {
        if character.is_control()
            || character.is_whitespace()
            || is_invisible_format_control(character)
        {
            if !cleaned.is_empty() {
                pending_space = true;
            }
            continue;
        }
        if pending_space {
            cleaned.push(' ');
            pending_space = false;
        }
        cleaned.push(character);
    }
    let trimmed = cleaned.trim();
    if trimmed.chars().count() <= SYSTEM_ACTIVITY_MAX_CHARS {
        return trimmed.to_owned();
    }
    let mut out = String::with_capacity(SYSTEM_ACTIVITY_MAX_CHARS);
    for character in trimmed
        .chars()
        .take(SYSTEM_ACTIVITY_MAX_CHARS.saturating_sub(1))
    {
        out.push(character);
    }
    out.push('…');
    out
}

fn is_invisible_format_control(character: char) -> bool {
    matches!(
        character as u32,
        0x061C | 0x200B | 0x200E | 0x200F | 0x202A..=0x202E | 0x2060..=0x2069 | 0xFEFF
    )
}

const ACTOR_NAME_MAX_CHARS: usize = 80;

fn sanitize_actor_name(value: &str) -> Option<String> {
    let clean = sanitize_activity_text(value);
    if clean.is_empty() {
        return None;
    }
    if clean.chars().count() <= ACTOR_NAME_MAX_CHARS {
        return Some(clean);
    }
    let mut out = String::with_capacity(ACTOR_NAME_MAX_CHARS);
    for character in clean.chars().take(ACTOR_NAME_MAX_CHARS.saturating_sub(1)) {
        out.push(character);
    }
    out.push('…');
    Some(out)
}

fn placeholder_key(value: &str) -> String {
    let normalized = value
        .trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    normalized
        .trim_start_matches(|character: char| {
            character.is_whitespace()
                || matches!(
                    character,
                    '[' | ']'
                        | '('
                        | ')'
                        | '{'
                        | '}'
                        | '<'
                        | '>'
                        | '"'
                        | '\''
                        | '_'
                        | '*'
                        | '~'
                        | '-'
                        | '#'
                )
        })
        .trim_end_matches(|character: char| {
            character.is_whitespace()
                || matches!(
                    character,
                    '[' | ']'
                        | '('
                        | ')'
                        | '{'
                        | '}'
                        | '<'
                        | '>'
                        | '"'
                        | '\''
                        | '_'
                        | '*'
                        | '~'
                        | '-'
                        | '#'
                        | '.'
                        | '!'
                        | '?'
                        | '…'
                        | ':'
                        | ';'
                        | ','
                        | '。'
                        | '！'
                        | '？'
                )
        })
        .trim()
        .to_owned()
}

const GENERIC_PLACEHOLDER_KEYS: &[&str] = &[
    "chat updated",
    "chat update",
    "updated chat",
    "chat has been updated",
    "chat was updated",
    "thread updated",
    "conversation updated",
    "conversation has been updated",
    "chat settings updated",
    "thread settings updated",
    "conversation settings updated",
    "chat changed",
    "updated",
    "notice",
    "system notice",
    "chat notice",
    "system message",
    "unsupported snapchat message",
    "snapchat status update",
    "object object",
];

/// Generic legacy no-op placeholders such as `Chat updated.` (case-insensitive,
/// trimmed, whitespace-collapsed, optional trailing punctuation).
#[must_use]
pub fn is_generic_system_placeholder(text: &str) -> bool {
    let key = placeholder_key(&sanitize_activity_text(text));
    !key.is_empty() && GENERIC_PLACEHOLDER_KEYS.contains(&key.as_str())
}

/// Old bridges stored duplicate reaction copies as emoji-only system rows.
#[must_use]
pub fn is_reaction_only_system_text(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    let mut point_count = 0_usize;
    let mut has_emoji = false;
    for character in trimmed.chars() {
        if character.is_whitespace() || is_invisible_format_control(character) {
            continue;
        }
        point_count += 1;
        if point_count > 8 {
            return false;
        }
        let point = character as u32;
        let emoji = (0x1F000..=0x1FAFF).contains(&point)
            || (0x2600..=0x27BF).contains(&point)
            || (0x2B00..=0x2BFF).contains(&point)
            || matches!(point, 0x2764 | 0x00A9 | 0x00AE);
        let joiner = matches!(point, 0xFE0F | 0xFE0E | 0x200D | 0x20E3)
            || (0x1F3FB..=0x1F3FF).contains(&point)
            || (0xE0020..=0xE007F).contains(&point);
        if emoji {
            has_emoji = true;
        } else if !joiner {
            return false;
        }
    }
    has_emoji
}

/// Technical error strings accidentally persisted as system rows.
#[must_use]
pub fn is_technical_system_noise(text: &str) -> bool {
    let clean = sanitize_activity_text(text);
    if clean.is_empty() {
        return false;
    }
    let lower = clean.to_lowercase();
    if lower == "[object object]" {
        return true;
    }
    let mut probe = lower.as_str();
    loop {
        let stripped = [
            "uncaught:",
            "uncaught ",
            "fatal:",
            "fatal ",
            "unhandled:",
            "unhandled ",
        ]
        .iter()
        .find_map(|prefix| probe.strip_prefix(prefix))
        .map(str::trim_start);
        match stripped {
            Some(rest) if !rest.is_empty() && rest != probe => probe = rest,
            _ => break,
        }
    }
    const PREFIXES: &[&str] = &[
        "typeerror",
        "referenceerror",
        "syntaxerror",
        "rangeerror",
        "error",
        "exception",
        "unhandledrejection",
        "unhandled",
        "stack trace",
    ];
    if PREFIXES.iter().any(|prefix| {
        probe == *prefix
            || probe
                .strip_prefix(prefix)
                .is_some_and(|rest| rest.trim_start().starts_with(':'))
    }) {
        return true;
    }
    let frame_start = clean.match_indices("at ").find_map(|(index, _)| {
        let before = clean[..index].chars().next_back();
        before
            .is_none_or(|character| !character.is_alphanumeric())
            .then_some(index + 3)
    });
    if let Some(start) = frame_start {
        let rest = clean[start..].trim_start();
        if let (Some(open), Some(close)) = (rest.find('('), rest.rfind(')')) {
            if open < close {
                let inside = &rest[open + 1..close];
                let mut parts = inside.rsplitn(3, ':');
                let last = parts.next();
                let second = parts.next();
                let third = parts.next();
                let is_digits = |value: Option<&str>| {
                    value.is_some_and(|value| {
                        !value.is_empty()
                            && value.chars().all(|character| character.is_ascii_digit())
                    })
                };
                let line_only = third.is_none()
                    && is_digits(last)
                    && second.is_some_and(|path| !path.is_empty());
                let line_and_column = third.is_some() && is_digits(last) && is_digits(second);
                if line_only || line_and_column {
                    return true;
                }
            }
        }
    }
    false
}

fn metadata_activity_records(metadata: &Value) -> Vec<&Value> {
    let mut records = vec![metadata];
    for key in [
        "activity",
        "system",
        "action_log",
        "actionLog",
        "system_event",
        "systemEvent",
    ] {
        if let Some(record) = metadata.get(key) {
            if record.is_object() {
                records.push(record);
            }
        }
    }
    records
}

fn normalize_activity_type(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    let mut with_boundaries = String::with_capacity(trimmed.len() + 4);
    for (index, &character) in chars.iter().enumerate() {
        if index > 0 && character.is_uppercase() {
            let previous = chars[index - 1];
            let next = chars.get(index + 1).copied();
            if previous.is_lowercase()
                || previous.is_ascii_digit()
                || next.is_some_and(|next| next.is_lowercase())
            {
                if !with_boundaries.ends_with('_') {
                    with_boundaries.push('_');
                }
            }
        }
        with_boundaries.push(character);
    }
    let mut out = String::new();
    let mut separator = false;
    for character in with_boundaries.to_lowercase().chars() {
        if character.is_ascii_alphanumeric() {
            out.push(character);
            separator = false;
        } else if !separator && !out.is_empty() {
            out.push('_');
            separator = true;
        }
    }
    while out.ends_with('_') {
        out.pop();
    }
    out
}

fn metadata_activity_kind(metadata: Option<&Value>) -> Option<SystemActivityKind> {
    let metadata = metadata?;
    const KEYS: &[&str] = &[
        "system_type",
        "systemType",
        "activity_type",
        "activityType",
        "activity_kind",
        "action_type",
        "actionType",
        "system_action",
        "systemAction",
        "event_type",
        "eventType",
        "action",
        "event",
        "activity",
        "subtype",
        "type",
        "kind",
    ];
    for record in metadata_activity_records(metadata) {
        for key in KEYS {
            let Some(raw) = record.get(*key).and_then(Value::as_str) else {
                continue;
            };
            let normalized = normalize_activity_type(raw);
            if normalized.is_empty() {
                continue;
            }
            if let Some(kind) = kind_from_metadata_activity(&normalized) {
                return Some(kind);
            }
        }
    }
    None
}

fn actor_from_metadata(metadata: Option<&Value>) -> Option<String> {
    let metadata = metadata?;
    const ACTOR_KEYS: &[&str] = &[
        "actor_name",
        "actorName",
        "actor",
        "member_name",
        "memberName",
        "participant_name",
        "participantName",
        "target_name",
        "targetName",
        "user_name",
        "userName",
        "sender_name",
        "senderName",
        "desktop_sender_name",
    ];
    for record in metadata_activity_records(metadata) {
        for key in ACTOR_KEYS {
            if let Some(raw) = record.get(*key).and_then(Value::as_str) {
                if let Some(name) = sanitize_actor_name(raw) {
                    return Some(name);
                }
            }
        }
        if let Some(actor) = record.get("actor").and_then(Value::as_object) {
            for key in ["name", "display_name", "displayName", "username", "id"] {
                if let Some(raw) = actor.get(key).and_then(Value::as_str) {
                    if let Some(name) = sanitize_actor_name(raw) {
                        return Some(name);
                    }
                }
            }
        }
    }
    None
}

fn kind_from_metadata_activity(value: &str) -> Option<SystemActivityKind> {
    Some(match value {
        "group_created"
        | "chat_created"
        | "thread_created"
        | "conversation_created"
        | "created" => SystemActivityKind::GroupCreated,
        "member_joined"
        | "memberjoined"
        | "group_member_joined"
        | "participant_joined"
        | "user_joined"
        | "joined"
        | "join"
        | "joined_group"
        | "invite_accepted" => SystemActivityKind::MemberJoined,
        "member_added" | "participant_added" | "user_added" | "member_invited" | "users_added"
        | "added" | "add" | "invited" => SystemActivityKind::MemberAdded,
        "member_left"
        | "memberleft"
        | "group_member_left"
        | "participant_left"
        | "user_left"
        | "left"
        | "leave"
        | "left_group"
        | "member_removed"
        | "participant_removed"
        | "user_removed"
        | "removed"
        | "remove"
        | "kicked"
        | "member_kicked" => SystemActivityKind::MemberLeft,
        "title_changed"
        | "titlechange"
        | "subject_changed"
        | "subjectchange"
        | "chat_title_changed"
        | "group_title_changed"
        | "group_subject_changed"
        | "name_changed"
        | "group_name_changed"
        | "renamed"
        | "rename"
        | "chat_renamed"
        | "group_renamed" => SystemActivityKind::TitleChanged,
        "photo_changed"
        | "photochanged"
        | "avatar_changed"
        | "avatar_updated"
        | "group_photo_changed"
        | "chat_photo_changed"
        | "picture_changed"
        | "icon_changed"
        | "photo_updated" => SystemActivityKind::PhotoChanged,
        "disappearing_timer_changed"
        | "disappearing_changed"
        | "disappearing_messages_changed"
        | "disappearing_messages_timer_changed"
        | "timer_changed"
        | "ephemeral_changed"
        | "ephemeral_timer_changed"
        | "self_destruct_changed"
        | "auto_delete_changed" => SystemActivityKind::DisappearingTimerChanged,
        "pinned" | "pinned_message" | "message_pinned" | "pin" | "pin_message" | "chat_pinned"
        | "message_pin" | "pin_changed" => SystemActivityKind::Pinned,
        "theme_changed"
        | "chat_theme_changed"
        | "group_theme_changed"
        | "theme_change"
        | "theme_updated" => SystemActivityKind::ThemeChanged,
        "nickname_changed" | "chat_nickname_changed" => SystemActivityKind::NicknameChanged,
        "call" | "call_event" => SystemActivityKind::Call,
        "shared_reel" => SystemActivityKind::SharedReel,
        "shared_post" => SystemActivityKind::SharedPost,
        "shared_story" => SystemActivityKind::SharedStory,
        "mentioned_in_story" => SystemActivityKind::MentionedInStory,
        "shared_profile" => SystemActivityKind::SharedProfile,
        "shared_link" => SystemActivityKind::SharedLink,
        "shared_attachment" => SystemActivityKind::SharedAttachment,
        "waiting_for_message" => SystemActivityKind::WaitingForMessage,
        "media_unavailable" | "message_unavailable" => SystemActivityKind::MediaUnavailable,
        _ => return None,
    })
}

fn legacy_xma_activity(text: &str) -> Option<SystemActivity> {
    let inner = text.strip_prefix('[')?.strip_suffix(" message]")?;
    if inner.is_empty()
        || !inner
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
    {
        return None;
    }
    let kind = match inner {
        "xma_clip" => SystemActivityKind::SharedReel,
        "xma_media_share" => SystemActivityKind::SharedPost,
        "xma_reel_share" | "xma_story_share" => SystemActivityKind::SharedStory,
        "xma_reel_mention" => SystemActivityKind::MentionedInStory,
        "xma_profile" => SystemActivityKind::SharedProfile,
        "xma_link" => SystemActivityKind::SharedLink,
        "generic_xma" => SystemActivityKind::SharedAttachment,
        _ => {
            return Some(
                SystemActivity::from_kind(SystemActivityKind::SharedAttachment)
                    .with_label("Sent an attachment"),
            )
        }
    };
    Some(SystemActivity::from_kind(kind))
}

fn is_waiting_placeholder(key: &str) -> bool {
    matches!(
        key,
        "waiting for this message"
            | "waiting for this message. learn more"
            | "waiting for this message. this may take a while"
            | "waiting for this message. this may take a while. learn more"
    )
}

fn contains_word(text: &str, needle: &str) -> bool {
    text.match_indices(needle).any(|(index, _)| {
        let before = text[..index].chars().next_back();
        let after = text[index + needle.len()..].chars().next();
        before.is_none_or(|character| !character.is_alphanumeric())
            && after.is_none_or(|character| !character.is_alphanumeric())
    })
}

fn has_any_word(text: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| contains_word(text, needle))
}

fn classify_text_activity(text: &str) -> SystemActivityKind {
    let value = text.to_lowercase();
    if value.contains("no longer available") {
        return SystemActivityKind::MediaUnavailable;
    }
    if contains_word(&value, "call")
        || contains_word(&value, "called")
        || has_any_word(&value, &["calling", "missed"])
    {
        return SystemActivityKind::Call;
    }
    if (has_any_word(&value, &["created", "started", "formed"])
        && has_any_word(&value, &["group", "chat", "thread"]))
        || (has_any_word(&value, &["group", "chat", "thread"])
            && has_any_word(&value, &["created", "started", "formed"]))
    {
        return SystemActivityKind::GroupCreated;
    }
    if contains_word(&value, "joined") {
        return SystemActivityKind::MemberJoined;
    }
    if has_any_word(&value, &["added", "invited"]) {
        return SystemActivityKind::MemberAdded;
    }
    if has_any_word(&value, &["left", "removed", "kicked", "leaving"]) {
        return SystemActivityKind::MemberLeft;
    }
    if value.contains("shared a reel")
        || value.contains("shared a clip")
        || value.contains("shared a post")
        || value.contains("shared a story")
        || value.contains("mentioned in a story")
        || value.contains("shared a profile")
        || value.contains("shared a link")
        || value.contains("shared an attachment")
        || value.contains("sent an attachment")
    {
        if value.contains("reel") || value.contains("clip") {
            return SystemActivityKind::SharedReel;
        }
        if value.contains("post") {
            return SystemActivityKind::SharedPost;
        }
        if value.contains("story") {
            return if value.contains("mentioned") {
                SystemActivityKind::MentionedInStory
            } else {
                SystemActivityKind::SharedStory
            };
        }
        if value.contains("profile") {
            return SystemActivityKind::SharedProfile;
        }
        if value.contains("link") {
            return SystemActivityKind::SharedLink;
        }
        return SystemActivityKind::SharedAttachment;
    }
    if contains_word(&value, "renamed")
        || (has_any_word(&value, &["changed", "updated", "set"])
            && has_any_word(&value, &["name", "title"]))
        || value.contains("group name")
        || value.contains("thread name")
        || value.contains("chat name")
        || contains_word(&value, "title")
    {
        return SystemActivityKind::TitleChanged;
    }
    if has_any_word(&value, &["photo", "picture", "avatar"])
        || value.contains("profile pic")
        || value.contains("group icon")
    {
        return SystemActivityKind::PhotoChanged;
    }
    if value.contains("disappear")
        || value.contains("vanish")
        || value.contains("timer")
        || value.contains("ephemeral")
    {
        return SystemActivityKind::DisappearingTimerChanged;
    }
    if has_any_word(&value, &["pin", "pinned", "pinning", "unpinned"]) {
        return SystemActivityKind::Pinned;
    }
    if contains_word(&value, "theme") {
        return SystemActivityKind::ThemeChanged;
    }
    if contains_word(&value, "nickname") {
        return SystemActivityKind::NicknameChanged;
    }
    SystemActivityKind::Other
}

/// Resolve a system row from its optional text and raw metadata.
///
/// Returns [`SystemActivityOutcome::Hidden`] for generic no-op placeholders,
/// empty text without meaningful metadata, emoji-only reaction copies and
/// technical error noise.
#[must_use]
pub fn resolve_system_activity(
    text: Option<&str>,
    metadata: Option<&Value>,
) -> SystemActivityOutcome {
    let actor = actor_from_metadata(metadata);
    resolve_system_activity_with_actor(text, metadata, actor.as_deref())
}

/// Same as [`resolve_system_activity`] with an explicit fallback actor name
/// (usually the message's stored sender name).
#[must_use]
pub fn resolve_system_activity_with_actor(
    text: Option<&str>,
    metadata: Option<&Value>,
    actor: Option<&str>,
) -> SystemActivityOutcome {
    let sanitized = sanitize_activity_text(text.unwrap_or(""));
    let has_text = !sanitized.is_empty();
    let key = placeholder_key(&sanitized);
    let generic_placeholder =
        has_text && !key.is_empty() && GENERIC_PLACEHOLDER_KEYS.contains(&key.as_str());
    let reaction_only = has_text && is_reaction_only_system_text(&sanitized);

    let metadata_kind = metadata_activity_kind(metadata);

    if let Some(kind) = metadata_kind {
        let label = kind.formatted_label(actor);
        return SystemActivityOutcome::Activity(SystemActivity::from_kind(kind).with_label(label));
    }

    if !has_text || generic_placeholder || reaction_only || is_technical_system_noise(&sanitized) {
        return SystemActivityOutcome::Hidden;
    }

    if let Some(activity) = legacy_xma_activity(&sanitized) {
        return SystemActivityOutcome::Activity(activity);
    }

    if is_waiting_placeholder(&key) {
        return SystemActivityOutcome::Activity(SystemActivity::from_kind(
            SystemActivityKind::WaitingForMessage,
        ));
    }

    let kind = classify_text_activity(&sanitized);
    SystemActivityOutcome::Activity(SystemActivity::from_kind(kind).with_label(sanitized))
}

/// Convenience for the message list: classifies the wire row using its text,
/// preserved bridge metadata and stored sender name as a last-resort actor.
#[must_use]
pub fn resolve_message_system_activity(message: &Message) -> SystemActivityOutcome {
    let metadata = message.raw_metadata.as_ref();
    let actor = actor_from_metadata(metadata).or_else(|| message.sender_name().map(str::to_owned));
    resolve_system_activity_with_actor(message.text.as_deref(), metadata, actor.as_deref())
}

/// A withheld WhatsApp view-once stub is stored as `kind = "system"` with a
/// neutral label and explicit metadata markers. It must render as the media
/// placeholder card instead of a generic system divider.
#[must_use]
pub fn is_unavailable_view_once_stub(message: &Message) -> bool {
    if message.deleted || message.status == "pending" || message.media.is_some() {
        return false;
    }
    if !message.view_once {
        return false;
    }
    let Some(raw) = message.raw_metadata.as_ref() else {
        return message.kind != "system";
    };
    let content_type = raw
        .get("content_type")
        .and_then(Value::as_str)
        .map(|value| value.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let reason = raw
        .get("media_unavailable_reason")
        .and_then(Value::as_str)
        .map(|value| value.trim().to_ascii_lowercase())
        .map(|value| {
            value
                .split_once('(')
                .map_or(value.clone(), |(prefix, _)| prefix.trim().to_owned())
        })
        .unwrap_or_default();
    let marked = raw.get("media_unavailable").and_then(Value::as_bool) == Some(true)
        || content_type == "view_once_unavailable"
        || reason == "view_once_unavailable";
    if marked {
        return true;
    }
    message.kind != "system"
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn hidden(text: Option<&str>) -> bool {
        resolve_system_activity(text, None) == SystemActivityOutcome::Hidden
    }

    fn activity(text: Option<&str>, metadata: Option<Value>) -> SystemActivity {
        match resolve_system_activity(text, metadata.as_ref()) {
            SystemActivityOutcome::Activity(activity) => activity,
            SystemActivityOutcome::Hidden => panic!("expected activity for {text:?}"),
        }
    }

    #[test]
    fn generic_chat_updated_placeholders_are_hidden() {
        for text in [
            "Chat updated.",
            "Chat updated",
            "  CHAT   UPDATED!!!  ",
            "chat updated...",
            "Chat update",
            "Updated chat",
            "Thread updated",
            "Conversation updated",
            "Chat settings updated",
            "Updated.",
            "Chat changed",
            "chat updated。",
            "(Chat updated!)",
            "Chat has been updated",
            "Chat was updated",
            "Conversation has been updated",
            "Notice",
            "System notice",
            "Chat notice",
            "System message",
            "[Unsupported Snapchat message]",
            "Snapchat status update",
            "[object Object]",
        ] {
            assert!(hidden(Some(text)), "expected hidden: {text:?}");
            assert!(is_generic_system_placeholder(text), "{text:?}");
        }
        for text in ["", "   ", "\n\t"] {
            assert!(hidden(Some(text)), "expected hidden: {text:?}");
        }
        assert!(!hidden(Some("chat updated by Alice")));
        assert!(!is_generic_system_placeholder("Alice joined the group"));
    }

    #[test]
    fn technical_error_noise_is_hidden() {
        for text in [
            "TypeError: cannot read property",
            "Uncaught TypeError: cannot read property",
            "Error",
            "Fatal Error: socket closed",
            "Stack trace: at foo",
            "at Object.run (/app/index.js:12:4)",
            "at foo (/app/index.js:12)",
            "Uncaught Error: boom",
        ] {
            assert!(hidden(Some(text)), "expected hidden noise: {text:?}");
            assert!(is_technical_system_noise(text), "{text:?}");
        }
        assert!(!is_technical_system_noise("Alice joined the group"));
    }

    #[test]
    fn reaction_only_emoji_rows_are_hidden() {
        for text in ["❤️", "👍", "😂‍♀️", "🔥🔥", "🔥 🔥", "👍\n❤️"] {
            assert!(hidden(Some(text)), "expected hidden reaction: {text:?}");
        }
        assert!(!hidden(Some("Alice ❤️ the photo")));
        assert!(!is_reaction_only_system_text(
            "Messages are end-to-end encrypted"
        ));
    }

    #[test]
    fn structured_metadata_classifies_without_text_and_formats_actor() {
        let joined = activity(None, Some(json!({ "activity_type": "member_joined" })));
        assert_eq!(joined.kind, SystemActivityKind::MemberJoined);
        assert_eq!(joined.label, "Someone joined the group");
        assert_eq!(joined.icon, SystemActivityIcon::PersonJoin);

        let with_actor = activity(
            Some("  ignored provider text  "),
            Some(json!({
                "activity_type": "member_joined",
                "actor_name": "Alice"
            })),
        );
        assert_eq!(with_actor.kind, SystemActivityKind::MemberJoined);
        assert_eq!(with_actor.label, "Alice joined the group");

        let placeholder_text = activity(
            Some("Chat updated."),
            Some(json!({ "activity_type": "title_changed" })),
        );
        assert_eq!(placeholder_text.kind, SystemActivityKind::TitleChanged);
        assert_eq!(placeholder_text.label, "Someone changed the chat title");

        let nested = activity(
            None,
            Some(json!({ "system": { "type": "photo-changed", "actor": { "name": "Bob" } } })),
        );
        assert_eq!(nested.kind, SystemActivityKind::PhotoChanged);
        assert_eq!(nested.label, "Bob changed the chat photo");

        let action_log = activity(
            None,
            Some(json!({ "action_log": { "actionType": "group_created", "actor_name": "Ann" } })),
        );
        assert_eq!(action_log.kind, SystemActivityKind::GroupCreated);
        assert_eq!(action_log.label, "Ann created the group");

        let shadowed = activity(
            None,
            Some(json!({
                "type": "not-an-activity",
                "system": { "type": "member_left", "actor_name": "Eve" }
            })),
        );
        assert_eq!(shadowed.kind, SystemActivityKind::MemberLeft);
        assert_eq!(shadowed.label, "Eve left the group");
    }

    #[test]
    fn camel_case_metadata_activity_types_are_normalized() {
        let cases = [
            ("groupCreated", SystemActivityKind::GroupCreated),
            ("memberJoined", SystemActivityKind::MemberJoined),
            ("memberAdded", SystemActivityKind::MemberAdded),
            ("memberLeft", SystemActivityKind::MemberLeft),
            ("titleChanged", SystemActivityKind::TitleChanged),
            ("photoChanged", SystemActivityKind::PhotoChanged),
            (
                "disappearingTimerChanged",
                SystemActivityKind::DisappearingTimerChanged,
            ),
            ("pinned", SystemActivityKind::Pinned),
            ("themeChanged", SystemActivityKind::ThemeChanged),
            ("sharedReel", SystemActivityKind::SharedReel),
        ];
        for (raw, expected) in cases {
            let resolved = activity(None, Some(json!({ "activityType": raw })));
            assert_eq!(resolved.kind, expected, "{raw}");
        }
    }

    #[test]
    fn message_actor_prefers_metadata_and_falls_back_to_sender_name() {
        let mut message: Message = serde_json::from_value(json!({
            "id": "m1",
            "chat_id": "c1",
            "sender_id": "u1",
            "sender_name": "Alice",
            "direction": "incoming",
            "kind": "system",
            "text": null,
            "timestamp": "2026-12-31T10:00:00Z",
            "raw_metadata": { "activity_type": "member_joined" }
        }))
        .expect("message");
        match resolve_message_system_activity(&message) {
            SystemActivityOutcome::Activity(activity) => {
                assert_eq!(activity.label, "Alice joined the group");
            }
            other => panic!("expected activity, got {other:?}"),
        }
        message.raw_metadata = Some(json!({
            "activity_type": "member_joined",
            "actor_name": "Bob"
        }));
        match resolve_message_system_activity(&message) {
            SystemActivityOutcome::Activity(activity) => {
                assert_eq!(activity.label, "Bob joined the group");
            }
            other => panic!("expected activity, got {other:?}"),
        }
    }

    #[test]
    fn structured_metadata_covers_all_activity_types() {
        let cases = [
            ("group_created", SystemActivityKind::GroupCreated, "group"),
            (
                "member_joined",
                SystemActivityKind::MemberJoined,
                "person_join",
            ),
            (
                "member_added",
                SystemActivityKind::MemberAdded,
                "person_join",
            ),
            (
                "member_left",
                SystemActivityKind::MemberLeft,
                "person_leave",
            ),
            ("title_changed", SystemActivityKind::TitleChanged, "edit"),
            ("photo_changed", SystemActivityKind::PhotoChanged, "photo"),
            (
                "disappearing_timer_changed",
                SystemActivityKind::DisappearingTimerChanged,
                "timer",
            ),
            ("pinned", SystemActivityKind::Pinned, "pin"),
            ("theme_changed", SystemActivityKind::ThemeChanged, "theme"),
            (
                "nickname_changed",
                SystemActivityKind::NicknameChanged,
                "edit",
            ),
            ("call", SystemActivityKind::Call, "phone"),
            ("shared_reel", SystemActivityKind::SharedReel, "share"),
            ("shared_post", SystemActivityKind::SharedPost, "share"),
            ("shared_story", SystemActivityKind::SharedStory, "share"),
            (
                "mentioned_in_story",
                SystemActivityKind::MentionedInStory,
                "mention",
            ),
            ("shared_profile", SystemActivityKind::SharedProfile, "share"),
            ("shared_link", SystemActivityKind::SharedLink, "share"),
            (
                "shared_attachment",
                SystemActivityKind::SharedAttachment,
                "share",
            ),
            (
                "waiting_for_message",
                SystemActivityKind::WaitingForMessage,
                "wait",
            ),
            (
                "media_unavailable",
                SystemActivityKind::MediaUnavailable,
                "timer",
            ),
        ];
        for (activity_type, kind, icon_key) in cases {
            let resolved = activity(None, Some(json!({ "activity_type": activity_type })));
            assert_eq!(resolved.kind, kind, "{activity_type}");
            assert_eq!(resolved.icon.key(), icon_key, "{activity_type}");
            assert_eq!(
                resolved.label,
                kind.formatted_label(None),
                "{activity_type}"
            );
        }
        for metadata in [
            json!({ "activity_type": "other" }),
            json!({ "activity_type": "unknown" }),
            json!({ "activity_actor_ids": ["1"] }),
        ] {
            assert_eq!(
                resolve_system_activity(None, Some(&metadata)),
                SystemActivityOutcome::Hidden
            );
        }
    }

    #[test]
    fn text_patterns_classify_meaningful_notices() {
        let cases = [
            ("Alice joined the group", SystemActivityKind::MemberJoined),
            ("Bob was added to the chat", SystemActivityKind::MemberAdded),
            ("You invited Carol", SystemActivityKind::MemberAdded),
            ("Alice left", SystemActivityKind::MemberLeft),
            ("Bob was removed", SystemActivityKind::MemberLeft),
            ("Alice created the group", SystemActivityKind::GroupCreated),
            ("Thread created", SystemActivityKind::GroupCreated),
            ("Alice renamed the chat", SystemActivityKind::TitleChanged),
            (
                "You changed the group name",
                SystemActivityKind::TitleChanged,
            ),
            (
                "Alice changed the group photo",
                SystemActivityKind::PhotoChanged,
            ),
            ("Changed the group avatar", SystemActivityKind::PhotoChanged),
            (
                "Disappearing messages set to 24 hours",
                SystemActivityKind::DisappearingTimerChanged,
            ),
            (
                "A disappearing message is no longer available.",
                SystemActivityKind::MediaUnavailable,
            ),
            ("Alice pinned a message", SystemActivityKind::Pinned),
            (
                "Alice updated the chat theme",
                SystemActivityKind::ThemeChanged,
            ),
            ("Alice set a nickname", SystemActivityKind::NicknameChanged),
            ("Started a video call", SystemActivityKind::Call),
            ("Alice shared a reel", SystemActivityKind::SharedReel),
            ("Shared a post", SystemActivityKind::SharedPost),
            ("Mentioned in a story", SystemActivityKind::MentionedInStory),
            ("Shared a profile", SystemActivityKind::SharedProfile),
            ("Shared a link", SystemActivityKind::SharedLink),
            (
                "May shared a story with the title Trip",
                SystemActivityKind::SharedStory,
            ),
        ];
        for (text, expected) in cases {
            let resolved = activity(Some(text), None);
            assert_eq!(resolved.kind, expected, "{text}");
            assert_eq!(resolved.label, text, "{text}");
            assert_eq!(resolved.icon, expected.icon(), "{text}");
        }
    }

    #[test]
    fn legacy_xma_and_waiting_placeholders_become_readable_activities() {
        let cases = [
            ("[xma_clip message]", "Shared a reel", "share"),
            ("[xma_media_share message]", "Shared a post", "share"),
            ("[xma_reel_share message]", "Shared a story", "share"),
            ("[xma_story_share message]", "Shared a story", "share"),
            (
                "[xma_reel_mention message]",
                "Mentioned in a story",
                "mention",
            ),
            ("[xma_profile message]", "Shared a profile", "share"),
            ("[xma_link message]", "Shared a link", "share"),
            ("[generic_xma message]", "Shared an attachment", "share"),
            ("[raven_media message]", "Sent an attachment", "share"),
        ];
        for (raw, expected, icon) in cases {
            let resolved = activity(Some(raw), None);
            assert_eq!(resolved.label, expected, "{raw}");
            assert_eq!(resolved.icon.key(), icon, "{raw}");
        }
        let waiting = activity(
            Some("Waiting for this message. This may take a while. Learn more."),
            None,
        );
        assert_eq!(waiting.kind, SystemActivityKind::WaitingForMessage);
        assert_eq!(waiting.label, "Waiting for this message…");
        let waiting_short = activity(
            Some("Waiting for this message. This may take a while."),
            None,
        );
        assert_eq!(waiting_short.kind, SystemActivityKind::WaitingForMessage);
    }

    #[test]
    fn unknown_text_is_sanitized_trimmed_and_bounded() {
        let resolved = activity(
            Some("  \u{202E}Alice\tupdated\n\n\"the\"  settings\u{200B}  "),
            None,
        );
        assert_eq!(resolved.kind, SystemActivityKind::Other);
        assert_eq!(resolved.label, "Alice updated \"the\" settings");
        assert_eq!(resolved.icon.key(), "info");

        let long = "a".repeat(SYSTEM_ACTIVITY_MAX_CHARS + 20);
        let bounded = sanitize_activity_text(&long);
        assert_eq!(bounded.chars().count(), SYSTEM_ACTIVITY_MAX_CHARS);
        assert!(bounded.ends_with('…'));
        assert_eq!(sanitize_activity_text("  \n\t "), "");
    }

    #[test]
    fn sanitized_labels_keep_accessibility_text() {
        let resolved = activity(Some("Alice pinned a message"), None);
        assert_eq!(
            resolved.accessible_label(),
            "Activity: Alice pinned a message"
        );
        assert_eq!(
            SystemActivityKind::Other.canonical_label(),
            SYSTEM_NOTICE_FALLBACK
        );
    }

    #[test]
    fn unavailable_view_once_stubs_are_detected_before_system_hiding() {
        let mut message: Message = serde_json::from_value(json!({
            "id": "m1",
            "chat_id": "c1",
            "sender_id": "u1",
            "direction": "incoming",
            "kind": "system",
            "view_once": true,
            "text": "View-once media",
            "timestamp": "2026-12-31T10:00:00Z",
            "raw_metadata": {
                "content_type": "view_once_unavailable",
                "media_unavailable": true,
                "media_unavailable_reason": "view_once_unavailable"
            }
        }))
        .expect("message");
        assert!(is_unavailable_view_once_stub(&message));

        message.raw_metadata = Some(json!({ "media_unavailable": true }));
        assert!(is_unavailable_view_once_stub(&message));

        message.raw_metadata = Some(json!({ "content_type": "view_once_unavailable" }));
        assert!(is_unavailable_view_once_stub(&message));

        message.raw_metadata = None;
        assert!(!is_unavailable_view_once_stub(&message));

        let mut legacy = message.clone();
        legacy.kind = "video".to_owned();
        assert!(is_unavailable_view_once_stub(&legacy));

        message.raw_metadata = Some(json!({
            "content_type": "view_once_unavailable",
            "media_unavailable": true
        }));
        message.media = Some(crate::models::MediaRef {
            id: "media-1".to_owned(),
            kind: "video".to_owned(),
            mime_type: "video/mp4".to_owned(),
            file_name: None,
            size_bytes: 1,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: false,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        });
        assert!(!is_unavailable_view_once_stub(&message));
        message.media = None;
        message.deleted = true;
        assert!(!is_unavailable_view_once_stub(&message));
    }
}
