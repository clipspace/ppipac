# Release readiness audit — 2026-12-31 (agent 08/15)

> **Outcome (2026-12-31, historical snapshot):** all runbook items executed:
> OTA runtime 0.9.4 republished `927a8b55-267b-526e-a0ee-0dfa9098a6e5`
> (`2026-12-31T01:57:27.746Z`, bundle 12,107,002 B sha256-b64url
> `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets); APK 0.9.5/65
> released `9fff73c0` with runtimeVersion kept `0.9.4` (not 0.9.5 as the
> runbook assumed), APK 47,330,226 B sha256 `086651e4…`, cert `fac61745…`;
> `latest.json` local/public + cache-busted APK serve 0.9.5/65 (bare `/dl`
> Cloudflare HIT old 0.9.4 until TTL); desktop 0.2.6 `bb3f59d8` (CI
> 52832249337 success) and 0.2.7 `94f35351` (CI 52882618016 success, 14 assets);
> web deployed 02:58:48 CET BUILD_ID `5e3VNuDHYzo_434RWFB8B` (backup
> `/tmp/opencode/ppipac-deploy-20261231-025658`, MainPID 966454); Laravel sites
> live (`9c83bc4`, `clipspace.solta.tech` + `ppipac.solta.tech`). Still
> blocked: `app.ppipac.solta.tech` NXDOMAIN (Cloudflare DNS/tunnel), djt-group
> domains on old Vercel/dead CNAME, `jachym-desktop` offline self-update, real
> device/Drive OAuth live tests. Details in `TODO.md`, `DONE.md`,
> `docs/DEPLOYMENT.md` §11, `docs/CLIENT-PARITY.md`.

Read-only audit of `beta` at `c6ddcf4d` on the ppipac host. No releases, builds,
deploys, or pushes were performed. Commands below are the exact runbook for the
release agent; do not print `deploy/.env` secrets.

## Current state (observed)

| Area | State |
| --- | --- |
| Mobile OTA | Runtime `0.9.4` manifest id `cd069614-c26a-5665-ad0c-78925c21b5b2`, createdAt `2026-12-30T20:18:54.315Z`, 42 assets, public `/api/v1/updates/manifest` HTTP 200. Missing JS commit `cf1ad401` (placeholder/cache heal, 22:46 CET); `1733f686` is native Kotlin/Android only. |
| Mobile APK | `apps/mobile/app.json` is `0.9.4` / versionCode `64` / runtime `0.9.4`. Published release `mobile-v0.9.4-beta`, APK 47,299,470 B sha256 `86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`. Local `latest.json` and public `latest.json` + `/dl` serve `0.9.4/64`. Local `android/app/build.gradle` still has versionCode 64/versionName 0.9.4 until `expo prebuild`. |
| Desktop | Cargo.toml/Cargo.lock at `0.2.6`. Tag `desktop-v0.2.6` exists locally and on `origin` at `bb3f59d8`; **no GitHub release object exists**. Workflow run `52832249337` (Desktop release) has all 5 jobs queued since 20:19 UTC. Latest published release is `desktop-v0.2.5` (`5f138815`). Commits after 0.2.6: `92b327de` auto-update parity, `bffe8c1d` placeholder layout; future parity fix not yet in tree. |
| Web | `ppipac-stack.service` active since 21:27 CET (Main PID 424513), local health 200 (`version 0.4.27`), public health 200. Live web process started from the 21:24 deploy at `82adaba2`, before ~45 web redesign commits. On-disk `apps/web/.next/BUILD_ID` is `HyaAr3Xoj0ky4YacFXn9q` from an un-deployed 22:41 build; do not reuse it. HEAD `c6ddcf4d` has 334 changed files since `63238ca9`. |
| CI | GitHub Actions is degraded (`githubstatus.com`: Actions `degraded_performance`). Two runs queued: Desktop release `52832249337` (3h+) and iOS build `52845391917` (1h44m+). No mobile APK workflow exists in `.github/workflows` (mobile is built/published locally). |
| Host / disk | ppipac-stack active, watchdog `stack=up wa=connected`, public HTTPS reachable via Cloudflare tunnel. `/tmp` 6.0G free (tmpfs); `/` 9.0G free (96% used). Previous deploy backups are ~294–349M each; runtime 0.9.4 OTA dir is 13M. |

## 1. Mobile JS OTA republish — runtime 0.9.4 (commit `cf1ad401`)

Do this **before** bumping `app.json` to `0.9.5` so the exported Expo config
matches the manifest runtime. `publish-ota.mjs` exports with a fresh Metro temp
cache, validates all route context keys and `FEATURE_MARKERS`
(`feed-reel:`, `https://wa.me/`, `call.missed`, `same-build`,
`updates.apkSameBuild`, `settings.account.displayName`), then replaces only
`$DOWNLOAD_DIR/ota/0.9.4/android/`.

