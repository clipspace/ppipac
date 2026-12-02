//! Domain types shared by the API, storage, and WebSocket layers.
//!
//! These mirror `packages/contracts/openapi.yaml`. Timestamps are RFC 3339
//! strings on the wire and Unix milliseconds in SQLite.

#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Incoming,
    Outgoing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MessageKind {
    Text,
    Image,
    Video,
    Audio,
    Document,
    Sticker,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryStatus {
    Pending,
    Sent,
    Delivered,
    Read,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaRef {
    pub id: Uuid,
    pub kind: MessageKind,
    pub mime_type: String,
    pub file_name: Option<String>,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub thumbnail_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Reaction {
    pub emoji: String,
    pub sender_id: Uuid,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    pub id: Uuid,
    pub chat_id: Uuid,
    pub sender_id: Uuid,
    pub direction: Direction,
    pub kind: MessageKind,
    pub text: Option<String>,
    pub media: Option<MediaRef>,
    pub timestamp: String,
    pub edited_at: Option<String>,
    pub deleted_at: Option<String>,
    pub deleted_reason: Option<String>,
    pub view_once: bool,
    pub viewed_at: Option<String>,
    pub reply_to: Option<Uuid>,
    pub reactions: Vec<Reaction>,
    pub status: DeliveryStatus,
    pub raw_metadata: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chat {
    pub id: Uuid,
    pub title: String,
    pub kind: String,
    pub avatar_url: Option<String>,
    pub last_message_at: Option<String>,
    pub unread_count: u32,
    pub archived: bool,
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: Uuid,
    pub username: String,
    pub storage_mode: String,
    pub created_at: String,
}
