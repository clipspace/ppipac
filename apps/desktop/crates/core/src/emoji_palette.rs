//! User-defined emoji reaction palette shared through the server preference
//! `messaging.custom_emoji_palette` as a compact JSON string.

use serde::{Deserialize, Serialize};

pub const MAX_CUSTOM_EMOJI_PALETTE: usize = 120;
pub const MAX_CUSTOM_QUICK_EMOJIS: usize = 6;
/// Mirrors the server's per-entry limit (`EMOJI_PALETTE_MAX_ENTRY_BYTES`).
pub const MAX_CUSTOM_EMOJI_ENTRY_BYTES: usize = 64;

/// Whether one palette entry is accepted by the server: non-empty, at most
/// 64 UTF-8 bytes and no control characters.
#[must_use]
pub fn valid_emoji_entry(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_CUSTOM_EMOJI_ENTRY_BYTES
        && !value.chars().any(char::is_control)
}

/// Split, trim, validate and dedupe comma/whitespace-separated emoji input.
#[must_use]
pub fn parse_emoji_entries(input: &str) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    input
        .split(|ch: char| ch == ',' || ch.is_whitespace())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .filter(|value| valid_emoji_entry(value))
        .map(str::to_owned)
        .filter(|value| seen.insert(value.clone()))
        .take(MAX_CUSTOM_EMOJI_PALETTE)
        .collect()
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomEmojiPalette {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub quick: Vec<String>,
    #[serde(default)]
    pub emojis: Vec<String>,
}

