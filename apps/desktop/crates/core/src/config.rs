//! Desktop configuration: server URL, session token, and local preferences.
//!
//! `desktop.json` is written `0600` on Unix. The vault DEK is never stored in
//! this file, the cache, or anywhere on disk. Only the session token lives
//! here so the app can restore a signed-in, locked session.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use directories::ProjectDirs;
use serde::{Deserialize, Deserializer, Serialize};

use crate::error::{CoreError, Result};
use crate::models::{User, Vault};
use crate::update::UpdatePrefs;

pub const DEFAULT_SERVER_URL: &str = "https://ppipac.solta.tech";
pub const CONFIG_FILE: &str = "desktop.json";
pub const CACHE_FILE: &str = "cache.sqlite3";

/// Which palette the shell mirrors.
///
/// The mode ids and names mirror `apps/mobile/lib/appearance.ts`: `yord`,
/// `ppipac`, `beeper`, `whatsapp`, `instagram`. YORD is the default look;
/// unknown ids fall back to YORD instead of failing the whole config load — a
/// config written by a newer build must never cost the user their session token.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AppearanceMode {
    #[default]
    Yord,
    Ppipac,
    WhatsApp,
    Beeper,
    Instagram,
}

impl AppearanceMode {
    /// Picker order: the default YORD look first, then the older palettes. The
    /// settings screen lists `ALL` in this order.
    pub const ALL: [Self; 5] = [
        Self::Yord,
        Self::Ppipac,
        Self::Beeper,
        Self::WhatsApp,
        Self::Instagram,
    ];

    #[must_use]
    pub fn id(self) -> &'static str {
        match self {
            Self::Yord => "yord",
            Self::Ppipac => "ppipac",
            Self::WhatsApp => "whatsapp",
            Self::Beeper => "beeper",
            Self::Instagram => "instagram",
        }
    }

    #[must_use]
    pub fn from_id(value: &str) -> Self {
        match value.trim().to_ascii_lowercase().as_str() {
            "ppipac" => Self::Ppipac,
            "whatsapp" => Self::WhatsApp,
            "beeper" => Self::Beeper,
            "instagram" => Self::Instagram,
            "yord" => Self::Yord,
            _ => Self::Yord,
        }
    }
}

