//! The ppipac desktop visual system: pure Material Design 3 baseline.
//!
//! All colours, type roles, shape radii, elevation, state layers and motion
//! tokens come from [`crate::m3`]. This module exposes the active scheme
//! (with a short live colour transition when the scheme changes) and the iced
//! widget style helpers. Components ask for a token, never for a raw hex.
//!
//! The only user setting is the color scheme mode (`System` / `Light` /
//! `Dark`); there is no brand palette, wallpaper, avatar shape or appearance
//! picker.

#![allow(dead_code)]

use std::sync::{OnceLock, RwLock};

use iced::widget::{button, container, scrollable, text_editor, text_input, toggler};
use iced::{Background, Border, Color, Shadow, Theme};
use ppipac_desktop_core::config::ThemeScheme;

use crate::m3::{self, state, ColorScheme, TypeRole};

/* ------------------------------------------------------------------------- */
/* Active scheme                                                             */
/* ------------------------------------------------------------------------- */

struct ActiveScheme {
    scheme: ThemeScheme,
    system_dark: bool,
    /// Resolved target brightness (the `System` mode reads `system_dark`).
    dark: bool,
    from: ColorScheme,
    to: ColorScheme,
    /// Colour transition progress 0..=1.
    t: f32,
}

static ACTIVE: OnceLock<RwLock<ActiveScheme>> = OnceLock::new();

fn active() -> &'static RwLock<ActiveScheme> {
    ACTIVE.get_or_init(|| {
        RwLock::new(ActiveScheme {
            scheme: ThemeScheme::System,
            system_dark: false,
            dark: false,
            from: m3::LIGHT,
            to: m3::LIGHT,
            t: 1.0,
        })
    })
}

/// Resolve a scheme mode to a brightness. `System` with an unknown OS theme
/// falls back to Light as required by the spec.
#[must_use]
pub fn resolve_dark(scheme: ThemeScheme, system_is_dark: bool) -> bool {
    match scheme {
        ThemeScheme::System => system_is_dark,
        ThemeScheme::Light => false,
        ThemeScheme::Dark => true,
    }
}

fn interpolate(active: &ActiveScheme) -> ColorScheme {
    if active.t >= 1.0 {
        active.to
    } else if active.t <= 0.0 {
        active.from
    } else {
        m3::lerp_scheme(&active.from, &active.to, active.t)
    }
}

/// Set the active scheme and OS brightness. Returns true when the resolved
/// brightness changed (so the caller can start the live colour tween).
pub fn set_scheme(scheme: ThemeScheme, system_is_dark: bool) -> bool {
    let mut active = active().write().unwrap_or_else(|e| e.into_inner());
    let dark = resolve_dark(scheme, system_is_dark);
    active.scheme = scheme;
    active.system_dark = system_is_dark;
    if active.dark != dark {
        let current = interpolate(&active);
        active.from = current;
        active.to = *m3::scheme(dark);
        active.t = 0.0;
        active.dark = dark;
        true
    } else {
        false
    }
}

/// Set the colour-transition progress (called from the app frame loop).
pub fn set_transition(t: f32) {
    let mut active = active().write().unwrap_or_else(|e| e.into_inner());
    active.t = t.clamp(0.0, 1.0);
}

/// Snap any running colour transition to its destination (boot, reduced
/// motion, tests).
pub fn finish_transition() {
    let mut active = active().write().unwrap_or_else(|e| e.into_inner());
    active.from = active.to;
    active.t = 1.0;
}

/// Copy of the active scheme (interpolated during the live transition).
#[must_use]
pub fn scheme() -> ColorScheme {
    let active = active().read().unwrap_or_else(|e| e.into_inner());
    interpolate(&active)
}

#[must_use]
pub fn active_scheme() -> ThemeScheme {
    active().read().unwrap_or_else(|e| e.into_inner()).scheme
}

#[must_use]
pub fn system_is_dark() -> bool {
    active()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .system_dark
}

#[must_use]
pub fn is_dark() -> bool {
    active().read().unwrap_or_else(|e| e.into_inner()).dark
}

/// Test/helper override that resets the global to a known scheme instantly.
#[cfg(test)]
pub(crate) fn install_scheme(scheme: ThemeScheme, system_is_dark: bool) {
    set_scheme(scheme, system_is_dark);
    finish_transition();
}

/* ------------------------------------------------------------------------- */
/* Color role accessors                                                      */
/* ------------------------------------------------------------------------- */

