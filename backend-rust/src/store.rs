use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

use chrono::{DateTime, Duration, Utc};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::media::{avatar_url_for, initials_for};
use crate::models::{
    Call, CallDir, CallLog, CallLogState, CallState, Channel, Chat, ChatCapabilities, ChatKind,
    Comment, ContactCard, LocationData, Media, MediaKind, Message, MessageKind, MessageStatus,
    Poll, PollOption, Post, PreviewKind, Reaction, Reel, ReplyPreview, Settings, Story, StoryItem,
    User,
};

pub const DEMO_PASSWORD: &str = "demo1234";
pub const DEFAULT_ACTOR_ID: &str = "usr_mira";
pub const ACCESS_TTL_MINUTES: i64 = 15;
pub const REFRESH_TTL_DAYS: i64 = 30;
pub const WS_TICKET_TTL_SECONDS: i64 = 60;
pub const TYPING_TTL_SECONDS: i64 = 5;

#[derive(Clone, Debug)]
pub struct UserRecord {
    pub id: String,
    pub name: String,
    pub handle: String,
    pub email: String,
    pub phone: Option<String>,
    pub color_key: u8,
    pub bio: String,
    pub followers: u32,
    pub following: u32,
    pub online: bool,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub password_hash: String,
}

impl UserRecord {
    pub fn initials(&self) -> String {
        initials_for(&self.name)
    }

    pub fn avatar_url(&self) -> String {
        avatar_url_for(&self.handle)
    }

    pub fn to_public(&self) -> User {
        User {
            id: self.id.clone(),
            name: self.name.clone(),
            handle: self.handle.clone(),
            initials: self.initials(),
            color_key: self.color_key,
            bio: self.bio.clone(),
            avatar_url: Some(self.avatar_url()),
            email: None,
            followers: self.followers,
            following: self.following,
            online: self.online,
            last_seen_at: self.last_seen_at,
        }
    }

    pub fn to_private(&self) -> User {
        let mut user = self.to_public();
        user.email = Some(self.email.clone());
        user
    }