impl CustomEmojiPalette {
    /// Parse the preference wire string (or an already-decoded JSON value).
    /// Blank/invalid JSON yields an empty palette.
    #[must_use]
    pub fn parse(raw: &str) -> Self {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Self::default();
        }
        let Ok(mut palette) = serde_json::from_str::<Self>(trimmed) else {
            return Self::default();
        };
        palette.normalize();
        palette
    }

    /// Tolerant normalization: trim, drop empty/invalid entries, dedupe and cap.
    pub fn normalize(&mut self) {
        let mut seen = std::collections::HashSet::new();
        self.quick = self
            .quick
            .iter()
            .map(|value| value.trim().to_owned())
            .filter(|value| valid_emoji_entry(value))
            .filter(|value| seen.insert(value.clone()))
            .take(MAX_CUSTOM_QUICK_EMOJIS)
            .collect();
        let mut seen = std::collections::HashSet::new();
        self.emojis = self
            .emojis
            .iter()
            .map(|value| value.trim().to_owned())
            .filter(|value| valid_emoji_entry(value))
            .filter(|value| seen.insert(value.clone()))
            .take(MAX_CUSTOM_EMOJI_PALETTE)
            .collect();
        if self.quick.is_empty() && self.emojis.is_empty() {
            self.enabled = false;
        }
    }

    /// Build a palette from a simple comma/whitespace-separated emoji list
    /// typed in settings. The first six become the quick reactions, and all
    /// entries become the picker's custom list.
    #[must_use]
    pub fn from_quick_input(input: &str) -> Self {
        let entries = parse_emoji_entries(input);
        let mut palette = Self {
            enabled: !entries.is_empty(),
            quick: entries
                .iter()
                .take(MAX_CUSTOM_QUICK_EMOJIS)
                .cloned()
                .collect(),
            emojis: entries,
        };
        palette.normalize();
        palette
    }

    /// Build an edit of the quick list from settings while preserving extra
    /// picker `emojis` from the existing palette and honouring the enabled
    /// toggle instead of forcing `enabled = true`.
    #[must_use]
    pub fn edited_quick_input(input: &str, existing: &Self, enabled: bool) -> Self {
        let entries = parse_emoji_entries(input);
        let mut emojis = existing.emojis.clone();
        for entry in &entries {
            if !emojis.contains(entry) {
                emojis.push(entry.clone());
            }
        }
        let mut palette = Self {
            enabled,
            quick: entries
                .iter()
                .take(MAX_CUSTOM_QUICK_EMOJIS)
                .cloned()
                .collect(),
            emojis,
        };
        palette.normalize();
        palette
    }

    #[must_use]
    pub fn is_active(&self) -> bool {
        self.enabled && !self.quick.is_empty()
    }

    #[must_use]
    pub fn active_quick(&self) -> Option<Vec<String>> {
        self.is_active().then(|| self.quick.clone())
    }

    /// Compact JSON for the server preference; an empty palette serializes to
    /// `""` so clearing resets the contract default.
    #[must_use]
    pub fn serialize(&self) -> String {
        let mut palette = self.clone();
        palette.normalize();
        if palette.quick.is_empty() && palette.emojis.is_empty() {
            return String::new();
        }
        serde_json::to_string(&palette).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalizes_a_palette() {
        let palette = CustomEmojiPalette::parse(
            r#"{"enabled":true,"quick":[" 👍 ","👍","❤️","","😂","🎉","👀","🙏","x"],"emojis":["👍","❤️"]}"#,
        );
        assert!(palette.enabled);
        assert_eq!(palette.quick.len(), MAX_CUSTOM_QUICK_EMOJIS);
        assert_eq!(palette.quick[0], "👍");
        assert_eq!(palette.emojis, vec!["👍", "❤️"]);
        assert!(palette.is_active());
        assert_eq!(palette.active_quick().expect("quick")[0], "👍");
        assert_eq!(
            CustomEmojiPalette::parse("not json"),
            CustomEmojiPalette::default()
        );
        assert_eq!(CustomEmojiPalette::parse(""), CustomEmojiPalette::default());
    }

    #[test]
    fn builds_from_simple_input_and_roundtrips() {
        let palette = CustomEmojiPalette::from_quick_input("🔥, 🔥 😂  🎉");
        assert!(palette.enabled);
        assert_eq!(palette.quick, vec!["🔥", "😂", "🎉"]);
        let wire = palette.serialize();
        assert_eq!(CustomEmojiPalette::parse(&wire), palette);
        assert_eq!(CustomEmojiPalette::from_quick_input("   ").serialize(), "");
    }

    #[test]
    fn rejects_overlong_and_control_entries() {
        let overlong = "x".repeat(MAX_CUSTOM_EMOJI_ENTRY_BYTES + 1);
        let control = format!("🔥{}", char::from_u32(7).expect("control"));
        let raw = serde_json::json!({
            "enabled": true,
            "quick": ["👍", overlong, control, "\n"],
            "emojis": []
        })
        .to_string();
        let palette = CustomEmojiPalette::parse(&raw);
        assert_eq!(palette.quick, vec!["👍"]);
        assert_eq!(
            CustomEmojiPalette::from_quick_input(&format!("👍 {overlong} {control}")).quick,
            vec!["👍"]
        );
        assert!(valid_emoji_entry(&"👍".repeat(16)));
        assert!(!valid_emoji_entry(&"👍".repeat(17)));
        assert!(!valid_emoji_entry(""));
        assert!(!valid_emoji_entry("\t"));
    }

    #[test]
    fn editing_preserves_extra_emojis_and_enabled_flag() {
        let existing = CustomEmojiPalette {
            enabled: true,
            quick: vec!["👍".to_owned()],
            emojis: vec!["💀".to_owned(), "😀".to_owned()],
        };
        let edited = CustomEmojiPalette::edited_quick_input("🔥 😂", &existing, false);
        assert!(!edited.enabled);
        assert_eq!(edited.quick, vec!["🔥", "😂"]);
        assert!(edited.emojis.contains(&"💀".to_owned()));
        assert!(edited.emojis.contains(&"😀".to_owned()));
        assert_eq!(
            CustomEmojiPalette::parse(&edited.serialize()).enabled,
            false
        );
    }
}
