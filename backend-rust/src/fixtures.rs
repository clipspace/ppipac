use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};

use crate::media::waveform_for;
use crate::models::{
    CallDir, CallLogState, ChatCapabilities, ChatKind, ContactCard, LocationData, Media, MediaKind,
    MessageKind, Settings,
};
use crate::store::{
    hash_password, CallLogRecord, ChannelRecord, ChatRecord, CommentRecord, LocationRecord,
    MessageRecord, NewMessage, PollOptionRecord, PollRecord, PostRecord, ReactionRecord,
    ReelRecord, Store, StoryItemRecord, TargetKind, UserRecord, DEMO_PASSWORD,
};

fn ts(now: DateTime<Utc>, minutes_ago: i64) -> DateTime<Utc> {
    now - Duration::minutes(minutes_ago)
}

fn id_set(ids: &[&str]) -> HashSet<String> {
    ids.iter().map(|id| (*id).to_string()).collect()
}

impl Store {
    /// Builds a fresh in-memory store with the complete Orbit showcase fixtures.
    pub fn seeded() -> Self {
        let now = Utc::now();
        let mut store = Store::empty();
        seed_users(&mut store);
        seed_media(&mut store);
        seed_posts(&mut store, now);
        seed_stories(&mut store, now);
        seed_reels(&mut store, now);
        seed_chats(&mut store, now);
        seed_channels(&mut store, now);
        seed_calls(&mut store, now);
        store
    }
}

fn seed_users(store: &mut Store) {
    let password_hash = hash_password(DEMO_PASSWORD);
    #[allow(clippy::type_complexity)]
    let seed: [(&str, &str, &str, &str, &str, u8, &str, u32, u32, bool, i64); 8] = [
        (
            "usr_mira",
            "Mira Nováková",
            "mira",
            "mira@orbit.demo",
            "+420 777 100 101",
            3,
            "Designing calm interfaces, collecting small adventures.",
            1284,
            312,
            true,
            2,
        ),
        (
            "usr_tomas",
            "Tomáš Dvořák",
            "tomas",
            "tomas@orbit.demo",
            "+420 777 100 102",
            1,
            "Frontend engineer. Coffee, typography and very long walks.",
            842,
            405,
            true,
            1,
        ),
        (
            "usr_anna",
            "Anna Procházková",
            "anna",
            "anna@orbit.demo",
            "+420 777 100 103",
            5,
            "Bookseller, baker of questionable sourdough, weekend hiker.",
            2110,
            512,
            true,
            4,
        ),
        (
            "usr_david",
            "David Král",
            "david",
            "david@orbit.demo",
            "+420 777 100 104",
            2,
            "Sound designer & cyclist. Field recordings from quiet roads.",
            918,
            230,
            false,
            40,
        ),
        (
            "usr_petra",
            "Petra Horáková",
            "petra",
            "petra@orbit.demo",
            "+420 777 100 105",
            4,
            "Photographer chasing good light around Brno.",
            3402,
            289,
            false,
            180,
        ),
        (
            "usr_lukas",
            "Lukáš Beneš",
            "lukas",
            "lukas@orbit.demo",
            "+420 777 100 106",
            6,
            "Writer, plant parent, library regular.",
            604,
            341,
            true,
            5,
        ),
        (
            "usr_ema",
            "Ema Veselá",
            "ema",
            "ema@orbit.demo",
            "+420 777 100 107",
            5,
            "Ceramicist & food lover. Clay under my nails, something on the stove.",
            1430,
            355,
            true,
            3,
        ),
        (
            "usr_ondrej",
            "Ondřej Marek",
            "ondrej",
            "ondrej@orbit.demo",
            "+420 777 100 108",
            2,
            "Product designer who sketches on every receipt.",
            418,
            190,
            false,
            120,
        ),
    ];

    for (
        id,
        name,
        handle,
        email,
        phone,
        color_key,
        bio,
        followers,
        following,
        online,
        seen_minutes,
    ) in seed
    {
        store.users.push(UserRecord {
            id: id.to_string(),
            name: name.to_string(),
            handle: handle.to_string(),
            email: email.to_string(),
            phone: Some(phone.to_string()),
            color_key,
            bio: bio.to_string(),
            followers,
            following,
            online,
            last_seen_at: Some(ts(Utc::now(), seen_minutes)),
            password_hash: password_hash.clone(),
        });
        store.settings.insert(id.to_string(), Settings::default());
    }

    let follows: [(&str, &[&str]); 8] = [
        ("usr_mira", &["usr_tomas", "usr_anna", "usr_petra"]),
        ("usr_tomas", &["usr_mira", "usr_anna", "usr_david"]),
        ("usr_anna", &["usr_mira", "usr_tomas", "usr_petra"]),
        ("usr_david", &["usr_mira", "usr_tomas"]),
        ("usr_petra", &["usr_mira", "usr_anna", "usr_david"]),
        ("usr_lukas", &["usr_tomas", "usr_david"]),
        ("usr_ema", &["usr_mira", "usr_anna", "usr_petra"]),
        ("usr_ondrej", &["usr_mira"]),
    ];
    for (actor, targets) in follows {
        store.following.insert(actor.to_string(), id_set(targets));
    }
}

#[allow(clippy::too_many_arguments)]
fn add_media(
    store: &mut Store,
    id: &str,
    kind: MediaKind,
    width: u32,
    height: u32,
    dur_ms: Option<u64>,
    alt: &str,
) {
    let url = format!("/api/v1/media/{id}");
    let poster = match kind {
        MediaKind::Video => Some(format!("{url}/thumb")),
        _ => None,
    };
    let (mime_type, file_name) = match kind {
        MediaKind::Image => ("image/svg+xml", None),
        MediaKind::Video => ("video/mp4", Some(format!("{id}.mp4"))),
        MediaKind::Audio => ("audio/mp4", Some(format!("{id}.m4a"))),
        MediaKind::File => ("application/octet-stream", Some(format!("{id}.bin"))),
    };
    let waveform = match kind {
        MediaKind::Audio => Some(waveform_for(id)),
        _ => None,
    };
    store.media.insert(
        id.to_string(),
        Media {
            id: id.to_string(),
            kind,
            url,
            poster,
            width,
            height,
            dur_ms,
            alt: alt.to_string(),
            file_name,
            mime_type: Some(mime_type.to_string()),
            size_bytes: None,
            waveform,
        },
    );
}

