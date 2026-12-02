use std::env;
use std::fmt;
use std::path::PathBuf;
use std::str::FromStr;

use anyhow::{Context, Result};
use http::HeaderValue;

/// Runtime configuration, loaded once at startup from the environment.
#[derive(Clone)]
pub struct Config {
    pub port: u16,
    pub bind_addr: String,
    pub data_dir: PathBuf,
    pub public_url: String,
    pub bridge_url: String,
    pub bridge_token: String,
    pub session_ttl_days: u32,
    pub unlock_idle_minutes: u32,
    pub rust_log: String,
    pub web_origins: Vec<HeaderValue>,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let port = parse_env("PORT", 8080_u16)?;
        let bind_addr = env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1".to_owned());
        let data_dir = PathBuf::from(env::var("DATA_DIR").unwrap_or_else(|_| "./data".to_owned()));
        let public_url =
            env::var("PUBLIC_URL").unwrap_or_else(|_| format!("http://{bind_addr}:{port}"));

        let bridge_url = env::var("BRIDGE_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:3001".to_owned())
            .trim_end_matches('/')
            .to_owned();
        let bridge_token = env::var("BRIDGE_TOKEN").unwrap_or_default();
        let session_ttl_days = parse_env("SESSION_TTL_DAYS", 30_u32)?;
        let unlock_idle_minutes = parse_env("UNLOCK_IDLE_MINUTES", 15_u32)?;
        let rust_log = env::var("RUST_LOG").unwrap_or_else(|_| "info".to_owned());

        let origins = env::var("WEB_ORIGIN")
            .unwrap_or_else(|_| "http://localhost:3000,http://127.0.0.1:3000".to_owned());
        let web_origins = origins
            .split(',')
            .map(str::trim)
            .filter(|origin| !origin.is_empty())
            .map(|origin| {
                HeaderValue::from_str(origin)
                    .with_context(|| format!("WEB_ORIGIN contains an invalid origin: {origin}"))
            })
            .collect::<Result<Vec<_>>>()?;

        if public_url.starts_with("http://")
            && !bind_addr.starts_with("127.")
            && !bind_addr.starts_with("localhost")
        {
            tracing::warn!(
                %public_url,
                "PUBLIC_URL uses http but the server is reachable beyond loopback; terminate TLS in front of ppipac"
            );
        }

        Ok(Self {
            port,
            bind_addr,
            data_dir,
            public_url,
            bridge_url,
            bridge_token,
            session_ttl_days,
            unlock_idle_minutes,
            rust_log,
            web_origins,
        })
    }

    #[allow(dead_code)]
    pub fn database_path(&self) -> PathBuf {
        self.data_dir.join("server.db")
    }

    #[allow(dead_code)]
    pub fn media_root(&self) -> PathBuf {
        self.data_dir.join("users")
    }

    pub fn unlock_idle(&self) -> std::time::Duration {
        std::time::Duration::from_secs(u64::from(self.unlock_idle_minutes) * 60)
    }
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("port", &self.port)
            .field("bind_addr", &self.bind_addr)
            .field("data_dir", &self.data_dir)
            .field("public_url", &self.public_url)
            .field("bridge_url", &self.bridge_url)
            .field("bridge_token", &"<redacted>")
            .field("session_ttl_days", &self.session_ttl_days)
            .field("unlock_idle_minutes", &self.unlock_idle_minutes)
            .field("rust_log", &self.rust_log)
            .field("web_origins", &self.web_origins)
            .finish()
    }
}

fn parse_env<T>(name: &str, default: T) -> Result<T>
where
    T: FromStr,
    T::Err: std::error::Error + Send + Sync + 'static,
{
    match env::var(name) {
        Ok(raw) if !raw.trim().is_empty() => raw
            .trim()
            .parse::<T>()
            .with_context(|| format!("{name} has an invalid value: {raw}")),
        _ => Ok(default),
    }
}
