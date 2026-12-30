//! Self-update for the desktop client.
//!
//! The updater talks to exactly one host — `api.github.com` — plus the release
//! assets it points at. There is no telemetry, no update server of our own, and
//! nothing is sent beyond a plain GET.
//!
//! The flow is: list releases → pick the newest `desktop-v*` tag that actually
//! has an archive *and* a `.sha256` for this machine → download it beside the
//! running binary → verify the `.sha256` sibling → unpack the binary out of the
//! archive → rename it over the running one.
//!
//! # What the checksum does and does not prove
//!
//! The `.sha256` sibling is an **integrity** check, not a signature: it is
//! fetched from the same release as the archive, so anyone who can rewrite the
//! release can rewrite both. The real trust anchor is the repository's own
//! control of its releases — `github.com/clipspace/ppipac` and the accounts
//! that can publish there. Asset URLs are therefore restricted to GitHub's own
//! hosts (see [`UpdateError::AssetHost`]) so a tampered API response cannot
//! point the updater at an arbitrary server. Offline signing would be the way
//! to make the checksum authentic; it is deliberately out of scope here because
//! it needs key management this project does not have.
//!
//! Two deliberate choices keep the dependency list at zero new crates:
//!
//! * `sha2` is already a workspace dependency of this crate.
//! * Archives are unpacked by ~150 lines of `ustar`/`zip` reading instead of a
//!   `tar`/`zip` crate. The archives come from our own release workflow, the
//!   format surface we touch is tiny, and the whole download is verified against
//!   its sha256 *before* a single byte is unpacked — a parsing bug therefore
//!   fails the update, it can never install a corrupted binary. `flate2` (which
//!   is already resolved in `Cargo.lock`) supplies gzip/deflate.

use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use flate2::read::{DeflateDecoder, GzDecoder};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;

/// The releases feed. This is the only API the client ever calls.
///
/// `per_page=30` is GitHub's maximum. A feed that ever holds more than 30
/// releases would push the oldest ones out of reach, so the updater could not
/// find an installable release that old; with one release per desktop version
/// that is many years away. Raise the ceiling with pagination if that changes.
pub const RELEASES_URL: &str = "https://api.github.com/repos/clipspace/ppipac/releases?per_page=30";

/// The only hosts a release asset may be downloaded from. `browser_download_url`
/// is attacker-controlled if the API response is tampered with, so a foreign
/// host is refused before any request is made.
pub const ASSET_HOSTS: [&str; 3] = [
    "github.com",
    "objects.githubusercontent.com",
    "codeload.github.com",
];

/// Every desktop release tag carries this prefix; the app version follows it.
pub const TAG_PREFIX: &str = "desktop-v";

/// The binary's file name on this platform.
pub const BINARY_NAME: &str = if cfg!(windows) {
    "ppipac-desktop.exe"
} else {
    "ppipac-desktop"
};

/// The version this binary was built as. `crates/core` and `crates/app` both
/// inherit `version.workspace = true` from `apps/desktop/Cargo.toml`, so this
/// is the version in the release tag.
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

/// A launch-time check must never hold up the window.
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(10);

/// The archive itself can take a while on a slow line.
pub const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);

/// Where the unpacked binary waits before [`apply`] renames it into place.
pub const STAGED_NAME: &str = "ppipac-desktop.new";

/// Where the verified archive is written before it is unpacked. Dot-prefixed so
/// it is invisible in a listing of `~/.local/bin`.
pub const DOWNLOAD_NAME: &str = ".ppipac-desktop.download";

/// What went wrong. Every variant is something the caller can show a person.
#[derive(Debug, Error)]
pub enum UpdateError {
    #[error("could not reach GitHub: {0}")]
    Network(String),
    #[error("GitHub is rate limiting update checks; try again in a few minutes")]
    RateLimited { retry_after_secs: Option<u64> },
    #[error("GitHub answered with HTTP {status}")]
    Http { status: u16 },
    #[error("this machine has no desktop release yet")]
    NoRelease,
    #[error("release {tag} has no asset for {platform}")]
    NoAsset { tag: String, platform: &'static str },
    #[error("release {tag} has no checksum asset for {asset}")]
    NoChecksum { tag: String, asset: String },
    #[error("release tag {0:?} is not a version")]
    BadTag(String),
    #[error("{0} is not a platform this client ships for")]
    UnsupportedTarget(String),
    #[error("checksum mismatch for {asset}: expected {expected}, got {actual}")]
    Checksum {
        asset: String,
        expected: String,
        actual: String,
    },
    #[error("the downloaded {asset} changed on disk between download and unpack")]
    Changed { asset: String },
    #[error("{0} is not a GitHub release host; refusing to download the update from it")]
    AssetHost(String),
    #[error("could not restore {} from {}: {error}", .target.display(), .backup.display())]
    Restore {
        target: PathBuf,
        backup: PathBuf,
        error: String,
    },
    #[error("could not choose an update because {0}")]
    Unsupported(String),
    #[error("the update archive is not readable: {0}")]
    Archive(String),
    #[error("could not read the GitHub response: {0}")]
    Decode(String),
    #[error("{} is not writable; move the binary to ~/.local/bin (a directory you own) and update from there", .path.display())]
    ReadOnly { path: PathBuf },
    #[error("I/O error: {0}")]
    Io(String),
}

/* ------------------------------------------------------------------------- */
/* Versions                                                                  */
/* ------------------------------------------------------------------------- */

/// A semantic version as it appears in a release tag.
///
/// Pre-release suffixes (`desktop-v0.1.5-rc.1`) sort *below* the plain release,
/// which is what semver says and what a person expects from "should I update?".
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Version {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    /// Dot-separated pre-release identifiers, empty for a release.
    pub pre: String,
}

impl Version {
    /// Parse `desktop-v0.1.10`, `v0.1.10`, or `0.1.10`. Build metadata (`+…`)
    /// is dropped: it never changes which build is newer in this repo.
    pub fn parse(text: &str) -> Result<Self, UpdateError> {
        let trimmed = text.trim();
        let body = match trimmed.strip_prefix(TAG_PREFIX) {
            Some(rest) => rest,
            None => match trimmed.strip_prefix('v') {
                Some(rest) if rest.starts_with(|c: char| c.is_ascii_digit()) => rest,
                _ => trimmed,
            },
        };
        let body = body.split('+').next().unwrap_or("");
        let (core, pre) = match body.split_once('-') {
            Some((core, pre)) => (core, pre),
            None => (body, ""),
        };
        if core.is_empty() {
            return Err(UpdateError::BadTag(text.to_owned()));
        }

        let mut numbers = [0u64; 3];
        for (count, part) in core.split('.').enumerate() {
            if count == numbers.len() {
                return Err(UpdateError::BadTag(text.to_owned()));
            }
            numbers[count] = part
                .parse::<u64>()
                .map_err(|_| UpdateError::BadTag(text.to_owned()))?;
        }

        if !pre.is_empty()
            && !pre
                .split('.')
                .all(|part| !part.is_empty() && part.chars().all(valid_ident_char))
        {
            return Err(UpdateError::BadTag(text.to_owned()));
        }

        Ok(Self {
            major: numbers[0],
            minor: numbers[1],
            patch: numbers[2],
            pre: pre.to_owned(),
        })
    }

    /// Parse from a release tag, which must carry [`TAG_PREFIX`].
    pub fn from_tag(tag: &str) -> Result<Self, UpdateError> {
        let rest = tag
            .strip_prefix(TAG_PREFIX)
            .ok_or_else(|| UpdateError::BadTag(tag.to_owned()))?;
        Self::parse(rest)
    }

    #[must_use]
    pub fn is_prerelease(&self) -> bool {
        !self.pre.is_empty()
    }
}

fn valid_ident_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-'
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)?;
        if !self.pre.is_empty() {
            write!(f, "-{}", self.pre)?;
        }
        Ok(())
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Version {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| compare_pre(&self.pre, &other.pre))
    }
}

/// Semver rule: no pre-release at all beats any pre-release; otherwise compare
/// identifiers left to right, with numeric identifiers below alphanumeric ones.
fn compare_pre(left: &str, right: &str) -> Ordering {
    match (left.is_empty(), right.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        (false, false) => {
            let mut lhs = left.split('.');
            let mut rhs = right.split('.');
            loop {
                match (lhs.next(), rhs.next()) {
                    (None, None) => return Ordering::Equal,
                    (None, Some(_)) => return Ordering::Less,
                    (Some(_), None) => return Ordering::Greater,
                    (Some(a), Some(b)) => {
                        let ordering = compare_ident(a, b);
                        if ordering != Ordering::Equal {
                            return ordering;
                        }
                    }
                }
            }
        }
    }
}

fn compare_ident(left: &str, right: &str) -> Ordering {
    match (left.parse::<u64>(), right.parse::<u64>()) {
        (Ok(a), Ok(b)) => a.cmp(&b),
        (Ok(_), Err(_)) => Ordering::Less,
        (Err(_), Ok(_)) => Ordering::Greater,
        (Err(_), Err(_)) => left.cmp(right),
    }
}

/* ------------------------------------------------------------------------- */
/* Automatic update policy                                                    */
/* ------------------------------------------------------------------------- */

/// How often a long-running window re-checks GitHub for a release.
pub const PERIODIC_CHECK_SECS: i64 = 60 * 60;

/// A window focus is a cheap trigger, but not so cheap that alt-tabbing hits
/// GitHub every few seconds. Matches the mobile foreground cadence closely
/// while keeping the API polite.
pub const FOREGROUND_CHECK_SECS: i64 = 5 * 60;

