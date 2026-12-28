# PACKAGING.md

Ruční kroky, které nejde automatizovat v CI. Všechny balíčky kromě vlastního apt repo se sestavují/publikují ručně člověkem.

## 1. AUR (Arch Linux)

Balíček: `ppipac-desktop-bin`, repo `packaging/aur/ppipac-desktop-bin/`.

1. Vytvořit si účet na [archlinux.org](https://archlinux.org).
2. Vygenerovat SSH klíč a přidat ho do AUR účtu (pro push do `aur.archlinux.org`).
3. Naklonovat git repozitář balíčku:

   ```sh
   git clone ssh://aur@aur.archlinux.org/ppipac-desktop-bin.git
   ```

4. Zkopírovat `PKGBUILD` a `.SRCINFO` z `packaging/aur/ppipac-desktop-bin/` do tohoto repozitáře.
5. `git commit` a `git push` — to spustí sestavení na AUR.

## 2. Snap (Snapcraft)

1. Vytvořit si účet na [snapcraft.io](https://snapcraft.io).
2. Před prvním nahráním zaregistrovat název snapu `ppipac`.
3. Přihlásit se:

   ```sh
   snapcraft login
   ```

4. Sestavit a nahrát:

   ```sh
   snapcraft upload --release=stable ppipac_*.snap
   ```

   (nebo `snapcraft push`)

## 3. Vlastní apt repozitář

- `.deb` balíčky se **nesestavují v GitHub release workflow** automaticky pro veřejné apt repo — člověk musí provozovat vlastní apt repozitář (např. pomocí `reprepro` nebo `aptly`).
- Balíčky podepisovat vlastním GPG klíčem.
- Repo do `sources.list` uživatelům přidat ručně.

## 4. Flatpak — NEDĚLEJ

Flathub zakazuje manifesty psané AI. Uživatel si musí Flatpak manifest napsat sám. V repozitáři žádný flatpak manifest není a nebude.

## 5. Obecně

- Release tag `desktop-v*` musí souhlasit s verzí v `apps/desktop/Cargo.toml` (workflow to hlídá).
- Bináře se sestavují v GitHub Actions `desktop-release.yml` při pushnutí tagu `desktop-v*`.
