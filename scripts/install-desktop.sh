#!/bin/sh
#Co-created by ai DeepSeek V4.1 Flash 1017
# ppipac desktop installer for Linux and macOS.
#
#   curl -fsSL https://ppipac.solta.tech/i | sh
#
# Downloads the newest desktop-v* GitHub release, verifies its sha256 and puts
# one binary in $XDG_BIN_HOME (default ~/.local/bin). No sudo, no system dirs.
# Safe to run again: it replaces the binary in place, and also (re)installs the
# desktop file and icons under $XDG_DATA_HOME (default ~/.local/share).
set -eu

REPO=clipspace/ppipac
API="https://api.github.com/repos/$REPO/releases?per_page=30"
FEED="https://github.com/$REPO/releases.atom"

say() { printf 'ppipac: %s\n' "$*" >&2; }
die() { printf 'ppipac: %s\n' "$*" >&2; exit 1; }

# Quote a path as one Desktop Entry Exec argument: double quotes, with the
# characters the spec reserves inside them escaped, then the string-level
# backslash escape on top, and % doubled because it starts a field code.
desktop_exec() {
    # shellcheck disable=SC2016 # the $ and ` are sed literals, not expansions
    printf '"%s"' "$(printf '%s' "$1" | sed -e 's/[\\"`$]/\\&/g' -e 's/\\/\\\\/g' -e 's/%/%%/g')"
}

os=$(uname -s)
case "$os" in
    Linux)
        case "$(uname -m)" in
            x86_64 | amd64) platform=linux-x86_64 ;;
            aarch64 | arm64) platform=linux-aarch64 ;;
            *) die "unsupported architecture $(uname -m) on Linux, need x86_64 or aarch64" ;;
        esac
        ;;
    Darwin)
        case "$(uname -m)" in
            arm64) platform=macos-arm64 ;;
            x86_64) platform=macos-x86_64 ;;
            *) die "unsupported architecture $(uname -m) on macOS, need arm64 or x86_64" ;;
        esac
        ;;
    *) die "only Linux and macOS are supported, this machine is $os" ;;
esac

for tool in curl tar install; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is required but not installed"
done
if command -v sha256sum >/dev/null 2>&1; then
    sha() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
    sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
    die "need sha256sum or shasum to verify the download"
fi

# Decide where the binary goes before downloading anything: a missing HOME must
# not abort the script after the install has already happened.
if [ -z "${XDG_BIN_HOME:-}" ] && [ -z "${HOME:-}" ]; then
    die "neither XDG_BIN_HOME nor HOME is set; cannot choose an install directory"
fi
bin_dir=${XDG_BIN_HOME:-${HOME:?HOME is not set}/.local/bin}

# Where the desktop file and icons go.
if [ -z "${XDG_DATA_HOME:-}" ] && [ -z "${HOME:-}" ]; then
    die "neither XDG_DATA_HOME nor HOME is set; cannot choose a data directory"
fi
data_dir=${XDG_DATA_HOME:-${HOME:?HOME is not set}/.local/share}

# Menus pick new files up on their own eventually; this only makes it instant.
refresh_menu() {
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database "$data_dir/applications" >/dev/null 2>&1 || true
    fi
    if command -v gtk-update-icon-cache >/dev/null 2>&1; then
        gtk-update-icon-cache -qt "$data_dir/icons/hicolor" >/dev/null 2>&1 || true
    fi
}

# --uninstall removes only the files this script installs. Settings, the session
# and the message cache stay.
if [ "${1:-}" = "--uninstall" ]; then
    desktop_file="$data_dir/applications/tech.solta.ppipac.desktop"
    icon_192="$data_dir/icons/hicolor/192x192/apps/tech.solta.ppipac.png"
    icon_512="$data_dir/icons/hicolor/512x512/apps/tech.solta.ppipac.png"

    removed=0
    for f in "$bin_dir/ppipac-desktop" "$desktop_file" "$icon_192" "$icon_512"; do
        if [ -e "$f" ] || [ -L "$f" ]; then
            if rm -f "$f" 2>/dev/null; then
                say "removed: $f"
                removed=$((removed + 1))
            else
                say "warning: cannot remove $f"
            fi
        fi
    done

    refresh_menu

    if [ "$removed" -eq 0 ]; then
        say "nothing was removed (no ppipac files were installed)"
    else
        say "uninstalled $removed file(s)"
    fi
    exit 0
fi

# Newest *published* desktop-v* tag, from the API; the feed is the fallback when
# GitHub rate-limits an anonymous client (60 requests an hour per address).
# The API returns pretty-printed JSON, one field per line and newest first, so
# walk the lines: remember the tag, then accept it only when that release turns
# out to be neither a draft nor a pre-release (the same two things the in-app
# updater skips).
tag=$(curl -fsSL "$API" 2>/dev/null |
    awk '
        /"tag_name"/ {
            if ($0 ~ /"tag_name": *"desktop-v/) {
                tag = $0
                sub(/.*"tag_name": *"/, "", tag)
                sub(/".*/, "", tag)
            } else {
                tag = ""
            }
            next
        }
        /"draft": *true/ { tag = "" }
        /"prerelease": *true/ { tag = "" }
        /"prerelease": *false/ {
            if (tag != "") { print tag; exit }
        }
    ') || tag=""
if [ -z "$tag" ]; then
    say "github api unavailable, falling back to the release feed"
    # The atom feed does not flag pre-releases. Requiring the tag to end right
    # after the patch digits anchors it: `desktop-v0.2.0-rc.1` has a suffix and
    # no longer matches, so it is skipped instead of truncated to 0.2.0.
    tag=$(curl -fsSL "$FEED" 2>/dev/null |
        grep -Eo 'releases/tag/desktop-v[0-9]+(\.[0-9]+)*"' |
        head -1 | sed 's|.*/||; s|"$||') || tag=""
fi
[ -n "$tag" ] || die "no desktop-v* release found at https://github.com/$REPO/releases"

base="https://github.com/$REPO/releases/download/$tag/ppipac-desktop-$platform"
# POSIX mktemp on macOS needs an explicit template; the GNU form accepts one too.
tmp=$(mktemp -d "${TMPDIR:-/tmp}/ppipac.XXXXXX") || die "cannot create a temporary directory"
trap 'rm -rf "$tmp"' EXIT INT TERM

curl -fsSL -o "$tmp/dl.tar.gz" "$base.tar.gz" 2>/dev/null ||
    die "no $platform build in $tag ($base.tar.gz)"
curl -fsSL -o "$tmp/dl.sha256" "$base.tar.gz.sha256" 2>/dev/null ||
    die "cannot download the checksum $base.tar.gz.sha256"

want=$(awk 'NR==1 {print $1}' "$tmp/dl.sha256")
got=$(sha "$tmp/dl.tar.gz")
[ "$want" = "$got" ] || die "checksum mismatch: expected $want, got $got"

member=$(tar -tzf "$tmp/dl.tar.gz" | grep -E '(^|/)ppipac-desktop$' | head -1)
[ -n "$member" ] || die "the archive contains no ppipac-desktop binary"
# Stream that one member to stdout: nothing from the archive is ever created on
# disk, so a symlink listed before the real file cannot redirect the write.
tar -xzOf "$tmp/dl.tar.gz" "$member" > "$tmp/ppipac-desktop" ||
    die "cannot extract $member"
[ -s "$tmp/ppipac-desktop" ] || die "extracting $member produced an empty file"

mkdir -p "$bin_dir" || die "cannot create $bin_dir"
# Write beside the target and move it in, so an already running ppipac keeps
# its old inode instead of failing with "text file busy".
install -m 0755 "$tmp/ppipac-desktop" "$bin_dir/.ppipac-desktop.$$" ||
    die "cannot install into $bin_dir"
mv -f "$bin_dir/.ppipac-desktop.$$" "$bin_dir/ppipac-desktop" ||
    die "cannot install into $bin_dir"

# Application menu entry and icon. The client already works at this point, so
# nothing here may fail the install.
add_menu_entry() {
    apps_dir="$data_dir/applications"
    icons_dir="$data_dir/icons/hicolor"
    mkdir -p "$apps_dir" "$icons_dir/192x192/apps" "$icons_dir/512x512/apps" || return 1
    for size in 192 512; do
        if curl -fsSL --max-time 30 -o "$tmp/icon-$size.png" \
            "https://raw.githubusercontent.com/$REPO/$tag/apps/desktop/assets/icon-$size.png"; then
            install -m 0644 "$tmp/icon-$size.png" "$icons_dir/${size}x$size/apps/tech.solta.ppipac.png" || return 1
        else
            say "could not download the $size px icon"
        fi
    done
    cat > "$tmp/ppipac.desktop" <<EOF || return 1
[Desktop Entry]
Type=Application
Version=1.0
Name=ppipac
GenericName=Messenger
Comment=All your chats in one place
Exec=$(desktop_exec "$bin_dir/ppipac-desktop")
Icon=tech.solta.ppipac
Terminal=false
Categories=Network;InstantMessaging;
Keywords=chat;messages;whatsapp;instagram;
StartupWMClass=tech.solta.ppipac
EOF
    install -m 0644 "$tmp/ppipac.desktop" "$apps_dir/tech.solta.ppipac.desktop" || return 1
    refresh_menu
}

if [ "$os" = Linux ]; then
    add_menu_entry || say "could not add ppipac to the application menu"
fi

# Binaries are unsigned. A fresh curl download usually has no quarantine flag,
# but clear one if it is there so Gatekeeper does not block the first launch.
if [ "$os" = Darwin ] && command -v xattr >/dev/null 2>&1; then
    xattr -dr com.apple.quarantine "$bin_dir/ppipac-desktop" 2>/dev/null || true
fi

case ":$PATH:" in
    *":$bin_dir:"*) launch=ppipac-desktop ;;
    *)
        case "${SHELL:-}" in
            *fish) say "add to ~/.config/fish/config.fish:  fish_add_path $bin_dir" ;;
            *bash) say "add to ~/.bashrc:  export PATH=\"$bin_dir:\$PATH\"" ;;
            *zsh) say "add to ~/.zshrc:  export PATH=\"$bin_dir:\$PATH\"" ;;
            *) say "add to your shell profile:  export PATH=\"$bin_dir:\$PATH\"" ;;
        esac
        launch="$bin_dir/ppipac-desktop"
        ;;
esac

printf 'installed %s (%s)\n' "$bin_dir/ppipac-desktop" "$tag"
printf 'launch it with: %s\n' "$launch"
if [ "$os" = Darwin ]; then
    say "the binary is unsigned; if macOS blocks it, allow it in System Settings > Privacy & Security"
fi
