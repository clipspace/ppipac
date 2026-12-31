use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{Duration, Utc};

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    normalize_limit, Comment, CommentsPage, CreateCommentRequest, CreatePostRequest,
    CreateReelRequest, CreateStoryRequest, FeedQuery, MediaKind, PageQuery, Post, PostLikeResponse,
    PostSaveResponse, PostShareResponse, PostsPage, Reel, ReelLikeResponse, ReelSaveResponse,
    ReelShareResponse, ReelsPage, SavedQuery, SearchQuery, SearchResponse, StoriesResponse, Story,
    StorySeenRequest, StorySeenResponse, DEFAULT_PAGE_LIMIT,
};
use crate::state::AppState;
use crate::store::{
    new_id, CommentRecord, PostRecord, ReelRecord, Store, StoryItemRecord, TargetKind,
};

fn non_empty_cursor(cursor: Option<&str>) -> Option<&str> {
    cursor.map(str::trim).filter(|value| !value.is_empty())
}

// ---------------------------------------------------------------------------
// Feed & posts
// ---------------------------------------------------------------------------

fn feed_page(
    store: &Store,
    actor_id: &str,
    tab: &str,
    query: FeedQuery,
) -> Result<PostsPage, ApiError> {
    if tab != "for_you" && tab != "following" {
        return Err(ApiError::validation("tab must be for_you or following"));
    }
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let following = store.following.get(actor_id);
    let mut posts: Vec<&PostRecord> = store
        .posts
        .iter()
        .filter(|post| {
            tab == "for_you"
                || post.author_id == actor_id
                || following.is_some_and(|set| set.contains(&post.author_id))
        })
        .collect();
    posts.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| a.id.cmp(&b.id))
    });

    let start = match non_empty_cursor(query.cursor.as_deref()) {
        Some(cursor) => posts
            .iter()
            .position(|post| post.id == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<Post> = posts
        .iter()
        .skip(start)
        .take(limit)
        .map(|post| store.post_view(post, actor_id))
        .collect();
    let has_more = start + page.len() < posts.len();
    let next_cursor = if has_more {
        page.last().map(|post| post.id.clone())
    } else {
        None
    };
    Ok(PostsPage {
        items: page,
        next_cursor,
    })
}

pub async fn get_feed(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<FeedQuery>,
) -> Result<Json<PostsPage>, ApiError> {
    let tab = query
        .tab
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("for_you")
        .to_string();
    let store = state.store.read().expect("store lock poisoned");
    Ok(Json(feed_page(&store, &actor.id, &tab, query)?))
}

pub async fn list_posts(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<PageQuery>,
) -> Result<Json<PostsPage>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    Ok(Json(feed_page(
        &store,
        &actor.id,
        "for_you",
        FeedQuery {
            tab: None,
            limit: query.limit,
            cursor: query.cursor,
        },
    )?))
}

pub async fn create_post(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<CreatePostRequest>,
) -> Result<(StatusCode, Json<Post>), ApiError> {
    let caption = request.caption.trim();
    if caption.chars().count() > 2200 {
        return Err(ApiError::validation(
            "caption must be 2200 characters or fewer",
        ));
    }
    if request.media_ids.is_empty() || request.media_ids.len() > 4 {
        return Err(ApiError::validation(
            "mediaIds must contain 1 to 4 media ids",
        ));
    }
    let mut store = state.store.write().expect("store lock poisoned");
    if let Some(missing) = request
        .media_ids
        .iter()
        .find(|id| !store.media.contains_key(*id))
    {
        return Err(ApiError::validation(format!("Unknown media id: {missing}")));
    }
    let record = PostRecord {
        id: new_id("post"),
        author_id: actor.id.clone(),
        caption: caption.to_string(),
        media_ids: request.media_ids,
        tags: Vec::new(),
        chat_id: None,
        created_at: Utc::now(),
    };
    store.posts.push(record.clone());
    let post = store.post_view(&record, &actor.id);
    Ok((StatusCode::CREATED, Json(post)))
}

pub async fn get_post(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Post>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    let post = store
        .posts
        .iter()
        .find(|post| post.id == id)
        .ok_or_else(|| ApiError::not_found("Post"))?;
    Ok(Json(store.post_view(post, &actor.id)))
}

