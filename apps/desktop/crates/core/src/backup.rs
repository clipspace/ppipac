//! Backup policy decisions and copy for the desktop client.
//!
//! Backups live only in the user's own Google Drive. Older servers kept a
//! legacy archive on the server itself; `/api/v1/backup/server/{status,move,
//! delete}` forces that archive to be moved to a verified fresh Drive backup
//! or explicitly deleted before the app is usable. Mirrors web
//! `lib/server-backup.ts` and mobile `lib/server-backup.ts`.

use crate::error::CoreError;
use crate::models::ServerBackupStatus;

/// Error copy mirrored from web/mobile `backup.server.*` / `settings.serverBackup.*`.
pub const COPY_TITLE: &str = "Server backups are no longer supported";
pub const COPY_BODY: &str = "Backups are only stored in your own Google Drive. This server no longer keeps copies of your messages or files. Move the existing server backup to Google Drive or delete it to continue.";
pub const COPY_MOVE_TO_DRIVE: &str = "Move to Google Drive";
pub const COPY_CONNECT_AND_MOVE: &str = "Connect Google Drive and move";
pub const COPY_MOVING: &str = "Moving to Google Drive…";
pub const COPY_DELETE_ACTION: &str = "Delete server backup";
pub const COPY_DELETING: &str = "Deleting…";
pub const COPY_DELETE_CONFIRM_TITLE: &str = "Delete the server backup?";
pub const COPY_DELETE_CONFIRM_BODY: &str = "This permanently deletes the backup files from this server. It cannot be undone. If you want to keep a copy, move the files to Google Drive first.";
pub const COPY_DELETE_CONFIRM_ACTION: &str = "Delete permanently";
pub const COPY_MOVED: &str = "Server backup moved to Google Drive.";
pub const COPY_DELETED: &str = "Server backup deleted.";
pub const COPY_EXPORT_BLOCKED: &str =
    "Export is blocked until the server backup is moved to Google Drive or deleted.";
pub const DRIVE_POLICY_LEDE: &str = "Encrypted backups of your messages and files live in your own Google Drive. ppipac keeps no backups on the server; there is no backup until you connect Google Drive.";
pub const DRIVE_PRIVACY: &str = "Google gets encrypted files with meaningless names, stored in the ppipac-backups folder. It can see your Google account, how many files there are, roughly how big they are and when they were uploaded. The name of a message backup also contains your ppipac username and the date.";
pub const DRIVE_PLAIN_TITLE: &str = "Encrypted backups need an encrypted vault";
pub const DRIVE_PLAIN_BODY: &str = "This account uses plain storage, so Google Drive backup is unavailable. Encrypted backups require an account with an encrypted vault.";
pub const DRIVE_NOT_CONFIGURED_TITLE: &str =
    "Google Drive backup isn't configured on the server yet";
pub const DRIVE_NOT_CONFIGURED_BODY: &str = "An administrator must register a Google OAuth app and set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and BACKUP_TOKEN_KEY on the server before you can connect Drive.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServerBackupActionMode {
    /// Drive is configured but not connected yet: start OAuth first.
    Connect,
    /// The server can move the archive now (uploads and verifies first).
    Move,
    /// The vault must be unlocked before a move can start.
    Unlock,
    /// Plain mode, Drive not configured, or the server says it cannot move.
    Blocked,
}

impl ServerBackupActionMode {
    #[must_use]
    pub fn is_blocked(self) -> bool {
        matches!(self, Self::Blocked)
    }
}

/// Older servers predate the legacy server-backup endpoints (404/405).
#[must_use]
pub fn is_server_backup_unsupported_error(error: &CoreError) -> bool {
    matches!(error, CoreError::NotFound) || matches!(error.http_status(), Some(404 | 405))
}

/// The export route answers 409 `server_backup_pending` while a legacy server
/// backup still exists. Some older bodies carry the code alone.
#[must_use]
pub fn is_server_backup_pending_error(error: &CoreError) -> bool {
    if is_server_backup_unsupported_error(error) {
        return false;
    }
    let code = error
        .code()
        .map(str::trim)
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if code != "server_backup_pending" {
        return false;
    }
    match error.http_status() {
        None | Some(409) => true,
        _ => false,
    }
}

fn code_of(error: &CoreError) -> String {
    error.code().unwrap_or("").trim().to_ascii_lowercase()
}