macro_rules! color_accessor {
    ($($name:ident => $field:ident),* $(,)?) => {
        $(
            #[must_use]
            pub fn $name() -> Color {
                scheme().$field
            }
        )*
    };
}

color_accessor! {
    primary => primary,
    on_primary => on_primary,
    primary_container => primary_container,
    on_primary_container => on_primary_container,
    secondary => secondary,
    on_secondary => on_secondary,
    secondary_container => secondary_container,
    on_secondary_container => on_secondary_container,
    tertiary => tertiary,
    on_tertiary => on_tertiary,
    tertiary_container => tertiary_container,
    on_tertiary_container => on_tertiary_container,
    error => error,
    on_error => on_error,
    error_container => error_container,
    on_error_container => on_error_container,
    surface => surface,
    on_surface => on_surface,
    surface_variant => surface_variant,
    on_surface_variant => on_surface_variant,
    outline => outline,
    outline_variant => outline_variant,
    scrim => scrim,
    inverse_surface => inverse_surface,
    inverse_on_surface => inverse_on_surface,
    inverse_primary => inverse_primary,
    surface_dim => surface_dim,
    surface_bright => surface_bright,
    surface_container_lowest => surface_container_lowest,
    surface_container_low => surface_container_low,
    surface_container => surface_container,
    surface_container_high => surface_container_high,
    surface_container_highest => surface_container_highest,
    shadow_color => shadow,
    surface_tint => surface_tint,
}

/// Text/icon colour for disabled content: `onSurface` at 38%.
#[must_use]
pub fn disabled_content() -> Color {
    with_alpha(on_surface(), state::DISABLED_CONTENT)
}

/// Disabled container: `onSurface` at 12% composited over surface.
#[must_use]
pub fn disabled_container() -> Color {
    m3::blend(surface(), on_surface(), state::DISABLED_CONTAINER)
}

/// M3 state layer composited over a known container.
#[must_use]
pub fn state_layer(base: Color, content: Color, opacity: f32) -> Color {
    m3::blend(base, content, opacity)
}

#[must_use]
pub fn blend(from: Color, to: Color, t: f32) -> Color {
    m3::blend(from, to, t)
}

#[must_use]
pub fn with_alpha(color: Color, alpha: f32) -> Color {
    Color {
        a: color.a * alpha.clamp(0.0, 1.0),
        ..color
    }
}

/* ------------------------------------------------------------------------- */
/* Typography and shape helpers                                              */
/* ------------------------------------------------------------------------- */

/// System sans (iced's sans-serif fallback) with the role's M3 weight.
#[must_use]
pub fn font(role: TypeRole) -> iced::Font {
    iced::Font {
        family: iced::font::Family::SansSerif,
        weight: role.style().weight,
        ..iced::Font::DEFAULT
    }
}

/// Default application font: system sans fallback, no bundled brand typeface.
#[must_use]
pub fn default_font() -> iced::Font {
    iced::Font::DEFAULT
}

/// `Border` with an M3 shape-token radius.
#[must_use]
pub fn rounded(radius: f32) -> Border {
    Border::default().rounded(radius)
}

/// Pill/full shape border helper.
#[must_use]
pub fn full() -> Border {
    Border::default().rounded(m3::shape::FULL)
}

/// Default iced theme for the active M3 baseline scheme.
#[must_use]
pub fn theme() -> Theme {
    let colors = scheme();
    let variant = if is_dark() { "dark" } else { "light" };
    Theme::custom(
        format!("ppipac M3 · {variant}"),
        iced::theme::Palette {
            background: colors.surface,
            text: colors.on_surface,
            primary: colors.primary,
            success: colors.primary,
            warning: colors.tertiary,
            danger: colors.error,
        },
    )
}

/* ------------------------------------------------------------------------- */
/* Containers                                                                */
/* ------------------------------------------------------------------------- */

fn container_bg(background: Color, text_color: Color) -> container::Style {
    container::Style {
        background: Some(Background::Color(background)),
        text_color: Some(text_color),
        ..container::Style::default()
    }
}

pub fn surface_style(_theme: &Theme) -> container::Style {
    container_bg(surface(), on_surface())
}

pub fn surface_container_low_style(_theme: &Theme) -> container::Style {
    container_bg(surface_container_low(), on_surface())
}

pub fn surface_container_style(_theme: &Theme) -> container::Style {
    container_bg(surface_container(), on_surface())
}

pub fn surface_container_high_style(_theme: &Theme) -> container::Style {
    container_bg(surface_container_high(), on_surface())
}

