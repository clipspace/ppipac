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
//! Its vault is encrypted like every other account, but the key is managed by
//! the server in a private key file (`data/assistant.key`, 0600). The server
//! unlocks it internally at startup so the assistant/engine/scheduler keep
//! working without a human PIN. Losing that key loses the assistant history.

use std::path::{Path, PathBuf};

use argon2::{Algorithm, Argon2, Params, Version};
use axum::http::StatusCode;

use crate::crypto::{self, UserKey};
use crate::error::AppError;
use crate::models::{now_ms, User, UserRole, Vault, VaultKdf};
use crate::state::AppState;
use crate::storage::{atomic_write_private, write_vault, UserPaths};

/// Username the instance reserves for its assistant.
pub const USERNAME: &str = "clippal";
/// Title of the conversation in the inbox. The username stays machine-friendly.
pub const TITLE: &str = "clip pal";
/// Not a PHC string, so `auth::verify_password` rejects every password.
const PASSWORD_SENTINEL: &str = "!reserved-instance-account";

/// Server-managed key file stored beside `server.db`.
pub const KEY_FILE: &str = "assistant.key";
/// Vault KDF parameters for the server-managed vault (Argon2id, fast startup).
const KDF_M_COST: u32 = 8_192;
const KDF_T_COST: u32 = 1;
const KDF_P_COST: u32 = 1;
const SALT_LEN: usize = 16;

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

/// Path of the server-managed assistant key file.
#[must_use]
pub fn key_path(data_dir: &Path) -> PathBuf {
    data_dir.join(KEY_FILE)
}

fn vault_aad(username: &str) -> String {
    crypto::aad(username, "assistant.vault", "dek")
}

fn derive_kek(master: &UserKey, salt: &[u8]) -> Result<UserKey, AppError> {
    let params = Params::new(KDF_M_COST, KDF_T_COST, KDF_P_COST, Some(crypto::KEY_LEN)).map_err(
        |error| AppError::internal(format_args!("invalid assistant KDF params: {error}")),
    )?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = [0_u8; crypto::KEY_LEN];
    argon
        .hash_password_into(master.as_bytes(), salt, &mut out)
        .map_err(|error| AppError::internal(format_args!("assistant KDF failed: {error}")))?;
    Ok(UserKey::new(out))
}

/// Load the server-managed master key or create it with `0600` permissions.
///
/// The file is base64 text with a trailing newline so it can be inspected by
/// an operator without being mistaken for binary data. Errors never include
/// the key material.
fn load_existing_master_key(data_dir: &Path) -> Result<UserKey, AppError> {
    let path = key_path(data_dir);
    let raw = std::fs::read_to_string(&path).map_err(|error| {
        AppError::internal(format_args!("could not read assistant key: {error}"))
    })?;
    let decoded = crypto::b64_decode(raw.trim())
        .map_err(|_| AppError::internal("assistant key file is malformed"))?;
    UserKey::from_slice(&decoded)
        .map_err(|_| AppError::internal("assistant key file has the wrong length"))
}

fn load_or_create_master_key(data_dir: &Path) -> Result<UserKey, AppError> {
    let path = key_path(data_dir);
    if path.exists() {
        return load_existing_master_key(data_dir);
    }
    std::fs::create_dir_all(data_dir)?;
    let key = UserKey::generate();
    let mut bytes = crypto::b64_encode(key.as_bytes()).into_bytes();
    bytes.push(b'\n');
    atomic_write_private(&path, &bytes)?;
    Ok(key)
}

fn create_server_vault(master: &UserKey, username: &str) -> Result<(Vault, UserKey), AppError> {
    let mut salt = [0_u8; SALT_LEN];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut salt);
    let kek = derive_kek(master, &salt)?;
    let dek = UserKey::generate();
    let wrapped = crypto::seal(
        kek.as_bytes(),
        dek.as_bytes(),
        vault_aad(username).as_bytes(),
    )
    .map_err(|error| AppError::internal(format_args!("could not wrap assistant DEK: {error}")))?;
    let vault = Vault::Encrypted {
        version: 1,
        kdf: VaultKdf {
            algo: "argon2id".to_owned(),
            kek_source: Some("server".to_owned()),
            salt_b64: crypto::b64_encode(&salt),
            m_cost: KDF_M_COST,
            t_cost: KDF_T_COST,
            p_cost: KDF_P_COST,
        },
        wrapped_dek_b64: crypto::b64_encode(&wrapped),
        verifier_b64: crypto::b64_encode(&crypto::verifier(&dek, username)),
    };
    Ok((vault, dek))
}

