//! Material Design 3 baseline tokens for the ppipac desktop client.
//!
//! One token source for the whole shell: the fixed M3 baseline palette
//! (Material Web v0.192, purple baseline), the M3 type scale, shape scale,
//! elevation overlays/shadows, state-layer opacities and motion tokens.
//! Components must ask this module (usually through the `theme` helpers)
//! rather than hard-coding hexes, radii, durations or bezier curves.

#![allow(dead_code)]

use iced::font::Weight;
use iced::{Color, Shadow};

/// Fixed Material 3 baseline color roles for one brightness.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ColorScheme {
    pub primary: Color,
    pub on_primary: Color,
    pub primary_container: Color,
    pub on_primary_container: Color,
    pub secondary: Color,
    pub on_secondary: Color,
    pub secondary_container: Color,
    pub on_secondary_container: Color,
    pub tertiary: Color,
    pub on_tertiary: Color,
    pub tertiary_container: Color,
    pub on_tertiary_container: Color,
    pub error: Color,
    pub on_error: Color,
    pub error_container: Color,
    pub on_error_container: Color,
    pub surface: Color,
    pub on_surface: Color,
    pub surface_variant: Color,
    pub on_surface_variant: Color,
    pub outline: Color,
    pub outline_variant: Color,
    pub scrim: Color,
    pub inverse_surface: Color,
    pub inverse_on_surface: Color,
    pub inverse_primary: Color,
    pub surface_dim: Color,
    pub surface_bright: Color,
    pub surface_container_lowest: Color,
    pub surface_container_low: Color,
    pub surface_container: Color,
    pub surface_container_high: Color,
    pub surface_container_highest: Color,
    pub shadow: Color,
    pub surface_tint: Color,
}

impl ColorScheme {
    /// Deprecated M3 alias: background is surface.
    #[must_use]
    pub fn background(&self) -> Color {
        self.surface
    }

    /// Deprecated M3 alias: onBackground is onSurface.
    #[must_use]
    pub fn on_background(&self) -> Color {
        self.on_surface
    }
}

/// Baseline light scheme (Material Web v0.192).
pub const LIGHT: ColorScheme = ColorScheme {
    primary: Color::from_rgb8(0x67, 0x50, 0xA4),
    on_primary: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    primary_container: Color::from_rgb8(0xEA, 0xDD, 0xFF),
    on_primary_container: Color::from_rgb8(0x21, 0x00, 0x5D),
    secondary: Color::from_rgb8(0x62, 0x5B, 0x71),
    on_secondary: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    secondary_container: Color::from_rgb8(0xE8, 0xDE, 0xF8),
    on_secondary_container: Color::from_rgb8(0x1D, 0x19, 0x2B),
    tertiary: Color::from_rgb8(0x7D, 0x52, 0x60),
    on_tertiary: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    tertiary_container: Color::from_rgb8(0xFF, 0xD8, 0xE4),
    on_tertiary_container: Color::from_rgb8(0x31, 0x11, 0x1D),
    error: Color::from_rgb8(0xB3, 0x26, 0x1E),
    on_error: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    error_container: Color::from_rgb8(0xF9, 0xDE, 0xDC),
    on_error_container: Color::from_rgb8(0x41, 0x0E, 0x0B),
    surface: Color::from_rgb8(0xFE, 0xF7, 0xFF),
    on_surface: Color::from_rgb8(0x1D, 0x1B, 0x20),
    surface_variant: Color::from_rgb8(0xE7, 0xE0, 0xEC),
    on_surface_variant: Color::from_rgb8(0x49, 0x45, 0x4F),
    outline: Color::from_rgb8(0x79, 0x74, 0x7E),
    outline_variant: Color::from_rgb8(0xCA, 0xC4, 0xD0),
    scrim: Color::from_rgb8(0x00, 0x00, 0x00),
    inverse_surface: Color::from_rgb8(0x32, 0x2F, 0x35),
    inverse_on_surface: Color::from_rgb8(0xF5, 0xEF, 0xF7),
    inverse_primary: Color::from_rgb8(0xD0, 0xBC, 0xFF),
    surface_dim: Color::from_rgb8(0xDE, 0xD8, 0xE1),
    surface_bright: Color::from_rgb8(0xFE, 0xF7, 0xFF),
    surface_container_lowest: Color::from_rgb8(0xFF, 0xFF, 0xFF),
    surface_container_low: Color::from_rgb8(0xF7, 0xF2, 0xFA),
    surface_container: Color::from_rgb8(0xF3, 0xED, 0xF7),
    surface_container_high: Color::from_rgb8(0xEC, 0xE6, 0xF0),
    surface_container_highest: Color::from_rgb8(0xE6, 0xE0, 0xE9),
    shadow: Color::from_rgb8(0x00, 0x00, 0x00),
    surface_tint: Color::from_rgb8(0x67, 0x50, 0xA4),
};

