//! The ppipac visual system for the native client, with appearance modes.
//!
//! The shell's structure is ppipac's own: rules instead of floating cards, a
//! dark account spine, one signal colour. The **palette** can follow another
//! desktop client, because people move between apps all day and the desktop
//! should not be the odd one out. Mode ids mirror `apps/mobile/lib/appearance.ts`.
//!
//! Palette sources, read from the clients' own design values (no assets, logos,
//! wordmarks or code were copied):
//!
//! * `yord` — yordstudio.com's theme, ported token for token from
//!   `apps/mobile/lib/yord.ts` (`YORD_DARK`, `YORD_LIGHT` and the
//!   `yordPaletteColors` semantic mapping): black canvas `#000000`, dark cards
//!   `#100F11` on a `#212121` hairline, hot pink accent `#EC2555` (hover
//!   `#F04A72`), and a derived light palette with canvas `#F5F4F5` and accent
//!   `#D4174A`. Outgoing bubbles are the flat accent with the mobile
//!   `bubbleOutText`/`metaOut`/`linkOut` ink (black on dark accent, white on
//!   light accent). Fonts are the one exception: desktop still bundles
//!   Familjen Grotesk and Literata, so YORD changes the palette only; its
//!   Jost/Unbounded fonts are not bundled here.
//! * `ppipac` — the racing green / cream / brass palette from
//!   `apps/web/app/globals.css`, unchanged for dark and extended to light.
//! * `whatsapp` — WhatsApp Desktop is closed source (an Electron shell around
//!   `web.whatsapp.com`). Values are approximated from its documented live
//!   computed styles: dark wall `#0B141A` and list `#111B21`, light wall
//!   `#EFEAE2` and list `#F0F2F5`, brand `#00A884`, outgoing `#005C4B` (dark) /
//!   `#D9FDD3` (light), received `#202C33` (dark) / `#FFFFFF` (light),
//!   secondary text `#8696A0` / `#667781`. The build machine has no display, so
//!   they were not re-inspected live here.
//! * `beeper` — Beeper Desktop is closed source; the values come from
//!   `beeper/themes` `current-v4/variables.css`, the CSS-variable surface that
//!   community themes restyle (cloned and read on 2026-12-13): app `#161616`
//!   dark / `#FFFFFF` light, received bubble `gray-40` `#2E2E2E` / `#EDEDED`,
//!   system blue `#0A84FF` / `#007AFF`, text `#EDEDED` / `#171717`, border
//!   `#3E3E3E` / `#E2E2E2`, sidebar `#232323` / `#F3F3F3`. The brief's neutral
//!   `#1F1F1F` is used as the dark paper; the sent bubble is a translucent
//!   `#1B6FC0` so the shared ink stays readable.
//! * `instagram` — Instagram Desktop DMs are closed source; values are the
//!   brief's documented ones: paper `#FFFFFF` / `#000000`, bubbles `#EFEFEF` /
//!   `#262626`, accent `#3797F0`, secondary `#737373` / `#A8A8A8`. Outgoing
//!   bubbles use a translucent accent tint so the shared body text colour stays
//!   readable; the flat `#3797F0` is the fill for selection and controls.
//!
//! Switching a mode never needs a restart: widget styles read the active
//! palette on every render, and `App::view` is re-run after the message.

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

pub use ppipac_desktop_core::config::AppearanceMode;

use iced::widget::{button, container, scrollable, text_editor, text_input, toggler};
use iced::{Background, Border, Color, Shadow, Theme};

/* ------------------------------------------------------------------------- */
/* Palette                                                                   */
/* ------------------------------------------------------------------------- */

/// Every colour the shell needs. Widget code asks for a token, never for a raw
/// hex value, so a mode is one table entry rather than a sweep through 5k lines.
#[derive(Debug, Clone, Copy)]
pub struct Palette {
    pub paper: Color,
    pub paper_sunk: Color,
    pub paper_raised: Color,
    pub ink: Color,
    pub moss: Color,
    pub rule: Color,
    pub rule_strong: Color,
    pub edge: Color,
    /// Accent used as a fill, marker, focus ring or badge background.
    pub signal: Color,
    /// Accent as readable text on `paper` (light modes need a darker step).
    pub signal_text: Color,
    /// Text drawn on top of `signal`.
    pub signal_ink: Color,
    pub wash: Color,
    pub danger: Color,
    pub spine: Color,
    pub spine_ink: Color,
    pub spine_soft: Color,
    pub spine_signal: Color,
    /// A received (incoming) message surface.
    pub bubble_in: Color,
    /// A sent (outgoing) message surface. Translucent in `instagram` and
    /// `beeper` so the shared ink stays readable over the tint; YORD uses the
    /// flat accent fill with a per-bubble readable ink instead.
    pub bubble_out: Color,
    /// Body text drawn on `bubble_out`. Matches `ink` in the legacy modes;
    /// YORD uses black on its dark accent and white on its light accent.
    pub bubble_out_ink: Color,
    /// Muted/meta text drawn on `bubble_out`. Matches `moss` in the legacy
    /// modes; YORD uses its outgoing accent ink (mobile's `metaOut`).
    pub bubble_out_muted: Color,
    /// Accent/link text drawn on `bubble_out`. Matches `signal_text` in the
    /// legacy modes; YORD uses its outgoing accent ink (mobile's `linkOut`).
    pub bubble_out_link: Color,
    /// Hover plate for ghost controls on `bubble_out`. Legacy modes keep their
    /// `wash`; YORD uses `accentHover` so the outgoing ink stays readable.
    pub bubble_out_hover: Color,
    /// Pressed plate for ghost controls on `bubble_out`. Legacy modes keep
    /// their `rule_strong`; YORD uses a deeper accent hover shade.
    pub bubble_out_pressed: Color,
}

pub const RADIUS_CONTROL: u32 = 6;

/// The desktop bundle still ships Familjen Grotesk and Literata. YORD's Jost +
/// Unbounded assets are not bundled either, so YORD (like the other modes)
/// mirrors colours only; swapping fonts needs the matching TTF assets and is
/// left for the desktop font pass.
pub const FONT_UI: &str = "Familjen Grotesk";
pub const FONT_READING: &str = "Literata";

const fn rgba(r: u8, g: u8, b: u8, alpha: f32) -> Color {
    Color {
        r: r as f32 / 255.0,
        g: g as f32 / 255.0,
        b: b as f32 / 255.0,
        a: alpha,
    }
}