pub fn surface_container_highest_style(_theme: &Theme) -> container::Style {
    container_bg(surface_container_highest(), on_surface())
}

/// Navigation rail / sidebar: `surfaceContainer`, level 0.
pub fn nav_rail_style(_theme: &Theme) -> container::Style {
    container_bg(surface_container(), on_surface())
}

/// Filled card: `surfaceContainerHighest`, level 0, radius 12.
pub fn card_filled(_theme: &Theme) -> container::Style {
    container::Style {
        background: Some(Background::Color(surface_container_highest())),
        text_color: Some(on_surface()),
        border: rounded(m3::shape::MEDIUM),
        ..container::Style::default()
    }
}

/// Elevated card/sheet: `surfaceContainerLow`, level 1, radius 12.
pub fn card_elevated(_theme: &Theme) -> container::Style {
    container::Style {
        background: Some(Background::Color(surface_container_low())),
        text_color: Some(on_surface()),
        border: rounded(m3::shape::MEDIUM),
        shadow: m3::shadow(1),
        ..container::Style::default()
    }
}

/// Outlined card: `surface`, 1dp `outlineVariant`, radius 12.
pub fn card_outlined(_theme: &Theme) -> container::Style {
    container::Style {
        background: Some(Background::Color(surface())),
        text_color: Some(on_surface()),
        border: Border::default()
            .color(outline_variant())
            .width(1.0)
            .rounded(m3::shape::MEDIUM),
        ..container::Style::default()
    }
}

/// Modal side sheet / details drawer: `surfaceContainerLow`, level 1,
/// radius 16 on the edge touching the screen (the left edge for a right-hand
/// drawer).
pub fn drawer_style(fade: f32) -> impl Fn(&Theme) -> container::Style {
    let fade = fade.clamp(0.0, 1.0);
    move |_theme: &Theme| container::Style {
        background: Some(Background::Color(with_alpha(surface_container_low(), fade))),
        text_color: Some(with_alpha(on_surface(), fade)),
        border: Border {
            color: Color::TRANSPARENT,
            width: 0.0,
            radius: iced::border::Radius {
                top_left: m3::shape::LARGE,
                bottom_left: m3::shape::LARGE,
                top_right: 0.0,
                bottom_right: 0.0,
            },
        },
        shadow: m3::shadow(1),
        ..container::Style::default()
    }
}

/// Dialog container: `surfaceContainerHigh`, radius 28, level 3, optional
/// entrance/exit fade (1 = fully entered).
pub fn dialog_style(fade: f32) -> impl Fn(&Theme) -> container::Style {
    let fade = fade.clamp(0.0, 1.0);
    move |_theme: &Theme| container::Style {
        background: Some(Background::Color(with_alpha(
            surface_container_high(),
            fade,
        ))),
        text_color: Some(with_alpha(on_surface(), fade)),
        border: rounded(m3::shape::EXTRA_LARGE),
        shadow: m3::shadow(3),
        ..container::Style::default()
    }
}

/// Snackbar container: `inverseSurface`, radius 4, level 3.
pub fn snackbar_style(fade: f32) -> impl Fn(&Theme) -> container::Style {
    let fade = fade.clamp(0.0, 1.0);
    move |_theme: &Theme| container::Style {
        background: Some(Background::Color(with_alpha(inverse_surface(), fade))),
        text_color: Some(with_alpha(inverse_on_surface(), fade)),
        border: rounded(m3::shape::EXTRA_SMALL),
        shadow: m3::shadow(3),
        ..container::Style::default()
    }
}

/// Modal scrim: `scrim` at 32% opacity (scaled by an optional fade).
pub fn scrim_style(fade: f32) -> impl Fn(&Theme) -> container::Style {
    let fade = fade.clamp(0.0, 1.0);
    move |_theme: &Theme| container::Style {
        background: Some(Background::Color(with_alpha(scrim(), state::SCRIM * fade))),
        ..container::Style::default()
    }
}

/// Tooltip: `inverseSurface`/`inverseOnSurface`, radius 4, no elevation.
#[allow(dead_code)]
pub fn tooltip(_theme: &Theme) -> container::Style {
    container::Style {
        background: Some(Background::Color(inverse_surface())),
        text_color: Some(inverse_on_surface()),
        border: rounded(m3::shape::EXTRA_SMALL),
        ..container::Style::default()
    }
}

/* ------------------------------------------------------------------------- */
/* Buttons                                                                   */
/* ------------------------------------------------------------------------- */