/// Friendly, stable error copy for a failed backup action.
#[must_use]
pub fn server_backup_error_message(error: &CoreError) -> String {
    let known = match code_of(error).as_str() {
        "drive_not_configured" => Some("Google Drive backup is not configured on this server yet. You can only delete the server backup."),
        "plain_mode" | "plain_mode_unsupported" => Some("Google Drive backup is only available for encrypted vaults. This server backup can only be deleted."),
        "vault_locked" | "locked" => Some("Unlock the ppipac vault first, then try again."),
        "drive_not_connected" => Some("Connect Google Drive first, then try moving the backup again."),
        "reconnect_required" | "drive_auth_failed" => Some("Google Drive needs to be reconnected. Connect Google Drive again."),
        "upload_failed" | "drive_upload_failed" => Some("The backup could not be uploaded to Google Drive. Nothing was deleted; try again."),
        "verify_failed" => Some("The uploaded backup could not be verified. Nothing was deleted; try again."),
        "no_pending_backup" => Some("There is no server backup left to move."),
        "confirm_required" => Some("Confirm the deletion first."),
        "server_backup_pending" => Some(COPY_EXPORT_BLOCKED),
        "unauthorized" | "session_expired" => Some("Your session has ended. Sign in again."),
        "cannot_move" => Some("This server backup can't be moved to Google Drive right now."),
        _ => None,
    };
    if let Some(copy) = known {
        return copy.to_owned();
    }
    if error.is_network_or_server_failure() {
        return "The server cannot be reached. Check your connection and try again.".to_owned();
    }
    if matches!(error, CoreError::NotFound) {
        "The server backup could not be resolved. Try again.".to_owned()
    } else {
        "Something went wrong with the server backup. Try again.".to_owned()
    }
}

/// Friendly error copy for Drive connect / status / run.
#[must_use]
pub fn drive_error_message(error: &CoreError) -> String {
    let known = match code_of(error).as_str() {
        "drive_not_configured" => Some("Google Drive backup is not configured on this server yet."),
        "plain_mode" | "plain_mode_unsupported" => {
            Some("Google Drive backup is only available for encrypted vaults.")
        }
        "vault_locked" | "locked" => {
            Some("Unlock the ppipac vault first, then try the backup again.")
        }
        "drive_not_connected" => Some("Connect Google Drive first."),
        "reconnect_required"
        | "google_reconnect_required"
        | "invalid_grant"
        | "drive_auth_failed" => {
            Some("Google Drive needs to be reconnected. Connect Google Drive again.")
        }
        "drive_unavailable" => {
            Some("Google Drive is not reachable right now. Try again in a moment.")
        }
        "drive_rate_limited" => {
            Some("Google Drive rate-limited the request. Wait a moment and try again.")
        }
        "drive_upload_failed" | "archive_failed" => {
            Some("The encrypted backup could not be uploaded to Google Drive.")
        }
        "unauthorized" | "session_expired" => Some("Your session has ended. Sign in again."),
        _ => None,
    };
    if let Some(copy) = known {
        return copy.to_owned();
    }
    if error.is_network_or_server_failure() {
        return "The server cannot be reached. Check your connection and try again.".to_owned();
    }
    "Something went wrong with Google Drive backup. Try again.".to_owned()
}

/// What the primary gate/settings action should do for the current status.
#[must_use]
pub fn server_backup_action_mode(
    status: Option<&ServerBackupStatus>,
    plain_mode: bool,
) -> ServerBackupActionMode {
    let Some(status) = status else {
        return ServerBackupActionMode::Blocked;
    };
    if !status.pending {
        return ServerBackupActionMode::Blocked;
    }
    if plain_mode || status.plain_mode == Some(true) {
        return ServerBackupActionMode::Blocked;
    }
    if !status.drive_configured {
        return ServerBackupActionMode::Blocked;
    }
    if status.vault_locked == Some(true) {
        return ServerBackupActionMode::Unlock;
    }
    if !status.drive_connected {
        return ServerBackupActionMode::Connect;
    }
    if status.can_move {
        ServerBackupActionMode::Move
    } else {
        ServerBackupActionMode::Blocked
    }
}

