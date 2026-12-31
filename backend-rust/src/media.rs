use std::collections::HashSet;

use sha2::{Digest, Sha256};

use crate::error::ApiError;
use crate::models::{Media, MediaKind, MediaPage};

pub const MAX_UPLOAD_BYTES: usize = 10 * 1024 * 1024;
pub const DEFAULT_GALLERY_LIMIT: usize = 12;

/// Six solid avatar tones from the design spec ("Soft Signal").
pub const AVATAR_COLORS: [&str; 6] = [
    "#2F5D62", "#7A4E3A", "#4E4F9A", "#8A5A2B", "#3F6B4A", "#5B4B6E",
];

const COVER_PALETTES: [(&str, &str); 10] = [
    ("#FF9966", "#FF5E62"),
    ("#667EEA", "#764BA2"),
    ("#11998E", "#38EF7D"),
    ("#F7971E", "#FFD200"),
    ("#FC466B", "#3F5EFB"),
    ("#00C6FF", "#0072FF"),
    ("#F953C6", "#B91D73"),
    ("#43CEA2", "#185A9D"),
    ("#A18CD1", "#FBC2EB"),
    ("#F6D365", "#FDA085"),
];

pub fn avatar_color(color_key: u8) -> &'static str {
    let index = usize::from(color_key.clamp(1, 6) - 1);
    AVATAR_COLORS[index]
}

pub fn initials_for(name: &str) -> String {
    let mut initials = String::new();
    for word in name.split_whitespace().filter(|word| !word.is_empty()) {
        if let Some(ch) = word.chars().next() {
            initials.extend(ch.to_uppercase());
        }
        if initials.chars().count() >= 2 {
            break;
        }
    }
    if initials.is_empty() {
        "?".to_string()
    } else {
        initials
    }
}

pub fn avatar_url_for(handle: &str) -> String {
    format!("/api/v1/media/avatar/{handle}.svg")
}

pub fn qr_url_for(handle: &str) -> String {
    format!("/api/v1/media/qr/{handle}.svg")
}

pub fn qr_payload_for(user_id: &str, handle: &str) -> String {
    format!("orbit://u/{handle}?id={user_id}")
}

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn palette_for(seed: &str) -> (&'static str, &'static str) {
    let index = (fnv1a(seed.as_bytes()) as usize) % COVER_PALETTES.len();
    COVER_PALETTES[index]
}

fn escape_xml(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            other => out.push(other),
        }
    }
    out
}

/// Solid-tone initials avatar (six allowed tones, no gradient) rendered as SVG.
pub fn avatar_svg(name: &str, color_key: u8) -> String {
    let color = avatar_color(color_key);
    let initials = escape_xml(&initials_for(name));
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256" role="img" aria-label="{initials}">
  <rect width="256" height="256" rx="128" fill="{color}"/>
  <text x="128" y="132" text-anchor="middle" dominant-baseline="middle" font-family="Onest, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="96" font-weight="600" letter-spacing="1" fill="#ffffff">{initials}</text>
</svg>
"##
    )
}

/// Deterministic 32-bar waveform (values 12–100) used for seeded and uploaded
/// audio when the client does not supply one.
pub fn waveform_for(seed: &str) -> Vec<u8> {
    let mut value = fnv1a(seed.as_bytes());
    (0..32)
        .map(|_| {
            value = value
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let raw = ((value >> 33) % 89) as u8;
            12 + raw
        })
        .collect()
}

pub fn parse_waveform(raw: &str) -> Result<Vec<u8>, ApiError> {
    let values: Result<Vec<u8>, _> = raw
        .split(|ch: char| ch == ',' || ch.is_whitespace())
        .filter(|part| !part.is_empty())
        .map(|part| part.trim().parse::<u8>())
        .collect();
    let values =
        values.map_err(|_| ApiError::validation("waveform must be comma-separated integers"))?;
    if values.is_empty() || values.len() > 64 {
        return Err(ApiError::validation("waveform must contain 1 to 64 bars"));
    }
    if values.iter().any(|value| *value > 100) {
        return Err(ApiError::validation(
            "waveform values must be between 0 and 100",
        ));
    }
    Ok(values)
}