fn seed_media(store: &mut Store) {
    // Feed post visuals.
    add_media(
        store,
        "media_post_1a",
        MediaKind::Image,
        800,
        1000,
        None,
        "New arrivals on the bookshop table",
    );
    add_media(
        store,
        "media_post_1b",
        MediaKind::Image,
        800,
        1000,
        None,
        "Stack of hardbacks with a bookmark",
    );
    add_media(
        store,
        "media_post_2",
        MediaKind::Image,
        800,
        1000,
        None,
        "Blue hour over the town square",
    );
    add_media(
        store,
        "media_post_3",
        MediaKind::Image,
        800,
        800,
        None,
        "Minimal desk with coffee and a lamp",
    );
    add_media(
        store,
        "media_post_4",
        MediaKind::Image,
        800,
        1000,
        None,
        "Cyclist on a misty morning trail",
    );
    add_media(
        store,
        "media_post_5",
        MediaKind::Image,
        800,
        1000,
        None,
        "Lemon pasta on a ceramic plate",
    );
    add_media(
        store,
        "media_post_6",
        MediaKind::Image,
        800,
        1000,
        None,
        "Blue-glazed ceramic cups fresh from the kiln",
    );

    // Story visuals (vertical 9:16).
    add_media(
        store,
        "media_story_mira_1",
        MediaKind::Image,
        720,
        1280,
        None,
        "Studio morning with colour swatches",
    );
    add_media(
        store,
        "media_story_mira_2",
        MediaKind::Video,
        720,
        1280,
        Some(9000),
        "Three colours, one skyline",
    );
    add_media(
        store,
        "media_story_tomas_1",
        MediaKind::Image,
        720,
        1280,
        None,
        "Bookshop haul on a wooden table",
    );
    add_media(
        store,
        "media_story_tomas_2",
        MediaKind::Video,
        720,
        1280,
        Some(12000),
        "Reading nook at golden hour",
    );
    add_media(
        store,
        "media_story_tomas_3",
        MediaKind::Image,
        720,
        1280,
        None,
        "Coffee and the first chapter",
    );
    add_media(
        store,
        "media_story_anna_1",
        MediaKind::Image,
        720,
        1280,
        None,
        "New arrivals table at the shop",
    );
    add_media(
        store,
        "media_story_david_1",
        MediaKind::Video,
        720,
        1280,
        Some(11000),
        "Quiet road at sunrise",
    );
    add_media(
        store,
        "media_story_david_2",
        MediaKind::Image,
        720,
        1280,
        None,
        "Coffee stop by the river",
    );
    add_media(
        store,
        "media_story_petra_1",
        MediaKind::Image,
        720,
        1280,
        None,
        "Blue hour, first frame",
    );
    add_media(
        store,
        "media_story_lukas_1",
        MediaKind::Image,
        720,
        1280,
        None,
        "Library stack with a yellow spine",
    );
    add_media(
        store,
        "media_story_lukas_2",
        MediaKind::Video,
        720,
        1280,
        Some(8000),
        "Rain on the window",
    );
    add_media(
        store,
        "media_story_ema_1",
        MediaKind::Image,
        720,
        1280,
        None,
        "Kiln opening morning",
    );
    add_media(
        store,
        "media_story_ondrej_1",
        MediaKind::Image,
        720,
        1280,
        None,
        "Receipt doodles on a café table",
    );

    // Reel visuals (vertical 9:16 video posters).
    add_media(
        store,
        "media_reel_1",
        MediaKind::Video,
        720,
        1280,
        Some(42000),
        "Blue hour time-lapse over rooftops",
    );
    add_media(
        store,
        "media_reel_2",
        MediaKind::Video,
        720,
        1280,
        Some(28000),
        "Lemon pasta being plated",
    );
    add_media(
        store,
        "media_reel_3",
        MediaKind::Video,
        720,
        1280,
        Some(51000),
        "Cyclist descending a forest road",
    );
    add_media(
        store,
        "media_reel_4",
        MediaKind::Video,
        720,
        1280,
        Some(35000),
        "Sketching a skyline in three colours",
    );
    add_media(
        store,
        "media_reel_5",
        MediaKind::Video,
        720,
        1280,
        Some(47000),
        "One shelf, five book recommendations",
    );

    // Chat conversation extras: album, voice note, document.
    add_media(
        store,
        "media_chat_album_1",
        MediaKind::Image,
        800,
        1000,
        None,
        "Book cover sketch: The Glass Hotel",
    );
    add_media(
        store,
        "media_chat_album_2",
        MediaKind::Image,
        800,
        1000,
        None,
        "Book cover sketch: Piranesi",
    );
    add_media(
        store,
        "media_chat_voice_1",
        MediaKind::Audio,
        0,
        0,
        Some(12000),
        "Voice note from Mira",
    );
    if let Some(voice) = store.media.get_mut("media_chat_voice_1") {
        voice.file_name = Some("voice-note-mira.m4a".to_string());
        voice.mime_type = Some("audio/mp4".to_string());
        voice.size_bytes = Some(184_320);
        voice.waveform = Some(
            waveform_for("media_chat_voice_1")
                .into_iter()
                .take(28)
                .collect(),
        );
    }
    add_media(
        store,
        "media_file_reading_list",
        MediaKind::File,
        0,
        0,
        None,
        "Weekend reading list (PDF)",
    );
    if let Some(file) = store.media.get_mut("media_file_reading_list") {
        file.file_name = Some("weekend-reading-list.pdf".to_string());
        file.mime_type = Some("application/pdf".to_string());
        file.size_bytes = Some(248_320);
    }
}

fn add_comment(
    store: &mut Store,
    id: &str,
    target_kind: TargetKind,
    target_id: &str,
    author_id: &str,
    body: &str,
    created_at: DateTime<Utc>,
) {
    store.comments.push(CommentRecord {
        id: id.to_string(),
        target_kind,
        target_id: target_id.to_string(),
        author_id: author_id.to_string(),
        body: body.to_string(),
        created_at,
    });
}