/// Reason shown above the disabled move button for a blocked status.
#[must_use]
pub fn server_backup_block_reason(
    status: Option<&ServerBackupStatus>,
    plain_mode: bool,
) -> Option<String> {
    let status = status?;
    if !status.pending {
        return None;
    }
    if plain_mode || status.plain_mode == Some(true) {
        return Some(
            "Google Drive backup is only available for encrypted vaults. This server backup can only be deleted."
                .to_owned(),
        );
    }
    if !status.drive_configured {
        return Some(
            "Google Drive backup is not configured on this server yet. You can only delete the server backup."
                .to_owned(),
        );
    }
    if status.vault_locked == Some(true) {
        return Some("Unlock the ppipac vault first, then try again.".to_owned());
    }
    if !status.drive_connected {
        return None;
    }
    if !status.can_move {
        return Some("This server backup can't be moved to Google Drive right now.".to_owned());
    }
    None
}

/// Whether a pending backup can be moved without asking the user anything.
#[must_use]
pub fn should_auto_move_server_backup(
    status: Option<&ServerBackupStatus>,
    plain_mode: bool,
) -> bool {
    let Some(status) = status else {
        return false;
    };
    status.pending
        && !plain_mode
        && status.plain_mode != Some(true)
        && status.drive_configured
        && status.drive_connected
        && status.can_move
        && status.vault_locked != Some(true)
}

/// The forced gate is open only for an unlocked workspace with pending files.
#[must_use]
pub fn server_backup_gate_open(
    workspace_visible: bool,
    status: Option<&ServerBackupStatus>,
) -> bool {
    workspace_visible && status.is_some_and(|status| status.pending)
}

