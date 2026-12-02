//! Typed client for the internal `WhatsApp` bridge HTTP API.
//!
//! The bridge is a replaceable sidecar. The server only speaks this small
//! internal protocol; Baileys concepts never leak into the public API.

#![allow(dead_code)]

use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum BridgeError {
    #[error("bridge configuration is invalid: {0}")]
    Config(String),
    #[error("bridge request failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("bridge returned HTTP {status}: {body}")]
    Status { status: u16, body: String },
}

#[derive(Debug, Clone, Deserialize)]
pub struct BridgeHealth {
    pub status: String,
    pub service: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SendMessageRequest<'a> {
    pub chat_id: &'a str,
    pub text: &'a str,
}

/// Shared-secret HTTP client. The bridge binds loopback only and expects
/// `x-bridge-token` on every request.
#[derive(Clone)]
pub struct BridgeClient {
    http: reqwest::Client,
    base_url: String,
    token: String,
}

impl std::fmt::Debug for BridgeClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BridgeClient")
            .field("base_url", &self.base_url)
            .field("token", &"<redacted>")
            .finish_non_exhaustive()
    }
}

impl BridgeClient {
    pub fn new(base_url: &str, token: &str) -> Result<Self, BridgeError> {
        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let mut token_value =
            HeaderValue::from_str(token).map_err(|error| BridgeError::Config(error.to_string()))?;
        token_value.set_sensitive(true);
        headers.insert("x-bridge-token", token_value);

        let http = reqwest::Client::builder()
            .default_headers(headers)
            .timeout(Duration::from_secs(10))
            .user_agent(concat!("ppipac-server/", env!("CARGO_PKG_VERSION")))
            .build()?;

        Ok(Self {
            http,
            base_url: base_url.trim_end_matches('/').to_owned(),
            token: token.to_owned(),
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    /// Token is exposed only for internal signing/health checks; never log it.
    pub fn token(&self) -> &str {
        &self.token
    }

    pub async fn health(&self) -> Result<BridgeHealth, BridgeError> {
        let response = self
            .http
            .get(format!("{}/health", self.base_url))
            .header(AUTHORIZATION, format!("Bearer {}", self.token))
            .send()
            .await?;

        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(BridgeError::Status {
                status: status.as_u16(),
                body,
            });
        }
        Ok(response.json::<BridgeHealth>().await?)
    }
}