fn seed_posts(store: &mut Store, now: DateTime<Utc>) {
    #[allow(clippy::type_complexity)]
    let posts: [(&str, &str, &str, &[&str], &[&str], Option<&str>, i64); 6] = [
        (
            "post_1",
            "usr_anna",
            "Shelfie from the shop: three new arrivals I can't stop recommending.",
            &["media_post_1a", "media_post_1b"],
            &["books", "bookshop"],
            None,
            35,
        ),
        (
            "post_2",
            "usr_petra",
            "Blue hour on the square. Ten minutes of perfect light.",
            &["media_post_2"],
            &["bluehour", "photography"],
            None,
            120,
        ),
        (
            "post_3",
            "usr_tomas",
            "Desk reset: fewer cables, more coffee.",
            &["media_post_3"],
            &["workspace", "coffee"],
            None,
            300,
        ),
        (
            "post_4",
            "usr_david",
            "Morning loop before the city woke up.",
            &["media_post_4"],
            &["cycling", "morning"],
            Some("chat_klub"),
            540,
        ),
        (
            "post_5",
            "usr_mira",
            "Weekend pasta experiment: lemon, basil, too much parmesan.",
            &["media_post_5"],
            &["cooking", "weekend"],
            None,
            1440,
        ),
        (
            "post_6",
            "usr_ema",
            "Fresh out of the kiln. The glaze finally behaved.",
            &["media_post_6"],
            &["ceramics", "slowmaking"],
            None,
            2880,
        ),
    ];
    for (id, author, caption, media_ids, tags, chat_id, minutes_ago) in posts {
        store.posts.push(PostRecord {
            id: id.to_string(),
            author_id: author.to_string(),
            caption: caption.to_string(),
            media_ids: media_ids.iter().map(|id| (*id).to_string()).collect(),
            tags: tags.iter().map(|tag| (*tag).to_string()).collect(),
            chat_id: chat_id.map(str::to_string),
            created_at: ts(now, minutes_ago),
        });
    }

    store.post_likes.insert(
        "post_1".into(),
        id_set(&[
            "usr_mira",
            "usr_tomas",
            "usr_david",
            "usr_petra",
            "usr_ema",
            "usr_lukas",
        ]),
    );
    store
        .post_saves
        .insert("post_1".into(), id_set(&["usr_mira", "usr_petra"]));
    store.post_shares.insert("post_1".into(), 3);
    store.post_likes.insert(
        "post_2".into(),
        id_set(&["usr_mira", "usr_tomas", "usr_anna", "usr_david", "usr_ema"]),
    );
    store
        .post_saves
        .insert("post_2".into(), id_set(&["usr_mira"]));
    store.post_shares.insert("post_2".into(), 1);
    store.post_likes.insert(
        "post_3".into(),
        id_set(&["usr_mira", "usr_anna", "usr_petra"]),
    );
    store
        .post_saves
        .insert("post_3".into(), id_set(&["usr_david"]));
    store.post_likes.insert(
        "post_4".into(),
        id_set(&["usr_mira", "usr_tomas", "usr_petra", "usr_lukas"]),
    );
    store
        .post_saves
        .insert("post_4".into(), id_set(&["usr_mira", "usr_anna"]));
    store.post_shares.insert("post_4".into(), 2);
    store.post_likes.insert(
        "post_5".into(),
        id_set(&[
            "usr_tomas",
            "usr_anna",
            "usr_david",
            "usr_petra",
            "usr_ema",
            "usr_lukas",
        ]),
    );
    store
        .post_saves
        .insert("post_5".into(), id_set(&["usr_tomas", "usr_ema"]));
    store.post_likes.insert(
        "post_6".into(),
        id_set(&["usr_mira", "usr_anna", "usr_petra"]),
    );
    store
        .post_saves
        .insert("post_6".into(), id_set(&["usr_mira"]));

    add_comment(
        store,
        "cmt_post_1_1",
        TargetKind::Post,
        "post_1",
        "usr_mira",
        "Adding the middle one to my list right now.",
        ts(now, 30),
    );
    add_comment(
        store,
        "cmt_post_1_2",
        TargetKind::Post,
        "post_1",
        "usr_tomas",
        "The cover on the left is gorgeous.",
        ts(now, 25),
    );
    add_comment(
        store,
        "cmt_post_1_3",
        TargetKind::Post,
        "post_1",
        "usr_lukas",
        "Is the top one in stock on Friday?",
        ts(now, 18),
    );
    add_comment(
        store,
        "cmt_post_2_1",
        TargetKind::Post,
        "post_2",
        "usr_anna",
        "That light is unreal.",
        ts(now, 110),
    );
    add_comment(
        store,
        "cmt_post_2_2",
        TargetKind::Post,
        "post_2",
        "usr_mira",
        "Saving this for a weekend walk.",
        ts(now, 100),
    );
    add_comment(
        store,
        "cmt_post_3_1",
        TargetKind::Post,
        "post_3",
        "usr_mira",
        "That lamp is so good.",
        ts(now, 280),
    );
    add_comment(
        store,
        "cmt_post_4_1",
        TargetKind::Post,
        "post_4",
        "usr_tomas",
        "Where is this trail?",
        ts(now, 500),
    );
    add_comment(
        store,
        "cmt_post_5_1",
        TargetKind::Post,
        "post_5",
        "usr_ema",
        "Recipe please!",
        ts(now, 1400),
    );
    add_comment(
        store,
        "cmt_post_5_2",
        TargetKind::Post,
        "post_5",
        "usr_tomas",
        "Carb loading done right.",
        ts(now, 1380),
    );
    add_comment(
        store,
        "cmt_post_6_1",
        TargetKind::Post,
        "post_6",
        "usr_petra",
        "The blue glaze is gorgeous.",
        ts(now, 2800),
    );
}

#[allow(clippy::too_many_arguments)]
fn add_story_item(
    store: &mut Store,
    id: &str,
    user_id: &str,
    media_id: &str,
    caption: &str,
    dur_ms: u64,
    created_at: DateTime<Utc>,
) {
    store.stories.push(StoryItemRecord {
        id: id.to_string(),
        user_id: user_id.to_string(),
        media_id: media_id.to_string(),
        caption: Some(caption.to_string()),
        dur_ms,
        created_at,
        expires_at: created_at + Duration::hours(24),
        reactions: Vec::new(),
    });
}

fn seed_stories(store: &mut Store, now: DateTime<Utc>) {
    add_story_item(
        store,
        "story_item_mira_1",
        "usr_mira",
        "media_story_mira_1",
        "Studio morning: swatches for the new palette.",
        6000,
        ts(now, 240),
    );
    add_story_item(
        store,
        "story_item_mira_2",
        "usr_mira",
        "media_story_mira_2",
        "Three colours, one skyline.",
        9000,
        ts(now, 200),
    );
    add_story_item(
        store,
        "story_item_tomas_1",
        "usr_tomas",
        "media_story_tomas_1",
        "Bookshop haul.",
        5000,
        ts(now, 540),
    );
    add_story_item(
        store,
        "story_item_tomas_2",
        "usr_tomas",
        "media_story_tomas_2",
        "Reading nook at golden hour.",
        12000,
        ts(now, 300),
    );
    add_story_item(
        store,
        "story_item_tomas_3",
        "usr_tomas",
        "media_story_tomas_3",
        "Coffee and the first chapter.",
        5000,
        ts(now, 45),
    );
    add_story_item(
        store,
        "story_item_anna_1",
        "usr_anna",
        "media_story_anna_1",
        "New arrivals table.",
        5000,
        ts(now, 90),
    );
    add_story_item(
        store,
        "story_item_david_1",
        "usr_david",
        "media_story_david_1",
        "Quiet road at sunrise.",
        11000,
        ts(now, 420),
    );
    add_story_item(
        store,
        "story_item_david_2",
        "usr_david",
        "media_story_david_2",
        "Coffee stop by the river.",
        5000,
        ts(now, 180),
    );
    add_story_item(
        store,
        "story_item_petra_1",
        "usr_petra",
        "media_story_petra_1",
        "Blue hour, first frame.",
        5000,
        ts(now, 75),
    );
    add_story_item(
        store,
        "story_item_lukas_1",
        "usr_lukas",
        "media_story_lukas_1",
        "Library stack.",
        5000,
        ts(now, 480),
    );
    add_story_item(
        store,
        "story_item_lukas_2",
        "usr_lukas",
        "media_story_lukas_2",
        "Rain on the window.",
        8000,
        ts(now, 300),
    );
    add_story_item(
        store,
        "story_item_ema_1",
        "usr_ema",
        "media_story_ema_1",
        "Kiln opening morning.",
        5000,
        ts(now, 360),
    );
    add_story_item(
        store,
        "story_item_ondrej_1",
        "usr_ondrej",
        "media_story_ondrej_1",
        "Receipt doodles on a café table.",
        5000,
        ts(now, 600),
    );

    store.story_views.insert(
        "story_item_mira_1".into(),
        id_set(&["usr_tomas", "usr_anna"]),
    );
    store.story_views.insert(
        "story_item_mira_2".into(),
        id_set(&["usr_tomas", "usr_anna", "usr_ema"]),
    );
    store.story_views.insert(
        "story_item_tomas_1".into(),
        id_set(&["usr_anna", "usr_lukas"]),
    );
    store.story_views.insert(
        "story_item_tomas_2".into(),
        id_set(&["usr_anna", "usr_petra"]),
    );
    store
        .story_views
        .insert("story_item_tomas_3".into(), id_set(&["usr_lukas"]));
    store.story_views.insert(
        "story_item_anna_1".into(),
        id_set(&["usr_petra", "usr_ema"]),
    );
    store.story_views.insert(
        "story_item_david_1".into(),
        id_set(&["usr_tomas", "usr_lukas"]),
    );
    store
        .story_views
        .insert("story_item_david_2".into(), id_set(&["usr_tomas"]));
    store.story_views.insert(
        "story_item_petra_1".into(),
        id_set(&["usr_anna", "usr_david"]),
    );
    store.story_views.insert(
        "story_item_lukas_1".into(),
        id_set(&["usr_mira", "usr_tomas", "usr_anna"]),
    );
    store.story_views.insert(
        "story_item_lukas_2".into(),
        id_set(&["usr_mira", "usr_anna", "usr_ema"]),
    );
    store.story_views.insert(
        "story_item_ema_1".into(),
        id_set(&["usr_petra", "usr_lukas"]),
    );
    store.story_views.insert(
        "story_item_ondrej_1".into(),
        id_set(&["usr_tomas", "usr_david"]),
    );

    if let Some(item) = store
        .stories
        .iter_mut()
        .find(|item| item.id == "story_item_mira_1")
    {
        item.reactions.push(ReactionRecord {
            emoji: "❤️".to_string(),
            user_ids: id_set(&["usr_tomas", "usr_anna"]),
        });
    }
}

