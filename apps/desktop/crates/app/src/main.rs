//! ppipac desktop — a native Rust client built with iced 0.14.

// A GUI binary must not allocate a console window on Windows. Debug builds keep
// the console so eprintln!/panics stay visible in the terminal.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod qr;
mod sound;
mod theme;

use iced::{window, Font, Size};

const UI_FONT: &[u8] = include_bytes!("../../../assets/fonts/FamiljenGrotesk-Variable.ttf");
const READING_FONT: &[u8] = include_bytes!("../../../assets/fonts/Literata-Variable.ttf");
const READING_ITALIC_FONT: &[u8] =
    include_bytes!("../../../assets/fonts/Literata-Italic-Variable.ttf");

fn main() -> iced::Result {
    iced::application(app::App::boot, app::App::update, app::App::view)
        .title(app::App::title)
        .theme(|_state: &app::App| theme::theme())
        .subscription(app::App::subscription)
        .window(window::Settings {
            size: Size::new(1280.0, 800.0),
            min_size: Some(Size::new(960.0, 600.0)),
            position: window::Position::Centered,
            exit_on_close_request: true,
            ..window::Settings::default()
        })
        .font(UI_FONT)
        .font(READING_FONT)
        .font(READING_ITALIC_FONT)
        .default_font(Font {
            family: iced::font::Family::Name(theme::FONT_UI),
            ..Font::DEFAULT
        })
        .antialiasing(true)
        .run()
}
