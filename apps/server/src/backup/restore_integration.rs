//! The restore from Google Drive from end to end, against the fake Drive of
//! the media backup.

use super::super::super::restore::tests_hook;
use super::*;
use crate::storage::MediaBackupReadError;

impl Media {
    /// Another server with the same Google project and the same Drive.
    async fn another(&self) -> Self {
        Self {
            server: google_server(&self.mock).await,
            fake: Arc::clone(&self.fake),
            mock: self.mock.clone(),
            now: self.now.clone(),
        }
    }

    /// A new process over the data of this one, which counts as crashed.
    async fn restarted(&self) -> Self {
        let data_dir = self.server.data_dir().to_owned();
        let mock = self.mock.clone();
        let server = TestServer::with_config(move |config| {
            *config = Config::test(&data_dir);
            config.scheduler_enabled = false;
            config.backup_worker_enabled = false;
            configure_google(config, &mock);
        });
        Self {
            server: server.await,
            fake: Arc::clone(&self.fake),
            mock: self.mock.clone(),
            now: self.now.clone(),
        }
    }

    async fn call(
        &self,
        person: &Person,
        method: Method,
        path: &str,
        body: Value,
    ) -> (StatusCode, Value) {
        let uri = format!("/api/v1/backup/drive/restore/{path}");
        let token = Some(person.token.as_str());
        let request = if method == Method::GET {
            get_request(&uri, &person.token)
        } else {
            json_request(method, &uri, &body, token)
        };
        self.server.json(request).await
    }

    async fn restore(&self, person: &Person) -> Value {
        let (status, body) = self.call(person, Method::GET, "status", Value::Null).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["restore"].clone()
    }

    async fn start(
        &self,
        person: &Person,
        backup: &str,
        key: &UserKey,
        replace: bool,
    ) -> (StatusCode, Value) {
        let body = json!({
            "backup_id": backup,
            "dek_b64": crypto::b64_encode(key.as_bytes()),
            "vault": vault_with(key, &person.user.username),
            "replace_existing": replace,
        });
        self.call(person, Method::POST, "start", body).await
    }

    /// Start and wait until the messages are there or the restore has failed.
    async fn replace(&self, person: &Person, backup: &str, key: &UserKey) -> Value {
        let (status, body) = self.start(person, backup, key, true).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        self.until(person, |restore| {
            restore["phase"] == "files" || restore["active"] == false
        })
        .await
    }

    async fn until(&self, person: &Person, done: impl Fn(&Value) -> bool) -> Value {
        for _ in 0..6000 {
            let restore = self.restore(person).await;
            if done(&restore) {
                return restore;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!(
            "the restore does not get on: {}",
            self.restore(person).await
        );
    }

    /// Back up everything now. Returns the id of the archive.
    async fn back_up(&self, person: &Person) -> String {
        self.work().await;
        let before: Vec<String> = self.archives();
        self.post(person, "run", json!({})).await;
        let new: Vec<String> = self
            .archives()
            .into_iter()
            .filter(|id| !before.contains(id))
            .collect();
        assert_eq!(new.len(), 1, "one new archive");
        // Later ones are newer.
        let mut fake = self.fake();
        let at = Utc::now() - chrono::Duration::days(1)
            + chrono::Duration::seconds(i64::try_from(fake.counter).unwrap());
        fake.created.insert(new[0].clone(), at.to_rfc3339());
        new[0].clone()
    }

    fn archives(&self) -> Vec<String> {
        let fake = self.fake();
        let mut ids: Vec<String> = fake
            .files
            .iter()
            .filter(|(_, file)| file.metadata["appProperties"]["ppipac_kind"] == "vault-backup")
            .map(|(id, _)| id.clone())
            .collect();
        ids.sort();
        ids
    }

    async fn get_file(&self, person: &Person, id: Uuid) -> (StatusCode, Vec<u8>) {
        let request = get_request(&format!("/api/v1/media/{id}"), &person.token);
        let (status, _, bytes) = self.server.raw(request).await;
        (status, bytes)
    }

    fn restore_dirs(&self) -> usize {
        std::fs::read_dir(self.server.data_dir().join("restore")).map_or(0, Iterator::count)
    }
}

fn vault_with(key: &UserKey, username: &str) -> Value {
    json!({
        "mode": "encrypted",
        "version": 1,
        "kdf": {
            "algo": "argon2id", "salt_b64": crypto::b64_encode(&[8_u8; 16]),
            "m_cost": 65_536, "t_cost": 3, "p_cost": 1,
        },
        "wrapped_dek_b64": crypto::b64_encode(&[3_u8; 72]),
        "verifier_b64": crypto::b64_encode(&crypto::verifier(key, username)),
    })
}

/// The same person after their key was replaced by that of the backup.
fn with_key(person: &Person, key: &UserKey) -> Person {
    Person {
        token: person.token.clone(),
        user: person.user.clone(),
        key: key.clone(),
    }
}

fn text(text: &str) -> impl FnOnce(&mut NewMedia, &mut NewMessage) + '_ {
    move |_, message| message.text = Some(text.to_owned())
}

/// Every chat with all its messages, as the API shows them.
async fn contents(media: &Media, person: &Person) -> Value {
    let storage = media.storage(person).await;
    let mut chats = Vec::new();
    for chat in storage.list_chats_with_last_message().await.expect("chats") {
        let chat = chat.chat;
        let page = storage.list_messages(chat.id, None, 200, true, None).await;
        chats.push(json!({"chat": chat, "messages": page.expect("messages").messages}));
    }
    let mut all = json!(chats);
    strip(&mut all);
    all
}

/// Previews are made anew, so the flag depends on the file being an image.
fn strip(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.remove("thumbnail_available");
            map.values_mut().for_each(strip);
        }
        Value::Array(items) => items.iter_mut().for_each(strip),
        _ => {}
    }
}