fn seed_reels(store: &mut Store, now: DateTime<Utc>) {
    #[allow(clippy::type_complexity)]
    let reels: [(&str, &str, &str, &str, &str, u32, Option<&str>, i64); 5] = [
        (
            "reel_1",
            "usr_petra",
            "Sixty seconds of blue hour over the rooftops.",
            "media_reel_1",
            "Soft Static — Lumen",
            12,
            None,
            60,
        ),
        (
            "reel_2",
            "usr_ema",
            "Thirty-second lemon pasta. Yes, again.",
            "media_reel_2",
            "Kitchen Radio — Sunday Loop",
            8,
            None,
            240,
        ),
        (
            "reel_3",
            "usr_david",
            "Downhill at golden hour. Sound on.",
            "media_reel_3",
            "Field Recording — Autumn Ride",
            15,
            None,
            480,
        ),
        (
            "reel_4",
            "usr_mira",
            "Sketching the skyline in three colours.",
            "media_reel_4",
            "Paper Plan — Kite Club",
            6,
            None,
            720,
        ),
        (
            "reel_5",
            "usr_anna",
            "One shelf, five recommendations for the club.",
            "media_reel_5",
            "Turning Pages — Bookshop Sessions",
            9,
            Some("chat_klub"),
            1440,
        ),
    ];
    for (id, creator, caption, media_id, audio, shares_count, chat_id, minutes_ago) in reels {
        store.reels.push(ReelRecord {
            id: id.to_string(),
            creator_id: creator.to_string(),
            caption: caption.to_string(),
            media_id: media_id.to_string(),
            audio: audio.to_string(),
            shares_count,
            chat_id: chat_id.map(str::to_string),
            created_at: ts(now, minutes_ago),
        });
    }

    store.reel_likes.insert(
        "reel_1".into(),
        id_set(&[
            "usr_mira",
            "usr_tomas",
            "usr_anna",
            "usr_david",
            "usr_ema",
            "usr_lukas",
        ]),
    );
    store.reel_saves.insert(
        "reel_1".into(),
        id_set(&["usr_mira", "usr_tomas", "usr_ema"]),
    );
    store.reel_likes.insert(
        "reel_2".into(),
        id_set(&["usr_mira", "usr_anna", "usr_tomas", "usr_lukas"]),
    );
    store
        .reel_saves
        .insert("reel_2".into(), id_set(&["usr_mira"]));
    store.reel_likes.insert(
        "reel_3".into(),
        id_set(&["usr_mira", "usr_tomas", "usr_petra"]),
    );
    store
        .reel_saves
        .insert("reel_3".into(), id_set(&["usr_anna"]));
    store.reel_likes.insert(
        "reel_4".into(),
        id_set(&["usr_tomas", "usr_anna", "usr_petra", "usr_ema", "usr_lukas"]),
    );
    store
        .reel_saves
        .insert("reel_4".into(), id_set(&["usr_david"]));
    store.reel_likes.insert(
        "reel_5".into(),
        id_set(&["usr_mira", "usr_tomas", "usr_david"]),
    );
    store
        .reel_saves
        .insert("reel_5".into(), id_set(&["usr_mira", "usr_petra"]));

    add_comment(
        store,
        "cmt_reel_1_1",
        TargetKind::Reel,
        "reel_1",
        "usr_mira",
        "The colours are unreal.",
        ts(now, 50),
    );
    add_comment(
        store,
        "cmt_reel_1_2",
        TargetKind::Reel,
        "reel_1",
        "usr_tomas",
        "Needs a lo-fi remix.",
        ts(now, 45),
    );
    add_comment(
        store,
        "cmt_reel_1_3",
        TargetKind::Reel,
        "reel_1",
        "usr_anna",
        "Take me here.",
        ts(now, 38),
    );
    add_comment(
        store,
        "cmt_reel_2_1",
        TargetKind::Reel,
        "reel_2",
        "usr_mira",
        "Making this tonight.",
        ts(now, 220),
    );
    add_comment(
        store,
        "cmt_reel_2_2",
        TargetKind::Reel,
        "reel_2",
        "usr_lukas",
        "30 seconds well spent.",
        ts(now, 200),
    );
    add_comment(
        store,
        "cmt_reel_3_1",
        TargetKind::Reel,
        "reel_3",
        "usr_petra",
        "That downhill looks so fun.",
        ts(now, 450),
    );
    add_comment(
        store,
        "cmt_reel_4_1",
        TargetKind::Reel,
        "reel_4",
        "usr_lukas",
        "Love the palette.",
        ts(now, 700),
    );
    add_comment(
        store,
        "cmt_reel_4_2",
        TargetKind::Reel,
        "reel_4",
        "usr_tomas",
        "Three colours was enough.",
        ts(now, 690),
    );
    add_comment(
        store,
        "cmt_reel_5_1",
        TargetKind::Reel,
        "reel_5",
        "usr_mira",
        "Adding the second one to my list.",
        ts(now, 1400),
    );
    add_comment(
        store,
        "cmt_reel_5_2",
        TargetKind::Reel,
        "reel_5",
        "usr_david",
        "Great shelf, great picks.",
        ts(now, 1380),
    );
}

#[allow(clippy::too_many_arguments)]
fn add_chat(
    store: &mut Store,
    id: &str,
    kind: ChatKind,
    title: Option<&str>,
    participant_ids: &[&str],
    avatar_color_key: u8,
    created_at: DateTime<Utc>,
    pinned_by: &[&str],
    muted_by: &[&str],
    capabilities: ChatCapabilities,
    disappearing_ttl_seconds: Option<u64>,
) {
    store.chats.push(ChatRecord {
        id: id.to_string(),
        kind,
        title: title.map(str::to_string),
        participant_ids: participant_ids.iter().map(|id| (*id).to_string()).collect(),
        avatar_color_key,
        created_at,
        updated_at: created_at,
        pinned_by: id_set(pinned_by),
        muted_by: id_set(muted_by),
        archived_by: HashSet::new(),
        unread_by: HashSet::new(),
        capabilities,
        disappearing_ttl_seconds,
    });
}

#[allow(clippy::too_many_arguments)]
fn add_channel(
    store: &mut Store,
    id: &str,
    name: &str,
    topic: &str,
    member_ids: &[&str],
    created_by: &str,
    created_at: DateTime<Utc>,
    pinned_by: &[&str],
    saved_by: &[&str],
    muted_by: &[&str],
) {
    store.channels.push(ChannelRecord {
        id: id.to_string(),
        name: name.to_string(),
        topic: topic.to_string(),
        member_ids: member_ids.iter().map(|id| (*id).to_string()).collect(),
        created_by: created_by.to_string(),
        created_at,
        updated_at: created_at,
        pinned_by: id_set(pinned_by),
        saved_by: id_set(saved_by),
        muted_by: id_set(muted_by),
        capabilities: ChatCapabilities::default(),
    });
}