fn button_style(
    background: Option<Color>,
    text_color: Color,
    border: Border,
    shadow: Shadow,
) -> button::Style {
    button::Style {
        background: background.map(Background::Color),
        text_color,
        border,
        shadow,
        snap: true,
    }
}

/// Filled button: `primary`/`onPrimary`, pill, level 0, state layers on
/// `onPrimary`.
pub fn filled_button(_theme: &Theme, status: button::Status) -> button::Style {
    let border = full();
    match status {
        button::Status::Hovered => button_style(
            Some(state_layer(primary(), on_primary(), state::HOVER)),
            on_primary(),
            border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(state_layer(primary(), on_primary(), state::PRESSED)),
            on_primary(),
            border,
            Shadow::default(),
        ),
        button::Status::Disabled => button_style(
            Some(disabled_container()),
            disabled_content(),
            border,
            Shadow::default(),
        ),
        button::Status::Active => {
            button_style(Some(primary()), on_primary(), border, Shadow::default())
        }
    }
}

/// Tonal button: `secondaryContainer`/`onSecondaryContainer`, pill.
pub fn tonal_button(_theme: &Theme, status: button::Status) -> button::Style {
    let border = full();
    match status {
        button::Status::Hovered => button_style(
            Some(state_layer(
                secondary_container(),
                on_secondary_container(),
                state::HOVER,
            )),
            on_secondary_container(),
            border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(state_layer(
                secondary_container(),
                on_secondary_container(),
                state::PRESSED,
            )),
            on_secondary_container(),
            border,
            Shadow::default(),
        ),
        button::Status::Disabled => button_style(
            Some(disabled_container()),
            disabled_content(),
            border,
            Shadow::default(),
        ),
        button::Status::Active => button_style(
            Some(secondary_container()),
            on_secondary_container(),
            border,
            Shadow::default(),
        ),
    }
}

/// Outlined button: transparent/`primary`, 1dp `outline`, pill.
pub fn outlined_button(_theme: &Theme, status: button::Status) -> button::Style {
    let base_border = Border::default()
        .color(outline())
        .width(1.0)
        .rounded(m3::shape::FULL);
    match status {
        button::Status::Hovered => button_style(
            Some(with_alpha(primary(), state::HOVER)),
            primary(),
            base_border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(with_alpha(primary(), state::PRESSED)),
            primary(),
            base_border,
            Shadow::default(),
        ),
        button::Status::Disabled => button_style(
            None,
            disabled_content(),
            base_border.color(m3::blend(
                surface(),
                on_surface(),
                state::DISABLED_CONTAINER,
            )),
            Shadow::default(),
        ),
        button::Status::Active => button_style(None, primary(), base_border, Shadow::default()),
    }
}

/// Elevated button: `surfaceContainerLow`/`primary`, level 1 rest, 2 hover.
pub fn elevated_button(_theme: &Theme, status: button::Status) -> button::Style {
    let border = full();
    match status {
        button::Status::Hovered => button_style(
            Some(state_layer(
                surface_container_low(),
                primary(),
                state::HOVER,
            )),
            primary(),
            border,
            m3::shadow(2),
        ),
        button::Status::Pressed => button_style(
            Some(state_layer(
                surface_container_low(),
                primary(),
                state::PRESSED,
            )),
            primary(),
            border,
            m3::shadow(1),
        ),
        button::Status::Disabled => button_style(
            Some(disabled_container()),
            disabled_content(),
            border,
            Shadow::default(),
        ),
        button::Status::Active => button_style(
            Some(surface_container_low()),
            primary(),
            border,
            m3::shadow(1),
        ),
    }
}

/// Text button: transparent/`primary`, pill, state layers on `primary`.
pub fn text_button(_theme: &Theme, status: button::Status) -> button::Style {
    let border = full();
    match status {
        button::Status::Hovered => button_style(
            Some(with_alpha(primary(), state::HOVER)),
            primary(),
            border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(with_alpha(primary(), state::PRESSED)),
            primary(),
            border,
            Shadow::default(),
        ),
        button::Status::Disabled => {
            button_style(None, disabled_content(), border, Shadow::default())
        }
        button::Status::Active => button_style(None, primary(), border, Shadow::default()),
    }
}