fn noise(len: usize) -> String {
    use rand::Rng;
    let mut random = rand::thread_rng();
    (0..len)
        .map(|_| char::from(random.gen_range(b'a'..=b'z')))
        .collect()
}

#[tokio::test]
async fn an_account_comes_back_on_a_new_server() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    let big = big_file();
    let (first, message) = old
        .photo_with(&alice, b"first", text("příliš žluťoučký 🐎"))
        .await;
    let (large, _) = old.photo_with(&alice, &big, text("large")).await;
    let (once, _) = old
        .photo_with(&alice, b"once", |media, message| {
            media.view_once = true;
            message.view_once = true;
        })
        .await;
    let (_, deleted) = old.photo_with(&alice, b"deleted", text("deleted")).await;
    let storage = old.storage(&alice).await;
    let reactions = json!([{"sender_id": "x", "emoji": "❤️"}]);
    storage
        .set_reactions(message, &reactions)
        .await
        .expect("reaction");
    storage.mark_deleted(deleted, None).await.expect("delete");
    let before = contents(&old, &alice).await;
    let backup = old.back_up(&alice).await;
    let copies = old.fake().media().len();
    assert_eq!(copies, 2);

    // Another server, another account that only shares the name.
    let new = old.another().await;
    let person = new.linked("alice").await;
    assert_ne!(person.user.id, alice.user.id);
    let (status, body) = new.call(&person, Method::GET, "backups", Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["account"]["empty"], true);
    assert_eq!(body["current_vault"]["mode"], "encrypted");
    let listed = &body["backups"][0];
    assert_eq!(listed["id"], backup.as_str());
    assert_eq!(listed["problem"], Value::Null);
    assert_eq!(listed["username"], "alice");
    assert_eq!(listed["made_by_current_vault"], false);
    assert!(listed["vault"]["wrapped_dek_b64"].is_string());
    assert!(listed["vault"].get("verifier_b64").is_none());

    // A wrong password is noticed before anything happens.
    let (status, body) = new
        .start(&person, &backup, &UserKey::generate(), false)
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["code"], "backup_key_wrong");
    assert_eq!(new.restore(&person).await, Value::Null);

    let (status, body) = new.start(&person, &backup, &alice.key, false).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let restore = new
        .until(&person, |restore| restore["phase"] == "files")
        .await;
    assert!(restore["messages_restored_at"].is_string(), "{restore}");
    // The messages are here before any file, and the session is still open.
    let person = with_key(&person, &alice.key);
    let mut after = contents(&new, &person).await;
    let mut before = before;
    // What was meant to vanish is only shown as viewed.
    for all in [&mut before, &mut after] {
        for message in all[0]["messages"].as_array_mut().expect("messages") {
            if message["view_once"] == true {
                for field in ["viewed_at", "media", "text"] {
                    message[field] = Value::Null;
                }
            }
        }
    }
    assert_eq!(after, before);
    assert_eq!(new.status(&person).await["restoring"], true);
    let (status, body) = new.get_file(&person, large).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(String::from_utf8_lossy(&body).contains("media_restoring"));

    let uploads = new.fake().count("POST start");
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "done", "{restore}");
    assert_eq!(restore["files"]["done"], 2);
    assert_eq!(restore["files"]["failed"], 0);
    assert_eq!(restore["files"]["never_backed_up"], 1);
    assert_eq!(new.get_file(&person, large).await, (StatusCode::OK, big));
    let first = new.get_file(&person, first).await;
    assert_eq!(first, (StatusCode::OK, b"first".to_vec()));
    assert_eq!(new.storage(&person).await.media_file_exists(once), false);
    assert_eq!(new.restore_dirs(), 0, "nothing is left behind");

    // The backup knows its copies again and deletes nothing.
    for _ in 0..3 {
        new.later(8 * 24 * HOUR);
        new.work().await;
        new.post(&person, "run", json!({})).await;
    }
    let status = new.status(&person).await;
    assert_eq!(status["media"]["state"], "done", "{status}");
    assert_eq!(status["restoring"], false);
    let fake = new.fake();
    assert_eq!(
        fake.count("POST start"),
        uploads,
        "nothing was uploaded again"
    );
    assert_eq!(fake.count("DELETE"), 0);
    assert_eq!(fake.media().len(), copies);
}