/// YORD dark, ported token for token from `YORD_DARK` /
/// `yordPaletteColors(YORD_DARK)` in `apps/mobile/lib/yord.ts`.
/// Outgoing bubble ink is black on `#EC2555` (4.96:1), matching mobile's
/// `onAccent`: white on the dark accent is only 4.2:1.
const YORD_DARK: Palette = Palette {
    paper: Color::from_rgb8(0x00, 0x00, 0x00),        // canvas
    paper_sunk: Color::from_rgb8(0x0B, 0x0B, 0x0B),   // fill
    paper_raised: Color::from_rgb8(0x10, 0x0F, 0x11), // surface
    ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),          // ink
    moss: Color::from_rgb8(0xA4, 0xA3, 0xA6),         // muted
    rule: Color::from_rgb8(0x21, 0x21, 0x21),         // line
    rule_strong: Color::from_rgb8(0x3A, 0x38, 0x3B),  // stroke
    edge: Color::from_rgb8(0x3A, 0x38, 0x3B),         // stroke
    signal: Color::from_rgb8(0xEC, 0x25, 0x55),       // accent
    // accentHover #f04a72 reads at 5.93:1 on paper; the fill stays #ec2555.
    signal_text: Color::from_rgb8(0xF0, 0x4A, 0x72),
    signal_ink: Color::from_rgb8(0x00, 0x00, 0x00), // onAccent
    wash: Color::from_rgb8(0x16, 0x14, 0x17),       // warnBg
    danger: Color::from_rgb8(0xFF, 0x6B, 0x81),     // bad
    spine: Color::from_rgb8(0x07, 0x07, 0x07),      // shell
    spine_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),  // shellStrong
    spine_soft: Color::from_rgb8(0xC0, 0xB9, 0xBB), // shellText
    // #f04a72 reads at 5.69:1 on shell #070707; flat #ec2555 is 4.76:1.
    spine_signal: Color::from_rgb8(0xF0, 0x4A, 0x72),
    bubble_in: Color::from_rgb8(0x10, 0x0F, 0x11), // surface
    bubble_out: Color::from_rgb8(0xEC, 0x25, 0x55), // accent
    bubble_out_ink: Color::from_rgb8(0x00, 0x00, 0x00), // onAccent / bubbleOutText
    bubble_out_muted: Color::from_rgb8(0x00, 0x00, 0x00), // metaOut = onAccent
    bubble_out_link: Color::from_rgb8(0x00, 0x00, 0x00), // linkOut = onAccent
    bubble_out_hover: Color::from_rgb8(0xF0, 0x4A, 0x72), // accentHover
    bubble_out_pressed: Color::from_rgb8(0xF5, 0x6B, 0x8D), // accentHover toward white
};

/// YORD light, ported from `YORD_LIGHT` / `yordPaletteColors(YORD_LIGHT)` in
/// `apps/mobile/lib/yord.ts`. Outgoing bubble ink is white on `#D4174A`
/// (5.22:1), matching mobile's `onAccent`.
const YORD_LIGHT: Palette = Palette {
    paper: Color::from_rgb8(0xF5, 0xF4, 0xF5),        // canvas
    paper_sunk: Color::from_rgb8(0xED, 0xED, 0xED),   // fill
    paper_raised: Color::from_rgb8(0xFF, 0xFF, 0xFF), // surface
    ink: Color::from_rgb8(0x16, 0x15, 0x19),          // ink
    moss: Color::from_rgb8(0x6B, 0x66, 0x69),         // muted
    rule: Color::from_rgb8(0xE3, 0xE1, 0xE2),         // line
    rule_strong: Color::from_rgb8(0xD6, 0xD3, 0xD5),  // stroke
    edge: Color::from_rgb8(0xD6, 0xD3, 0xD5),         // stroke
    signal: Color::from_rgb8(0xD4, 0x17, 0x4A),       // accent
    // The accent fill itself is only 4.46:1 on the fill/wash surface
    // `#EDEDED` (and 4.76:1 on paper), so readable accent text uses one
    // darker step: 5.18:1 on `#EDEDED`, 5.52:1 on paper, 6.06:1 on surface.
    signal_text: Color::from_rgb8(0xC2, 0x14, 0x3F),
    signal_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF), // onAccent
    wash: Color::from_rgb8(0xED, 0xED, 0xED),       // fill
    danger: Color::from_rgb8(0xB8, 0x19, 0x3F),     // bad
    spine: Color::from_rgb8(0x07, 0x07, 0x07),      // shell
    spine_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),  // shellStrong
    spine_soft: Color::from_rgb8(0xC0, 0xB9, 0xBB), // shellText
    // #f04a72 is 5.69:1 on the shared black shell; #d4174a is only 3.86:1.
    spine_signal: Color::from_rgb8(0xF0, 0x4A, 0x72),
    bubble_in: Color::from_rgb8(0xFF, 0xFF, 0xFF), // surface
    bubble_out: Color::from_rgb8(0xD4, 0x17, 0x4A), // accent
    bubble_out_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF), // onAccent / bubbleOutText
    bubble_out_muted: Color::from_rgb8(0xFF, 0xFF, 0xFF), // metaOut = onAccent
    bubble_out_link: Color::from_rgb8(0xFF, 0xFF, 0xFF), // linkOut = onAccent
    bubble_out_hover: Color::from_rgb8(0x97, 0x17, 0x38), // accentHover
    bubble_out_pressed: Color::from_rgb8(0x7A, 0x12, 0x30), // accentHover toward ink
};

const PPI_PAC_DARK: Palette = Palette {
    paper: Color::from_rgb8(0x13, 0x1F, 0x1A),
    paper_sunk: Color::from_rgb8(0x0F, 0x18, 0x13),
    paper_raised: Color::from_rgb8(0x1B, 0x2A, 0x23),
    ink: Color::from_rgb8(0xF2, 0xED, 0xE0),
    moss: Color::from_rgb8(0x9D, 0xAA, 0x9F),
    rule: rgba(242, 237, 224, 26.0 / 255.0),
    rule_strong: rgba(242, 237, 224, 51.0 / 255.0),
    edge: Color::from_rgb8(0x7D, 0x8F, 0x82),
    signal: Color::from_rgb8(0xD9, 0xA4, 0x41),
    signal_text: Color::from_rgb8(0xE5, 0xB4, 0x55),
    signal_ink: Color::from_rgb8(0x13, 0x1F, 0x1A),
    wash: Color::from_rgb8(0x22, 0x33, 0x2B),
    danger: Color::from_rgb8(0xE8, 0x89, 0x7D),
    spine: Color::from_rgb8(0x0B, 0x15, 0x11),
    spine_ink: Color::from_rgb8(0xF2, 0xED, 0xE0),
    spine_soft: Color::from_rgb8(0x9D, 0xAA, 0x9F),
    spine_signal: Color::from_rgb8(0xE5, 0xB4, 0x55),
    bubble_in: Color::from_rgb8(0x1B, 0x2A, 0x23),
    bubble_out: Color::from_rgb8(0x22, 0x33, 0x2B),
    bubble_out_ink: Color::from_rgb8(0xF2, 0xED, 0xE0),
    bubble_out_muted: Color::from_rgb8(0x9D, 0xAA, 0x9F),
    bubble_out_link: Color::from_rgb8(0xE5, 0xB4, 0x55),
    bubble_out_hover: Color::from_rgb8(0x22, 0x33, 0x2B),
    bubble_out_pressed: rgba(242, 237, 224, 51.0 / 255.0),
};