pub async fn like_post(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<PostLikeResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    let exists = store.posts.iter().any(|post| post.id == id);
    if !exists {
        return Err(ApiError::not_found("Post"));
    }
    let likes = store.post_likes.entry(id.clone()).or_default();
    let liked = if likes.contains(&actor.id) {
        likes.remove(&actor.id);
        false
    } else {
        likes.insert(actor.id.clone());
        true
    };
    let likes_count = likes.len() as u32;
    let post = store
        .posts
        .iter()
        .find(|post| post.id == id)
        .map(|post| store.post_view(post, &actor.id))
        .ok_or_else(|| ApiError::not_found("Post"))?;
    Ok(Json(PostLikeResponse {
        post,
        liked,
        likes: likes_count,
    }))
}

pub async fn save_post(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<PostSaveResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    if !store.posts.iter().any(|post| post.id == id) {
        return Err(ApiError::not_found("Post"));
    }
    let saves = store.post_saves.entry(id.clone()).or_default();
    let saved = if saves.contains(&actor.id) {
        saves.remove(&actor.id);
        false
    } else {
        saves.insert(actor.id.clone());
        true
    };
    let post = store
        .posts
        .iter()
        .find(|post| post.id == id)
        .map(|post| store.post_view(post, &actor.id))
        .ok_or_else(|| ApiError::not_found("Post"))?;
    Ok(Json(PostSaveResponse { post, saved }))
}

// ---------------------------------------------------------------------------
// Comments (shared by posts and reels)
// ---------------------------------------------------------------------------

