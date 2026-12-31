//! Voice-note decoding, transport state and audio playback.
//!
//! Voice notes are decoded with the pure-Rust Symphonia decoders to stereo
//! `f32` at 48 kHz, then played through a runtime-loaded native audio backend
//! (`oxideav-sysaudio`, which dlopens PulseAudio/ALSA/WASAPI/CoreAudio). That
//! keeps the headless Linux build free of ALSA development headers while still
//! giving desktop users real inline playback. Every failure is turned into a
//! readable message the voice card can show next to the Download fallback.

use std::io::Cursor;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use oxideav_sysaudio::{Stream, StreamRequest};
use ppipac_desktop_core::error::CoreError;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

/// Output format requested from the audio backend and used by `Transport`.
pub const TARGET_RATE: u32 = 48_000;
pub const CHANNELS: u16 = 2;
/// Deterministic fallback waveform length (matches the web voice card).
pub const DEFAULT_BARS: usize = 28;
const MAX_PEAKS: usize = 96;

pub const UNSUPPORTED_FORMAT: &str =
    "This audio format isn't supported here — download it to play.";
pub const UNPLAYABLE_AUDIO: &str = "The voice note couldn't be played — download it to play.";
pub const NO_AUDIO_OUTPUT: &str = "No audio output is available — download to play.";

/// How often a pending server transcription is polled.
pub const TRANSCRIPT_POLL_INTERVAL: Duration = Duration::from_millis(1750);
/// Hard cap on background polls (about 50 seconds at the default interval),
/// after which the card offers a manual Retry instead of polling forever.
pub const TRANSCRIPT_MAX_POLLS: u32 = 30;

/// Local UI state layered over the server's media transcription fields.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TranscriptUiState {
    Pending,
    Failed { message: String, retryable: bool },
    Unavailable { message: String },
}

/// A mapped transcription failure with retry eligibility for the voice card.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TranscriptFailure {
    pub message: String,
    pub retryable: bool,
}

impl TranscriptFailure {
    #[must_use]
    pub fn new(message: impl Into<String>, retryable: bool) -> Self {
        Self {
            message: message.into(),
            retryable,
        }
    }

    #[must_use]
    pub fn to_state(&self) -> TranscriptUiState {
        TranscriptUiState::Failed {
            message: self.message.clone(),
            retryable: self.retryable,
        }
    }
}

/// Map core transport/server errors into friendly inline voice-card copy.
/// Locked vaults, unsupported servers, non-audio rows and offline/transient
/// failures each get a distinct retry policy.
#[must_use]
pub fn transcript_failure_from_error(error: &CoreError) -> TranscriptFailure {
    let code = error.code().unwrap_or_default();
    match error {
        CoreError::Locked => TranscriptFailure::new(
            "The vault is locked. Unlock to transcribe voice notes.",
            false,
        ),
        CoreError::Unauthorized => {
            TranscriptFailure::new("Your session ended. Sign in again to transcribe.", false)
        }
        CoreError::NotFound => TranscriptFailure::new(
            "Transcription isn't supported by this server, or the voice note is unavailable.",
            false,
        ),
        CoreError::Gone => TranscriptFailure::new("This voice note is no longer available.", false),
        CoreError::UnsupportedCapability(message) => {
            if message.trim().is_empty() {
                TranscriptFailure::new("Transcription isn't supported by this server.", false)
            } else {
                TranscriptFailure::new(message.trim().to_owned(), false)
            }
        }
        CoreError::Network(_) | CoreError::Io(_) | CoreError::BridgeUnavailable => {
            TranscriptFailure::new(
                "You're offline or the server can't be reached. Try again when connected.",
                true,
            )
        }
        _ if matches!(code, "not_audio" | "transcription_not_audio") => {
            TranscriptFailure::new("Only voice notes can be transcribed.", false)
        }
        _ if matches!(
            code,
            "unsupported_capability" | "transcription_unsupported" | "transcription_unavailable"
        ) =>
        {
            TranscriptFailure::new("Transcription isn't supported by this server.", false)
        }
        _ if matches!(
            code,
            "locked" | "vault_locked" | "transcription_locked" | "transcribe_locked"
        ) =>
        {
            TranscriptFailure::new(
                "The vault is locked. Unlock to transcribe voice notes.",
                false,
            )
        }
        _ if matches!(
            code,
            "unauthorized" | "transcription_auth" | "transcribe_auth"
        ) =>
        {
            TranscriptFailure::new("Your session ended. Sign in again to transcribe.", false)
        }
        _ if matches!(code, "transcription_timeout" | "transcribe_timeout") => {
            TranscriptFailure::new(transcript_timeout_message(), true)
        }
        _ if matches!(code, "transcription_failed" | "transcribe_failed") => {
            TranscriptFailure::new("Transcription failed. Try again.", true)
        }
        _ if matches!(
            code,
            "rate_limited" | "too_many_requests" | "transcription_busy"
        ) || error.http_status().is_some_and(|status| status == 429) =>
        {
            TranscriptFailure::new(
                "Transcription is busy right now. Try again in a moment.",
                true,
            )
        }
        _ if error
            .http_status()
            .is_some_and(|status| matches!(status, 405 | 501)) =>
        {
            TranscriptFailure::new("Transcription isn't supported by this server.", false)
        }
        _ if error.http_status().is_some_and(|status| status >= 500) => TranscriptFailure::new(
            "The server couldn't transcribe this right now. Try again.",
            true,
        ),
        _ if error
            .http_status()
            .is_some_and(|status| matches!(status, 400 | 422)) =>
        {
            TranscriptFailure::new(error.user_message(), false)
        }
        _ => TranscriptFailure::new(error.user_message(), false),
    }
}

