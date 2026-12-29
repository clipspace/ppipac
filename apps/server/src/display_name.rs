//! Rules for a person's display name.
//!
//! The username is an account's permanent identity (its data folder, vault and
//! backups are keyed to it). A display name is only what people read, so the
//! rules here are about being readable and not passing for somebody else.

use unicode_normalization::char::{canonical_combining_class, is_combining_mark};
use unicode_normalization::UnicodeNormalization;

use crate::error::AppError;

/// Longest accepted display name, in Unicode scalar values.
pub const MAX_CHARS: usize = 40;

/// Accents one letter may carry. Real writing needs at most three; more is
/// drawn over the lines above and below.
const MAX_ACCENTS: usize = 3;

/// Marks of any kind on one letter. Burmese and Indic vowel signs are marks too
/// and take their own room; `ဖြိုး` has four of them.
const MAX_MARKS: usize = 5;

fn invalid(message: &str) -> AppError {
    AppError::bad_request_code("invalid_display_name", message)
}

/// The 409 for a name that belongs to the instance or to another account.
#[must_use]
pub fn reserved() -> AppError {
    AppError::conflict_code(
        "reserved_display_name",
        "that display name is not available",
    )
}

/// Trim, collapse whitespace and validate. `None` means "show the username".
pub fn normalize(input: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(input) = input else {
        return Ok(None);
    };
    let name = input.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Ok(None);
    }
    if name.chars().any(char::is_control) {
        return Err(invalid("display name contains control characters"));
    }
    if name.chars().any(is_bidi_control) {
        return Err(invalid("display name contains text direction overrides"));
    }
    if !name.chars().any(is_visible) {
        return Err(invalid("display name has no visible characters"));
    }
    if stacks_marks(&name) {
        return Err(invalid("display name stacks too many accents"));
    }
    if name.chars().count() > MAX_CHARS {
        return Err(invalid("display name must be 1-40 characters"));
    }
    if resembles_assistant(&name) {
        return Err(reserved());
    }
    Ok(Some(name))
}

/// Whether `name` reads as `username`, ignoring case, invisible characters,
/// punctuation around it, letters borrowed from another script and characters
/// drawn alike (`I`/`l`/`1`, `O`/`0`). Accents stay significant: `Jáchym` is a
/// different, legitimate name next to an account called `jachym`.
#[must_use]
pub fn matches_username(name: &str, username: &str) -> bool {
    let fold = |value: &str| -> String {
        let folded: String = value
            .nfkc()
            .filter(|character| !is_invisible(*character))
            .flat_map(char::to_lowercase)
            .map(foreign_lookalike)
            .map(|character| match character {
                'i' | '1' => 'l',
                '0' => 'o',
                other => other,
            })
            .collect();
        let core = folded.trim_matches(|character: char| !character.is_alphanumeric());
        // A username may consist of nothing but `-` and `_`.
        if core.is_empty() {
            folded
        } else {
            core.to_owned()
        }
    };
    fold(name) == fold(username)
}

/// Counted on the decomposed text, so `ế` spends two of the marks it may have.
fn stacks_marks(name: &str) -> bool {
    let (mut marks, mut accents) = (0, 0);
    for character in name.nfd().filter(|character| !is_joiner(*character)) {
        if !is_combining_mark(character) {
            (marks, accents) = (0, 0);
            continue;
        }
        marks += 1;
        accents += usize::from(canonical_combining_class(character) != 0);
        if marks > MAX_MARKS || accents > MAX_ACCENTS {
            return true;
        }
    }
    false
}

/// Invisible, but not a mark: it must not restart the count.
fn is_joiner(character: char) -> bool {
    is_invisible(character) && !is_combining_mark(character)
}

const fn is_bidi_control(character: char) -> bool {
    matches!(
        character,
        '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
    )
}