/// How long "Later" hides a voluntary update, matching mobile's update snooze.
pub const SNOOZE_SECS: i64 = 3 * 24 * 60 * 60;

/// What caused an update check.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CheckTrigger {
    Startup,
    Foreground,
    Periodic,
    Manual,
}

/// What the app should do after a check finds a newer release.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateAction {
    /// A newer release exists, but it was skipped or snoozed; stay quiet.
    Ignore,
    /// Download, verify and apply in the background, then offer a restart.
    Download,
    /// Show the release and let the person choose Download or Later.
    Ask,
}

/// Updater state persisted in `desktop.json`.
///
/// Timestamps are Unix seconds so they survive restarts and can be compared
/// without a wall-clock dependency in the pure policy functions.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePrefs {
    /// A version the person asked never to be prompted about automatically.
    /// A manual check still offers it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skipped_version: Option<String>,
    /// The version postponed with "Later", and when (Unix seconds).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snoozed_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snoozed_at: Option<i64>,
    /// A staged release whose restart banner was dismissed with "Later".
    /// The binary is already replaced; the next launch runs it automatically.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dismissed_ready_version: Option<String>,
    /// When the last check finished, success or failure (Unix seconds).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_checked_at: Option<i64>,
}

fn same_version(saved: Option<&str>, version: &Version) -> bool {
    saved.is_some_and(|saved| {
        Version::parse(saved).is_ok_and(|parsed| parsed == *version)
            || saved.trim() == version.to_string()
    })
}

impl UpdatePrefs {
    pub fn mark_checked(&mut self, now: i64) {
        self.last_checked_at = Some(now);
    }

    /// Postpone this exact version for [`SNOOZE_SECS`]. A newer release is
    /// offered immediately, exactly like the mobile snooze.
    pub fn snooze(&mut self, version: &Version, now: i64) {
        self.snoozed_version = Some(version.to_string());
        self.snoozed_at = Some(now);
    }

    pub fn skip(&mut self, version: &Version) {
        self.skipped_version = Some(version.to_string());
    }

    pub fn dismiss_ready(&mut self, version: &Version) {
        self.dismissed_ready_version = Some(version.to_string());
    }

    pub fn is_snoozed(&self, version: &Version, now: i64) -> bool {
        let Some(at) = self.snoozed_at else {
            return false;
        };
        if !same_version(self.snoozed_version.as_deref(), version) {
            return false;
        }
        now.saturating_sub(at) < SNOOZE_SECS
    }

    pub fn is_skipped(&self, version: &Version) -> bool {
        same_version(self.skipped_version.as_deref(), version)
    }

    pub fn ready_dismissed(&self, version: &Version) -> bool {
        same_version(self.dismissed_ready_version.as_deref(), version)
    }

    /// The release is installed; old skip/snooze/dismiss markers no longer
    /// apply, while a different future version keeps its own state.
    pub fn clear_for_installed(&mut self, version: &Version) {
        if same_version(self.skipped_version.as_deref(), version) {
            self.skipped_version = None;
        }
        if same_version(self.snoozed_version.as_deref(), version) {
            self.snoozed_version = None;
            self.snoozed_at = None;
        }
        if same_version(self.dismissed_ready_version.as_deref(), version) {
            self.dismissed_ready_version = None;
        }
    }
}

/// Whether an automatic trigger is allowed to contact GitHub right now.
/// Manual checks always run, even when automatic updates are off.
#[must_use]
pub fn should_check(trigger: CheckTrigger, auto: bool, prefs: &UpdatePrefs, now: i64) -> bool {
    match trigger {
        CheckTrigger::Manual => true,
        CheckTrigger::Startup => auto,
        CheckTrigger::Periodic => auto && due(prefs.last_checked_at, now, PERIODIC_CHECK_SECS),
        CheckTrigger::Foreground => auto && due(prefs.last_checked_at, now, FOREGROUND_CHECK_SECS),
    }
}

fn due(last: Option<i64>, now: i64, interval: i64) -> bool {
    match last {
        None => true,
        // A clock moved backwards must not suppress checks forever.
        Some(at) => now < at || now.saturating_sub(at) >= interval,
    }
}

/// Decide what to do with a release the feed offered.
///
/// A manual check overrides a previous skip/snooze, matching mobile's Settings
/// check. Automatic checks honour both. The returned action selects whether
/// the app downloads silently or shows the explicit Download/Later prompt
/// (automatic updates switched off).
#[must_use]
pub fn decide_update(
    release: &Version,
    current: &Version,
    prefs: &UpdatePrefs,
    auto: bool,
    manual: bool,
    now: i64,
) -> UpdateAction {
    if release <= current {
        return UpdateAction::Ignore;
    }
    if !manual && (prefs.is_skipped(release) || prefs.is_snoozed(release, now)) {
        return UpdateAction::Ignore;
    }
    if auto {
        UpdateAction::Download
    } else {
        UpdateAction::Ask
    }
}

/// Whether the "Restart to update" banner should be visible for a staged
/// release. Settings still offers the Restart button after "Later".
#[must_use]
pub fn should_prompt_restart(version: &Version, prefs: &UpdatePrefs) -> bool {
    !prefs.ready_dismissed(version)
}

/// Human copy for the last check line in Settings.
#[must_use]
pub fn last_checked_label(last_checked_at: Option<i64>, now: i64) -> String {
    let Some(at) = last_checked_at else {
        return "never checked".to_owned();
    };
    let elapsed = now.saturating_sub(at).max(0);
    if elapsed < 60 {
        "checked just now".to_owned()
    } else if elapsed < 60 * 60 {
        format!("checked {} min ago", elapsed / 60)
    } else if elapsed < 24 * 60 * 60 {
        format!("checked {} h ago", elapsed / 3600)
    } else {
        format!("checked {} d ago", elapsed / 86_400)
    }
}

/* ------------------------------------------------------------------------- */
/* Releases                                                                  */
/* ------------------------------------------------------------------------- */

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Asset {
    pub name: String,
    pub url: String,
    pub size: u64,
}

#[derive(Clone, Debug)]
pub struct Release {
    pub tag: String,
    pub version: Version,
    pub assets: Vec<Asset>,
    /// The release page, for a person who wants to read the notes.
    pub page: Option<String>,
}

impl Release {
    /// The platform label used in asset names, e.g. `linux-x86_64`.
    pub fn platform(&self, target: &str) -> Result<&'static str, UpdateError> {
        platform_for_target(target)
    }

    /// The archive for `target` plus its `.sha256` sibling.
    ///
    /// Both URLs must be on a GitHub host. They are checked here rather than at
    /// download time so release selection can skip a release whose asset URL
    /// was tampered with and fall back to an older, intact one.
    pub fn asset_for(&self, target: &str) -> Result<(&Asset, &Asset), UpdateError> {
        let asset = asset_for_target(self, target)?;
        let checksum_name = format!("{}.sha256", asset.name);
        let checksum = self
            .assets
            .iter()
            .find(|candidate| candidate.name == checksum_name)
            .ok_or_else(|| UpdateError::NoChecksum {
                tag: self.tag.clone(),
                asset: asset.name.clone(),
            })?;
        check_asset_url(&asset.url)?;
        check_asset_url(&checksum.url)?;
        Ok((asset, checksum))
    }
}

/// Refuse any asset URL that is not an `https` URL on [`ASSET_HOSTS`].
fn check_asset_url(url: &str) -> Result<(), UpdateError> {
    let foreign = || UpdateError::AssetHost(url.to_owned());
    let parsed = reqwest::Url::parse(url).map_err(|_| foreign())?;
    if parsed.scheme() != "https" {
        return Err(foreign());
    }
    let host = parsed.host_str().ok_or_else(foreign)?;
    if !ASSET_HOSTS
        .iter()
        .any(|allowed| host.eq_ignore_ascii_case(allowed))
    {
        return Err(foreign());
    }
    Ok(())
}

#[derive(Deserialize)]
struct RawRelease {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<RawAsset>,
    #[serde(default)]
    html_url: Option<String>,
}

#[derive(Deserialize)]
struct RawAsset {
    #[serde(default)]
    name: String,
    #[serde(default)]
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

/// Every usable release from a recorded GitHub JSON body, newest first.
///
/// Drafts and GitHub-marked pre-releases are skipped, as is any tag that is not
/// a `desktop-v*` version: one broken release must never hide a good one.
///
/// The whole list matters because the matrix uploads each platform's archive
/// independently with `fail-fast: false`: a release can genuinely be missing
/// three of five archives, and a machine whose archive is missing must fall
/// back to the previous complete release instead of failing.
pub fn parse_all_releases(json: &[u8]) -> Result<Vec<Release>, UpdateError> {
    let raw: Vec<RawRelease> =
        serde_json::from_slice(json).map_err(|error| UpdateError::Decode(error.to_string()))?;

    let mut releases = Vec::new();
    for entry in raw {
        if entry.draft || entry.prerelease {
            continue;
        }
        if !entry.tag_name.starts_with(TAG_PREFIX) {
            continue;
        }
        let Ok(version) = Version::from_tag(&entry.tag_name) else {
            continue;
        };
        releases.push(Release {
            version,
            tag: entry.tag_name,
            assets: entry
                .assets
                .into_iter()
                .map(|asset| Asset {
                    name: asset.name,
                    url: asset.browser_download_url,
                    size: asset.size,
                })
                .collect(),
            page: entry.html_url,
        });
    }
    releases.sort_by(|left, right| right.version.cmp(&left.version));
    Ok(releases)
}

/// Pick the newest release from a recorded GitHub JSON body.
///
/// Kept for callers that only want "what does the feed offer"; the updater
/// itself uses [`installable`] so a release without this machine's archive
/// cannot hide an older one that has it.
pub fn parse_releases(json: &[u8]) -> Result<Option<Release>, UpdateError> {
    Ok(parse_all_releases(json)?.into_iter().next())
}

/// The newest release in `releases` that can actually install on `target` — it
/// must list both the archive and its `.sha256` sibling for this platform.
///
/// A known platform with no such release at all is [`UpdateError::NoAsset`];
/// an unknown target is [`UpdateError::UnsupportedTarget`].
pub fn installable<'a>(releases: &'a [Release], target: &str) -> Result<&'a Release, UpdateError> {
    let platform = platform_for_target(target)?;
    let newest = releases.first().ok_or(UpdateError::NoRelease)?;
    releases
        .iter()
        .find(|release| release.asset_for(target).is_ok())
        .ok_or_else(|| UpdateError::NoAsset {
            tag: newest.tag.clone(),
            platform,
        })
}

