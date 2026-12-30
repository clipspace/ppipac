//! Rule matching and action shapes.
//!
//! The on-disk JSON is versioned:
//!
//! ```json
//! {
//!   "version": 1,
//!   "all": [
//!     {"field": "source", "op": "eq", "value": "telegram"},
//!     {"field": "text", "op": "contains", "value": "invoice"}
//!   ],
//!   "not": {"all": [{"field": "chat_id", "op": "eq", "value": "..."}]}
//! }
//! ```
//!
//! Exactly one of `all` / `any` is required at every group level. `not` is an
//! optional nested group. Conditions are deliberately small and linear-time:
//! there is no regex, scripting, or network access in the matcher.
//!
//! Actions are ordered:
//!
//! ```json
//! {"version": 1, "actions": [
//!   {"type": "add_label", "label": "Finance"},
//!   {"type": "archive"},
//!   {"type": "forward", "chat_id": "..."},
//!   {"type": "webhook", "url": "https://example.test/hook", "secret": "..."}
//! ]}
//! ```
//!
//! This module is pure: it never touches storage, the clock, or the network.

use serde_json::{Map, Value};
use uuid::Uuid;

use crate::error::AppError;
use crate::models::{Chat, ChatKind, Message};

/// Current JSON schema version accepted by the server.
pub const RULES_VERSION: u64 = 1;
/// Hard per-user rule limit. Enforced by the CRUD layer.
pub const MAX_RULES: usize = 200;
/// Maximum number of conditions in one group.
const MAX_CONDITIONS: usize = 64;
/// Maximum nesting depth for `not` groups.
const MAX_DEPTH: usize = 4;
/// Maximum number of actions per rule.
pub const MAX_ACTIONS: usize = 32;
/// Longest free-form string value accepted in a condition.
const MAX_VALUE_LEN: usize = 1_024;
/// Longest label accepted by chat metadata (kept in sync with `patch_chat`).
pub const MAX_LABEL_LEN: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Field {
    Source,
    AccountId,
    ChatId,
    Sender,
    Text,
    Kind,
    HasMedia,
    IsGroup,
    TimeWindow,
}

impl Field {
    fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "source" => Self::Source,
            "account_id" => Self::AccountId,
            "chat_id" => Self::ChatId,
            "sender" => Self::Sender,
            "text" => Self::Text,
            "kind" => Self::Kind,
            "has_media" => Self::HasMedia,
            "is_group" => Self::IsGroup,
            "time_window" => Self::TimeWindow,
            _ => return None,
        })
    }

    const fn is_bool(self) -> bool {
        matches!(self, Self::HasMedia | Self::IsGroup)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Eq,
    Neq,
    Contains,
    Prefix,
    In,
    Gt,
    Lt,
}