/// Characters that draw nothing. Joiners inside emoji are fine, a name made of
/// nothing else is not.
const fn is_invisible(character: char) -> bool {
    matches!(
        character,
        '\u{00AD}'
            | '\u{034F}'
            | '\u{115F}'
            | '\u{1160}'
            | '\u{17B4}'
            | '\u{17B5}'
            | '\u{180B}'..='\u{180F}'
            | '\u{200B}'..='\u{200F}'
            | '\u{2028}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}'
            | '\u{FFA0}'
            | '\u{FFF0}'..='\u{FFFB}'
            | '\u{E0000}'..='\u{E0FFF}'
    )
}

fn is_visible(character: char) -> bool {
    !character.is_whitespace() && !is_invisible(character) && !is_combining_mark(character)
}

/// Lowercase Cyrillic, Greek and Latin-extended letters and small capitals drawn
/// like an ASCII one.
const fn foreign_lookalike(character: char) -> char {
    match character {
        'а' | 'α' | 'ɑ' | 'ᴀ' => 'a',
        'в' | 'β' | 'ʙ' => 'b',
        'с' | 'ϲ' | 'ᴄ' => 'c',
        'ԁ' | 'ᴅ' => 'd',
        'е' | 'ε' | 'є' | 'ᴇ' => 'e',
        'ꜰ' => 'f',
        'ɡ' | 'ɢ' => 'g',
        'һ' | 'н' | 'ʜ' => 'h',
        'і' | 'ι' | 'ı' | 'ɩ' | 'ɪ' => 'i',
        'ј' | 'ᴊ' => 'j',
        'к' | 'κ' | 'ᴋ' => 'k',
        'ӏ' | 'ⅼ' | 'ʟ' | 'ǀ' => 'l',
        'м' | 'μ' | 'ᴍ' => 'm',
        'п' | 'η' | 'ɴ' => 'n',
        'о' | 'ο' | 'σ' | 'ᴏ' => 'o',
        'р' | 'ρ' | 'ᴘ' => 'p',
        'ԛ' | 'ꞯ' => 'q',
        'г' | 'ʀ' => 'r',
        'ѕ' | 'ꜱ' => 's',
        'т' | 'τ' | 'ᴛ' => 't',
        'υ' | 'ս' | 'ᴜ' => 'u',
        'ν' | 'ѵ' | 'ᴠ' => 'v',
        'ԝ' | 'ω' | 'ᴡ' => 'w',
        'х' | 'χ' => 'x',
        'у' | 'γ' | 'ʏ' => 'y',
        'ᴢ' => 'z',
        other => other,
    }
}

/// Reduce a name to the letters somebody sees at a glance. `i`, `l`, `1` and
/// friends share one shape. `symbols` also reads `|`, `!`, `@`... as letters.
fn skeleton(name: &str, symbols: bool) -> String {
    name.nfkd()
        .filter(|character| !is_combining_mark(*character) && !is_invisible(*character))
        .flat_map(char::to_lowercase)
        .map(foreign_lookalike)
        .map(|character| match character {
            'i' | '1' | 'ł' => 'l',
            '0' | 'ø' => 'o',
            '4' => 'a',
            '|' | '!' | '¡' | '/' | '\\' if symbols => 'l',
            '@' if symbols => 'a',
            '(' | '<' | '[' | '{' if symbols => 'c',
            other => other,
        })
        .filter(|character| character.is_alphanumeric())
        .collect()
}