/// Sets every participant's read marker to the latest message time, then
/// applies per-user overrides so fixtures show realistic unread badges.
fn set_reads(
    store: &mut Store,
    conversation_id: &str,
    participant_ids: &[&str],
    latest_at: DateTime<Utc>,
    overrides: &[(&str, DateTime<Utc>)],
) {
    let mut by_user = HashMap::new();
    for participant in participant_ids {
        by_user.insert((*participant).to_string(), latest_at);
    }
    for (user_id, at) in overrides {
        by_user.insert((*user_id).to_string(), *at);
    }
    store.reads.insert(conversation_id.to_string(), by_user);
}

#[allow(clippy::too_many_arguments)]
fn add_message(
    store: &mut Store,
    chat_id: &str,
    id: &str,
    sender_id: &str,
    kind: MessageKind,
    body: &str,
    media_ids: &[&str],
    poll_id: Option<&str>,
    reply_to_id: Option<&str>,
    thread_root_id: Option<&str>,
    created_at: DateTime<Utc>,
) -> MessageRecord {
    let mut msg = NewMessage::new(
        chat_id,
        sender_id,
        format!("c_{id}"),
        kind,
        body,
        created_at,
    )
    .id(id)
    .media(media_ids);
    if let Some(poll_id) = poll_id {
        msg = msg.poll(poll_id);
    }
    if let Some(reply_to_id) = reply_to_id {
        msg = msg.reply_to(reply_to_id);
    }
    if let Some(thread_root_id) = thread_root_id {
        msg = msg.thread_root(thread_root_id);
    }
    if let Some(ttl) = store.disappearing_ttl(chat_id) {
        msg = msg.expires_at(Some(created_at + Duration::seconds(ttl as i64)));
    }
    store.push_message(msg).expect("seed conversation exists")
}

#[allow(clippy::too_many_arguments)]
fn add_text(
    store: &mut Store,
    chat_id: &str,
    id: &str,
    sender_id: &str,
    body: &str,
    created_at: DateTime<Utc>,
) -> MessageRecord {
    add_message(
        store,
        chat_id,
        id,
        sender_id,
        MessageKind::Text,
        body,
        &[],
        None,
        None,
        None,
        created_at,
    )
}

fn add_reaction(
    store: &mut Store,
    chat_id: &str,
    message_id: &str,
    emoji: &str,
    user_ids: &[&str],
) {
    if let Some(message) = store
        .messages
        .get_mut(chat_id)
        .and_then(|messages| messages.iter_mut().find(|m| m.id == message_id))
    {
        message.reactions.push(ReactionRecord {
            emoji: emoji.to_string(),
            user_ids: id_set(user_ids),
        });
    }
}

fn set_mentions(store: &mut Store, conversation_id: &str, message_id: &str, user_ids: &[&str]) {
    if let Some(message) = store
        .messages
        .get_mut(conversation_id)
        .and_then(|messages| messages.iter_mut().find(|m| m.id == message_id))
    {
        message.mentions = user_ids.iter().map(|id| (*id).to_string()).collect();
    }
}