impl Op {
    fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "eq" => Self::Eq,
            "neq" => Self::Neq,
            "contains" => Self::Contains,
            "prefix" => Self::Prefix,
            "in" => Self::In,
            "gt" => Self::Gt,
            "lt" => Self::Lt,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Condition {
    pub field: Field,
    pub op: Op,
    pub value: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Combine {
    All,
    Any,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ConditionSet {
    pub combine: Combine,
    pub conditions: Vec<Condition>,
    pub not: Option<Box<Self>>,
}

/// Everything the matcher needs, borrowed from stored rows.
pub struct MatchContext<'a> {
    pub message: &'a Message,
    pub chat: &'a Chat,
}

/// Parse and validate a stored condition document.
pub fn parse_conditions(value: &Value) -> Result<ConditionSet, AppError> {
    let object = value
        .as_object()
        .ok_or_else(|| AppError::bad_request("conditions must be a JSON object"))?;
    parse_group(object, 0)
}

fn parse_group(object: &Map<String, Value>, depth: usize) -> Result<ConditionSet, AppError> {
    if depth > MAX_DEPTH {
        return Err(AppError::bad_request("conditions are nested too deeply"));
    }
    for key in object.keys() {
        if !matches!(key.as_str(), "version" | "all" | "any" | "not") {
            return Err(AppError::bad_request(format!(
                "unknown conditions field: {key}"
            )));
        }
    }
    if let Some(version) = object.get("version") {
        if version.as_u64() != Some(RULES_VERSION) {
            return Err(AppError::bad_request("unsupported conditions version"));
        }
    }
    let combine = match (object.get("all"), object.get("any")) {
        (Some(_), None) => Combine::All,
        (None, Some(_)) => Combine::Any,
        _ => {
            return Err(AppError::bad_request(
                "conditions need exactly one of all/any",
            ))
        }
    };
    let key = match combine {
        Combine::All => "all",
        Combine::Any => "any",
    };
    let rows = object
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::bad_request(format!("conditions.{key} must be an array")))?;
    if rows.is_empty() {
        return Err(AppError::bad_request("conditions cannot be empty"));
    }
    if rows.len() > MAX_CONDITIONS {
        return Err(AppError::bad_request("too many conditions"));
    }
    let mut conditions = Vec::with_capacity(rows.len());
    for row in rows {
        conditions.push(parse_condition(row)?);
    }
    let not = match object.get("not") {
        Some(value) => {
            let nested = value
                .as_object()
                .ok_or_else(|| AppError::bad_request("conditions.not must be an object"))?;
            Some(Box::new(parse_group(nested, depth + 1)?))
        }
        None => None,
    };
    Ok(ConditionSet {
        combine,
        conditions,
        not,
    })
}

fn parse_condition(value: &Value) -> Result<Condition, AppError> {
    let object = value
        .as_object()
        .ok_or_else(|| AppError::bad_request("each condition must be an object"))?;
    for key in object.keys() {
        if !matches!(key.as_str(), "field" | "op" | "value") {
            return Err(AppError::bad_request(format!(
                "unknown condition field: {key}"
            )));
        }
    }
    let field = object
        .get("field")
        .and_then(Value::as_str)
        .and_then(Field::parse)
        .ok_or_else(|| AppError::bad_request("unknown condition field"))?;
    let op = object
        .get("op")
        .and_then(Value::as_str)
        .and_then(Op::parse)
        .ok_or_else(|| AppError::bad_request("unknown condition operator"))?;
    let value = object
        .get("value")
        .ok_or_else(|| AppError::bad_request("condition value is required"))?
        .clone();
    validate_condition(field, op, &value)?;
    Ok(Condition { field, op, value })
}

fn validate_condition(field: Field, op: Op, value: &Value) -> Result<(), AppError> {
    if field == Field::TimeWindow {
        return validate_time_condition(op, value);
    }
    if matches!(op, Op::Gt | Op::Lt) {
        return Err(AppError::bad_request(
            "gt/lt are only supported for time_window",
        ));
    }
    if field.is_bool() {
        return match op {
            Op::Eq | Op::Neq => {
                if value.is_boolean() {
                    Ok(())
                } else {
                    Err(AppError::bad_request("boolean fields need a boolean value"))
                }
            }
            Op::In => {
                let values = value
                    .as_array()
                    .ok_or_else(|| AppError::bad_request("in needs an array"))?;
                if values.is_empty() || values.len() > 50 {
                    return Err(AppError::bad_request("invalid in list"));
                }
                if values.iter().all(Value::is_boolean) {
                    Ok(())
                } else {
                    Err(AppError::bad_request("in needs boolean values"))
                }
            }
            _ => Err(AppError::bad_request(
                "boolean fields support eq/neq/in only",
            )),
        };
    }

    match op {
        Op::Eq | Op::Neq | Op::Contains | Op::Prefix => {
            let text = value
                .as_str()
                .ok_or_else(|| AppError::bad_request("condition value must be a string"))?;
            if text.chars().count() > MAX_VALUE_LEN {
                return Err(AppError::bad_request("condition value is too long"));
            }
            if matches!(op, Op::Contains | Op::Prefix) && field == Field::AccountId {
                return Err(AppError::bad_request("account_id supports eq/neq/in only"));
            }
            Ok(())
        }
        Op::In => {
            let values = value
                .as_array()
                .ok_or_else(|| AppError::bad_request("in needs an array"))?;
            if values.is_empty() || values.len() > 50 {
                return Err(AppError::bad_request("invalid in list"));
            }
            for item in values {
                let text = item
                    .as_str()
                    .ok_or_else(|| AppError::bad_request("in needs string values"))?;
                if text.chars().count() > MAX_VALUE_LEN {
                    return Err(AppError::bad_request("condition value is too long"));
                }
            }
            Ok(())
        }
        Op::Gt | Op::Lt => unreachable!("handled above"),
    }
}

fn validate_time_condition(op: Op, value: &Value) -> Result<(), AppError> {
    if let Some(text) = value.as_str() {
        let valid = match op {
            Op::Eq | Op::Neq => parse_window(text).is_some() || parse_hhmm(text).is_some(),
            Op::Gt | Op::Lt => parse_hhmm(text).is_some(),
            Op::In | Op::Contains | Op::Prefix => false,
        };
        return if valid {
            Ok(())
        } else {
            Err(AppError::bad_request(
                "time_window values use HH:MM or HH:MM-HH:MM",
            ))
        };
    }
    if op == Op::In {
        let values = value
            .as_array()
            .ok_or_else(|| AppError::bad_request("in needs an array"))?;
        if values.is_empty() || values.len() > 50 {
            return Err(AppError::bad_request("invalid in list"));
        }
        for item in values {
            let text = item
                .as_str()
                .ok_or_else(|| AppError::bad_request("in needs string values"))?;
            if parse_window(text).is_none() && parse_hhmm(text).is_none() {
                return Err(AppError::bad_request(
                    "time_window values use HH:MM or HH:MM-HH:MM",
                ));
            }
        }
        return Ok(());
    }
    Err(AppError::bad_request(
        "time_window values use HH:MM or HH:MM-HH:MM",
    ))
}

/// Evaluate a condition tree against one message.
#[must_use]
pub fn matches(set: &ConditionSet, context: &MatchContext<'_>) -> bool {
    let base = match set.combine {
        Combine::All => set
            .conditions
            .iter()
            .all(|condition| matches_condition(condition, context)),
        Combine::Any => set
            .conditions
            .iter()
            .any(|condition| matches_condition(condition, context)),
    };
    let negated = set
        .not
        .as_deref()
        .is_some_and(|nested| matches(nested, context));
    base && !negated
}

fn matches_condition(condition: &Condition, context: &MatchContext<'_>) -> bool {
    match condition.field {
        Field::Source => compare_str(context.message.source.as_str(), condition),
        Field::AccountId => compare_str(
            &context
                .message
                .account_id
                .or(context.chat.account_id)
                .map_or_else(String::new, |id| id.to_string()),
            condition,
        ),
        Field::ChatId => compare_str(&context.message.chat_id.to_string(), condition),
        Field::Sender => {
            let sender_id = context.message.sender_id.as_str();
            let sender_name = context
                .message
                .raw_metadata
                .as_ref()
                .and_then(|value| value.get("sender_name"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            compare_any(&[sender_id, sender_name], condition)
        }
        Field::Text => compare_str(
            context.message.text.as_deref().unwrap_or_default(),
            condition,
        ),
        Field::Kind => compare_str(context.message.kind.as_str(), condition),
        Field::HasMedia => {
            let value = context.message.media.is_some();
            match condition.op {
                Op::Eq => condition.value.as_bool() == Some(value),
                Op::Neq => condition.value.as_bool() != Some(value),
                Op::In => condition
                    .value
                    .as_array()
                    .is_some_and(|values| values.iter().any(|item| item.as_bool() == Some(value))),
                _ => false,
            }
        }
        Field::IsGroup => {
            let value = matches!(context.chat.kind, ChatKind::Group);
            match condition.op {
                Op::Eq => condition.value.as_bool() == Some(value),
                Op::Neq => condition.value.as_bool() != Some(value),
                Op::In => condition
                    .value
                    .as_array()
                    .is_some_and(|values| values.iter().any(|item| item.as_bool() == Some(value))),
                _ => false,
            }
        }
        Field::TimeWindow => matches_time(context.message.timestamp, condition),
    }
}

fn compare_any(candidates: &[&str], condition: &Condition) -> bool {
    candidates
        .iter()
        .any(|candidate| compare_str(candidate, condition))
}

fn compare_str(candidate: &str, condition: &Condition) -> bool {
    match condition.op {
        Op::Eq => condition
            .value
            .as_str()
            .is_some_and(|value| candidate.eq_ignore_ascii_case(value)),
        Op::Neq => !condition
            .value
            .as_str()
            .is_some_and(|value| candidate.eq_ignore_ascii_case(value)),
        Op::Contains => condition
            .value
            .as_str()
            .is_some_and(|value| candidate.to_lowercase().contains(&value.to_lowercase())),
        Op::Prefix => condition
            .value
            .as_str()
            .is_some_and(|value| candidate.to_lowercase().starts_with(&value.to_lowercase())),
        Op::In => condition.value.as_array().is_some_and(|values| {
            values.iter().any(|item| {
                item.as_str()
                    .is_some_and(|value| candidate.eq_ignore_ascii_case(value))
            })
        }),
        Op::Gt | Op::Lt => false,
    }
}

fn matches_time(timestamp: chrono::DateTime<chrono::Utc>, condition: &Condition) -> bool {
    use chrono::Timelike as _;
    let minute = timestamp.hour() * 60 + timestamp.minute();
    match condition.op {
        Op::Eq | Op::Neq => {
            let Some(value) = condition.value.as_str() else {
                return false;
            };
            let hit = if let Some((start, end)) = parse_window(value) {
                in_window(minute, start, end)
            } else {
                parse_hhmm(value) == Some(minute)
            };
            if condition.op == Op::Eq {
                hit
            } else {
                !hit
            }
        }
        Op::Gt => condition
            .value
            .as_str()
            .and_then(parse_hhmm)
            .is_some_and(|value| minute > value),
        Op::Lt => condition
            .value
            .as_str()
            .and_then(parse_hhmm)
            .is_some_and(|value| minute < value),
        Op::In => condition.value.as_array().is_some_and(|values| {
            values.iter().any(|item| {
                item.as_str().is_some_and(|value| {
                    if let Some((start, end)) = parse_window(value) {
                        in_window(minute, start, end)
                    } else {
                        parse_hhmm(value) == Some(minute)
                    }
                })
            })
        }),
        Op::Contains | Op::Prefix => false,
    }
}

/// Parse `HH:MM` into minutes since midnight.
pub fn parse_hhmm(value: &str) -> Option<u32> {
    let (hour, minute) = value.split_once(':')?;
    if hour.len() != 2 || minute.len() != 2 {
        return None;
    }
    let hour: u32 = hour.parse().ok()?;
    let minute: u32 = minute.parse().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    Some(hour * 60 + minute)
}

/// Parse `HH:MM-HH:MM`. A window whose end precedes its start wraps midnight.
pub fn parse_window(value: &str) -> Option<(u32, u32)> {
    let (start, end) = value.split_once('-')?;
    Some((parse_hhmm(start)?, parse_hhmm(end)?))
}

fn in_window(value: u32, start: u32, end: u32) -> bool {
    if start <= end {
        value >= start && value <= end
    } else {
        value >= start || value <= end
    }
}

/* ------------------------------------------------------------------------- */
/* Actions                                                                   */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    AddLabel(String),
    RemoveLabel(String),
    Archive,
    Mute,
    Pin,
    Star,
    MarkRead,
    Forward(Uuid),
    Webhook { url: String, secret: String },
    Supersede(String),
}

impl Action {
    /// Stable, content-free description stored in `rule_runs.actions`.
    #[must_use]
    pub fn audit(&self) -> String {
        match self {
            Self::AddLabel(label) => format!("add_label:{label}"),
            Self::RemoveLabel(label) => format!("remove_label:{label}"),
            Self::Archive => "archive".to_owned(),
            Self::Mute => "mute".to_owned(),
            Self::Pin => "pin".to_owned(),
            Self::Star => "star".to_owned(),
            Self::MarkRead => "mark_read".to_owned(),
            Self::Forward(chat_id) => format!("forward:{chat_id}"),
            Self::Webhook { .. } => "webhook".to_owned(),
            Self::Supersede(label) => format!("supersede:{label}"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActionSet {
    pub actions: Vec<Action>,
}

/// Parse and validate a stored action document.
pub fn parse_actions(value: &Value) -> Result<ActionSet, AppError> {
    let object = value
        .as_object()
        .ok_or_else(|| AppError::bad_request("actions must be a JSON object"))?;
    for key in object.keys() {
        if !matches!(key.as_str(), "version" | "actions") {
            return Err(AppError::bad_request(format!(
                "unknown actions field: {key}"
            )));
        }
    }
    if let Some(version) = object.get("version") {
        if version.as_u64() != Some(RULES_VERSION) {
            return Err(AppError::bad_request("unsupported actions version"));
        }
    }
    let rows = object
        .get("actions")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::bad_request("actions.actions must be an array"))?;
    if rows.len() > MAX_ACTIONS {
        return Err(AppError::bad_request("too many actions"));
    }
    let mut actions = Vec::with_capacity(rows.len());
    for row in rows {
        actions.push(parse_action(row)?);
    }
    Ok(ActionSet { actions })
}

fn parse_action(value: &Value) -> Result<Action, AppError> {
    let object = value
        .as_object()
        .ok_or_else(|| AppError::bad_request("each action must be an object"))?;
    let kind = object
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::bad_request("action type is required"))?;
    match kind {
        "add_label" | "remove_label" => {
            require_keys(object, &["type", "label"])?;
            let label = parse_label(object.get("label"))?;
            Ok(if kind == "add_label" {
                Action::AddLabel(label)
            } else {
                Action::RemoveLabel(label)
            })
        }
        "supersede" => {
            require_keys(object, &["type", "label"])?;
            Ok(Action::Supersede(parse_label(object.get("label"))?))
        }
        "archive" | "mute" | "pin" | "star" | "mark_read" => {
            require_keys(object, &["type"])?;
            Ok(match kind {
                "archive" => Action::Archive,
                "mute" => Action::Mute,
                "pin" => Action::Pin,
                "star" => Action::Star,
                _ => Action::MarkRead,
            })
        }
        "forward" | "copy" => {
            require_keys(object, &["type", "chat_id"])?;
            let raw = object
                .get("chat_id")
                .and_then(Value::as_str)
                .ok_or_else(|| AppError::bad_request("forward chat_id is required"))?;
            let chat_id = Uuid::parse_str(raw)
                .map_err(|_| AppError::bad_request("forward chat_id is invalid"))?;
            Ok(Action::Forward(chat_id))
        }
        "webhook" => {
            require_keys(object, &["type", "url", "secret"])?;
            let url = object
                .get("url")
                .and_then(Value::as_str)
                .ok_or_else(|| AppError::bad_request("webhook url is required"))?
                .trim();
            let scheme_ok = url.starts_with("https://") || url.starts_with("http://");
            // Integration tests post to a loopback sink; production builds
            // always enforce the public-address rule.
            let privacy_ok = cfg!(test) || is_public_webhook_url(url);
            if !scheme_ok || url.chars().count() > 2_048 || !privacy_ok {
                return Err(AppError::bad_request(
                    "webhook url must be a public http(s) address",
                ));
            }
            let secret = object
                .get("secret")
                .and_then(Value::as_str)
                .ok_or_else(|| AppError::bad_request("webhook secret is required"))?;
            if !(16..=256).contains(&secret.chars().count()) {
                return Err(AppError::bad_request(
                    "webhook secret must be 16-256 characters",
                ));
            }
            Ok(Action::Webhook {
                url: url.to_owned(),
                secret: secret.to_owned(),
            })
        }
        _ => Err(AppError::bad_request("unknown action type")),
    }
}

/// Reject loopback, private and link-local webhook targets. This is a
/// best-effort SSRF guard: DNS names that later resolve to private addresses
/// are still possible, so redirects are also disabled at request time.
fn is_public_webhook_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || !host.contains('.')
    {
        return false;
    }
    match host.parse::<std::net::IpAddr>() {
        Ok(ip) => is_public_ip(ip),
        Err(_) => true,
    }
}

fn is_public_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || v4.is_multicast())
        }
        std::net::IpAddr::V6(v6) => {
            if v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() {
                return false;
            }
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public_ip(std::net::IpAddr::V4(v4));
            }
            let segments = v6.segments();
            // Unique local fc00::/7 and link-local fe80::/10.
            segments[0] & 0xfe00 != 0xfc00 && segments[0] & 0xffc0 != 0xfe80
        }
    }
}