#[tokio::test]
async fn an_account_with_messages_is_replaced_only_when_confirmed() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    old.photo_with(&alice, b"old", text("from the backup"))
        .await;
    let backup = old.back_up(&alice).await;

    let new = old.another().await;
    let person = new.linked("alice").await;
    new.photo_with(&person, b"new", text("already here")).await;
    // The new account made its own small backup in the meantime.
    let own = new.back_up(&person).await;
    let account = new
        .server
        .state
        .db
        .create_bridge_account(
            person.user.id,
            Source::Telegram,
            "Telegram",
            None,
            crate::models::AccountStatus::Connected,
            crate::models::Capabilities::instagram_user(),
            None,
        )
        .await
        .expect("account");
    let secret = json!({"session": "secret"});
    new.storage(&person)
        .await
        .write_account_credentials(account.id, Source::Telegram, &secret)
        .expect("credentials");
    let paths = UserPaths::new(new.server.data_dir(), "alice").expect("paths");
    let aad = crypto::aad("alice", "whatsapp.creds", &person.user.id.to_string());
    let sealed = crypto::encrypt_file(&person.key, &aad, b"whatsapp");
    atomic_write_private(&paths.whatsapp_creds(), &sealed).expect("write");

    let (status, body) = new.start(&person, &backup, &alice.key, false).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "account_not_empty");
    assert_eq!(
        body["error"]["details"],
        json!({"chats": 1, "messages": 1, "files": 1})
    );

    let restore = new.replace(&person, &backup, &alice.key).await;
    assert_eq!(restore["phase"], "files", "{restore}");
    let restored = with_key(&person, &alice.key);
    let shown = contents(&new, &restored).await.to_string();
    assert!(shown.contains("from the backup") && !shown.contains("already here"));
    let linked = new
        .storage(&restored)
        .await
        .read_account_credentials(account.id, Source::Telegram);
    assert_eq!(linked.expect("still linked"), secret);
    let stored = std::fs::read(paths.whatsapp_creds()).expect("creds");
    let opened = crypto::decrypt_file(&alice.key, &aad, &stored).expect("new key");
    assert_eq!(opened, b"whatsapp");

    new.work().await;
    let restore = new.restore(&restored).await;
    assert_eq!(restore["state"], "done", "{restore}");
    assert!(restore["previous_copy_until"].is_null());
    let id = restore["id"].as_str().expect("id");
    let previous = new
        .server
        .data_dir()
        .join("restore")
        .join(id)
        .join("previous");
    assert!(!previous.exists() && !previous.join("messages.db").exists());
    // A restart does not bring the replaced copy back.
    drop(new.restarted().await);
    assert!(!previous.exists());
    new.later(8 * 24 * HOUR);
    new.work().await;
    assert_eq!(new.restore_dirs(), 0);

    // Whatever is archived now, the old archives stay.
    for _ in 0..12 {
        new.post(&restored, "run", json!({})).await;
    }
    let archives = new.archives();
    assert!(archives.contains(&backup) && archives.contains(&own));
    assert_eq!(new.fake().count("DELETE"), 0);
}