fn seed_chats(store: &mut Store, now: DateTime<Utc>) {
    // ------------------------------------------------------------------
    // Mira <-> Tomáš (DM, pinned, rich conversation, 1 unread)
    // ------------------------------------------------------------------
    let rt_members = ["usr_mira", "usr_tomas"];
    add_chat(
        store,
        "chat_mira_tomas",
        ChatKind::Dm,
        None,
        &rt_members,
        1,
        ts(now, 28800),
        &["usr_mira"],
        &[],
        ChatCapabilities::default(),
        None,
    );
    add_text(
        store,
        "chat_mira_tomas",
        "msg_rt_01",
        "usr_tomas",
        "Ahoj Miro! Ready for the next Klub čtenářů pick?",
        ts(now, 1800),
    );
    add_text(
        store,
        "chat_mira_tomas",
        "msg_rt_02",
        "usr_mira",
        "Ahoj! Almost. I made a shortlist of four books.",
        ts(now, 1790),
    );
    add_text(
        store,
        "chat_mira_tomas",
        "msg_rt_03",
        "usr_tomas",
        "Perfect. Send it over and I'll drop it in the group too.",
        ts(now, 1780),
    );
    add_message(
        store,
        "chat_mira_tomas",
        "msg_rt_04",
        "usr_mira",
        MessageKind::Album,
        "Four covers, one impossible choice.",
        &["media_chat_album_1", "media_chat_album_2"],
        None,
        Some("msg_rt_02"),
        None,
        ts(now, 1770),
    );

    let poll_created = ts(now, 1760);
    let poll_message_id = "msg_rt_05";
    let books_poll = PollRecord {
        id: "poll_books".to_string(),
        chat_id: Some("chat_mira_tomas".to_string()),
        message_id: Some(poll_message_id.to_string()),
        created_by: "usr_mira".to_string(),
        question: "Which two books should we read next?".to_string(),
        options: vec![
            PollOptionRecord {
                id: "opt_books_glass".to_string(),
                label: "The Glass Hotel".to_string(),
            },
            PollOptionRecord {
                id: "opt_books_piranesi".to_string(),
                label: "Piranesi".to_string(),
            },
            PollOptionRecord {
                id: "opt_books_klara".to_string(),
                label: "Klara and the Sun".to_string(),
            },
            PollOptionRecord {
                id: "opt_books_midnight".to_string(),
                label: "The Midnight Library".to_string(),
            },
        ],
        multiple: true,
        votes: HashMap::from([
            (
                "opt_books_glass".to_string(),
                id_set(&["usr_mira", "usr_tomas", "usr_anna", "usr_petra"]),
            ),
            (
                "opt_books_piranesi".to_string(),
                id_set(&["usr_mira", "usr_tomas", "usr_david"]),
            ),
            (
                "opt_books_klara".to_string(),
                id_set(&["usr_anna", "usr_lukas", "usr_ema"]),
            ),
            (
                "opt_books_midnight".to_string(),
                id_set(&["usr_david", "usr_petra"]),
            ),
        ]),
        created_at: poll_created,
        closes_at: Some(now + Duration::minutes(2880)),
        closed: false,
    };
    store
        .polls
        .insert(books_poll.id.clone(), books_poll.clone());
    add_message(
        store,
        "chat_mira_tomas",
        poll_message_id,
        "usr_mira",
        MessageKind::Poll,
        "Which two books should we read next?",
        &[],
        Some("poll_books"),
        None,
        None,
        poll_created,
    );
    add_message(
        store,
        "chat_mira_tomas",
        "msg_rt_06",
        "usr_tomas",
        MessageKind::Reel,
        "Anna's shelf reel sold me on the first pick.",
        &["media_reel_5"],
        None,
        None,
        None,
        ts(now, 1500),
    );
    add_message(
        store,
        "chat_mira_tomas",
        "msg_rt_07",
        "usr_mira",
        MessageKind::Voice,
        "",
        &["media_chat_voice_1"],
        None,
        None,
        None,
        ts(now, 1490),
    );
    add_message(
        store,
        "chat_mira_tomas",
        "msg_rt_08",
        "usr_tomas",
        MessageKind::Text,
        "Your voice note convinced me. Option two gets my vote.",
        &[],
        None,
        Some("msg_rt_07"),
        None,
        ts(now, 1480),
    );
    add_message(
        store,
        "chat_mira_tomas",
        "msg_rt_09",
        "usr_mira",
        MessageKind::Text,
        "Deal. I'll bring my notes on Friday.",
        &[],
        None,
        None,
        None,
        ts(now, 1450),
    );
    if let Some(message) = store
        .messages
        .get_mut("chat_mira_tomas")
        .and_then(|messages| messages.iter_mut().find(|m| m.id == "msg_rt_09"))
    {
        message.edited_at = Some(ts(now, 1445));
    }
    add_message(
        store,
        "chat_mira_tomas",
        "msg_rt_10",
        "usr_mira",
        MessageKind::Deleted,
        "Message deleted",
        &[],
        None,
        None,
        None,
        ts(now, 1200),
    );
    add_text(
        store,
        "chat_mira_tomas",
        "msg_rt_11",
        "usr_tomas",
        "Voting closes tonight @mira — two more people promised to vote.",
        ts(now, 60),
    );
    set_mentions(store, "chat_mira_tomas", "msg_rt_11", &["usr_mira"]);
    add_text(
        store,
        "chat_mira_tomas",
        "msg_rt_12",
        "usr_tomas",
        "Also, I brought the blue bookmark for you. See you at six!",
        ts(now, 4),
    );

    add_reaction(store, "chat_mira_tomas", "msg_rt_03", "❤️", &["usr_mira"]);
    add_reaction(store, "chat_mira_tomas", "msg_rt_07", "🔥", &["usr_tomas"]);
    add_reaction(
        store,
        "chat_mira_tomas",
        "msg_rt_08",
        "😂",
        &["usr_mira", "usr_tomas"],
    );
    store.message_pins.insert("msg_rt_03".to_string());
    store
        .message_saves
        .entry("usr_mira".to_string())
        .or_default()
        .insert("msg_rt_07".to_string());
    set_reads(
        store,
        "chat_mira_tomas",
        &rt_members,
        ts(now, 4),
        &[("usr_mira", ts(now, 50))],
    );

    // ------------------------------------------------------------------
    // Klub čtenářů (group, poll=false, muted for Mira, 2 unread)
    // ------------------------------------------------------------------
    let klub_members = [
        "usr_mira",
        "usr_tomas",
        "usr_anna",
        "usr_david",
        "usr_petra",
        "usr_lukas",
        "usr_ema",
        "usr_ondrej",
    ];
    let klub_capabilities = ChatCapabilities {
        poll: false,
        ..ChatCapabilities::default()
    };
    add_chat(
        store,
        "chat_klub",
        ChatKind::Group,
        Some("Klub čtenářů"),
        &klub_members,
        6,
        ts(now, 43200),
        &[],
        &["usr_mira"],
        klub_capabilities,
        None,
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_01",
        "usr_anna",
        "Ahoj všichni! Vítám nové členy v klubu.",
        ts(now, 1440),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_02",
        "usr_tomas",
        "Ahoj! Díky za pozvání.",
        ts(now, 1430),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_03",
        "usr_mira",
        "Ahoj, těším se na první společné čtení.",
        ts(now, 1420),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_04",
        "usr_david",
        "Za mě dobrý, knihy budu stíhat.",
        ts(now, 1400),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_05",
        "usr_petra",
        "Můžeme se sejít v knihkupectví v sobotu?",
        ts(now, 1380),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_06",
        "usr_lukas",
        "Sobota mi sedí.",
        ts(now, 1360),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_07",
        "usr_ema",
        "Já se přidám, přinesu bábovku.",
        ts(now, 1350),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_08",
        "usr_ondrej",
        "Ahoj, omlouvám se, že píšu pozdě. Také se přidám.",
        ts(now, 500),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_09",
        "usr_anna",
        "Paráda! Tak v sobotu v pět v knihkupectví.",
        ts(now, 45),
    );
    add_text(
        store,
        "chat_klub",
        "msg_klub_10",
        "usr_lukas",
        "Souhlasím s Annou, dvě knihy jsou akorát.",
        ts(now, 40),
    );
    set_reads(
        store,
        "chat_klub",
        &klub_members,
        ts(now, 40),
        &[("usr_mira", ts(now, 60))],
    );

    // ------------------------------------------------------------------
    // Mira <-> Petra (DM, 1 unread; contact card + static location)
    // ------------------------------------------------------------------
    let petra_members = ["usr_mira", "usr_petra"];
    add_chat(
        store,
        "chat_mira_petra",
        ChatKind::Dm,
        None,
        &petra_members,
        4,
        ts(now, 86400),
        &[],
        &[],
        ChatCapabilities::default(),
        None,
    );
    add_text(
        store,
        "chat_mira_petra",
        "msg_petra_01",
        "usr_petra",
        "Ahoj Miro, fotky z náměstí jsou nahrané.",
        ts(now, 300),
    );
    add_text(
        store,
        "chat_mira_petra",
        "msg_petra_02",
        "usr_mira",
        "Viděla jsem je, ta modrá hodina je boží!",
        ts(now, 290),
    );
    add_text(
        store,
        "chat_mira_petra",
        "msg_petra_03",
        "usr_petra",
        "Díky! Můžu je použít do klubového příspěvku?",
        ts(now, 120),
    );
    add_text(
        store,
        "chat_mira_petra",
        "msg_petra_04",
        "usr_mira",
        "Jasně, klidně. Pošli mi pak odkaz.",
        ts(now, 110),
    );
    let anna_contact: ContactCard = store
        .user_record("usr_anna")
        .expect("anna exists")
        .to_contact();
    add_message(
        store,
        "chat_mira_petra",
        "msg_petra_contact",
        "usr_petra",
        MessageKind::Contact,
        "Tady je Annin kontakt, kdybys ji potřebovala.",
        &[],
        None,
        None,
        None,
        ts(now, 105),
    );
    if let Some(message) = store
        .messages
        .get_mut("chat_mira_petra")
        .and_then(|messages| messages.iter_mut().find(|m| m.id == "msg_petra_contact"))
    {
        message.contact = Some(anna_contact);
    }
    let static_location = LocationData {
        lat: 49.1951,
        lng: 16.6068,
        label: Some("Náměstí Svobody".to_string()),
        address: Some("Náměstí Svobody, Brno".to_string()),
        live: false,
        active: false,
        sharing_id: None,
        accuracy_meters: Some(12.0),
        updated_at: ts(now, 100),
        expires_at: None,
    };
    store.locations.insert(
        "loc_petra_static".to_string(),
        LocationRecord {
            id: "loc_petra_static".to_string(),
            chat_id: "chat_mira_petra".to_string(),
            message_id: "msg_petra_loc".to_string(),
            owner_id: "usr_petra".to_string(),
            data: static_location,
        },
    );
    let mut loc_msg = add_message(
        store,
        "chat_mira_petra",
        "msg_petra_loc",
        "usr_petra",
        MessageKind::Location,
        "Sejdeme se tady v sobotu?",
        &[],
        None,
        None,
        None,
        ts(now, 100),
    );
    loc_msg.location_id = Some("loc_petra_static".to_string());
    if let Some(slot) = store
        .messages
        .get_mut("chat_mira_petra")
        .and_then(|messages| messages.iter_mut().find(|m| m.id == "msg_petra_loc"))
    {
        slot.location_id = loc_msg.location_id;
    }
    add_text(
        store,
        "chat_mira_petra",
        "msg_petra_05",
        "usr_petra",
        "Ještě jednou díky! A nezapomeň na záložky na sobotu.",
        ts(now, 25),
    );
    set_reads(
        store,
        "chat_mira_petra",
        &petra_members,
        ts(now, 25),
        &[("usr_mira", ts(now, 30))],
    );

    // ------------------------------------------------------------------
    // Mira <-> Anna (DM, read)
    // ------------------------------------------------------------------
    let anna_members = ["usr_mira", "usr_anna"];
    add_chat(
        store,
        "chat_mira_anna",
        ChatKind::Dm,
        None,
        &anna_members,
        5,
        ts(now, 60480),
        &[],
        &[],
        ChatCapabilities::default(),
        None,
    );
    add_text(
        store,
        "chat_mira_anna",
        "msg_anna_01",
        "usr_anna",
        "Miro, mohu tě poprosit o názor na obálku pro klub?",
        ts(now, 180),
    );
    add_text(
        store,
        "chat_mira_anna",
        "msg_anna_02",
        "usr_mira",
        "Jasně, pošli ji sem.",
        ts(now, 170),
    );
    add_text(
        store,
        "chat_mira_anna",
        "msg_anna_03",
        "usr_anna",
        "Posílám zítra, ještě ladím písmo.",
        ts(now, 160),
    );
    add_text(
        store,
        "chat_mira_anna",
        "msg_anna_04",
        "usr_mira",
        "Super, těším se.",
        ts(now, 150),
    );
    add_text(
        store,
        "chat_mira_anna",
        "msg_anna_05",
        "usr_anna",
        "Díky! A v sobotu přinesu i ty nové záložky.",
        ts(now, 125),
    );
    set_reads(
        store,
        "chat_mira_anna",
        &anna_members,
        ts(now, 125),
        &[("usr_mira", ts(now, 125))],
    );

    // ------------------------------------------------------------------
    // Mira <-> David (DM, read, disappearing TTL 24h + live location)
    // ------------------------------------------------------------------
    let david_members = ["usr_mira", "usr_david"];
    add_chat(
        store,
        "chat_mira_david",
        ChatKind::Dm,
        None,
        &david_members,
        2,
        ts(now, 100800),
        &[],
        &[],
        ChatCapabilities::default(),
        Some(86_400),
    );
    add_text(
        store,
        "chat_mira_david",
        "msg_david_01",
        "usr_david",
        "Ahoj, pošlu ti playlist k sobotnímu čtení.",
        ts(now, 360),
    );
    add_text(
        store,
        "chat_mira_david",
        "msg_david_02",
        "usr_mira",
        "To zní dobře, díky!",
        ts(now, 350),
    );
    let live_location = LocationData {
        lat: 49.2012,
        lng: 16.6105,
        label: Some("On the road".to_string()),
        address: Some("Veveří, Brno".to_string()),
        live: true,
        active: true,
        sharing_id: Some("loc_live_david".to_string()),
        accuracy_meters: Some(18.0),
        updated_at: ts(now, 325),
        expires_at: Some(now + Duration::hours(1)),
    };
    store.locations.insert(
        "loc_live_david".to_string(),
        LocationRecord {
            id: "loc_live_david".to_string(),
            chat_id: "chat_mira_david".to_string(),
            message_id: "msg_david_live".to_string(),
            owner_id: "usr_david".to_string(),
            data: live_location,
        },
    );
    let mut live_msg = add_message(
        store,
        "chat_mira_david",
        "msg_david_live",
        "usr_david",
        MessageKind::Location,
        "Jedu domů, sleduj mě živě.",
        &[],
        None,
        None,
        None,
        ts(now, 325),
    );
    live_msg.location_id = Some("loc_live_david".to_string());
    if let Some(slot) = store
        .messages
        .get_mut("chat_mira_david")
        .and_then(|messages| messages.iter_mut().find(|m| m.id == "msg_david_live"))
    {
        slot.location_id = live_msg.location_id;
    }
    add_text(
        store,
        "chat_mira_david",
        "msg_david_03",
        "usr_david",
        "Hotovo, odkaz najdeš v klubu.",
        ts(now, 320),
    );
    set_reads(
        store,
        "chat_mira_david",
        &david_members,
        ts(now, 320),
        &[("usr_mira", ts(now, 320))],
    );

    // ------------------------------------------------------------------
    // Mira <-> Ema (DM, read, capabilities.call=false, document message)
    // ------------------------------------------------------------------
    let ema_members = ["usr_mira", "usr_ema"];
    let ema_capabilities = ChatCapabilities {
        call: false,
        ..ChatCapabilities::default()
    };
    add_chat(
        store,
        "chat_mira_ema",
        ChatKind::Dm,
        None,
        &ema_members,
        5,
        ts(now, 172800),
        &[],
        &[],
        ema_capabilities,
        None,
    );
    add_text(
        store,
        "chat_mira_ema",
        "msg_ema_01",
        "usr_ema",
        "Ahoj! Bábovka na sobotu je naplánovaná.",
        ts(now, 1500),
    );
    add_text(
        store,
        "chat_mira_ema",
        "msg_ema_02",
        "usr_mira",
        "Mňam, už se těším. Můžeš vzít i ten modrý talíř?",
        ts(now, 1490),
    );
    add_message(
        store,
        "chat_mira_ema",
        "msg_ema_file",
        "usr_ema",
        MessageKind::File,
        "Seznam na víkend",
        &["media_file_reading_list"],
        None,
        None,
        None,
        ts(now, 1485),
    );
    add_text(
        store,
        "chat_mira_ema",
        "msg_ema_03",
        "usr_ema",
        "Jasně, vezmu. Napíšu ti, až budu na cestě.",
        ts(now, 1470),
    );
    set_reads(
        store,
        "chat_mira_ema",
        &ema_members,
        ts(now, 1470),
        &[("usr_mira", ts(now, 1470))],
    );
}