/// Text/icon button on a normal surface that keeps `onSurfaceVariant` content
/// (navigation rail / quiet chrome actions).
pub fn nav_button(_theme: &Theme, status: button::Status) -> button::Style {
    let border = full();
    match status {
        button::Status::Hovered => button_style(
            Some(with_alpha(on_surface(), state::HOVER)),
            on_surface(),
            border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(with_alpha(on_surface(), state::PRESSED)),
            on_surface(),
            border,
            Shadow::default(),
        ),
        button::Status::Disabled => {
            button_style(None, disabled_content(), border, Shadow::default())
        }
        button::Status::Active => button_style(None, on_surface(), border, Shadow::default()),
    }
}

/// Quiet text button on an incoming/outgoing bubble: content is the bubble
/// text role, state layers use that role.
pub fn button_on_bubble(
    outgoing: bool,
) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let content = if outgoing {
            on_primary_container()
        } else {
            on_surface_variant()
        };
        let border = full();
        match status {
            button::Status::Hovered => button_style(
                Some(with_alpha(content, state::HOVER)),
                content,
                border,
                Shadow::default(),
            ),
            button::Status::Pressed => button_style(
                Some(with_alpha(content, state::PRESSED)),
                content,
                border,
                Shadow::default(),
            ),
            button::Status::Disabled => button_style(
                None,
                with_alpha(content, state::DISABLED_CONTENT),
                border,
                Shadow::default(),
            ),
            button::Status::Active => button_style(None, content, border, Shadow::default()),
        }
    }
}

/// M3 navigation rail item: selected uses the `secondaryContainer` pill
/// indicator with `onSecondaryContainer`; unselected content is
/// `onSurfaceVariant` with hover/pressed state layers.
pub fn nav_indicator(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let border = full();
        let base = if selected {
            secondary_container()
        } else {
            surface_container()
        };
        let content = if selected {
            on_secondary_container()
        } else {
            on_surface_variant()
        };
        match status {
            button::Status::Hovered => button_style(
                Some(if selected {
                    state_layer(base, content, state::HOVER)
                } else {
                    with_alpha(on_surface(), state::HOVER)
                }),
                content,
                border,
                Shadow::default(),
            ),
            button::Status::Pressed => button_style(
                Some(if selected {
                    state_layer(base, content, state::PRESSED)
                } else {
                    with_alpha(on_surface(), state::PRESSED)
                }),
                content,
                border,
                Shadow::default(),
            ),
            button::Status::Disabled => {
                button_style(None, disabled_content(), border, Shadow::default())
            }
            button::Status::Active => {
                if selected {
                    button_style(Some(base), content, border, Shadow::default())
                } else {
                    button_style(None, content, border, Shadow::default())
                }
            }
        }
    }
}

/// Snackbar action text button (`inversePrimary` on `inverseSurface`).
pub fn snackbar_action(_theme: &Theme, status: button::Status) -> button::Style {
    let border = full();
    match status {
        button::Status::Hovered => button_style(
            Some(with_alpha(inverse_primary(), state::HOVER)),
            inverse_primary(),
            border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(with_alpha(inverse_primary(), state::PRESSED)),
            inverse_primary(),
            border,
            Shadow::default(),
        ),
        button::Status::Disabled => button_style(
            None,
            with_alpha(inverse_primary(), state::DISABLED_CONTENT),
            border,
            Shadow::default(),
        ),
        button::Status::Active => button_style(None, inverse_primary(), border, Shadow::default()),
    }
}

/// Destructive filled button: `error`/`onError`.
pub fn danger_button(_theme: &Theme, status: button::Status) -> button::Style {
    let border = full();
    match status {
        button::Status::Hovered => button_style(
            Some(state_layer(error(), on_error(), state::HOVER)),
            on_error(),
            border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(state_layer(error(), on_error(), state::PRESSED)),
            on_error(),
            border,
            Shadow::default(),
        ),
        button::Status::Disabled => button_style(
            Some(disabled_container()),
            disabled_content(),
            border,
            Shadow::default(),
        ),
        button::Status::Active => {
            button_style(Some(error()), on_error(), border, Shadow::default())
        }
    }
}

/// Destructive outlined button: transparent/`error`, 1dp `error` border.
pub fn danger_outlined_button(_theme: &Theme, status: button::Status) -> button::Style {
    let border = Border::default()
        .color(error())
        .width(1.0)
        .rounded(m3::shape::FULL);
    match status {
        button::Status::Hovered => button_style(
            Some(with_alpha(error(), state::HOVER)),
            error(),
            border,
            Shadow::default(),
        ),
        button::Status::Pressed => button_style(
            Some(with_alpha(error(), state::PRESSED)),
            error(),
            border,
            Shadow::default(),
        ),
        button::Status::Disabled => button_style(
            None,
            disabled_content(),
            border.color(m3::blend(
                surface(),
                on_surface(),
                state::DISABLED_CONTAINER,
            )),
            Shadow::default(),
        ),
        button::Status::Active => button_style(None, error(), border, Shadow::default()),
    }
}

