#!/usr/bin/env bash
# Build a .deb around an already built client.
# usage: build-deb.sh <binary> <version> <amd64|arm64> <output.deb>
set -euo pipefail
[ $# -eq 4 ] || { echo "usage: $0 <binary> <version> <amd64|arm64> <output.deb>" >&2; exit 64; }
binary=$1 version=$2 arch=$3 output=$4
root=$(cd "$(dirname "$0")/../.." && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
chmod 0755 "$stage"

install -Dm0755 "$binary" "$stage/usr/bin/ppipac-desktop"
install -Dm0644 "$root/LICENSE" "$stage/usr/share/doc/ppipac-desktop/copyright"
install -Dm0644 -t "$stage/usr/share/applications" "$root/packaging/linux/tech.solta.ppipac.desktop"
install -Dm0644 -t "$stage/usr/share/metainfo" "$root/packaging/linux/tech.solta.ppipac.metainfo.xml"
for size in 192 512; do
  install -Dm0644 "$root/apps/desktop/assets/icon-$size.png" \
    "$stage/usr/share/icons/hicolor/${size}x$size/apps/tech.solta.ppipac.png"
done

# Only libgcc, libm and libc are linked; the rest is opened at run time, so
# dpkg-shlibdeps would miss it. Check with: strings ppipac-desktop | grep '\.so'
mkdir -p "$stage/DEBIAN"
cat > "$stage/DEBIAN/control" <<EOF
Package: ppipac-desktop
Version: $version
Architecture: $arch
Section: net
Priority: optional
Maintainer: Solta Tech <agent@bot.solta.tech>
Homepage: https://github.com/clipspace/ppipac
Installed-Size: $(du -ks "$stage/usr" | cut -f1)
Depends: libc6 (>= 2.35), libgcc-s1, libegl1, libwayland-client0, libwayland-egl1, libx11-6, libx11-xcb1, libxcursor1, libxi6, libxkbcommon0, libxkbcommon-x11-0
Recommends: mesa-vulkan-drivers
Description: All your chats in one place
 Native desktop client for a ppipac server. It brings conversations from
 several networks into one inbox. The vault is unlocked on your device.
EOF
dpkg-deb --root-owner-group --build "$stage" "$output"