/// Canonical media/response transcription status: `none`, `pending`, `ready`,
/// `failed` or `unavailable`, accepting common server synonyms.
#[must_use]
pub fn normalize_transcript_status(value: Option<&str>) -> &'static str {
    match value
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "pending" | "queued" | "processing" => "pending",
        "ready" | "completed" | "done" => "ready",
        "failed" | "error" => "failed",
        "unavailable" | "unsupported" => "unavailable",
        _ => "none",
    }
}

/// Failure copy for a server transcript response that reports `failed`.
#[must_use]
pub fn transcript_failure_from_server(detail: Option<&str>) -> TranscriptFailure {
    match detail.map(str::trim).filter(|value| !value.is_empty()) {
        Some(detail) if detail.eq_ignore_ascii_case("timeout") => {
            TranscriptFailure::new(transcript_timeout_message(), true)
        }
        Some(detail) => TranscriptFailure::new(format!("Transcription failed: {detail}"), true),
        None => TranscriptFailure::new("Transcription failed. Try again.", true),
    }
}

/// Copy shown when the server says transcription is unavailable (e.g. missing
/// STT provider or unsupported source audio).
#[must_use]
pub fn transcript_unavailable_message() -> &'static str {
    "Transcription isn't available for this voice note."
}

/// Max-poll timeout copy for the card.
#[must_use]
pub fn transcript_timeout_message() -> &'static str {
    "Transcription is taking longer than expected. Try again."
}

/// Format milliseconds as `m:ss` (or `h:mm:ss` for long recordings).
#[must_use]
pub fn format_clock(ms: u64) -> String {
    let seconds = ms / 1_000;
    if seconds >= 3_600 {
        format!(
            "{}:{:02}:{:02}",
            seconds / 3_600,
            (seconds % 3_600) / 60,
            seconds % 60
        )
    } else {
        format!("{}:{:02}", seconds / 60, seconds % 60)
    }
}

/// A stable pseudo-waveform derived from a media id, matching the mobile/web
/// `waveformBars` algorithm. It is a visual rhythm, not a claim about samples.
#[must_use]
pub fn waveform_bars(seed: &str, count: usize) -> Vec<f32> {
    let mut hash: u32 = 2_166_136_261;
    for unit in seed.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(16_777_619);
    }
    let mut state = hash;
    let mut bars = Vec::with_capacity(count);
    for _ in 0..count {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let value = (state % 1_000) as f32 / 1_000.0;
        bars.push(0.18 + value * 0.82);
    }
    bars
}

/// Normalise server waveform peaks (0-100, or already 0-1) into 0.08..=1.
#[must_use]
pub fn normalize_peaks(raw: &[u32]) -> Vec<f32> {
    raw.iter()
        .take(MAX_PEAKS)
        .map(|value| {
            let value = *value;
            let normalized = if value > 1 {
                value as f32 / 100.0
            } else {
                value as f32
            };
            normalized.clamp(0.08, 1.0)
        })
        .collect()
}