/// M3 list item / chat row: selected `secondaryContainer`/`onSecondaryContainer`;
/// unselected transparent/`onSurface` with hover 8% and pressed 10% layers.
pub fn chat_row(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let shape = rounded(m3::shape::MEDIUM);
        let content = if selected {
            on_secondary_container()
        } else {
            on_surface()
        };
        let base = if selected {
            secondary_container()
        } else {
            surface()
        };
        let background = match status {
            button::Status::Hovered => {
                if selected {
                    state_layer(base, content, state::HOVER)
                } else {
                    state_layer(base, on_surface(), state::HOVER)
                }
            }
            button::Status::Pressed => {
                if selected {
                    state_layer(base, content, state::PRESSED)
                } else {
                    state_layer(base, on_surface(), state::PRESSED)
                }
            }
            button::Status::Disabled => base,
            button::Status::Active => base,
        };
        button::Style {
            background: if selected || !matches!(status, button::Status::Active) {
                Some(Background::Color(background))
            } else {
                None
            },
            text_color: if matches!(status, button::Status::Disabled) {
                disabled_content()
            } else {
                content
            },
            border: shape,
            shadow: Shadow::default(),
            snap: true,
        }
    }
}

/// M3 filter chip / segmented option. Selected is `secondaryContainer` /
/// `onSecondaryContainer`; unselected is `surface` with 1dp `outline`.
pub fn choice(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let base = if selected {
            secondary_container()
        } else {
            surface()
        };
        let content = if selected {
            on_secondary_container()
        } else {
            on_surface_variant()
        };
        let border = if selected {
            Border::default().rounded(m3::shape::SMALL)
        } else {
            Border::default()
                .color(outline())
                .width(1.0)
                .rounded(m3::shape::SMALL)
        };
        match status {
            button::Status::Hovered => button_style(
                Some(if selected {
                    state_layer(base, content, state::HOVER)
                } else {
                    with_alpha(on_surface_variant(), state::HOVER)
                }),
                content,
                border,
                Shadow::default(),
            ),
            button::Status::Pressed => button_style(
                Some(if selected {
                    state_layer(base, content, state::PRESSED)
                } else {
                    with_alpha(on_surface_variant(), state::PRESSED)
                }),
                content,
                border,
                Shadow::default(),
            ),
            button::Status::Disabled => button_style(
                Some(disabled_container()),
                disabled_content(),
                border,
                Shadow::default(),
            ),
            button::Status::Active => {
                if selected {
                    button_style(Some(base), content, border, Shadow::default())
                } else {
                    button_style(None, content, border, Shadow::default())
                }
            }
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Inputs                                                                    */
/* ------------------------------------------------------------------------- */

/// Outlined text field: transparent/`surface`, 1dp `outline`, 2dp `primary`
/// when focused, radius 4 (`extraSmall`), disabled container 12%/content 38%.
pub fn field(_theme: &Theme, status: text_input::Status) -> text_input::Style {
    let (border, background) = match status {
        text_input::Status::Focused { .. } => (
            Border::default()
                .color(primary())
                .width(2.0)
                .rounded(m3::shape::EXTRA_SMALL),
            surface(),
        ),
        text_input::Status::Hovered => (
            Border::default()
                .color(on_surface())
                .width(1.0)
                .rounded(m3::shape::EXTRA_SMALL),
            surface(),
        ),
        text_input::Status::Disabled => (
            Border::default()
                .color(m3::blend(
                    surface(),
                    on_surface(),
                    state::DISABLED_CONTAINER,
                ))
                .width(1.0)
                .rounded(m3::shape::EXTRA_SMALL),
            disabled_container(),
        ),
        text_input::Status::Active => (
            Border::default()
                .color(outline())
                .width(1.0)
                .rounded(m3::shape::EXTRA_SMALL),
            surface(),
        ),
    };
    let disabled = matches!(status, text_input::Status::Disabled);
    text_input::Style {
        background: Background::Color(background),
        border,
        icon: if disabled {
            disabled_content()
        } else {
            on_surface_variant()
        },
        placeholder: if disabled {
            disabled_content()
        } else {
            on_surface_variant()
        },
        value: if disabled {
            disabled_content()
        } else {
            on_surface()
        },
        selection: with_alpha(primary_container(), 0.75),
    }
}

/// Filled multi-line composer field: `surfaceContainerHighest`, radius 4,
/// focused 2dp `primary`.
pub fn editor(_theme: &Theme, status: text_editor::Status) -> text_editor::Style {
    let (border, background) = match status {
        text_editor::Status::Focused { .. } => (
            Border::default()
                .color(primary())
                .width(2.0)
                .rounded(m3::shape::EXTRA_SMALL),
            surface_container_highest(),
        ),
        text_editor::Status::Hovered => (
            Border::default()
                .color(outline())
                .width(1.0)
                .rounded(m3::shape::EXTRA_SMALL),
            surface_container_highest(),
        ),
        text_editor::Status::Disabled => (
            Border::default()
                .color(m3::blend(
                    surface(),
                    on_surface(),
                    state::DISABLED_CONTAINER,
                ))
                .width(1.0)
                .rounded(m3::shape::EXTRA_SMALL),
            disabled_container(),
        ),
        text_editor::Status::Active => (
            Border::default().rounded(m3::shape::EXTRA_SMALL),
            surface_container_highest(),
        ),
    };
    let disabled = matches!(status, text_editor::Status::Disabled);
    text_editor::Style {
        background: Background::Color(background),
        border,
        placeholder: if disabled {
            disabled_content()
        } else {
            on_surface_variant()
        },
        value: if disabled {
            disabled_content()
        } else {
            on_surface()
        },
        selection: with_alpha(primary_container(), 0.75),
    }
}

/// M3 search bar: `surfaceContainerHigh`, pill radius 28, focused 2dp
/// `primary`.
pub fn search(_theme: &Theme, status: text_input::Status) -> text_input::Style {
    let (border, background) = match status {
        text_input::Status::Focused { .. } => (
            Border::default()
                .color(primary())
                .width(2.0)
                .rounded(m3::shape::FULL),
            surface_container_high(),
        ),
        text_input::Status::Disabled => (
            Border::default()
                .color(m3::blend(
                    surface(),
                    on_surface(),
                    state::DISABLED_CONTAINER,
                ))
                .width(1.0)
                .rounded(m3::shape::FULL),
            disabled_container(),
        ),
        _ => (
            Border::default().rounded(m3::shape::FULL),
            surface_container_high(),
        ),
    };
    let disabled = matches!(status, text_input::Status::Disabled);
    text_input::Style {
        background: Background::Color(background),
        border,
        icon: if disabled {
            disabled_content()
        } else {
            on_surface_variant()
        },
        placeholder: if disabled {
            disabled_content()
        } else {
            on_surface_variant()
        },
        value: if disabled {
            disabled_content()
        } else {
            on_surface()
        },
        selection: with_alpha(primary_container(), 0.75),
    }
}

/// M3 switch: track 52x32, thumb 24/28, pill.
pub fn toggler_style(_theme: &Theme, status: toggler::Status) -> toggler::Style {
    let (toggled, disabled) = match status {
        toggler::Status::Active { is_toggled } => (is_toggled, false),
        toggler::Status::Hovered { is_toggled } => (is_toggled, false),
        toggler::Status::Disabled { is_toggled } => (is_toggled, true),
    };
    let track = match (toggled, disabled) {
        (_, true) => disabled_container(),
        (true, false) => primary(),
        (false, false) => surface_container_highest(),
    };
    let track_border = match (toggled, disabled) {
        (_, true) => disabled_container(),
        (true, false) => primary(),
        (false, false) => outline(),
    };
    let thumb = match (toggled, disabled) {
        (_, true) => disabled_content(),
        (true, false) => on_primary(),
        (false, false) => outline(),
    };
    toggler::Style {
        background: Background::Color(track),
        background_border_width: 2.0,
        background_border_color: track_border,
        foreground: Background::Color(thumb),
        foreground_border_width: 0.0,
        foreground_border_color: thumb,
        text_color: Some(if disabled {
            disabled_content()
        } else {
            on_surface()
        }),
        border_radius: Some(iced::border::Radius::new(m3::shape::FULL)),
        padding_ratio: 0.18,
    }
}

/* ------------------------------------------------------------------------- */
/* Scrollbars, rules, progress                                               */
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
            background: Background::Color(if hovered {
                on_surface_variant()
            } else {
                outline_variant()
            }),
            border: Border::default().rounded(m3::shape::FULL),
        },
    };
    scrollable::Style {
        container: container::Style::default(),
        vertical_rail: rail,
        horizontal_rail: rail,
        gap: None,
        auto_scroll: scrollable::AutoScroll {
            background: Background::Color(surface_container_high()),
            border: Border::default()
                .color(outline_variant())
                .width(1.0)
                .rounded(m3::shape::FULL),
            shadow: Shadow::default(),
            icon: on_surface_variant(),
        },
    }
}

