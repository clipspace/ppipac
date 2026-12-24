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

pub const DEFAULT_SERVER_URL: &str = "https://ppipac.solta.tech";
pub const CONFIG_FILE: &str = "desktop.json";
pub const CACHE_FILE: &str = "cache.sqlite3";

/// Color scheme mode for the M3 desktop shell.
///
/// Only the fixed Material 3 baseline light and dark schemes exist — there are
/// no brand palettes, wallpapers or custom colours. `System` follows the OS
/// appearance (falling back to Light when the platform does not report one).
/// Unknown stored ids fall back to `System` instead of failing the whole config
/// load — a config written by a newer build must never cost the user their
/// session token.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeScheme {
    #[default]
    System,
    Light,
    Dark,
}

impl ThemeScheme {
    /// Picker order in the settings screen.
    pub const ALL: [Self; 3] = [Self::System, Self::Light, Self::Dark];

    #[must_use]
    pub fn id(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }

    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::System => "System",
            Self::Light => "Light",
            Self::Dark => "Dark",
        }
    }

    /// Parse a stored id. Unknown or empty values fall back to `System`.
    #[must_use]
    pub fn from_id(value: &str) -> Self {
        match value.trim().to_ascii_lowercase().as_str() {
            "light" => Self::Light,
            "dark" => Self::Dark,
            "system" => Self::System,
            _ => Self::System,
        }
    }
}