```sh
pp
cd apps/mobile && npx tsc --noEmit && npx vitest run && cd ../..
# Back up the current runtime-0.9.4 directory (manifest + bundle + 42 assets)
rm -rf /tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal
cp -a /home/jachym/web/site/downloads/ota/0.9.4/android \
  /tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal
# Publish (fresh export; script prints new id, createdAt, bundle/assets URLs)
DOWNLOAD_DIR=/home/jachym/web/site/downloads \
  node apps/mobile/scripts/publish-ota.mjs
```

Verify markers and make sure old runtime manifests stay 200:

```sh
OLD=/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal/manifest.json
NEW=/home/jachym/web/site/downloads/ota/0.9.4/android/manifest.json
python3 - <<'PY'
import json
old=json.load(open('/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal/manifest.json'))
new=json.load(open('/home/jachym/web/site/downloads/ota/0.9.4/android/manifest.json'))
assert new['id'] != old['id'], 'OTA id did not change'
assert new['launchAsset']['hash'] != old['launchAsset']['hash']
assert new['runtimeVersion'] == '0.9.4'
assert len(new['assets']) == 42
print(new['id'], new['createdAt'], new['launchAsset']['hash'])
PY
curl -4 -sS -D- -H 'expo-platform: android' -H 'expo-runtime-version: 0.9.4' \
  -H 'expo-protocol-version: 1' \
  https://ppipac.solta.tech/api/v1/updates/manifest | head -30
curl -4 -sS -o /dev/null -w '%{http_code} %{size_download}\n' \
  https://ppipac.solta.tech/downloads/ota/0.9.4/android/manifest.json
# Bundle must contain the cf1ad401 strings/symbols; also check old manifests
python3 - <<'PY'
import json, urllib.request
m=json.load(open('/home/jachym/web/site/downloads/ota/0.9.4/android/manifest.json'))
data=urllib.request.urlopen(m['launchAsset']['url'], timeout=120).read()
for needle in (b'placeholderCardBox', b'needsCanonicalHeal', b'boundedFile',
               b'notification_media_placeholder', b'message.queued'):
    assert needle in data or needle.decode().encode('utf-16le') in data, needle
print('bundle bytes', len(data), 'all markers present')
PY
for rv in 0.9.3 0.9.2 0.9.1; do
  curl -4 -sS -o /dev/null -w "$rv API %{http_code}\n" \
    -H 'expo-platform: android' -H "expo-runtime-version: $rv" \
    -H 'expo-protocol-version: 1' https://ppipac.solta.tech/api/v1/updates/manifest
done
```

No server restart is needed; the server reads `manifest.json` per request.
`latest.json` and `/dl` stay `0.9.4/64` during this step. Keep `ota/0.9.4`
while `0.9.5` rolls out and keep older `0.9.1`–`0.9.3` manifests until the
one-release retention window ends.

Rollback OTA:

```sh
rm -rf /home/jachym/web/site/downloads/ota/0.9.4/android
cp -a /tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal \
  /home/jachym/web/site/downloads/ota/0.9.4/android
```

## 2. Native APK 0.9.5 / versionCode 65 (runtime 0.9.5)

Native change `1733f686` (pending push media metadata in `NotificationStore`/
`NotificationLogic`/`MessageNotificationService`) cannot ship over OTA. The new
APK also embeds `cf1ad401` JS. Bump runtime together with versionCode because
native code changed. Keep the same signing key as 0.9.4.

