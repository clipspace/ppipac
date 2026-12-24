//! Small canvas programs: QR pairing codes and typing dots.

use iced::widget::canvas::{self, Frame, Geometry, Path};
use iced::{mouse, Color, Point, Rectangle, Renderer, Size, Theme};

use crate::{m3, theme};

/// A scannable code keeps dark modules on a light quiet zone in every scheme —
/// cameras do not follow the shell's palette. Both ends come from the fixed
/// baseline M3 light roles so the pair stays maximally scannable.
fn scan_paper() -> Color {
    m3::LIGHT.surface_container_lowest
}

fn scan_ink() -> Color {
    m3::LIGHT.scrim
}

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
        frame.fill_rectangle(Point::ORIGIN, bounds.size(), scan_paper());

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
            ..scan_ink()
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

/// Voice-note envelope. Peaks are normalised 0..=1; the progress fraction is a
/// visual hint only (this build does not decode or play audio).
pub struct Waveform {
    pub peaks: Vec<f32>,
    pub progress: f32,
    pub color: Color,
}

impl<Message> canvas::Program<Message> for Waveform {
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
        if self.peaks.is_empty() {
            return vec![frame.into_geometry()];
        }
        let count = self.peaks.len().max(1);
        let slot = bounds.width / count as f32;
        let bar = (slot * 0.62).max(1.0);
        let progress = self.progress.clamp(0.0, 1.0);
        for (index, peak) in self.peaks.iter().enumerate() {
            let height = (bounds.height * peak.clamp(0.05, 1.0)).max(2.0);
            let x = index as f32 * slot + (slot - bar) / 2.0;
            let y = (bounds.height - height) / 2.0;
            let played = (index as f32 + 0.5) / count as f32 <= progress;
            frame.fill_rectangle(
                Point::new(x, y),
                Size::new(bar, height),
                if played {
                    self.color
                } else {
                    theme::outline_variant()
                },
            );
        }
        vec![frame.into_geometry()]
    }
}