#[tokio::test]
async fn archives_that_are_not_what_they_should_be_are_refused() {
    let media = Media::new().await;
    let alice = media.linked("alice").await;
    let bob = media.linked("bob").await;
    // More than one encrypted record, so damage can hide behind the first.
    let long = noise(900_000);
    media.photo_with(&alice, b"1", text(&long)).await;
    media.photo_with(&bob, b"2", text("bob")).await;
    let good = media.back_up(&alice).await;
    let foreign = media.back_up(&bob).await;
    let copy = |id: &str, change: &dyn Fn(&mut Vec<u8>)| {
        let mut fake = media.fake();
        let mut file = fake.files[&good].clone();
        change(&mut file.bytes);
        fake.files.insert(id.to_owned(), file);
    };
    copy("flipped", &|bytes| {
        let at = bytes.len() - 100;
        bytes[at] ^= 1;
    });
    // Cut exactly between two records: every record that is left is genuine.
    let head = archive::parse_header(&media.fake().files[&good].bytes).expect("header");
    let cut = head.body_at + head.record_len();
    copy("shortened", &|bytes| bytes.truncate(cut));
    copy("garbage", &|bytes| *bytes = vec![7; 5000]);
    copy("newer", &|bytes| {
        let at = find_bytes(bytes, b"\"version\":1").expect("version");
        bytes[at + 10] = b'9';
    });

    let (_, body) = media
        .call(&alice, Method::GET, "backups", Value::Null)
        .await;
    let problem = |id: &str| {
        let all = body["backups"].as_array().expect("backups");
        all.iter()
            .find(|backup| backup["id"] == id)
            .expect("listed")["problem"]
            .clone()
    };
    assert_eq!(problem(&good), Value::Null);
    assert_eq!(problem(&foreign), "other_username");
    assert_eq!(problem("garbage"), "unreadable");
    assert_eq!(problem("newer"), "unsupported");

    let before = contents(&media, &alice).await;
    for (id, status, code) in [
        (
            foreign.as_str(),
            StatusCode::CONFLICT,
            "backup_other_username",
        ),
        ("garbage", StatusCode::CONFLICT, "backup_unreadable"),
        ("newer", StatusCode::CONFLICT, "backup_unsupported"),
        ("nothing", StatusCode::NOT_FOUND, "backup_not_found"),
        ("../about", StatusCode::NOT_FOUND, "backup_not_found"),
    ] {
        let (answer, body) = media.start(&alice, id, &alice.key, true).await;
        assert_eq!(
            (answer, &body["error"]["code"]),
            (status, &json!(code)),
            "{id}"
        );
    }
    for id in ["flipped", "shortened"] {
        let restore = media.replace(&alice, id, &alice.key).await;
        assert_eq!(restore["state"], "failed", "{id}: {restore}");
        assert_eq!(restore["reason"], "backup_damaged", "{id}");
        assert_eq!(contents(&media, &alice).await, before);
    }
    assert_eq!(media.restore_dirs(), 0);
}

#[tokio::test]
async fn a_crash_at_any_point_of_the_switch_leaves_one_whole_account() {
    for point in ["before", "between", "after"] {
        let name = format!("crash-{point}");
        let old = Media::new().await;
        let alice = old.linked(&name).await;
        let (file, _) = old
            .photo_with(&alice, b"old", text("from the backup"))
            .await;
        let backup = old.back_up(&alice).await;
        let new = old.another().await;
        let person = new.linked(&name).await;
        new.photo_with(&person, b"new", text("already here")).await;

        tests_hook::arm(&name, point);
        let (status, body) = new.start(&person, &backup, &alice.key, true).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        for _ in 0..3000 {
            if tests_hook::reached(&name) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(tests_hook::reached(&name), "{point}");

        let new = new.restarted().await;
        let unlock = |key: &UserKey| {
            let body = json!({"dek_b64": crypto::b64_encode(key.as_bytes())});
            json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &body,
                Some(&person.token),
            )
        };
        let restore = new.restore(&person).await;
        if point == "before" {
            assert_eq!(restore["state"], "failed", "{restore}");
            assert_eq!(restore["reason"], "interrupted");
            let (status, _) = new.server.json(unlock(&person.key)).await;
            assert_eq!(status, StatusCode::OK);
            let shown = contents(&new, &person).await.to_string();
            assert!(shown.contains("already here") && !shown.contains("from the backup"));
            assert_eq!(new.restore_dirs(), 0);
            continue;
        }
        assert_eq!(restore["phase"], "files", "{point}: {restore}");
        assert_eq!(restore["state"], "waiting");
        assert_eq!(restore["reason"], "vault_locked");
        new.work().await;
        let (status, _) = new.server.json(unlock(&person.key)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "the old key is gone");
        let (status, _) = new.server.json(unlock(&alice.key)).await;
        assert_eq!(status, StatusCode::OK);
        let person = with_key(&person, &alice.key);
        let shown = contents(&new, &person).await.to_string();
        assert!(shown.contains("from the backup") && !shown.contains("already here"));
        new.work().await;
        assert_eq!(new.restore(&person).await["state"], "done");
        assert_eq!(new.get_file(&person, file).await.1, b"old");
    }
}