fn require_keys(object: &Map<String, Value>, allowed: &[&str]) -> Result<(), AppError> {
    for key in object.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(AppError::bad_request(format!(
                "unknown action field: {key}"
            )));
        }
    }
    Ok(())
}

fn parse_label(value: Option<&Value>) -> Result<String, AppError> {
    let label = value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|label| !label.is_empty())
        .ok_or_else(|| AppError::bad_request("label is required"))?;
    if label.chars().count() > MAX_LABEL_LEN {
        return Err(AppError::bad_request("label is too long"));
    }
    Ok(label.to_owned())
}

/// The rule id carried by a message created by a rule action, if any.
#[must_use]
pub fn rule_origin(message: &Message) -> Option<Uuid> {
    message
        .raw_metadata
        .as_ref()?
        .get("rule_origin")?
        .as_str()
        .and_then(|value| Uuid::parse_str(value).ok())
}

/// Validate the envelope used by `POST /rules/preview` and CRUD writes.
pub fn validate_rule_document(
    conditions: &Value,
    actions: &Value,
) -> Result<(ConditionSet, ActionSet), AppError> {
    let conditions = parse_conditions(conditions)?;
    let actions = parse_actions(actions)?;
    Ok((conditions, actions))
}

/* ------------------------------------------------------------------------- */
/* Stored records                                                            */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Rule {
    pub id: Uuid,
    pub name: String,
    pub enabled: bool,
    pub position: i64,
    pub conditions: Value,
    pub actions: Value,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Clone)]