/// ppipac has no light client yet; this is the same cream paper as the web
/// showcase with the brass darkened to stay legible on it.
const PPI_PAC_LIGHT: Palette = Palette {
    paper: Color::from_rgb8(0xF7, 0xF2, 0xE6),
    paper_sunk: Color::from_rgb8(0xEF, 0xE8, 0xD8),
    paper_raised: Color::from_rgb8(0xFF, 0xFC, 0xF3),
    ink: Color::from_rgb8(0x16, 0x23, 0x1D),
    moss: Color::from_rgb8(0x55, 0x67, 0x5B),
    rule: rgba(22, 35, 29, 30.0 / 255.0),
    rule_strong: rgba(22, 35, 29, 61.0 / 255.0),
    edge: Color::from_rgb8(0x9F, 0xAE, 0xA2),
    signal: Color::from_rgb8(0x8A, 0x5E, 0x14),
    signal_text: Color::from_rgb8(0x7A, 0x53, 0x10),
    signal_ink: Color::from_rgb8(0xFF, 0xF9, 0xEC),
    wash: Color::from_rgb8(0xE8, 0xE1, 0xCF),
    danger: Color::from_rgb8(0xA6, 0x3E, 0x2D),
    spine: Color::from_rgb8(0x12, 0x21, 0x1A),
    spine_ink: Color::from_rgb8(0xF2, 0xED, 0xE0),
    spine_soft: Color::from_rgb8(0xA9, 0xB6, 0xA9),
    spine_signal: Color::from_rgb8(0xE5, 0xB4, 0x55),
    bubble_in: Color::from_rgb8(0xFF, 0xFC, 0xF3),
    bubble_out: Color::from_rgb8(0xE4, 0xDC, 0xC7),
    bubble_out_ink: Color::from_rgb8(0x16, 0x23, 0x1D),
    bubble_out_muted: Color::from_rgb8(0x55, 0x67, 0x5B),
    bubble_out_link: Color::from_rgb8(0x7A, 0x53, 0x10),
    bubble_out_hover: Color::from_rgb8(0xE8, 0xE1, 0xCF),
    bubble_out_pressed: rgba(22, 35, 29, 61.0 / 255.0),
};

const WHATSAPP_DARK: Palette = Palette {
    // Dark wall first, then the list/panel tone: the chat list is `paper_sunk`
    // and the conversation is `paper`, so these follow the mobile definitions
    // (`wallColor` #0B141A, `listColor` #111B21).
    paper: Color::from_rgb8(0x0B, 0x14, 0x1A),
    paper_sunk: Color::from_rgb8(0x11, 0x1B, 0x21),
    paper_raised: Color::from_rgb8(0x20, 0x2C, 0x33),
    ink: Color::from_rgb8(0xE9, 0xED, 0xEF),
    moss: Color::from_rgb8(0x86, 0x96, 0xA0),
    rule: rgba(233, 237, 239, 26.0 / 255.0),
    rule_strong: rgba(233, 237, 239, 51.0 / 255.0),
    edge: Color::from_rgb8(0x3B, 0x4A, 0x54),
    signal: Color::from_rgb8(0x00, 0xA8, 0x84),
    signal_text: Color::from_rgb8(0x00, 0xC2, 0x98),
    signal_ink: Color::from_rgb8(0x06, 0x2B, 0x23),
    wash: Color::from_rgb8(0x2A, 0x39, 0x42),
    danger: Color::from_rgb8(0xF1, 0x5C, 0x6D),
    spine: Color::from_rgb8(0x20, 0x2C, 0x33),
    spine_ink: Color::from_rgb8(0xE9, 0xED, 0xEF),
    spine_soft: Color::from_rgb8(0x86, 0x96, 0xA0),
    spine_signal: Color::from_rgb8(0x00, 0xA8, 0x84),
    bubble_in: Color::from_rgb8(0x20, 0x2C, 0x33),
    bubble_out: Color::from_rgb8(0x00, 0x5C, 0x4B),
    bubble_out_ink: Color::from_rgb8(0xE9, 0xED, 0xEF),
    bubble_out_muted: Color::from_rgb8(0x86, 0x96, 0xA0),
    bubble_out_link: Color::from_rgb8(0x00, 0xC2, 0x98),
    bubble_out_hover: Color::from_rgb8(0x2A, 0x39, 0x42),
    bubble_out_pressed: rgba(233, 237, 239, 51.0 / 255.0),
};

const WHATSAPP_LIGHT: Palette = Palette {
    // Wall #EFEAE2, list #F0F2F5 — the same split as the dark variant.
    paper: Color::from_rgb8(0xEF, 0xEA, 0xE2),
    paper_sunk: Color::from_rgb8(0xF0, 0xF2, 0xF5),
    paper_raised: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    ink: Color::from_rgb8(0x11, 0x1B, 0x21),
    // #667781 is the live value; the measured secondary is one step darker so
    // small secondary text stays above AA on the beige wall.
    moss: Color::from_rgb8(0x56, 0x68, 0x71),
    rule: rgba(17, 27, 33, 26.0 / 255.0),
    rule_strong: rgba(17, 27, 33, 46.0 / 255.0),
    edge: Color::from_rgb8(0xD1, 0xD7, 0xDB),
    signal: Color::from_rgb8(0x00, 0xA8, 0x84),
    signal_text: Color::from_rgb8(0x00, 0x70, 0x63),
    signal_ink: Color::from_rgb8(0x06, 0x2B, 0x23),
    wash: Color::from_rgb8(0xD9, 0xF2, 0xEC),
    danger: Color::from_rgb8(0xC6, 0x28, 0x28),
    spine: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    spine_ink: Color::from_rgb8(0x11, 0x1B, 0x21),
    spine_soft: Color::from_rgb8(0x56, 0x68, 0x71),
    spine_signal: Color::from_rgb8(0x00, 0x70, 0x63),
    bubble_in: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    bubble_out: Color::from_rgb8(0xD9, 0xFD, 0xD3),
    bubble_out_ink: Color::from_rgb8(0x11, 0x1B, 0x21),
    bubble_out_muted: Color::from_rgb8(0x56, 0x68, 0x71),
    bubble_out_link: Color::from_rgb8(0x00, 0x70, 0x63),
    bubble_out_hover: Color::from_rgb8(0xD9, 0xF2, 0xEC),
    bubble_out_pressed: rgba(17, 27, 33, 46.0 / 255.0),
};

