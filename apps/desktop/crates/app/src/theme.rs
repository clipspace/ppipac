//! The ppipac visual system for the native client.
//!
//! Racing green, cream and brass — the same palette as the ClipSpace showcase
//! and `apps/web/app/globals.css`. Rules are structure; there are no floating
//! cards or shadows. Dark is the only theme.

use iced::widget::{button, container, scrollable, text_editor, text_input, toggler};
use iced::{Background, Border, Color, Shadow, Theme};

/* ------------------------------------------------------------------------- */
/* Palette                                                                   */
/* ------------------------------------------------------------------------- */

pub const PAPER: Color = Color::from_rgb8(0x13, 0x1F, 0x1A);
pub const PAPER_SUNK: Color = Color::from_rgb8(0x0F, 0x18, 0x13);
pub const PAPER_RAISED: Color = Color::from_rgb8(0x1B, 0x2A, 0x23);
pub const INK: Color = Color::from_rgb8(0xF2, 0xED, 0xE0);
pub const MOSS: Color = Color::from_rgb8(0x9D, 0xAA, 0x9F);
/// Cream hairline: 10% cream, as in ClipSpace's `--line`.
pub const RULE: Color = Color::from_rgba8(0xF2, 0xED, 0xE0, 26.0 / 255.0);
/// A stronger cream line for pressed states and non-text boundaries.
pub const RULE_STRONG: Color = Color::from_rgba8(0xF2, 0xED, 0xE0, 51.0 / 255.0);
pub const EDGE: Color = Color::from_rgb8(0x7D, 0x8F, 0x82);
pub const SIGNAL: Color = Color::from_rgb8(0xD9, 0xA4, 0x41);
pub const WASH: Color = Color::from_rgb8(0x22, 0x33, 0x2B);
pub const DANGER: Color = Color::from_rgb8(0xE8, 0x89, 0x7D);
pub const SPINE: Color = Color::from_rgb8(0x0B, 0x15, 0x11);
pub const SPINE_INK: Color = Color::from_rgb8(0xF2, 0xED, 0xE0);
pub const SPINE_SOFT: Color = Color::from_rgb8(0x9D, 0xAA, 0x9F);
pub const SPINE_SIGNAL: Color = Color::from_rgb8(0xE5, 0xB4, 0x55);

pub const RADIUS_CONTROL: u32 = 6;

/// The desktop bundle still ships Familjen Grotesk and Literata; swapping in
/// Bricolage Grotesque + Instrument Sans needs the matching TTF assets and is
/// left for the desktop font pass. The palette is unified now.
pub const FONT_UI: &str = "Familjen Grotesk";
pub const FONT_READING: &str = "Literata";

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

/// Custom theme. Widget styles below override everything visual; the palette
/// keeps default text/selection coherent where a style is not supplied.
#[must_use]
pub fn theme() -> Theme {
    Theme::custom(
        "ppipac racing green",
        iced::theme::Palette {
            background: PAPER,
            text: INK,
            primary: SIGNAL,
            success: MOSS,
            warning: SIGNAL,
            danger: DANGER,
        },
    )
}

/* ------------------------------------------------------------------------- */
/* Containers                                                                */
/* ------------------------------------------------------------------------- */

fn surface(background: Color) -> container::Style {
    container::Style {
        background: Some(Background::Color(background)),
        text_color: Some(INK),
        ..container::Style::default()
    }
}

pub fn paper(_theme: &Theme) -> container::Style {
    surface(PAPER)
}

pub fn paper_raised(_theme: &Theme) -> container::Style {
    surface(PAPER_RAISED)
}

pub fn sunk(_theme: &Theme) -> container::Style {
    surface(PAPER_SUNK)
}

pub fn spine(_theme: &Theme) -> container::Style {
    container::Style {
        background: Some(Background::Color(SPINE)),
        text_color: Some(SPINE_INK),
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
        button::Status::Hovered => button_surface(Some(WASH), INK, Border::default()),
        button::Status::Pressed => button_surface(Some(RULE_STRONG), INK, Border::default()),
        button::Status::Disabled => button_surface(None, with_alpha(MOSS, 0.6), Border::default()),
        button::Status::Active => button_surface(None, INK, Border::default()),
    }
}

