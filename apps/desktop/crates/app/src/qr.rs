//! Small canvas programs: QR pairing codes and typing dots.

use iced::widget::canvas::{self, Frame, Geometry, Path};
use iced::{mouse, Color, Point, Rectangle, Renderer, Size, Theme};

use crate::theme;
use crate::voice;

/// A scannable code keeps dark modules on a light quiet zone in every
/// appearance mode — cameras do not follow the shell's palette.
const SCAN_PAPER: Color = Color::from_rgb8(0xFF, 0xFF, 0xFF);
const SCAN_INK: Color = Color::from_rgb8(0x11, 0x1B, 0x21);

pub struct QrCanvas {
    pub modules: Vec<bool>,
    pub side: usize,
    /// 0 = hidden, 1 = fully revealed.
    pub reveal: f32,
}

impl QrCanvas {
    #[must_use]
    pub fn new(payload: &str) -> Option<Self> {
        let code = qrcode::QrCode::new(payload.as_bytes()).ok()?;
        let modules: Vec<bool> = code
            .to_colors()
            .into_iter()
            .map(|color| color == qrcode::Color::Dark)
            .collect();
        let side = (modules.len() as f64).sqrt().round() as usize;
        if side == 0 || side * side != modules.len() {
            return None;
        }
        Some(Self {
            modules,
            side,
            reveal: 1.0,
        })
    }
}

impl<Message> canvas::Program<Message> for QrCanvas {
    type State = ();

    fn draw(
        &self,
        _state: &Self::State,
        renderer: &Renderer,
        _theme: &Theme,
        bounds: Rectangle,
        _cursor: mouse::Cursor,
    ) -> Vec<Geometry> {
        let mut frame = Frame::new(renderer, bounds.size());
        let reveal = self.reveal.clamp(0.0, 1.0);

        // Quiet zone background, always crisp. A pairing code has to scan
        // regardless of the shell's appearance, so the code itself keeps the
        // conventional dark-on-white pair instead of the active palette.
        frame.fill_rectangle(Point::ORIGIN, bounds.size(), SCAN_PAPER);

        if reveal <= 0.0 {
            return vec![frame.into_geometry()];
        }

        let quiet = 4.0_f32;
        let total_modules = self.side as f32 + quiet * 2.0;
        let available = bounds.width.min(bounds.height);
        let scale = (available * (0.86 + 0.14 * reveal)) / total_modules;
        let drawn = scale * total_modules;
        let origin = Point::new(
            (bounds.width - drawn) / 2.0 + quiet * scale,
            (bounds.height - drawn) / 2.0 + quiet * scale,
        );

        let ink = Color {
            a: reveal,
            ..SCAN_INK
        };
        for y in 0..self.side {
            for x in 0..self.side {
                if self.modules[y * self.side + x] {
                    frame.fill_rectangle(
                        Point::new(origin.x + x as f32 * scale, origin.y + y as f32 * scale),
                        Size::new(scale.ceil(), scale.ceil()),
                        ink,
                    );
                }
            }
        }

        vec![frame.into_geometry()]
    }
}

pub struct TypingDots {
    pub phase: f32,
    pub color: Color,
}

impl<Message> canvas::Program<Message> for TypingDots {
    type State = ();

    fn draw(
        &self,
        _state: &Self::State,
        renderer: &Renderer,
        _theme: &Theme,
        bounds: Rectangle,
        _cursor: mouse::Cursor,
    ) -> Vec<Geometry> {
        let mut frame = Frame::new(renderer, bounds.size());
        let radius = 2.2;
        let spacing = 7.0;
        let start_x = bounds.width / 2.0 - spacing;
        let y = bounds.height / 2.0;

        for index in 0..3 {
            let wave = ((self.phase + index as f32 * 0.9).sin() + 1.0) / 2.0;
            let alpha = 0.25 + 0.75 * wave;
            frame.fill(
                &Path::circle(Point::new(start_x + index as f32 * spacing, y), radius),
                Color {
                    a: alpha,
                    ..self.color
                },
            );
        }

        vec![frame.into_geometry()]
    }
}

/// Voice-note envelope. Peaks are normalised 0..=1 or empty, in which case a
/// deterministic placeholder rhythm is drawn. Clicking the canvas publishes
/// the seek fraction when `on_seek` is set.
pub struct Waveform<Message = ()> {
    pub peaks: Vec<f32>,
    pub progress: f32,
    pub color: Color,
    pub paused: bool,
    pub on_seek: Option<Box<dyn Fn(f32) -> Message>>,
}

impl<Message> canvas::Program<Message> for Waveform<Message> {
    type State = ();

    fn update(
        &self,
        _state: &mut Self::State,
        event: &canvas::Event,
        bounds: Rectangle,
        cursor: mouse::Cursor,
    ) -> Option<canvas::Action<Message>> {
        if let (
            Some(on_seek),
            canvas::Event::Mouse(mouse::Event::ButtonPressed(mouse::Button::Left)),
        ) = (&self.on_seek, event)
        {
            let position = cursor.position_in(bounds)?;
            let width = bounds.width.max(1.0);
            let fraction = (position.x / width).clamp(0.0, 1.0);
            return Some(canvas::Action::publish(on_seek(fraction)));
        }
        None
    }

    fn mouse_interaction(
        &self,
        _state: &Self::State,
        bounds: Rectangle,
        cursor: mouse::Cursor,
    ) -> mouse::Interaction {
        if self.on_seek.is_some() && cursor.is_over(bounds) {
            mouse::Interaction::Pointer
        } else {
            mouse::Interaction::default()
        }
    }

    fn draw(
        &self,
        _state: &Self::State,
        renderer: &Renderer,
        _theme: &Theme,
        bounds: Rectangle,
        _cursor: mouse::Cursor,
    ) -> Vec<Geometry> {
        let mut frame = Frame::new(renderer, bounds.size());
        let fallback;
        let peaks: &[f32] = if self.peaks.is_empty() {
            fallback = voice::waveform_bars("voice-message", voice::DEFAULT_BARS);
            &fallback
        } else {
            &self.peaks
        };
        let count = peaks.len();
        let slot = bounds.width / count as f32;
        let bar = (slot * 0.62).max(1.0);
        let progress = self.progress.clamp(0.0, 1.0);
        let played_color = if self.paused {
            theme::with_alpha(self.color, 0.55)
        } else {
            self.color
        };
        let unplayed_color = theme::rule_strong();
        for (index, peak) in peaks.iter().enumerate() {
            let height = (bounds.height * peak.clamp(0.05, 1.0)).max(2.0);
            let x = index as f32 * slot + (slot - bar) / 2.0;
            let y = (bounds.height - height) / 2.0;
            let played = (index as f32 + 0.5) / count as f32 <= progress;
            frame.fill_rectangle(
                Point::new(x, y),
                Size::new(bar, height),
                if played { played_color } else { unplayed_color },
            );
        }
        if progress > 0.0 {
            let x = (bounds.width * progress - 1.0).clamp(0.0, (bounds.width - 2.0).max(0.0));
            frame.fill_rectangle(
                Point::new(x, 0.0),
                Size::new(2.0, bounds.height),
                played_color,
            );
        }
        vec![frame.into_geometry()]
    }
}