impl<'de> Deserialize<'de> for ThemeScheme {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        // Tolerate a plain id or an object left by a future release.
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
    /// Local color scheme mode: `System`, `Light`, or `Dark`. Persisted under
    /// the canonical `appearance_scheme` key (with `theme_scheme` accepted as a
    /// legacy alias); legacy palette fields are dropped on load and reset to
    /// `System`. Theme choice is per machine, so it stays beside
    /// `reduce_motion` instead of travelling with the account preferences.
    #[serde(default, rename = "appearance_scheme", alias = "theme_scheme")]
    pub theme_scheme: ThemeScheme,
    /// Ask GitHub for a new release on launch. Only `api.github.com` (and the
    /// asset it points at) is contacted, and only after the window is up.
    #[serde(default = "default_true")]
    pub check_updates: bool,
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
            .field("theme_scheme", &self.theme_scheme)
            .field("check_updates", &self.check_updates)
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
            theme_scheme: ThemeScheme::default(),
            check_updates: true,
        }
    }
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
        let value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|error| CoreError::Decode(error.to_string()))?;
        // Legacy appearance fields are dropped, not reinterpreted. Detect them
        // before deserializing so even a config that also carries a new key is
        // reset to the canonical `System` default as the migration spec requires.
        let legacy_appearance = value.as_object().is_some_and(|object| {
            ["appearance", "appearance_version", "appearance_dark"]
                .iter()
                .any(|key| object.contains_key(*key))
        });
        let mut config: DesktopConfig =
            serde_json::from_value(value).map_err(|error| CoreError::Decode(error.to_string()))?;
        if legacy_appearance {
            config.theme_scheme = ThemeScheme::System;
            // Persist immediately so the dropped legacy palette fields are
            // removed from disk even if the app exits before the next `save`.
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
            theme_scheme: ThemeScheme::Dark,
            ..DesktopConfig::default()
        };

        store.save(&config).expect("save");
        let loaded = store.load().expect("load");
        assert_eq!(loaded.server_url, DEFAULT_SERVER_URL);
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.username.as_deref(), Some("alice"));
        assert!(loaded.reduce_motion);
        assert_eq!(loaded.theme_scheme, ThemeScheme::Dark);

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
    fn debug_redacts_token() {
        let config = DesktopConfig {
            token: Some("pp_secret".to_owned()),
            theme_scheme: ThemeScheme::Light,
            ..DesktopConfig::default()
        };
        let debug = format!("{config:?}");
        assert!(!debug.contains("pp_secret"));
        assert!(debug.contains("<redacted>"));
        assert!(debug.contains("Light"));
    }

    #[test]
    fn missing_file_returns_defaults() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("absent.json"));
        let config = store.load().expect("load");
        assert_eq!(config.server_url, DEFAULT_SERVER_URL);
        assert_eq!(config.theme_scheme, ThemeScheme::System);
        assert!(!config.reduce_motion);
    }

    #[test]
    fn scheme_ids_round_trip() {
        assert_eq!(ThemeScheme::default(), ThemeScheme::System);
        assert_eq!(
            ThemeScheme::ALL,
            [ThemeScheme::System, ThemeScheme::Light, ThemeScheme::Dark]
        );
        assert_eq!(ThemeScheme::ALL.len(), 3);
        for scheme in ThemeScheme::ALL {
            assert_eq!(ThemeScheme::from_id(scheme.id()), scheme);
            assert_eq!(
                scheme.label(),
                match scheme {
                    ThemeScheme::System => "System",
                    ThemeScheme::Light => "Light",
                    ThemeScheme::Dark => "Dark",
                }
            );
            assert_eq!(
                serde_json::to_string(&scheme).expect("serialize"),
                format!("\"{}\"", scheme.id())
            );
        }
        assert_eq!(ThemeScheme::from_id(" Dark "), ThemeScheme::Dark);
        assert_eq!(ThemeScheme::from_id("LIGHT"), ThemeScheme::Light);
        assert_eq!(ThemeScheme::from_id("sepia"), ThemeScheme::System);
        assert_eq!(ThemeScheme::from_id(""), ThemeScheme::System);
    }

    #[test]
    fn default_config_is_system_scheme() {
        let config = DesktopConfig::default();
        assert_eq!(config.theme_scheme, ThemeScheme::System);
        assert!(config.check_updates);
        assert!(!config.reduce_motion);
    }

    #[test]
    fn explicit_schemes_round_trip_and_persist() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ConfigStore::new(dir.path().join("desktop.json"));
        for scheme in [ThemeScheme::Light, ThemeScheme::Dark, ThemeScheme::System] {
            let config = DesktopConfig {
                theme_scheme: scheme,
                ..DesktopConfig::default()
            };
            store.save(&config).expect("save");
            let loaded = store.load().expect("load");
            assert_eq!(loaded.theme_scheme, scheme);
            let raw = fs::read_to_string(store.path()).expect("read");
            assert!(raw.contains(&format!("\"appearance_scheme\": \"{}\"", scheme.id())));
        }
    }

    #[test]
    fn new_scheme_under_alias_key_loads() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        fs::write(
            &path,
            r#"{"token":"pp_secret","theme_scheme":"light","reduce_motion":true}"#,
        )
        .expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.theme_scheme, ThemeScheme::Light);
        assert!(loaded.reduce_motion);
    }

    #[test]
    fn legacy_yord_config_resets_to_system_and_keeps_token_and_motion() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        fs::write(
            &path,
            r#"{"server_url":"https://pp.example","token":"pp_secret","reduce_motion":true,"appearance":"Yord","appearance_version":2,"appearance_dark":{"value":true}}"#,
        )
        .expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.server_url, "https://pp.example");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert!(loaded.reduce_motion);
        assert_eq!(loaded.theme_scheme, ThemeScheme::System);

        let persisted = fs::read_to_string(&path).expect("read");
        assert!(persisted.contains(r#""appearance_scheme": "system""#));
        assert!(persisted.contains(r#""token": "pp_secret""#));
        assert!(persisted.contains(r#""reduce_motion": true"#));
        assert!(!persisted.contains(r#""appearance":"#));
        assert!(!persisted.contains(r#""appearance_version""#));
        assert!(!persisted.contains(r#""appearance_dark""#));

        // Loading the migrated file again is a no-op.
        let again = ConfigStore::new(&path).load().expect("reload");
        assert_eq!(again.theme_scheme, ThemeScheme::System);
        assert_eq!(fs::read_to_string(&path).expect("read"), persisted);
    }

    #[test]
    fn legacy_config_without_new_field_resets_to_system() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        // A config written before appearances existed must still load its token.
        fs::write(
            &path,
            r#"{"server_url":"https://pp.example","token":"pp_secret","reduce_motion":true}"#,
        )
        .expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert!(loaded.reduce_motion);
        assert_eq!(loaded.theme_scheme, ThemeScheme::System);
        // Fresh configs without legacy fields are not rewritten on load.
        assert_eq!(
            fs::read_to_string(&path).expect("read"),
            r#"{"server_url":"https://pp.example","token":"pp_secret","reduce_motion":true}"#
        );
    }

    #[test]
    fn legacy_ppipac_and_whatsapp_modes_are_dropped_not_reinterpreted() {
        let dir = tempfile::tempdir().expect("tempdir");
        for appearance in ["ppipac", "whatsapp", "beeper", "instagram", "yord"] {
            let path = dir.path().join(format!("{appearance}.json"));
            fs::write(
                &path,
                format!(
                    r#"{{"token":"pp_secret","appearance":"{appearance}","appearance_dark":false}}"#
                ),
            )
            .expect("write");
            let loaded = ConfigStore::new(&path).load().expect("load");
            assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
            assert_eq!(loaded.theme_scheme, ThemeScheme::System);
            assert!(!loaded.reduce_motion);
            let persisted = fs::read_to_string(&path).expect("read");
            assert!(persisted.contains(r#""appearance_scheme": "system""#));
            assert!(!persisted.contains(r#""appearance_dark""#));
        }
    }

    #[test]
    fn legacy_and_new_keys_together_reset_to_system() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        fs::write(
            &path,
            r#"{"token":"pp_secret","appearance":"yord","appearance_version":1,"appearance_scheme":"dark"}"#,
        )
        .expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.theme_scheme, ThemeScheme::System);
        let persisted = fs::read_to_string(&path).expect("read");
        assert!(persisted.contains(r#""appearance_scheme": "system""#));
        assert!(!persisted.contains(r#""appearance_version""#));
    }

    #[test]
    fn unknown_scheme_falls_back_without_losing_the_token() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        fs::write(
            &path,
            r#"{"token":"pp_secret","appearance_scheme":"telegram","reduce_motion":false}"#,
        )
        .expect("write");
        let loaded = ConfigStore::new(&path).load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.theme_scheme, ThemeScheme::System);
        assert!(!loaded.reduce_motion);
    }

    #[test]
    fn explicit_new_scheme_file_is_not_rewritten_on_load() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("desktop.json");
        let raw = r#"{"token":"pp_secret","appearance_scheme":"dark","reduce_motion":true}"#;
        fs::write(&path, raw).expect("write");
        let store = ConfigStore::new(&path);
        let loaded = store.load().expect("load");
        assert_eq!(loaded.token.as_deref(), Some("pp_secret"));
        assert_eq!(loaded.theme_scheme, ThemeScheme::Dark);
        assert!(loaded.reduce_motion);
        assert_eq!(fs::read_to_string(&path).expect("read"), raw);
    }
}