/// Baseline dark scheme (Material Web v0.192).
pub const DARK: ColorScheme = ColorScheme {
    primary: Color::from_rgb8(0xD0, 0xBC, 0xFF),
    on_primary: Color::from_rgb8(0x38, 0x1E, 0x72),
    primary_container: Color::from_rgb8(0x4F, 0x37, 0x8B),
    on_primary_container: Color::from_rgb8(0xEA, 0xDD, 0xFF),
    secondary: Color::from_rgb8(0xCC, 0xC2, 0xDC),
    on_secondary: Color::from_rgb8(0x33, 0x2D, 0x41),
    secondary_container: Color::from_rgb8(0x4A, 0x44, 0x58),
    on_secondary_container: Color::from_rgb8(0xE8, 0xDE, 0xF8),
    tertiary: Color::from_rgb8(0xEF, 0xB8, 0xC8),
    on_tertiary: Color::from_rgb8(0x49, 0x25, 0x32),
    tertiary_container: Color::from_rgb8(0x63, 0x3B, 0x48),
    on_tertiary_container: Color::from_rgb8(0xFF, 0xD8, 0xE4),
    error: Color::from_rgb8(0xF2, 0xB8, 0xB5),
    on_error: Color::from_rgb8(0x60, 0x14, 0x10),
    error_container: Color::from_rgb8(0x8C, 0x1D, 0x18),
    on_error_container: Color::from_rgb8(0xF9, 0xDE, 0xDC),
    surface: Color::from_rgb8(0x14, 0x12, 0x18),
    on_surface: Color::from_rgb8(0xE6, 0xE0, 0xE9),
    surface_variant: Color::from_rgb8(0x49, 0x45, 0x4F),
    on_surface_variant: Color::from_rgb8(0xCA, 0xC4, 0xD0),
    outline: Color::from_rgb8(0x93, 0x8F, 0x99),
    outline_variant: Color::from_rgb8(0x49, 0x45, 0x4F),
    scrim: Color::from_rgb8(0x00, 0x00, 0x00),
    inverse_surface: Color::from_rgb8(0xE6, 0xE0, 0xE9),
    inverse_on_surface: Color::from_rgb8(0x32, 0x2F, 0x35),
    inverse_primary: Color::from_rgb8(0x67, 0x50, 0xA4),
    surface_dim: Color::from_rgb8(0x14, 0x12, 0x18),
    surface_bright: Color::from_rgb8(0x3B, 0x38, 0x3E),
    surface_container_lowest: Color::from_rgb8(0x0F, 0x0D, 0x13),
    surface_container_low: Color::from_rgb8(0x1D, 0x1B, 0x20),
    surface_container: Color::from_rgb8(0x21, 0x1F, 0x26),
    surface_container_high: Color::from_rgb8(0x2B, 0x29, 0x30),
    surface_container_highest: Color::from_rgb8(0x36, 0x34, 0x3B),
    shadow: Color::from_rgb8(0x00, 0x00, 0x00),
    surface_tint: Color::from_rgb8(0xD0, 0xBC, 0xFF),
};

/// Resolve the fixed M3 baseline scheme for a brightness.
#[must_use]
pub const fn scheme(dark: bool) -> &'static ColorScheme {
    if dark {
        &DARK
    } else {
        &LIGHT
    }
}

/* ------------------------------------------------------------------------- */
/* Elevation and state layers                                                */
/* ------------------------------------------------------------------------- */

/// Tonal elevation overlay opacities for levels 0..=5.
pub const ELEVATION_OVERLAY: [f32; 6] = [0.0, 0.05, 0.08, 0.11, 0.12, 0.14];

/// Tonal elevation fallback: composite `surfaceTint` at the level's overlay
/// opacity over `surface` (prefer the `surfaceContainer*` roles where mapped).
#[must_use]
pub fn elevation_surface(colors: &ColorScheme, level: usize) -> Color {
    let alpha = ELEVATION_OVERLAY.get(level).copied().unwrap_or(0.0);
    blend(colors.surface, colors.surface_tint, alpha)
}

/// M3 elevation shadows (one merged shadow per level for iced's single-shadow
/// container style, derived from the CSS two-shadow presets in the spec).
#[must_use]
pub fn shadow(level: usize) -> Shadow {
    let (offset_y, blur, alpha) = match level {
        0 => return Shadow::default(),
        1 => (1.0, 3.0, 0.30),
        2 => (2.0, 6.0, 0.30),
        3 => (4.0, 8.0, 0.30),
        4 => (6.0, 10.0, 0.30),
        _ => (8.0, 12.0, 0.30),
    };
    Shadow {
        color: Color {
            a: alpha,
            ..Color::from_rgb8(0x00, 0x00, 0x00)
        },
        offset: iced::Vector::new(0.0, offset_y),
        blur_radius: blur,
    }
}