pub fn ghost_on_spine(_theme: &Theme, status: button::Status) -> button::Style {
    let border = Border::default();
    match status {
        button::Status::Hovered => button_surface(
            Some(Color::from_rgba8(255, 255, 255, 0.07)),
            SPINE_INK,
            border,
        ),
        button::Status::Pressed => button_surface(
            Some(Color::from_rgba8(255, 255, 255, 0.12)),
            SPINE_INK,
            border,
        ),
        button::Status::Disabled => button_surface(None, with_alpha(SPINE_SOFT, 0.5), border),
        button::Status::Active => button_surface(None, SPINE_INK, border),
    }
}

pub fn primary(_theme: &Theme, status: button::Status) -> button::Style {
    let background = match status {
        button::Status::Hovered => Some(Color::from_rgb8(0xE5, 0xB4, 0x55)),
        button::Status::Pressed => Some(Color::from_rgb8(0xC2, 0x92, 0x37)),
        button::Status::Disabled => Some(with_alpha(SIGNAL, 0.4)),
        button::Status::Active => Some(SIGNAL),
    };
    button_surface(background, PAPER, Border::default().rounded(RADIUS_CONTROL))
}

pub fn secondary(_theme: &Theme, status: button::Status) -> button::Style {
    let border = Border::default().color(EDGE).width(1).rounded(RADIUS_CONTROL);
    match status {
        button::Status::Hovered => button_surface(Some(WASH), INK, border),
        button::Status::Pressed => button_surface(Some(RULE_STRONG), INK, border),
        button::Status::Disabled => button_surface(None, with_alpha(MOSS, 0.5), border.color(RULE)),
        button::Status::Active => button_surface(None, INK, border),
    }
}

pub fn danger(_theme: &Theme, status: button::Status) -> button::Style {
    match status {
        button::Status::Hovered => button_surface(
            Some(Color::from_rgb8(0xF1, 0xA0, 0x93)),
            PAPER,
            Border::default(),
        ),
        button::Status::Pressed => button_surface(
            Some(Color::from_rgb8(0xD9, 0x6F, 0x5C)),
            PAPER,
            Border::default(),
        ),
        button::Status::Disabled => {
            button_surface(Some(with_alpha(DANGER, 0.4)), PAPER, Border::default())
        }
        button::Status::Active => button_surface(Some(DANGER), PAPER, Border::default()),
    }
}

pub fn danger_outline(_theme: &Theme, status: button::Status) -> button::Style {
    let border = Border::default().color(DANGER).width(1).rounded(RADIUS_CONTROL);
    match status {
        button::Status::Hovered => button_surface(
            Some(Color::from_rgba8(0xE8, 0x89, 0x7D, 0.12)),
            DANGER,
            border,
        ),
        button::Status::Pressed => button_surface(
            Some(Color::from_rgba8(0xE8, 0x89, 0x7D, 0.22)),
            DANGER,
            border,
        ),
        button::Status::Disabled => button_surface(None, with_alpha(DANGER, 0.5), border),
        button::Status::Active => button_surface(None, DANGER, border),
    }
}

/// A chat-list row: no card, only a hover wash and a left signal rule for the
/// selected conversation.
pub fn chat_row(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let hovered = matches!(status, button::Status::Hovered | button::Status::Pressed);
        button::Style {
            background: if selected {
                Some(Background::Color(WASH))
            } else if hovered {
                Some(Background::Color(Color::from_rgba8(0xF2, 0xED, 0xE0, 0.06)))
            } else {
                None
            },
            text_color: INK,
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
        text_input::Status::Focused { .. } => {
            Border::default().color(SIGNAL).width(1).rounded(RADIUS_CONTROL)
        }
        text_input::Status::Hovered => {
            Border::default().color(EDGE).width(1).rounded(RADIUS_CONTROL)
        }
        text_input::Status::Disabled => {
            Border::default().color(RULE).width(1).rounded(RADIUS_CONTROL)
        }
        text_input::Status::Active => {
            Border::default().color(EDGE).width(1).rounded(RADIUS_CONTROL)
        }
    };
    text_input::Style {
        background: Background::Color(PAPER_RAISED),
        border,
        icon: MOSS,
        placeholder: MOSS,
        value: INK,
        selection: with_alpha(SIGNAL, 0.25),
    }
}

