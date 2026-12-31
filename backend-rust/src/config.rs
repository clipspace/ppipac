use std::{env, path::PathBuf};

pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const DEFAULT_PORT: u16 = 8090;
/// Maximum accepted JSON request body. Keeps slow links and memory predictable.
pub const JSON_BODY_LIMIT_BYTES: usize = 128 * 1024;
/// Maximum multipart upload body. The upload handler enforces the 10 MiB file cap.
pub const UPLOAD_BODY_LIMIT_BYTES: usize = 10 * 1024 * 1024 + 64 * 1024;
/// Per-request server timeout. Generous enough for a 10 MiB upload on a slow link.
pub const REQUEST_TIMEOUT_SECS: u64 = 60;

#[derive(Clone, Debug)]
pub struct Config {
    /// Address to bind. Defaults to 127.0.0.1:8090.
    pub host: String,
    pub port: u16,
    /// When true, all content endpoints require a bearer token. When false
    /// (the default showcase mode), requests without an Authorization header
    /// act as the demo user `usr_mira`.
    pub require_auth: bool,
    /// Directory served at `/` when it exists. `None` disables static serving.
    pub web_dir: Option<PathBuf>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            host: DEFAULT_HOST.to_string(),
            port: DEFAULT_PORT,
            require_auth: false,
            web_dir: Some(default_web_dir()),
        }
    }
}

impl Config {
    /// Reads environment configuration:
    /// - `ORBIT_HOST` (default `127.0.0.1`)
    /// - `ORBIT_PORT` or `PORT` (default `8090`)
    /// - `ORBIT_REQUIRE_AUTH` (`1`, `true`, `yes`, `on`; default off)
    /// - `ORBIT_WEB_DIR` (default `<crate>/../web`; set to empty string to disable)
    pub fn from_env() -> Result<Self, String> {
        let host = env::var("ORBIT_HOST")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| DEFAULT_HOST.to_string());

        let port_raw = env::var("ORBIT_PORT")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| {
                env::var("PORT")
                    .ok()
                    .filter(|value| !value.trim().is_empty())
            });
        let port = match port_raw {
            Some(raw) => raw
                .trim()
                .parse::<u16>()
                .map_err(|_| format!("Invalid port value: {raw:?}"))?,
            None => DEFAULT_PORT,
        };

        let require_auth = env::var("ORBIT_REQUIRE_AUTH")
            .map(|value| {
                matches!(
                    value.trim().to_ascii_lowercase().as_str(),
                    "1" | "true" | "yes" | "on"
                )
            })
            .unwrap_or(false);

        let web_dir = match env::var("ORBIT_WEB_DIR") {
            Ok(value) if value.trim().is_empty() => None,
            Ok(value) => Some(PathBuf::from(value.trim())),
            Err(_) => Some(default_web_dir()),
        };

        Ok(Self {
            host,
            port,
            require_auth,
            web_dir,
        })
    }
}

/// `<crate>/../web`, resolved at compile time so `cargo run` works from any
/// working directory.
pub fn default_web_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../web")
}