/// Prefer real server peaks; fall back to the deterministic id waveform.
#[must_use]
pub fn resolve_peaks(raw: Option<&[u32]>, seed: &str, count: usize) -> Vec<f32> {
    let real = raw.map(normalize_peaks).unwrap_or_default();
    if real.is_empty() {
        waveform_bars(seed, count)
    } else {
        real.into_iter().take(count.max(1)).collect()
    }
}

/// Fraction of a voice note played, clamped to 0..=1.
#[must_use]
pub fn progress_fraction(position_ms: u64, duration_ms: u64) -> f32 {
    if duration_ms == 0 {
        0.0
    } else {
        (position_ms as f32 / duration_ms as f32).clamp(0.0, 1.0)
    }
}

/// Clamp a seek position to the recording.
#[must_use]
pub fn clamp_seek(position_ms: u64, duration_ms: u64) -> u64 {
    position_ms.min(duration_ms)
}

/// Convert a click fraction on the waveform into a millisecond position.
#[must_use]
pub fn seek_position_from_fraction(fraction: f32, duration_ms: u64) -> u64 {
    if !fraction.is_finite() {
        return 0;
    }
    let clamped = fraction.clamp(0.0, 1.0);
    (clamped as f64 * duration_ms as f64).round() as u64
}

/// The UI-side playback clock. Pure and unit-tested; the audio transport is
/// polled into it on animation frames.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PlaybackClock {
    pub position_ms: u64,
    pub duration_ms: u64,
    pub playing: bool,
}

impl PlaybackClock {
    #[must_use]
    pub const fn new(duration_ms: u64) -> Self {
        Self {
            position_ms: 0,
            duration_ms,
            playing: false,
        }
    }

    #[must_use]
    pub fn progress(&self) -> f32 {
        progress_fraction(self.position_ms, self.duration_ms)
    }

    pub fn pause(&mut self) {
        self.playing = false;
    }

    pub fn resume(&mut self) {
        if self.duration_ms == 0 {
            self.playing = false;
            return;
        }
        if self.position_ms >= self.duration_ms {
            self.position_ms = 0;
        }
        self.playing = true;
    }

    pub fn toggle(&mut self) {
        if self.playing {
            self.pause();
        } else {
            self.resume();
        }
    }

    pub fn seek_ms(&mut self, position_ms: u64) {
        self.position_ms = clamp_seek(position_ms, self.duration_ms);
    }

    pub fn reset(&mut self) {
        self.position_ms = 0;
        self.playing = false;
    }

    /// Advance the clock by `delta_ms`; used by tests and clock-only callers.
    #[cfg(test)]
    pub fn advance(&mut self, delta_ms: u64) {
        if !self.playing {
            return;
        }
        self.position_ms = self.position_ms.saturating_add(delta_ms);
        if self.position_ms >= self.duration_ms {
            self.position_ms = self.duration_ms;
            self.playing = false;
        }
    }

    /// Pull the audio transport's real position into the UI clock. Reaching the
    /// end resets to the start paused, matching mobile's `didJustFinish`.
    pub fn sync(&mut self, position_ms: u64, playing: bool, finished: bool) {
        if finished {
            self.reset();
        } else {
            self.position_ms = clamp_seek(position_ms, self.duration_ms);
            self.playing = playing;
        }
    }
}

/// A decoded voice note: interleaved stereo `f32` at 48 kHz.
#[derive(Debug, Clone)]
pub struct DecodedVoice {
    pub samples: Arc<Vec<f32>>,
    pub duration_ms: u64,
}

