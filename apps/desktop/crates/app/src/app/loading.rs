//! Quiet logo-only loading screen: the ppipac spectacles breathing in the
//! centre, with no copy wall. Mirrors the mobile `BootScreen` and web
//! `LoadingScreen` geometry and rhythm.

use std::time::Duration;

use iced::widget::canvas::{self, Frame, Geometry, LineCap, LineJoin, Path, Stroke};
use iced::{mouse, Color, Point, Rectangle, Renderer, Theme};

use crate::theme;

/// Single-colour spectacles geometry, shared with mobile and web.
const MARK_VIEWBOX_WIDTH: f32 = 944.0;
const MARK_VIEWBOX_HEIGHT: f32 = 384.0;
const MARK_CENTER_X: f32 = 512.0;
const MARK_CENTER_Y: f32 = 512.0;

const MARK_MIN_WIDTH: f32 = 96.0;
const MARK_MAX_WIDTH: f32 = 144.0;
const MARK_VIEWPORT_FRACTION: f32 = 0.30;

/// Mobile/Web breathing: opacity 0.62→1 and scale 0.96→1 over a 1.4s
/// ease-in-out alternate, so one full cycle is 2.8s.
const BREATH_ITERATION_MS: f64 = 1400.0;
const BREATH_MIN_OPACITY: f32 = 0.62;
const BREATH_MAX_OPACITY: f32 = 1.0;
const BREATH_MIN_SCALE: f32 = 0.96;
const BREATH_MAX_SCALE: f32 = 1.0;
const GRAPHIC_CONTRAST_FLOOR: f32 = 3.0;

/// Brand accent first, falling back to ink when the accent would vanish into
/// the ground. 3:1 is the WCAG floor for graphical objects.
#[must_use]
pub fn loading_mark_color(background: Color, text: Color, accent: Color) -> Color {
    if theme::contrast_ratio(accent, background) >= GRAPHIC_CONTRAST_FLOOR {
        accent
    } else {
        text
    }
}

/// Same responsive clamp as mobile/web: `clamp(96px, 30vmin, 144px)`.
#[must_use]
pub fn loading_mark_width(window_width: f32, window_height: f32) -> f32 {
    let minor = window_width.min(window_height);
    if !minor.is_finite() {
        return MARK_MAX_WIDTH;
    }
    (minor * MARK_VIEWPORT_FRACTION).clamp(MARK_MIN_WIDTH, MARK_MAX_WIDTH)
}

