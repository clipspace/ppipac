//Co-created by ai DeepSeek V4.1 Flash 1017
//! Push notifications over ntfy (and any UnifiedPush-compatible relay).
//!
//! ppipac deliberately does not use FCM/APNs. When the operator sets
//! `NTFY_URL` and `NTFY_TOPIC`, the server publishes one JSON notification per
//! inbound message to that topic. Phones subscribe with the ntfy app; desktop
//! and web can subscribe with any UnifiedPush client or the ntfy web app.
//!
//! Delivery is best-effort and never blocks message ingestion: a failure is
//! logged with a code and dropped. The payload contains only the sender label
//! and a short preview, and `notifications.mode` gates whether anything is
//! sent at all.

use std::time::Duration;

use serde_json::{json, Value};

use crate::config::Config;

/// How much of a message body is sent to a third-party relay.
pub const MAX_PREVIEW_CHARS: usize = 200;

/// Collapse whitespace and cut a message down to a notification-sized line.
#[must_use]
pub fn preview(text: Option<&str>) -> String {
    let Some(raw) = text else {
        return "New message".to_owned();
    };
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return "New message".to_owned();
    }
    let total = collapsed.chars().count();
    let mut out: String = collapsed.chars().take(MAX_PREVIEW_CHARS).collect();
    if total > MAX_PREVIEW_CHARS {
        out.push('…');
    }
    out
}

/// The JSON body ntfy expects for `POST {base_url}`.
#[must_use]
pub fn payload(topic: &str, title: &str, message: &str) -> Value {
    json!({
        "topic": topic,
        "title": title,
        "message": message,
        "tags": ["speech_balloon"],
    })
}

/// Send one notification. No-op when push is not configured.
pub async fn publish(config: &Config, title: &str, message: &str) {
    let (Some(base_url), Some(topic)) = (config.ntfy_url.as_deref(), config.ntfy_topic.as_deref())
    else {
        return;
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            tracing::debug!(%error, "could not build the ntfy client");
            return;
        }
    };

    let mut request = client.post(base_url).json(&payload(topic, title, message));
    if let Some(token) = config.ntfy_token.as_deref() {
        request = request.bearer_auth(token);
    }

    match request.send().await {
        Ok(response) if response.status().is_success() => {}
        Ok(response) => {
            tracing::debug!(status = %response.status(), "ntfy rejected the notification")
        }
        Err(error) => tracing::debug!(%error, "ntfy notification failed"),
    }
}

/// Fire-and-forget delivery, so bridge ingestion never waits on the relay.
pub fn spawn(config: Config, title: String, message: String) {
    tokio::spawn(async move {
        publish(&config, &title, &message).await;
    });
}

/// Validate the two push settings once at startup.
pub fn validate(base_url: &str, topic: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(base_url)
        .map_err(|_| "NTFY_URL is not a valid URL".to_owned())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("NTFY_URL must be an absolute http(s) URL".to_owned());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("NTFY_URL must not contain a query or fragment".to_owned());
    }
    if topic.is_empty() || topic.len() > 64 {
        return Err("NTFY_TOPIC must be 1-64 characters".to_owned());
    }
    if !topic
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err("NTFY_TOPIC may only contain letters, digits, - and _".to_owned());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_collapses_and_truncates() {
        assert_eq!(preview(Some("  hello\n\nworld  ")), "hello world");
        assert_eq!(preview(None), "New message");
        assert_eq!(preview(Some("   ")), "New message");
        let long = "a".repeat(MAX_PREVIEW_CHARS + 10);
        let line = preview(Some(&long));
        assert_eq!(line.chars().count(), MAX_PREVIEW_CHARS + 1);
        assert!(line.ends_with('…'));
    }

    #[test]
    fn payload_carries_the_topic_and_title() {
        let body = payload("ppipac-abc", "Alice", "see you at six");
        assert_eq!(body["topic"], "ppipac-abc");
        assert_eq!(body["title"], "Alice");
        assert_eq!(body["message"], "see you at six");
        assert_eq!(body["tags"][0], "speech_balloon");
    }

    #[test]
    fn topic_and_url_are_validated() {
        assert!(validate("https://ntfy.sh", "ppipac-abc_1").is_ok());
        assert!(validate("http://127.0.0.1:2586", "a").is_ok());
        assert!(validate("ftp://ntfy.sh", "a").is_err());
        assert!(validate("https://ntfy.sh?x=1", "a").is_err());
        assert!(validate("https://ntfy.sh", "").is_err());
        assert!(validate("https://ntfy.sh", "bad topic").is_err());
        assert!(validate("https://ntfy.sh", &"a".repeat(65)).is_err());
    }
}