impl<'de> Deserialize<'de> for AppearanceMode {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        // Tolerate both a plain id and an object left by a future release.
        let value = serde_json::Value::deserialize(deserializer)?;
        let id = match value {
            serde_json::Value::String(id) => id,
            serde_json::Value::Object(mut object) => object
                .remove("id")
                .and_then(|id| id.as_str().map(str::to_owned))
                .unwrap_or_default(),
            _ => String::new(),
        };
        Ok(Self::from_id(&id))
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DesktopConfig {
    #[serde(default = "default_server_url")]
    pub server_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    /// The public vault document (wrapped DEK + verifier). This is not secret,
    /// but it is what makes unlock possible after a restart. The DEK and PIN
    /// are never written here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vault: Option<Vault>,
    /// Cached account identity for the unlock screen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<User>,
    #[serde(default)]
    pub reduce_motion: bool,
    /// Local appearance: which palette the shell mirrors.
    /// Theme choice is per machine, so it stays beside `reduce_motion` instead
    /// of travelling with the account preferences.
    #[serde(default)]
    pub appearance: AppearanceMode,
    /// Schema version of the appearance fields. Configs written before YORD
    /// existed have no marker and deserialize as version 1; at load time a
    /// stored legacy default `ppipac` migrates to `yord` once and the marker
    /// becomes [`CURRENT_APPEARANCE_VERSION`], so an explicit `ppipac` chosen
    /// afterwards is preserved.
    #[serde(default = "default_appearance_version")]
    pub appearance_version: u8,
    /// Dark or light variant of the selected appearance. Dark keeps the
    /// pre-appearance look, so it is the default for existing configs.
    #[serde(default = "default_true")]
    pub appearance_dark: bool,
    /// Check GitHub for a new release on launch, on focus and hourly, then
    /// download and verify it in the background. Only `api.github.com` (and the
    /// release asset it points at) is contacted.
    #[serde(default = "default_true")]
    pub check_updates: bool,
    /// Skip/snooze/last-check state for the updater ("Later", "Skip this
    /// version", and the last check timestamp).
    #[serde(default)]
    pub update_prefs: UpdatePrefs,
    /// A vault key was verified locally while the server was unreachable, so
    /// `POST /auth/unlock` still has to confirm it once connectivity returns.
    /// Holds no secret, only the outstanding-check flag; mirrors web
    /// `serverCheckPending`.
    #[serde(default)]
    pub server_check_pending: bool,
    /// Set by [`ConfigStore::load`] when the file on disk described a legacy
    /// plain-storage session. Never written back; the app refuses that
    /// session and surfaces encrypted-storage guidance instead.
    #[serde(skip)]
    pub legacy_plain_storage: bool,
}

impl std::fmt::Debug for DesktopConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DesktopConfig")
            .field("server_url", &self.server_url)
            .field("token", &self.token.as_ref().map(|_| "<redacted>"))
            .field("username", &self.username)
            .field("vault", &self.vault.as_ref().map(|_| "<wrapped key only>"))
            .field("user", &self.user.as_ref().map(|user| &user.username))
            .field("reduce_motion", &self.reduce_motion)
            .field("appearance", &self.appearance)
            .field("appearance_version", &self.appearance_version)
            .field("appearance_dark", &self.appearance_dark)
            .field("check_updates", &self.check_updates)
            .field("update_prefs", &self.update_prefs)
            .field("server_check_pending", &self.server_check_pending)
            .field("legacy_plain_storage", &self.legacy_plain_storage)
            .finish()
    }
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            server_url: default_server_url(),
            token: None,
            username: None,
            vault: None,
            user: None,
            reduce_motion: false,
            appearance: AppearanceMode::default(),
            appearance_version: CURRENT_APPEARANCE_VERSION,
            appearance_dark: true,
            check_updates: true,
            update_prefs: UpdatePrefs::default(),
            server_check_pending: false,
            legacy_plain_storage: false,
        }
    }
}

/// Version written by this build. Version 1 is the implicit schema of configs
/// saved before YORD became the default (no `appearance_version` field).
pub const CURRENT_APPEARANCE_VERSION: u8 = 2;

const fn default_appearance_version() -> u8 {
    1
}

const fn default_true() -> bool {
    true
}

fn default_server_url() -> String {
    DEFAULT_SERVER_URL.to_owned()
}

/// A path-backed config store. Tests use an explicit path so they never touch
/// the real user configuration.
#[derive(Debug, Clone)]
pub struct ConfigStore {
    path: PathBuf,
}

impl ConfigStore {
    #[must_use]
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    /// Platform config directory, for example `~/.config/ppipac/desktop.json`
    /// on Linux, `%APPDATA%\ppipac\ppipac\desktop.json` on Windows, and
    /// `~/Library/Application Support/dev.ppipac.ppipac/desktop.json` on macOS.
    pub fn default_path() -> Result<PathBuf> {
        project_dirs()
            .map(|dirs| dirs.config_dir().join(CONFIG_FILE))
            .ok_or_else(|| CoreError::Io("could not determine a config directory".to_owned()))
    }

    pub fn default_cache_path() -> Result<PathBuf> {
        project_dirs()
            .map(|dirs| dirs.data_dir().join(CACHE_FILE))
            .ok_or_else(|| CoreError::Io("could not determine a data directory".to_owned()))
    }

    /// Media bytes are cached here after the first authenticated download.
    pub fn default_media_dir() -> Result<PathBuf> {
        project_dirs()
            .map(|dirs| dirs.cache_dir().join("media"))
            .ok_or_else(|| CoreError::Io("could not determine a cache directory".to_owned()))
    }