#[tokio::test]
async fn a_restart_ends_a_download_and_continues_the_files() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    let mut files = Vec::new();
    for index in 0..4_u8 {
        files.push(old.photo(&alice, &[index; 50]).await.0);
    }
    let backup = old.back_up(&alice).await;
    let new = old.another().await;
    let person = new.linked("alice").await;

    // Interrupted while downloading: as if it had never begun.
    let probes = 2;
    let broken = Fault::Status(503, "backendError");
    new.fake().faults = vec![("GET media", Fault::KeepOnly(usize::MAX)); probes];
    new.fake().faults.extend([("GET media", broken); 40]);
    let (status, body) = new.start(&person, &backup, &alice.key, false).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let restore = new
        .until(&person, |restore| restore["state"] == "waiting")
        .await;
    assert_eq!(restore["reason"], "offline");
    assert_eq!(new.status(&person).await["restoring"], true);
    let next = new.restarted().await;
    assert_eq!(next.restore(&person).await["reason"], "interrupted");
    assert_eq!(next.restore_dirs(), 0);

    // Interrupted while the files come back.
    let new = old.another().await;
    new.fake().faults.clear();
    let person = new.linked("alice").await;
    new.replace(&person, &backup, &alice.key).await;
    new.fake().faults = vec![
        ("GET media", Fault::KeepOnly(usize::MAX)),
        ("GET media", broken),
        ("GET media", broken),
    ];
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["files"]["done"], 1, "{restore}");
    assert_eq!(restore["state"], "waiting");
    assert_eq!(restore["reason"], "offline");
    let new = new.restarted().await;
    let person = with_key(&person, &alice.key);
    new.server
        .state
        .unlocks
        .unlock(person.user.id, person.key.clone());
    new.later(HOUR);
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "done", "{restore}");
    assert_eq!(restore["files"]["done"], 4);
    for (index, id) in files.into_iter().enumerate() {
        let content = vec![u8::try_from(index).unwrap(); 50];
        assert_eq!(new.get_file(&person, id).await, (StatusCode::OK, content));
    }
}

#[tokio::test]
async fn missing_and_damaged_files_do_not_stop_the_others() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    let (missing, _) = old.photo(&alice, b"missing").await;
    let (damaged, _) = old.photo(&alice, b"damaged").await;
    let (swapped, _) = old.photo(&alice, b"swapped").await;
    let (good, _) = old.photo(&alice, b"goodone").await;
    let backup = old.back_up(&alice).await;
    let id_of = |id: Uuid| {
        let name = alice.keys().drive_name(id);
        let fake = old.fake();
        let media = fake.media();
        let found = media
            .iter()
            .find(|(_, file)| file.metadata["name"] == name.as_str());
        found.expect("copy").0.clone()
    };
    let (gone, broken, other) = (id_of(missing), id_of(damaged), id_of(swapped));
    let saved = {
        let genuine = id_of(good);
        let mut fake = old.fake();
        let saved = [gone.clone(), broken.clone(), other.clone()].map(|id| fake.files[&id].clone());
        fake.files.remove(&gone);
        let last = fake.files[&broken].bytes.len() - 1;
        fake.files.get_mut(&broken).unwrap().bytes[last] ^= 1;
        // A genuine copy of another file under this name.
        let bytes = fake.files[&genuine].bytes.clone();
        fake.files.get_mut(&other).unwrap().bytes = bytes;
        saved
    };

    let new = old.another().await;
    let person = new.linked("alice").await;
    new.replace(&person, &backup, &alice.key).await;
    let person = with_key(&person, &alice.key);
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "done", "{restore}");
    let files = &restore["files"];
    assert_eq!(
        (&files["done"], &files["failed"]),
        (&json!(1), &json!(3)),
        "{files}"
    );
    assert_eq!(
        (&files["missing"], &files["damaged"]),
        (&json!(1), &json!(2))
    );
    assert_eq!(new.get_file(&person, good).await.1, b"goodone");
    for id in [missing, damaged, swapped] {
        let (status, body) = new.get_file(&person, id).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert!(String::from_utf8_lossy(&body).contains("media_missing"));
    }

    // They turned up again.
    for (id, file) in [gone, broken, other].into_iter().zip(saved) {
        new.fake().files.insert(id, file);
    }
    let (status, body) = new.call(&person, Method::POST, "retry", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["files"]["done"], 4, "{restore}");
    assert_eq!(new.get_file(&person, swapped).await.1, b"swapped");
    let (status, body) = new.call(&person, Method::POST, "retry", json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "restore_not_active");
}

