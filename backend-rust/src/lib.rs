//! Orbit showcase backend (`orbit-server`) — a standalone, in-memory
//! Rust + Axum implementation of the Orbit REST/realtime contract.
//!
//! Module map:
//! - `state` / `store` — `RwLock<Store>` + broadcast/replay event bus
//! - `fixtures` — seeded showcase data (users, chats, channels, media, …)
//! - `error` / `config` / `cache` — error envelope, env config, ETag/caching
//! - `auth` / `users` / `settings` — demo auth, contacts, QR, preferences
//! - `chats` / `messages` / `threads` / `typing` / `channels` — conversations
//! - `feed` / `stories` / `reels` / `polls` / `media` / `location` / `calls`
//! - `search` / `ws` / `routes` — search, realtime, route table + layers

pub mod auth;
pub mod cache;
pub mod calls;
pub mod channels;
pub mod chats;
pub mod config;
pub mod error;
pub mod feed;
pub mod fixtures;
pub mod handlers;
pub mod location;
pub mod media;
pub mod messages;
pub mod models;
pub mod polls;
pub mod reels;
pub mod routes;
pub mod search;
pub mod settings;
pub mod state;
pub mod store;
pub mod stories;
pub mod threads;
pub mod typing;
pub mod users;
pub mod ws;

pub use routes::build_router;
