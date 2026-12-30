-- server database as created by 127e9c88; schema only.
CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        storage_mode TEXT NOT NULL CHECK(storage_mode IN ('encrypted','plain')),
        role TEXT NOT NULL DEFAULT 'user',
        created_at INTEGER NOT NULL
    );
CREATE TABLE instance (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        public_url TEXT NOT NULL,
        max_users INTEGER NOT NULL DEFAULT 0,
        setup_complete INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
CREATE TABLE sessions (
        token_hash BLOB PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
    );
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
CREATE TABLE bridge_events (
        account_id TEXT NOT NULL DEFAULT '',
        event_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        PRIMARY KEY(account_id, event_id)
    );
CREATE INDEX idx_bridge_events_received_at ON bridge_events(received_at);
CREATE TABLE whatsapp_status (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        state TEXT NOT NULL,
        phone_number TEXT,
        last_error TEXT,
        updated_at INTEGER NOT NULL
    );
CREATE TABLE bridge_accounts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        display_name TEXT NOT NULL,
        remote_account_id TEXT,
        status TEXT NOT NULL,
        capabilities TEXT NOT NULL DEFAULT '{}',
        last_error TEXT,
        last_error_code TEXT,
        credentials_version INTEGER NOT NULL DEFAULT 0,
        user_disconnected INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
CREATE INDEX idx_bridge_accounts_user ON bridge_accounts(user_id);
CREATE INDEX idx_bridge_accounts_user_source ON bridge_accounts(user_id, source);
CREATE TABLE user_preferences (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY(user_id, key)
    );
CREATE TABLE push_tokens (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'android',
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        PRIMARY KEY(user_id, token)
    );
CREATE INDEX idx_push_tokens_token ON push_tokens(token);
CREATE TABLE sms_devices (
        token_hash BLOB PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_id TEXT NOT NULL,
        label TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER,
        revoked_at INTEGER
    );
CREATE INDEX idx_sms_devices_user ON sms_devices(user_id, revoked_at);
CREATE TABLE scheduled_messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL,
        text_enc TEXT,
        text_is_enc INTEGER NOT NULL DEFAULT 0,
        media_ids_json TEXT NOT NULL DEFAULT '[]',
        reply_to TEXT,
        thread_id TEXT,
        send_at INTEGER NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        claimed_at INTEGER,
        idempotency_key TEXT,
        message_id TEXT,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        sent_at INTEGER
    );
CREATE INDEX idx_scheduled_messages_due ON scheduled_messages(status, send_at);
CREATE INDEX idx_scheduled_messages_user ON scheduled_messages(user_id, status, send_at);
CREATE UNIQUE INDEX idx_scheduled_messages_idempotency ON scheduled_messages(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE reminders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        note_enc TEXT,
        note_is_enc INTEGER NOT NULL DEFAULT 0,
        due_at INTEGER NOT NULL,
        done_at INTEGER,
        fired_at INTEGER,
        created_at INTEGER NOT NULL
    );
CREATE INDEX idx_reminders_due ON reminders(due_at) WHERE fired_at IS NULL AND done_at IS NULL;
CREATE INDEX idx_reminders_user ON reminders(user_id, done_at, due_at);
CREATE TABLE drive_accounts (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        google_email TEXT,
        refresh_token_enc BLOB NOT NULL,
        folder_id TEXT,
        connected_at INTEGER NOT NULL,
        last_backup_at INTEGER,
        last_attempt_at INTEGER,
        last_error_code TEXT,
        dirty_since INTEGER,
        auto_enabled INTEGER NOT NULL DEFAULT 1,
        include_media INTEGER NOT NULL DEFAULT 0,
        retention_keep INTEGER NOT NULL DEFAULT 10
    );
CREATE TABLE drive_oauth_states (
        state_hash BLOB PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        return_to TEXT NOT NULL,
        expires_at INTEGER NOT NULL
    );
CREATE INDEX idx_drive_oauth_states_expires ON drive_oauth_states(expires_at);
CREATE TABLE drive_backups (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        drive_file_id TEXT NOT NULL,
        name TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );
CREATE INDEX idx_drive_backups_user ON drive_backups(user_id, created_at DESC);
CREATE TABLE drive_media_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        prompt_dismissed INTEGER NOT NULL DEFAULT 0,
        media_enabled INTEGER NOT NULL DEFAULT 1,
        paused INTEGER NOT NULL DEFAULT 0,
        disconnecting INTEGER NOT NULL DEFAULT 0,
        media_folder_id TEXT,
        owner_tag TEXT,
        scan_needed INTEGER NOT NULL DEFAULT 1,
        last_scan_at INTEGER,
        hold_reason TEXT,
        hold_until INTEGER,
        hold_attempts INTEGER NOT NULL DEFAULT 0,
        mass_delete_since INTEGER,
        last_uploaded_at INTEGER
    );
CREATE TABLE drive_media (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        media_id TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending',
        drive_file_id TEXT,
        salt BLOB,
        session_enc BLOB,
        plain_size INTEGER NOT NULL,
        cipher_size INTEGER,
        uploaded_bytes INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT,
        md5 TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER,
        sort_at INTEGER NOT NULL,
        uploaded_at INTEGER,
        updated_at INTEGER NOT NULL,
        last_error_code TEXT,
        PRIMARY KEY(user_id, media_id)
    );
CREATE INDEX idx_drive_media_queue ON drive_media(user_id, state, sort_at DESC);
CREATE TABLE drive_media_deletions (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        drive_file_id TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER,
        created_at INTEGER NOT NULL,
        PRIMARY KEY(user_id, drive_file_id)
    );
