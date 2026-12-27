//! Per-user feature preferences.
//!
//! Every entry in [`PREFERENCES`] is the single source of truth for the key
//! name, its type, its default and its allowed range. The server validates
//! patches against this registry, the clients render from it, and the
//! enforcement helpers below read the same values.
//!
//! Values are stored as canonical strings in `user_preferences` and returned to
//! clients as native JSON. A preference that is not stored falls back to its
//! default, so adding a key never requires a migration.
//!
//!Co-created by ai DeepSeek V4.1 Flash 1017

use serde_json::{Map, Value};

use crate::error::AppError;

pub const KEY_INCOGNITO: &str = "privacy.incognito";
pub const KEY_READ_RECEIPTS: &str = "privacy.read_receipts";
pub const KEY_WHATSAPP_READ_RECEIPTS: &str = "privacy.whatsapp_read_receipts";
pub const KEY_TYPING: &str = "privacy.typing_indicators";
pub const KEY_GEN_Z_MODE: &str = "messaging.gen_z_mode";
pub const KEY_CUSTOM_EMOJI_PALETTE: &str = "messaging.custom_emoji_palette";

/// Limits for the custom emoji palette preference. Shared with clients so they
/// can keep the composer palette within what the server stores.
pub const EMOJI_PALETTE_MAX_QUICK: usize = 6;
pub const EMOJI_PALETTE_MAX_EMOJIS: usize = 120;
pub const EMOJI_PALETTE_MAX_ENTRY_BYTES: usize = 64;
pub const EMOJI_PALETTE_MAX_JSON_BYTES: usize = 8192;

/// The type of a preference and, implicitly, how it is validated.
#[derive(Debug, Clone, Copy)]
pub enum PrefKind {
    Bool,
    Int {
        min: i64,
        max: i64,
    },
    Choice(&'static [&'static str]),
    /// JSON text with the custom emoji palette shape, stored and returned as
    /// a string (`""` means no custom palette).
    EmojiPalette,
}

#[derive(Debug, Clone, Copy)]
pub struct PrefDef {
    pub key: &'static str,
    pub kind: PrefKind,
    /// Canonical stored form of the default (`true`, `15`, `wifi`, …).
    pub default: &'static str,
}

const AUTO_DOWNLOAD: &[&str] = &["never", "wifi", "always"];
const NOTIFICATION_MODE: &[&str] = &["all", "mentions", "none"];
const UPDATE_CHANNEL: &[&str] = &["stable", "beta"];

pub const PREFERENCES: &[PrefDef] = &[
    PrefDef {
        key: KEY_READ_RECEIPTS,
        kind: PrefKind::Bool,
        default: "true",
    },
    // Reading a chat in ppipac must not tell WhatsApp that the messages were
    // read unless the user explicitly asks for it, so this is a second gate
    // on top of `privacy.read_receipts` and starts off.
    PrefDef {
        key: KEY_WHATSAPP_READ_RECEIPTS,
        kind: PrefKind::Bool,
        default: "false",
    },
    PrefDef {
        key: KEY_TYPING,
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: KEY_INCOGNITO,
        kind: PrefKind::Bool,
        default: "false",
    },
    PrefDef {
        key: "archive.keep_deleted",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "archive.keep_view_once",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "archive.confirm_reveal",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "media.auto_download",
        kind: PrefKind::Choice(AUTO_DOWNLOAD),
        default: "wifi",
    },
    PrefDef {
        key: "media.save_to_device",
        kind: PrefKind::Bool,
        default: "false",
    },
    PrefDef {
        key: "messaging.send_voice_notes",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "messaging.local_polls",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "messaging.scheduler",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "messaging.rules",
        kind: PrefKind::Bool,
        default: "true",
    },
    // Synced from the phone's Gen Z toggle so the clip pal worker can answer
    // in a Gen Z voice. Off by default; only changes tone, never behavior.
    PrefDef {
        key: KEY_GEN_Z_MODE,
        kind: PrefKind::Bool,
        default: "false",
    },
    // Per-user emoji reaction palette: JSON text
    // `{"enabled":bool,"quick":[string],"emojis":[string]}` or `""` for none.
    // Validation is shape/type/limit only (no emoji knowledge); clients check
    // emoji characters against their catalog and may drop unknown ones.
    PrefDef {
        key: KEY_CUSTOM_EMOJI_PALETTE,
        kind: PrefKind::EmojiPalette,
        default: "",
    },
    PrefDef {
        key: "notifications.mode",
        kind: PrefKind::Choice(NOTIFICATION_MODE),
        default: "all",
    },
    PrefDef {
        key: "notifications.sound",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "notifications.vibration",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "system.auto_lock_minutes",
        kind: PrefKind::Int { min: 0, max: 1440 },
        default: "15",
    },
    PrefDef {
        key: "system.auto_update",
        kind: PrefKind::Bool,
        default: "true",
    },
    PrefDef {
        key: "system.update_channel",
        kind: PrefKind::Choice(UPDATE_CHANNEL),
        default: "beta",
    },
];