/// Abstract local poster for seeded post / story / reel media. Video media get
/// a play badge; audio media get waveform bars.
pub fn cover_svg(asset: &Media) -> String {
    let (w, h) = if asset.width > 0 && asset.height > 0 {
        (asset.width, asset.height)
    } else {
        (800, 1000)
    };
    let view_w: f64 = 800.0;
    let view_h = ((view_w * f64::from(h) / f64::from(w)).round()).clamp(400.0, 1600.0);
    let (start, end) = palette_for(&asset.id);
    let hash = fnv1a(asset.id.as_bytes());
    let alt = escape_xml(&asset.alt);

    let cx1 = 180.0 + (hash % 260) as f64;
    let cy1 = view_h * (0.18 + ((hash >> 8) % 22) as f64 / 100.0);
    let r1 = 150.0 + ((hash >> 16) % 130) as f64;
    let cx2 = view_w - 80.0 - ((hash >> 24) % 240) as f64;
    let cy2 = view_h * (0.62 + ((hash >> 32) % 18) as f64 / 100.0);
    let r2 = 190.0 + ((hash >> 40) % 150) as f64;

    let overlay = match asset.kind {
        MediaKind::Video => format!(
            r##"<g transform="translate({cx} {cy})">
    <circle r="66" fill="#0f172a" fill-opacity="0.42"/>
    <circle r="66" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="2"/>
    <path d="M -16 -30 L 34 0 L -16 30 Z" fill="#ffffff"/>
  </g>"##,
            cx = view_w / 2.0,
            cy = view_h / 2.0
        ),
        MediaKind::Audio => {
            let base_y = view_h / 2.0;
            let bars = asset
                .waveform
                .clone()
                .unwrap_or_else(|| waveform_for(&asset.id));
            let mut bar_svg = String::new();
            let count = bars.len().max(1) as f64;
            let spacing = (view_w * 0.62 / count).max(4.0);
            let bar_w = (spacing * 0.5).clamp(2.0, 8.0);
            let start_x = view_w / 2.0 - spacing * count / 2.0;
            for (index, bar) in bars.iter().enumerate() {
                let height = 12.0 + f64::from(*bar) * 1.35;
                let x = start_x + index as f64 * spacing;
                bar_svg.push_str(&format!(
                    r##"<rect x="{x:.1}" y="{y:.1}" width="{bar_w:.1}" height="{height:.1}" rx="3" fill="#ffffff" fill-opacity="0.88"/>"##,
                    y = base_y - height / 2.0
                ));
            }
            format!(
                r##"<g>
    <circle cx="{cx}" cy="{cy}" r="170" fill="#0f172a" fill-opacity="0.30"/>
    {bar_svg}
  </g>"##,
                cx = view_w / 2.0,
                cy = base_y
            )
        }
        MediaKind::Image | MediaKind::File => String::new(),
    };

    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 {view_h}" width="800" height="{view_h}" role="img" aria-label="{alt}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{start}"/>
      <stop offset="1" stop-color="{end}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.42"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="800" height="{view_h}" fill="url(#bg)"/>
  <circle cx="{cx1:.1}" cy="{cy1:.1}" r="{r1:.1}" fill="url(#glow)"/>
  <circle cx="{cx2:.1}" cy="{cy2:.1}" r="{r2:.1}" fill="#ffffff" fill-opacity="0.13"/>
  <circle cx="{cx2:.1}" cy="{cy2:.1}" r="{r2_inner:.1}" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="3"/>
  <path d="M 0 {wave_y:.1} Q 200 {q1:.1} 400 {wave_y2:.1} T 800 {wave_y3:.1} L 800 {view_h} L 0 {view_h} Z" fill="#0f172a" fill-opacity="0.17"/>
  <path d="M 0 {wave_y4:.1} Q 230 {q2:.1} 470 {wave_y5:.1} T 800 {wave_y6:.1} L 800 {view_h} L 0 {view_h} Z" fill="#0f172a" fill-opacity="0.12"/>
  {overlay}
</svg>
"##,
        view_h = view_h,
        start = start,
        end = end,
        cx1 = cx1,
        cy1 = cy1,
        r1 = r1,
        cx2 = cx2,
        cy2 = cy2,
        r2 = r2,
        r2_inner = r2 - 34.0,
        wave_y = view_h * 0.70,
        q1 = view_h * 0.64,
        wave_y2 = view_h * 0.73,
        wave_y3 = view_h * 0.68,
        wave_y4 = view_h * 0.82,
        q2 = view_h * 0.76,
        wave_y5 = view_h * 0.85,
        wave_y6 = view_h * 0.80,
        alt = alt,
        overlay = overlay,
    )
}