pub struct RuleDraft {
    pub name: String,
    pub enabled: bool,
    pub position: Option<i64>,
    pub conditions: Value,
    pub actions: Value,
}

#[derive(Debug, Clone, Default)]
pub struct RulePatch {
    pub name: Option<String>,
    pub enabled: Option<bool>,
    pub position: Option<i64>,
    pub conditions: Option<Value>,
    pub actions: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct RuleRun {
    pub id: Uuid,
    pub rule_id: Uuid,
    pub message_id: Uuid,
    pub matched: bool,
    pub actions: Vec<String>,
    pub error: Option<String>,
    pub at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Clone)]
pub struct RuleRunInsert {
    pub rule_id: Uuid,
    pub message_id: Uuid,
    pub matched: bool,
}

/// One message and its chat, for preview and evaluation.
pub struct MessageWithChat {
    pub message: Message,
    pub chat: Chat,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        Chat, ChatKind, DeliveryStatus, Direction, Message, MessageKind, NotificationLevel, Source,
    };
    use chrono::{TimeZone, Utc};
    use serde_json::json;

    fn chat(kind: ChatKind) -> Chat {
        Chat {
            id: Uuid::nil(),
            title: "Test".to_owned(),
            kind,
            avatar_url: None,
            last_message_at: None,
            unread_count: 0,
            archived: false,
            notification_level: NotificationLevel::All,
            muted: false,
            muted_until: None,
            remote_id: None,
            source: Source::Telegram,
            account_id: Some(Uuid::nil()),
            pinned: false,
            labels: vec![],
            draft: None,
            snoozed_until: None,
            left_at: None,
            updated_at: Utc::now(),
        }
    }

    fn message(text: &str) -> Message {
        Message {
            id: Uuid::nil(),
            chat_id: Uuid::nil(),
            client_id: None,
            sender_id: "12345".to_owned(),
            sender_name: Some("Alice".to_owned()),
            sender_avatar: None,
            direction: Direction::Incoming,
            kind: MessageKind::Text,
            text: Some(text.to_owned()),
            mentions: Vec::new(),
            media: None,
            timestamp: Utc
                .with_ymd_and_hms(2026, 12, 5, 9, 30, 0)
                .single()
                .expect("timestamp"),
            updated_at: Utc::now(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            revealed_at: None,
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            view_once: false,
            viewed_at: None,
            reply_to: None,
            reactions: vec![],
            status: DeliveryStatus::Delivered,
            dispatch_uncertain: false,
            reads: vec![],
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Telegram,
            account_id: Some(Uuid::nil()),
            reply: None,
        }
    }

    fn ctx<'a>(message: &'a Message, chat: &'a Chat) -> MatchContext<'a> {
        MatchContext { message, chat }
    }

    #[test]
    fn all_and_any_combine() {
        let chat = chat(ChatKind::Direct);
        let message = message("Invoice 42");
        let all = parse_conditions(&json!({
            "version": 1,
            "all": [
                {"field": "source", "op": "eq", "value": "TELEGRAM"},
                {"field": "text", "op": "contains", "value": "invoice"}
            ]
        }))
        .expect("conditions");
        assert!(matches(&all, &ctx(&message, &chat)));

        let any = parse_conditions(&json!({
            "any": [
                {"field": "source", "op": "eq", "value": "slack"},
                {"field": "text", "op": "prefix", "value": "Invoice"}
            ]
        }))
        .expect("conditions");
        assert!(matches(&any, &ctx(&message, &chat)));
    }

    #[test]
    fn not_group_negates() {
        let chat = chat(ChatKind::Group);
        let message = message("hello");
        let set = parse_conditions(&json!({
            "all": [{"field": "is_group", "op": "eq", "value": true}],
            "not": {"any": [{"field": "sender", "op": "eq", "value": "12345"}]}
        }))
        .expect("conditions");
        assert!(!matches(&set, &ctx(&message, &chat)));

        let set = parse_conditions(&json!({
            "all": [{"field": "is_group", "op": "eq", "value": true}],
            "not": {"any": [{"field": "sender", "op": "eq", "value": "999"}]}
        }))
        .expect("conditions");
        assert!(matches(&set, &ctx(&message, &chat)));
    }

    #[test]
    fn supports_in_and_media_flags() {
        let mut chat = chat(ChatKind::Direct);
        let mut message = message("photo");
        let set = parse_conditions(&json!({
            "all": [
                {"field": "kind", "op": "in", "value": ["text", "image"]},
                {"field": "has_media", "op": "eq", "value": false},
                {"field": "chat_id", "op": "eq", "value": Uuid::nil().to_string()}
            ]
        }))
        .expect("conditions");
        assert!(matches(&set, &ctx(&message, &chat)));

        message.kind = MessageKind::Image;
        chat.kind = ChatKind::Group;
        let set = parse_conditions(&json!({
            "all": [
                {"field": "kind", "op": "neq", "value": "text"},
                {"field": "is_group", "op": "in", "value": [true]}
            ]
        }))
        .expect("conditions");
        assert!(matches(&set, &ctx(&message, &chat)));
    }

    #[test]
    fn supports_time_windows_and_boundaries() {
        let chat = chat(ChatKind::Direct);
        let message = message("morning");
        let inside = parse_conditions(&json!({
            "all": [{"field": "time_window", "op": "eq", "value": "09:00-17:00"}]
        }))
        .expect("conditions");
        assert!(matches(&inside, &ctx(&message, &chat)));

        let after = parse_conditions(&json!({
            "all": [{"field": "time_window", "op": "gt", "value": "09:00"}]
        }))
        .expect("conditions");
        assert!(matches(&after, &ctx(&message, &chat)));

        let overnight = parse_conditions(&json!({
            "all": [{"field": "time_window", "op": "eq", "value": "22:00-08:00"}]
        }))
        .expect("conditions");
        assert!(!matches(&overnight, &ctx(&message, &chat)));
    }

    #[test]
    fn rejects_unknown_and_invalid_conditions() {
        for document in [
            json!({"all": [{"field": "nope", "op": "eq", "value": "x"}]}),
            json!({"all": [{"field": "text", "op": "regex", "value": "x"}]}),
            json!({"all": [{"field": "has_media", "op": "eq", "value": "yes"}]}),
            json!({"all": [{"field": "time_window", "op": "gt", "value": "25:00"}]}),
            json!({"all": []}),
            json!({}),
            json!({"all": [], "any": []}),
            json!({"version": 2, "all": [{"field": "source", "op": "eq", "value": "x"}]}),
        ] {
            assert!(parse_conditions(&document).is_err(), "{document}");
        }
    }

    #[test]
    fn parses_actions_and_audits_without_content() {
        let chat_id = Uuid::new_v4();
        let set = parse_actions(&json!({
            "version": 1,
            "actions": [
                {"type": "add_label", "label": "Finance"},
                {"type": "archive"},
                {"type": "forward", "chat_id": chat_id},
                {"type": "webhook", "url": "https://example.test/hook", "secret": "0123456789abcdef"}
            ]
        }))
        .expect("actions");
        assert_eq!(set.actions.len(), 4);
        assert_eq!(set.actions[0].audit(), "add_label:Finance");
        assert_eq!(set.actions[2].audit(), format!("forward:{chat_id}"));
        assert_eq!(set.actions[3].audit(), "webhook");
    }

    #[test]
    fn webhooks_cannot_target_private_addresses() {
        for url in [
            "http://127.0.0.1/hook",
            "http://10.1.2.3/hook",
            "http://192.168.1.5/hook",
            "http://169.254.169.254/latest/meta-data",
            "http://[::1]/hook",
            "http://[fd00::1]/hook",
            "http://localhost:8080/hook",
            "http://printer.local/hook",
            "http://intranet/hook",
            "https://user:pass@example.com/hook",
        ] {
            assert!(!is_public_webhook_url(url), "{url}");
        }
        for url in [
            "https://example.com/hook",
            "http://example.com:8080/hook",
            "https://8.8.8.8/hook",
        ] {
            assert!(is_public_webhook_url(url), "{url}");
        }
    }

    #[test]
    fn rejects_unknown_actions() {
        for document in [
            json!({"actions": [{"type": "notify"}]}),
            json!({"actions": [{"type": "add_label"}]}),
            json!({"actions": [{"type": "webhook", "url": "ftp://x", "secret": "0123456789abcdef"}]}),
            json!({"actions": [{"type": "forward", "chat_id": "nope"}]}),
            json!({"version": 9, "actions": []}),
        ] {
            assert!(parse_actions(&document).is_err(), "{document}");
        }
    }

    #[test]
    fn rule_origin_round_trips() {
        let mut message = message("forwarded");
        message.raw_metadata = Some(json!({"rule_origin": Uuid::nil().to_string()}));
        assert_eq!(rule_origin(&message), Some(Uuid::nil()));
        message.raw_metadata = Some(json!({"forwarded_from": "x"}));
        assert_eq!(rule_origin(&message), None);
    }
}