1. Bump `apps/mobile/app.json`: `expo.version` `0.9.5`,
   `expo.runtimeVersion` `0.9.5`, `expo.android.versionCode` `65`. Commit as
   `chore(mobile): 0.9.5 (versionCode 65, runtime 0.9.5)`.
2. Preflight **before** creating any tag/release:

```sh
pp
node scripts/preflight-release.mjs
```

Rules enforced by `scripts/preflight-release.mjs`: reads `app.json` version
and integer `versionCode`; reads local `latest.json` from `DOWNLOAD_DIR`
(`/home/jachym/web/site/downloads`) and public
`https://ppipac.solta.tech/downloads/latest.json`; requires version and
versionCode strictly greater than both (`0.9.5 > 0.9.4`, `65 > 64`); requires
no git tag (local or remote) containing version `0.9.5`; requires no GitHub
release tag/name containing `0.9.5` and no release tag/name/body matching
`versionCode 65` or `APK 65`; fails if public `latest.json` or `gh`/git queries
fail. Never reuse a versionCode.

3. Build locally (JDK/SDK are under `~/.android-ppipac`, not on default PATH):

```sh
(
  pp apps/mobile
  export JAVA_HOME=/home/jachym/.android-ppipac/jdk
  export ANDROID_HOME=/home/jachym/.android-ppipac/sdk
  export ANDROID_SDK_ROOT="$ANDROID_HOME"
  export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
  npx expo prebuild --platform android --no-install
  node scripts/sync-android-icons.mjs
  printf 'sdk.dir=%s\n' "$ANDROID_HOME" > android/local.properties
  cd android && ./gradlew assembleRelease
)
```

Check `apps/mobile/android/app/build/outputs/apk/release/output-metadata.json`
shows versionCode 65 / versionName 0.9.5, and the APK output is
`app-release.apk`. Signing caveat: `android/app/build.gradle` defines only a
`debug` signingConfig and uses it for `release`; only
`apps/mobile/android/app/debug.keystore` (and `~/.android-ppipac/debug.keystore`)
exist. No release keystore/gradle properties/env are configured. This matches
the previous beta APKs (debug cert); do not switch keys silently or installed
0.9.4 devices cannot install 0.9.5 in place.

4. Stage artifacts and back up the old manifest/APK:

```sh
TS=$(date +%Y%m%d-%H%M%S)
mkdir -p /tmp/opencode/release-0.9.5
cp apps/mobile/android/app/build/outputs/apk/release/app-release.apk \
  /tmp/opencode/release-0.9.5/ppipac-mobile-0.9.5-beta.apk
(cd /tmp/opencode/release-0.9.5 && \
  sha256sum ppipac-mobile-0.9.5-beta.apk > ppipac-mobile-0.9.5-beta.apk.sha256)
cp -a /home/jachym/web/site/downloads/latest.json \
  /home/jachym/web/site/downloads/latest.json.bak-$TS-pre-0.9.5
cp -a /home/jachym/web/site/downloads/ppipac-mobile-latest.apk \
  /tmp/opencode/ppipac-mobile-latest-0.9.4.apk
```

5. Publish GitHub release (target the 0.9.5 bump commit; replace `<commit>`
and notes text), then update local downloads and manifest atomically:

```sh
pp
COMMIT=$(git rev-parse HEAD)   # must be the 0.9.5 bump commit
gh release create mobile-v0.9.5-beta --target "$COMMIT" \
  --title "ppipac mobile 0.9.5 beta" \
  --notes "Native push media metadata fix (1733f686) + placeholder/cache heal (cf1ad401). versionCode 65, runtime 0.9.5. Install APK 65 manually; runtime 0.9.4 OTA stays available for 0.9.4 devices." \
  /tmp/opencode/release-0.9.5/ppipac-mobile-0.9.5-beta.apk \
  /tmp/opencode/release-0.9.5/ppipac-mobile-0.9.5-beta.apk.sha256
sha=$(sha256sum /tmp/opencode/release-0.9.5/ppipac-mobile-0.9.5-beta.apk | awk '{print $1}')
cp /tmp/opencode/release-0.9.5/ppipac-mobile-0.9.5-beta.apk \
  /home/jachym/web/site/downloads/ppipac-mobile-0.9.5-beta.apk
cp /tmp/opencode/release-0.9.5/ppipac-mobile-0.9.5-beta.apk.sha256 \
  /home/jachym/web/site/downloads/ppipac-mobile-0.9.5-beta.apk.sha256
cp /tmp/opencode/release-0.9.5/ppipac-mobile-0.9.5-beta.apk \
  /home/jachym/web/site/downloads/ppipac-mobile-latest.apk
python3 - "$sha" <<'PY'
import json, os, sys
path='/home/jachym/web/site/downloads/latest.json'
data=json.load(open(path))
data.update({
  'version':'0.9.5', 'versionCode':65, 'required':False,
  'apk_url':'https://github.com/clipspace/ppipac/releases/download/mobile-v0.9.5-beta/ppipac-mobile-0.9.5-beta.apk',
  'sha256':sys.argv[1],
  'notes':'Native push media metadata fix (1733f686) + placeholder/cache heal (cf1ad401). versionCode 65, runtime 0.9.5. Install APK 65 manually; runtime 0.9.4 OTA remains for 0.9.4 devices.'
})
tmp=path+'.tmp'
with open(tmp,'w') as f: json.dump(data,f,indent=2); f.write('\n')
os.chmod(tmp,0o666); os.replace(tmp,path)
PY
```

6. Verify:

```sh
gh release view mobile-v0.9.5-beta --json tagName,assets --jq '.tagName, (.assets[].name)'
gh release download mobile-v0.9.5-beta --pattern 'ppipac-mobile-0.9.5-beta.apk' -O /tmp/opencode/verify-0.9.5.apk
sha256sum /tmp/opencode/verify-0.9.5.apk
curl -4 -sS https://ppipac.solta.tech/downloads/latest.json | head -20
curl -4 -sS -o /dev/null -w '%{http_code} %{size_download}\n' https://ppipac.solta.tech/dl
curl -4 -sS -o /dev/null -w '%{http_code} %{size_download}\n' \
  https://github.com/clipspace/ppipac/releases/download/mobile-v0.9.5-beta/ppipac-mobile-0.9.5-beta.apk
```

Cloudflare caches `/downloads/*` for up to 4 hours; the APK release asset URL
is immutable, while `latest.json` can lag. Verify with a cache-busting query
(`?t=$(date +%s)`) and the bare URL; purge cache only if a token exists. Do not
publish an OTA manifest for runtime 0.9.5 now unless desired later (next JS
change can create it; `ota/0.9.4` must remain for existing 0.9.4 APKs).

APK rollback: restore the backed-up `latest.json` and
`ppipac-mobile-latest.apk` (`cp -a ...latest.json.bak-<TS>-pre-0.9.5 latest.json`;
`cp -a /tmp/opencode/ppipac-mobile-latest-0.9.4.apk .../ppipac-mobile-latest.apk`).
Optionally delete `mobile-v0.9.5-beta` via `gh release delete` only with user
approval; never reuse 0.9.5/65 after publication.

## 3. Desktop 0.2.7

Current blocker: `desktop-v0.2.6` tag is already pushed at `bb3f59d8`, but its
workflow run `52832249337` is queued (all 5 matrix jobs) because GitHub Actions
is degraded. No release exists for 0.2.6; 0.2.5 remains latest published. When
Actions recovers, the queued 0.2.6 run may auto-create a release from the old
`bb3f59d8` commit (missing `92b327de`/`bffe8c1d`). Decide with the user whether
to cancel that run (`gh run cancel 52832249337`) and/or leave it; do not delete
the already-pushed tag without approval.

For 0.2.7 (after the future desktop parity fix is committed and tested):

```sh
pp
# bump apps/desktop/Cargo.toml workspace.package.version 0.2.6 -> 0.2.7 and
# sync the three workspace package versions in apps/desktop/Cargo.lock
# (same pattern as 0.2.6 commit bb3f59d8); then:
cd apps/desktop && cargo test --workspace && cd ../..
git add apps/desktop/Cargo.toml apps/desktop/Cargo.lock
git commit -m "chore(desktop): 0.2.7"
git tag desktop-v0.2.7
git push origin beta desktop-v0.2.7
# workflow: .github/workflows/desktop-release.yml (push tag desktop-v*);
# guard requires tag desktop-v<Cargo version> exactly.
gh run list --workflow desktop-release.yml --limit 5
gh run watch <run-id>
gh release view desktop-v0.2.7 --json tagName,assets --jq '.tagName, (.assets[].name)'
```