/// Decode any supported audio container/codec into stereo 48 kHz samples.
///
/// `extension` is an optional hint (`"m4a"`, `"mp3"`, `"ogg"`, `"wav"`...);
/// probing still works without it because Symphonia reads magic bytes.
pub fn decode_voice(bytes: &[u8], extension: Option<&str>) -> Result<DecodedVoice, String> {
    if bytes.is_empty() {
        return Err("The voice note has no audio data.".to_owned());
    }
    let source = Box::new(Cursor::new(bytes.to_vec()));
    let mss = MediaSourceStream::new(source, Default::default());
    let mut hint = Hint::new();
    if let Some(extension) = extension
        .map(str::trim)
        .filter(|value| !value.is_empty() && *value != "audio")
    {
        hint.with_extension(extension.trim_start_matches('.'));
    }
    let probed = match symphonia::default::get_probe().format(
        &hint,
        mss,
        &FormatOptions {
            enable_gapless: true,
            ..Default::default()
        },
        &MetadataOptions::default(),
    ) {
        Ok(probed) => probed,
        Err(SymphoniaError::Unsupported(_)) => return Err(UNSUPPORTED_FORMAT.to_owned()),
        Err(_) => return Err(UNPLAYABLE_AUDIO.to_owned()),
    };

    let mut format = probed.format;
    let Some(track) = format.default_track() else {
        return Err(UNSUPPORTED_FORMAT.to_owned());
    };
    let track_id = track.id;
    let mut decoder = match symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
    {
        Ok(decoder) => decoder,
        Err(SymphoniaError::Unsupported(_)) => return Err(UNSUPPORTED_FORMAT.to_owned()),
        Err(_) => return Err(UNPLAYABLE_AUDIO.to_owned()),
    };

    let mut raw: Vec<f32> = Vec::new();
    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    let mut sample_rate = 48_000u32;
    let mut channels = 1usize;
    let mut decode_errors = 0usize;

    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(SymphoniaError::IoError(error))
                if error.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => break,
            Err(_) => break,
        };
        if packet.track_id() != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(decoded) => {
                decode_errors = 0;
                let spec = *decoded.spec();
                sample_rate = spec.rate;
                channels = spec.channels.count().max(1);
                let needed = decoded.capacity().saturating_mul(channels);
                if sample_buf
                    .as_ref()
                    .is_none_or(|buffer| buffer.capacity() < needed)
                {
                    sample_buf = Some(SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
                }
                if let Some(buffer) = &mut sample_buf {
                    buffer.copy_interleaved_ref(decoded);
                    raw.extend_from_slice(buffer.samples());
                }
            }
            Err(SymphoniaError::DecodeError(_)) => {
                decode_errors += 1;
                if decode_errors > 8 {
                    return Err(UNPLAYABLE_AUDIO.to_owned());
                }
            }
            Err(_) => break,
        }
    }

    if raw.is_empty() {
        return Err(UNPLAYABLE_AUDIO.to_owned());
    }
    let samples = to_stereo_48k(&raw, channels, sample_rate);
    if samples.is_empty() {
        return Err(UNPLAYABLE_AUDIO.to_owned());
    }
    let frame_count = (samples.len() / CHANNELS as usize) as u64;
    let duration_ms = frame_count.saturating_mul(1_000) / u64::from(TARGET_RATE);
    Ok(DecodedVoice {
        samples: Arc::new(samples),
        duration_ms,
    })
}

/// Resample interleaved PCM of any channel count/rate to stereo 48 kHz.
#[must_use]
pub fn to_stereo_48k(input: &[f32], channels: usize, sample_rate: u32) -> Vec<f32> {
    if input.is_empty() || channels == 0 || sample_rate == 0 {
        return Vec::new();
    }
    let frames = input.len() / channels;
    if frames == 0 {
        return Vec::new();
    }
    let out_frames = ((frames as u64 * u64::from(TARGET_RATE)) / u64::from(sample_rate)) as usize;
    let mut out = Vec::with_capacity(out_frames.saturating_mul(CHANNELS as usize));
    let ratio = f64::from(sample_rate) / f64::from(TARGET_RATE);
    for index in 0..out_frames {
        let source = index as f64 * ratio;
        let low = (source.floor() as usize).min(frames - 1);
        let high = (low + 1).min(frames - 1);
        let t = (source - low as f64) as f32;
        let (left0, right0) = frame_stereo(input, channels, low);
        let (left1, right1) = frame_stereo(input, channels, high);
        out.push(left0 + (left1 - left0) * t);
        out.push(right0 + (right1 - right0) * t);
    }
    out
}

fn frame_stereo(input: &[f32], channels: usize, frame: usize) -> (f32, f32) {
    let start = frame * channels;
    if channels == 1 {
        let value = input[start];
        (value, value)
    } else {
        (input[start], input[start + 1])
    }
}