fn seed_channels(store: &mut Store, now: DateTime<Utc>) {
    // #design — joined by Mira, unread root message mentioning @mira.
    let design_members = ["usr_mira", "usr_tomas", "usr_petra", "usr_ema"];
    add_channel(
        store,
        "chan_design",
        "design",
        "UI details, critique notes and release checks",
        &design_members,
        "usr_tomas",
        ts(now, 20000),
        &["usr_mira"],
        &["usr_mira"],
        &[],
    );
    add_text(
        store,
        "chan_design",
        "ch_design_1",
        "usr_petra",
        "New contrast pass is in. Feed column stays at 600px.",
        ts(now, 180),
    );
    add_message(
        store,
        "chan_design",
        "ch_design_2",
        "usr_tomas",
        MessageKind::Text,
        "Looks good. Did you check the dark surface-2 meta contrast?",
        &[],
        None,
        Some("ch_design_1"),
        Some("ch_design_1"),
        ts(now, 170),
    );
    add_message(
        store,
        "chan_design",
        "ch_design_3",
        "usr_petra",
        MessageKind::Text,
        "Yes, text-2 passes 4.5:1.",
        &[],
        None,
        Some("ch_design_1"),
        Some("ch_design_1"),
        ts(now, 160),
    );
    add_text(
        store,
        "chan_design",
        "ch_design_4",
        "usr_tomas",
        "Can we keep the glass blur on floating chrome only?",
        ts(now, 120),
    );
    add_message(
        store,
        "chan_design",
        "ch_design_5",
        "usr_ema",
        MessageKind::Text,
        "Agreed. Static cards stay flat.",
        &[],
        None,
        Some("ch_design_4"),
        Some("ch_design_4"),
        ts(now, 110),
    );
    add_text(
        store,
        "chan_design",
        "ch_design_6",
        "usr_ema",
        "@mira the export preset is ready for review, can you check it before lunch?",
        ts(now, 20),
    );
    set_mentions(store, "chan_design", "ch_design_6", &["usr_mira"]);
    store.message_pins.insert("ch_design_1".to_string());
    store
        .message_saves
        .entry("usr_mira".to_string())
        .or_default()
        .insert("ch_design_1".to_string());
    set_reads(
        store,
        "chan_design",
        &design_members,
        ts(now, 10),
        &[("usr_mira", ts(now, 60))],
    );

    // #general — joined by everyone, all read.
    let all_members = [
        "usr_mira",
        "usr_tomas",
        "usr_anna",
        "usr_david",
        "usr_petra",
        "usr_lukas",
        "usr_ema",
        "usr_ondrej",
    ];
    add_channel(
        store,
        "chan_general",
        "general",
        "Company-wide updates and weekend plans",
        &all_members,
        "usr_mira",
        ts(now, 50000),
        &[],
        &[],
        &[],
    );
    add_text(
        store,
        "chan_general",
        "gen_1",
        "usr_anna",
        "Dobré ráno! Dnes je kancelář otevřená do sedmi.",
        ts(now, 300),
    );
    add_text(
        store,
        "chan_general",
        "gen_2",
        "usr_david",
        "Díky, stavím se po obědě.",
        ts(now, 280),
    );
    add_text(
        store,
        "chan_general",
        "gen_3",
        "usr_mira",
        "Friday demo at 15:00, link is in the calendar.",
        ts(now, 250),
    );
    set_reads(store, "chan_general", &all_members, ts(now, 240), &[]);

    // #reading-club — joined by Mira, 2 unread with one mention.
    let reading_members = ["usr_mira", "usr_anna", "usr_tomas", "usr_lukas"];
    add_channel(
        store,
        "chan_reading",
        "reading-club",
        "What we are reading this month",
        &reading_members,
        "usr_anna",
        ts(now, 30000),
        &[],
        &[],
        &[],
    );
    add_text(
        store,
        "chan_reading",
        "read_1",
        "usr_anna",
        "This month: Piranesi and The Glass Hotel.",
        ts(now, 260),
    );
    add_text(
        store,
        "chan_reading",
        "read_2",
        "usr_lukas",
        "Piranesi gets my vote.",
        ts(now, 250),
    );
    add_message(
        store,
        "chan_reading",
        "read_3",
        "usr_anna",
        MessageKind::Text,
        "Same here, the audiobook is great too.",
        &[],
        None,
        Some("read_1"),
        Some("read_1"),
        ts(now, 240),
    );
    add_message(
        store,
        "chan_reading",
        "read_4",
        "usr_tomas",
        MessageKind::Text,
        "I'll grab the paperback on Friday.",
        &[],
        None,
        Some("read_1"),
        Some("read_1"),
        ts(now, 230),
    );
    add_text(
        store,
        "chan_reading",
        "read_5",
        "usr_tomas",
        "Are you joining the Saturday meetup?",
        ts(now, 90),
    );
    add_text(
        store,
        "chan_reading",
        "read_6",
        "usr_lukas",
        "@mira bring the blue bookmark, please.",
        ts(now, 85),
    );
    set_mentions(store, "chan_reading", "read_6", &["usr_mira"]);
    set_reads(
        store,
        "chan_reading",
        &reading_members,
        ts(now, 80),
        &[("usr_mira", ts(now, 200))],
    );

    // #launch — public channel Mira has not joined yet.
    add_channel(
        store,
        "chan_launch",
        "launch",
        "Release checklist and rollout notes",
        &["usr_anna", "usr_tomas"],
        "usr_anna",
        ts(now, 10000),
        &[],
        &[],
        &[],
    );
    add_text(
        store,
        "chan_launch",
        "launch_1",
        "usr_anna",
        "Release candidate is tagged, notes are ready.",
        ts(now, 70),
    );
    add_text(
        store,
        "chan_launch",
        "launch_2",
        "usr_tomas",
        "Great, I will post the changelog tomorrow.",
        ts(now, 60),
    );
    set_reads(
        store,
        "chan_launch",
        &["usr_anna", "usr_tomas"],
        ts(now, 50),
        &[],
    );
}