pub fn rule_line(_theme: &Theme) -> iced::widget::rule::Style {
    iced::widget::rule::Style {
        color: outline_variant(),
        radius: 0.0.into(),
        fill_mode: iced::widget::rule::FillMode::Full,
        snap: true,
    }
}

pub fn progress(_theme: &Theme) -> iced::widget::progress_bar::Style {
    iced::widget::progress_bar::Style {
        background: Background::Color(surface_container_highest()),
        bar: Background::Color(primary()),
        border: Border::default().rounded(m3::shape::FULL),
    }
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;

    fn test_lock() -> std::sync::MutexGuard<'static, ()> {
        static LOCK: OnceLock<std::sync::Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| std::sync::Mutex::new(()))
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    #[test]
    fn scheme_resolution_uses_system_fallback_light() {
        let _guard = test_lock();
        assert_eq!(resolve_dark(ThemeScheme::System, false), false);
        assert_eq!(resolve_dark(ThemeScheme::System, true), true);
        assert_eq!(resolve_dark(ThemeScheme::Light, true), false);
        assert_eq!(resolve_dark(ThemeScheme::Dark, false), true);
        install_scheme(ThemeScheme::System, false);
        assert!(!is_dark());
        assert_eq!(surface(), m3::LIGHT.surface);
        assert_eq!(on_surface(), m3::LIGHT.on_surface);
    }

    #[test]
    fn scheme_switch_and_live_tween_update_active_roles() {
        let _guard = test_lock();
        install_scheme(ThemeScheme::Light, false);
        assert_eq!(surface(), m3::LIGHT.surface);
        assert!(set_scheme(ThemeScheme::Dark, false));
        assert!(is_dark());
        set_transition(0.0);
        assert_eq!(surface(), m3::LIGHT.surface);
        set_transition(0.5);
        let mid = surface();
        assert_ne!(mid, m3::LIGHT.surface);
        assert_ne!(mid, m3::DARK.surface);
        finish_transition();
        assert_eq!(surface(), m3::DARK.surface);
        assert_eq!(on_primary_container(), m3::DARK.on_primary_container);

        // System with unknown OS brightness falls back to Light.
        assert!(set_scheme(ThemeScheme::System, false));
        finish_transition();
        assert_eq!(surface(), m3::LIGHT.surface);
        // System follows the OS when it reports dark.
        assert!(set_scheme(ThemeScheme::System, true));
        finish_transition();
        assert_eq!(surface(), m3::DARK.surface);
        install_scheme(ThemeScheme::System, false);
    }

    #[test]
    fn helpers_use_m3_tokens_not_hardcoded_roles() {
        let _guard = test_lock();
        install_scheme(ThemeScheme::Light, false);
        assert_eq!(primary(), m3::LIGHT.primary);
        assert_eq!(secondary_container(), m3::LIGHT.secondary_container);
        assert_eq!(error(), m3::LIGHT.error);
        assert_eq!(outline_variant(), m3::LIGHT.outline_variant);
        assert_eq!(inverse_surface(), m3::LIGHT.inverse_surface);
        assert_eq!(
            state_layer(surface(), on_surface(), state::HOVER),
            m3::blend(m3::LIGHT.surface, m3::LIGHT.on_surface, 0.08)
        );
        install_scheme(ThemeScheme::System, false);
    }

    #[test]
    fn fonts_are_system_sans_with_role_weights() {
        assert_eq!(
            font(TypeRole::TitleMedium).family,
            iced::font::Family::SansSerif
        );
        assert_eq!(
            font(TypeRole::TitleMedium).weight,
            iced::font::Weight::Medium
        );
        assert_eq!(font(TypeRole::BodyLarge).weight, iced::font::Weight::Normal);
        assert_eq!(default_font().family, iced::font::Family::SansSerif);
        assert_eq!(rounded(m3::shape::SMALL).radius.top_left, m3::shape::SMALL);
        assert_eq!(full().radius.top_left, m3::shape::FULL);
    }
}