/// Hint extension for Symphonia from a MIME type.
#[must_use]
pub fn mime_extension(mime_type: &str) -> Option<&'static str> {
    let mime = mime_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    match mime.as_str() {
        "audio/mp4" | "audio/x-m4a" | "audio/m4a" | "audio/aac" | "audio/x-aac" => Some("m4a"),
        "audio/mpeg" | "audio/mp3" => Some("mp3"),
        "audio/ogg" | "audio/opus" => Some("ogg"),
        "audio/wav" | "audio/x-wav" | "audio/wave" => Some("wav"),
        "audio/flac" | "audio/x-flac" => Some("flac"),
        _ => None,
    }
}

/// Human download extension for a voice note MIME type.
#[must_use]
pub fn download_extension(mime_type: &str) -> &'static str {
    match mime_extension(mime_type) {
        Some(extension) => extension,
        None => "audio",
    }
}

/// Pure transport over decoded stereo 48 kHz samples.
///
/// The audio callback calls [`Transport::fill_output`]; UI actions call
/// [`Transport::play`]/[`Transport::pause`]/[`Transport::seek_ms`]. Keeping the
/// state pure makes playback progress, pause and seek directly testable
/// without an audio device.
#[derive(Debug)]
pub struct Transport {
    samples: Arc<Vec<f32>>,
    cursor_frames: u64,
    playing: bool,
    finished: bool,
}

impl Transport {
    #[must_use]
    pub fn new(samples: Arc<Vec<f32>>) -> Self {
        Self {
            samples,
            cursor_frames: 0,
            playing: true,
            finished: false,
        }
    }

    #[must_use]
    pub fn total_frames(&self) -> u64 {
        (self.samples.len() / CHANNELS as usize) as u64
    }

    #[must_use]
    pub fn duration_ms(&self) -> u64 {
        self.total_frames().saturating_mul(1_000) / u64::from(TARGET_RATE)
    }

    #[must_use]
    pub fn position_ms(&self) -> u64 {
        self.cursor_frames
            .min(self.total_frames())
            .saturating_mul(1_000)
            / u64::from(TARGET_RATE)
    }

    #[must_use]
    pub fn is_playing(&self) -> bool {
        self.playing && !self.finished
    }

    #[must_use]
    pub fn is_finished(&self) -> bool {
        self.finished
    }

    pub fn play(&mut self) {
        if self.finished || self.cursor_frames >= self.total_frames() {
            self.cursor_frames = 0;
            self.finished = false;
        }
        self.playing = true;
    }

    pub fn pause(&mut self) {
        self.playing = false;
    }

    pub fn seek_ms(&mut self, position_ms: u64) {
        let total = self.total_frames();
        let frames = position_ms.saturating_mul(u64::from(TARGET_RATE)) / 1_000;
        let clamped = frames.min(total);
        self.cursor_frames = clamped;
        if total > 0 && clamped >= total {
            self.finished = true;
            self.playing = false;
        } else {
            self.finished = false;
        }
    }

    pub fn reset(&mut self) {
        self.cursor_frames = 0;
        self.playing = false;
        self.finished = false;
    }

    /// Fill an interleaved stereo output buffer from the current cursor.
    pub fn fill_output(&mut self, out: &mut [f32]) {
        if !self.playing || self.finished {
            out.fill(0.0);
            return;
        }
        let total = self.total_frames();
        if self.cursor_frames >= total {
            self.finished = true;
            self.playing = false;
            out.fill(0.0);
            return;
        }
        let channels = CHANNELS as usize;
        let frames = out.len() / channels;
        let mut frames_left = frames;
        let mut out_offset = 0usize;
        while frames_left > 0 && self.cursor_frames < total {
            let available = (total - self.cursor_frames) as usize;
            let take = frames_left.min(available);
            let source_start = self.cursor_frames as usize * channels;
            let source_end = source_start + take * channels;
            let dest_end = out_offset + take * channels;
            out[out_offset..dest_end].copy_from_slice(&self.samples[source_start..source_end]);
            self.cursor_frames += take as u64;
            out_offset = dest_end;
            frames_left -= take;
        }
        if out_offset < out.len() {
            out[out_offset..].fill(0.0);
        }
        if self.cursor_frames >= total {
            self.finished = true;
            self.playing = false;
        }
    }
}

/// Handle to an open device playing one decoded voice note.
#[derive(Debug)]
pub struct VoicePlayer {
    transport: Arc<Mutex<Transport>>,
    stream: Option<Stream>,
    duration_ms: u64,
}