/// State layer opacities locked by the M3 spec.
pub mod state {
    pub const HOVER: f32 = 0.08;
    pub const FOCUS: f32 = 0.10;
    pub const PRESSED: f32 = 0.10;
    pub const DRAGGED: f32 = 0.16;
    pub const DISABLED_CONTENT: f32 = 0.38;
    pub const DISABLED_CONTAINER: f32 = 0.12;
    pub const SCRIM: f32 = 0.32;
}

/// Shape scale values (logical px radius).
pub mod shape {
    pub const NONE: f32 = 0.0;
    pub const EXTRA_SMALL: f32 = 4.0;
    pub const SMALL: f32 = 8.0;
    pub const MEDIUM: f32 = 12.0;
    pub const LARGE: f32 = 16.0;
    pub const EXTRA_LARGE: f32 = 28.0;
    pub const FULL: f32 = 9999.0;
    pub const BUBBLE_TAIL: f32 = 4.0;
    pub const CHECKBOX: f32 = 2.0;
}

/* ------------------------------------------------------------------------- */
/* Typography                                                                */
/* ------------------------------------------------------------------------- */

/// One M3 type-scale role (size in px, absolute line height, weight, tracking).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TypeStyle {
    pub size: f32,
    pub line_height: f32,
    pub weight: Weight,
    pub letter_spacing: f32,
}

impl TypeStyle {
    const fn new(size: f32, line_height: f32, weight: Weight, letter_spacing: f32) -> Self {
        Self {
            size,
            line_height,
            weight,
            letter_spacing,
        }
    }
}

/// The 15 baseline M3 type roles.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TypeRole {
    DisplayLarge,
    DisplayMedium,
    DisplaySmall,
    HeadlineLarge,
    HeadlineMedium,
    HeadlineSmall,
    TitleLarge,
    TitleMedium,
    TitleSmall,
    BodyLarge,
    BodyMedium,
    BodySmall,
    LabelLarge,
    LabelMedium,
    LabelSmall,
}

impl TypeRole {
    pub const ALL: [Self; 15] = [
        Self::DisplayLarge,
        Self::DisplayMedium,
        Self::DisplaySmall,
        Self::HeadlineLarge,
        Self::HeadlineMedium,
        Self::HeadlineSmall,
        Self::TitleLarge,
        Self::TitleMedium,
        Self::TitleSmall,
        Self::BodyLarge,
        Self::BodyMedium,
        Self::BodySmall,
        Self::LabelLarge,
        Self::LabelMedium,
        Self::LabelSmall,
    ];