/// Map a Rust target triple to the platform label the CI workflow bakes into
/// the asset names. An unknown triple is an error, never a guessed download.
pub fn platform_for_target(target: &str) -> Result<&'static str, UpdateError> {
    let platform = match target {
        "x86_64-unknown-linux-gnu" => "linux-x86_64",
        "aarch64-unknown-linux-gnu" => "linux-aarch64",
        "x86_64-pc-windows-msvc" => "windows-x86_64",
        "aarch64-apple-darwin" => "macos-arm64",
        "x86_64-apple-darwin" => "macos-x86_64",
        _ => return Err(UpdateError::UnsupportedTarget(target.to_owned())),
    };
    Ok(platform)
}

/// The target triple this binary was compiled for.
#[must_use]
pub const fn host_target() -> &'static str {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "x86_64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "aarch64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "x86_64-pc-windows-msvc"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "aarch64-apple-darwin"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "x86_64-apple-darwin"
    }
    #[cfg(not(any(
        all(
            target_os = "linux",
            any(target_arch = "x86_64", target_arch = "aarch64")
        ),
        all(target_os = "windows", target_arch = "x86_64"),
        all(
            target_os = "macos",
            any(target_arch = "aarch64", target_arch = "x86_64")
        ),
    )))]
    {
        ""
    }
}

/// Windows releases ship a `.zip`; everything else ships `.tar.gz`.
fn archive_extension(platform: &str) -> &'static str {
    if platform.starts_with("windows") {
        "zip"
    } else {
        "tar.gz"
    }
}

/// The archive asset for `target`, or a typed "no asset for this platform".
pub fn asset_for_target<'a>(release: &'a Release, target: &str) -> Result<&'a Asset, UpdateError> {
    let platform = platform_for_target(target)?;
    let name = format!("ppipac-desktop-{platform}.{}", archive_extension(platform));
    release
        .assets
        .iter()
        .find(|asset| asset.name == name)
        .ok_or_else(|| UpdateError::NoAsset {
            tag: release.tag.clone(),
            platform,
        })
}

/* ------------------------------------------------------------------------- */
/* Network                                                                   */
/* ------------------------------------------------------------------------- */

/// A client with the timeout and headers GitHub expects.
pub fn client(timeout: Duration) -> Result<reqwest::Client, UpdateError> {
    reqwest::Client::builder()
        // GitHub rejects requests without a User-Agent with a 403.
        .user_agent(concat!("ppipac-desktop/", env!("CARGO_PKG_VERSION")))
        .timeout(timeout)
        .build()
        .map_err(|error| UpdateError::Network(error.to_string()))
}

/// Fetch every desktop release from GitHub, newest first.
pub async fn releases(timeout: Duration) -> Result<Vec<Release>, UpdateError> {
    let client = client(timeout)?;
    releases_with(&client).await
}

pub async fn releases_with(client: &reqwest::Client) -> Result<Vec<Release>, UpdateError> {
    let response = client
        .get(RELEASES_URL)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|error| UpdateError::Network(error.to_string()))?;

    let status = response.status();
    if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::TOO_MANY_REQUESTS
    {
        let retry_after_secs = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.trim().parse::<u64>().ok());
        return Err(UpdateError::RateLimited { retry_after_secs });
    }
    if !status.is_success() {
        return Err(UpdateError::Http {
            status: status.as_u16(),
        });
    }

    let body = response
        .bytes()
        .await
        .map_err(|error| UpdateError::Network(error.to_string()))?;
    let releases = parse_all_releases(&body)?;
    if releases.is_empty() {
        return Err(UpdateError::NoRelease);
    }
    Ok(releases)
}

/// The newest release on the feed, whether or not it has this machine's
/// archive. Used to describe the feed; [`check`] is what decides to update.
pub async fn latest(timeout: Duration) -> Result<Release, UpdateError> {
    let client = client(timeout)?;
    latest_with(&client).await
}

pub async fn latest_with(client: &reqwest::Client) -> Result<Release, UpdateError> {
    releases_with(client)
        .await?
        .into_iter()
        .next()
        .ok_or(UpdateError::NoRelease)
}

/// The newest release that can install here, but only when it is newer than
/// this binary. `None` means genuinely up to date: some release for this target
/// exists and none of them is newer.
pub async fn check(timeout: Duration) -> Result<Option<Release>, UpdateError> {
    let current = Version::parse(CURRENT_VERSION)?;
    let releases = releases(timeout).await?;
    let release = installable(&releases, host_target())?;
    Ok((release.version > current).then(|| release.clone()))
}

/* ------------------------------------------------------------------------- */
/* Download, verify, unpack                                                  */
/* ------------------------------------------------------------------------- */

/// A verified binary waiting next to the running one.
#[derive(Clone, Debug)]
pub struct Staged {
    /// The unpacked binary, still under its temporary name.
    pub binary: PathBuf,
    /// The path it was swapped into — the real installed binary. Carried along
    /// because after a swap `current_exe()` no longer names it: on Linux the
    /// old inode is unlinked and its path ends in `" (deleted)"`.
    pub target: PathBuf,
    pub version: Version,
    pub tag: String,
}

/// The path the updater installs to inside `dir`.
///
/// Never derive this from `current_exe()` once a swap has happened: on Linux
/// the running inode has no name and the old path reads
/// `…/ppipac-desktop (deleted)`.
#[must_use]
pub fn installed_binary(dir: &Path) -> PathBuf {
    dir.join(BINARY_NAME)
}

/// The directory the running binary lives in — where the update is staged, so
/// the final rename stays on one filesystem.
pub fn install_dir() -> Result<PathBuf, UpdateError> {
    let exe = std::env::current_exe().map_err(|error| UpdateError::Io(error.to_string()))?;
    exe.parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| UpdateError::Io("the running binary has no directory".to_owned()))
}

/// The path of the running binary itself.
///
/// Only meaningful *before* an update is applied. Restarting an update, or
/// applying a second one in the same process, must use [`installed_binary`].
pub fn running_binary() -> Result<PathBuf, UpdateError> {
    std::env::current_exe().map_err(|error| UpdateError::Io(error.to_string()))
}

/// The name a Windows swap moves the running binary aside to. Same-directory
/// rename, so it is still on one filesystem.
fn old_binary_path(target: &Path) -> PathBuf {
    if cfg!(windows) {
        target.with_extension("old.exe")
    } else {
        target.with_extension("old")
    }
}

/// Per-process temporary names: two updaters running at once must never write
/// each other's file, and one instance's boot cleanup must not unlink a file the
/// other instance is still streaming.
fn download_path(dir: &Path, pid: u32) -> PathBuf {
    dir.join(format!("{DOWNLOAD_NAME}.{pid}"))
}

fn staged_path(dir: &Path, pid: u32) -> PathBuf {
    dir.join(format!("{STAGED_NAME}.{pid}"))
}

/// Can this directory be written to by the current user? Fails with
/// [`UpdateError::ReadOnly`] and an actionable message when it cannot.
pub fn ensure_writable(dir: &Path) -> Result<(), UpdateError> {
    let probe = dir.join(".ppipac-update-probe");
    match File::create(&probe) {
        Ok(file) => {
            drop(file);
            let _ = fs::remove_file(&probe);
            Ok(())
        }
        Err(error) => Err(read_only(dir, &error)),
    }
}

/// Recover from an interrupted replace, then remove leftovers. Safe to call on
/// every start.
///
/// The Windows swap moves the running `.exe` aside before the staged binary
/// takes its name, so a crash in between leaves no binary at the target path
/// and the only surviving copy at `*.old.exe`. Recovery therefore runs first,
/// before anything is deleted; only once `target` exists may the backup and the
/// staged file go. A failed restore is returned (and logged by the caller),
/// never swallowed.
pub fn cleanup_stale(dir: &Path) -> Result<(), UpdateError> {
    let target = installed_binary(dir);
    let old = old_binary_path(&target);

    if !target.exists() && old.exists() {
        fs::rename(&old, &target).map_err(|error| UpdateError::Restore {
            target: target.clone(),
            backup: old.clone(),
            error: error.to_string(),
        })?;
        eprintln!(
            "ppipac: restored an interrupted update at {}",
            target.display()
        );
    }

    if target.exists() {
        // The binary is in place; everything else here is a leftover.
        let _ = fs::remove_file(&old);
        for name in [
            STAGED_NAME,
            DOWNLOAD_NAME,
            "ppipac-desktop.old",
            "ppipac-desktop.old.exe",
        ] {
            let _ = fs::remove_file(dir.join(name));
        }
        // Our own interrupted attempt, and only ours: another instance's
        // in-progress file carries a different pid and must survive.
        let pid = std::process::id();
        let _ = fs::remove_file(download_path(dir, pid));
        let _ = fs::remove_file(staged_path(dir, pid));
    }
    Ok(())
}

