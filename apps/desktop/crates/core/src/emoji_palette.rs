//! User-defined emoji reaction palette shared through the server preference
//! `messaging.custom_emoji_palette` as a compact JSON string.

use serde::{Deserialize, Serialize};

pub const MAX_CUSTOM_EMOJI_PALETTE: usize = 120;
pub const MAX_CUSTOM_QUICK_EMOJIS: usize = 6;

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

    /// Tolerant normalization: trim, drop empty entries, dedupe and cap.
    pub fn normalize(&mut self) {
        let mut seen = std::collections::HashSet::new();
        self.quick = self
            .quick
            .iter()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .filter(|value| seen.insert(value.clone()))
            .take(MAX_CUSTOM_QUICK_EMOJIS)
            .collect();
        let mut seen = std::collections::HashSet::new();
        self.emojis = self
            .emojis
            .iter()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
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
        let mut seen = std::collections::HashSet::new();
        let entries: Vec<String> = input
            .split(|ch: char| ch == ',' || ch.is_whitespace())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
            .filter(|value| seen.insert(value.clone()))
            .take(MAX_CUSTOM_EMOJI_PALETTE)
            .collect();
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
}