fn comment_page(
    store: &Store,
    kind: TargetKind,
    target_id: &str,
    query: PageQuery,
) -> Result<CommentsPage, ApiError> {
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let mut comments: Vec<&CommentRecord> = store
        .comments
        .iter()
        .filter(|comment| comment.target_kind == kind && comment.target_id == target_id)
        .collect();
    comments.sort_by(|a, b| {
        a.created_at
            .cmp(&b.created_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    let start = match non_empty_cursor(query.cursor.as_deref()) {
        Some(cursor) => comments
            .iter()
            .position(|comment| comment.id == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<Comment> = comments
        .iter()
        .skip(start)
        .take(limit)
        .map(|comment| store.comment_view(comment))
        .collect();
    let has_more = start + page.len() < comments.len();
    let next_cursor = if has_more {
        page.last().map(|comment| comment.id.clone())
    } else {
        None
    };
    Ok(CommentsPage {
        items: page,
        next_cursor,
    })
}

fn validate_comment_body(input: &str) -> Result<String, ApiError> {
    let body = input.trim();
    let count = body.chars().count();
    if count == 0 {
        return Err(ApiError::validation("Comment body must not be empty"));
    }
    if count > 500 {
        return Err(ApiError::validation(
            "Comment body must be 500 characters or fewer",
        ));
    }
    Ok(body.to_string())
}

fn add_comment(
    store: &mut Store,
    kind: TargetKind,
    target_id: &str,
    actor_id: &str,
    body: String,
) -> Comment {
    let record = CommentRecord {
        id: new_id("cmt"),
        target_kind: kind,
        target_id: target_id.to_string(),
        author_id: actor_id.to_string(),
        body,
        created_at: Utc::now(),
    };
    store.comments.push(record.clone());
    store.comment_view(&record)
}

pub async fn list_post_comments(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<PageQuery>,
) -> Result<Json<CommentsPage>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    if !store.posts.iter().any(|post| post.id == id) {
        return Err(ApiError::not_found("Post"));
    }
    Ok(Json(comment_page(&store, TargetKind::Post, &id, query)?))
}

pub async fn create_post_comment(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    ApiJson(request): ApiJson<CreateCommentRequest>,
) -> Result<(StatusCode, Json<Comment>), ApiError> {
    let body = validate_comment_body(&request.body)?;
    let mut store = state.store.write().expect("store lock poisoned");
    if !store.posts.iter().any(|post| post.id == id) {
        return Err(ApiError::not_found("Post"));
    }
    let comment = add_comment(&mut store, TargetKind::Post, &id, &actor.id, body);
    Ok((StatusCode::CREATED, Json(comment)))
}

// ---------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------

pub async fn list_stories(
    State(state): State<AppState>,
    Actor(actor): Actor,
) -> Json<StoriesResponse> {
    let store = state.store.read().expect("store lock poisoned");
    Json(StoriesResponse {
        items: store.story_groups(&actor.id, Utc::now()),
    })
}

pub async fn create_story(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<CreateStoryRequest>,
) -> Result<(StatusCode, Json<Story>), ApiError> {
    if request.items.is_empty() || request.items.len() > 10 {
        return Err(ApiError::validation(
            "items must contain 1 to 10 story items",
        ));
    }
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let mut records = Vec::with_capacity(request.items.len());
    for (index, item) in request.items.into_iter().enumerate() {
        let media = store
            .media(&item.media_id)
            .ok_or_else(|| ApiError::validation(format!("Unknown media id: {}", item.media_id)))?;
        if !matches!(media.kind, MediaKind::Image | MediaKind::Video) {
            return Err(ApiError::validation(
                "Story media must be an image or a video",
            ));
        }
        let caption = item
            .caption
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        if caption
            .as_deref()
            .is_some_and(|value| value.chars().count() > 280)
        {
            return Err(ApiError::validation(
                "caption must be 280 characters or fewer",
            ));
        }
        let dur_ms = item
            .dur_ms
            .or(media.dur_ms)
            .unwrap_or(if media.kind == MediaKind::Video {
                15_000
            } else {
                5_000
            });
        records.push(StoryItemRecord {
            id: new_id("story_item"),
            user_id: actor.id.clone(),
            media_id: item.media_id,
            caption,
            dur_ms,
            created_at: now + Duration::milliseconds(index as i64),
            expires_at: now + Duration::hours(24),
            reactions: Vec::new(),
        });
    }
    store.stories.extend(records);
    let story = store
        .story_groups(&actor.id, now)
        .into_iter()
        .find(|story| story.user_id == actor.id)
        .ok_or_else(|| ApiError::internal("Could not load created story"))?;
    Ok((StatusCode::CREATED, Json(story)))
}

pub async fn mark_story_seen(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(story_id): Path<String>,
    ApiJson(request): ApiJson<StorySeenRequest>,
) -> Result<Json<StorySeenResponse>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let item = store
        .stories
        .iter()
        .find(|item| item.id == request.item_id && item.expires_at > now)
        .ok_or_else(|| ApiError::not_found("Story item"))?;
    if story_id != item.story_id() && story_id != item.id {
        return Err(ApiError::not_found("Story item"));
    }
    let user_id = item.user_id.clone();
    let item_id = item.id.clone();
    store
        .story_views
        .entry(item_id.clone())
        .or_default()
        .insert(actor.id.clone());
    drop(store);

    state.publish(
        "story.seen",
        None,
        serde_json::json!({
            "storyId": story_id,
            "itemId": item_id,
            "userId": actor.id,
            "ownerId": user_id,
            "seen": true,
        }),
    );
    Ok(Json(StorySeenResponse {
        story_id,
        item_id,
        seen: true,
    }))
}

// ---------------------------------------------------------------------------
// Reels
// ---------------------------------------------------------------------------

fn reels_page(store: &Store, actor_id: &str, query: PageQuery) -> Result<ReelsPage, ApiError> {
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let mut reels: Vec<&ReelRecord> = store.reels.iter().collect();
    reels.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    let start = match non_empty_cursor(query.cursor.as_deref()) {
        Some(cursor) => reels
            .iter()
            .position(|reel| reel.id == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<Reel> = reels
        .iter()
        .skip(start)
        .take(limit)
        .map(|reel| store.reel_view(reel, actor_id))
        .collect();
    let has_more = start + page.len() < reels.len();
    let next_cursor = if has_more {
        page.last().map(|reel| reel.id.clone())
    } else {
        None
    };
    Ok(ReelsPage {
        items: page,
        next_cursor,
    })
}

pub async fn list_reels(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<PageQuery>,
) -> Result<Json<ReelsPage>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    Ok(Json(reels_page(&store, &actor.id, query)?))
}

pub async fn get_reel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Reel>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    let reel = store
        .reels
        .iter()
        .find(|reel| reel.id == id)
        .ok_or_else(|| ApiError::not_found("Reel"))?;
    Ok(Json(store.reel_view(reel, &actor.id)))
}

pub async fn create_reel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<CreateReelRequest>,
) -> Result<(StatusCode, Json<Reel>), ApiError> {
    let caption = request.caption.trim();
    if caption.chars().count() > 2200 {
        return Err(ApiError::validation(
            "caption must be 2200 characters or fewer",
        ));
    }
    let audio = request
        .audio
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("Original audio")
        .to_string();
    if audio.chars().count() > 120 {
        return Err(ApiError::validation(
            "audio must be 120 characters or fewer",
        ));
    }
    let mut store = state.store.write().expect("store lock poisoned");
    let media = store
        .media(&request.media_id)
        .ok_or_else(|| ApiError::validation(format!("Unknown media id: {}", request.media_id)))?;
    if media.kind != MediaKind::Video {
        return Err(ApiError::validation("Reel media must be a video"));
    }
    let record = ReelRecord {
        id: new_id("reel"),
        creator_id: actor.id.clone(),
        caption: caption.to_string(),
        media_id: request.media_id,
        audio,
        shares_count: 0,
        chat_id: None,
        created_at: Utc::now(),
    };
    store.reels.push(record.clone());
    let reel = store.reel_view(&record, &actor.id);
    Ok((StatusCode::CREATED, Json(reel)))
}

pub async fn like_reel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<ReelLikeResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    if !store.reels.iter().any(|reel| reel.id == id) {
        return Err(ApiError::not_found("Reel"));
    }
    let likes = store.reel_likes.entry(id.clone()).or_default();
    let liked = if likes.contains(&actor.id) {
        likes.remove(&actor.id);
        false
    } else {
        likes.insert(actor.id.clone());
        true
    };
    let likes_count = likes.len() as u32;
    let reel = store
        .reels
        .iter()
        .find(|reel| reel.id == id)
        .map(|reel| store.reel_view(reel, &actor.id))
        .ok_or_else(|| ApiError::not_found("Reel"))?;
    Ok(Json(ReelLikeResponse {
        reel,
        liked,
        likes: likes_count,
    }))
}

pub async fn save_reel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<ReelSaveResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    if !store.reels.iter().any(|reel| reel.id == id) {
        return Err(ApiError::not_found("Reel"));
    }
    let saves = store.reel_saves.entry(id.clone()).or_default();
    let saved = if saves.contains(&actor.id) {
        saves.remove(&actor.id);
        false
    } else {
        saves.insert(actor.id.clone());
        true
    };
    let reel = store
        .reels
        .iter()
        .find(|reel| reel.id == id)
        .map(|reel| store.reel_view(reel, &actor.id))
        .ok_or_else(|| ApiError::not_found("Reel"))?;
    Ok(Json(ReelSaveResponse { reel, saved }))
}