pub fn definition(key: &str) -> Option<&'static PrefDef> {
    PREFERENCES.iter().find(|def| def.key == key)
}

fn parse_canonical(def: &PrefDef, raw: &str) -> Option<Value> {
    match def.kind {
        PrefKind::Bool => match raw {
            "true" => Some(Value::Bool(true)),
            "false" => Some(Value::Bool(false)),
            _ => None,
        },
        PrefKind::Int { min, max } => raw
            .parse::<i64>()
            .ok()
            .filter(|value| (min..=max).contains(value))
            .map(Value::from),
        PrefKind::Choice(allowed) => allowed
            .contains(&raw)
            .then(|| Value::String(raw.to_owned())),
        PrefKind::EmojiPalette => validate_emoji_palette(raw).ok().map(Value::String),
    }
}

/// Validate a client-supplied value and return its canonical stored form.
fn canonical(def: &PrefDef, value: &Value) -> Result<String, AppError> {
    let invalid = |expected: &str| {
        AppError::bad_request(format!("preference `{}` expects {expected}", def.key))
    };
    match def.kind {
        PrefKind::Bool => value
            .as_bool()
            .map(|flag| if flag { "true" } else { "false" }.to_owned())
            .ok_or_else(|| invalid("true or false")),
        PrefKind::Int { min, max } => {
            let number = value
                .as_i64()
                .ok_or_else(|| invalid(&format!("a whole number between {min} and {max}")))?;
            if !(min..=max).contains(&number) {
                return Err(invalid(&format!("a whole number between {min} and {max}")));
            }
            Ok(number.to_string())
        }
        PrefKind::Choice(allowed) => {
            let choice = value
                .as_str()
                .ok_or_else(|| invalid(&format!("one of {}", allowed.join(", "))))?;
            if !allowed.contains(&choice) {
                return Err(invalid(&format!("one of {}", allowed.join(", "))));
            }
            Ok(choice.to_owned())
        }
        PrefKind::EmojiPalette => {
            let raw = value.as_str().ok_or_else(|| {
                invalid(&format!(
                    "a JSON string of at most {EMOJI_PALETTE_MAX_JSON_BYTES} bytes"
                ))
            })?;
            validate_emoji_palette(raw).map_err(|reason| {
                AppError::bad_request(format!("preference `{}` {reason}", def.key))
            })
        }
    }
}

fn emoji_palette_entries(
    object: &Map<String, Value>,
    field: &str,
    max: usize,
) -> Result<(), String> {
    let entries = object
        .get(field)
        .ok_or_else(|| format!("requires `{field}` as an array of strings"))?;
    let array = entries
        .as_array()
        .ok_or_else(|| format!("expects `{field}` to be an array of strings"))?;
    if array.len() > max {
        return Err(format!("allows at most {max} `{field}` entries"));
    }
    for entry in array {
        let Some(text) = entry.as_str() else {
            return Err(format!("expects `{field}` entries to be strings"));
        };
        let valid = !text.is_empty()
            && text.len() <= EMOJI_PALETTE_MAX_ENTRY_BYTES
            && !text.chars().any(char::is_control);
        if !valid {
            return Err(format!(
                "expects `{field}` entries to be non-empty strings of at most \
                 {EMOJI_PALETTE_MAX_ENTRY_BYTES} bytes without control characters"
            ));
        }
    }
    Ok(())
}