fn seed_calls(store: &mut Store, now: DateTime<Utc>) {
    let seed: [(&str, &str, &str, CallDir, CallLogState, i64, u32); 6] = [
        (
            "call_log_1",
            "chat_mira_tomas",
            "usr_tomas",
            CallDir::Out,
            CallLogState::Ended,
            1440,
            184,
        ),
        (
            "call_log_2",
            "chat_mira_tomas",
            "usr_tomas",
            CallDir::In,
            CallLogState::Ended,
            2880,
            95,
        ),
        (
            "call_log_3",
            "chat_mira_petra",
            "usr_petra",
            CallDir::Missed,
            CallLogState::Missed,
            4320,
            0,
        ),
        (
            "call_log_4",
            "chat_mira_anna",
            "usr_anna",
            CallDir::Out,
            CallLogState::Ended,
            5760,
            312,
        ),
        (
            "call_log_5",
            "chat_mira_david",
            "usr_david",
            CallDir::In,
            CallLogState::Ended,
            7200,
            47,
        ),
        (
            "call_log_6",
            "chat_mira_tomas",
            "usr_tomas",
            CallDir::Out,
            CallLogState::Failed,
            8640,
            0,
        ),
    ];
    for (id, chat_id, user_id, dir, state, minutes_ago, dur_sec) in seed {
        store.call_logs.push(CallLogRecord {
            id: id.to_string(),
            owner_id: "usr_mira".to_string(),
            chat_id: chat_id.to_string(),
            user_id: user_id.to_string(),
            dir,
            state,
            started_at: ts(now, minutes_ago),
            dur_sec,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::MessageKind;

    #[test]
    fn fixtures_have_expected_rich_shape() {
        let store = Store::seeded();
        assert_eq!(store.users.len(), 8);
        assert_eq!(store.chats.len(), 6);
        assert_eq!(store.channels.len(), 4);
        assert_eq!(store.posts.len(), 6);
        assert_eq!(store.reels.len(), 5);
        assert_eq!(store.call_logs.len(), 6);
        assert_eq!(
            store
                .story_groups("usr_mira", Utc::now())
                .iter()
                .filter(|g| g.user_id != "usr_mira")
                .count(),
            7
        );
        assert_eq!(store.unread_count("chat_mira_tomas", "usr_mira"), 1);
        assert_eq!(store.unread_count("chat_klub", "usr_mira"), 2);
        assert_eq!(store.unread_count("chat_mira_petra", "usr_mira"), 1);
        assert_eq!(store.unread_mention_count("chan_design", "usr_mira"), 1);
        assert_eq!(store.unread_count("chan_launch", "usr_mira"), 0);
        let voice = store.media("media_chat_voice_1").unwrap();
        assert_eq!(voice.dur_ms, Some(12_000));
        assert_eq!(voice.waveform.as_ref().unwrap().len(), 28);
        let msg = store.find_message("msg_rt_07").unwrap();
        assert_eq!(msg.kind, MessageKind::Voice);
        let ttl_chat = store.chat("chat_mira_david").unwrap();
        assert_eq!(ttl_chat.disappearing_ttl_seconds, Some(86_400));
        let ttl_message = store.find_message("msg_david_03").unwrap();
        assert!(ttl_message.expires_at.is_some());
        assert!(store
            .find_message("msg_david_live")
            .unwrap()
            .location_id
            .is_some());
    }
}