#[tokio::test]
async fn a_restore_waits_for_google() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    old.photo(&alice, b"1").await;
    old.photo(&alice, b"2").await;
    let backup = old.back_up(&alice).await;
    let new = old.another().await;
    let person = new.linked("alice").await;

    // Refused for a while during the download: it goes on by itself.
    let slow = Fault::Status(429, "rateLimitExceeded");
    let fine = Fault::KeepOnly(usize::MAX);
    new.fake().faults = vec![
        ("GET media", fine),
        ("GET media", fine),
        ("GET media", slow),
        ("GET media", Fault::KeepOnly(10)),
    ];
    let restore = new.replace(&person, &backup, &alice.key).await;
    assert_eq!(restore["phase"], "files", "{restore}");
    let person = with_key(&person, &alice.key);

    // Refused between two files.
    new.fake().faults = vec![("GET media", fine), ("GET media", slow)];
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "waiting", "{restore}");
    assert_eq!(restore["reason"], "rate_limited");
    assert_eq!(restore["files"]["done"], 1);

    // The user takes the permission away, then links the account again.
    new.server.state.backup.clear_token(person.user.id);
    new.fake().token_error = Some("invalid_grant");
    new.later(2 * HOUR);
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "blocked", "{restore}");
    assert_eq!(restore["reason"], "access_revoked");
    new.post(&person, "disconnect", json!({})).await;
    assert_eq!(new.restore(&person).await["reason"], "drive_not_connected");
    new.fake().token_error = None;
    drive_connect(&new.server, &person.token, None).await;
    new.later(2 * HOUR);
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "done", "{restore}");
    assert_eq!(restore["files"]["done"], 2);

    // Revoked during the download.
    let another = old.another().await;
    let person = another.linked("alice").await;
    another.fake().faults = vec![
        ("GET media", fine),
        ("GET media", fine),
        ("GET media", Fault::Status(403, "insufficientPermissions")),
    ];
    let restore = another.replace(&person, &backup, &alice.key).await;
    assert_eq!(restore["state"], "failed", "{restore}");
    assert_eq!(restore["reason"], "access_revoked");
    assert_eq!(contents(&another, &person).await, json!([]));
}

#[tokio::test]
async fn only_one_restore_runs_and_it_can_be_cancelled() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    let (first, _) = old.photo(&alice, b"1").await;
    old.photo(&alice, b"2").await;
    let backup = old.back_up(&alice).await;
    let new = old.another().await;
    let person = new.linked("alice").await;
    let (status, body) = new.call(&person, Method::POST, "cancel", json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "restore_not_active");

    // Two at once, and the winner is kept busy.
    let broken = Fault::Status(503, "backendError");
    new.fake().faults = vec![("GET media", Fault::KeepOnly(usize::MAX)); 4];
    new.fake().faults.extend([("GET media", broken); 60]);
    let (one, two) = tokio::join!(
        new.start(&person, &backup, &alice.key, false),
        new.start(&person, &backup, &alice.key, false),
    );
    let mut answers = [one.0, two.0];
    answers.sort();
    assert_eq!(answers, [StatusCode::ACCEPTED, StatusCode::CONFLICT]);
    for path in ["run", "disconnect"] {
        let uri = format!("/api/v1/backup/drive/{path}");
        let body = json!({"remove_files": true});
        let request = json_request(Method::POST, &uri, &body, Some(&person.token));
        let (status, body) = new.server.json(request).await;
        assert_eq!(status, StatusCode::CONFLICT, "{path}");
        assert_eq!(body["error"]["code"], "restore_in_progress");
    }
    new.until(&person, |restore| restore["state"] == "waiting")
        .await;
    let (status, body) = new.call(&person, Method::POST, "cancel", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["restore"]["state"], "cancelled");
    assert_eq!(body["restore"]["messages_restored_at"], Value::Null);
    let (status, _) = new.call(&person, Method::POST, "retry", json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT, "there is nothing to continue");
    assert_eq!(contents(&new, &person).await, json!([]));

    // Cancelled while the files come back: the messages stay.
    new.fake().faults.clear();
    new.replace(&person, &backup, &alice.key).await;
    let person = with_key(&person, &alice.key);
    let (status, body) = new.call(&person, Method::POST, "cancel", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["restore"]["state"], "cancelled");
    assert!(body["restore"]["messages_restored_at"].is_string());
    assert!(
        String::from_utf8_lossy(&new.get_file(&person, first).await.1).contains("media_missing")
    );
    // The usual backup works again and recognises its copies meanwhile.
    new.work().await;
    assert_eq!(new.status(&person).await["media"]["done_files"], 2);
    let (status, body) = new.call(&person, Method::POST, "retry", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    new.work().await;
    assert_eq!(new.restore(&person).await["state"], "done");
    assert_eq!(
        new.get_file(&person, first).await,
        (StatusCode::OK, b"1".to_vec())
    );
    assert_eq!(new.fake().count("DELETE"), 0);
}