/// Create a file that must not already exist. `create_new` opens with
/// `O_CREAT | O_EXCL`, which also fails on a symlink, so a planted link cannot
/// redirect the write. A leftover from our own earlier attempt is unlinked —
/// unlinking a symlink removes the link, it never follows it.
fn create_new_file(path: &Path) -> Result<File, std::io::Error> {
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
    {
        Ok(file) => Ok(file),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            fs::remove_file(path)?;
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
        }
        Err(error) => Err(error),
    }
}

/// Download the release archive, verify it against its `.sha256` sibling, and
/// unpack the binary next to `dir`.
pub async fn download_and_verify(
    client: &reqwest::Client,
    release: &Release,
    target: &str,
    dir: &Path,
) -> Result<Staged, UpdateError> {
    ensure_writable(dir)?;
    let (asset, checksum_asset) = release.asset_for(target)?;

    let pid = std::process::id();
    let download = download_path(dir, pid);
    let mut file = create_new_file(&download)
        .map_err(|error| read_only_or_io(dir.join(DOWNLOAD_NAME), &error))?;
    let mut hasher = Sha256::new();
    let mut response = client
        .get(&asset.url)
        .send()
        .await
        .map_err(|error| UpdateError::Network(error.to_string()))?;
    if !response.status().is_success() {
        let _ = fs::remove_file(&download);
        return Err(UpdateError::Http {
            status: response.status().as_u16(),
        });
    }
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| UpdateError::Network(error.to_string()))?
    {
        hasher.update(&chunk);
        if let Err(error) = file.write_all(&chunk) {
            let _ = fs::remove_file(&download);
            return Err(UpdateError::Io(error.to_string()));
        }
    }
    file.sync_all()
        .map_err(|error| UpdateError::Io(error.to_string()))?;
    drop(file);

    let streamed = hex(&hasher.finalize());
    let expected = fetch_checksum(client, &checksum_asset.url).await?;
    if let Err(error) = verify_checksum(&asset.name, &expected, &streamed) {
        let _ = fs::remove_file(&download);
        return Err(error);
    }

    // Verify the bytes that are actually unpacked, not just the stream that
    // wrote the file: the directory can be shared, so hash what was read back.
    let bytes = fs::read(&download).map_err(|error| UpdateError::Io(error.to_string()))?;
    let read_back = hex(&Sha256::digest(&bytes));
    if !read_back.eq_ignore_ascii_case(&streamed) {
        let _ = fs::remove_file(&download);
        return Err(UpdateError::Changed {
            asset: asset.name.clone(),
        });
    }
    if let Err(error) = verify_checksum(&asset.name, &expected, &read_back) {
        let _ = fs::remove_file(&download);
        return Err(error);
    }

    let staged = staged_path(dir, pid);
    let unpacked = extract_binary(&bytes, BINARY_NAME, &staged);
    let _ = fs::remove_file(&download);
    unpacked?;

    Ok(Staged {
        binary: staged,
        target: installed_binary(dir),
        version: release.version.clone(),
        tag: release.tag.clone(),
    })
}

/// Download, verify, unpack, and swap in one call. Used by `--self-update` and
/// by the in-app button; callers that want per-step progress drive the three
/// functions above by hand instead.
pub async fn install(release: &Release, target: &str) -> Result<Staged, UpdateError> {
    let dir = install_dir()?;
    let client = client(DOWNLOAD_TIMEOUT)?;
    let staged = download_and_verify(&client, release, target, &dir).await?;
    // The target comes from `install_dir()`, not from `current_exe()`: on Unix
    // it is the same path, but it stays correct even if the process has already
    // been through one swap.
    apply(&staged.binary, &staged.target)?;
    Ok(staged)
}

/// Replace `target` with the verified `staged` binary.
pub fn apply(staged: &Path, target: &Path) -> Result<(), UpdateError> {
    let dir = target
        .parent()
        .ok_or_else(|| UpdateError::Io("the binary has no directory".to_owned()))?;
    ensure_writable(dir)?;
    replace(staged, target)
}

/// Linux and macOS allow `rename` over the path of a running binary: the open
/// inode stays alive until the process exits.
#[cfg(unix)]
fn replace(staged: &Path, target: &Path) -> Result<(), UpdateError> {
    fs::rename(staged, target).map_err(|error| read_only_or_io(target.to_path_buf(), &error))
}

/// Windows locks a running `.exe`, so the running one is moved aside first and
/// removed on the next start (see [`cleanup_stale`]).
#[cfg(windows)]
fn replace(staged: &Path, target: &Path) -> Result<(), UpdateError> {
    let old = old_binary_path(target);
    let _ = fs::remove_file(&old);
    fs::rename(target, &old).map_err(|error| read_only_or_io(target.to_path_buf(), &error))?;
    match fs::rename(staged, target) {
        Ok(()) => Ok(()),
        Err(error) => {
            // Put the working binary back; if even that fails, say so loudly —
            // the only complete binary is now the `.old` one, and boot recovery
            // in `cleanup_stale` is what will pick it up.
            match fs::rename(&old, target) {
                Ok(()) => Err(read_only_or_io(target.to_path_buf(), &error)),
                Err(restore_error) => Err(UpdateError::Restore {
                    target: target.to_path_buf(),
                    backup: old,
                    error: format!(
                        "{error}; moving the old binary back failed too: {restore_error}"
                    ),
                }),
            }
        }
    }
}

#[cfg(not(any(unix, windows)))]
fn replace(_staged: &Path, _target: &Path) -> Result<(), UpdateError> {
    Err(UpdateError::Unsupported(
        "this platform has no in-place update path".to_owned(),
    ))
}

fn read_only(path: impl AsRef<Path>, error: &std::io::Error) -> UpdateError {
    read_only_or_io(path.as_ref().to_path_buf(), error)
}

fn read_only_or_io(path: PathBuf, error: &std::io::Error) -> UpdateError {
    if error.kind() == std::io::ErrorKind::PermissionDenied {
        UpdateError::ReadOnly { path }
    } else {
        UpdateError::Io(error.to_string())
    }
}

async fn fetch_checksum(client: &reqwest::Client, url: &str) -> Result<String, UpdateError> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| UpdateError::Network(error.to_string()))?;
    if !response.status().is_success() {
        return Err(UpdateError::Http {
            status: response.status().as_u16(),
        });
    }
    let body = response
        .text()
        .await
        .map_err(|error| UpdateError::Network(error.to_string()))?;
    Ok(body)
}

/// Parse the `sha256sum` line (`<hex>  <name>` / `<hex> *<name>`) and compare.
pub fn verify_checksum(asset: &str, expected_text: &str, actual: &str) -> Result<(), UpdateError> {
    let expected = expected_text
        .split_whitespace()
        .next()
        .map(|value| value.trim_start_matches('*').to_ascii_lowercase())
        .filter(|value| value.len() == 64 && value.chars().all(|c| c.is_ascii_hexdigit()))
        .ok_or_else(|| UpdateError::Decode("the .sha256 file holds no sha256".to_owned()))?;
    if !expected.eq_ignore_ascii_case(actual) {
        return Err(UpdateError::Checksum {
            asset: asset.to_owned(),
            expected,
            actual: actual.to_owned(),
        });
    }
    Ok(())
}

/// Lowercase hex, the shape `sha256sum` prints.
#[must_use]
pub fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(char::from(DIGITS[usize::from(byte >> 4)]));
        out.push(char::from(DIGITS[usize::from(byte & 0x0f)]));
    }
    out
}

/* ------------------------------------------------------------------------- */
/* Archive reading                                                           */
/* ------------------------------------------------------------------------- */

/// Write `bytes` to `out` and mark it executable on Unix.
fn extract_binary(archive: &[u8], wanted: &str, out: &Path) -> Result<(), UpdateError> {
    if archive.starts_with(b"PK\x03\x04") {
        let body = zip_entry(archive, wanted)?.ok_or_else(|| missing(wanted))?;
        write_binary(out, &body)
    } else if archive.starts_with(&[0x1f, 0x8b]) {
        let mut tar = Vec::new();
        GzDecoder::new(archive)
            .read_to_end(&mut tar)
            .map_err(|error| UpdateError::Archive(format!("gzip: {error}")))?;
        let body = tar_entry(&tar, wanted)?.ok_or_else(|| missing(wanted))?;
        write_binary(out, body)
    } else {
        Err(UpdateError::Archive(
            "the download is neither a tar.gz nor a zip".to_owned(),
        ))
    }
}

fn missing(wanted: &str) -> UpdateError {
    UpdateError::Archive(format!("{wanted} is not in the archive"))
}

fn write_binary(out: &Path, bytes: &[u8]) -> Result<(), UpdateError> {
    let mut file =
        create_new_file(out).map_err(|error| read_only_or_io(out.to_path_buf(), &error))?;
    file.write_all(bytes)
        .map_err(|error| UpdateError::Io(error.to_string()))?;
    file.sync_all()
        .map_err(|error| UpdateError::Io(error.to_string()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(out, fs::Permissions::from_mode(0o755))
            .map_err(|error| UpdateError::Io(error.to_string()))?;
    }
    Ok(())
}

fn basename(name: &str) -> &str {
    name.rsplit('/').next().unwrap_or(name)
}

/// Find one `ustar` entry by file name and return its bytes.
fn tar_entry<'a>(tar: &'a [u8], wanted: &str) -> Result<Option<&'a [u8]>, UpdateError> {
    let mut offset = 0;
    while offset + 512 <= tar.len() {
        let header = &tar[offset..offset + 512];
        if header.iter().all(|byte| *byte == 0) {
            return Ok(None);
        }
        if !tar_checksum_ok(header) {
            return Err(UpdateError::Archive(
                "the tar header checksum does not match".to_owned(),
            ));
        }
        let name = tar_str(&header[0..100]);
        let prefix = tar_str(&header[345..500]);
        let size = tar_octal(&header[124..136])? as usize;
        let kind = header[156];
        let data_start = offset + 512;
        let data_end = data_start
            .checked_add(size)
            .filter(|end| *end <= tar.len())
            .ok_or_else(|| UpdateError::Archive("the tar archive is truncated".to_owned()))?;

        let full = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        // Type '0' and the legacy NUL are regular files; directories ('5') and
        // metadata entries ('x', 'g', 'L') have nothing we want.
        if (kind == b'0' || kind == 0) && basename(&full) == wanted {
            return Ok(Some(&tar[data_start..data_end]));
        }
        let padded = size.div_ceil(512) * 512;
        offset = data_start + padded;
    }
    Ok(None)
}

