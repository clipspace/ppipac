#!/bin/sh
#Co-created by ai DeepSeek V4.1 Flash 1017
# ppipac desktop installer for Linux.
#
#   curl -fsSL https://ppipac.solta.tech/i | sh
#
# Downloads the newest desktop-v* GitHub release, verifies its sha256 and puts
# one binary in $XDG_BIN_HOME (default ~/.local/bin). No sudo, no system dirs.
# Safe to run again: it replaces the binary in place.
set -eu

REPO=clipspace/ppipac
API="https://api.github.com/repos/$REPO/releases?per_page=30"
FEED="https://github.com/$REPO/releases.atom"

say() { printf 'ppipac: %s\n' "$*" >&2; }
die() { printf 'ppipac: %s\n' "$*" >&2; exit 1; }

case "$(uname -s)" in
    Linux) ;;
    *) die "only Linux is supported, this machine is $(uname -s)" ;;
esac
case "$(uname -m)" in
    x86_64 | amd64) platform=linux-x86_64 ;;
    aarch64 | arm64) platform=linux-aarch64 ;;
    *) die "unsupported architecture $(uname -m), need x86_64 or aarch64" ;;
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

# Newest desktop-v* tag, from the API; the feed is the fallback when GitHub
# rate-limits an anonymous client (60 requests an hour per address).
tag=$(curl -fsSL "$API" 2>/dev/null |
    tr '{' '\n' |
    sed -n 's/.*"tag_name": *"\(desktop-v[^"]*\)".*/\1/p' |
    head -1) || tag=""
if [ -z "$tag" ]; then
    say "github api unavailable, falling back to the release feed"
    tag=$(curl -fsSL "$FEED" 2>/dev/null |
        grep -o 'releases/tag/desktop-v[0-9.]*' |
        head -1 | sed 's|.*/||') || tag=""
fi
[ -n "$tag" ] || die "no desktop-v* release found at https://github.com/$REPO/releases"

base="https://github.com/$REPO/releases/download/$tag/ppipac-desktop-$platform"
tmp=$(mktemp -d) || die "cannot create a temporary directory"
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
tar -xzf "$tmp/dl.tar.gz" -C "$tmp" "$member" || die "cannot extract $member"

bin_dir=${XDG_BIN_HOME:-$HOME/.local/bin}
install -d -m 0755 "$bin_dir" || die "cannot create $bin_dir"
# Write beside the target and move it in, so an already running ppipac keeps
# its old inode instead of failing with "text file busy".
install -m 0755 "$tmp/$member" "$bin_dir/.ppipac-desktop.$$" || die "cannot install into $bin_dir"
mv -f "$bin_dir/.ppipac-desktop.$$" "$bin_dir/ppipac-desktop"

case ":$PATH:" in
    *":$bin_dir:"*) launch=ppipac-desktop ;;
    *)
        case "${SHELL##*/}" in
            fish) say "add to ~/.config/fish/config.fish:  fish_add_path $bin_dir" ;;
            bash) say "add to ~/.bashrc:  export PATH=\"$bin_dir:\$PATH\"" ;;
            zsh) say "add to ~/.zshrc:  export PATH=\"$bin_dir:\$PATH\"" ;;
            *) say "add to your shell profile:  export PATH=\"$bin_dir:\$PATH\"" ;;
        esac
        launch="$bin_dir/ppipac-desktop"
        ;;
esac

printf 'installed %s (%s)\n' "$bin_dir/ppipac-desktop" "$tag"
printf 'launch it with: %s\n' "$launch"
