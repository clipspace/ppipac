//! Vertical reels: listing, creation, likes, saves, comments and sharing.

pub use crate::handlers::feed::{
    create_reel, create_reel_comment, get_reel, like_reel, list_reel_comments, list_reels,
    save_reel, share_reel,
};