fn tar_str(field: &[u8]) -> String {
    let end = field
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(field.len());
    String::from_utf8_lossy(&field[..end]).trim_end().to_owned()
}

fn tar_octal(field: &[u8]) -> Result<u64, UpdateError> {
    let text = tar_str(field);
    let digits = text.trim();
    if digits.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(digits, 8)
        .map_err(|_| UpdateError::Archive("the tar header has a non-octal size".to_owned()))
}

fn tar_checksum_ok(header: &[u8]) -> bool {
    let Ok(expected) = tar_octal(&header[148..156]) else {
        return false;
    };
    let sum: u64 = header
        .iter()
        .enumerate()
        .map(|(index, byte)| {
            if (148..156).contains(&index) {
                u64::from(b' ')
            } else {
                u64::from(*byte)
            }
        })
        .sum();
    sum == expected
}

fn le_u16(bytes: &[u8], at: usize) -> Option<u16> {
    let slice = bytes.get(at..at + 2)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn le_u32(bytes: &[u8], at: usize) -> Option<u32> {
    let slice = bytes.get(at..at + 4)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// Find one zip entry by file name and return its (decompressed) bytes.
///
/// The central directory is the source of truth: `Compress-Archive` on the
/// Windows runner may or may not fill in local-header sizes, but the central
/// directory always has them.
fn zip_entry(zip: &[u8], wanted: &str) -> Result<Option<Vec<u8>>, UpdateError> {
    let eocd = find_last(zip, b"PK\x05\x06")
        .ok_or_else(|| UpdateError::Archive("the zip has no central directory".to_owned()))?;
    let count = usize::from(le_u16(zip, eocd + 10).unwrap_or(0));
    let dir_offset = le_u32(zip, eocd + 16).unwrap_or(0) as usize;
    if dir_offset == u32::MAX as usize {
        return Err(UpdateError::Archive(
            "zip64 archives are not supported".to_owned(),
        ));
    }

    let mut cursor = dir_offset;
    for _ in 0..count {
        if zip.get(cursor..cursor + 4) != Some(b"PK\x01\x02") {
            return Err(UpdateError::Archive(
                "the zip central directory is damaged".to_owned(),
            ));
        }
        let method = le_u16(zip, cursor + 10).unwrap_or(0);
        let compressed_size = le_u32(zip, cursor + 20).unwrap_or(0) as usize;
        let name_len = usize::from(le_u16(zip, cursor + 28).unwrap_or(0));
        let extra_len = usize::from(le_u16(zip, cursor + 30).unwrap_or(0));
        let comment_len = usize::from(le_u16(zip, cursor + 32).unwrap_or(0));
        let local_offset = le_u32(zip, cursor + 42).unwrap_or(0) as usize;
        let name = zip
            .get(cursor + 46..cursor + 46 + name_len)
            .ok_or_else(|| UpdateError::Archive("the zip entry name is truncated".to_owned()))?;
        let name = String::from_utf8_lossy(name);

        if basename(&name) == wanted {
            if zip.get(local_offset..local_offset + 4) != Some(b"PK\x03\x04") {
                return Err(UpdateError::Archive(
                    "the zip local header is damaged".to_owned(),
                ));
            }
            let local_name = usize::from(le_u16(zip, local_offset + 26).unwrap_or(0));
            let local_extra = usize::from(le_u16(zip, local_offset + 28).unwrap_or(0));
            let start = local_offset + 30 + local_name + local_extra;
            let body = zip
                .get(start..start + compressed_size)
                .ok_or_else(|| UpdateError::Archive("the zip entry is truncated".to_owned()))?;
            return match method {
                0 => Ok(Some(body.to_vec())),
                8 => {
                    let mut out = Vec::new();
                    DeflateDecoder::new(body)
                        .read_to_end(&mut out)
                        .map_err(|error| UpdateError::Archive(format!("deflate: {error}")))?;
                    Ok(Some(out))
                }
                other => Err(UpdateError::Archive(format!(
                    "zip compression method {other} is not supported"
                ))),
            };
        }
        cursor += 46 + name_len + extra_len + comment_len;
    }
    Ok(None)
}

fn find_last(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .rposition(|window| window == needle)
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;

    const RELEASE_JSON: &str = r#"[
      {
        "tag_name": "v0.4.27",
        "name": "server 0.4.27",
        "draft": false,
        "prerelease": false,
        "html_url": "https://github.com/clipspace/ppipac/releases/tag/v0.4.27",
        "assets": [
          {"name": "ppipac-server.tar.gz", "browser_download_url": "https://example.invalid/server", "size": 1}
        ]
      },
      {
        "tag_name": "desktop-v0.1.9",
        "draft": false,
        "prerelease": false,
        "html_url": "https://github.com/clipspace/ppipac/releases/tag/desktop-v0.1.9",
        "assets": [
          {"name": "ppipac-desktop-linux-x86_64.tar.gz", "browser_download_url": "https://example.invalid/old", "size": 10},
          {"name": "ppipac-desktop-linux-x86_64.tar.gz.sha256", "browser_download_url": "https://example.invalid/old.sha256", "size": 80}
        ]
      },
      {
        "tag_name": "desktop-v0.1.10",
        "draft": false,
        "prerelease": false,
        "html_url": "https://github.com/clipspace/ppipac/releases/tag/desktop-v0.1.10",
        "assets": [
          {"name": "ppipac-desktop-linux-x86_64.tar.gz", "browser_download_url": "https://example.invalid/new", "size": 20},
          {"name": "ppipac-desktop-linux-x86_64.tar.gz.sha256", "browser_download_url": "https://example.invalid/new.sha256", "size": 80}
        ]
      },
      {
        "tag_name": "desktop-v0.1.11-rc.1",
        "draft": false,
        "prerelease": true,
        "html_url": null,
        "assets": []
      },
      {
        "tag_name": "desktop-vnot-a-version",
        "draft": false,
        "prerelease": false,
        "html_url": null,
        "assets": []
      }
    ]"#;

    fn release(tag: &str, assets: &[&str]) -> Release {
        release_from(
            tag,
            "https://github.com/clipspace/ppipac/releases/download/x",
            assets,
        )
    }

    fn release_from(tag: &str, base: &str, assets: &[&str]) -> Release {
        Release {
            tag: tag.to_owned(),
            version: Version::from_tag(tag).expect("tag"),
            assets: assets
                .iter()
                .map(|name| Asset {
                    name: (*name).to_owned(),
                    url: format!("{base}/{name}"),
                    size: 1,
                })
                .collect(),
            page: None,
        }
    }

    #[test]
    fn version_orders_numerically_not_lexically() {
        let older = Version::from_tag("desktop-v0.1.9").expect("tag");
        let newer = Version::from_tag("desktop-v0.1.10").expect("tag");
        assert!(newer > older);
        assert!(Version::parse("0.2.0").expect("v") > Version::parse("0.1.99").expect("v"));
    }

    #[test]
    fn prerelease_sorts_below_release() {
        let rc = Version::parse("desktop-v0.1.5-rc.1").expect("tag");
        let stable = Version::parse("desktop-v0.1.5").expect("tag");
        assert!(
            rc < stable,
            "a release candidate is not newer than the release"
        );
        assert!(rc.is_prerelease());
        assert_eq!(rc.to_string(), "0.1.5-rc.1");
        // Numeric identifiers compare as numbers, and below alphanumeric ones.
        assert!(
            Version::parse("1.0.0-alpha").expect("v") < Version::parse("1.0.0-beta").expect("v")
        );
        assert!(
            Version::parse("1.0.0-rc.2").expect("v") < Version::parse("1.0.0-rc.10").expect("v")
        );
        assert!(Version::parse("1.0.0-1").expect("v") < Version::parse("1.0.0-alpha").expect("v"));
    }

    #[test]
    fn build_metadata_is_ignored() {
        assert_eq!(
            Version::parse("0.1.5+build.7").expect("v"),
            Version::parse("0.1.5").expect("v")
        );
    }

    #[test]
    fn malformed_tags_are_rejected() {
        for tag in [
            "desktop-v",
            "desktop-vnot-a-version",
            "desktop-v1.2.3.4",
            "v",
            "1.x.0",
        ] {
            assert!(Version::parse(tag).is_err(), "{tag} should not parse");
        }
        assert!(
            Version::from_tag("v0.1.0").is_err(),
            "the desktop-v prefix is required"
        );
        assert!(
            Version::parse("desktop-v1.2.3-rc..1").is_err(),
            "empty identifier"
        );
    }

    #[test]
    fn newest_desktop_release_wins() {
        let best = parse_releases(RELEASE_JSON.as_bytes())
            .expect("parse")
            .expect("a release");
        assert_eq!(best.tag, "desktop-v0.1.10");
        assert_eq!(best.version.to_string(), "0.1.10");
        assert_eq!(best.assets.len(), 2);
    }

    #[test]
    fn feed_without_desktop_release_is_none() {
        let json = r#"[{"tag_name":"v1.0.0","draft":false,"prerelease":false,"assets":[]}]"#;
        assert!(parse_releases(json.as_bytes()).expect("parse").is_none());
        assert!(parse_releases(b"not json").is_err());
    }

    #[test]
    fn every_supported_target_has_its_asset() {
        let names = [
            "ppipac-desktop-linux-x86_64.tar.gz",
            "ppipac-desktop-linux-x86_64.tar.gz.sha256",
            "ppipac-desktop-linux-aarch64.tar.gz",
            "ppipac-desktop-linux-aarch64.tar.gz.sha256",
            "ppipac-desktop-windows-x86_64.zip",
            "ppipac-desktop-windows-x86_64.zip.sha256",
            "ppipac-desktop-macos-arm64.tar.gz",
            "ppipac-desktop-macos-arm64.tar.gz.sha256",
            "ppipac-desktop-macos-x86_64.tar.gz",
            "ppipac-desktop-macos-x86_64.tar.gz.sha256",
        ];
        let release = release("desktop-v0.1.10", &names);
        for (target, expected) in [
            (
                "x86_64-unknown-linux-gnu",
                "ppipac-desktop-linux-x86_64.tar.gz",
            ),
            (
                "aarch64-unknown-linux-gnu",
                "ppipac-desktop-linux-aarch64.tar.gz",
            ),
            (
                "x86_64-pc-windows-msvc",
                "ppipac-desktop-windows-x86_64.zip",
            ),
            ("aarch64-apple-darwin", "ppipac-desktop-macos-arm64.tar.gz"),
            ("x86_64-apple-darwin", "ppipac-desktop-macos-x86_64.tar.gz"),
        ] {
            let (asset, checksum) = release.asset_for(target).expect("asset");
            assert_eq!(asset.name, expected);
            assert_eq!(checksum.name, format!("{expected}.sha256"));
        }
    }

    #[test]
    fn unknown_target_is_an_error_not_a_guess() {
        let release = release(
            "desktop-v0.1.10",
            &[
                "ppipac-desktop-linux-x86_64.tar.gz",
                "ppipac-desktop-linux-x86_64.tar.gz.sha256",
            ],
        );
        let error = release
            .asset_for("riscv64gc-unknown-linux-gnu")
            .expect_err("no asset");
        assert!(matches!(error, UpdateError::UnsupportedTarget(_)));

        let error = asset_for_target(&release, "aarch64-apple-darwin").expect_err("no asset");
        assert!(
            matches!(error, UpdateError::NoAsset { .. }),
            "a known platform with no asset is a different error"
        );
    }

    #[test]
    fn checksum_mismatch_is_loud() {
        let actual = hex(&[0xab_u8; 32]);
        assert!(verify_checksum("a.tar.gz", &actual, &actual).is_ok());
        let error =
            verify_checksum("a.tar.gz", &hex(&[0xcd_u8; 32]), &actual).expect_err("mismatch");
        assert!(matches!(error, UpdateError::Checksum { .. }));
        // A sha256sum line keeps the file name after the hash.
        assert!(verify_checksum("a.tar.gz", &format!("{actual}  a.tar.gz"), &actual).is_ok());
        assert!(verify_checksum("a.tar.gz", "not a hash", &actual).is_err());
    }

    #[test]
    #[cfg(unix)]
    fn apply_refuses_a_read_only_install() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().expect("tempdir");
        let staged = dir.path().join(STAGED_NAME);
        fs::write(&staged, b"new binary").expect("write");
        let target = dir.path().join("ppipac-desktop");
        fs::write(&target, b"old binary").expect("write");

        // Root ignores mode bits, so a root run cannot exercise this.
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o555)).expect("chmod");
        let probe = File::create(dir.path().join(".root-can-write"));
        let can_write = probe.is_ok();
        drop(probe);
        if can_write {
            let _ = fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755));
            let _ = fs::remove_file(dir.path().join(".root-can-write"));
            eprintln!("skipping: this test must not run as root");
            return;
        }

        let error = apply(&staged, &target).expect_err("must refuse");
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755)).expect("chmod back");
        match error {
            UpdateError::ReadOnly { path } => assert_eq!(path, dir.path()),
            other => panic!("expected ReadOnly, got {other:?}"),
        }
        assert_eq!(fs::read(&target).expect("read"), b"old binary");
    }

    #[test]
    #[cfg(unix)]
    fn apply_replaces_the_binary_and_sets_0755() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().expect("tempdir");
        let staged = dir.path().join(STAGED_NAME);
        fs::write(&staged, b"new binary").expect("write");
        let target = dir.path().join("ppipac-desktop");
        fs::write(&target, b"old binary").expect("write");

        apply(&staged, &target).expect("apply");
        assert_eq!(fs::read(&target).expect("read"), b"new binary");
        assert!(!staged.exists(), "the staged file is consumed");
        // The staged file is written by write_binary; check the mode helper too.
        let exe = dir.path().join(STAGED_NAME);
        write_binary(&exe, b"#!/bin/sh\n").expect("write_binary");
        let mode = fs::metadata(&exe).expect("metadata").permissions().mode() & 0o777;
        assert_eq!(mode, 0o755);
    }

    #[test]
    fn cleanup_restores_the_old_binary_when_the_target_is_missing() {
        // Windows swap: target renamed to .old, crash before the staged binary
        // takes the target name. Boot must put the only complete copy back.
        let dir = tempfile::tempdir().expect("tempdir");
        let target = installed_binary(dir.path());
        let old = old_binary_path(&target);
        fs::write(&old, b"working binary").expect("write");
        fs::write(dir.path().join(STAGED_NAME), b"half").expect("write");

        cleanup_stale(dir.path()).expect("restore must succeed");

        assert_eq!(fs::read(&target).expect("read"), b"working binary");
        assert!(!old.exists(), "the backup is consumed by the restore");
        assert!(
            !dir.path().join(STAGED_NAME).exists(),
            "the staged file goes once the target exists"
        );
    }

    #[test]
    fn cleanup_keeps_the_target_and_only_removes_the_backup() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = installed_binary(dir.path());
        let old = old_binary_path(&target);
        fs::write(&target, b"working binary").expect("write");
        fs::write(&old, b"stale").expect("write");
        for name in [STAGED_NAME, DOWNLOAD_NAME, "ppipac-desktop.old"] {
            fs::write(dir.path().join(name), b"x").expect("write");
        }

        cleanup_stale(dir.path()).expect("cleanup");

        assert_eq!(fs::read(&target).expect("read"), b"working binary");
        assert!(!old.exists(), "the backup is gone");
        for name in [STAGED_NAME, DOWNLOAD_NAME, "ppipac-desktop.old"] {
            assert!(!dir.path().join(name).exists(), "{name} should be gone");
        }
    }

    #[test]
    fn cleanup_leaves_everything_alone_without_a_binary() {
        // Nothing to restore: a first install that never finished must not be
        // mistaken for a broken update and have its staging deleted.
        let dir = tempfile::tempdir().expect("tempdir");
        let staged = dir.path().join(STAGED_NAME);
        fs::write(&staged, b"x").expect("write");

        cleanup_stale(dir.path()).expect("cleanup");

        assert!(staged.exists(), "no target means no deleting");
    }

    #[test]
    #[cfg(unix)]
    fn restart_path_is_the_installed_binary_not_the_deleted_inode() {
        let dir = tempfile::tempdir().expect("tempdir");
        let staged = staged_path(dir.path(), 7);
        let target = installed_binary(dir.path());
        fs::write(&staged, b"new binary").expect("write");
        fs::write(&target, b"old binary").expect("write");

        // The swap consumes the staged file, exactly like a real update.
        apply(&staged, &target).expect("apply");

        // Restart resolves through the directory, never through current_exe(),
        // whose path reads "... (deleted)" after a swap.
        let restart = installed_binary(dir.path());
        let text = restart.to_string_lossy();
        assert!(!text.contains("(deleted)"), "got {text}");
        assert_eq!(restart.file_name(), Some(std::ffi::OsStr::new(BINARY_NAME)));
        assert_eq!(fs::read(&restart).expect("read"), b"new binary");
    }

    #[test]
    #[cfg(unix)]
    fn a_planted_symlink_cannot_redirect_the_temp_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let victim = dir.path().join("victim");
        fs::write(&victim, b"do not touch").expect("write");
        let path = download_path(dir.path(), 9);
        std::os::unix::fs::symlink(&victim, &path).expect("plant a link");

        let file = create_new_file(&path).expect("create_new ignores the link");
        drop(file);

        assert!(
            !fs::symlink_metadata(&path)
                .expect("metadata")
                .file_type()
                .is_symlink(),
            "the temp path is a regular file now"
        );
        assert_eq!(fs::read(&victim).expect("read"), b"do not touch");
    }

    #[test]
    fn temp_names_are_per_process() {
        let dir = Path::new("/tmp/ppipac-temp-names");
        assert_ne!(download_path(dir, 100), download_path(dir, 200));
        assert_ne!(staged_path(dir, 100), staged_path(dir, 200));
        assert!(
            download_path(dir, 100)
                .to_string_lossy()
                .contains(".download.100"),
            "the pid is in the download name"
        );
        assert!(
            staged_path(dir, 200).to_string_lossy().contains(".new.200"),
            "the pid is in the staged name"
        );
    }

    #[test]
    fn a_foreign_asset_host_is_refused() {
        let release = release_from(
            "desktop-v1.0.0",
            "https://evil.example",
            &[
                "ppipac-desktop-linux-x86_64.tar.gz",
                "ppipac-desktop-linux-x86_64.tar.gz.sha256",
            ],
        );
        let error = release
            .asset_for("x86_64-unknown-linux-gnu")
            .expect_err("a foreign host must be refused");
        assert!(matches!(error, UpdateError::AssetHost(_)), "{error:?}");

        // The same release behind a GitHub host is fine.
        let trusted = release_from(
            "desktop-v1.0.0",
            "https://objects.githubusercontent.com/x",
            &[
                "ppipac-desktop-linux-x86_64.tar.gz",
                "ppipac-desktop-linux-x86_64.tar.gz.sha256",
            ],
        );
        trusted
            .asset_for("x86_64-unknown-linux-gnu")
            .expect("github hosts are allowed");
    }

    #[test]
    fn an_incomplete_newest_release_does_not_hide_a_complete_older_one() {
        // A release can ship only some platforms (the matrix uploads
        // independently). The newest stable one here has Windows only.
        let json = r#"[
          {
            "tag_name": "desktop-v0.4.0-rc.1", "draft": false, "prerelease": true,
            "assets": [
              {"name": "ppipac-desktop-linux-x86_64.tar.gz", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.4.0-rc.1/ppipac-desktop-linux-x86_64.tar.gz", "size": 1},
              {"name": "ppipac-desktop-linux-x86_64.tar.gz.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.4.0-rc.1/ppipac-desktop-linux-x86_64.tar.gz.sha256", "size": 1}
            ]
          },
          {
            "tag_name": "desktop-v0.3.0", "draft": false, "prerelease": false,
            "assets": [
              {"name": "ppipac-desktop-windows-x86_64.zip", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.3.0/ppipac-desktop-windows-x86_64.zip", "size": 1},
              {"name": "ppipac-desktop-windows-x86_64.zip.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.3.0/ppipac-desktop-windows-x86_64.zip.sha256", "size": 1}
            ]
          },
          {
            "tag_name": "desktop-v0.2.5", "draft": false, "prerelease": false,
            "assets": [
              {"name": "ppipac-desktop-linux-x86_64.tar.gz", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.5/ppipac-desktop-linux-x86_64.tar.gz", "size": 1},
              {"name": "ppipac-desktop-linux-x86_64.tar.gz.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.5/ppipac-desktop-linux-x86_64.tar.gz.sha256", "size": 1}
            ]
          }
        ]"#;
        let releases = parse_all_releases(json.as_bytes()).expect("parse");
        assert_eq!(releases.len(), 2, "the prerelease is skipped");
        assert!(releases.iter().all(|r| !r.version.is_prerelease()));
        assert_eq!(releases[0].tag, "desktop-v0.3.0");

        let chosen = installable(&releases, "x86_64-unknown-linux-gnu").expect("fallback");
        assert_eq!(chosen.tag, "desktop-v0.2.5");

        let chosen = installable(&releases, "x86_64-pc-windows-msvc").expect("windows");
        assert_eq!(chosen.tag, "desktop-v0.3.0");

        // A target with no archive anywhere in the feed is still an error.
        let error = installable(&releases, "aarch64-apple-darwin").expect_err("no macos archive");
        assert!(matches!(error, UpdateError::NoAsset { .. }), "{error:?}");
    }

    /* Archive reading */

    fn tar_header(name: &str, size: usize) -> [u8; 512] {
        let mut header = [0u8; 512];
        header[..name.len()].copy_from_slice(name.as_bytes());
        header[100..107].copy_from_slice(b"0000644");
        header[108..115].copy_from_slice(b"0000000");
        header[116..123].copy_from_slice(b"0000000");
        let size_field = format!("{size:011o}");
        header[124..135].copy_from_slice(size_field.as_bytes());
        header[136..147].copy_from_slice(b"00000000000");
        header[156] = b'0';
        header[257..263].copy_from_slice(b"ustar\0");
        header[263..265].copy_from_slice(b"00");
        for byte in &mut header[148..156] {
            *byte = b' ';
        }
        let sum: u32 = header.iter().map(|byte| u32::from(*byte)).sum();
        header[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
        header
    }

    fn make_tar(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut tar = Vec::new();
        for (name, body) in entries {
            tar.extend_from_slice(&tar_header(name, body.len()));
            tar.extend_from_slice(body);
            let padding = (512 - body.len() % 512) % 512;
            tar.extend(std::iter::repeat_n(0u8, padding));
        }
        tar.extend(std::iter::repeat_n(0u8, 1024));
        tar
    }

    fn gzip(bytes: &[u8]) -> Vec<u8> {
        use flate2::write::GzEncoder;
        use flate2::Compression;
        let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(bytes).expect("gzip");
        encoder.finish().expect("gzip")
    }

    #[test]
    fn reads_the_binary_out_of_a_tar_gz() {
        let tar = make_tar(&[
            ("./LICENSE", b"AGPL"),
            ("./ppipac-desktop", b"ELF binary"),
            ("./README.txt", b"hi"),
        ]);
        let dir = tempfile::tempdir().expect("tempdir");
        let out = dir.path().join(STAGED_NAME);
        extract_binary(&gzip(&tar), "ppipac-desktop", &out).expect("extract");
        assert_eq!(fs::read(&out).expect("read"), b"ELF binary");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&out).expect("metadata").permissions().mode() & 0o777;
            assert_eq!(mode, 0o755);
        }
    }

    #[test]
    fn a_corrupt_tar_header_is_reported() {
        let mut tar = make_tar(&[("./ppipac-desktop", b"ELF binary")]);
        tar[0] = b'X'; // breaks the header checksum
        let dir = tempfile::tempdir().expect("tempdir");
        let out = dir.path().join(STAGED_NAME);
        let error = extract_binary(&gzip(&tar), "ppipac-desktop", &out).expect_err("must fail");
        assert!(matches!(error, UpdateError::Archive(_)));
    }

    fn make_zip(name: &str, body: &[u8]) -> Vec<u8> {
        let mut zip = Vec::new();
        let name_bytes = name.as_bytes();
        // Local file header: stored (method 0), sizes in the header.
        zip.extend_from_slice(b"PK\x03\x04");
        zip.extend_from_slice(&20u16.to_le_bytes()); // version needed
        zip.extend_from_slice(&0u16.to_le_bytes()); // flags
        zip.extend_from_slice(&0u16.to_le_bytes()); // method = stored
        zip.extend_from_slice(&0u16.to_le_bytes()); // time
        zip.extend_from_slice(&0u16.to_le_bytes()); // date
        zip.extend_from_slice(&0u32.to_le_bytes()); // crc (not checked)
        zip.extend_from_slice(&(body.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(body.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes()); // extra
        zip.extend_from_slice(name_bytes);
        zip.extend_from_slice(body);

        let dir_offset = zip.len() as u32;
        zip.extend_from_slice(b"PK\x01\x02");
        zip.extend_from_slice(&20u16.to_le_bytes()); // version made by
        zip.extend_from_slice(&20u16.to_le_bytes()); // version needed
        zip.extend_from_slice(&0u16.to_le_bytes()); // flags
        zip.extend_from_slice(&0u16.to_le_bytes()); // method
        zip.extend_from_slice(&0u16.to_le_bytes()); // time
        zip.extend_from_slice(&0u16.to_le_bytes()); // date
        zip.extend_from_slice(&0u32.to_le_bytes()); // crc
        zip.extend_from_slice(&(body.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(body.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes()); // extra
        zip.extend_from_slice(&0u16.to_le_bytes()); // comment
        zip.extend_from_slice(&0u16.to_le_bytes()); // disk
        zip.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        zip.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        zip.extend_from_slice(&0u32.to_le_bytes()); // local header offset
        zip.extend_from_slice(name_bytes);
        let dir_size = zip.len() as u32 - dir_offset;

        zip.extend_from_slice(b"PK\x05\x06");
        zip.extend_from_slice(&0u16.to_le_bytes()); // this disk
        zip.extend_from_slice(&0u16.to_le_bytes()); // dir start disk
        zip.extend_from_slice(&1u16.to_le_bytes()); // entries here
        zip.extend_from_slice(&1u16.to_le_bytes()); // entries total
        zip.extend_from_slice(&dir_size.to_le_bytes());
        zip.extend_from_slice(&dir_offset.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes()); // comment len
        zip
    }

    #[test]
    fn reads_the_binary_out_of_a_zip() {
        let zip = make_zip("ppipac-desktop.exe", b"MZ binary");
        let dir = tempfile::tempdir().expect("tempdir");
        let out = dir.path().join(STAGED_NAME);
        extract_binary(&zip, "ppipac-desktop.exe", &out).expect("extract");
        assert_eq!(fs::read(&out).expect("read"), b"MZ binary");
    }

    #[test]
    fn an_archive_without_the_binary_is_an_error() {
        let tar = make_tar(&[("./LICENSE", b"AGPL")]);
        let dir = tempfile::tempdir().expect("tempdir");
        let out = dir.path().join(STAGED_NAME);
        let error = extract_binary(&gzip(&tar), "ppipac-desktop", &out).expect_err("must fail");
        assert!(error.to_string().contains("ppipac-desktop"));
        assert!(!out.exists());
    }

    #[test]
    fn deflate_zip_entries_are_decompressed() {
        use flate2::write::DeflateEncoder;
        use flate2::Compression;
        let body = b"deflated binary payload";
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(body).expect("deflate");
        let packed = encoder.finish().expect("deflate");

        // Rebuild the fixture with method 8 and the packed body.
        let mut zip = make_zip("ppipac-desktop.exe", &packed);
        let method_at = 8;
        zip[method_at..method_at + 2].copy_from_slice(&8u16.to_le_bytes());
        // The local header claims the packed length; the central one must too.
        let local_size_at = 18;
        zip[local_size_at..local_size_at + 4].copy_from_slice(&(packed.len() as u32).to_le_bytes());
        zip[22..26].copy_from_slice(&2048u32.to_le_bytes()); // uncompressed size is unused
        let dir_offset = find_last(&zip, b"PK\x01\x02").expect("central dir");
        zip[dir_offset + 10..dir_offset + 12].copy_from_slice(&8u16.to_le_bytes());
        zip[dir_offset + 20..dir_offset + 24].copy_from_slice(&(packed.len() as u32).to_le_bytes());

        let dir = tempfile::tempdir().expect("tempdir");
        let out = dir.path().join(STAGED_NAME);
        extract_binary(&zip, "ppipac-desktop.exe", &out).expect("extract");
        assert_eq!(fs::read(&out).expect("read"), body);
    }
    #[test]
    fn automatic_checks_follow_schedule_and_manual_always_runs() {
        let mut prefs = UpdatePrefs::default();
        assert!(should_check(CheckTrigger::Startup, true, &prefs, 1_000));
        assert!(!should_check(CheckTrigger::Startup, false, &prefs, 1_000));
        assert!(should_check(CheckTrigger::Manual, false, &prefs, 1_000));

        // Never checked: foreground and periodic are due immediately.
        assert!(should_check(CheckTrigger::Foreground, true, &prefs, 1_000));
        assert!(should_check(CheckTrigger::Periodic, true, &prefs, 1_000));
        prefs.mark_checked(1_000);

        // Focus has a shorter cooldown than the hourly poll.
        assert!(!should_check(
            CheckTrigger::Foreground,
            true,
            &prefs,
            1_000 + FOREGROUND_CHECK_SECS - 1
        ));
        assert!(should_check(
            CheckTrigger::Foreground,
            true,
            &prefs,
            1_000 + FOREGROUND_CHECK_SECS
        ));
        assert!(!should_check(
            CheckTrigger::Periodic,
            true,
            &prefs,
            1_000 + FOREGROUND_CHECK_SECS
        ));
        assert!(should_check(
            CheckTrigger::Periodic,
            true,
            &prefs,
            1_000 + PERIODIC_CHECK_SECS
        ));
        // A backwards clock must not suppress automatic checks forever.
        assert!(should_check(CheckTrigger::Foreground, true, &prefs, 500));
        assert!(!should_check(CheckTrigger::Periodic, false, &prefs, 99_999));
    }

    #[test]
    fn decide_update_downloads_automatically_or_asks_when_auto_is_off() {
        let current = Version::parse("0.2.6").expect("version");
        let release = Version::parse("0.2.7").expect("version");
        let prefs = UpdatePrefs::default();

        assert_eq!(
            decide_update(&release, &current, &prefs, true, false, 1_000),
            UpdateAction::Download
        );
        assert_eq!(
            decide_update(&release, &current, &prefs, false, false, 1_000),
            UpdateAction::Ask
        );
        assert_eq!(
            decide_update(&release, &current, &prefs, false, true, 1_000),
            UpdateAction::Ask
        );
        assert_eq!(
            decide_update(&current, &current, &prefs, true, false, 1_000),
            UpdateAction::Ignore
        );
        assert_eq!(
            decide_update(
                &Version::parse("0.2.5").expect("version"),
                &current,
                &prefs,
                true,
                false,
                1_000
            ),
            UpdateAction::Ignore
        );
    }

    #[test]
    fn skip_snooze_later_and_restart_prompt_follow_mobile_rules() {
        let release = Version::parse("0.2.7").expect("version");
        let newer = Version::parse("0.2.8").expect("version");
        let current = Version::parse("0.2.6").expect("version");
        let mut prefs = UpdatePrefs::default();

        prefs.snooze(&release, 10_000);
        assert!(prefs.is_snoozed(&release, 10_000 + SNOOZE_SECS - 1));
        assert_eq!(
            decide_update(
                &release,
                &current,
                &prefs,
                true,
                false,
                10_000 + SNOOZE_SECS - 1
            ),
            UpdateAction::Ignore
        );
        // A manual check overrides Later.
        assert_eq!(
            decide_update(&release, &current, &prefs, true, true, 10_000),
            UpdateAction::Download
        );
        // A newer version is not hidden by the older snooze.
        assert_eq!(
            decide_update(&newer, &current, &prefs, true, false, 10_000),
            UpdateAction::Download
        );
        // The snooze expires after three days.
        assert_eq!(
            decide_update(
                &release,
                &current,
                &prefs,
                true,
                false,
                10_000 + SNOOZE_SECS
            ),
            UpdateAction::Download
        );

        prefs.skip(&release);
        assert!(prefs.is_skipped(&release));
        assert_eq!(
            decide_update(&release, &current, &prefs, true, false, 99_999),
            UpdateAction::Ignore
        );
        assert_eq!(
            decide_update(&release, &current, &prefs, true, true, 99_999),
            UpdateAction::Download
        );
        assert!(!prefs.is_skipped(&newer));

        assert!(should_prompt_restart(&release, &prefs));
        prefs.dismiss_ready(&release);
        assert!(!should_prompt_restart(&release, &prefs));
        assert!(should_prompt_restart(&newer, &prefs));
        // Settings still reports the staged version as ready; only the banner
        // is hidden until the next launch runs the replaced binary.
        prefs.clear_for_installed(&release);
        assert!(should_prompt_restart(&release, &prefs));
        assert!(!prefs.is_skipped(&release));
        assert!(!prefs.is_snoozed(&release, 10_001));
    }

    #[test]
    fn last_checked_copy_is_relative_and_never_negative() {
        let now = 1_800_000_000;
        assert_eq!(last_checked_label(None, now), "never checked");
        assert_eq!(last_checked_label(Some(now - 5), now), "checked just now");
        assert_eq!(
            last_checked_label(Some(now - 5 * 60), now),
            "checked 5 min ago"
        );
        assert_eq!(
            last_checked_label(Some(now - 2 * 3600), now),
            "checked 2 h ago"
        );
        assert_eq!(
            last_checked_label(Some(now - 2 * 86_400), now),
            "checked 2 d ago"
        );
        assert_eq!(last_checked_label(Some(now + 500), now), "checked just now");
    }

    #[test]
    fn v0_2_release_feed_selects_github_workflow_assets_and_ignores_extras() {
        let json = r#"[
          {
            "tag_name": "desktop-v0.2.7",
            "draft": false,
            "prerelease": false,
            "html_url": "https://github.com/clipspace/ppipac/releases/tag/desktop-v0.2.7",
            "assets": [
              {"name": "ppipac-desktop-linux-x86_64.tar.gz", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-linux-x86_64.tar.gz", "size": 28000000},
              {"name": "ppipac-desktop-linux-x86_64.tar.gz.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-linux-x86_64.tar.gz.sha256", "size": 80},
              {"name": "ppipac-desktop-linux-aarch64.tar.gz", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-linux-aarch64.tar.gz", "size": 28000000},
              {"name": "ppipac-desktop-linux-aarch64.tar.gz.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-linux-aarch64.tar.gz.sha256", "size": 80},
              {"name": "ppipac-desktop-windows-x86_64.zip", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-windows-x86_64.zip", "size": 29000000},
              {"name": "ppipac-desktop-windows-x86_64.zip.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-windows-x86_64.zip.sha256", "size": 80},
              {"name": "ppipac-desktop-macos-arm64.tar.gz", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-macos-arm64.tar.gz", "size": 27000000},
              {"name": "ppipac-desktop-macos-arm64.tar.gz.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-macos-arm64.tar.gz.sha256", "size": 80},
              {"name": "ppipac-desktop-macos-x86_64.tar.gz", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-macos-x86_64.tar.gz", "size": 28000000},
              {"name": "ppipac-desktop-macos-x86_64.tar.gz.sha256", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop-macos-x86_64.tar.gz.sha256", "size": 80},
              {"name": "ppipac-desktop_0.2.7_amd64.deb", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop_0.2.7_amd64.deb", "size": 20000000},
              {"name": "ppipac-desktop_0.2.7_arm64.deb", "browser_download_url": "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/ppipac-desktop_0.2.7_arm64.deb", "size": 20000000}
            ]
          }
        ]"#;
        let releases = parse_all_releases(json.as_bytes()).expect("parse");
        assert_eq!(releases.len(), 1);
        for (target, expected) in [
            (
                "x86_64-unknown-linux-gnu",
                "ppipac-desktop-linux-x86_64.tar.gz",
            ),
            (
                "aarch64-unknown-linux-gnu",
                "ppipac-desktop-linux-aarch64.tar.gz",
            ),
            (
                "x86_64-pc-windows-msvc",
                "ppipac-desktop-windows-x86_64.zip",
            ),
            ("aarch64-apple-darwin", "ppipac-desktop-macos-arm64.tar.gz"),
            ("x86_64-apple-darwin", "ppipac-desktop-macos-x86_64.tar.gz"),
        ] {
            let (asset, checksum) = releases[0].asset_for(target).expect("asset");
            assert_eq!(asset.name, expected);
            assert_eq!(checksum.name, format!("{expected}.sha256"));
            assert!(asset.url.starts_with(
                "https://github.com/clipspace/ppipac/releases/download/desktop-v0.2.7/"
            ));
            assert!(checksum.url.ends_with(".sha256"));
        }
        assert_eq!(
            installable(&releases, "x86_64-unknown-linux-gnu")
                .expect("installable")
                .tag,
            "desktop-v0.2.7"
        );
    }
}