#[must_use]
pub fn loading_mark_height(width: f32) -> f32 {
    width * MARK_VIEWBOX_HEIGHT / MARK_VIEWBOX_WIDTH
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LoadingBreath {
    pub opacity: f32,
    pub scale: f32,
}

/// 0 = dimmed/small, 1 = full size. Reduced motion pins the mark still.
#[must_use]
pub fn loading_breath(elapsed: Duration, reduce_motion: bool) -> LoadingBreath {
    let progress = if reduce_motion {
        1.0
    } else {
        let iterations = elapsed.as_secs_f64() * 1000.0 / BREATH_ITERATION_MS;
        let cycle = iterations.rem_euclid(2.0);
        let linear = if cycle <= 1.0 { cycle } else { 2.0 - cycle } as f32;
        ease_in_out_quad(linear)
    };
    LoadingBreath {
        opacity: BREATH_MIN_OPACITY + (BREATH_MAX_OPACITY - BREATH_MIN_OPACITY) * progress,
        scale: BREATH_MIN_SCALE + (BREATH_MAX_SCALE - BREATH_MIN_SCALE) * progress,
    }
}

fn ease_in_out_quad(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    if t < 0.5 {
        2.0 * t * t
    } else {
        1.0 - (-2.0 * t + 2.0).powi(2) / 2.0
    }
}

/// Brand mark canvas: vector spectacles in one palette colour, breathing
/// around its centre. No text, no progress bar.
pub struct LoadingMark {
    pub color: Color,
    pub breath: LoadingBreath,
}

impl<Message> canvas::Program<Message> for LoadingMark {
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
        let base_scale = (bounds.width / MARK_VIEWBOX_WIDTH)
            .min(bounds.height / MARK_VIEWBOX_HEIGHT)
            .max(0.0);
        let scale = base_scale * self.breath.scale.max(0.0);
        let center = Point::new(bounds.width / 2.0, bounds.height / 2.0);
        let map = |x: f32, y: f32| {
            Point::new(
                center.x + (x - MARK_CENTER_X) * scale,
                center.y + (y - MARK_CENTER_Y) * scale,
            )
        };
        let color = theme::with_alpha(self.color, self.breath.opacity);
        let stroke = |width: f32| {
            Stroke::default()
                .with_color(color)
                .with_width(width * scale)
                .with_line_cap(LineCap::Round)
                .with_line_join(LineJoin::Round)
        };

        for lens_x in [304.9_f32, 719.1] {
            let lens = Path::circle(map(lens_x, 512.0), 150.4 * scale);
            frame.stroke(&lens, stroke(50.1));
        }

        let bridge = Path::new(|path| {
            path.move_to(map(420.4, 415.0));
            path.quadratic_curve_to(map(512.0, 385.6), map(603.6, 415.0));
        });
        frame.stroke(&bridge, stroke(45.8));

        for (from_x, to_x) in [(189.4_f32, 80.4_f32), (834.6, 943.6)] {
            let arm = Path::new(|path| {
                path.move_to(map(from_x, 415.0));
                path.line_to(map(to_x, 415.0));
            });
            frame.stroke(&arm, stroke(50.1));
        }

        vec![frame.into_geometry()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::theme::AppearanceMode;

    #[test]
    fn mark_color_prefers_the_accent_and_falls_back_to_ink() {
        let background = Color::from_rgb8(0xF7, 0xF2, 0xE6);
        let ink = Color::from_rgb8(0x16, 0x23, 0x1D);
        let accent = Color::from_rgb8(0x8A, 0x5E, 0x14);
        assert_eq!(
            loading_mark_color(background, ink, accent),
            accent,
            "warm brass accent should stay on the cream ground"
        );

        let pale_accent = Color::from_rgb8(0xFF, 0xFC, 0xF0);
        assert_eq!(
            loading_mark_color(background, ink, pale_accent),
            ink,
            "accent too close to the ground must fall back to ink"
        );
    }

    #[test]
    fn mark_color_clears_graphic_contrast_on_every_desktop_palette() {
        for mode in AppearanceMode::ALL {
            for dark in [true, false] {
                let palette = theme::palette_for(mode, dark);
                let mark = loading_mark_color(palette.paper, palette.ink, palette.signal);
                let ratio = theme::contrast_ratio(mark, palette.paper);
                assert!(
                    ratio >= 3.0,
                    "{mode:?} dark={dark}: loading mark is {ratio:.2} : 1 on paper"
                );
            }
        }
    }

    #[test]
    fn mark_width_matches_the_native_responsive_clamp() {
        assert_eq!(loading_mark_width(300.0, 300.0), 96.0);
        assert!((loading_mark_width(360.0, 640.0) - 108.0).abs() < 0.001);
        assert_eq!(loading_mark_width(500.0, 500.0), 144.0);
        assert_eq!(loading_mark_width(1280.0, 800.0), 144.0);
        assert_eq!(loading_mark_width(0.0, 0.0), 96.0);
        assert_eq!(loading_mark_width(f32::NAN, f32::NAN), 144.0);
    }

    #[test]
    fn mark_height_keeps_the_spectacles_viewbox_ratio() {
        let height = loading_mark_height(144.0);
        assert!((height - 144.0 * 384.0 / 944.0).abs() < 0.001);
        assert!((height / 144.0 - 384.0 / 944.0).abs() < 0.001);
    }

    #[test]
    fn breath_matches_the_1_4s_alternate_and_reduced_motion() {
        let start = loading_breath(Duration::ZERO, false);
        assert!((start.opacity - 0.62).abs() < 0.001);
        assert!((start.scale - 0.96).abs() < 0.001);

        let peak = loading_breath(Duration::from_millis(1400), false);
        assert!((peak.opacity - 1.0).abs() < 0.001);
        assert!((peak.scale - 1.0).abs() < 0.001);

        let back = loading_breath(Duration::from_millis(2800), false);
        assert!((back.opacity - start.opacity).abs() < 0.001);
        assert!((back.scale - start.scale).abs() < 0.001);

        let mid = loading_breath(Duration::from_millis(700), false);
        assert!((mid.opacity - 0.81).abs() < 0.001);
        assert!((mid.scale - 0.98).abs() < 0.001);

        for elapsed in [
            Duration::ZERO,
            Duration::from_millis(350),
            Duration::from_millis(1400),
        ] {
            let still = loading_breath(elapsed, true);
            assert_eq!(still.opacity, 1.0);
            assert_eq!(still.scale, 1.0);
        }
    }
}