    /// Local conversation exports live beside the cache, never on the server.
    pub fn default_export_dir() -> Result<PathBuf> {
        project_dirs()
            .map(|dirs| dirs.data_dir().join("exports"))
            .ok_or_else(|| CoreError::Io("could not determine a data directory".to_owned()))
    }

    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn load(&self) -> Result<DesktopConfig> {
        if !self.path.exists() {
            return Ok(DesktopConfig::default());
        }
        let bytes = fs::read(&self.path).map_err(|error| CoreError::Io(error.to_string()))?;
        let mut value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|error| CoreError::Decode(error.to_string()))?;
        let legacy_plain = has_legacy_plain_storage(&value);
        if legacy_plain {
            // Refuse the legacy plain session in memory without rewriting or
            // deleting the stored file. The user can sign in after migration.
            if let Some(object) = value.as_object_mut() {
                object.remove("token");
                object.remove("vault");
                object.remove("user");
            }
        }
        let mut config: DesktopConfig =
            serde_json::from_value(value).map_err(|error| CoreError::Decode(error.to_string()))?;
        config.legacy_plain_storage = legacy_plain;
        if !legacy_plain && migrate_appearance(&mut config) {
            // Persist the migration immediately so the version marker stays
            // consistent on disk even if the app exits before the next `save`.
            self.save(&config)?;
        }
        Ok(config)
    }

    pub fn save(&self, config: &DesktopConfig) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|error| CoreError::Io(error.to_string()))?;
        }
        let bytes =
            serde_json::to_vec_pretty(config).map_err(|error| CoreError::Io(error.to_string()))?;
        let temp = self.path.with_extension("json.tmp");
        write_private(&temp, &bytes)?;
        // Windows does not replace an existing file with rename; Unix does.
        if fs::rename(&temp, &self.path).is_err() {
            let _ = fs::remove_file(&self.path);
            fs::rename(&temp, &self.path).map_err(|error| CoreError::Io(error.to_string()))?;
        }
        set_private_permissions(&self.path)?;
        Ok(())
    }

    pub fn clear(&self) -> Result<()> {
        match fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(CoreError::Io(error.to_string())),
        }
    }
}

/// Detect a config written by the removed plain-storage mode. Both the user
/// snapshot (`storage_mode: "plain"`) and a plain vault (`mode: "plain"`) mark
/// the session as legacy so the app can refuse it with guidance instead of
/// silently dropping the server/session details.
fn has_legacy_plain_storage(value: &serde_json::Value) -> bool {
    let plain_user = value
        .pointer("/user/storage_mode")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|mode| mode.eq_ignore_ascii_case("plain"));
    let plain_vault = value
        .pointer("/vault/mode")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|mode| mode.eq_ignore_ascii_case("plain"));
    plain_user || plain_vault
}

/// One-time appearance migration for configs written before YORD existed.
///
/// The old default was `ppipac`; a legacy config that still says `ppipac` was
/// almost always the untouched default, so it moves to `yord`. Any explicit
/// non-default choice (`whatsapp`, `beeper`, `instagram`) is kept, and once the
/// version marker is written, an explicit `ppipac` is kept too.
fn migrate_appearance(config: &mut DesktopConfig) -> bool {
    if config.appearance_version < CURRENT_APPEARANCE_VERSION {
        if config.appearance == AppearanceMode::Ppipac {
            config.appearance = AppearanceMode::Yord;
        }
        config.appearance_version = CURRENT_APPEARANCE_VERSION;
        true
    } else {
        false
    }
}

fn project_dirs() -> Option<ProjectDirs> {
    ProjectDirs::from("dev", "ppipac", "ppipac")
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|error| CoreError::Io(error.to_string()))?;
    file.write_all(bytes)
        .map_err(|error| CoreError::Io(error.to_string()))?;
    file.sync_all()
        .map_err(|error| CoreError::Io(error.to_string()))?;
    set_private_permissions(path)?;
    Ok(())
}

