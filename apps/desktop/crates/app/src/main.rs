//! ppipac desktop — a native Rust client built with iced 0.14.

// A GUI binary must not allocate a console window on Windows. Debug builds keep
// the console so eprintln!/panics stay visible in the terminal.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod qr;
mod sound;
mod theme;
mod voice;

use iced::{window, Font, Size};
use ppipac_desktop_core::update;

const UI_FONT: &[u8] = include_bytes!("../../../assets/fonts/FamiljenGrotesk-Variable.ttf");
const READING_FONT: &[u8] = include_bytes!("../../../assets/fonts/Literata-Variable.ttf");
const READING_ITALIC_FONT: &[u8] =
    include_bytes!("../../../assets/fonts/Literata-Italic-Variable.ttf");

fn main() -> iced::Result {
    // These two flags run before any window exists, so they work over ssh with
    // no display: `--check-update` answers a question, `--self-update` updates
    // the binary in place.
    match std::env::args().nth(1).as_deref() {
        Some("--check-update") => std::process::exit(check_update()),
        Some("--self-update") => std::process::exit(self_update()),
        Some("-h" | "--help") => {
            print_help();
            std::process::exit(0);
        }
        _ => {}
    }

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

fn print_help() {
    println!(
        "ppipac-desktop {}\n\n\
         Usage:\n  \
         ppipac-desktop               open the client\n  \
         ppipac-desktop --check-update  print the newest desktop release\n  \
         ppipac-desktop --self-update   download, verify, and replace this binary\n\n\
         Exit codes for --check-update: 0 update available, 1 up to date, 2 could not check.\n\
         Updates come from github.com/clipspace/ppipac releases only.",
        update::CURRENT_VERSION
    );
}

/// Run a future on a small current-thread runtime. The flags run before iced
/// starts its own runtime, so there is never a second one here.
fn block_on<F: std::future::Future>(future: F) -> F::Output {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("a current-thread tokio runtime");
    runtime.block_on(future)
}

/// `--check-update`: print the newest installable version, or say we are current.
fn check_update() -> i32 {
    let current = match update::Version::parse(update::CURRENT_VERSION) {
        Ok(version) => version,
        Err(error) => {
            eprintln!("ppipac-desktop: {error}");
            return 2;
        }
    };
    println!("ppipac-desktop {current} ({})", update::host_target());

    let releases = match block_on(update::releases(update::CHECK_TIMEOUT)) {
        Ok(releases) => releases,
        Err(error) => {
            eprintln!("could not check for updates: {error}");
            return 2;
        }
    };
    // The newest release that actually ships this platform; a release missing
    // our archive must not hide an older one that has it.
    match update::installable(&releases, update::host_target()) {
        Ok(release) if release.version > current => {
            println!("update available: {} ({})", release.tag, release.version);
            0
        }
        Ok(release) => {
            println!("up to date (newest installable release is {})", release.tag);
            1
        }
        Err(error) => {
            eprintln!("could not check for updates: {error}");
            2
        }
    }
}

/// `--self-update`: the whole update, headless.
fn self_update() -> i32 {
    let target = update::host_target();
    if target.is_empty() {
        eprintln!("ppipac-desktop: this build has no published release to update to");
        return 1;
    }
    let dir = match update::install_dir() {
        Ok(dir) => dir,
        Err(error) => {
            eprintln!("ppipac-desktop: {error}");
            return 1;
        }
    };
    // Fail early, and with the actionable sentence, if the binary sits in a
    // root-owned directory.
    if let Err(error) = update::ensure_writable(&dir) {
        eprintln!("ppipac-desktop: {error}");
        return 1;
    }
    let current = match update::Version::parse(update::CURRENT_VERSION) {
        Ok(version) => version,
        Err(error) => {
            eprintln!("ppipac-desktop: {error}");
            return 1;
        }
    };

    let client = match update::client(update::DOWNLOAD_TIMEOUT) {
        Ok(client) => client,
        Err(error) => {
            eprintln!("ppipac-desktop: {error}");
            return 1;
        }
    };
    println!("checking github.com/clipspace/ppipac for a desktop release…");
    let releases = match block_on(update::releases_with(&client)) {
        Ok(releases) => releases,
        Err(error) => {
            eprintln!("could not check for updates: {error}");
            return 1;
        }
    };
    // The newest release that actually ships this platform: a release missing
    // our archive must not hide an older one that has it.
    let release = match update::installable(&releases, target) {
        Ok(release) => release,
        Err(error) => {
            eprintln!("could not choose an update: {error}");
            return 1;
        }
    };
    if release.version <= current {
        println!("up to date: {current} is the newest release for {target}");
        return 0;
    }
    let (asset, _) = match release.asset_for(target) {
        Ok(pair) => pair,
        Err(error) => {
            eprintln!("could not choose an update: {error}");
            return 1;
        }
    };

    println!(
        "{} is available; downloading {} ({:.1} MB)…",
        release.version,
        asset.name,
        asset.size as f64 / 1_000_000.0
    );
    let staged = match block_on(update::download_and_verify(&client, release, target, &dir)) {
        Ok(staged) => staged,
        Err(error) => {
            eprintln!("download failed: {error}");
            return 1;
        }
    };
    println!("sha256 verified, binary unpacked");

    // Replace the installed path, not `current_exe()`: the running inode is the
    // one being replaced, and a second update in one process would otherwise
    // target a name that reads "… (deleted)".
    if let Err(error) = update::apply(&staged.binary, &staged.target) {
        eprintln!("could not replace {}: {error}", staged.target.display());
        return 1;
    }
    println!(
        "installed {} to {}\nrestart ppipac-desktop to use it",
        release.version,
        staged.target.display()
    );
    0
}