const BEEPER_DARK: Palette = Palette {
    paper: Color::from_rgb8(0x1F, 0x1F, 0x1F),
    paper_sunk: Color::from_rgb8(0x16, 0x16, 0x16),
    paper_raised: Color::from_rgb8(0x23, 0x23, 0x23),
    ink: Color::from_rgb8(0xED, 0xED, 0xED),
    moss: Color::from_rgb8(0xAD, 0xAD, 0xAD),
    rule: rgba(255, 255, 255, 26.0 / 255.0),
    rule_strong: rgba(255, 255, 255, 41.0 / 255.0),
    edge: Color::from_rgb8(0x3E, 0x3E, 0x3E),
    signal: Color::from_rgb8(0x0A, 0x84, 0xFF),
    signal_text: Color::from_rgb8(0x4C, 0xA2, 0xFF),
    signal_ink: Color::from_rgb8(0x08, 0x13, 0x1F),
    wash: Color::from_rgb8(0x2A, 0x2A, 0x2A),
    danger: Color::from_rgb8(0xFF, 0x6B, 0x60),
    spine: Color::from_rgb8(0x16, 0x16, 0x16),
    spine_ink: Color::from_rgb8(0xED, 0xED, 0xED),
    spine_soft: Color::from_rgb8(0xAD, 0xAD, 0xAD),
    spine_signal: Color::from_rgb8(0x4C, 0xA2, 0xFF),
    bubble_in: Color::from_rgb8(0x2E, 0x2E, 0x2E),
    // Beeper's sent bubble is the blue reply; a tint keeps the shared ink
    // readable (the flat #1B6FC0 needs white text, which the shell does not
    // switch per bubble).
    bubble_out: rgba(0x1B, 0x6F, 0xC0, 0.45),
    bubble_out_ink: Color::from_rgb8(0xED, 0xED, 0xED),
    bubble_out_muted: Color::from_rgb8(0xAD, 0xAD, 0xAD),
    bubble_out_link: Color::from_rgb8(0x4C, 0xA2, 0xFF),
    bubble_out_hover: Color::from_rgb8(0x2A, 0x2A, 0x2A),
    bubble_out_pressed: rgba(255, 255, 255, 41.0 / 255.0),
};

const BEEPER_LIGHT: Palette = Palette {
    paper: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    paper_sunk: Color::from_rgb8(0xF8, 0xF8, 0xF8),
    paper_raised: Color::from_rgb8(0xF3, 0xF3, 0xF3),
    ink: Color::from_rgb8(0x17, 0x17, 0x17),
    moss: Color::from_rgb8(0x59, 0x59, 0x59),
    rule: rgba(0, 0, 0, 31.0 / 255.0),
    rule_strong: rgba(0, 0, 0, 46.0 / 255.0),
    edge: Color::from_rgb8(0xC7, 0xC7, 0xC7),
    signal: Color::from_rgb8(0x00, 0x7A, 0xFF),
    signal_text: Color::from_rgb8(0x00, 0x62, 0xCC),
    signal_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    wash: Color::from_rgb8(0xED, 0xED, 0xED),
    danger: Color::from_rgb8(0xD9, 0x30, 0x25),
    spine: Color::from_rgb8(0xF3, 0xF3, 0xF3),
    spine_ink: Color::from_rgb8(0x17, 0x17, 0x17),
    spine_soft: Color::from_rgb8(0x59, 0x59, 0x59),
    spine_signal: Color::from_rgb8(0x00, 0x7A, 0xFF),
    bubble_in: Color::from_rgb8(0xED, 0xED, 0xED),
    bubble_out: Color::from_rgb8(0xE4, 0xE4, 0xE4),
    bubble_out_ink: Color::from_rgb8(0x17, 0x17, 0x17),
    bubble_out_muted: Color::from_rgb8(0x59, 0x59, 0x59),
    bubble_out_link: Color::from_rgb8(0x00, 0x62, 0xCC),
    bubble_out_hover: Color::from_rgb8(0xED, 0xED, 0xED),
    bubble_out_pressed: rgba(0, 0, 0, 46.0 / 255.0),
};

const INSTAGRAM_DARK: Palette = Palette {
    paper: Color::from_rgb8(0x00, 0x00, 0x00),
    paper_sunk: Color::from_rgb8(0x0A, 0x0A, 0x0A),
    paper_raised: Color::from_rgb8(0x1C, 0x1C, 0x1C),
    ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    moss: Color::from_rgb8(0xA8, 0xA8, 0xA8),
    rule: Color::from_rgb8(0x26, 0x26, 0x26),
    rule_strong: Color::from_rgb8(0x36, 0x36, 0x36),
    edge: Color::from_rgb8(0x36, 0x36, 0x36),
    signal: Color::from_rgb8(0x37, 0x97, 0xF0),
    signal_text: Color::from_rgb8(0x5A, 0xA9, 0xF5),
    signal_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    wash: Color::from_rgb8(0x1C, 0x1C, 0x1C),
    danger: Color::from_rgb8(0xED, 0x49, 0x56),
    spine: Color::from_rgb8(0x00, 0x00, 0x00),
    spine_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    spine_soft: Color::from_rgb8(0xA8, 0xA8, 0xA8),
    spine_signal: Color::from_rgb8(0x37, 0x97, 0xF0),
    bubble_in: Color::from_rgb8(0x26, 0x26, 0x26),
    // A tint of #3797F0: flat blue would force white bubble text, and the body
    // text colour is shared across the shell.
    bubble_out: rgba(0x37, 0x97, 0xF0, 0.30),
    bubble_out_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    bubble_out_muted: Color::from_rgb8(0xA8, 0xA8, 0xA8),
    bubble_out_link: Color::from_rgb8(0x5A, 0xA9, 0xF5),
    bubble_out_hover: Color::from_rgb8(0x1C, 0x1C, 0x1C),
    bubble_out_pressed: Color::from_rgb8(0x36, 0x36, 0x36),
};

const INSTAGRAM_LIGHT: Palette = Palette {
    paper: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    paper_sunk: Color::from_rgb8(0xFA, 0xFA, 0xFA),
    paper_raised: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    ink: Color::from_rgb8(0x26, 0x26, 0x26),
    moss: Color::from_rgb8(0x73, 0x73, 0x73),
    rule: Color::from_rgb8(0xDB, 0xDB, 0xDB),
    rule_strong: Color::from_rgb8(0xC7, 0xC7, 0xC7),
    edge: Color::from_rgb8(0xDB, 0xDB, 0xDB),
    signal: Color::from_rgb8(0x37, 0x97, 0xF0),
    // One step darker than #1B6FC0 so accent text also clears AA on `wash`
    // (#EFEFEF, 4.76:1) as well as paper (#FFFFFF, 5.47:1).
    signal_text: Color::from_rgb8(0x1A, 0x6B, 0xB8),
    signal_ink: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    wash: Color::from_rgb8(0xEF, 0xEF, 0xEF),
    danger: Color::from_rgb8(0xC6, 0x28, 0x28),
    spine: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    spine_ink: Color::from_rgb8(0x26, 0x26, 0x26),
    spine_soft: Color::from_rgb8(0x73, 0x73, 0x73),
    spine_signal: Color::from_rgb8(0x1B, 0x6F, 0xC0),
    bubble_in: Color::from_rgb8(0xEF, 0xEF, 0xEF),
    bubble_out: rgba(0x37, 0x97, 0xF0, 0.18),
    bubble_out_ink: Color::from_rgb8(0x26, 0x26, 0x26),
    bubble_out_muted: Color::from_rgb8(0x73, 0x73, 0x73),
    bubble_out_link: Color::from_rgb8(0x1B, 0x6F, 0xC0),
    bubble_out_hover: Color::from_rgb8(0xEF, 0xEF, 0xEF),
    bubble_out_pressed: Color::from_rgb8(0xC7, 0xC7, 0xC7),
};

