//! The updater's release selection, against a recorded GitHub response.
//!
//! The fixture is a real-shaped `/releases` body: a server release, two desktop
//! releases, a pre-release, and a draft. No network is involved.

use ppipac_desktop_core::update::{self, UpdateError, Version};

const FIXTURE: &str = include_str!("fixtures/github-releases.json");

#[test]
fn picks_the_newest_published_desktop_release() {
    let release = update::parse_releases(FIXTURE.as_bytes())
        .expect("the recorded feed parses")
        .expect("there is a desktop release");

    assert_eq!(release.tag, "desktop-v0.1.10");
    assert_eq!(release.version, Version::parse("0.1.10").expect("version"));
    assert_eq!(
        release.page.as_deref(),
        Some("https://github.com/clipspace/ppipac/releases/tag/desktop-v0.1.10")
    );
    assert_eq!(release.assets.len(), 4);
}

#[test]
fn the_recorded_feed_is_newer_than_a_0_1_9_binary() {
    let release = update::parse_releases(FIXTURE.as_bytes())
        .expect("parse")
        .expect("release");
    assert!(release.version > Version::parse("0.1.9").expect("version"));
    assert!(!(release.version > Version::parse("0.1.10").expect("version")));
}

#[test]
fn every_asset_this_machine_can_use_is_listed_with_a_checksum() {
    let release = update::parse_releases(FIXTURE.as_bytes())
        .expect("parse")
        .expect("release");

    // 0.1.10 shipped Linux assets only; the other platforms must report that
    // they have no asset instead of downloading whatever is first in the list.
    let (asset, checksum) = release
        .asset_for("x86_64-unknown-linux-gnu")
        .expect("linux x86_64 asset");
    assert_eq!(asset.name, "ppipac-desktop-linux-x86_64.tar.gz");
    assert_eq!(asset.size, 18_460_412);
    assert!(asset
        .url
        .starts_with("https://github.com/clipspace/ppipac/releases/download/"));
    assert_eq!(checksum.name, "ppipac-desktop-linux-x86_64.tar.gz.sha256");

    release
        .asset_for("aarch64-unknown-linux-gnu")
        .expect("linux aarch64 asset");

    let error = release
        .asset_for("x86_64-pc-windows-msvc")
        .expect_err("0.1.10 has no windows build");
    assert!(matches!(error, UpdateError::NoAsset { .. }), "{error:?}");

    let error = release
        .asset_for("mips-unknown-linux-gnu")
        .expect_err("unknown target");
    assert!(
        matches!(error, UpdateError::UnsupportedTarget(_)),
        "{error:?}"
    );
}

#[test]
fn a_release_without_its_checksum_is_refused() {
    let json = r#"[
      {
        "tag_name": "desktop-v0.3.0",
        "draft": false,
        "prerelease": false,
        "assets": [
          {
            "name": "ppipac-desktop-linux-x86_64.tar.gz",
            "browser_download_url": "https://example.invalid/a.tar.gz",
            "size": 1
          }
        ]
      }
    ]"#;
    let release = update::parse_releases(json.as_bytes())
        .expect("parse")
        .expect("release");
    let error = release
        .asset_for("x86_64-unknown-linux-gnu")
        .expect_err("no checksum");
    assert!(matches!(error, UpdateError::NoChecksum { .. }), "{error:?}");
}

#[test]
fn a_platform_missing_from_the_newest_release_falls_back_to_the_older_one() {
    // 0.1.10 shipped Linux only (the Windows and macOS matrix jobs failed);
    // a Windows machine must get 0.1.9 instead of "no asset for this platform".
    let releases = update::parse_all_releases(FIXTURE.as_bytes()).expect("the feed parses");

    let chosen = update::installable(&releases, "x86_64-pc-windows-msvc").expect("fallback");
    assert_eq!(chosen.tag, "desktop-v0.1.9");

    let chosen = update::installable(&releases, "x86_64-unknown-linux-gnu").expect("linux");
    assert_eq!(chosen.tag, "desktop-v0.1.10");

    // The prerelease and the draft are never candidates.
    assert!(releases
        .iter()
        .all(|release| !release.version.is_prerelease()));
    assert!(releases
        .iter()
        .all(|release| release.tag != "desktop-v0.2.0"));
}

#[test]
fn the_platform_map_matches_the_release_workflow() {
    // These are the platform labels `.github/workflows/desktop-release.yml`
    // bakes into `ppipac-desktop-<platform>.<ext>`.
    for (target, platform) in [
        ("x86_64-unknown-linux-gnu", "linux-x86_64"),
        ("aarch64-unknown-linux-gnu", "linux-aarch64"),
        ("x86_64-pc-windows-msvc", "windows-x86_64"),
        ("aarch64-apple-darwin", "macos-arm64"),
        ("x86_64-apple-darwin", "macos-x86_64"),
    ] {
        assert_eq!(
            update::platform_for_target(target).expect("platform"),
            platform
        );
    }

    // The build we are testing must be one of them, otherwise the running app
    // could never update itself.
    assert!(
        !update::host_target().is_empty(),
        "host_target must be supported"
    );
    assert!(update::platform_for_target(update::host_target()).is_ok());
}
