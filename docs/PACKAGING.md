# Desktop packages

Pushing a `desktop-v*` tag builds the archives and the `.deb` files (amd64 and
arm64) and uploads them to the GitHub release. The steps below need a person's
account and are done by hand. A packaged client in `/usr` or a snap never
updates itself: `--self-update` stops because the folder is not writable.

## Install script

`curl -fsSL https://ppipac.solta.tech/i | sh` puts the client in `~/.local/bin`
and adds a menu entry with an icon. `sh install-desktop.sh --uninstall` removes
those files and keeps your settings.

## .deb

`sudo apt install ./ppipac-desktop-linux-x86_64.deb` (Ubuntu 22.04+, Debian 12+).
There is no apt repository, so apt does not offer updates. That would need a
hosted repository (`aptly` or `reprepro`) and a GPG key to sign it.

## AUR

1. Create an account on <https://aur.archlinux.org> and add an SSH public key.
2. `git clone ssh://aur@aur.archlinux.org/ppipac-desktop-bin.git`
3. For a new version set `pkgver`, then run `updpkgsums` and
   `makepkg --printsrcinfo > .SRCINFO` in `packaging/aur/ppipac-desktop-bin`.
4. Test with `makepkg -si`, copy the three files to the clone, commit and push.

## Snap

1. Create an account on <https://snapcraft.io>, then `snapcraft login` and
   `snapcraft register ppipac`.
2. Set the version and both URLs in `packaging/snap/snap/snapcraft.yaml`, run
   `snapcraft` in `packaging/snap` and try the result:
   `sudo snap install --dangerous ppipac_*.snap`.
3. Set `grade: stable`, rebuild, `snapcraft upload --release=stable ppipac_*.snap`.

The snap has not been built or tested yet.

## Flathub

Flathub does not accept AI-generated manifests or submissions opened by an AI
agent, so there is none here on purpose. Whoever submits it writes the manifest
and the pull request and discloses AI use in the project. The files in
`packaging/linux` can be reused only if Flathub's current rules allow it.
