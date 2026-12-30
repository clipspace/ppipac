//! Databases from before the Drive work open with this version, twice.
//!
//! The fixtures hold only the schema, taken from the `CREATE` statements of
//! those commits. The rows are made up.

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::SqlitePool;

use crate::config::Config;
use crate::crypto::{self, UserKey};
use crate::db::Database;
use crate::storage::{MediaBackupVerdict, StorageManager, UserPaths};

const USER: &str = "11111111-1111-4111-8111-111111111111";
const CHAT: &str = "22222222-2222-4222-8222-222222222222";
const FILE: &str = "33333333-3333-4333-8333-333333333333";
const MESSAGE: &str = "44444444-4444-4444-8444-444444444444";

/// Schema objects with their columns, however the columns came to be.
type Shape = Vec<(String, String, Vec<String>)>;

async fn pool(path: &std::path::Path) -> SqlitePool {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true);
    SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .expect("pool")
}

async fn shape(path: &std::path::Path) -> Shape {
    let pool = pool(path).await;
    let objects: Vec<(String, String)> = sqlx::query_as(
        "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
    )
    .fetch_all(&pool)
    .await
    .expect("objects");
    let mut shape = Vec::new();
    for (kind, name) in objects {
        let mut columns: Vec<String> = sqlx::query_scalar(
            "SELECT name || ' ' || type || ' ' || \"notnull\" || ' ' || COALESCE(dflt_value, '') \
             FROM pragma_table_info(?)",
        )
        .bind(&name)
        .fetch_all(&pool)
        .await
        .expect("columns");
        columns.sort();
        shape.push((kind, name, columns));
    }
    pool.close().await;
    shape
}

async fn create(path: &std::path::Path, schema: &str, rows: &[&str]) {
    let pool = pool(path).await;
    sqlx::raw_sql(schema).execute(&pool).await.expect("schema");
    for row in rows {
        sqlx::query(row).execute(&pool).await.expect(row);
    }
    pool.close().await;
}

async fn migrates(server: &str, messages: &str) {
    let dir = tempfile::tempdir().expect("dir");
    let config = Config::test(dir.path());
    config.ensure_data_dirs().expect("dirs");
    let user = format!(
        "INSERT INTO users (id, username, password_hash, storage_mode, role, created_at) \
         VALUES ('{USER}', 'alice', 'x', 'encrypted', 'owner', 1)"
    );
    let link = format!(
        "INSERT INTO drive_accounts (user_id, refresh_token_enc, connected_at, include_media) \
         VALUES ('{USER}', x'01', 1, 1)"
    );
    let archive = format!(
        "INSERT INTO drive_backups (id, user_id, drive_file_id, name, size, sha256, created_at) \
         VALUES ('{MESSAGE}', '{USER}', 'remote', 'n', 5, 's', 1)"
    );
    create(&config.database_path(), server, &[&user, &link, &archive]).await;

    let key = UserKey::generate();
    let paths = UserPaths::new(dir.path(), "alice").expect("paths");
    paths.ensure().expect("user dirs");
    let vault = serde_json::from_value(serde_json::json!({
        "mode": "encrypted", "version": 1,
        "kdf": {"algo": "argon2id", "salt_b64": crypto::b64_encode(&[7; 16]),
                "m_cost": 65_536, "t_cost": 3, "p_cost": 1},
        "wrapped_dek_b64": crypto::b64_encode(&[9; 72]),
        "verifier_b64": crypto::b64_encode(&crypto::verifier(&key, "alice")),
    }))
    .expect("vault");
    crate::storage::write_vault(&paths, &vault).expect("write vault");
    let chat = format!(
        "INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES ('{CHAT}', 'c', 'direct', 1, 1)"
    );
    let file = format!(
        "INSERT INTO media (id, kind, mime_type, size_bytes, created_at) \
         VALUES ('{FILE}', 'image', 'image/png', 3, 1)"
    );
    let message = format!(
        "INSERT INTO messages (id, chat_id, direction, kind, timestamp, status, created_at, media_id) \
         VALUES ('{MESSAGE}', '{CHAT}', 'incoming', 'image', 1, 'sent', 1, '{FILE}')"
    );
    create(&paths.messages_db(), messages, &[&chat, &file, &message]).await;

    let mut seen: Vec<[Shape; 2]> = Vec::new();
    for _ in 0..2 {
        let db = Database::connect(&config).await.expect("migrate server.db");
        let id = uuid::Uuid::parse_str(USER).expect("id");
        let user = db.find_user_by_id(id).await.expect("db").expect("user");
        assert!(db.get_drive_account(id).await.expect("db").is_some());
        assert_eq!(db.list_drive_backup_records(id).await.expect("db").len(), 1);
        assert!(db.drive_media_settings(id).await.expect("db").media_enabled);
        assert!(db.latest_restore(id).await.expect("db").is_none());
        let storages = StorageManager::new(dir.path().to_owned());
        let storage = storages
            .open(&user, Some(key.clone()))
            .await
            .expect("migrate messages.db");
        let inventory = storage
            .media_backup_inventory(None)
            .await
            .expect("inventory");
        assert!(inventory.deleted.is_empty());
        let file = uuid::Uuid::parse_str(FILE).expect("id");
        assert_eq!(inventory.items[&file].verdict, MediaBackupVerdict::Allowed);
        storage.pool().close().await;
        db.close().await;
        seen.push([
            shape(&config.database_path()).await,
            shape(&paths.messages_db()).await,
        ]);
    }
    assert_eq!(seen[0], seen[1], "the second start changes nothing");

    // The same result as a database that was created by this version.
    let fresh = tempfile::tempdir().expect("dir");
    let config = Config::test(fresh.path());
    config.ensure_data_dirs().expect("dirs");
    Database::connect(&config).await.expect("new").close().await;
    let created = shape(&config.database_path()).await;
    let missing: Vec<_> = created
        .iter()
        .filter(|object| object.1.contains("drive") && !seen[0][0].contains(object))
        .collect();
    assert!(missing.is_empty(), "{missing:?}");
}

#[tokio::test]
async fn a_server_without_the_media_backup_is_migrated() {
    migrates(
        include_str!("testdata/schema-98d4ac4e-server.sql"),
        include_str!("testdata/schema-98d4ac4e-messages.sql"),
    )
    .await;
}

#[tokio::test]
async fn a_server_with_the_first_media_backup_is_migrated() {
    migrates(
        include_str!("testdata/schema-127e9c88-server.sql"),
        include_str!("testdata/schema-127e9c88-messages.sql"),
    )
    .await;
}