Expected release assets: linux-x86_64/linux-aarch64 `.tar.gz` + `.deb` +
`.sha256`, windows `.zip` + `.sha256`, macos-arm64/x86_64 `.tar.gz` +
`.sha256` (5 platforms, 13 files). If Actions stays degraded, 0.2.7 cannot be
published via the normal workflow; do not push a tag that collides with an
existing tag. Rollback: fix forward with 0.2.8 (installer selects the newest
published `desktop-v*` release); `gh release delete desktop-v0.2.7` only with
user approval. `gh workflow run desktop-release.yml --ref desktop-v0.2.7` is the
manual dispatch alternative once Actions is healthy.

## 4. Web + server production rebuild/deploy

Running service is `systemd --user` unit `ppipac-stack.service` using
`deploy/systemd/ppipac-stack.sh` (starts pre-built artifacts). Do **not** run
`deploy/run.sh` while the unit is active (it would start duplicate nohup
processes). On-disk `.next` is stale/from a later un-deployed build; rebuild
from the target commit.

1. Back up (safe non-secret paths; keeps `.env` 0600, excludes heavy media;
   mirror previous `/tmp/opencode/ppipac-deploy-20261230-211959/STATE.txt`):

```sh
pp
TS=$(date +%Y%m%d-%H%M%S)
B=/tmp/opencode/ppipac-deploy-$TS
mkdir -p "$B"/{sqlite/users,bridges}
chmod 700 "$B"
# STATE snapshot (no secrets)
{
  echo "backup_at=$(date -Iseconds)"; echo "backup_dir=$B"
  echo "head=$(git rev-parse HEAD)"; echo "origin_beta=$(git rev-parse origin/beta)"
  echo "branch=$(git rev-parse --abbrev-ref HEAD)"
  echo "service_active=$(systemctl --user is-active ppipac-stack.service)"
  echo "service_mainpid=$(systemctl --user show -p MainPID --value ppipac-stack.service)"
  echo "web_build_id=$(cat apps/web/.next/BUILD_ID 2>/dev/null)"
  echo "backup_notes=server binary, web .next, bridge dists, .run excl playwright-browsers, deploy/.env 0600, users excl media/avatars incl whatsapp creds, sqlite online backups"
} > "$B/STATE.txt"
cp -a target/release/ppipac-server "$B/server"
cp -a apps/web/.next "$B/web/.next"
cp -a services/whatsapp-bridge/dist "$B/bridges/whatsapp-bridge"
cp -a services/bridge-chat/dist "$B/bridges/bridge-chat"
cp -a services/bridge-meta/dist "$B/bridges/bridge-meta"
[ -d services/snapchat-bridge/dist ] && cp -a services/snapchat-bridge/dist "$B/bridges/snapchat-bridge"
rsync -a --exclude playwright-browsers --exclude '*.pid' .run/ "$B/run/"
install -m 600 deploy/.env "$B/env"
rsync -a --exclude media --exclude avatars data/users/ "$B/users/"
sqlite3 data/server.db ".backup '$B/sqlite/server.db'"
for db in data/users/*/messages.db; do
  [ -f "$db" ] || continue
  u=$(basename "$(dirname "$db")")
  sqlite3 "$db" ".backup '$B/sqlite/users/$u/messages.db'"
done
```

2. Test and build (build log pattern from
   `/tmp/opencode/deploy-build-20261230-212040.log`):

```sh
pp
cd apps/web && npx tsc --noEmit && npx vitest run && cd ../..
# plus full matrix for touched clients: mobile vitest/tsc, desktop cargo test,
# server cargo test, bridge tests as applicable.
cargo build --release -q
npm run build --workspace @ppipac/contracts
npm run build --workspace @ppipac/client-core
NEXT_PUBLIC_API_URL= npm run build --workspace @ppipac/web
npm run build --workspace @ppipac/whatsapp-bridge
npm --prefix services/bridge-chat run build
npm --prefix services/bridge-meta run build
npm --prefix services/snapchat-bridge run build
```