impl VoicePlayer {
    /// Open the default output device and start playing `clip`.
    pub fn new(clip: &DecodedVoice) -> Result<Self, String> {
        let transport = Arc::new(Mutex::new(Transport::new(Arc::clone(&clip.samples))));
        let callback_transport = Arc::clone(&transport);
        let stream = oxideav_sysaudio::open_default(
            StreamRequest::new(TARGET_RATE, CHANNELS),
            move |out, _info| {
                let mut state = callback_transport
                    .lock()
                    .unwrap_or_else(|poison| poison.into_inner());
                state.fill_output(out);
            },
        )
        .map_err(|_| NO_AUDIO_OUTPUT.to_owned())?;
        let duration_ms = {
            let state = transport
                .lock()
                .unwrap_or_else(|poison| poison.into_inner());
            state.duration_ms().max(clip.duration_ms)
        };
        Ok(Self {
            transport,
            stream: Some(stream),
            duration_ms,
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Transport> {
        self.transport
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    pub fn play(&mut self) -> Result<(), String> {
        self.lock().play();
        if let Some(stream) = &mut self.stream {
            if stream.play().is_err() {
                self.lock().pause();
                return Err(NO_AUDIO_OUTPUT.to_owned());
            }
        }
        Ok(())
    }

    pub fn pause(&mut self) -> Result<(), String> {
        self.lock().pause();
        if let Some(stream) = &mut self.stream {
            stream.pause().map_err(|_| NO_AUDIO_OUTPUT.to_owned())?;
        }
        Ok(())
    }

    pub fn seek_ms(&mut self, position_ms: u64) {
        self.lock().seek_ms(position_ms);
    }

    /// Reset to the start and pause, called when playback reaches the end.
    pub fn reset_paused(&mut self) {
        self.lock().reset();
        if let Some(stream) = &mut self.stream {
            let _ = stream.pause();
        }
    }

    #[must_use]
    pub fn position_ms(&self) -> u64 {
        self.lock().position_ms()
    }

    #[must_use]
    pub fn duration_ms(&self) -> u64 {
        self.duration_ms
    }

    #[must_use]
    pub fn is_playing(&self) -> bool {
        self.lock().is_playing()
    }

    #[must_use]
    pub fn is_finished(&self) -> bool {
        self.lock().is_finished()
    }
}

/// One prepared player plus the UI clock mirroring its transport.
#[derive(Debug)]
pub struct VoiceReady {
    pub player: VoicePlayer,
    pub clock: PlaybackClock,
}

/// Per-media voice playback state shown by the voice card.
#[derive(Debug)]
pub enum VoicePlayback {
    Loading,
    Ready(VoiceReady),
    Failed(String),
}

impl VoicePlayback {
    #[must_use]
    pub fn is_playing(&self) -> bool {
        matches!(self, Self::Ready(ready) if ready.clock.playing)
    }

    #[must_use]
    pub fn progress(&self) -> f32 {
        match self {
            Self::Ready(ready) => ready.clock.progress(),
            Self::Loading | Self::Failed(_) => 0.0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav_mono_8k(samples: &[i16]) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVE");
        bytes.extend_from_slice(b"fmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM
        bytes.extend_from_slice(&1u16.to_le_bytes()); // mono
        bytes.extend_from_slice(&8_000u32.to_le_bytes());
        bytes.extend_from_slice(&16_000u32.to_le_bytes()); // byte rate
        bytes.extend_from_slice(&2u16.to_le_bytes()); // block align
        bytes.extend_from_slice(&16u16.to_le_bytes()); // bits
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for sample in samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn clock_formats_minutes_and_hours() {
        assert_eq!(format_clock(0), "0:00");
        assert_eq!(format_clock(999), "0:00");
        assert_eq!(format_clock(65_000), "1:05");
        assert_eq!(format_clock(3_725_000), "1:02:05");
    }

    #[test]
    fn pseudo_waveform_is_stable_and_bounded() {
        let first = waveform_bars("media-1", 28);
        let again = waveform_bars("media-1", 28);
        assert_eq!(first, again);
        assert_eq!(first.len(), 28);
        assert!(first.iter().all(|peak| (0.18..=1.0).contains(peak)));
        assert_ne!(first, waveform_bars("media-2", 28));
    }

    #[test]
    fn real_waveform_peaks_win_and_normalize() {
        assert_eq!(
            normalize_peaks(&[0, 50, 100, 150]),
            vec![0.08, 0.5, 1.0, 1.0]
        );
        let real = resolve_peaks(Some(&[25, 75]), "voice-message", DEFAULT_BARS);
        assert_eq!(real, vec![0.25, 0.75]);
        let fallback = resolve_peaks(None, "voice-message", DEFAULT_BARS);
        assert_eq!(fallback, waveform_bars("voice-message", DEFAULT_BARS));
        let empty = resolve_peaks(Some(&[]), "voice-message", DEFAULT_BARS);
        assert_eq!(empty.len(), DEFAULT_BARS);
    }

    #[test]
    fn progress_and_seek_helpers_clamp() {
        assert_eq!(progress_fraction(5_000, 10_000), 0.5);
        assert_eq!(progress_fraction(20_000, 10_000), 1.0);
        assert_eq!(progress_fraction(0, 0), 0.0);
        assert_eq!(seek_position_from_fraction(0.5, 10_000), 5_000);
        assert_eq!(seek_position_from_fraction(f32::NAN, 10_000), 0);
        assert_eq!(seek_position_from_fraction(3.0, 10_000), 10_000);
        assert_eq!(clamp_seek(12_000, 10_000), 10_000);
    }

    #[test]
    fn playback_clock_pauses_resumes_seeks_and_finishes() {
        let mut clock = PlaybackClock::new(10_000);
        assert!(!clock.playing);
        assert_eq!(clock.progress(), 0.0);
        clock.resume();
        assert!(clock.playing);
        clock.advance(2_500);
        assert_eq!(clock.position_ms, 2_500);
        clock.pause();
        clock.advance(2_500);
        assert_eq!(clock.position_ms, 2_500);
        clock.toggle();
        assert!(clock.playing);
        clock.seek_ms(4_000);
        assert_eq!(clock.position_ms, 4_000);
        clock.seek_ms(seek_position_from_fraction(0.75, 10_000));
        assert_eq!(clock.position_ms, 7_500);
        clock.sync(8_000, true, false);
        assert_eq!(clock.position_ms, 8_000);
        clock.sync(10_000, false, true);
        assert_eq!(clock.position_ms, 0);
        assert!(!clock.playing);
        clock.seek_ms(99_000);
        assert_eq!(clock.position_ms, 10_000);
        clock.resume();
        assert_eq!(clock.position_ms, 0);
        assert!(clock.playing);
    }

    #[test]
    fn transport_plays_pauses_seeks_and_finishes() {
        // 4,800 frames = 100 ms of stereo 48 kHz.
        let samples = Arc::new(vec![0.25_f32; 4_800 * CHANNELS as usize]);
        let mut transport = Transport::new(samples);
        assert_eq!(transport.duration_ms(), 100);
        assert!(transport.is_playing());
        let mut out = vec![0.0_f32; 960]; // 480 frames = 10 ms
        transport.fill_output(&mut out);
        assert!(out.iter().all(|value| *value == 0.25));
        assert_eq!(transport.position_ms(), 10);
        transport.pause();
        let mut silent = vec![1.0_f32; 960];
        transport.fill_output(&mut silent);
        assert!(silent.iter().all(|value| *value == 0.0));
        assert_eq!(transport.position_ms(), 10);
        transport.seek_ms(50);
        assert_eq!(transport.position_ms(), 50);
        assert_eq!(
            progress_fraction(transport.position_ms(), transport.duration_ms()),
            0.5
        );
        transport.play();
        let mut tail = vec![0.0_f32; 960 * 6]; // 60 ms
        transport.fill_output(&mut tail);
        assert!(transport.is_finished());
        assert!(!transport.is_playing());
        assert!(tail[..960 * 5].iter().all(|value| *value == 0.25));
        assert!(tail[960 * 5..].iter().all(|value| *value == 0.0));
        transport.play();
        assert_eq!(transport.position_ms(), 0);
        assert!(!transport.is_finished());
        transport.seek_ms(seek_position_from_fraction(0.25, transport.duration_ms()));
        assert_eq!(transport.position_ms(), 25);
    }

    #[test]
    fn resamples_mono_8k_to_stereo_48k() {
        let input = vec![0.5_f32; 8_000];
        let output = to_stereo_48k(&input, 1, 8_000);
        assert_eq!(output.len(), 48_000 * 2);
        assert!(output.iter().all(|value| (*value - 0.5).abs() < 0.001));
    }

    #[test]
    fn decodes_wav_pcm_and_rejects_garbage() {
        let samples = vec![16_384_i16; 8_000];
        let wav = wav_mono_8k(&samples);
        let decoded = decode_voice(&wav, Some("wav")).expect("wav decodes");
        assert_eq!(decoded.duration_ms, 1_000);
        assert_eq!(decoded.samples.len() / CHANNELS as usize, 48_000);
        assert!(decoded
            .samples
            .iter()
            .all(|value| (*value - 0.5).abs() < 0.01));
        let error = decode_voice(b"definitely not an audio file", None).unwrap_err();
        assert!(error.contains("download") || error.contains("supported"));
    }

    #[test]
    fn mime_hints_map_common_voice_formats() {
        assert_eq!(mime_extension("audio/mp4"), Some("m4a"));
        assert_eq!(mime_extension("audio/mpeg"), Some("mp3"));
        assert_eq!(mime_extension("audio/ogg; codecs=opus"), Some("ogg"));
        assert_eq!(mime_extension("application/octet-stream"), None);
        assert_eq!(download_extension("audio/mp4"), "m4a");
        assert_eq!(download_extension("application/octet-stream"), "audio");
    }

    #[test]
    fn transcript_errors_map_to_friendly_retry_policies() {
        let locked = transcript_failure_from_error(&CoreError::Locked);
        assert!(!locked.retryable);
        assert!(locked.message.to_lowercase().contains("locked"));

        let offline = transcript_failure_from_error(&CoreError::Network("refused".into()));
        assert!(offline.retryable);
        assert!(offline.message.to_lowercase().contains("offline"));

        let not_audio = transcript_failure_from_error(&CoreError::Http {
            status: 400,
            code: "not_audio".into(),
            message: "not a voice note".into(),
        });
        assert!(!not_audio.retryable);
        assert!(not_audio.message.contains("voice notes"));

        let unsupported =
            transcript_failure_from_error(&CoreError::UnsupportedCapability(String::new()));
        assert!(!unsupported.retryable);
        assert!(unsupported.message.contains("isn't supported"));

        let failed = transcript_failure_from_error(&CoreError::Http {
            status: 502,
            code: "transcription_failed".into(),
            message: "upstream failed".into(),
        });
        assert!(failed.retryable);

        let server_failed = transcript_failure_from_server(Some("no speech detected"));
        assert!(server_failed.retryable);
        assert!(server_failed.message.contains("no speech detected"));
        let timed_out = transcript_failure_from_server(Some("timeout"));
        assert!(timed_out.retryable);
        assert!(timed_out.message.contains("taking longer"));
        let alias_not_audio = transcript_failure_from_error(&CoreError::Http {
            status: 400,
            code: "transcription_not_audio".into(),
            message: "nope".into(),
        });
        assert!(!alias_not_audio.retryable);
        assert!(alias_not_audio.message.contains("voice notes"));
        let unsupported_501 = transcript_failure_from_error(&CoreError::Http {
            status: 501,
            code: "request_failed".into(),
            message: "not implemented".into(),
        });
        assert!(!unsupported_501.retryable);
        assert!(unsupported_501.message.contains("isn't supported"));
        assert_eq!(normalize_transcript_status(Some("Completed")), "ready");
        assert_eq!(normalize_transcript_status(Some("error")), "failed");
        assert_eq!(
            normalize_transcript_status(Some("unsupported")),
            "unavailable"
        );
        assert_eq!(normalize_transcript_status(Some("none")), "none");
        assert_eq!(normalize_transcript_status(None), "none");
        let server_failed_empty = transcript_failure_from_server(None);
        assert!(server_failed_empty.retryable);
        assert!(server_failed_empty.message.contains("Try again"));
        assert!(transcript_unavailable_message().contains("isn't available"));
        assert!(transcript_timeout_message().contains("taking longer"));
        assert!(TRANSCRIPT_POLL_INTERVAL >= Duration::from_millis(1500));
        assert!(TRANSCRIPT_POLL_INTERVAL <= Duration::from_millis(2000));
        assert!(TRANSCRIPT_MAX_POLLS > 0);
    }
}