#[tokio::test]
async fn an_older_state_of_the_same_account_comes_back() {
    let media = Media::new().await;
    let alice = media.linked("alice").await;
    let (kept, _) = media.photo_with(&alice, b"kept", text("kept")).await;
    let (lost, message) = media.photo_with(&alice, b"lost", text("lost")).await;
    let backup = media.back_up(&alice).await;
    // Deleted by mistake, and the copy is about to be deleted as well.
    let storage = media.storage(&alice).await;
    storage.mark_deleted(message, None).await.expect("delete");
    drop(storage);

    let (_, body) = media
        .call(&alice, Method::GET, "backups", Value::Null)
        .await;
    assert_eq!(body["backups"][0]["made_by_current_vault"], true);
    let downloads = |media: &Media| media.fake().count("GET media");
    let restore = media.replace(&alice, &backup, &alice.key).await;
    assert_eq!(restore["phase"], "files", "{restore}");
    let before = downloads(&media);
    media.work().await;
    let restore = media.restore(&alice).await;
    assert_eq!(restore["state"], "done", "{restore}");
    assert_eq!(downloads(&media), before, "the files were here already");
    for (id, content) in [(kept, b"kept"), (lost, b"lost")] {
        let file = media.get_file(&alice, id).await;
        assert_eq!(file, (StatusCode::OK, content.to_vec()));
    }
    media.later(9 * 24 * HOUR);
    media.work().await;
    media.assert_on_drive(&alice, &[(kept, b"kept"), (lost, b"lost")]);
    let gone = media.storage(&alice).await;
    let gone = gone.read_media_for_backup(Uuid::new_v4(), None);
    assert!(matches!(gone, Err(MediaBackupReadError::Missing)));
}

#[tokio::test]
async fn a_restore_needs_the_right_vault_and_google_account() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    let (file, _) = old.photo(&alice, b"file").await;
    let backup = old.back_up(&alice).await;
    let new = old.another().await;
    let person = new.linked("alice").await;

    // A vault for another key, or opened with another kind of secret.
    let start = |vault: Value| {
        let dek = crypto::b64_encode(alice.key.as_bytes());
        let body = json!({"backup_id": backup, "dek_b64": dek, "vault": vault});
        new.call(&person, Method::POST, "start", body)
    };
    let mut by_password = vault_with(&alice.key, "alice");
    by_password["kdf"]["kek_source"] = json!("password");
    for vault in [vault_with(&person.key, "alice"), by_password] {
        let (status, body) = start(vault).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "vault_mismatch");
    }
    new.server.state.unlocks.lock(person.user.id);
    let (status, _) = start(vault_with(&alice.key, "alice")).await;
    assert_eq!(status, StatusCode::LOCKED);
    let unlocks = &new.server.state.unlocks;
    unlocks.unlock(person.user.id, person.key.clone());

    // The PIN is changed while the archive is on its way.
    let broken = Fault::Status(503, "backendError");
    new.fake().faults = vec![("GET media", Fault::KeepOnly(usize::MAX)); 2];
    new.fake().faults.extend([("GET media", broken); 16]);
    let (status, body) = start(vault_with(&alice.key, "alice")).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let mut vault = vault_with(&person.key, "alice");
    vault["wrapped_dek_b64"] = json!(crypto::b64_encode(&[4_u8; 72]));
    let vault = json!({ "vault": vault });
    let request = json_request(
        Method::PUT,
        "/api/v1/auth/vault",
        &vault,
        Some(&person.token),
    );
    let (status, body) = new.server.json(request).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    new.fake().faults.clear();
    let restore = new
        .until(&person, |restore| restore["active"] == false)
        .await;
    assert_eq!(restore["reason"], "vault_changed", "{restore}");
    assert_eq!(contents(&new, &person).await, json!([]), "still open");

    // Another Google account is linked before the files are back.
    new.replace(&person, &backup, &alice.key).await;
    let person = with_key(&person, &alice.key);
    let email = |email: &'static str| {
        let pool = new.server.state.db.pool().clone();
        async move {
            sqlx::query("UPDATE drive_accounts SET google_email = ?")
                .bind(email)
                .execute(&pool)
                .await
                .expect("email");
        }
    };
    email("other@example.com").await;
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "blocked", "{restore}");
    assert_eq!(restore["reason"], "other_google_account");
    email("alice@example.com").await;
    new.work().await;
    assert_eq!(new.restore(&person).await["state"], "done");
    assert_eq!(new.get_file(&person, file).await.1, b"file");
}