/// Validate the custom emoji palette JSON text and return its canonical
/// compact form. `""` is the valid "no custom palette" value.
fn validate_emoji_palette(raw: &str) -> Result<String, String> {
    if raw.is_empty() {
        return Ok(String::new());
    }
    if raw.len() > EMOJI_PALETTE_MAX_JSON_BYTES {
        return Err(format!(
            "expects at most {EMOJI_PALETTE_MAX_JSON_BYTES} bytes of JSON"
        ));
    }
    let parsed: Value = serde_json::from_str(raw)
        .map_err(|_| "expects a string containing a valid JSON object".to_owned())?;
    let object = parsed
        .as_object()
        .ok_or_else(|| "expects a string containing a JSON object".to_owned())?;
    if let Some(unknown) = object
        .keys()
        .find(|key| !matches!(key.as_str(), "enabled" | "quick" | "emojis"))
    {
        return Err(format!("does not allow field `{unknown}`"));
    }
    let enabled = object
        .get("enabled")
        .ok_or_else(|| "requires an `enabled` boolean".to_owned())?;
    if !enabled.is_boolean() {
        return Err("expects `enabled` to be true or false".to_owned());
    }
    emoji_palette_entries(object, "quick", EMOJI_PALETTE_MAX_QUICK)?;
    emoji_palette_entries(object, "emojis", EMOJI_PALETTE_MAX_EMOJIS)?;
    serde_json::to_string(&parsed)
        .map_err(|_| "expects a string containing a valid JSON object".to_owned())
}

/// Merge stored values over the defaults. Unknown or corrupt rows are ignored
/// instead of failing the whole read, so a bad row can never lock a user out.
pub fn resolve(stored: &[(String, String)]) -> Map<String, Value> {
    let mut values = Map::with_capacity(PREFERENCES.len());
    for def in PREFERENCES {
        let value = parse_canonical(def, def.default).expect("defaults are canonical");
        values.insert(def.key.to_owned(), value);
    }
    for (key, raw) in stored {
        if let Some(def) = definition(key) {
            if let Some(value) = parse_canonical(def, raw) {
                values.insert(key.clone(), value);
            }
        }
    }
    values
}

/// Validate a flat JSON patch (`{"privacy.read_receipts": false}`).
pub fn validate_patch(patch: &Map<String, Value>) -> Result<Vec<(String, String)>, AppError> {
    let mut updates = Vec::with_capacity(patch.len());
    for (key, value) in patch {
        let def = definition(key)
            .ok_or_else(|| AppError::bad_request(format!("unknown preference `{key}`")))?;
        updates.push((key.clone(), canonical(def, value)?));
    }
    Ok(updates)
}