fn set_private_permissions(path: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let permissions = fs::Permissions::from_mode(0o600);
        fs::set_permissions(path, permissions).map_err(|error| CoreError::Io(error.to_string()))?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_load_and_clear() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("desktop.json"));
        let config = DesktopConfig {
            token: Some("pp_secret".to_owned()),
            username: Some("alice".to_owned()),
            reduce_motion: true,
            appearance: AppearanceMode::Beeper,
            appearance_dark: false,
            ..DesktopConfig::default()
        };

        store.save(&config).expect("save");
        let loaded = store.load().expect("load");
        assert_eq!(loaded.server_url, DEFAULT_SERVER_URL);
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.username.as_deref(), Some("alice"));
        assert!(loaded.reduce_motion);
        assert_eq!(loaded.appearance, AppearanceMode::Beeper);
        assert_eq!(loaded.appearance_version, CURRENT_APPEARANCE_VERSION);
        assert!(!loaded.appearance_dark);

        store.clear().expect("clear");
        assert!(!store.path().exists());
        assert_eq!(
            store.load().expect("default").server_url,
            DEFAULT_SERVER_URL
        );
    }

    #[test]
    #[cfg(unix)]
    fn config_file_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("desktop.json"));
        store.save(&DesktopConfig::default()).expect("save");
        let mode = fs::metadata(store.path())
            .expect("metadata")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600, "token file must not be group/world readable");
    }

    #[test]
    fn server_check_pending_roundtrips_without_secrets() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("desktop.json"));
        let mut config = DesktopConfig::default();
        assert!(!config.server_check_pending);
        config.server_check_pending = true;
        store.save(&config).expect("save");
        let loaded = store.load().expect("load");
        assert!(loaded.server_check_pending);
        let raw = fs::read_to_string(store.path()).expect("raw");
        assert!(raw.contains("server_check_pending"));
    }

    #[test]
    fn debug_redacts_token() {
        let config = DesktopConfig {
            token: Some("pp_secret".to_owned()),
            ..DesktopConfig::default()
        };
        let debug = format!("{config:?}");
        assert!(!debug.contains("pp_secret"));
        assert!(debug.contains("<redacted>"));
    }

    #[test]
    fn legacy_plain_storage_session_is_refused_without_rewriting_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        let raw = r#"{"server_url":"https://pp.example","token":"pp_secret","username":"alice","user":{"id":"u1","username":"alice","storage_mode":"plain","created_at":"2026-12-02T18:00:00Z"},"vault":{"mode":"plain","version":1}}"#;
        std::fs::write(&path, raw).expect("write");
        let store = ConfigStore::new(&path);
        let loaded = store.load().expect("load");
        assert!(loaded.legacy_plain_storage);
        assert_eq!(loaded.server_url, "https://pp.example");
        assert_eq!(loaded.username.as_deref(), Some("alice"));
        assert_eq!(loaded.token, None);
        assert_eq!(loaded.user, None);
        assert_eq!(loaded.vault, None);
        // The stored file is left untouched so nothing is silently lost.
        assert_eq!(std::fs::read_to_string(&path).expect("raw"), raw);

        let json = serde_json::to_value(&loaded).expect("serialize");
        assert!(json.get("legacy_plain_storage").is_none());
    }

    #[test]
    fn missing_file_returns_defaults() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("absent.json"));
        assert_eq!(store.load().expect("load").server_url, DEFAULT_SERVER_URL);
    }

    #[test]
    fn appearance_ids_round_trip() {
        assert_eq!(AppearanceMode::default(), AppearanceMode::Yord);
        assert_eq!(AppearanceMode::ALL.len(), 5);
        assert_eq!(
            AppearanceMode::ALL,
            [
                AppearanceMode::Yord,
                AppearanceMode::Ppipac,
                AppearanceMode::Beeper,
                AppearanceMode::WhatsApp,
                AppearanceMode::Instagram,
            ]
        );
        assert_eq!(AppearanceMode::ALL[0], AppearanceMode::Yord);
        for (index, mode) in AppearanceMode::ALL.iter().enumerate() {
            assert_eq!(AppearanceMode::from_id(mode.id()), *mode);
            for other in AppearanceMode::ALL.iter().skip(index + 1) {
                assert_ne!(
                    mode.id(),
                    other.id(),
                    "appearance ids must be unique: {mode:?} / {other:?}"
                );
            }
        }
        assert_eq!(
            AppearanceMode::from_id(" WhatsApp "),
            AppearanceMode::WhatsApp
        );
        assert_eq!(AppearanceMode::from_id("ppipac"), AppearanceMode::Ppipac);
        assert_eq!(AppearanceMode::from_id("yord"), AppearanceMode::Yord);
        assert_eq!(AppearanceMode::from_id("nope"), AppearanceMode::Yord);
        assert_eq!(
            serde_json::to_string(&AppearanceMode::Instagram).expect("serialize"),
            "\"instagram\""
        );
        assert_eq!(
            serde_json::to_string(&AppearanceMode::Yord).expect("serialize"),
            "\"yord\""
        );
    }

    #[test]
    fn default_config_is_yord_at_the_current_version() {
        let config = DesktopConfig::default();
        assert_eq!(config.appearance, AppearanceMode::Yord);
        assert_eq!(config.appearance_version, CURRENT_APPEARANCE_VERSION);
        assert!(config.appearance_dark);
    }

    #[test]
    fn legacy_config_keeps_token_and_gets_yord() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        // A config written before appearances existed must still load its token.
        std::fs::write(
            &path,
            r#"{"server_url":"https://pp.example","token":"pp_secret","reduce_motion":true}"#,
        )
        .expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.appearance, AppearanceMode::Yord);
        assert_eq!(loaded.appearance_version, CURRENT_APPEARANCE_VERSION);
        assert!(loaded.appearance_dark);
        // The legacy config without an appearance marker is rewritten on load.
        let persisted = std::fs::read_to_string(&path).expect("read");
        assert!(persisted.contains(r#""appearance": "yord""#));
        assert!(persisted.contains(r#""appearance_version": 2"#));
        assert!(persisted.contains(r#""token": "pp_secret""#));
    }

    #[test]
    fn legacy_ppipac_default_migrates_to_yord_once() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        std::fs::write(
            &path,
            r#"{"token":"pp_secret","appearance":"ppipac","appearance_dark":true}"#,
        )
        .expect("write");
        let store = ConfigStore::new(&path);
        let migrated = store.load().expect("load");
        assert_eq!(migrated.token.as_deref(), Some("pp_secret"));
        assert_eq!(migrated.appearance, AppearanceMode::Yord);
        assert_eq!(migrated.appearance_version, CURRENT_APPEARANCE_VERSION);

        // Loading migrated the file on disk without an explicit save, so the
        // marker is already there and a second load is a no-op.
        let saved = std::fs::read_to_string(&path).expect("read");
        assert!(saved.contains(r#""appearance": "yord""#));
        assert!(saved.contains(r#""appearance_version": 2"#));
        let again = store.load().expect("reload");
        assert_eq!(again.appearance, AppearanceMode::Yord);
        assert_eq!(again.appearance_version, CURRENT_APPEARANCE_VERSION);
        assert_eq!(std::fs::read_to_string(&path).expect("read"), saved);

        // Saving persists the marker, so a later explicit ppipac choice sticks.
        store.save(&migrated).expect("save");
        let explicit_pipac = DesktopConfig {
            appearance: AppearanceMode::Ppipac,
            ..DesktopConfig::default()
        };
        store.save(&explicit_pipac).expect("save");
        let reloaded = store.load().expect("load");
        assert_eq!(reloaded.appearance, AppearanceMode::Ppipac);
        assert_eq!(reloaded.appearance_version, CURRENT_APPEARANCE_VERSION);
    }

    #[test]
    fn explicit_ppipac_at_version_two_is_preserved() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("desktop.json"));
        let config = DesktopConfig {
            appearance: AppearanceMode::Ppipac,
            appearance_version: CURRENT_APPEARANCE_VERSION,
            ..DesktopConfig::default()
        };
        store.save(&config).expect("save");
        let loaded = store.load().expect("load");
        assert_eq!(loaded.appearance, AppearanceMode::Ppipac);
        assert_eq!(loaded.appearance_version, CURRENT_APPEARANCE_VERSION);
    }

    #[test]
    fn explicit_ppipac_v2_file_is_not_rewritten_on_load() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        let raw = r#"{"token":"pp_secret","appearance":"ppipac","appearance_version":2}"#;
        std::fs::write(&path, raw).expect("write");
        let store = ConfigStore::new(&path);
        let loaded = store.load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.appearance, AppearanceMode::Ppipac);
        assert_eq!(loaded.appearance_version, CURRENT_APPEARANCE_VERSION);
        // No migration happened, so the file bytes are untouched.
        assert_eq!(std::fs::read_to_string(&path).expect("read"), raw);
    }

    #[test]
    fn legacy_non_default_mode_persists_version_marker() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        std::fs::write(&path, r#"{"token":"pp_secret","appearance":"whatsapp"}"#).expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.appearance, AppearanceMode::WhatsApp);
        assert_eq!(loaded.appearance_version, CURRENT_APPEARANCE_VERSION);
        let saved = std::fs::read_to_string(&path).expect("read");
        assert!(saved.contains(r#""appearance": "whatsapp""#));
        assert!(saved.contains(r#""appearance_version": 2"#));
    }

    #[test]
    fn legacy_explicit_modes_are_preserved() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        std::fs::write(&path, r#"{"token":"pp_secret","appearance":"whatsapp"}"#).expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.appearance, AppearanceMode::WhatsApp);
        assert_eq!(loaded.appearance_version, CURRENT_APPEARANCE_VERSION);
    }

    #[test]
    fn unknown_appearance_falls_back_without_losing_the_token() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        std::fs::write(
            &path,
            r#"{"token":"pp_secret","appearance":"telegram","appearance_dark":false}"#,
        )
        .expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.appearance, AppearanceMode::Yord);
        assert_eq!(loaded.appearance_version, CURRENT_APPEARANCE_VERSION);
        assert!(!loaded.appearance_dark);
    }
    #[test]
    fn update_preferences_round_trip() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("desktop.json"));
        let mut config = DesktopConfig::default();
        config.check_updates = false;
        config.update_prefs.mark_checked(1_800_000_000);
        config.update_prefs.snooze(
            &crate::update::Version::parse("0.2.7").expect("version"),
            1_800_000_100,
        );
        config
            .update_prefs
            .skip(&crate::update::Version::parse("0.2.6").expect("version"));
        config
            .update_prefs
            .dismiss_ready(&crate::update::Version::parse("0.2.5").expect("version"));

        store.save(&config).expect("save");
        let loaded = store.load().expect("load");
        assert!(!loaded.check_updates);
        assert_eq!(loaded.update_prefs.last_checked_at, Some(1_800_000_000));
        assert_eq!(
            loaded.update_prefs.snoozed_version.as_deref(),
            Some("0.2.7")
        );
        assert_eq!(loaded.update_prefs.snoozed_at, Some(1_800_000_100));
        assert_eq!(
            loaded.update_prefs.skipped_version.as_deref(),
            Some("0.2.6")
        );
        assert_eq!(
            loaded.update_prefs.dismissed_ready_version.as_deref(),
            Some("0.2.5")
        );
    }

    #[test]
    fn legacy_config_defaults_updater_preferences() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        std::fs::write(&path, r#"{"server_url":"https://pp.example"}"#).expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert!(loaded.check_updates);
        assert_eq!(loaded.update_prefs, UpdatePrefs::default());
        assert_eq!(loaded.update_prefs.last_checked_at, None);
        assert_eq!(loaded.update_prefs.skipped_version, None);
        assert_eq!(loaded.update_prefs.snoozed_version, None);
    }
}