/// The database is empty, the files are not: a restore must not treat them as
/// nothing just because the table has no rows for them.
#[tokio::test]
async fn an_empty_database_does_not_make_local_files_expendable() {
    let old = Media::new().await;
    let alice = old.linked("alice").await;
    old.photo(&alice, b"from the backup").await;
    let backup = old.back_up(&alice).await;

    let new = old.another().await;
    let person = new.linked("alice").await;
    let storage = new.storage(&person).await;
    let paths = UserPaths::new(new.server.data_dir(), "alice").expect("paths");
    let local = Uuid::new_v4();
    std::fs::write(
        paths.media_file(&local.to_string()).expect("media path"),
        b"only on disk",
    )
    .expect("write");
    drop(storage);

    let (_, body) = new.call(&person, Method::GET, "backups", Value::Null).await;
    assert_eq!(body["account"]["empty"], false, "{body}");
    assert_eq!(body["account"]["files"], 1, "{body}");
    let (status, body) = new.start(&person, &backup, &alice.key, false).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "account_not_empty");
    assert_eq!(body["error"]["details"]["files"], 1);

    let restore = new.replace(&person, &backup, &alice.key).await;
    assert_eq!(restore["phase"], "files", "{restore}");
    new.work().await;
    let restore = new.restore(&person).await;
    assert_eq!(restore["state"], "done", "{restore}");
    assert!(restore["previous_copy_until"].is_null());
    let id = restore["id"].as_str().expect("id");
    let kept = new
        .server
        .data_dir()
        .join("restore")
        .join(id)
        .join("previous")
        .join("media")
        .join(local.to_string());
    assert!(!kept.exists(), "replaced server data must not be retained");
    assert_eq!(new.restore_dirs(), 0);
}

/// The database is lost, the files are not, and some were never uploaded.
#[tokio::test]
async fn files_without_a_database_are_not_an_empty_account() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    media
        .photo_with(&person, b"uploaded", text("on Drive"))
        .await;
    media.back_up(&person).await;
    media.post(&person, "media/pause", json!({})).await;
    let (only_here, _) = media
        .photo_with(&person, b"never uploaded", text("only here"))
        .await;
    let archive = media.back_up(&person).await;
    media.roll_back(&person, None).await;
    let (_, body) = media
        .call(&person, Method::GET, "backups", Value::Null)
        .await;
    let account = &body["account"];
    assert_eq!(account["empty"], false, "{account}");
    assert_eq!(
        (&account["messages"], &account["files"]),
        (&json!(0), &json!(2))
    );
    let (status, body) = media.start(&person, &archive, &person.key, false).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "account_not_empty");
    assert_eq!(body["error"]["details"]["files"], 2);

    let restore = media.replace(&person, &archive, &person.key).await;
    assert_eq!(restore["phase"], "files", "{restore}");
    media.work().await;
    let restore = media.restore(&person).await;
    assert_eq!(restore["files"]["done"], 2, "{restore}");
    assert!(restore["previous_copy_until"].is_null());
    let id = restore["id"].as_str().expect("id");
    assert!(!media
        .server
        .data_dir()
        .join("restore")
        .join(id)
        .join("previous")
        .exists());
    let (status, content) = media.get_file(&person, only_here).await;
    assert_eq!(
        (status, content),
        (StatusCode::OK, b"never uploaded".to_vec())
    );
}

#[path = "offload_integration.rs"]
mod offload;