    #[must_use]
    pub const fn style(self) -> TypeStyle {
        match self {
            Self::DisplayLarge => TypeStyle::new(57.0, 64.0, Weight::Normal, -0.25),
            Self::DisplayMedium => TypeStyle::new(45.0, 52.0, Weight::Normal, 0.0),
            Self::DisplaySmall => TypeStyle::new(36.0, 44.0, Weight::Normal, 0.0),
            Self::HeadlineLarge => TypeStyle::new(32.0, 40.0, Weight::Normal, 0.0),
            Self::HeadlineMedium => TypeStyle::new(28.0, 36.0, Weight::Normal, 0.0),
            Self::HeadlineSmall => TypeStyle::new(24.0, 32.0, Weight::Normal, 0.0),
            Self::TitleLarge => TypeStyle::new(22.0, 28.0, Weight::Normal, 0.0),
            Self::TitleMedium => TypeStyle::new(16.0, 24.0, Weight::Medium, 0.15),
            Self::TitleSmall => TypeStyle::new(14.0, 20.0, Weight::Medium, 0.1),
            Self::BodyLarge => TypeStyle::new(16.0, 24.0, Weight::Normal, 0.5),
            Self::BodyMedium => TypeStyle::new(14.0, 20.0, Weight::Normal, 0.25),
            Self::BodySmall => TypeStyle::new(12.0, 16.0, Weight::Normal, 0.4),
            Self::LabelLarge => TypeStyle::new(14.0, 20.0, Weight::Medium, 0.1),
            Self::LabelMedium => TypeStyle::new(12.0, 16.0, Weight::Medium, 0.5),
            Self::LabelSmall => TypeStyle::new(11.0, 16.0, Weight::Medium, 0.5),
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Motion                                                                    */
/* ------------------------------------------------------------------------- */

/// M3 motion tokens: easing curves and duration tokens (ms).
///
/// All apps use the single-curve emphasized token `cubic-bezier(0.2, 0, 0, 1)`
/// as locked by the shared spec. The curves are `lilt`/`iced` compatible
/// functions so `Animation::easing(Easing::Custom(...))` can use them directly.
pub mod motion {
    use std::time::Duration;

    pub const SHORT1: u64 = 50;
    pub const SHORT2: u64 = 100;
    pub const SHORT3: u64 = 150;
    pub const SHORT4: u64 = 200;
    pub const MEDIUM1: u64 = 250;
    pub const MEDIUM2: u64 = 300;
    pub const MEDIUM3: u64 = 350;
    pub const MEDIUM4: u64 = 400;
    pub const LONG1: u64 = 450;
    pub const LONG2: u64 = 500;
    pub const LONG3: u64 = 550;
    pub const LONG4: u64 = 600;
    pub const EXTRA_LONG1: u64 = 700;
    pub const EXTRA_LONG2: u64 = 800;
    pub const EXTRA_LONG3: u64 = 900;
    pub const EXTRA_LONG4: u64 = 1000;

    /// Material Design 3 motion patterns used by the desktop shell.
    pub const DURATION_SHORT1: Duration = Duration::from_millis(SHORT1);
    pub const DURATION_SHORT2: Duration = Duration::from_millis(SHORT2);
    pub const DURATION_SHORT3: Duration = Duration::from_millis(SHORT3);
    pub const DURATION_SHORT4: Duration = Duration::from_millis(SHORT4);
    pub const DURATION_MEDIUM1: Duration = Duration::from_millis(MEDIUM1);
    pub const DURATION_MEDIUM2: Duration = Duration::from_millis(MEDIUM2);
    pub const DURATION_MEDIUM3: Duration = Duration::from_millis(MEDIUM3);

    /// Solve the cubic-bezier y for a given x using fixed-step bisection.
    fn bezier(x1: f32, y1: f32, x2: f32, y2: f32, x: f32) -> f32 {
        let x = x.clamp(0.0, 1.0);
        if x <= 0.0 {
            return 0.0;
        }
        if x >= 1.0 {
            return 1.0;
        }
        let sample = |t: f32, p1: f32, p2: f32| {
            let inverse = 1.0 - t;
            3.0 * inverse * inverse * t * p1 + 3.0 * inverse * t * t * p2 + t * t * t
        };
        let mut low = 0.0_f32;
        let mut high = 1.0_f32;
        for _ in 0..28 {
            let mid = (low + high) * 0.5;
            if sample(mid, x1, x2) < x {
                low = mid;
            } else {
                high = mid;
            }
        }
        sample((low + high) * 0.5, y1, y2)
    }

    pub fn emphasized(x: f32) -> f32 {
        bezier(0.2, 0.0, 0.0, 1.0, x)
    }

    pub fn emphasized_decelerate(x: f32) -> f32 {
        bezier(0.05, 0.7, 0.1, 1.0, x)
    }

    pub fn emphasized_accelerate(x: f32) -> f32 {
        bezier(0.3, 0.0, 0.8, 0.15, x)
    }

    pub fn standard(x: f32) -> f32 {
        bezier(0.2, 0.0, 0.0, 1.0, x)
    }

    pub fn standard_decelerate(x: f32) -> f32 {
        bezier(0.0, 0.0, 0.0, 1.0, x)
    }

    pub fn standard_accelerate(x: f32) -> f32 {
        bezier(0.3, 0.0, 1.0, 1.0, x)
    }

    pub fn linear(x: f32) -> f32 {
        x.clamp(0.0, 1.0)
    }

    /// Single reduced-motion resolver: scalar motion snaps to `short1` (or
    /// instant for long surfaces) and views also skip transforms while reduced
    /// motion is enabled.
    #[must_use]
    pub fn effective_ms(ms: u64, reduce_motion: bool) -> u64 {
        if reduce_motion {
            SHORT1.min(ms).max(1)
        } else {
            ms
        }
    }

    #[must_use]
    pub fn effective_duration(ms: u64, reduce_motion: bool) -> Duration {
        Duration::from_millis(effective_ms(ms, reduce_motion))
    }

    /// Desktop reduced-motion detection point. iced 0.14 does not expose an
    /// OS `prefers-reduced-motion` query through its windowing layer, so the
    /// app's single Reduce motion switch is the shared source of truth; if a
    /// future iced/winit version exposes the OS setting, wire it here without
    /// touching components.
    #[must_use]
    pub const fn reduced_motion(configured: bool) -> bool {
        configured
    }

    /// Reduced motion removes spatial offsets (shared axis / slides).
    #[must_use]
    pub fn slide_offset(offset: f32, progress: f32, reduce_motion: bool) -> f32 {
        if reduce_motion {
            0.0
        } else {
            offset * (1.0 - progress.clamp(0.0, 1.0))
        }
    }

    /// Reduced motion removes scale transforms (dialog / FAB).
    #[must_use]
    pub fn scale_value(scale: f32, progress: f32, reduce_motion: bool) -> f32 {
        if reduce_motion {
            1.0
        } else {
            scale + (1.0 - scale) * progress.clamp(0.0, 1.0)
        }
    }
}

/// Mix two colours in sRGB; shared by tonal elevation, state layers and the
/// live light/dark transition.
#[must_use]
pub fn blend(from: Color, to: Color, t: f32) -> Color {
    let t = t.clamp(0.0, 1.0);
    if t <= 0.0 {
        return from;
    }
    if t >= 1.0 {
        return to;
    }
    Color {
        r: from.r + (to.r - from.r) * t,
        g: from.g + (to.g - from.g) * t,
        b: from.b + (to.b - from.b) * t,
        a: from.a + (to.a - from.a) * t,
    }
}

/// Interpolate every role between two schemes (used during the live scheme
/// transition; `t = 0` is `from`, `t = 1` is `to`).
#[must_use]
pub fn lerp_scheme(from: &ColorScheme, to: &ColorScheme, t: f32) -> ColorScheme {
    macro_rules! lerp {
        ($field:ident) => {
            blend(from.$field, to.$field, t)
        };
    }
    ColorScheme {
        primary: lerp!(primary),
        on_primary: lerp!(on_primary),
        primary_container: lerp!(primary_container),
        on_primary_container: lerp!(on_primary_container),
        secondary: lerp!(secondary),
        on_secondary: lerp!(on_secondary),
        secondary_container: lerp!(secondary_container),
        on_secondary_container: lerp!(on_secondary_container),
        tertiary: lerp!(tertiary),
        on_tertiary: lerp!(on_tertiary),
        tertiary_container: lerp!(tertiary_container),
        on_tertiary_container: lerp!(on_tertiary_container),
        error: lerp!(error),
        on_error: lerp!(on_error),
        error_container: lerp!(error_container),
        on_error_container: lerp!(on_error_container),
        surface: lerp!(surface),
        on_surface: lerp!(on_surface),
        surface_variant: lerp!(surface_variant),
        on_surface_variant: lerp!(on_surface_variant),
        outline: lerp!(outline),
        outline_variant: lerp!(outline_variant),
        scrim: lerp!(scrim),
        inverse_surface: lerp!(inverse_surface),
        inverse_on_surface: lerp!(inverse_on_surface),
        inverse_primary: lerp!(inverse_primary),
        surface_dim: lerp!(surface_dim),
        surface_bright: lerp!(surface_bright),
        surface_container_lowest: lerp!(surface_container_lowest),
        surface_container_low: lerp!(surface_container_low),
        surface_container: lerp!(surface_container),
        surface_container_high: lerp!(surface_container_high),
        surface_container_highest: lerp!(surface_container_highest),
        shadow: lerp!(shadow),
        surface_tint: lerp!(surface_tint),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(color: Color) -> String {
        format!(
            "#{:02X}{:02X}{:02X}",
            (color.r * 255.0).round() as u8,
            (color.g * 255.0).round() as u8,
            (color.b * 255.0).round() as u8
        )
    }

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

    fn contrast(a: Color, b: Color) -> f32 {
        let (a, b) = (luminance(a), luminance(b));
        let (hi, lo) = if a > b { (a, b) } else { (b, a) };
        (hi + 0.05) / (lo + 0.05)
    }

    #[test]
    fn baseline_palette_matches_spec_hex_table() {
        let light = [
            ("primary", "#6750A4", LIGHT.primary),
            ("onPrimary", "#FFFFFF", LIGHT.on_primary),
            ("primaryContainer", "#EADDFF", LIGHT.primary_container),
            ("onPrimaryContainer", "#21005D", LIGHT.on_primary_container),
            ("secondary", "#625B71", LIGHT.secondary),
            ("onSecondary", "#FFFFFF", LIGHT.on_secondary),
            ("secondaryContainer", "#E8DEF8", LIGHT.secondary_container),
            (
                "onSecondaryContainer",
                "#1D192B",
                LIGHT.on_secondary_container,
            ),
            ("tertiary", "#7D5260", LIGHT.tertiary),
            ("onTertiary", "#FFFFFF", LIGHT.on_tertiary),
            ("tertiaryContainer", "#FFD8E4", LIGHT.tertiary_container),
            (
                "onTertiaryContainer",
                "#31111D",
                LIGHT.on_tertiary_container,
            ),
            ("error", "#B3261E", LIGHT.error),
            ("onError", "#FFFFFF", LIGHT.on_error),
            ("errorContainer", "#F9DEDC", LIGHT.error_container),
            ("onErrorContainer", "#410E0B", LIGHT.on_error_container),
            ("surface", "#FEF7FF", LIGHT.surface),
            ("onSurface", "#1D1B20", LIGHT.on_surface),
            ("surfaceVariant", "#E7E0EC", LIGHT.surface_variant),
            ("onSurfaceVariant", "#49454F", LIGHT.on_surface_variant),
            ("outline", "#79747E", LIGHT.outline),
            ("outlineVariant", "#CAC4D0", LIGHT.outline_variant),
            ("scrim", "#000000", LIGHT.scrim),
            ("inverseSurface", "#322F35", LIGHT.inverse_surface),
            ("inverseOnSurface", "#F5EFF7", LIGHT.inverse_on_surface),
            ("inversePrimary", "#D0BCFF", LIGHT.inverse_primary),
            ("surfaceDim", "#DED8E1", LIGHT.surface_dim),
            ("surfaceBright", "#FEF7FF", LIGHT.surface_bright),
            (
                "surfaceContainerLowest",
                "#FFFFFF",
                LIGHT.surface_container_lowest,
            ),
            (
                "surfaceContainerLow",
                "#F7F2FA",
                LIGHT.surface_container_low,
            ),
            ("surfaceContainer", "#F3EDF7", LIGHT.surface_container),
            (
                "surfaceContainerHigh",
                "#ECE6F0",
                LIGHT.surface_container_high,
            ),
            (
                "surfaceContainerHighest",
                "#E6E0E9",
                LIGHT.surface_container_highest,
            ),
            ("shadow", "#000000", LIGHT.shadow),
            ("surfaceTint", "#6750A4", LIGHT.surface_tint),
        ];
        let dark = [
            ("primary", "#D0BCFF", DARK.primary),
            ("onPrimary", "#381E72", DARK.on_primary),
            ("primaryContainer", "#4F378B", DARK.primary_container),
            ("onPrimaryContainer", "#EADDFF", DARK.on_primary_container),
            ("secondary", "#CCC2DC", DARK.secondary),
            ("onSecondary", "#332D41", DARK.on_secondary),
            ("secondaryContainer", "#4A4458", DARK.secondary_container),
            (
                "onSecondaryContainer",
                "#E8DEF8",
                DARK.on_secondary_container,
            ),
            ("tertiary", "#EFB8C8", DARK.tertiary),
            ("onTertiary", "#492532", DARK.on_tertiary),
            ("tertiaryContainer", "#633B48", DARK.tertiary_container),
            ("onTertiaryContainer", "#FFD8E4", DARK.on_tertiary_container),
            ("error", "#F2B8B5", DARK.error),
            ("onError", "#601410", DARK.on_error),
            ("errorContainer", "#8C1D18", DARK.error_container),
            ("onErrorContainer", "#F9DEDC", DARK.on_error_container),
            ("surface", "#141218", DARK.surface),
            ("onSurface", "#E6E0E9", DARK.on_surface),
            ("surfaceVariant", "#49454F", DARK.surface_variant),
            ("onSurfaceVariant", "#CAC4D0", DARK.on_surface_variant),
            ("outline", "#938F99", DARK.outline),
            ("outlineVariant", "#49454F", DARK.outline_variant),
            ("scrim", "#000000", DARK.scrim),
            ("inverseSurface", "#E6E0E9", DARK.inverse_surface),
            ("inverseOnSurface", "#322F35", DARK.inverse_on_surface),
            ("inversePrimary", "#6750A4", DARK.inverse_primary),
            ("surfaceDim", "#141218", DARK.surface_dim),
            ("surfaceBright", "#3B383E", DARK.surface_bright),
            (
                "surfaceContainerLowest",
                "#0F0D13",
                DARK.surface_container_lowest,
            ),
            ("surfaceContainerLow", "#1D1B20", DARK.surface_container_low),
            ("surfaceContainer", "#211F26", DARK.surface_container),
            (
                "surfaceContainerHigh",
                "#2B2930",
                DARK.surface_container_high,
            ),
            (
                "surfaceContainerHighest",
                "#36343B",
                DARK.surface_container_highest,
            ),
            ("shadow", "#000000", DARK.shadow),
            ("surfaceTint", "#D0BCFF", DARK.surface_tint),
        ];
        for (name, rows) in [("light", light), ("dark", dark)] {
            assert_eq!(rows.len(), 35, "{name} role count");
            for (role, expected, color) in rows {
                assert_eq!(hex(color), expected, "{name}: {role}");
            }
        }
    }

    #[test]
    fn elevation_overlays_match_composited_hex_table() {
        let light = [
            (0, 0.0),
            (1, 0.05),
            (2, 0.08),
            (3, 0.11),
            (4, 0.12),
            (5, 0.14),
        ];
        assert_eq!(ELEVATION_OVERLAY.len(), light.len());
        for (level, alpha) in light {
            assert!((ELEVATION_OVERLAY[level] - alpha).abs() < f32::EPSILON);
        }
        let expected_light = [
            "#FEF7FF", "#F6EFFA", "#F2EAF8", "#EDE5F5", "#ECE3F4", "#E9E0F2",
        ];
        let expected_dark = [
            "#141218", "#1D1B24", "#23202A", "#292531", "#2B2634", "#2E2A38",
        ];
        for level in 0..=5 {
            let light_actual = hex(elevation_surface(&LIGHT, level));
            let dark_actual = hex(elevation_surface(&DARK, level));
            assert_eq!(light_actual, expected_light[level], "light level {level}");
            assert_eq!(dark_actual, expected_dark[level], "dark level {level}");
        }
    }

    #[test]
    fn contrast_pairs_clear_wcag_in_both_schemes() {
        for (name, colors) in [("light", &LIGHT), ("dark", &DARK)] {
            for (pair, foreground, background) in [
                ("onPrimary/primary", colors.on_primary, colors.primary),
                (
                    "onPrimaryContainer/primaryContainer",
                    colors.on_primary_container,
                    colors.primary_container,
                ),
                (
                    "onSecondaryContainer/secondaryContainer",
                    colors.on_secondary_container,
                    colors.secondary_container,
                ),
                (
                    "onTertiaryContainer/tertiaryContainer",
                    colors.on_tertiary_container,
                    colors.tertiary_container,
                ),
                ("onError/error", colors.on_error, colors.error),
                (
                    "onErrorContainer/errorContainer",
                    colors.on_error_container,
                    colors.error_container,
                ),
                ("onSurface/surface", colors.on_surface, colors.surface),
                (
                    "onSurface/surfaceContainerLow",
                    colors.on_surface,
                    colors.surface_container_low,
                ),
                (
                    "onSurface/surfaceContainer",
                    colors.on_surface,
                    colors.surface_container,
                ),
                (
                    "onSurface/surfaceContainerHigh",
                    colors.on_surface,
                    colors.surface_container_high,
                ),
                (
                    "onSurface/surfaceContainerHighest",
                    colors.on_surface,
                    colors.surface_container_highest,
                ),
                (
                    "onSurfaceVariant/surface",
                    colors.on_surface_variant,
                    colors.surface,
                ),
                (
                    "onSurfaceVariant/surfaceContainerHigh",
                    colors.on_surface_variant,
                    colors.surface_container_high,
                ),
                (
                    "onSurfaceVariant/surfaceContainerHighest",
                    colors.on_surface_variant,
                    colors.surface_container_highest,
                ),
                (
                    "inverseOnSurface/inverseSurface",
                    colors.inverse_on_surface,
                    colors.inverse_surface,
                ),
                ("primary/surface", colors.primary, colors.surface),
            ] {
                let ratio = contrast(foreground, background);
                assert!(ratio >= 4.5, "{name}: {pair} is {ratio:.2}:1, below AA 4.5");
            }
            for (pair, foreground, background) in [
                ("outline/surface", colors.outline, colors.surface),
                (
                    "outline/surfaceContainerHigh",
                    colors.outline,
                    colors.surface_container_high,
                ),
                (
                    "primary/surfaceContainerHigh",
                    colors.primary,
                    colors.surface_container_high,
                ),
                ("error/surface", colors.error, colors.surface),
            ] {
                let ratio = contrast(foreground, background);
                assert!(ratio >= 3.0, "{name}: {pair} is {ratio:.2}:1, below 3:1");
            }
        }
    }

    #[test]
    fn type_scale_matches_spec() {
        let cases = [
            (TypeRole::DisplayLarge, 57.0, 64.0, Weight::Normal, -0.25),
            (TypeRole::DisplayMedium, 45.0, 52.0, Weight::Normal, 0.0),
            (TypeRole::DisplaySmall, 36.0, 44.0, Weight::Normal, 0.0),
            (TypeRole::HeadlineLarge, 32.0, 40.0, Weight::Normal, 0.0),
            (TypeRole::HeadlineMedium, 28.0, 36.0, Weight::Normal, 0.0),
            (TypeRole::HeadlineSmall, 24.0, 32.0, Weight::Normal, 0.0),
            (TypeRole::TitleLarge, 22.0, 28.0, Weight::Normal, 0.0),
            (TypeRole::TitleMedium, 16.0, 24.0, Weight::Medium, 0.15),
            (TypeRole::TitleSmall, 14.0, 20.0, Weight::Medium, 0.1),
            (TypeRole::BodyLarge, 16.0, 24.0, Weight::Normal, 0.5),
            (TypeRole::BodyMedium, 14.0, 20.0, Weight::Normal, 0.25),
            (TypeRole::BodySmall, 12.0, 16.0, Weight::Normal, 0.4),
            (TypeRole::LabelLarge, 14.0, 20.0, Weight::Medium, 0.1),
            (TypeRole::LabelMedium, 12.0, 16.0, Weight::Medium, 0.5),
            (TypeRole::LabelSmall, 11.0, 16.0, Weight::Medium, 0.5),
        ];
        assert_eq!(TypeRole::ALL.len(), cases.len());
        for (role, size, line, weight, tracking) in cases {
            let style = role.style();
            assert_eq!(style.size, size, "{role:?} size");
            assert_eq!(style.line_height, line, "{role:?} line height");
            assert_eq!(style.weight, weight, "{role:?} weight");
            assert_eq!(style.letter_spacing, tracking, "{role:?} tracking");
        }
    }

    #[test]
    fn shape_and_state_tokens_match_spec() {
        assert_eq!(shape::NONE, 0.0);
        assert_eq!(shape::EXTRA_SMALL, 4.0);
        assert_eq!(shape::SMALL, 8.0);
        assert_eq!(shape::MEDIUM, 12.0);
        assert_eq!(shape::LARGE, 16.0);
        assert_eq!(shape::EXTRA_LARGE, 28.0);
        assert_eq!(shape::FULL, 9999.0);
        assert_eq!(shape::BUBBLE_TAIL, 4.0);
        assert_eq!(state::HOVER, 0.08);
        assert_eq!(state::FOCUS, 0.10);
        assert_eq!(state::PRESSED, 0.10);
        assert_eq!(state::DRAGGED, 0.16);
        assert_eq!(state::DISABLED_CONTENT, 0.38);
        assert_eq!(state::DISABLED_CONTAINER, 0.12);
        assert_eq!(state::SCRIM, 0.32);
        assert_eq!(shadow(0), Shadow::default());
        assert!(shadow(3).blur_radius > 0.0);
    }

    #[test]
    fn motion_tokens_and_curves_are_centralized() {
        assert_eq!(
            [
                motion::SHORT1,
                motion::SHORT2,
                motion::SHORT3,
                motion::SHORT4,
                motion::MEDIUM1,
                motion::MEDIUM2,
                motion::MEDIUM3,
                motion::MEDIUM4,
                motion::LONG1,
                motion::LONG2,
                motion::LONG3,
                motion::LONG4,
                motion::EXTRA_LONG1,
                motion::EXTRA_LONG2,
                motion::EXTRA_LONG3,
                motion::EXTRA_LONG4,
            ],
            [50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 700, 800, 900, 1000]
        );
        for curve in [
            motion::emphasized,
            motion::emphasized_decelerate,
            motion::emphasized_accelerate,
            motion::standard,
            motion::standard_decelerate,
            motion::standard_accelerate,
            motion::linear,
        ] {
            assert!((curve(0.0) - 0.0).abs() < 1e-4);
            assert!((curve(1.0) - 1.0).abs() < 1e-4);
            let mut previous = -1.0;
            for step in 0..=20 {
                let value = curve(step as f32 / 20.0);
                assert!(value >= previous - 1e-3, "curve must be monotonic");
                assert!((0.0..=1.0).contains(&value));
                previous = value;
            }
        }
        assert_eq!(motion::effective_ms(motion::MEDIUM2, true), motion::SHORT1);
        assert_eq!(
            motion::effective_ms(motion::EXTRA_LONG4, true),
            motion::SHORT1
        );
        assert_eq!(motion::effective_ms(motion::MEDIUM2, false), 300);
        assert_eq!(motion::slide_offset(30.0, 0.0, true), 0.0);
        assert_eq!(motion::scale_value(0.9, 0.0, true), 1.0);
        assert!(motion::reduced_motion(true));
        assert!(!motion::reduced_motion(false));
    }

    #[test]
    fn scheme_transition_interpolates_all_roles() {
        let mid = lerp_scheme(&LIGHT, &DARK, 0.5);
        assert_eq!(lerp_scheme(&LIGHT, &DARK, 0.0), LIGHT);
        assert_eq!(lerp_scheme(&LIGHT, &DARK, 1.0), DARK);
        assert_ne!(mid.surface, LIGHT.surface);
        assert_ne!(mid.surface, DARK.surface);
        assert_eq!(scheme(false), &LIGHT);
        assert_eq!(scheme(true), &DARK);
        assert_eq!(ColorScheme::background(&LIGHT), LIGHT.surface);
        assert_eq!(ColorScheme::on_background(&DARK), DARK.on_surface);
    }
}