pub fn editor(_theme: &Theme, status: text_editor::Status) -> text_editor::Style {
    let border = match status {
        text_editor::Status::Focused { .. } => {
            Border::default().color(SIGNAL).width(1).rounded(RADIUS_CONTROL)
        }
        text_editor::Status::Hovered => {
            Border::default().color(EDGE).width(1).rounded(RADIUS_CONTROL)
        }
        text_editor::Status::Disabled => {
            Border::default().color(RULE).width(1).rounded(RADIUS_CONTROL)
        }
        text_editor::Status::Active => {
            Border::default().color(RULE).width(1).rounded(RADIUS_CONTROL)
        }
    };
    text_editor::Style {
        background: Background::Color(PAPER_RAISED),
        border,
        placeholder: MOSS,
        value: INK,
        selection: with_alpha(SIGNAL, 0.25),
    }
}

pub fn search(_theme: &Theme, status: text_input::Status) -> text_input::Style {
    let mut style = field(_theme, status);
    style.background = Background::Color(PAPER);
    style
}

pub fn toggler_style(_theme: &Theme, status: toggler::Status) -> toggler::Style {
    let active = matches!(
        status,
        toggler::Status::Active { is_toggled: true }
            | toggler::Status::Hovered { is_toggled: true }
    );
    toggler::Style {
        background: Background::Color(if active { SIGNAL } else { RULE }),
        background_border_width: 1.0,
        background_border_color: if active { SIGNAL } else { EDGE },
        foreground: Background::Color(PAPER),
        foreground_border_width: 0.0,
        foreground_border_color: PAPER,
        text_color: Some(INK),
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
            background: Background::Color(if hovered { MOSS } else { RULE_STRONG }),
            border: Border::default().rounded(8),
        },
    };
    scrollable::Style {
        container: container::Style::default(),
        vertical_rail: rail,
        horizontal_rail: rail,
        gap: None,
        auto_scroll: scrollable::AutoScroll {
            background: Background::Color(with_alpha(PAPER, 0.92)),
            border: Border::default().color(RULE).width(1).rounded(u32::MAX),
            shadow: Shadow::default(),
            icon: MOSS,
        },
    }
}

/* ------------------------------------------------------------------------- */
/* Rules, progress, and choices                                              */
/* ------------------------------------------------------------------------- */

pub fn rule_line(_theme: &Theme) -> iced::widget::rule::Style {
    iced::widget::rule::Style {
        color: RULE,
        radius: 0.0.into(),
        fill_mode: iced::widget::rule::FillMode::Full,
        snap: true,
    }
}

pub fn progress(_theme: &Theme) -> iced::widget::progress_bar::Style {
    iced::widget::progress_bar::Style {
        background: Background::Color(RULE),
        bar: Background::Color(SIGNAL),
        border: Border::default().rounded(RADIUS_CONTROL),
    }
}

pub fn choice(selected: bool) -> impl Fn(&Theme, button::Status) -> button::Style + 'static {
    move |_theme, status| {
        let hovered = matches!(status, button::Status::Hovered | button::Status::Pressed);
        button::Style {
            background: Some(Background::Color(if selected {
                WASH
            } else if hovered {
                PAPER_RAISED
            } else {
                PAPER
            })),
            text_color: INK,
            border: Border::default()
                .color(if selected { SIGNAL } else { EDGE })
                .width(1)
                .rounded(RADIUS_CONTROL),
            shadow: Shadow::default(),
            snap: true,
        }
    }
}
