//! `GET /api/v1/search?q=&types=people,chats,channels,posts,reels,messages&limit=`
//!
//! Returns matching sections: public people, the caller's chats, public
//! channels, posts, reels and messages from conversations the caller belongs
//! to. Each section is capped at `limit` (default 10, max 100) to keep
//! responses small on slow links.

use axum::{
    extract::{Query, State},
    Json,
};
use chrono::Utc;

use crate::auth::Actor;
use crate::error::ApiError;
use crate::models::{
    normalize_limit, MessageKind, SearchQuery, SearchResponse, DEFAULT_PAGE_LIMIT,
};
use crate::state::AppState;
use crate::store::{PostRecord, ReelRecord, Store};

const DEFAULT_TYPES: [&str; 6] = ["people", "chats", "channels", "posts", "reels", "messages"];

pub async fn search(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, ApiError> {
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let q = query
        .q
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_lowercase();
    let selected: std::collections::HashSet<String> = match query.types.as_deref() {
        Some(types) => types
            .split(',')
            .map(|value| value.trim().to_lowercase())
            .filter(|value| !value.is_empty())
            .collect(),
        None => DEFAULT_TYPES.into_iter().map(str::to_string).collect(),
    };
    let wants = |kind: &str| selected.is_empty() || selected.contains(kind);

    if q.is_empty() {
        return Ok(Json(SearchResponse {
            people: Vec::new(),
            chats: Vec::new(),
            posts: Vec::new(),
            reels: Vec::new(),
            messages: Vec::new(),
            channels: Vec::new(),
        }));
    }

    let store = state.store.read().expect("store lock poisoned");
    let now = Utc::now();

    let people = if wants("people") {
        store
            .users
            .iter()
            .filter(|user| {
                user.name.to_lowercase().contains(&q)
                    || user.handle.to_lowercase().contains(&q)
                    || user.bio.to_lowercase().contains(&q)
            })
            .take(limit)
            .map(|user| user.to_public())
            .collect()
    } else {
        Vec::new()
    };

    let chats = if wants("chats") {
        let mut chats: Vec<_> = store
            .chats
            .iter()
            .filter(|chat| {
                chat.participant_ids.iter().any(|id| id == &actor.id)
                    && !chat.archived_by.contains(&actor.id)
            })
            .map(|chat| store.chat_summary(chat, &actor.id, now))
            .filter(|chat| {
                chat.title
                    .as_deref()
                    .is_some_and(|title| title.to_lowercase().contains(&q))
                    || chat.preview.to_lowercase().contains(&q)
                    || chat.members.iter().any(|member_id| {
                        store.user_record(member_id).is_some_and(|user| {
                            user.name.to_lowercase().contains(&q)
                                || user.handle.to_lowercase().contains(&q)
                        })
                    })
            })
            .collect();
        chats.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| b.last_message_at.cmp(&a.last_message_at))
                .then_with(|| a.id.cmp(&b.id))
        });
        chats.truncate(limit);
        chats
    } else {
        Vec::new()
    };

    let channels = if wants("channels") {
        let mut channels: Vec<_> = store
            .channels
            .iter()
            .filter(|channel| {
                channel.name.to_lowercase().contains(&q)
                    || channel.topic.to_lowercase().contains(&q)
            })
            .map(|channel| store.channel_view(channel, &actor.id))
            .collect();
        channels.sort_by(|a, b| {
            b.joined
                .cmp(&a.joined)
                .then_with(|| b.last_message_at.cmp(&a.last_message_at))
                .then_with(|| a.id.cmp(&b.id))
        });
        channels.truncate(limit);
        channels
    } else {
        Vec::new()
    };

    let posts = if wants("posts") {
        let mut posts: Vec<&PostRecord> = store
            .posts
            .iter()
            .filter(|post| post_matches(&store, post, &q))
            .collect();
        posts.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        posts
            .into_iter()
            .take(limit)
            .map(|post| store.post_view(post, &actor.id))
            .collect()
    } else {
        Vec::new()
    };

    let reels = if wants("reels") {
        let mut reels: Vec<&ReelRecord> = store
            .reels
            .iter()
            .filter(|reel| reel_matches(&store, reel, &q))
            .collect();
        reels.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        reels
            .into_iter()
            .take(limit)
            .map(|reel| store.reel_view(reel, &actor.id))
            .collect()
    } else {
        Vec::new()
    };

    let messages = if wants("messages") {
        let mut found = Vec::new();
        for message in store.messages.values().flatten() {
            if !store.is_conversation_member(&message.chat_id, &actor.id)
                || store.is_hidden_for(&message.id, &actor.id)
                || matches!(message.kind, MessageKind::Deleted)
                || message.expires_at.is_some_and(|at| at <= now)
            {
                continue;
            }
            if message.body.to_lowercase().contains(&q)
                || message.poll_id.as_deref().is_some_and(|poll_id| {
                    store
                        .polls
                        .get(poll_id)
                        .is_some_and(|poll| poll.question.to_lowercase().contains(&q))
                })
            {
                found.push(message);
            }
        }
        found.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        found
            .into_iter()
            .take(limit)
            .map(|message| store.message_view(message, &actor.id, now))
            .collect()
    } else {
        Vec::new()
    };

    Ok(Json(SearchResponse {
        people,
        chats,
        posts,
        reels,
        messages,
        channels,
    }))
}

fn post_matches(store: &Store, post: &PostRecord, q: &str) -> bool {
    post.caption.to_lowercase().contains(q)
        || post.tags.iter().any(|tag| tag.to_lowercase().contains(q))
        || store.user_record(&post.author_id).is_some_and(|user| {
            user.name.to_lowercase().contains(q) || user.handle.to_lowercase().contains(q)
        })
        || post.media_ids.iter().any(|id| {
            store
                .media(id)
                .is_some_and(|media| media.alt.to_lowercase().contains(q))
        })
}

fn reel_matches(store: &Store, reel: &ReelRecord, q: &str) -> bool {
    reel.caption.to_lowercase().contains(q)
        || reel.audio.to_lowercase().contains(q)
        || store.user_record(&reel.creator_id).is_some_and(|user| {
            user.name.to_lowercase().contains(q) || user.handle.to_lowercase().contains(q)
        })
        || store
            .media(&reel.media_id)
            .is_some_and(|media| media.alt.to_lowercase().contains(q))
}