pub async fn list_reel_comments(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<PageQuery>,
) -> Result<Json<CommentsPage>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    if !store.reels.iter().any(|reel| reel.id == id) {
        return Err(ApiError::not_found("Reel"));
    }
    Ok(Json(comment_page(&store, TargetKind::Reel, &id, query)?))
}

pub async fn create_reel_comment(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    ApiJson(request): ApiJson<CreateCommentRequest>,
) -> Result<(StatusCode, Json<Comment>), ApiError> {
    let body = validate_comment_body(&request.body)?;
    let mut store = state.store.write().expect("store lock poisoned");
    if !store.reels.iter().any(|reel| reel.id == id) {
        return Err(ApiError::not_found("Reel"));
    }
    let comment = add_comment(&mut store, TargetKind::Reel, &id, &actor.id, body);
    Ok((StatusCode::CREATED, Json(comment)))
}

// ---------------------------------------------------------------------------
// Saved
// ---------------------------------------------------------------------------

pub async fn list_saved(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<SavedQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let saved_type = query
        .saved_type
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("posts");
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let store = state.store.read().expect("store lock poisoned");

    match saved_type {
        "posts" => {
            let mut posts: Vec<&PostRecord> = store
                .posts
                .iter()
                .filter(|post| {
                    store
                        .post_saves
                        .get(&post.id)
                        .is_some_and(|users| users.contains(&actor.id))
                })
                .collect();
            posts.sort_by(|a, b| {
                b.created_at
                    .cmp(&a.created_at)
                    .then_with(|| a.id.cmp(&b.id))
            });
            let start = match non_empty_cursor(query.cursor.as_deref()) {
                Some(cursor) => posts
                    .iter()
                    .position(|post| post.id == cursor)
                    .map(|index| index + 1)
                    .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
                None => 0,
            };
            let page: Vec<Post> = posts
                .iter()
                .skip(start)
                .take(limit)
                .map(|post| store.post_view(post, &actor.id))
                .collect();
            let has_more = start + page.len() < posts.len();
            let next_cursor = if has_more {
                page.last().map(|post| post.id.clone())
            } else {
                None
            };
            let value = serde_json::to_value(PostsPage {
                items: page,
                next_cursor,
            })
            .map_err(|error| {
                ApiError::internal(format!("Could not serialize response: {error}"))
            })?;
            Ok(Json(value))
        }
        "reels" => {
            let mut reels: Vec<&ReelRecord> = store
                .reels
                .iter()
                .filter(|reel| {
                    store
                        .reel_saves
                        .get(&reel.id)
                        .is_some_and(|users| users.contains(&actor.id))
                })
                .collect();
            reels.sort_by(|a, b| {
                b.created_at
                    .cmp(&a.created_at)
                    .then_with(|| a.id.cmp(&b.id))
            });
            let start = match non_empty_cursor(query.cursor.as_deref()) {
                Some(cursor) => reels
                    .iter()
                    .position(|reel| reel.id == cursor)
                    .map(|index| index + 1)
                    .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
                None => 0,
            };
            let page: Vec<Reel> = reels
                .iter()
                .skip(start)
                .take(limit)
                .map(|reel| store.reel_view(reel, &actor.id))
                .collect();
            let has_more = start + page.len() < reels.len();
            let next_cursor = if has_more {
                page.last().map(|reel| reel.id.clone())
            } else {
                None
            };
            let value = serde_json::to_value(ReelsPage {
                items: page,
                next_cursor,
            })
            .map_err(|error| {
                ApiError::internal(format!("Could not serialize response: {error}"))
            })?;
            Ok(Json(value))
        }
        _ => Err(ApiError::validation("type must be posts or reels")),
    }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

pub async fn search(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, ApiError> {
    let limit = normalize_limit(query.limit, 10)?;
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
        None => ["people", "chats", "posts", "reels"]
            .into_iter()
            .map(str::to_string)
            .collect(),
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

    let posts = if wants("posts") {
        let mut posts: Vec<&PostRecord> = store
            .posts
            .iter()
            .filter(|post| {
                post.caption.to_lowercase().contains(&q)
                    || post.tags.iter().any(|tag| tag.to_lowercase().contains(&q))
                    || store.user_record(&post.author_id).is_some_and(|user| {
                        user.name.to_lowercase().contains(&q)
                            || user.handle.to_lowercase().contains(&q)
                    })
                    || post.media_ids.iter().any(|id| {
                        store
                            .media(id)
                            .is_some_and(|media| media.alt.to_lowercase().contains(&q))
                    })
            })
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
            .filter(|reel| {
                reel.caption.to_lowercase().contains(&q)
                    || reel.audio.to_lowercase().contains(&q)
                    || store.user_record(&reel.creator_id).is_some_and(|user| {
                        user.name.to_lowercase().contains(&q)
                            || user.handle.to_lowercase().contains(&q)
                    })
                    || store
                        .media(&reel.media_id)
                        .is_some_and(|media| media.alt.to_lowercase().contains(&q))
            })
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

    Ok(Json(SearchResponse {
        people,
        chats,
        posts,
        reels,
        messages: Vec::new(),
        channels: Vec::new(),
    }))
}

// ---------------------------------------------------------------------------
// Share (share-sheet URL + server-side share counter; no external network)
// ---------------------------------------------------------------------------

/// `POST /api/v1/posts/{id}/share` — increments the post share counter and
/// returns the canonical showcase URL to paste into a share sheet.
pub async fn share_post(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<PostShareResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    if !store.posts.iter().any(|post| post.id == id) {
        return Err(ApiError::not_found("Post"));
    }
    let shares = {
        let entry = store.post_shares.entry(id.clone()).or_insert(0);
        *entry = entry.saturating_add(1);
        *entry
    };
    let post = store
        .posts
        .iter()
        .find(|post| post.id == id)
        .map(|post| store.post_view(post, &actor.id))
        .ok_or_else(|| ApiError::not_found("Post"))?;
    Ok(Json(PostShareResponse {
        post,
        shares,
        url: format!("/post/{id}"),
    }))
}

/// `POST /api/v1/reels/{id}/share`
pub async fn share_reel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<ReelShareResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    let shares = {
        let reel = store
            .reels
            .iter_mut()
            .find(|reel| reel.id == id)
            .ok_or_else(|| ApiError::not_found("Reel"))?;
        reel.shares_count = reel.shares_count.saturating_add(1);
        reel.shares_count
    };
    let reel = store
        .reels
        .iter()
        .find(|reel| reel.id == id)
        .map(|reel| store.reel_view(reel, &actor.id))
        .ok_or_else(|| ApiError::not_found("Reel"))?;
    Ok(Json(ReelShareResponse {
        reel,
        shares,
        url: format!("/reels/{id}"),
    }))
}