fn flag(values: &Map<String, Value>, key: &str) -> bool {
    values.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/// Incognito wins over the individual switches, so one toggle can silence all
/// outbound activity without the client having to remember the previous state.
fn outbound_enabled(values: &Map<String, Value>, key: &str) -> bool {
    !flag(values, KEY_INCOGNITO) && flag(values, key)
}

/// Idle window chosen by the account: `None` means auto-lock is off.
///
/// The server applies this to the live vault so every client, including one
/// with no idle timer of its own, locks at the same time.
#[must_use]
pub fn auto_lock_idle(values: &Map<String, Value>) -> Option<std::time::Duration> {
    let minutes = values
        .get("system.auto_lock_minutes")
        .and_then(Value::as_u64)
        .unwrap_or(15);
    if minutes == 0 {
        None
    } else {
        Some(std::time::Duration::from_secs(minutes * 60))
    }
}

#[must_use]
pub fn read_receipts_enabled(values: &Map<String, Value>) -> bool {
    outbound_enabled(values, KEY_READ_RECEIPTS)
}

/// Whether a read here may be acknowledged to `WhatsApp`.
///
/// Deliberately stricter than [`read_receipts_enabled`]: even with read
/// receipts on, nothing is sent to the network unless the user opted in to
/// `privacy.whatsapp_read_receipts` as well. Local ppipac rooms keep using the
/// general switch, because a receipt there never leaves the instance.
#[must_use]
pub fn whatsapp_read_receipts_enabled(values: &Map<String, Value>) -> bool {
    read_receipts_enabled(values) && outbound_enabled(values, KEY_WHATSAPP_READ_RECEIPTS)
}

#[must_use]
pub fn typing_enabled(values: &Map<String, Value>) -> bool {
    outbound_enabled(values, KEY_TYPING)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_resolve_without_any_rows() {
        let values = resolve(&[]);
        assert_eq!(values[KEY_READ_RECEIPTS], json!(true));
        assert_eq!(values[KEY_WHATSAPP_READ_RECEIPTS], json!(false));
        assert_eq!(values["system.auto_lock_minutes"], json!(15));
        assert_eq!(values["system.update_channel"], json!("beta"));
        assert_eq!(values.len(), PREFERENCES.len());
    }

    #[test]
    fn auto_lock_minutes_map_to_an_idle_window() {
        use std::time::Duration;
        assert_eq!(auto_lock_idle(&resolve(&[])), Some(Duration::from_mins(15)));
        assert_eq!(
            auto_lock_idle(&resolve(&[(
                "system.auto_lock_minutes".to_owned(),
                "45".to_owned()
            )])),
            Some(Duration::from_mins(45))
        );
        assert_eq!(
            auto_lock_idle(&resolve(&[(
                "system.auto_lock_minutes".to_owned(),
                "0".to_owned()
            )])),
            None
        );
    }

    #[test]
    fn stored_values_override_defaults_and_bad_rows_are_ignored() {
        let values = resolve(&[
            ("privacy.read_receipts".to_owned(), "false".to_owned()),
            ("system.auto_lock_minutes".to_owned(), "60".to_owned()),
            ("privacy.typing_indicators".to_owned(), "maybe".to_owned()),
            ("gone.key".to_owned(), "1".to_owned()),
        ]);
        assert_eq!(values[KEY_READ_RECEIPTS], json!(false));
        assert_eq!(values["system.auto_lock_minutes"], json!(60));
        // Corrupt row falls back to the default instead of failing.
        assert_eq!(values[KEY_TYPING], json!(true));
        assert!(!values.contains_key("gone.key"));
    }

    #[test]
    fn patch_rejects_unknown_keys_and_wrong_types() {
        for (patch, needle) in [
            (json!({"nope": true}), "unknown preference"),
            (json!({"privacy.read_receipts": "yes"}), "true or false"),
            (
                json!({"system.auto_lock_minutes": 5000}),
                "between 0 and 1440",
            ),
            (json!({"system.auto_lock_minutes": 1.5}), "whole number"),
            (json!({"media.auto_download": "sometimes"}), "one of never"),
            (json!({"notifications.mode": 2}), "one of all"),
        ] {
            let object = patch.as_object().expect("object").clone();
            let error = validate_patch(&object).expect_err(&patch.to_string());
            assert!(
                error.message().contains(needle),
                "{} produced {}",
                patch,
                error.message()
            );
        }
    }

    #[test]
    fn patch_normalises_values() {
        let patch = json!({
            "privacy.read_receipts": false,
            "system.auto_lock_minutes": 0,
            "media.auto_download": "always"
        });
        let updates = validate_patch(patch.as_object().expect("object")).expect("valid");
        assert!(updates.contains(&("privacy.read_receipts".to_owned(), "false".to_owned())));
        assert!(updates.contains(&("system.auto_lock_minutes".to_owned(), "0".to_owned())));
        assert!(updates.contains(&("media.auto_download".to_owned(), "always".to_owned())));
    }

    #[test]
    fn gen_z_mode_defaults_off_and_accepts_a_patch() {
        let values = resolve(&[]);
        assert_eq!(values[KEY_GEN_Z_MODE], json!(false));
        let patch = json!({ KEY_GEN_Z_MODE: true });
        let updates = validate_patch(patch.as_object().expect("object")).expect("valid");
        assert_eq!(
            updates,
            vec![(KEY_GEN_Z_MODE.to_owned(), "true".to_owned())]
        );
        let stored = resolve(&updates);
        assert_eq!(stored[KEY_GEN_Z_MODE], json!(true));
    }

    #[test]
    fn custom_emoji_palette_defaults_to_empty_string() {
        let values = resolve(&[]);
        assert_eq!(values[KEY_CUSTOM_EMOJI_PALETTE], json!(""));
    }

    #[test]
    fn custom_emoji_palette_roundtrips_as_compact_json_text() {
        let pretty = r#"{ "enabled": true, "quick": ["👍", "❤️"], "emojis": ["🔥", "😂"] }"#;
        let patch = json!({ KEY_CUSTOM_EMOJI_PALETTE: pretty });
        let updates = validate_patch(patch.as_object().expect("object")).expect("valid");
        assert_eq!(updates.len(), 1);
        let stored = updates[0].1.clone();
        assert!(!stored.contains(": "), "{stored}");
        assert!(!stored.contains('\n'), "{stored}");
        let parsed: Value = serde_json::from_str(&stored).expect("stored JSON");
        assert_eq!(
            parsed,
            json!({"enabled": true, "quick": ["👍", "❤️"], "emojis": ["🔥", "😂"]})
        );

        // GET returns the string itself, never a nested object.
        let resolved = resolve(&updates);
        assert_eq!(resolved[KEY_CUSTOM_EMOJI_PALETTE], json!(stored));
        assert!(resolved[KEY_CUSTOM_EMOJI_PALETTE].is_string());

        // A stored value read back resolves to the same compact string.
        let reparsed = resolve(&[(KEY_CUSTOM_EMOJI_PALETTE.to_owned(), pretty.to_owned())]);
        assert_eq!(reparsed[KEY_CUSTOM_EMOJI_PALETTE], json!(stored));
    }

    #[test]
    fn custom_emoji_palette_accepts_reset_to_empty_string() {
        let patch = json!({ KEY_CUSTOM_EMOJI_PALETTE: "" });
        let updates = validate_patch(patch.as_object().expect("object")).expect("valid");
        assert_eq!(
            updates,
            vec![(KEY_CUSTOM_EMOJI_PALETTE.to_owned(), String::new())]
        );
        let resolved = resolve(&updates);
        assert_eq!(resolved[KEY_CUSTOM_EMOJI_PALETTE], json!(""));
    }

    #[test]
    fn custom_emoji_palette_accepts_limits_and_duplicates() {
        let quick: Vec<String> = vec!["👍".to_owned(); EMOJI_PALETTE_MAX_QUICK];
        let emojis: Vec<String> =
            vec!["x".repeat(EMOJI_PALETTE_MAX_ENTRY_BYTES); EMOJI_PALETTE_MAX_EMOJIS];
        let raw = json!({ "enabled": false, "quick": quick, "emojis": emojis }).to_string();
        assert!(raw.len() <= EMOJI_PALETTE_MAX_JSON_BYTES);
        let patch = json!({ KEY_CUSTOM_EMOJI_PALETTE: raw });
        let updates = validate_patch(patch.as_object().expect("object")).expect("valid");
        let resolved = resolve(&updates);
        assert!(resolved[KEY_CUSTOM_EMOJI_PALETTE].is_string());
    }

    #[test]
    fn custom_emoji_palette_enforces_exact_json_size_boundary() {
        let palette = r#"{"enabled":true,"quick":[],"emojis":[]}"#;
        // Trailing whitespace keeps the text valid JSON while letting us hit
        // the byte cap exactly regardless of the palette's own size.
        let at_limit = format!(
            "{palette}{}",
            " ".repeat(EMOJI_PALETTE_MAX_JSON_BYTES - palette.len())
        );
        assert_eq!(at_limit.len(), EMOJI_PALETTE_MAX_JSON_BYTES);
        let patch = json!({ KEY_CUSTOM_EMOJI_PALETTE: at_limit });
        let updates = validate_patch(patch.as_object().expect("object")).expect("valid");
        // Stored in compact form, so the whitespace padding disappears.
        let compact = json!({ KEY_CUSTOM_EMOJI_PALETTE: palette });
        let expected = validate_patch(compact.as_object().expect("object")).expect("valid");
        assert_eq!(updates, expected);

        let past_limit = format!("{at_limit} ");
        assert_eq!(past_limit.len(), EMOJI_PALETTE_MAX_JSON_BYTES + 1);
        let patch = json!({ KEY_CUSTOM_EMOJI_PALETTE: past_limit });
        let error = validate_patch(patch.as_object().expect("object"))
            .expect_err("over-limit palette must be rejected");
        assert!(
            error.message().contains("at most 8192 bytes"),
            "{}",
            error.message()
        );
    }

    #[test]
    fn custom_emoji_palette_rejects_invalid_shapes_and_values() {
        let too_many_quick = json!({
            "enabled": true,
            "quick": vec!["👍"; EMOJI_PALETTE_MAX_QUICK + 1],
            "emojis": []
        })
        .to_string();
        let too_many_emojis = json!({
            "enabled": true,
            "quick": [],
            "emojis": vec!["👍"; EMOJI_PALETTE_MAX_EMOJIS + 1]
        })
        .to_string();
        let too_long = format!(
            "{} {}",
            " ".repeat(EMOJI_PALETTE_MAX_JSON_BYTES),
            r#"{"enabled":true,"quick":[],"emojis":[]}"#
        );
        assert!(too_long.len() > EMOJI_PALETTE_MAX_JSON_BYTES);
        let long_entry = json!({
            "enabled": true,
            "quick": ["a".repeat(EMOJI_PALETTE_MAX_ENTRY_BYTES + 1)],
            "emojis": []
        })
        .to_string();

        for (value, needle) in [
            (json!(true), "expects a JSON string"),
            (
                json!({"enabled": true, "quick": [], "emojis": []}),
                "expects a JSON string",
            ),
            (json!("not json"), "valid JSON object"),
            (json!("[1, 2]"), "JSON object"),
            (
                json!(r#"{"enabled":"yes","quick":[],"emojis":[]}"#),
                "`enabled` to be true or false",
            ),
            (
                json!(r#"{"quick":[],"emojis":[]}"#),
                "requires an `enabled` boolean",
            ),
            (json!(r#"{"enabled":true,"emojis":[]}"#), "requires `quick`"),
            (json!(r#"{"enabled":true,"quick":[]}"#), "requires `emojis`"),
            (
                json!(r#"{"enabled":true,"quick":[],"emojis":[],"extra":1}"#),
                "does not allow field `extra`",
            ),
            (
                json!(r#"{"enabled":true,"quick":"👍","emojis":[]}"#),
                "`quick` to be an array",
            ),
            (
                json!(r#"{"enabled":true,"quick":["👍",1],"emojis":[]}"#),
                "`quick` entries to be strings",
            ),
            (
                json!(r#"{"enabled":true,"quick":[],"emojis":[""]}"#),
                "non-empty strings",
            ),
            (
                json!(r#"{"enabled":true,"quick":["a\nb"],"emojis":[]}"#),
                "without control characters",
            ),
            (json!(too_many_quick), "at most 6 `quick`"),
            (json!(too_many_emojis), "at most 120 `emojis`"),
            (json!(long_entry), "at most 64 bytes"),
            (json!(too_long), "at most 8192 bytes"),
        ] {
            let patch = json!({ KEY_CUSTOM_EMOJI_PALETTE: value });
            let error = validate_patch(patch.as_object().expect("object"))
                .expect_err(&format!("{value} must be rejected"));
            assert!(
                error.message().contains(needle),
                "{value} produced {}",
                error.message()
            );
        }
    }

    #[test]
    fn corrupt_stored_emoji_palette_falls_back_to_default() {
        let values = resolve(&[(
            KEY_CUSTOM_EMOJI_PALETTE.to_owned(),
            "{\"enabled\":true,".to_owned(),
        )]);
        assert_eq!(values[KEY_CUSTOM_EMOJI_PALETTE], json!(""));
    }

    #[test]
    fn incognito_disables_the_individual_switches() {
        let mut values = resolve(&[]);
        assert!(read_receipts_enabled(&values));
        values.insert(KEY_INCOGNITO.to_owned(), json!(true));
        assert!(!read_receipts_enabled(&values));
        assert!(!typing_enabled(&values));
    }

    #[test]
    fn whatsapp_read_receipts_need_the_explicit_opt_in() {
        let mut values = resolve(&[]);
        // The general switch is on by default; the network one is not.
        assert!(read_receipts_enabled(&values));
        assert!(!whatsapp_read_receipts_enabled(&values));

        values.insert(KEY_WHATSAPP_READ_RECEIPTS.to_owned(), json!(true));
        assert!(whatsapp_read_receipts_enabled(&values));

        // Either of the other switches turns it back off.
        values.insert(KEY_READ_RECEIPTS.to_owned(), json!(false));
        assert!(!whatsapp_read_receipts_enabled(&values));
        values.insert(KEY_READ_RECEIPTS.to_owned(), json!(true));
        values.insert(KEY_INCOGNITO.to_owned(), json!(true));
        assert!(!whatsapp_read_receipts_enabled(&values));
    }
}