fn unwrap_server_vault(
    master: &UserKey,
    username: &str,
    vault: &Vault,
) -> Result<UserKey, AppError> {
    let Vault::Encrypted {
        version,
        kdf,
        wrapped_dek_b64,
        verifier_b64,
    } = vault;
    if *version != 1 || kdf.algo != "argon2id" || kdf.kek_source.as_deref() != Some("server") {
        return Err(AppError::internal("assistant vault is not server-managed"));
    }
    let salt = crypto::b64_decode(&kdf.salt_b64)
        .map_err(|_| AppError::internal("assistant vault salt is malformed"))?;
    let kek = derive_kek(master, &salt)?;
    let wrapped = crypto::b64_decode(wrapped_dek_b64)
        .map_err(|_| AppError::internal("assistant wrapped DEK is malformed"))?;
    let dek_bytes = crypto::open(kek.as_bytes(), &wrapped, vault_aad(username).as_bytes())
        .map_err(|_| AppError::internal("assistant key does not match the vault"))?;
    let dek = UserKey::from_slice(&dek_bytes)
        .map_err(|_| AppError::internal("assistant DEK has the wrong length"))?;
    let expected = crypto::b64_decode(verifier_b64)
        .map_err(|_| AppError::internal("assistant vault verifier is malformed"))?;
    let actual = crypto::verifier(&dek, username);
    if !crypto::constant_time_eq(&actual, &expected) {
        return Err(AppError::internal("assistant vault verifier mismatch"));
    }
    Ok(dek)
}

/// Load the existing server vault or create one on first use. Returns the DEK
/// and whether a new vault file was written.
fn load_or_create_vault(paths: &UserPaths, username: &str) -> Result<(UserKey, bool), AppError> {
    let data_dir = paths
        .root()
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| AppError::internal("invalid assistant data directory"))?;
    if paths.vault().exists() {
        let raw = std::fs::read(paths.vault())?;
        let value: serde_json::Value = serde_json::from_slice(&raw)
            .map_err(|_| AppError::internal("assistant vault.json is malformed"))?;
        if value.get("mode").and_then(serde_json::Value::as_str) == Some("encrypted") {
            let vault: Vault = serde_json::from_value(value)
                .map_err(|_| AppError::internal("assistant vault.json is invalid"))?;
            let master = load_existing_master_key(data_dir)?;
            let dek = unwrap_server_vault(&master, username, &vault)?;
            return Ok((dek, false));
        }
        // Legacy `{"mode":"plain"}` vault from the removed plain assistant
        // storage is replaced by the server-managed encrypted vault. Any
        // existing plaintext data is re-encrypted by the caller afterwards.
    }
    let master = load_or_create_master_key(data_dir)?;
    let (vault, dek) = create_server_vault(&master, username)?;
    write_vault(paths, &vault)?;
    Ok((dek, true))
}

/// Ensure the assistant account exists, its vault is unlocked internally, and
/// a legacy plain assistant storage has been converted to encrypted at rest.
async fn bootstrap_user(state: &AppState, user: User) -> Result<User, AppError> {
    let paths = UserPaths::new(&state.config.data_dir, USERNAME)
        .map_err(|error| AppError::internal(format_args!("invalid assistant path: {error}")))?;
    let legacy = state.db.is_legacy_plain(user.id).await?;
    // Old plain vaults deserialize as an error under the encrypted-only enum;
    // treat a legacy account as needing a fresh server-managed vault.
    let has_plain_vault = std::fs::read(paths.vault())
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|value| {
            value.get("mode").and_then(serde_json::Value::as_str) != Some("encrypted")
        });
    let (dek, created_vault) = load_or_create_vault(&paths, USERNAME)?;

    if legacy || created_vault || has_plain_vault {
        if legacy
            || has_plain_vault
            || !created_vault
            || paths.messages_db().exists()
            || paths.whatsapp_creds().exists()
        {
            state.migrate_legacy_plaintext_storage(&user, &dek).await?;
        }
        state.db.clear_legacy_plain(user.id).await?;
    }
    state.unlocks.unlock_permanent(user.id, dek);
    Ok(user)
}

/// Startup hook: convert a legacy plain `clippal` row/storage in place and
/// unlock the assistant vault for the whole process lifetime. Idempotent; does
/// nothing until the assistant account exists.
pub async fn bootstrap(state: &AppState) -> Result<Option<User>, AppError> {
    let Some((user, hash)) = state.db.find_user_credentials(USERNAME).await? else {
        return Ok(None);
    };
    if hash != PASSWORD_SENTINEL {
        return Err(AppError::conflict(
            "the clippal username belongs to another account",
        ));
    }
    let user = bootstrap_user(state, user).await?;
    Ok(Some(user))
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
            if state.unlocks.is_unlocked(user.id) && !state.db.is_legacy_plain(user.id).await? {
                Ok(user)
            } else {
                bootstrap_user(state, user).await
            }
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
        .create_user(USERNAME, PASSWORD_SENTINEL, UserRole::User, now_ms())
        .await
    {
        Ok(user) => bootstrap_user(state, user).await,
        // Two callers can race on the first open; the loser reads the winner's
        // row and must confirm it is really the reserved account.
        Err(error) if error.status() == StatusCode::CONFLICT => {
            let Some((user, hash)) = state.db.find_user_credentials(USERNAME).await? else {
                return Err(error);
            };
            if hash == PASSWORD_SENTINEL {
                bootstrap_user(state, user).await
            } else {
                Err(AppError::conflict(
                    "the clippal username belongs to another account",
                ))
            }
        }
        Err(error) => Err(error),
    }
}