/// Nobody may pass for the instance's own account, alone or with words around it.
fn resembles_assistant(name: &str) -> bool {
    let own = skeleton(crate::assistant::TITLE, false);
    skeleton(name, false).contains(&own) || skeleton(name, true).contains(&own)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(input: &str) -> &'static str {
        normalize(Some(input)).expect_err(input).code()
    }

    #[test]
    fn trims_collapses_and_clears() {
        assert_eq!(normalize(None).expect("null"), None);
        assert_eq!(normalize(Some(" \t\n ")).expect("blank"), None);
        assert_eq!(
            normalize(Some("  Jáchym \n\u{3000} Šolta ")).expect("name"),
            Some("Jáchym Šolta".to_owned())
        );
        // Emoji sequences and Persian joiners are ordinary text.
        for name in ["👩‍👩‍👧", "می‌خواهم", "日本", "O'Neil-Smith", "7"] {
            assert_eq!(normalize(Some(name)).expect(name).as_deref(), Some(name));
        }
    }

    #[test]
    fn counts_characters_not_bytes() {
        let longest = "ž".repeat(MAX_CHARS);
        assert_eq!(normalize(Some(&longest)).expect("40"), Some(longest));
        assert_eq!(code(&"ž".repeat(MAX_CHARS + 1)), "invalid_display_name");
    }

    #[test]
    fn rejects_unreadable_names() {
        for name in [
            "a\u{0}b",
            "a\u{1b}[31m",
            "a\u{7f}",
            "a\u{202e}b",
            "a\u{2066}b",
            "\u{200f}a",
            "\u{200b}",
            "\u{200b} \u{feff}",
            "\u{3164}",
            "\u{2800}\u{2800}",
            "\u{301}",
        ] {
            assert_eq!(code(name), "invalid_display_name", "{name:?}");
        }
    }

    #[test]
    fn reserves_everything_that_reads_as_clip_pal() {
        for name in [
            "Clip Pal",
            "clippal",
            "CLIP-PAL",
            "c.l.i.p p_a_l",
            "Čłíp Pál",
            "СӀір Раӏ",
            "Clιp Pαl",
            "C1ip Pa1",
            "CIip PaI",
            "Cl!p P@l",
            "C|ip Pa|",
            "Ｃｌｉｐ　Ｐａｌ",
            "𝐂𝐥𝐢𝐩 𝐏𝐚𝐥",
            "Clip\u{200b}Pal",
            "Clip Pal!",
            "🤖 Clip Pal ✓",
            "ᴄʟɪᴘ ᴘᴀʟ",
            "Clip Pal Support",
            "The real C1ip-Pa1 2",
        ] {
            assert_eq!(code(name), "reserved_display_name", "{name}");
        }
        for name in ["Clip", "Pal", "Clippy", "Philip Pal", "Paul Clip"] {
            assert!(normalize(Some(name)).is_ok(), "{name}");
        }
    }

    #[test]
    fn a_username_is_matched_by_look_not_by_accent() {
        for name in [
            "bob",
            "BOB",
            "Ｂｏｂ",
            "bоb",
            "b\u{200b}ob",
            "B0b",
            "bob.",
            "~ ʙᴏʙ ✓",
        ] {
            assert!(matches_username(name, "bob"), "{name:?}");
        }
        for name in ["Böb", "bob 2", "b-ob", "Bobby"] {
            assert!(!matches_username(name, "bob"), "{name:?}");
        }
        for name in ["Bill", "BiII", "b1ll", "bl11!"] {
            assert!(matches_username(name, "bill"), "{name}");
        }
        assert!(matches_username("___", "___"));
        assert!(!matches_username("!!!", "___"));
    }

    #[test]
    fn limits_stacked_accents() {
        for name in [
            "Trần Thế Huế",
            "a\u{301}\u{302}\u{303}",
            "กี่ ปุ่น",
            "น้ำผึ้ง",
            "क्षि",
            "स्त्रीं",
            "ဖြိုး",
            "မြို့",
            "ကျွန်ုပ်",
            "مُحَمَّدٌ",
            "Nguyễn Thị Ngọc",
        ] {
            assert!(normalize(Some(name)).is_ok(), "{name}");
        }
        for name in [
            "a\u{301}\u{302}\u{303}\u{304}",
            // One accent is already part of the letter.
            "á\u{302}\u{303}\u{304}",
            "a\u{301}\u{302}\u{200d}\u{303}\u{304}",
            // These have no combining class but pile up all the same.
            "ก็็็็็็",
        ] {
            assert_eq!(code(name), "invalid_display_name", "{name:?}");
        }
    }
}