/* ------------------------------------------------------------------------- */
/* Active appearance                                                         */
/* ------------------------------------------------------------------------- */

// Index 4 is Yord, the default look (see `set_appearance`).
static ACTIVE_MODE: AtomicU8 = AtomicU8::new(4);
static ACTIVE_DARK: AtomicBool = AtomicBool::new(true);

/// Select the palette for the next render. Cheap and lock-free; safe to call
/// from `update` while widget styles are being built.
pub fn set_appearance(mode: AppearanceMode, dark: bool) {
    let index = match mode {
        AppearanceMode::Ppipac => 0,
        AppearanceMode::WhatsApp => 1,
        AppearanceMode::Beeper => 2,
        AppearanceMode::Instagram => 3,
        AppearanceMode::Yord => 4,
    };
    ACTIVE_MODE.store(index, Ordering::Relaxed);
    ACTIVE_DARK.store(dark, Ordering::Relaxed);
}

#[must_use]
pub fn active_mode() -> AppearanceMode {
    match ACTIVE_MODE.load(Ordering::Relaxed) {
        0 => AppearanceMode::Ppipac,
        1 => AppearanceMode::WhatsApp,
        2 => AppearanceMode::Beeper,
        3 => AppearanceMode::Instagram,
        _ => AppearanceMode::Yord,
    }
}

#[must_use]
pub fn is_dark() -> bool {
    ACTIVE_DARK.load(Ordering::Relaxed)
}

#[must_use]
pub fn palette() -> &'static Palette {
    palette_for(active_mode(), is_dark())
}

/// Resolve a palette without touching the active one — used by the appearance
/// picker to preview a mode before it is selected.
#[must_use]
pub fn palette_for(mode: AppearanceMode, dark: bool) -> &'static Palette {
    match (mode, dark) {
        (AppearanceMode::Yord, true) => &YORD_DARK,
        (AppearanceMode::Yord, false) => &YORD_LIGHT,
        (AppearanceMode::Ppipac, true) => &PPI_PAC_DARK,
        (AppearanceMode::Ppipac, false) => &PPI_PAC_LIGHT,
        (AppearanceMode::WhatsApp, true) => &WHATSAPP_DARK,
        (AppearanceMode::WhatsApp, false) => &WHATSAPP_LIGHT,
        (AppearanceMode::Beeper, true) => &BEEPER_DARK,
        (AppearanceMode::Beeper, false) => &BEEPER_LIGHT,
        (AppearanceMode::Instagram, true) => &INSTAGRAM_DARK,
        (AppearanceMode::Instagram, false) => &INSTAGRAM_LIGHT,
    }
}

#[must_use]
pub fn mode_label(mode: AppearanceMode) -> &'static str {
    match mode {
        AppearanceMode::Yord => "YORD",
        AppearanceMode::Ppipac => "ppipac",
        AppearanceMode::WhatsApp => "WhatsApp",
        AppearanceMode::Beeper => "Beeper",
        AppearanceMode::Instagram => "Instagram",
    }
}

/// One line per mode, worded exactly like `APPEARANCES[].note` in
/// `apps/mobile/lib/appearance.ts` so both clients describe a mode the same way.
#[must_use]
pub fn mode_note(mode: AppearanceMode) -> &'static str {
    match mode {
        AppearanceMode::Yord => "Black studio canvas, dark cards, hot pink accent — the YORD look",
        AppearanceMode::Ppipac => {
            "Your palette: warm ground, one signal colour, stacked timestamps"
        }
        AppearanceMode::WhatsApp => {
            "Dark wall, green replies, tight 7.5 pt bubbles — the WhatsApp look"
        }
        AppearanceMode::Beeper => "Near-black ground, grey bubbles, blue replies — the Beeper look",
        AppearanceMode::Instagram => {
            "Black wall, grey bubbles, blue replies, pill shapes — the DM look"
        }
    }
}

pub fn paper_color() -> Color {
    palette().paper
}

pub fn sunk_color() -> Color {
    palette().paper_sunk
}

pub fn raised_color() -> Color {
    palette().paper_raised
}

pub fn ink() -> Color {
    palette().ink
}

pub fn moss() -> Color {
    palette().moss
}

pub fn rule() -> Color {
    palette().rule
}

pub fn rule_strong() -> Color {
    palette().rule_strong
}

pub fn edge() -> Color {
    palette().edge
}

pub fn signal() -> Color {
    palette().signal
}

pub fn signal_text() -> Color {
    palette().signal_text
}

pub fn signal_ink() -> Color {
    palette().signal_ink
}

pub fn wash() -> Color {
    palette().wash
}

pub fn danger_color() -> Color {
    palette().danger
}

pub fn spine_bg() -> Color {
    palette().spine
}

pub fn spine_ink() -> Color {
    palette().spine_ink
}

pub fn spine_soft() -> Color {
    palette().spine_soft
}

pub fn spine_signal() -> Color {
    palette().spine_signal
}

pub fn bubble_in() -> Color {
    palette().bubble_in
}

pub fn bubble_out() -> Color {
    palette().bubble_out
}

pub fn bubble_out_ink() -> Color {
    palette().bubble_out_ink
}

pub fn bubble_out_muted() -> Color {
    palette().bubble_out_muted
}

pub fn bubble_out_link() -> Color {
    palette().bubble_out_link
}

pub fn bubble_out_hover() -> Color {
    palette().bubble_out_hover
}

pub fn bubble_out_pressed() -> Color {
    palette().bubble_out_pressed
}

#[must_use]
pub fn blend(from: Color, to: Color, t: f32) -> Color {
    let t = t.clamp(0.0, 1.0);
    Color {
        r: from.r + (to.r - from.r) * t,
        g: from.g + (to.g - from.g) * t,
        b: from.b + (to.b - from.b) * t,
        a: from.a + (to.a - from.a) * t,
    }
}

#[must_use]
pub fn with_alpha(color: Color, alpha: f32) -> Color {
    Color {
        a: color.a * alpha.clamp(0.0, 1.0),
        ..color
    }
}

