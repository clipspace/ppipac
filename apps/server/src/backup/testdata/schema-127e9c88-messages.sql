-- messages database as created by 127e9c88; schema only.
CREATE TABLE chats (
        id TEXT PRIMARY KEY,
        remote_id TEXT,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        avatar_url TEXT,
        last_message_at INTEGER,
        unread_count INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        muted INTEGER NOT NULL DEFAULT 0,
        notification_level TEXT NOT NULL DEFAULT 'all',
        muted_until INTEGER,
        source TEXT NOT NULL DEFAULT 'whatsapp',
        account_id TEXT,
        needs_send INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        labels TEXT NOT NULL DEFAULT '[]',
        draft TEXT,
        snoozed_until INTEGER,
        left_at INTEGER,
        title_custom INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
CREATE TABLE media (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_name TEXT,
        size_bytes INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duration_ms INTEGER,
        sha256 TEXT,
        view_once INTEGER NOT NULL DEFAULT 0,
        viewed_at INTEGER,
        thumbnail_available INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER,
        revealed_at INTEGER,
        ephemeral INTEGER NOT NULL DEFAULT 0,
        voice_note INTEGER NOT NULL DEFAULT 0,
        waveform TEXT,
        transcription TEXT,
        transcription_status TEXT,
        created_at INTEGER NOT NULL
    );
CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        remote_id TEXT,
        client_id TEXT,
        sender_id TEXT,
        sender_name TEXT,
        sender_avatar TEXT,
        direction TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT,
        text_enc INTEGER NOT NULL DEFAULT 0,
        mentions TEXT,
        mentions_enc INTEGER NOT NULL DEFAULT 0,
        timestamp INTEGER NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT 0,
        edited_at INTEGER,
        deleted_at INTEGER,
        deleted_reason TEXT,
        hidden_at INTEGER,
        view_once INTEGER NOT NULL DEFAULT 0,
        viewed_at INTEGER,
        reply_to TEXT,
        reactions TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        raw_metadata TEXT,
        raw_metadata_enc INTEGER NOT NULL DEFAULT 0,
        poll_json TEXT,
        poll_enc INTEGER NOT NULL DEFAULT 0,
        thread_id TEXT,
        source TEXT NOT NULL DEFAULT 'whatsapp',
        account_id TEXT,
        revealed_at INTEGER,
        starred INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        media_id TEXT REFERENCES media(id),
        UNIQUE(chat_id, remote_id)
    );
CREATE TABLE contacts (
        id TEXT PRIMARY KEY,
        remote_id TEXT UNIQUE,
        name TEXT,
        nickname TEXT,
        phone_number TEXT,
        avatar_url TEXT,
        updated_at INTEGER NOT NULL
    );
CREATE TABLE chat_participants (
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        remote_id TEXT NOT NULL,
        name TEXT,
        phone_number TEXT,
        admin TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, remote_id)
    );
CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
CREATE TABLE rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        position INTEGER NOT NULL DEFAULT 0,
        conditions TEXT NOT NULL,
        conditions_enc INTEGER NOT NULL DEFAULT 0,
        actions TEXT NOT NULL,
        actions_enc INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
CREATE TABLE rule_runs (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        matched INTEGER NOT NULL,
        actions TEXT NOT NULL DEFAULT '[]',
        error_code TEXT,
        at INTEGER NOT NULL,
        UNIQUE(rule_id, message_id)
    );
CREATE TABLE message_reads (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        reader_remote_id TEXT NOT NULL,
        reader_name TEXT,
        read_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, reader_remote_id)
    );
CREATE TABLE chat_aliases (
        remote_id TEXT NOT NULL,
        canonical_remote_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'whatsapp',
        account_id TEXT,
        created_at INTEGER NOT NULL
    );
CREATE TABLE chat_deletions (
        chat_id TEXT PRIMARY KEY,
        account_id TEXT,
        deleted_at INTEGER NOT NULL
    );
CREATE TABLE sms_devices (
        device_id TEXT PRIMARY KEY,
        token_hash BLOB NOT NULL,
        label TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER,
        revoked_at INTEGER
    );
CREATE TABLE sms_commands (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        client_id TEXT,
        "to" TEXT NOT NULL,
        body TEXT NOT NULL,
        body_enc INTEGER NOT NULL DEFAULT 0,
        subscription_id INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        provider_id TEXT,
        created_at INTEGER NOT NULL,
        claimed_at INTEGER,
        lease_expires_at INTEGER,
        acked_at INTEGER,
        updated_at INTEGER NOT NULL
    );
CREATE INDEX idx_messages_chat_timestamp ON messages(chat_id, timestamp DESC);
CREATE INDEX idx_messages_media_id ON messages(media_id);
CREATE INDEX idx_messages_chat_updated ON messages(chat_id, updated_at);
CREATE UNIQUE INDEX idx_messages_chat_client_id ON messages(chat_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX idx_messages_chat_remote_id ON messages(chat_id, remote_id) WHERE remote_id IS NOT NULL;
CREATE INDEX idx_messages_updated ON messages(updated_at);
CREATE INDEX idx_chats_last_message_at ON chats(last_message_at DESC);
CREATE INDEX idx_chats_updated ON chats(updated_at);
CREATE INDEX idx_chats_source_account ON chats(source, account_id);
CREATE UNIQUE INDEX idx_chats_account_remote ON chats(COALESCE(account_id, ''), remote_id) WHERE remote_id IS NOT NULL;
CREATE UNIQUE INDEX idx_chat_aliases_account_remote ON chat_aliases(COALESCE(account_id, ''), remote_id);
CREATE INDEX idx_chat_deletions_deleted ON chat_deletions(deleted_at);
CREATE INDEX idx_messages_source_account ON messages(source, account_id);
CREATE INDEX idx_messages_starred ON messages(starred) WHERE starred = 1;
CREATE INDEX idx_media_viewed_at ON media(viewed_at);
CREATE INDEX idx_contacts_updated ON contacts(updated_at);
CREATE INDEX idx_rules_position ON rules(position, created_at);
CREATE INDEX idx_rule_runs_rule_at ON rule_runs(rule_id, at DESC);
CREATE INDEX idx_rule_runs_message ON rule_runs(message_id);
CREATE INDEX idx_message_reads_message ON message_reads(message_id, read_at);
CREATE INDEX idx_sms_commands_device_status ON sms_commands(device_id, status, created_at);
CREATE INDEX idx_sms_commands_message ON sms_commands(message_id);