    pub fn to_contact(&self) -> ContactCard {
        ContactCard {
            user_id: Some(self.id.clone()),
            name: self.name.clone(),
            handle: Some(self.handle.clone()),
            phone: self.phone.clone(),
            email: Some(self.email.clone()),
            initials: self.initials(),
            color_key: self.color_key,
            avatar_url: Some(self.avatar_url()),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokenKind {
    Access,
    Refresh,
}

#[derive(Clone, Debug)]
pub struct SessionRecord {
    pub user_id: String,
    pub kind: TokenKind,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

#[derive(Clone, Debug)]
pub struct IssuedTokens {
    pub access_token: String,
    pub refresh_token: String,
    pub access_expires_at: DateTime<Utc>,
    pub refresh_expires_at: DateTime<Utc>,
}

#[derive(Clone, Debug)]
pub struct WsTicketRecord {
    pub user_id: String,
    pub expires_at: DateTime<Utc>,
}

#[derive(Clone, Debug)]
pub struct PostRecord {
    pub id: String,
    pub author_id: String,
    pub caption: String,
    pub media_ids: Vec<String>,
    pub tags: Vec<String>,
    pub chat_id: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TargetKind {
    Post,
    Reel,
}

#[derive(Clone, Debug)]
pub struct CommentRecord {
    pub id: String,
    pub target_kind: TargetKind,
    pub target_id: String,
    pub author_id: String,
    pub body: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Debug)]
pub struct StoryItemRecord {
    pub id: String,
    pub user_id: String,
    pub media_id: String,
    pub caption: Option<String>,
    pub dur_ms: u64,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub reactions: Vec<ReactionRecord>,
}

impl StoryItemRecord {
    pub fn story_id(&self) -> String {
        format!("story_{}", self.user_id)
    }
}

#[derive(Clone, Debug)]
pub struct ReelRecord {
    pub id: String,
    pub creator_id: String,
    pub caption: String,
    pub media_id: String,
    pub audio: String,
    pub shares_count: u32,
    pub chat_id: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Debug)]
pub struct ChatRecord {
    pub id: String,
    pub kind: ChatKind,
    pub title: Option<String>,
    pub participant_ids: Vec<String>,
    pub avatar_color_key: u8,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub pinned_by: HashSet<String>,
    pub muted_by: HashSet<String>,
    pub archived_by: HashSet<String>,
    pub unread_by: HashSet<String>,
    pub capabilities: ChatCapabilities,
    pub disappearing_ttl_seconds: Option<u64>,
}

#[derive(Clone, Debug)]
pub struct ChannelRecord {
    pub id: String,
    pub name: String,
    pub topic: String,
    pub member_ids: Vec<String>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub pinned_by: HashSet<String>,
    pub saved_by: HashSet<String>,
    pub muted_by: HashSet<String>,
    pub capabilities: ChatCapabilities,
}

#[derive(Clone, Debug)]
pub struct ReactionRecord {
    pub emoji: String,
    pub user_ids: HashSet<String>,
}

#[derive(Clone, Debug)]
pub struct MessageRecord {
    pub id: String,
    pub chat_id: String,
    pub sender_id: String,
    pub client_id: String,
    pub kind: MessageKind,
    pub body: String,
    pub media_ids: Vec<String>,
    pub poll_id: Option<String>,
    pub reply_to_id: Option<String>,
    pub thread_root_id: Option<String>,
    pub mentions: Vec<String>,
    pub location_id: Option<String>,
    pub contact: Option<ContactCard>,
    pub story: Option<crate::models::StoryRef>,
    pub forwarded_from: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub reactions: Vec<ReactionRecord>,
    pub created_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
}

/// Builder for a new message; seeded fixtures set the extra fields directly.
#[derive(Clone, Debug)]
pub struct NewMessage {
    pub id: Option<String>,
    pub chat_id: String,
    pub sender_id: String,
    pub client_id: String,
    pub kind: MessageKind,
    pub body: String,
    pub media_ids: Vec<String>,
    pub poll_id: Option<String>,
    pub reply_to_id: Option<String>,
    pub thread_root_id: Option<String>,
    pub mentions: Vec<String>,
    pub location_id: Option<String>,
    pub contact: Option<ContactCard>,
    pub story: Option<crate::models::StoryRef>,
    pub forwarded_from: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

impl NewMessage {
    pub fn new(
        chat_id: &str,
        sender_id: &str,
        client_id: impl Into<String>,
        kind: MessageKind,
        body: impl Into<String>,
        created_at: DateTime<Utc>,
    ) -> Self {
        Self {
            id: None,
            chat_id: chat_id.to_string(),
            sender_id: sender_id.to_string(),
            client_id: client_id.into(),
            kind,
            body: body.into(),
            media_ids: Vec::new(),
            poll_id: None,
            reply_to_id: None,
            thread_root_id: None,
            mentions: Vec::new(),
            location_id: None,
            contact: None,
            story: None,
            forwarded_from: None,
            expires_at: None,
            created_at,
        }
    }

    pub fn id(mut self, id: &str) -> Self {
        self.id = Some(id.to_string());
        self
    }

    pub fn media(mut self, ids: &[&str]) -> Self {
        self.media_ids = ids.iter().map(|id| (*id).to_string()).collect();
        self
    }

    pub fn poll(mut self, poll_id: &str) -> Self {
        self.poll_id = Some(poll_id.to_string());
        self
    }

    pub fn reply_to(mut self, message_id: &str) -> Self {
        self.reply_to_id = Some(message_id.to_string());
        self
    }

    pub fn thread_root(mut self, message_id: &str) -> Self {
        self.thread_root_id = Some(message_id.to_string());
        self
    }

    pub fn location(mut self, location_id: &str) -> Self {
        self.location_id = Some(location_id.to_string());
        self
    }

    pub fn contact(mut self, contact: ContactCard) -> Self {
        self.contact = Some(contact);
        self
    }

    pub fn story(mut self, story: crate::models::StoryRef) -> Self {
        self.story = Some(story);
        self
    }

    pub fn expires_at(mut self, expires_at: Option<DateTime<Utc>>) -> Self {
        self.expires_at = expires_at;
        self
    }
}

#[derive(Clone, Debug)]
pub struct PollOptionRecord {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug)]
pub struct PollRecord {
    pub id: String,
    pub chat_id: Option<String>,
    pub message_id: Option<String>,
    pub created_by: String,
    pub question: String,
    pub options: Vec<PollOptionRecord>,
    pub multiple: bool,
    pub votes: HashMap<String, HashSet<String>>,
    pub created_at: DateTime<Utc>,
    pub closes_at: Option<DateTime<Utc>>,
    pub closed: bool,
}

#[derive(Clone, Debug)]
pub struct LocationRecord {
    pub id: String,
    pub chat_id: String,
    pub message_id: String,
    pub owner_id: String,
    pub data: LocationData,
}

#[derive(Clone, Debug)]
pub struct CallRecord {
    pub id: String,
    pub chat_id: String,
    pub caller_id: String,
    pub peer_id: String,
    pub dir: CallDir,
    pub state: CallState,
    pub started_at: DateTime<Utc>,
    pub dur_sec: u32,
    pub invitees: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct CallLogRecord {
    pub id: String,
    pub owner_id: String,
    pub chat_id: String,
    pub user_id: String,
    pub dir: CallDir,
    pub state: CallLogState,
    pub started_at: DateTime<Utc>,
    pub dur_sec: u32,
}

#[derive(Clone, Debug)]
pub struct StoredUpload {
    pub bytes: Vec<u8>,
    pub content_type: String,
    pub thumb_bytes: Vec<u8>,
    pub thumb_content_type: String,
}

/// In-memory showcase store. Everything mutates behind one `RwLock` in
/// `AppState`; data resets to the seed fixtures whenever the process restarts.
pub struct Store {
    pub(crate) users: Vec<UserRecord>,
    pub(crate) following: HashMap<String, HashSet<String>>,
    pub(crate) sessions: HashMap<String, SessionRecord>,
    pub(crate) ws_tickets: HashMap<String, WsTicketRecord>,
    pub(crate) posts: Vec<PostRecord>,
    pub(crate) post_likes: HashMap<String, HashSet<String>>,
    pub(crate) post_saves: HashMap<String, HashSet<String>>,
    pub(crate) post_shares: HashMap<String, u32>,
    pub(crate) comments: Vec<CommentRecord>,
    pub(crate) stories: Vec<StoryItemRecord>,
    pub(crate) story_views: HashMap<String, HashSet<String>>,
    pub(crate) reels: Vec<ReelRecord>,
    pub(crate) reel_likes: HashMap<String, HashSet<String>>,
    pub(crate) reel_saves: HashMap<String, HashSet<String>>,
    pub(crate) media: HashMap<String, Media>,
    pub(crate) uploads: HashMap<String, StoredUpload>,
    pub(crate) chats: Vec<ChatRecord>,
    pub(crate) channels: Vec<ChannelRecord>,
    pub(crate) messages: HashMap<String, Vec<MessageRecord>>,
    pub(crate) hidden_messages: HashMap<String, HashSet<String>>,
    pub(crate) message_pins: HashSet<String>,
    pub(crate) message_saves: HashMap<String, HashSet<String>>,
    pub(crate) reads: HashMap<String, HashMap<String, DateTime<Utc>>>,
    pub(crate) polls: HashMap<String, PollRecord>,
    pub(crate) locations: HashMap<String, LocationRecord>,
    pub(crate) settings: HashMap<String, Settings>,
    pub(crate) calls: HashMap<String, CallRecord>,
    pub(crate) call_logs: Vec<CallLogRecord>,
}

pub fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", Uuid::new_v4().simple())
}

/// Deterministic demo password hash. Intentionally simple for a showcase; it
/// is NOT production password storage.
pub fn hash_password(password: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"orbit-showcase-demo-v1:");
    hasher.update(password.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

impl Store {
    pub fn empty() -> Self {
        Self {
            users: Vec::new(),
            following: HashMap::new(),
            sessions: HashMap::new(),
            ws_tickets: HashMap::new(),
            posts: Vec::new(),
            post_likes: HashMap::new(),
            post_saves: HashMap::new(),
            post_shares: HashMap::new(),
            comments: Vec::new(),
            stories: Vec::new(),
            story_views: HashMap::new(),
            reels: Vec::new(),
            reel_likes: HashMap::new(),
            reel_saves: HashMap::new(),
            media: HashMap::new(),
            uploads: HashMap::new(),
            chats: Vec::new(),
            channels: Vec::new(),
            messages: HashMap::new(),
            hidden_messages: HashMap::new(),
            message_pins: HashSet::new(),
            message_saves: HashMap::new(),
            reads: HashMap::new(),
            polls: HashMap::new(),
            locations: HashMap::new(),
            settings: HashMap::new(),
            calls: HashMap::new(),
            call_logs: Vec::new(),
        }
    }

    // -----------------------------------------------------------------------
    // Users & sessions
    // -----------------------------------------------------------------------

    pub fn user_record(&self, id: &str) -> Option<&UserRecord> {
        self.users.iter().find(|user| user.id == id)
    }

    pub fn user_record_mut(&mut self, id: &str) -> Option<&mut UserRecord> {
        self.users.iter_mut().find(|user| user.id == id)
    }

    /// Matches handle, email, phone, or id (case-insensitive for handle/email).
    pub fn find_user_by_identity(&self, identifier: &str) -> Option<&UserRecord> {
        let needle = identifier
            .trim()
            .trim_start_matches('@')
            .to_ascii_lowercase();
        if needle.is_empty() {
            return None;
        }
        self.users.iter().find(|user| {
            user.handle.to_ascii_lowercase() == needle
                || user.email.to_ascii_lowercase() == needle
                || user.id.to_ascii_lowercase() == needle
                || user
                    .phone
                    .as_deref()
                    .is_some_and(|phone| phone.eq_ignore_ascii_case(needle.as_str()))
        })
    }

    pub fn public_user(&self, id: &str) -> Option<User> {
        self.user_record(id).map(UserRecord::to_public)
    }

    pub fn public_users(&self) -> Vec<User> {
        self.users.iter().map(UserRecord::to_public).collect()
    }

    #[allow(dead_code)]
    pub(crate) fn user_or_placeholder(&self, id: &str) -> User {
        self.public_user(id).unwrap_or_else(|| User {
            id: id.to_string(),
            name: "Unknown user".to_string(),
            handle: "unknown".to_string(),
            initials: "?".to_string(),
            color_key: 1,
            bio: String::new(),
            avatar_url: Some(format!("/api/v1/media/avatar/{id}.svg")),
            email: None,
            followers: 0,
            following: 0,
            online: false,
            last_seen_at: None,
        })
    }

    pub fn issue_tokens(&mut self, user_id: &str, now: DateTime<Utc>) -> IssuedTokens {
        self.sessions.retain(|_, session| session.expires_at > now);
        let access_token = format!("orb_at_{}", Uuid::new_v4().simple());
        let refresh_token = format!("orb_rt_{}", Uuid::new_v4().simple());
        let access_expires_at = now + Duration::minutes(ACCESS_TTL_MINUTES);
        let refresh_expires_at = now + Duration::days(REFRESH_TTL_DAYS);
        self.sessions.insert(
            access_token.clone(),
            SessionRecord {
                user_id: user_id.to_string(),
                kind: TokenKind::Access,
                created_at: now,
                expires_at: access_expires_at,
            },
        );
        self.sessions.insert(
            refresh_token.clone(),
            SessionRecord {
                user_id: user_id.to_string(),
                kind: TokenKind::Refresh,
                created_at: now,
                expires_at: refresh_expires_at,
            },
        );
        IssuedTokens {
            access_token,
            refresh_token,
            access_expires_at,
            refresh_expires_at,
        }
    }

    pub fn resolve_access_session(
        &self,
        token: &str,
        now: DateTime<Utc>,
    ) -> Option<(User, DateTime<Utc>)> {
        let session = self.sessions.get(token)?;
        if session.kind != TokenKind::Access || session.expires_at <= now {
            return None;
        }
        let user = self.user_record(&session.user_id)?.to_private();
        Some((user, session.expires_at))
    }

    pub fn resolve_access(&self, token: &str, now: DateTime<Utc>) -> Option<User> {
        self.resolve_access_session(token, now)
            .map(|(user, _)| user)
    }

    /// Validates and consumes a refresh token (rotation), returning the user id.
    pub fn consume_refresh(&mut self, token: &str, now: DateTime<Utc>) -> Option<String> {
        let session = self.sessions.get(token)?;
        if session.kind != TokenKind::Refresh || session.expires_at <= now {
            self.sessions.remove(token);
            return None;
        }
        let user_id = session.user_id.clone();
        self.sessions.remove(token);
        Some(user_id)
    }

    pub fn revoke_token(&mut self, token: &str) -> bool {
        self.sessions.remove(token).is_some()
    }

    pub fn issue_ws_ticket(
        &mut self,
        user_id: &str,
        now: DateTime<Utc>,
    ) -> (String, DateTime<Utc>) {
        self.ws_tickets.retain(|_, ticket| ticket.expires_at > now);
        let ticket = format!("wst_{}", Uuid::new_v4().simple());
        let expires_at = now + Duration::seconds(WS_TICKET_TTL_SECONDS);
        self.ws_tickets.insert(
            ticket.clone(),
            WsTicketRecord {
                user_id: user_id.to_string(),
                expires_at,
            },
        );
        (ticket, expires_at)
    }

    /// Single-use, short-lived WebSocket ticket.
    pub fn consume_ws_ticket(&mut self, ticket: &str, now: DateTime<Utc>) -> Option<String> {
        let record = self.ws_tickets.remove(ticket)?;
        if record.expires_at <= now {
            return None;
        }
        Some(record.user_id)
    }

    pub fn settings_for(&self, user_id: &str) -> Settings {
        self.settings.get(user_id).cloned().unwrap_or_default()
    }

    pub fn approx_size_bytes(&self) -> u64 {
        let messages: usize = self.messages.values().map(Vec::len).sum();
        let uploads: usize = self
            .uploads
            .values()
            .map(|upload| upload.bytes.len() + upload.thumb_bytes.len())
            .sum();
        (self.users.len() * 320
            + self.posts.len() * 512
            + self.comments.len() * 180
            + self.stories.len() * 420
            + self.reels.len() * 640
            + (self.chats.len() + self.channels.len()) * 768
            + messages * 260
            + self.media.len() * 240
            + self.polls.len() * 420
            + uploads) as u64
    }

    // -----------------------------------------------------------------------
    // Media
    // -----------------------------------------------------------------------

    pub fn media(&self, id: &str) -> Option<&Media> {
        self.media.get(id)
    }

    pub(crate) fn media_or_placeholder(&self, id: &str) -> Media {
        self.media.get(id).cloned().unwrap_or_else(|| Media {
            id: id.to_string(),
            kind: MediaKind::Image,
            url: format!("/api/v1/media/{id}"),
            poster: None,
            width: 800,
            height: 1000,
            dur_ms: None,
            alt: "Media preview".to_string(),
            file_name: None,
            mime_type: None,
            size_bytes: None,
            waveform: None,
        })
    }

    // -----------------------------------------------------------------------
    // Conversations (chats + channels share one message model)
    // -----------------------------------------------------------------------

    pub fn chat(&self, id: &str) -> Option<&ChatRecord> {
        self.chats.iter().find(|chat| chat.id == id)
    }

    pub fn chat_mut(&mut self, id: &str) -> Option<&mut ChatRecord> {
        self.chats.iter_mut().find(|chat| chat.id == id)
    }

    pub fn channel(&self, id: &str) -> Option<&ChannelRecord> {
        self.channels.iter().find(|channel| channel.id == id)
    }

    pub fn channel_mut(&mut self, id: &str) -> Option<&mut ChannelRecord> {
        self.channels.iter_mut().find(|channel| channel.id == id)
    }

    pub fn conversation_exists(&self, id: &str) -> bool {
        self.chat(id).is_some() || self.channel(id).is_some()
    }

    pub fn conversation_participants(&self, id: &str) -> Option<&[String]> {
        if let Some(chat) = self.chat(id) {
            Some(chat.participant_ids.as_slice())
        } else {
            self.channel(id)
                .map(|channel| channel.member_ids.as_slice())
        }
    }

    pub fn is_conversation_member(&self, id: &str, user_id: &str) -> bool {
        self.conversation_participants(id)
            .is_some_and(|members| members.iter().any(|member| member == user_id))
    }

    pub fn conversation_capabilities(&self, id: &str) -> Option<ChatCapabilities> {
        if let Some(chat) = self.chat(id) {
            Some(chat.capabilities.clone())
        } else {
            self.channel(id).map(|channel| channel.capabilities.clone())
        }
    }

    pub fn disappearing_ttl(&self, conversation_id: &str) -> Option<u64> {
        self.chat(conversation_id)
            .and_then(|chat| chat.disappearing_ttl_seconds)
    }

    // -----------------------------------------------------------------------
    // Polls & locations
    // -----------------------------------------------------------------------

    pub fn poll_view(&self, poll: &PollRecord, actor_id: &str, now: DateTime<Utc>) -> Poll {
        let closed = poll.closed || poll.closes_at.is_some_and(|at| at <= now);
        let mut my_votes = Vec::new();
        let options = poll
            .options
            .iter()
            .map(|option| {
                let voters = poll.votes.get(&option.id);
                if !actor_id.is_empty() && voters.is_some_and(|set| set.contains(actor_id)) {
                    my_votes.push(option.id.clone());
                }
                PollOption {
                    id: option.id.clone(),
                    label: option.label.clone(),
                    votes: voters.map(|set| set.len() as u32).unwrap_or(0),
                }
            })
            .collect();
        Poll {
            id: poll.id.clone(),
            question: poll.question.clone(),
            options,
            multiple: poll.multiple,
            my_votes,
            closes_at: poll.closes_at,
            closed,
        }
    }

    /// Returns the live-aware location view: expired live shares are reported
    /// as `active=false` without requiring a write lock.
    pub fn location_view(&self, id: &str, now: DateTime<Utc>) -> Option<LocationData> {
        let record = self.locations.get(id)?;
        let mut data = record.data.clone();
        if data.live && data.active && data.expires_at.is_some_and(|at| at <= now) {
            data.active = false;
        }
        Some(data)
    }

    // -----------------------------------------------------------------------
    // Messages
    // -----------------------------------------------------------------------

    pub fn is_hidden_for(&self, message_id: &str, user_id: &str) -> bool {
        self.hidden_messages
            .get(message_id)
            .is_some_and(|set| set.contains(user_id))
    }

    pub fn find_message(&self, message_id: &str) -> Option<&MessageRecord> {
        self.messages
            .values()
            .flatten()
            .find(|message| message.id == message_id)
    }

    pub fn find_message_mut(&mut self, message_id: &str) -> Option<&mut MessageRecord> {
        self.messages
            .values_mut()
            .flatten()
            .find(|message| message.id == message_id)
    }

    pub fn find_message_in_chat<'a>(
        &'a self,
        chat_id: &str,
        message_id: &str,
    ) -> Option<&'a MessageRecord> {
        self.messages
            .get(chat_id)?
            .iter()
            .find(|message| message.id == message_id)
    }

    pub fn find_message_by_client_id(
        &self,
        chat_id: &str,
        sender_id: &str,
        client_id: &str,
    ) -> Option<&MessageRecord> {
        self.messages
            .get(chat_id)?
            .iter()
            .find(|message| message.sender_id == sender_id && message.client_id == client_id)
    }

    fn read_at(&self, chat_id: &str, user_id: &str) -> Option<DateTime<Utc>> {
        self.reads
            .get(chat_id)
            .and_then(|by_user| by_user.get(user_id))
            .copied()
    }

    fn message_status(&self, message: &MessageRecord, actor_id: &str) -> MessageStatus {
        if actor_id.is_empty() || message.sender_id != actor_id {
            return MessageStatus::Read;
        }
        let members = self
            .conversation_participants(&message.chat_id)
            .unwrap_or(&[]);
        let others = members.iter().filter(|id| id.as_str() != message.sender_id);
        let mut total = 0usize;
        let mut read_count = 0usize;
        for other in others {
            total += 1;
            if self
                .read_at(&message.chat_id, other)
                .is_some_and(|at| at >= message.created_at)
            {
                read_count += 1;
            }
        }
        if total == 0 || read_count == total {
            MessageStatus::Read
        } else if read_count > 0 {
            MessageStatus::Delivered
        } else {
            MessageStatus::Sent
        }
    }

    pub fn reply_preview(&self, message_id: &str) -> Option<ReplyPreview> {
        let message = self.find_message(message_id)?;
        let body = match message.kind {
            MessageKind::Deleted => "Message deleted".to_string(),
            MessageKind::Poll => {
                if message.body.trim().is_empty() {
                    "Poll".to_string()
                } else {
                    message.body.clone()
                }
            }
            MessageKind::Voice => "Voice note".to_string(),
            MessageKind::Image => "Photo".to_string(),
            MessageKind::Album => "Album".to_string(),
            MessageKind::Reel => "Reel".to_string(),
            MessageKind::Video => "Video".to_string(),
            MessageKind::Location => "Location".to_string(),
            MessageKind::Contact => "Contact".to_string(),
            MessageKind::File => "Document".to_string(),
            MessageKind::StoryReply => "Story reply".to_string(),
            MessageKind::Text => message.body.clone(),
        };
        Some(ReplyPreview {
            id: message.id.clone(),
            author_id: message.sender_id.clone(),
            body,
            kind: message.kind,
        })
    }

    fn reaction_views(reactions: &[ReactionRecord], actor_id: &str) -> Vec<Reaction> {
        reactions
            .iter()
            .filter(|reaction| !reaction.user_ids.is_empty())
            .map(|reaction| {
                let mut user_ids: Vec<String> = reaction.user_ids.iter().cloned().collect();
                user_ids.sort();
                Reaction {
                    emoji: reaction.emoji.clone(),
                    me: !actor_id.is_empty() && reaction.user_ids.contains(actor_id),
                    user_ids,
                }
            })
            .collect()
    }

    pub fn message_view(
        &self,
        message: &MessageRecord,
        actor_id: &str,
        now: DateTime<Utc>,
    ) -> Message {
        let expired =
            message.kind != MessageKind::Deleted && message.expires_at.is_some_and(|at| at <= now);
        let kind = if expired {
            MessageKind::Deleted
        } else {
            message.kind
        };
        let body = if expired {
            "Message expired".to_string()
        } else {
            message.body.clone()
        };
        let media = if expired || message.media_ids.is_empty() {
            None
        } else {
            Some(
                message
                    .media_ids
                    .iter()
                    .map(|id| self.media_or_placeholder(id))
                    .collect(),
            )
        };
        let poll = if expired {
            None
        } else {
            message
                .poll_id
                .as_deref()
                .and_then(|id| self.polls.get(id))
                .map(|poll| self.poll_view(poll, actor_id, now))
        };
        let reactions = if expired {
            Vec::new()
        } else {
            Self::reaction_views(&message.reactions, actor_id)
        };
        let reply_to = if expired {
            None
        } else {
            message
                .reply_to_id
                .as_deref()
                .and_then(|id| self.reply_preview(id))
        };
        let (reply_count, last_reply_at) = if message.thread_root_id.is_none() && !expired {
            let mut count = 0u32;
            let mut last: Option<DateTime<Utc>> = None;
            if let Some(messages) = self.messages.get(&message.chat_id) {
                for reply in messages {
                    if reply.thread_root_id.as_deref() == Some(message.id.as_str())
                        && !self.is_hidden_for(&reply.id, actor_id)
                    {
                        count += 1;
                        last =
                            Some(last.map_or(reply.created_at, |prev| prev.max(reply.created_at)));
                    }
                }
            }
            (count, last)
        } else {
            (0, None)
        };
        let location = if expired {
            None
        } else {
            message
                .location_id
                .as_deref()
                .and_then(|id| self.location_view(id, now))
        };
        let saved = !actor_id.is_empty()
            && self
                .message_saves
                .get(actor_id)
                .is_some_and(|set| set.contains(&message.id));
        Message {
            id: message.id.clone(),
            client_id: message.client_id.clone(),
            chat_id: message.chat_id.clone(),
            author_id: message.sender_id.clone(),
            body,
            kind,
            reply_to,
            media,
            poll,
            reactions,
            status: self.message_status(message, actor_id),
            edited_at: if expired { None } else { message.edited_at },
            sent_at: message.created_at,
            thread_root_id: if expired {
                None
            } else {
                message.thread_root_id.clone()
            },
            reply_count,
            last_reply_at,
            mentions: if expired {
                Vec::new()
            } else {
                message.mentions.clone()
            },
            location,
            contact: if expired {
                None
            } else {
                message.contact.clone()
            },
            story: if expired { None } else { message.story.clone() },
            pinned: !expired && self.message_pins.contains(&message.id),
            saved: !expired && saved,
            forwarded_from: if expired {
                None
            } else {
                message.forwarded_from.clone()
            },
            expires_at: message.expires_at,
        }
    }

    /// Appends a message, bumps the conversation timestamp and marks it read
    /// for its sender.
    #[allow(clippy::too_many_arguments)]
    pub fn push_message_legacy(
        &mut self,
        chat_id: &str,
        sender_id: &str,
        client_id: String,
        kind: MessageKind,
        body: String,
        media_ids: Vec<String>,
        poll_id: Option<String>,
        reply_to_id: Option<String>,
        created_at: DateTime<Utc>,
        id: Option<String>,
    ) -> Option<MessageRecord> {
        let mut msg = NewMessage::new(chat_id, sender_id, client_id, kind, body, created_at);
        msg.id = id;
        msg.media_ids = media_ids;
        msg.poll_id = poll_id;
        msg.reply_to_id = reply_to_id;
        self.push_message(msg)
    }

    pub fn push_message(&mut self, msg: NewMessage) -> Option<MessageRecord> {
        if !self.conversation_exists(&msg.chat_id) {
            return None;
        }
        let id = msg.id.unwrap_or_else(|| new_id("msg"));
        let record = MessageRecord {
            id,
            chat_id: msg.chat_id.clone(),
            sender_id: msg.sender_id.clone(),
            client_id: msg.client_id,
            kind: msg.kind,
            body: msg.body,
            media_ids: msg.media_ids,
            poll_id: msg.poll_id,
            reply_to_id: msg.reply_to_id,
            thread_root_id: msg.thread_root_id,
            mentions: msg.mentions,
            location_id: msg.location_id,
            contact: msg.contact,
            story: msg.story,
            forwarded_from: msg.forwarded_from,
            expires_at: msg.expires_at,
            reactions: Vec::new(),
            created_at: msg.created_at,
            edited_at: None,
        };
        self.messages
            .entry(msg.chat_id.clone())
            .or_default()
            .push(record.clone());
        if let Some(chat) = self.chat_mut(&msg.chat_id) {
            chat.updated_at = chat.updated_at.max(msg.created_at);
            chat.unread_by.remove(&msg.sender_id);
        } else if let Some(channel) = self.channel_mut(&msg.chat_id) {
            channel.updated_at = channel.updated_at.max(msg.created_at);
        }
        let reads = self.reads.entry(msg.chat_id).or_default();
        let entry = reads.entry(msg.sender_id).or_insert(msg.created_at);
        if msg.created_at > *entry {
            *entry = msg.created_at;
        }
        Some(record)
    }

    /// Extracts `@handle` mentions from a message body and resolves them to
    /// unique user ids in first-seen order.
    pub fn extract_mentions(&self, body: &str) -> Vec<String> {
        let mut seen = HashSet::new();
        let mut mentions = Vec::new();
        for raw in body.split_whitespace() {
            let token = raw.trim_start_matches(|ch: char| "([{\"'".contains(ch));
            let Some(rest) = token.strip_prefix('@') else {
                continue;
            };
            let handle: String = rest
                .chars()
                .take_while(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | '-'))
                .collect();
            if handle.is_empty() {
                continue;
            }
            if let Some(user) = self
                .users
                .iter()
                .find(|user| user.handle.eq_ignore_ascii_case(&handle))
            {
                if seen.insert(user.id.clone()) {
                    mentions.push(user.id.clone());
                }
            }
        }
        mentions
    }

    // -----------------------------------------------------------------------
    // Chat / channel views
    // -----------------------------------------------------------------------

    pub fn last_visible_message(&self, chat_id: &str, actor_id: &str) -> Option<&MessageRecord> {
        self.messages
            .get(chat_id)?
            .iter()
            .rev()
            .find(|message| !self.is_hidden_for(&message.id, actor_id))
    }

    pub fn preview_for(&self, message: &MessageRecord, actor_id: &str) -> (String, PreviewKind) {
        let (mut preview, kind) = match message.kind {
            MessageKind::Deleted => ("Message deleted".to_string(), PreviewKind::Text),
            MessageKind::Poll => {
                let text = if message.body.trim().is_empty() {
                    "Poll".to_string()
                } else {
                    message.body.clone()
                };
                (text, PreviewKind::Poll)
            }
            MessageKind::Voice => {
                let label = message
                    .media_ids
                    .first()
                    .and_then(|id| self.media.get(id))
                    .and_then(|media| media.dur_ms)
                    .map(|dur| {
                        let secs = dur / 1000;
                        format!("Voice note, {}:{:02}", secs / 60, secs % 60)
                    })
                    .unwrap_or_else(|| "Voice note".to_string());
                (label, PreviewKind::Voice)
            }
            MessageKind::Image => ("Photo".to_string(), PreviewKind::Media),
            MessageKind::Album => ("Photos".to_string(), PreviewKind::Media),
            MessageKind::Reel => ("Reel".to_string(), PreviewKind::Media),
            MessageKind::Video => ("Video".to_string(), PreviewKind::Media),
            MessageKind::Location => {
                let label = message
                    .contact
                    .as_ref()
                    .map(|_| "Location".to_string())
                    .unwrap_or_else(|| "Location".to_string());
                (label, PreviewKind::Text)
            }
            MessageKind::Contact => {
                let name = message
                    .contact
                    .as_ref()
                    .map(|contact| contact.name.clone())
                    .unwrap_or_else(|| "Contact".to_string());
                (format!("Contact: {name}"), PreviewKind::Text)
            }
            MessageKind::File => {
                let name = message
                    .media_ids
                    .first()
                    .and_then(|id| self.media.get(id))
                    .and_then(|media| media.file_name.clone())
                    .unwrap_or_else(|| "Document".to_string());
                (name, PreviewKind::Text)
            }
            MessageKind::StoryReply => ("Story reply".to_string(), PreviewKind::Text),
            MessageKind::Text => (message.body.clone(), PreviewKind::Text),
        };
        if message.sender_id == actor_id && !preview.is_empty() {
            preview = format!("You: {preview}");
        }
        (preview, kind)
    }

    pub fn unread_count(&self, chat_id: &str, actor_id: &str) -> u32 {
        if let Some(channel) = self.channel(chat_id) {
            if !channel.member_ids.iter().any(|id| id == actor_id) {
                return 0;
            }
        }
        let read_at = self.read_at(chat_id, actor_id);
        let actual = self
            .messages
            .get(chat_id)
            .map(|messages| {
                messages
                    .iter()
                    .filter(|message| message.sender_id != actor_id)
                    .filter(|message| !self.is_hidden_for(&message.id, actor_id))
                    .filter(|message| match read_at {
                        Some(ts) => message.created_at > ts,
                        None => true,
                    })
                    .count() as u32
            })
            .unwrap_or(0);
        let marked_unread = self
            .chat(chat_id)
            .is_some_and(|chat| chat.unread_by.contains(actor_id));
        if marked_unread {
            actual.max(1)
        } else {
            actual
        }
    }

    pub fn unread_mention_count(&self, channel_id: &str, actor_id: &str) -> u32 {
        let read_at = self.read_at(channel_id, actor_id);
        self.messages
            .get(channel_id)
            .map(|messages| {
                messages
                    .iter()
                    .filter(|message| message.sender_id != actor_id)
                    .filter(|message| !self.is_hidden_for(&message.id, actor_id))
                    .filter(|message| match read_at {
                        Some(ts) => message.created_at > ts,
                        None => true,
                    })
                    .filter(|message| message.mentions.iter().any(|id| id == actor_id))
                    .count() as u32
            })
            .unwrap_or(0)
    }

    pub fn chat_summary(&self, chat: &ChatRecord, actor_id: &str, _now: DateTime<Utc>) -> Chat {
        let other = if chat.kind == ChatKind::Dm {
            chat.participant_ids
                .iter()
                .find(|id| id.as_str() != actor_id)
                .and_then(|id| self.user_record(id))
        } else {
            None
        };
        let (title, avatar) = match other {
            Some(user) => (Some(user.name.clone()), Some(user.avatar_url())),
            None => (
                Some(
                    chat.title
                        .clone()
                        .unwrap_or_else(|| "Conversation".to_string()),
                ),
                Some(format!("/api/v1/media/avatar/{}.svg", chat.id)),
            ),
        };
        let last = self.last_visible_message(&chat.id, actor_id);
        let (preview, preview_kind) = last
            .map(|message| self.preview_for(message, actor_id))
            .unwrap_or_else(|| (String::new(), PreviewKind::Text));
        Chat {
            id: chat.id.clone(),
            kind: chat.kind,
            title,
            members: chat.participant_ids.clone(),
            avatar,
            pinned: chat.pinned_by.contains(actor_id),
            muted: chat.muted_by.contains(actor_id),
            unread: self.unread_count(&chat.id, actor_id),
            last_message_at: chat.updated_at,
            preview,
            preview_kind,
            capabilities: chat.capabilities.clone(),
            disappearing_ttl_seconds: chat.disappearing_ttl_seconds,
        }
    }

    pub fn channel_view(&self, channel: &ChannelRecord, actor_id: &str) -> Channel {
        let last = self.last_visible_message(&channel.id, actor_id);
        let (preview, preview_kind) = last
            .map(|message| self.preview_for(message, actor_id))
            .unwrap_or_else(|| (String::new(), PreviewKind::Text));
        let joined = channel.member_ids.iter().any(|id| id == actor_id);
        Channel {
            id: channel.id.clone(),
            name: channel.name.clone(),
            topic: channel.topic.clone(),
            members: channel.member_ids.clone(),
            member_count: channel.member_ids.len() as u32,
            joined,
            unread: if joined {
                self.unread_count(&channel.id, actor_id)
            } else {
                0
            },
            mentions: if joined {
                self.unread_mention_count(&channel.id, actor_id)
            } else {
                0
            },
            pinned: channel.pinned_by.contains(actor_id),
            saved: channel.saved_by.contains(actor_id),
            muted: channel.muted_by.contains(actor_id),
            last_message_at: channel.updated_at,
            preview,
            preview_kind,
            capabilities: channel.capabilities.clone(),
        }
    }

    // -----------------------------------------------------------------------
    // Feed / story / reel views
    // -----------------------------------------------------------------------

    fn comments_count(&self, kind: TargetKind, target_id: &str) -> u32 {
        self.comments
            .iter()
            .filter(|comment| comment.target_kind == kind && comment.target_id == target_id)
            .count() as u32
    }

    pub fn post_view(&self, post: &PostRecord, actor_id: &str) -> Post {
        let likes = self.post_likes.get(&post.id);
        let saves = self.post_saves.get(&post.id);
        Post {
            id: post.id.clone(),
            author_id: post.author_id.clone(),
            media: post
                .media_ids
                .iter()
                .map(|id| self.media_or_placeholder(id))
                .collect(),
            caption: post.caption.clone(),
            likes: likes.map(|set| set.len() as u32).unwrap_or(0),
            liked: likes.is_some_and(|set| set.contains(actor_id)),
            comments: self.comments_count(TargetKind::Post, &post.id),
            saved: saves.is_some_and(|set| set.contains(actor_id)),
            created_at: post.created_at,
            chat_id: post.chat_id.clone(),
        }
    }

    pub fn comment_view(&self, comment: &CommentRecord) -> Comment {
        let (post_id, reel_id) = match comment.target_kind {
            TargetKind::Post => (Some(comment.target_id.clone()), None),
            TargetKind::Reel => (None, Some(comment.target_id.clone())),
        };
        Comment {
            id: comment.id.clone(),
            author_id: comment.author_id.clone(),
            body: comment.body.clone(),
            created_at: comment.created_at,
            post_id,
            reel_id,
        }
    }

    pub fn reel_view(&self, reel: &ReelRecord, actor_id: &str) -> Reel {
        let media = self.media_or_placeholder(&reel.media_id);
        let likes = self.reel_likes.get(&reel.id);
        let saves = self.reel_saves.get(&reel.id);
        let poster = media.poster.clone().unwrap_or_else(|| media.url.clone());
        Reel {
            id: reel.id.clone(),
            author_id: reel.creator_id.clone(),
            src: media.url.clone(),
            poster,
            caption: reel.caption.clone(),
            audio: reel.audio.clone(),
            likes: likes.map(|set| set.len() as u32).unwrap_or(0),
            liked: likes.is_some_and(|set| set.contains(actor_id)),
            comments: self.comments_count(TargetKind::Reel, &reel.id),
            shares: reel.shares_count,
            saved: saves.is_some_and(|set| set.contains(actor_id)),
            dur_ms: media.dur_ms.unwrap_or(15_000),
            chat_id: reel.chat_id.clone(),
        }
    }

    pub fn story_groups(&self, actor_id: &str, now: DateTime<Utc>) -> Vec<Story> {
        let mut groups: Vec<(Story, DateTime<Utc>, bool)> = Vec::new();
        for user in &self.users {
            let mut items: Vec<&StoryItemRecord> = self
                .stories
                .iter()
                .filter(|story| story.user_id == user.id && story.expires_at > now)
                .collect();
            if items.is_empty() {
                continue;
            }
            items.sort_by_key(|item| item.created_at);
            let latest_at = items.last().map(|item| item.created_at).unwrap_or(now);
            let view_items: Vec<StoryItem> = items
                .iter()
                .map(|item| {
                    let media = self.media_or_placeholder(&item.media_id);
                    let seen = item.user_id == actor_id
                        || self
                            .story_views
                            .get(&item.id)
                            .is_some_and(|set| set.contains(actor_id));
                    let kind = match media.kind {
                        MediaKind::Video => MediaKind::Video,
                        _ => MediaKind::Image,
                    };
                    let reactions = Self::reaction_views(&item.reactions, actor_id);
                    StoryItem {
                        id: item.id.clone(),
                        kind,
                        src: media.url.clone(),
                        poster: media.poster.clone(),
                        dur_ms: item.dur_ms,
                        caption: item.caption.clone(),
                        seen,
                        reactions,
                    }
                })
                .collect();
            let all_seen = view_items.iter().all(|item| item.seen);
            groups.push((
                Story {
                    id: format!("story_{}", user.id),
                    user_id: user.id.clone(),
                    items: view_items,
                },
                latest_at,
                all_seen,
            ));
        }
        groups.sort_by(|(a, a_time, a_seen), (b, b_time, b_seen)| {
            let a_own = a.user_id == actor_id;
            let b_own = b.user_id == actor_id;
            b_own
                .cmp(&a_own)
                .then_with(|| a_seen.cmp(b_seen))
                .then_with(|| b_time.cmp(a_time))
                .then_with(|| a.user_id.cmp(&b.user_id))
        });
        groups.into_iter().map(|(story, _, _)| story).collect()
    }

    // -----------------------------------------------------------------------
    // Calls
    // -----------------------------------------------------------------------

    pub fn call_view(&self, call: &CallRecord) -> Call {
        Call {
            id: call.id.clone(),
            chat_id: call.chat_id.clone(),
            peer_id: call.peer_id.clone(),
            dir: call.dir,
            state: call.state,
            started_at: call.started_at,
            dur_sec: call.dur_sec,
            invitees: call.invitees.clone(),
        }
    }

    pub fn call_log_view(&self, log: &CallLogRecord) -> CallLog {
        CallLog {
            id: log.id.clone(),
            chat_id: log.chat_id.clone(),
            user_id: log.user_id.clone(),
            dir: log.dir,
            state: log.state,
            started_at: log.started_at,
            dur_sec: log.dur_sec,
        }
    }
}
