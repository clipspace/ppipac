//Co-created by ai DeepSeek V4.1 Flash 1017
//! clip pal, the instance's own account.
//!
//! clip pal is deliberately *not* a chat kind, a bot hook, or a fake peer: it
//! is one ordinary ppipac account that the instance reserves for itself. A
//! conversation with it is a normal 1:1 local room, so the inbox lists it beside
//! people and every message is stored in clip pal's own vault like in anyone
//! else's. Nothing here writes replies, because there is no model behind the
//! account yet; a message simply waits there.
//!
//! Two rules keep the seat honest:
//! - registration refuses the name, so nobody can sign up as clip pal and read
//!   the instance's mail;
//! - the stored password hash is a sentinel that no password can match, so the
//!   account cannot be signed into at all.
//!
//! Its storage is plain because it is an instance-local mailbox, not a
//! person's vault: no human ever unlocks it.

use axum::http::StatusCode;

use crate::error::AppError;
use crate::models::{now_ms, StorageMode, User, UserRole};
use crate::state::AppState;

/// Username the instance reserves for its assistant.
pub const USERNAME: &str = "clippal";
/// Title of the conversation in the inbox. The username stays machine-friendly.
pub const TITLE: &str = "clip pal";
/// Not a PHC string, so `auth::verify_password` rejects every password.
const PASSWORD_SENTINEL: &str = "!reserved-instance-account";

/// Avatar shown for every conversation with clip pal.
///
/// Bundled with the binary: the assistant is an instance-local account with no
/// bridged profile photo, so there is nothing to fetch from WhatsApp. The API
/// caches it per chat like any other avatar.
pub const AVATAR_PNG: &[u8] = include_bytes!("../../../brand/assistant/clip-pal.png");

/// True when `username` names the reserved assistant seat.
///
/// Case-insensitive on purpose: the account is created as `clippal`, and a
/// registration that only differs in case must not slip past the reservation.
#[must_use]
pub fn is_reserved(username: &str) -> bool {
    username.eq_ignore_ascii_case(USERNAME)
}

/// Look up the assistant account, creating it on first use.
///
/// Creating lazily keeps `count_users()` at zero on a fresh instance, so the
/// first-run setup is not blocked and the assistant only becomes a real row
/// once somebody opens the conversation. Like any other account it then counts
/// toward `max_users`.
pub async fn ensure_user(state: &AppState) -> Result<User, AppError> {
    if let Some((user, hash)) = state.db.find_user_credentials(USERNAME).await? {
        return if hash == PASSWORD_SENTINEL {
            Ok(user)
        } else {
            // The reservation was added after someone already took the name.
            // Handing the seat over would hand over their mail.
            Err(AppError::conflict(
                "the clippal username belongs to another account",
            ))
        };
    }

    match state
        .db
        .create_user(
            USERNAME,
            PASSWORD_SENTINEL,
            StorageMode::Plain,
            UserRole::User,
            now_ms(),
        )
        .await
    {
        Ok(user) => Ok(user),
        // Two callers can race on the first open; the loser reads the winner's
        // row and must confirm it is really the reserved account.
        Err(error) if error.status() == StatusCode::CONFLICT => {
            let Some((user, hash)) = state.db.find_user_credentials(USERNAME).await? else {
                return Err(error);
            };
            if hash == PASSWORD_SENTINEL {
                Ok(user)
            } else {
                Err(AppError::conflict(
                    "the clippal username belongs to another account",
                ))
            }
        }
        Err(error) => Err(error),
    }
}