/// Compact human size for file summaries.
#[must_use]
pub fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1024.0 && unit + 1 < UNITS.len() {
        value /= 1024.0;
        unit += 1;
    }
    if value >= 10.0 || (value - value.round()).abs() < 0.05 {
        format!("{value:.0} {}", UNITS[unit])
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

/// "3 files · 1.2 MB" summary used by the gate and settings card.
#[must_use]
pub fn server_backup_summary(status: &ServerBackupStatus) -> String {
    let count = status.files.len();
    let size = format_bytes(status.total_bytes);
    format!("{count} files · {size}")
}

/// Only follow Google's exact HTTPS OAuth page from the server-supplied
/// `auth_url`. Mirrors web `isSafeDriveAuthUrl`: credentials, non-default
/// ports, other hosts and other paths are rejected.
#[must_use]
pub fn is_safe_drive_auth_url(raw: &str) -> bool {
    const HOSTS: [&str; 2] = ["accounts.google.com", "oauth2.google.com"];
    const PATHS: [&str; 3] = ["/o/oauth2/v2/auth", "/o/oauth2/auth", "/auth"];
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let Ok(url) = url::Url::parse(trimmed) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if url.port().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    HOSTS.contains(&host.to_ascii_lowercase().as_str()) && PATHS.contains(&url.path())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ServerBackupFile;

    fn pending() -> ServerBackupStatus {
        ServerBackupStatus {
            pending: true,
            files: vec![
                ServerBackupFile {
                    name: "messages.db.bak-1".to_owned(),
                    size_bytes: 2048,
                    modified_at: Some("2026-12-30T10:00:00Z".to_owned()),
                },
                ServerBackupFile {
                    name: "messages.db.bak-2".to_owned(),
                    size_bytes: 1024,
                    modified_at: None,
                },
            ],
            total_bytes: 3072,
            drive_configured: true,
            drive_connected: true,
            can_move: true,
            vault_locked: Some(false),
            plain_mode: Some(false),
        }
    }

    #[test]
    fn parses_status_and_ignores_missing_optional_fields() {
        let status: ServerBackupStatus = serde_json::from_value(serde_json::json!({
            "pending": true,
            "files": [{"name": "messages.db.bak-1", "size_bytes": 10, "modified_at": "2026-12-30T10:00:00Z"}],
            "total_bytes": 10,
            "drive_configured": true,
            "drive_connected": false,
            "can_move": false
        }))
        .expect("status");
        assert!(status.pending);
        assert_eq!(status.files.len(), 1);
        assert_eq!(status.files[0].size_bytes, 10);
        assert_eq!(status.vault_locked, None);
        assert_eq!(status.plain_mode, None);
        assert_eq!(status.signature(), "messages.db.bak-1:10");
        assert_eq!(ServerBackupStatus::empty().signature(), "");
    }

    #[test]
    fn action_mode_matches_web_and_mobile_rules() {
        let mut status = pending();
        assert_eq!(
            server_backup_action_mode(Some(&status), false),
            ServerBackupActionMode::Move
        );
        assert_eq!(server_backup_block_reason(Some(&status), false), None);
        assert!(should_auto_move_server_backup(Some(&status), false));

        status.drive_connected = false;
        assert_eq!(
            server_backup_action_mode(Some(&status), false),
            ServerBackupActionMode::Connect
        );
        assert_eq!(server_backup_block_reason(Some(&status), false), None);
        assert!(!should_auto_move_server_backup(Some(&status), false));

        status.vault_locked = Some(true);
        assert_eq!(
            server_backup_action_mode(Some(&status), false),
            ServerBackupActionMode::Unlock
        );
        assert!(server_backup_block_reason(Some(&status), false)
            .expect("reason")
            .contains("Unlock"));

        status.vault_locked = Some(false);
        status.drive_connected = true;
        status.can_move = false;
        assert_eq!(
            server_backup_action_mode(Some(&status), false),
            ServerBackupActionMode::Blocked
        );
        assert!(server_backup_block_reason(Some(&status), false)
            .expect("reason")
            .contains("can't be moved"));

        let mut plain = pending();
        plain.plain_mode = Some(true);
        assert_eq!(
            server_backup_action_mode(Some(&plain), false),
            ServerBackupActionMode::Blocked
        );
        assert!(server_backup_block_reason(Some(&plain), false)
            .expect("reason")
            .contains("encrypted vaults"));

        let mut unconfigured = pending();
        unconfigured.drive_configured = false;
        assert_eq!(
            server_backup_action_mode(Some(&unconfigured), false),
            ServerBackupActionMode::Blocked
        );
        assert!(server_backup_block_reason(Some(&unconfigured), false)
            .expect("reason")
            .contains("not configured"));

        let mut idle = pending();
        idle.pending = false;
        assert_eq!(
            server_backup_action_mode(Some(&idle), false),
            ServerBackupActionMode::Blocked
        );
        assert_eq!(server_backup_block_reason(Some(&idle), false), None);
        assert_eq!(
            server_backup_action_mode(None, false),
            ServerBackupActionMode::Blocked
        );
    }

    #[test]
    fn gate_opens_only_for_unlocked_pending_status() {
        let status = pending();
        assert!(server_backup_gate_open(true, Some(&status)));
        assert!(!server_backup_gate_open(false, Some(&status)));
        assert!(!server_backup_gate_open(true, None));
        let mut idle = status;
        idle.pending = false;
        assert!(!server_backup_gate_open(true, Some(&idle)));
    }

    #[test]
    fn unsupported_and_pending_errors_are_classified() {
        assert!(is_server_backup_unsupported_error(&CoreError::NotFound));
        assert!(is_server_backup_unsupported_error(&CoreError::Http {
            status: 405,
            code: "request_failed".to_owned(),
            message: String::new(),
        }));
        assert!(!is_server_backup_unsupported_error(&CoreError::Conflict {
            code: "server_backup_pending".to_owned(),
            message: "pending".to_owned(),
        }));

        let pending_error = CoreError::Conflict {
            code: "server_backup_pending".to_owned(),
            message: "pending".to_owned(),
        };
        assert!(is_server_backup_pending_error(&pending_error));
        assert_eq!(
            server_backup_error_message(&pending_error),
            COPY_EXPORT_BLOCKED
        );
        assert!(!is_server_backup_pending_error(&CoreError::Http {
            status: 500,
            code: "server_backup_pending".to_owned(),
            message: "pending".to_owned(),
        }));
        assert!(!is_server_backup_pending_error(&CoreError::NotFound));
    }

    #[test]
    fn error_copy_covers_policy_codes_and_transport_failures() {
        let cases = [
            (
                CoreError::Conflict {
                    code: "drive_not_configured".to_owned(),
                    message: String::new(),
                },
                "not configured",
            ),
            (
                CoreError::Conflict {
                    code: "plain_mode_unsupported".to_owned(),
                    message: String::new(),
                },
                "encrypted vaults",
            ),
            (
                CoreError::Conflict {
                    code: "vault_locked".to_owned(),
                    message: String::new(),
                },
                "Unlock",
            ),
            (
                CoreError::Conflict {
                    code: "drive_not_connected".to_owned(),
                    message: String::new(),
                },
                "Connect Google Drive",
            ),
            (
                CoreError::Conflict {
                    code: "upload_failed".to_owned(),
                    message: String::new(),
                },
                "Nothing was deleted",
            ),
            (
                CoreError::Conflict {
                    code: "verify_failed".to_owned(),
                    message: String::new(),
                },
                "could not be verified",
            ),
            (
                CoreError::Conflict {
                    code: "no_pending_backup".to_owned(),
                    message: String::new(),
                },
                "no server backup",
            ),
            (
                CoreError::Conflict {
                    code: "confirm_required".to_owned(),
                    message: String::new(),
                },
                "Confirm",
            ),
        ];
        for (error, needle) in cases {
            let copy = server_backup_error_message(&error);
            assert!(copy.contains(needle), "{error:?} -> {copy}");
        }
        let offline = server_backup_error_message(&CoreError::Network("down".to_owned()));
        assert!(offline.contains("cannot be reached"));
        let unauthorized = server_backup_error_message(&CoreError::Unauthorized);
        assert!(unauthorized.contains("session has ended"));

        let drive = drive_error_message(&CoreError::Conflict {
            code: "reconnect_required".to_owned(),
            message: String::new(),
        });
        assert!(drive.contains("reconnected"));
        let drive_not_connected = drive_error_message(&CoreError::Conflict {
            code: "drive_not_connected".to_owned(),
            message: String::new(),
        });
        assert!(drive_not_connected.contains("Connect Google Drive"));

        let upload_502 = CoreError::Http {
            status: 502,
            code: "upload_failed".to_owned(),
            message: "upstream".to_owned(),
        };
        assert!(server_backup_error_message(&upload_502).contains("Nothing was deleted"));
        let verify_502 = CoreError::Http {
            status: 502,
            code: "verify_failed".to_owned(),
            message: "upstream".to_owned(),
        };
        assert!(server_backup_error_message(&verify_502).contains("could not be verified"));
        let unknown_502 = CoreError::Http {
            status: 502,
            code: "bad_gateway".to_owned(),
            message: String::new(),
        };
        assert!(server_backup_error_message(&unknown_502).contains("cannot be reached"));
    }

    #[test]
    fn auth_url_validation_requires_exact_google_oauth_allowlist() {
        assert!(is_safe_drive_auth_url(
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=abc"
        ));
        assert!(is_safe_drive_auth_url(
            "https://oauth2.google.com/o/oauth2/auth"
        ));
        assert!(is_safe_drive_auth_url("https://accounts.google.com/auth"));
        assert!(!is_safe_drive_auth_url(
            "http://accounts.google.com/o/oauth2/v2/auth"
        ));
        assert!(!is_safe_drive_auth_url(
            "https://accounts.google.com/o/oauth2/v2/auth/extra"
        ));
        assert!(!is_safe_drive_auth_url("https://accounts.google.com/evil"));
        assert!(!is_safe_drive_auth_url(
            "https://accounts.google.com.evil.test/o/oauth2/v2/auth"
        ));
        assert!(!is_safe_drive_auth_url(
            "https://evil.test/o/oauth2/v2/auth"
        ));
        assert!(!is_safe_drive_auth_url(
            "https://user:pass@accounts.google.com/o/oauth2/v2/auth"
        ));
        assert!(!is_safe_drive_auth_url(
            "https://accounts.google.com:8443/o/oauth2/v2/auth"
        ));
        assert!(!is_safe_drive_auth_url("http://127.0.0.1:8080/oauth"));
        assert!(!is_safe_drive_auth_url(""));
        assert!(!is_safe_drive_auth_url("javascript:alert(1)"));
        assert!(!is_safe_drive_auth_url("not a url"));
        assert!(!is_safe_drive_auth_url("file:///etc/passwd"));
    }

    #[test]
    fn formatting_and_summary_are_stable() {
        let status = pending();
        assert_eq!(server_backup_summary(&status), "2 files · 3 KB");
        assert_eq!(format_bytes(0), "0 B");
        assert_eq!(format_bytes(1023), "1023 B");
        assert_eq!(format_bytes(1024), "1 KB");
        assert_eq!(format_bytes(1536), "1.5 KB");
        assert_eq!(format_bytes(10 * 1024 * 1024), "10 MB");
    }
}