3. Restart + health/DM (restarting locks every vault and interrupts WA until
   PIN unlock — notify user; send DM after restart):

```sh
systemctl --user restart ppipac-stack.service
systemctl --user is-active ppipac-stack.service
curl -fsS http://127.0.0.1:18090/api/v1/health; echo
curl -fsS http://127.0.0.1:18091/health >/dev/null && echo "wa ok"
curl -fsS http://127.0.0.1:18101/health >/dev/null && echo "chat ok"
curl -fsS http://127.0.0.1:18102/health >/dev/null && echo "meta ok"
curl -fsS http://127.0.0.1:18103/health >/dev/null && echo "snap ok"
curl -fsS http://127.0.0.1:18092/ >/dev/null && echo "web ok"
cat apps/web/.next/BUILD_ID
tail -n 20 .run/server.log .run/web.log .run/bridge.log .run/bridge-chat.log .run/bridge-meta.log .run/snapchat-bridge.log
curl -4 -sS https://ppipac.solta.tech/api/v1/health; echo
curl -4 -sS -o /dev/null -w 'manifest %{http_code}\n' \
  -H 'expo-platform: android' -H 'expo-runtime-version: 0.9.4' \
  -H 'expo-protocol-version: 1' https://ppipac.solta.tech/api/v1/updates/manifest
curl -4 -sS https://ppipac.solta.tech/downloads/latest.json | head -20
node scripts/agent-notify.mjs --user jachymsolta --key deploy-<TS> \
  "Deploy <commit> done; ppipac-stack restarted, vault is locked — unlock with PIN to reconnect WA."
```

4. Rollback: stop unit, restore `server`, `web/.next`, bridge dists (and sqlite
   backups only if a schema migration makes the old server incompatible; DB
   restore loses data written after the backup), then start unit and re-run
   health checks; vault must be unlocked again. Ask user before any DB restore.

## 5. Release artifacts / docs checklist

- OTA: `/home/jachym/web/site/downloads/ota/<runtime>/android/` (manifest +
  `_expo/...` + `assets`), backups under `/tmp/opencode/ota-...`.
- APK/latest: `/home/jachym/web/site/downloads/{latest.json,ppipac-mobile-0.9.5-beta.apk,.sha256,ppipac-mobile-latest.apk}`;
  GitHub release `mobile-v0.9.5-beta`; `latest.json` backups beside it.
- Desktop: GitHub release `desktop-v0.2.7` assets built by workflow; tag must
  match `apps/desktop/Cargo.toml`.
- Deploy backups: `/tmp/opencode/ppipac-deploy-<TS>` with `STATE.txt`.
- Update `TODO.md`, `DONE.md`, `docs/CLIENT-PARITY.md` (mandatory parity rule)
  and deploy/release notes in the same release batch; keep previous runtime
  0.9.4 OTA directory for one release.

## Blockers / unknowns

1. **GitHub Actions degraded** (`degraded_performance` globally): desktop
   0.2.6/0.2.7 and iOS runs queue with no runners; wait/monitor or escalate.
2. **Desktop 0.2.6 ambiguity**: tag pushed at `bb3f59d8`, no release, queued
   run may auto-publish stale 0.2.6 on recovery; cancel/delete decision needed.
3. **Future desktop parity fix commit** is not in tree yet; 0.2.7 must wait.
4. **Android signing key**: only debug keystore configured; changing key breaks
   in-place updates from 0.9.4; confirm whether debug-signed beta is intended.
5. **Cloudflare `/downloads/*` cache** (up to 4h) can make `latest.json`
   appear stale; verify cache-busted and bare; no purge token checked.
6. **Vault lock**: every `ppipac-stack` restart locks vaults and pauses WA
   reconnect until user enters PIN; DM/push is required as part of deploy.
7. **Disk**: `/` only 9.0G free (96% used), `/tmp` 6.0G; clean old backups/OTA
   only with care (keep 0.9.4 for rollback during 0.9.5 rollout).
8. **Node 20.19.2** triggers Expo “>=22.13” warning during OTA export; previous
   publishes succeeded, but keep an eye on export failures.