/// Visual QR placeholder: a deterministic 29×29 matrix with finder patterns,
/// derived from the payload. It is an illustration for the showcase, not an
/// error-corrected QR code.
pub fn qr_svg(payload: &str) -> String {
    const MODULES: usize = 25;
    const QUIET: usize = 2;
    let total = MODULES + QUIET * 2;
    let mut grid = vec![vec![false; MODULES]; MODULES];
    let digest = Sha256::digest(payload.as_bytes());
    let mut bit_index = 0usize;
    for (y, row) in grid.iter_mut().enumerate() {
        for (x, cell) in row.iter_mut().enumerate() {
            let in_finder = |cx: usize, cy: usize| -> bool {
                let dx = x.abs_diff(cx);
                let dy = y.abs_diff(cy);
                dx < 7 && dy < 7
            };
            if in_finder(3, 3) || in_finder(MODULES - 4, 3) || in_finder(3, MODULES - 4) {
                *cell = true;
                continue;
            }
            let byte = digest[(bit_index / 8) % digest.len()];
            let bit = (byte >> (bit_index % 8)) & 1 == 1;
            let hash = fnv1a(format!("{payload}:{x}:{y}").as_bytes());
            *cell = bit ^ (hash & 1 == 0);
            bit_index += 1;
        }
    }
    // Punch finder rings (white inner ring + black 3x3 core) onto the solid blocks.
    let mut rects = String::new();
    for (y, row) in grid.iter().enumerate() {
        for (x, cell) in row.iter().enumerate() {
            let finder_center =
                |cx: usize, cy: usize| x >= cx && x < cx + 7 && y >= cy && y < cy + 7;
            let mut filled = *cell;
            for (cx, cy) in [(0usize, 0usize), (MODULES - 7, 0), (0, MODULES - 7)] {
                if finder_center(cx, cy) {
                    let lx = x - cx;
                    let ly = y - cy;
                    filled = lx == 0
                        || lx == 6
                        || ly == 0
                        || ly == 6
                        || ((2..=4).contains(&lx) && (2..=4).contains(&ly));
                }
            }
            if filled {
                rects.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="1" height="1"/>"##,
                    x + QUIET,
                    y + QUIET
                ));
            }
        }
    }
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" width="232" height="232" role="img" aria-label="Orbit profile QR for {payload_esc}">
  <rect width="{total}" height="{total}" fill="#ffffff"/>
  <g fill="#101318">{rects}</g>
</svg>
"##,
        payload_esc = escape_xml(payload)
    )
}

pub(crate) fn gallery_for(
    store: &crate::store::Store,
    actor_id: &str,
    chat_id: Option<&str>,
    kind: Option<MediaKind>,
    limit: usize,
    cursor: Option<&str>,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<MediaPage, ApiError> {
    let items: Vec<Media> = match chat_id {
        Some(conversation_id) => {
            let messages = store.messages.get(conversation_id);
            let mut seen = HashSet::new();
            let mut collected = Vec::new();
            if let Some(messages) = messages {
                for message in messages.iter().rev() {
                    if store.is_hidden_for(&message.id, actor_id)
                        || message.expires_at.is_some_and(|at| at <= now)
                    {
                        continue;
                    }
                    for media_id in &message.media_ids {
                        if seen.insert(media_id.clone()) {
                            if let Some(asset) = store.media(media_id) {
                                if kind.map(|kind| asset.kind == kind).unwrap_or(true) {
                                    collected.push(asset.clone());
                                }
                            }
                        }
                    }
                }
            }
            collected
        }
        None => {
            let mut all: Vec<Media> = store
                .media
                .values()
                .filter(|asset| kind.map(|kind| asset.kind == kind).unwrap_or(true))
                .cloned()
                .collect();
            all.sort_by(|a, b| a.id.cmp(&b.id));
            all
        }
    };
    let start = match cursor.map(str::trim).filter(|value| !value.is_empty()) {
        Some(cursor) => items
            .iter()
            .position(|item| item.id == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<Media> = items.iter().skip(start).take(limit).cloned().collect();
    let next_cursor = if start + page.len() < items.len() {
        page.last().map(|item| item.id.clone())
    } else {
        None
    };
    Ok(MediaPage {
        items: page,
        next_cursor,
    })
}

// Route handlers live in handlers::media; re-exported here so callers use one `media` module.
pub use crate::handlers::media::{
    get_media_meta, list_gallery, list_media, media_avatar, media_cover, serve_media,
    serve_media_thumb, upload_media,
};
