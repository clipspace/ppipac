//! A short chime for notifications.
//!
//! The bytes are bundled, so the pattern works from any install location. The
//! playback backend is **optional**: `rodio` links a system audio backend at
//! build time (ALSA on Linux), and the machine this repo is developed on is
//! headless. A default build therefore compiles a silent no-op; a build with
//! `--features sound` and an audio backend plays `assets/blub.mp3`. The desktop
//! settings screen says which build it is, and nothing here ever panics on a
//! missing device.
//!
//! Build the audible variant with:
//!
//! ```sh
//! cargo build -p ppipac-desktop-app --features sound
//! ```
//!
//! Linux needs `libasound2-dev` (or the distribution's equivalent) for that.
//! Windows and macOS use their bundled system APIs through `cpal`.

/// Whether this build can actually make a sound. The settings screen reads it
/// to say so instead of pretending.
pub const AVAILABLE: bool = cfg!(feature = "sound");

/// The bundled MP3, used by the audible build.
#[cfg(feature = "sound")]
const BLUB_MP3: &[u8] = include_bytes!("../assets/blub.mp3");

#[cfg(feature = "sound")]
mod imp {
    use std::io::Cursor;
    use std::sync::mpsc::{self, Receiver, Sender};

    use rodio::{Decoder, OutputStream, Sink};

    /// A handle to a dedicated audio thread.
    ///
    /// The device and stream never enter the UI thread: `OutputStream` is not
    /// `Send` on every platform, and initialising a device can block. The
    /// handle only carries "play one chime" messages, so it is `Send + Sync`
    /// and costs nothing when the app is idle. Any failure (no device, no
    /// server, no permission) ends the thread quietly; the UI never sees a
    /// panic and simply stays silent.
    pub struct Chime {
        tx: Option<Sender<()>>,
        failed: bool,
    }

    impl Chime {
        #[must_use]
        pub fn new() -> Self {
            Self {
                tx: None,
                failed: false,
            }
        }

        pub fn play(&mut self) {
            if self.failed {
                return;
            }
            if self.tx.is_none() {
                let (tx, rx) = mpsc::channel();
                match std::thread::Builder::new()
                    .name("ppipac-chime".to_owned())
                    .spawn(move || audio_loop(rx))
                {
                    Ok(_) => self.tx = Some(tx),
                    Err(_) => self.failed = true,
                }
            }
            if let Some(tx) = &self.tx {
                // A closed receiver means the device thread already exited;
                // drop the handle and stop retrying.
                if tx.send(()).is_err() {
                    self.tx = None;
                    self.failed = true;
                }
            }
        }
    }

    impl Default for Chime {
        fn default() -> Self {
            Self::new()
        }
    }

    fn audio_loop(rx: Receiver<()>) {
        let Ok((_stream, handle)) = OutputStream::try_default() else {
            return;
        };
        let Ok(sink) = Sink::try_new(&handle) else {
            return;
        };
        sink.set_volume(0.35);
        while rx.recv().is_ok() {
            if let Ok(decoder) = Decoder::new(Cursor::new(super::BLUB_MP3)) {
                // One notification, one chime: never stack a backlog.
                sink.stop();
                sink.append(decoder);
            }
        }
        // `_stream` stays alive for the life of the loop; dropping it here
        // closes the device.
    }
}

#[cfg(not(feature = "sound"))]
mod imp {
    /// A build without an audio backend. Keeping the same shape means the call
    /// site is real wiring, not a comment.
    pub struct Chime;

    impl Chime {
        #[must_use]
        pub const fn new() -> Self {
            Self
        }

        pub fn play(&mut self) {}
    }

    impl Default for Chime {
        fn default() -> Self {
            Self::new()
        }
    }
}

pub use imp::Chime;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chime_can_be_created_and_asked_to_play_without_a_device() {
        // Constructing it must never touch the audio system. In the silent
        // build this is a no-op; in the audible build the device work happens
        // on the worker thread, which exits quietly when there is none.
        let mut chime = Chime::new();
        chime.play();
    }

    #[test]
    fn availability_matches_the_feature() {
        assert_eq!(AVAILABLE, cfg!(feature = "sound"));
    }
}
