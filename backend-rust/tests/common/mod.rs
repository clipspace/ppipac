#![allow(dead_code)]

use std::path::PathBuf;

use axum::{
    body::Body,
    http::{HeaderMap, Method, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use orbit_server::{build_router, config::Config, state::AppState};
use serde_json::{json, Value};
use tower::ServiceExt;

pub fn test_config(require_auth: bool, web_dir: Option<PathBuf>) -> Config {
    Config {
        require_auth,
        web_dir,
        ..Config::default()
    }
}

pub fn test_app_with(require_auth: bool) -> Router {
    build_router(AppState::new(test_config(require_auth, None)))
}

pub fn test_app() -> Router {
    test_app_with(false)
}

/// Sends a request through the router and decodes the JSON response. Non-JSON
/// bodies are returned as `Value::String` so tests can still inspect them.
pub async fn json_request(
    app: &Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut headers: Vec<(&str, &str)> = Vec::new();
    if let Some(token) = token {
        headers.push(("authorization", token));
    }
    let bytes = match body {
        Some(value) => {
            headers.push(("content-type", "application/json"));
            Some(value.to_string())
        }
        None => None,
    };
    let (status, _headers, bytes) = request_raw(app, method, uri, &headers, bytes).await;
    let value = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
    };
    (status, value)
}

/// Sends an arbitrary raw HTTP request through the router.
pub async fn request_raw(
    app: &Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
    body: Option<String>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let body = match body {
        Some(text) => Body::from(text),
        None => Body::empty(),
    };
    let request = builder.body(body).expect("valid request");
    let response = app.clone().oneshot(request).await.expect("router response");
    let status = response.status();
    let response_headers = response.headers().clone();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body collect")
        .to_bytes()
        .to_vec();
    (status, response_headers, bytes)
}

/// Sends a raw bytes body (used for multipart uploads).
pub async fn request_bytes(
    app: &Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
    body: Vec<u8>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let request = builder.body(Body::from(body)).expect("valid request");
    let response = app.clone().oneshot(request).await.expect("router response");
    let status = response.status();
    let response_headers = response.headers().clone();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body collect")
        .to_bytes()
        .to_vec();
    (status, response_headers, bytes)
}

pub async fn login(app: &Router, username: &str) -> String {
    let (status, body) = json_request(
        app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({ "identifier": username, "password": "demo1234" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "login failed: {body}");
    body["accessToken"]
        .as_str()
        .or_else(|| body["token"].as_str())
        .expect("login response has access token")
        .to_string()
}

pub fn bearer(token: &str) -> String {
    format!("Bearer {token}")
}

pub fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}