/// WCAG relative luminance of an sRGB colour, ignoring alpha.
#[must_use]
pub fn relative_luminance(color: Color) -> f32 {
    fn channel(value: f32) -> f32 {
        if value <= 0.040_45 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    }
    0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

/// WCAG contrast ratio between two colours, ignoring alpha.
#[must_use]
pub fn contrast_ratio(a: Color, b: Color) -> f32 {
    let (a, b) = (relative_luminance(a), relative_luminance(b));
    let (hi, lo) = if a > b { (a, b) } else { (b, a) };
    (hi + 0.05) / (lo + 0.05)
}

/// Custom theme. Widget styles below override everything visual; the palette
/// keeps default text/selection coherent where a style is not supplied.
#[must_use]
pub fn theme() -> Theme {
    let mode = active_mode();
    let variant = if is_dark() { "dark" } else { "light" };
    let palette = palette();
    Theme::custom(
        format!("ppipac {} · {variant}", mode_label(mode)),
        iced::theme::Palette {
            background: palette.paper,
            text: palette.ink,
            primary: palette.signal,
            success: palette.signal,
            warning: palette.signal,
            danger: palette.danger,
        },
    )
}

/* ------------------------------------------------------------------------- */
/* Containers                                                                */
/* ------------------------------------------------------------------------- */

fn surface(background: Color) -> container::Style {
    container::Style {
        background: Some(Background::Color(background)),
        text_color: Some(ink()),
        ..container::Style::default()
    }
}

pub fn paper(_theme: &Theme) -> container::Style {
    surface(paper_color())
}

pub fn paper_raised(_theme: &Theme) -> container::Style {
    surface(raised_color())
}

pub fn sunk(_theme: &Theme) -> container::Style {
    surface(sunk_color())
}

pub fn spine(_theme: &Theme) -> container::Style {
    container::Style {
        background: Some(Background::Color(spine_bg())),
        text_color: Some(spine_ink()),
        ..container::Style::default()
    }
}

/// Hover hints: an ink plate with paper text, matching the chips' radius.
#[allow(dead_code)]
pub fn tooltip(_theme: &Theme) -> container::Style {
    container::Style {
        background: Some(Background::Color(ink())),
        text_color: Some(paper_color()),
        border: Border::default().rounded(RADIUS_CONTROL),
        shadow: Shadow {
            color: Color {
                a: 0.16,
                ..Color::BLACK
            },
            offset: iced::Vector::new(0.0, 2.0),
            blur_radius: 8.0,
        },
        ..container::Style::default()
    }
}

/* ------------------------------------------------------------------------- */
/* Buttons                                                                   */
/* ------------------------------------------------------------------------- */

fn button_surface(background: Option<Color>, text_color: Color, border: Border) -> button::Style {
    button::Style {
        background: background.map(Background::Color),
        text_color,
        border,
        shadow: Shadow::default(),
        snap: true,
    }
}

pub fn ghost(_theme: &Theme, status: button::Status) -> button::Style {
    match status {
        button::Status::Hovered => button_surface(Some(wash()), ink(), Border::default()),
        button::Status::Pressed => button_surface(Some(rule_strong()), ink(), Border::default()),
        button::Status::Disabled => {
            button_surface(None, with_alpha(moss(), 0.6), Border::default())
        }
        button::Status::Active => button_surface(None, ink(), Border::default()),
    }
}

/// Ghost controls drawn on an outgoing bubble, whose explicit label ink is
/// `bubble_out_ink`/`bubble_out_muted` rather than the shell `ink`.
pub fn ghost_on_bubble(_theme: &Theme, status: button::Status) -> button::Style {
    match status {
        button::Status::Hovered => button_surface(
            Some(bubble_out_hover()),
            bubble_out_ink(),
            Border::default(),
        ),
        button::Status::Pressed => button_surface(
            Some(bubble_out_pressed()),
            bubble_out_ink(),
            Border::default(),
        ),
        button::Status::Disabled => {
            button_surface(None, with_alpha(bubble_out_muted(), 0.6), Border::default())
        }
        button::Status::Active => button_surface(None, bubble_out_ink(), Border::default()),
    }
}

pub fn ghost_on_spine(_theme: &Theme, status: button::Status) -> button::Style {
    let border = Border::default();
    let hover = with_alpha(spine_ink(), 0.10);
    let pressed = with_alpha(spine_ink(), 0.18);
    match status {
        button::Status::Hovered => button_surface(Some(hover), spine_ink(), border),
        button::Status::Pressed => button_surface(Some(pressed), spine_ink(), border),
        button::Status::Disabled => button_surface(None, with_alpha(spine_soft(), 0.5), border),
        button::Status::Active => button_surface(None, spine_ink(), border),
    }
}

pub fn primary(_theme: &Theme, status: button::Status) -> button::Style {
    let background = match status {
        button::Status::Hovered => Some(blend(signal(), ink(), 0.16)),
        button::Status::Pressed => Some(blend(signal(), ink(), 0.28)),
        button::Status::Disabled => Some(with_alpha(signal(), 0.4)),
        button::Status::Active => Some(signal()),
    };
    button_surface(
        background,
        signal_ink(),
        Border::default().rounded(RADIUS_CONTROL),
    )
}

pub fn secondary(_theme: &Theme, status: button::Status) -> button::Style {
    let border = Border::default()
        .color(edge())
        .width(1)
        .rounded(RADIUS_CONTROL);
    match status {
        button::Status::Hovered => button_surface(Some(wash()), ink(), border),
        button::Status::Pressed => button_surface(Some(rule_strong()), ink(), border),
        button::Status::Disabled => {
            button_surface(None, with_alpha(moss(), 0.5), border.color(rule()))
        }
        button::Status::Active => button_surface(None, ink(), border),
    }
}

pub fn danger(_theme: &Theme, status: button::Status) -> button::Style {
    let danger = self::danger_color();
    match status {
        button::Status::Hovered => button_surface(
            Some(blend(danger, ink(), 0.18)),
            paper_color(),
            Border::default(),
        ),
        button::Status::Pressed => button_surface(
            Some(blend(danger, ink(), 0.30)),
            paper_color(),
            Border::default(),
        ),
        button::Status::Disabled => button_surface(
            Some(with_alpha(danger, 0.4)),
            paper_color(),
            Border::default(),
        ),
        button::Status::Active => button_surface(Some(danger), paper_color(), Border::default()),
    }
}

pub fn danger_outline(_theme: &Theme, status: button::Status) -> button::Style {
    let danger = self::danger_color();
    let border = Border::default()
        .color(danger)
        .width(1)
        .rounded(RADIUS_CONTROL);
    match status {
        button::Status::Hovered => button_surface(Some(with_alpha(danger, 0.12)), danger, border),
        button::Status::Pressed => button_surface(Some(with_alpha(danger, 0.22)), danger, border),
        button::Status::Disabled => button_surface(None, with_alpha(danger, 0.5), border),
        button::Status::Active => button_surface(None, danger, border),
    }
}

/// A chat-list row: no card, only a hover wash and a left signal rule for the
/// selected conversation.
pub fn chat_row(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let hovered = matches!(status, button::Status::Hovered | button::Status::Pressed);
        button::Style {
            background: if selected {
                Some(Background::Color(wash()))
            } else if hovered {
                Some(Background::Color(with_alpha(ink(), 0.06)))
            } else {
                None
            },
            text_color: ink(),
            border: Border::default(),
            shadow: Shadow::default(),
            snap: true,
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Inputs                                                                    */
/* ------------------------------------------------------------------------- */

pub fn field(_theme: &Theme, status: text_input::Status) -> text_input::Style {
    let border = match status {
        text_input::Status::Focused { .. } => Border::default()
            .color(signal())
            .width(1)
            .rounded(RADIUS_CONTROL),
        text_input::Status::Hovered => Border::default()
            .color(edge())
            .width(1)
            .rounded(RADIUS_CONTROL),
        text_input::Status::Disabled => Border::default()
            .color(rule())
            .width(1)
            .rounded(RADIUS_CONTROL),
        text_input::Status::Active => Border::default()
            .color(edge())
            .width(1)
            .rounded(RADIUS_CONTROL),
    };
    text_input::Style {
        background: Background::Color(raised_color()),
        border,
        icon: moss(),
        placeholder: moss(),
        value: ink(),
        selection: with_alpha(signal(), 0.25),
    }
}

pub fn editor(_theme: &Theme, status: text_editor::Status) -> text_editor::Style {
    let border = match status {
        text_editor::Status::Focused { .. } => Border::default()
            .color(signal())
            .width(1)
            .rounded(RADIUS_CONTROL),
        text_editor::Status::Hovered => Border::default()
            .color(edge())
            .width(1)
            .rounded(RADIUS_CONTROL),
        text_editor::Status::Disabled => Border::default()
            .color(rule())
            .width(1)
            .rounded(RADIUS_CONTROL),
        text_editor::Status::Active => Border::default()
            .color(rule())
            .width(1)
            .rounded(RADIUS_CONTROL),
    };
    text_editor::Style {
        background: Background::Color(raised_color()),
        border,
        placeholder: moss(),
        value: ink(),
        selection: with_alpha(signal(), 0.25),
    }
}

pub fn search(_theme: &Theme, status: text_input::Status) -> text_input::Style {
    let mut style = field(_theme, status);
    style.background = Background::Color(paper_color());
    style
}

pub fn toggler_style(_theme: &Theme, status: toggler::Status) -> toggler::Style {
    let active = matches!(
        status,
        toggler::Status::Active { is_toggled: true }
            | toggler::Status::Hovered { is_toggled: true }
    );
    toggler::Style {
        background: Background::Color(if active { signal() } else { rule() }),
        background_border_width: 1.0,
        background_border_color: if active { signal() } else { edge() },
        foreground: Background::Color(if active { signal_ink() } else { paper_color() }),
        foreground_border_width: 0.0,
        foreground_border_color: paper_color(),
        text_color: Some(ink()),
        border_radius: Some((RADIUS_CONTROL as f32).into()),
        padding_ratio: 0.12,
    }
}

/* ------------------------------------------------------------------------- */
/* Scrollbars                                                                */
/* ------------------------------------------------------------------------- */

pub fn scrollable_style(_theme: &Theme, status: scrollable::Status) -> scrollable::Style {
    let hovered = matches!(
        status,
        scrollable::Status::Hovered { .. } | scrollable::Status::Dragged { .. }
    );
    let rail = scrollable::Rail {
        background: None,
        border: Border::default(),
        scroller: scrollable::Scroller {
            background: Background::Color(if hovered { moss() } else { rule_strong() }),
            border: Border::default().rounded(8),
        },
    };
    scrollable::Style {
        container: container::Style::default(),
        vertical_rail: rail,
        horizontal_rail: rail,
        gap: None,
        auto_scroll: scrollable::AutoScroll {
            background: Background::Color(with_alpha(paper_color(), 0.92)),
            border: Border::default().color(rule()).width(1).rounded(u32::MAX),
            shadow: Shadow::default(),
            icon: moss(),
        },
    }
}

/* ------------------------------------------------------------------------- */
/* Rules, progress, and choices                                              */
/* ------------------------------------------------------------------------- */

pub fn rule_line(_theme: &Theme) -> iced::widget::rule::Style {
    iced::widget::rule::Style {
        color: rule(),
        radius: 0.0.into(),
        fill_mode: iced::widget::rule::FillMode::Full,
        snap: true,
    }
}

pub fn progress(_theme: &Theme) -> iced::widget::progress_bar::Style {
    iced::widget::progress_bar::Style {
        background: Background::Color(rule()),
        bar: Background::Color(signal()),
        border: Border::default().rounded(RADIUS_CONTROL),
    }
}

/// Poll option row: compact card on the bubble, selected keeps a neutral
/// highlight so the accent tick and square/round shape carry the selection.
pub fn poll_option(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let hovered = matches!(status, button::Status::Hovered | button::Status::Pressed);
        button::Style {
            background: if selected {
                Some(Background::Color(rule()))
            } else if hovered {
                Some(Background::Color(wash()))
            } else {
                None
            },
            text_color: ink(),
            border: Border::default().rounded(RADIUS_CONTROL),
            shadow: Shadow::default(),
            snap: true,
        }
    }
}

pub fn choice(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let hovered = matches!(status, button::Status::Hovered | button::Status::Pressed);
        button::Style {
            background: Some(Background::Color(if selected {
                wash()
            } else if hovered {
                raised_color()
            } else {
                paper_color()
            })),
            text_color: ink(),
            border: Border::default()
                .color(if selected { signal() } else { edge() })
                .width(1)
                .rounded(RADIUS_CONTROL),
            shadow: Shadow::default(),
            snap: true,
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;

    fn luminance(color: Color) -> f32 {
        fn channel(value: f32) -> f32 {
            if value <= 0.040_45 {
                value / 12.92
            } else {
                ((value + 0.055) / 1.055).powf(2.4)
            }
        }
        0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
    }

    /// WCAG contrast, ignoring alpha (callers composite tinted colours first).
    fn contrast(a: Color, b: Color) -> f32 {
        let (a, b) = (luminance(a), luminance(b));
        let (hi, lo) = if a > b { (a, b) } else { (b, a) };
        (hi + 0.05) / (lo + 0.05)
    }

    /// Source-over compositing for translucent bubble tints (Instagram's
    /// outgoing bubble is a tint of #3797F0 rather than a flat fill).
    fn over(foreground: Color, background: Color) -> Color {
        let a = foreground.a;
        Color {
            r: foreground.r * a + background.r * (1.0 - a),
            g: foreground.g * a + background.g * (1.0 - a),
            b: foreground.b * a + background.b * (1.0 - a),
            a: 1.0,
        }
    }

    fn all_palettes() -> Vec<(&'static str, Palette)> {
        vec![
            ("yord dark", YORD_DARK),
            ("yord light", YORD_LIGHT),
            ("ppipac dark", PPI_PAC_DARK),
            ("ppipac light", PPI_PAC_LIGHT),
            ("whatsapp dark", WHATSAPP_DARK),
            ("whatsapp light", WHATSAPP_LIGHT),
            ("beeper dark", BEEPER_DARK),
            ("beeper light", BEEPER_LIGHT),
            ("instagram dark", INSTAGRAM_DARK),
            ("instagram light", INSTAGRAM_LIGHT),
        ]
    }

    #[test]
    fn text_is_readable_in_every_mode() {
        // AA for body text (4.5:1). This is the white-on-white guard: a palette
        // whose paper and ink are both near-white cannot pass.
        for (name, palette) in all_palettes() {
            for (pair, a, b) in [
                ("paper/ink", palette.paper, palette.ink),
                ("paper/moss", palette.paper, palette.moss),
                ("spine/spine_ink", palette.spine, palette.spine_ink),
                ("spine/spine_soft", palette.spine, palette.spine_soft),
                ("paper/signal_text", palette.paper, palette.signal_text),
                (
                    "paper_sunk/signal_text",
                    palette.paper_sunk,
                    palette.signal_text,
                ),
                (
                    "paper_raised/signal_text",
                    palette.paper_raised,
                    palette.signal_text,
                ),
                ("wash/signal_text", palette.wash, palette.signal_text),
                (
                    "bubble_in/ink",
                    over(palette.bubble_in, palette.paper),
                    palette.ink,
                ),
                (
                    "bubble_out/bubble_out_ink",
                    over(palette.bubble_out, palette.paper),
                    palette.bubble_out_ink,
                ),
            ] {
                let ratio = contrast(a, b);
                assert!(
                    ratio >= 4.5,
                    "{name}: {pair} is {ratio:.2} : 1, below AA 4.5"
                );
            }
        }
    }

    #[test]
    fn accent_fills_keep_their_label_readable() {
        // Text on a filled control: AA large (3:1) is the floor here because
        // Beeper and Instagram use white on their brand blue, as their clients
        // do. WhatsApp's teal gets a dark label instead (~5.2:1).
        for (name, palette) in all_palettes() {
            let ratio = contrast(palette.signal, palette.signal_ink);
            assert!(ratio >= 3.0, "{name}: signal/signal_ink is {ratio:.2} : 1");
        }
    }

    #[test]
    fn modes_are_visibly_distinct() {
        // Light papers can legitimately both be white (Beeper and Instagram);
        // the accent and bubbles are what tell the modes apart there.
        let palettes = all_palettes();
        for (index, (name, palette)) in palettes.iter().enumerate() {
            for (other_name, other) in palettes.iter().skip(index + 1) {
                let same_paper = (palette.paper.r, palette.paper.g, palette.paper.b)
                    == (other.paper.r, other.paper.g, other.paper.b);
                let same_signal = (palette.signal.r, palette.signal.g, palette.signal.b)
                    == (other.signal.r, other.signal.g, other.signal.b);
                let same_bubble = (
                    palette.bubble_out.r,
                    palette.bubble_out.g,
                    palette.bubble_out.b,
                ) == (other.bubble_out.r, other.bubble_out.g, other.bubble_out.b);
                assert!(
                    !(same_paper && same_signal && same_bubble),
                    "{name} and {other_name} resolve to the same palette"
                );
            }
        }
    }

    #[test]
    fn yord_matches_the_mobile_tokens_and_outgoing_ink() {
        assert_eq!(YORD_DARK.paper, Color::from_rgb8(0x00, 0x00, 0x00));
        assert_eq!(YORD_DARK.paper_raised, Color::from_rgb8(0x10, 0x0F, 0x11));
        assert_eq!(YORD_DARK.signal, Color::from_rgb8(0xEC, 0x25, 0x55));
        assert_eq!(YORD_DARK.signal_ink, Color::from_rgb8(0x00, 0x00, 0x00));
        assert_eq!(YORD_DARK.bubble_out, YORD_DARK.signal);
        assert_eq!(YORD_DARK.bubble_out_ink, Color::from_rgb8(0x00, 0x00, 0x00));
        assert_eq!(YORD_DARK.bubble_out_muted, YORD_DARK.bubble_out_ink);
        assert_eq!(YORD_DARK.bubble_out_link, YORD_DARK.bubble_out_ink);
        assert_eq!(YORD_LIGHT.paper, Color::from_rgb8(0xF5, 0xF4, 0xF5));
        assert_eq!(YORD_LIGHT.signal, Color::from_rgb8(0xD4, 0x17, 0x4A));
        assert_eq!(YORD_LIGHT.signal_text, Color::from_rgb8(0xC2, 0x14, 0x3F));
        // The selected/active wash and the sunk fill must both clear AA with
        // the accent text token, not just the paper.
        for (plate, surface) in [
            ("paper", YORD_LIGHT.paper),
            ("paper_sunk", YORD_LIGHT.paper_sunk),
            ("paper_raised", YORD_LIGHT.paper_raised),
            ("wash", YORD_LIGHT.wash),
        ] {
            let ratio = contrast(surface, YORD_LIGHT.signal_text);
            assert!(
                ratio >= 4.5,
                "yord light: {plate}/signal_text is {ratio:.2} : 1, below AA 4.5"
            );
        }
        assert_eq!(YORD_LIGHT.bubble_out, YORD_LIGHT.signal);
        assert_eq!(
            YORD_LIGHT.bubble_out_ink,
            Color::from_rgb8(0xFF, 0xFF, 0xFF)
        );
        assert_eq!(YORD_LIGHT.bubble_out_muted, YORD_LIGHT.bubble_out_ink);
        assert_eq!(YORD_LIGHT.bubble_out_link, YORD_LIGHT.bubble_out_ink);
        for (name, palette) in [("yord dark", YORD_DARK), ("yord light", YORD_LIGHT)] {
            for (pair, ink) in [
                ("outgoing ink", palette.bubble_out_ink),
                ("outgoing muted", palette.bubble_out_muted),
                ("outgoing link", palette.bubble_out_link),
            ] {
                for (plate, background) in [
                    ("bubble_out", palette.bubble_out),
                    ("bubble_out_hover", palette.bubble_out_hover),
                    ("bubble_out_pressed", palette.bubble_out_pressed),
                ] {
                    let ratio = contrast(background, ink);
                    assert!(
                        ratio >= 4.5,
                        "{name}: {pair} on {plate} is {ratio:.2} : 1, below AA 4.5"
                    );
                }
            }
        }
        assert_eq!(mode_label(AppearanceMode::Yord), "YORD");
        assert_eq!(
            mode_note(AppearanceMode::Yord),
            "Black studio canvas, dark cards, hot pink accent — the YORD look"
        );
        assert_eq!(
            palette_for(AppearanceMode::Yord, true).paper,
            YORD_DARK.paper
        );
        assert_eq!(
            palette_for(AppearanceMode::Yord, false).paper,
            YORD_LIGHT.paper
        );
    }

    #[test]
    fn switching_modes_changes_the_active_palette() {
        set_appearance(AppearanceMode::Instagram, false);
        assert_eq!(active_mode(), AppearanceMode::Instagram);
        assert!(!is_dark());
        assert_eq!(ink(), INSTAGRAM_LIGHT.ink);
        set_appearance(AppearanceMode::WhatsApp, true);
        assert_eq!(paper_color(), WHATSAPP_DARK.paper);
        set_appearance(AppearanceMode::Yord, true);
        assert_eq!(active_mode(), AppearanceMode::Yord);
        assert_eq!(paper_color(), YORD_DARK.paper);
        // Leave the global in the default state for other tests.
        set_appearance(AppearanceMode::Yord, true);
    }
}
