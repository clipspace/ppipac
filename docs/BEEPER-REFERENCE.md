# Beeper Android — measured reference

Ground truth for making ppipac look like Beeper (`com.beeper.android`): measurements only,
no Beeper code, logic, assets or fonts. Screenshots live in `/tmp/opencode/beeper/shots/`,
cited by URL, never vendored.

## Provenance

| field | value |
|---|---|
| app id | `com.beeper.android`, codename **booper**, `com.beeper.chat.booper.MainActivity` |
| version | **4.69.0** / `1744168596`, minSdk 32, targetSdk 36, compileSdk 37 |
| bundle | APKPure XAPK, 218 094 712 B, sha256 `4e888240bca3cdee5fac15d01ee10ff788cdb739dbf3b1ed9b37dc3b6dd23550` |
| apks | base `ceffa0b3…f8375cb` + `config.arm64_v8a` + `config.en` `76e74d46…` + `config.mdpi` `c2e0715a…`; **no** xxhdpi split, **no** `cs` split |
| source | `d.apkpure.com/b/XAPK/com.beeper.android?versionCode=1744168596&nc=arm64-v8a&sv=32`, 2026-12-13 |
| shots | APKPure's mirror of Play: `image-eo.winudf.com/v2/image1/Y29tLmJlZXBlci5hbmRyb2lkX3NjcmVlbl8{0..6}_…/screen-N.jpg`, 1080×1920. Play's own gallery is empty (icon + 7 video thumbs only) |
| licence | **proprietary** — measured numbers only; no code, assets or decompiled logic |

## How much is knowable

**The UI is Compose, not inflate.** 4 dex (26.6 MB) reference `androidx/compose/{ui,runtime,
foundation,material3,material,animation}`; one launcher activity plus icon aliases; all 1203
`res/layout` entries are library files (AppCompat, ExoPlayer, MLKit, Glance). So the palette,
spacing and type scale are Kotlin constants: **not recoverable**, marked `UNVERIFIED (Compose
runtime)` below. What did leak: window/splash colour, font families, the full copy deck (2114
strings — tells us the taxonomy), and asset naming (tells us structure). Counts: 93 `color`
(61 literal hex, 30 night), 80 `dimen`, 274 `style`, 5 `font`, 2114 `string`.

## Colours

Only app-authored resource colour: `color/surface` `#FFFFFFFF` light / `#FF000000` night
(window + splash). `glance_colorBackground #FFFBFE` is Material3's default for the widget; the
other 91 are AppCompat/Material/ExoPlayer boilerplate — ignore. Screenshot-sampled palette
(JPEG, ±1 step) is the only real source of brand values:

| role | value | measured at |
|---|---|---|
| surface / list / sheet | `#FFFFFF` | all screens |
| primary text | `#000000` | inbox row title |
| secondary text | `#6B6B6B` (`#6A–#71`) | inbox preview |
| brand blue: outgoing bubble, active chip, unread pill | `#0A4EFB` (`#0850FC`, `#0D4EFA`) | bubbles, "All" chip, counts |
| muted chip / icon circle / attachment bar | `#F0F0F0` | filter chips, quick actions |
| search field | `#EBEBEB` | search |
| selected row (rounded, inset from edges) | `#E0E0E0`–`#E5E5E5` | space sheet, inbox row |
| incoming bubble | `#F6F6F6` | chat |
| label swatches | **gradients** (blue→cyan→green→lime→yellow; orange→pink→magenta→violet) + flat `#E5E5E5`, `#1F2024` | label editor |
| dark theme (`pref_theme_beeper_dark`, night `#000000`) | `UNVERIFIED (Compose runtime)` | — |

## Geometry and type

All 80 resource dimens are library defaults (`mtrl_min_touch_target_size 48dp`, …) → nothing
app-specific: `UNVERIFIED (Compose runtime)`. Measured on the 1080×1920 renders — ratios are
safe, dp conversions are not:

| property | value |
|---|---|
| inbox row pitch | ≈180 px (two-line preview) |
| avatar network glyph / account-picker icon | **16 dp** (`inbox_whatsapp_16px`) / **24 dp** (`ic_*_network_24`) |
| unread badge | ≈78×58 px blue pill, at the preview block's trailing edge |
| bubble radius | ≈22 px (~8 % of content width), not fully round |
| pinned circles | 3 per row, max 9 (`toast_pinned_chats_limit`) |
| bars | floating, inset, pill-shaped (bottom pins toolbar, space-sheet footer) |
| fonts | `haskoy_extrabold`, `haskoy_semibold`, `haskoy_medium`, `knicknack_bold`, `material_symbols_rounded` |
| type scale (sizes/lh/tracking) | `UNVERIFIED (Compose runtime)`; observed ≈16 sp row title, ≈15 sp preview, ≈22–26 sp screen title, ≈13 sp timestamp |

Haskoy is commercially licensed — substitute ppipac's own grotesque, match sizes/weights only.

## Screens (structural facts, rebuild order)

| shot | screen | structure |
|---|---|---|
| 0 | Connect Chat Accounts | back ‹ / ⋯; centred blue H1; grey subtitle; grey rounded search; 4-column app grid, icon + 2-line caption on a slightly grey panel |
| 1 | Inbox (Pro) | left "Inbox ⌄" (= space switcher), compose icon right; pinned circles + captions, unread pill right of caption, mute glyph right of name; rows: avatar + network badge, name left / timestamp right one baseline, **2-line** grey preview, count pill at preview end, hairline divider inset to text start; **no** chevrons |
| 2 | Chat | back ‹, avatar+name, call + ⓘ; outgoing blue fill / white text / inline timestamp bottom-right; incoming grey fill / black text; small centred grey network caption between groups ("LinkedIn"); reaction pill straddling the bubble edge; "Switch chat" sheet = grey caption + rows (avatar+network badge, name, handle), active row a grey rounded rect inset from sheet edges |
| 3 | Search | grey pill field with back ‹ inside; "All / Inbox" chips (blue = active, grey = not); 6 grey circles (Images, Videos, Locations, Links, Files, Audio) icon+caption; then inbox rows; composer toolbar: black circle ‹, GIF, gear, image-search, sticker, divider, ⋯, mic |
| 4 | Label editor | centred title; large rounded-square gradient icon; grey pill field; 3 rows of circular swatches (active = white ring); mono icon grid; same composer toolbar |
| 5 | Space switcher sheet | handle; icon+label rows (Inbox, Archive, Reminders, Requests (3), Low Priority); network rows with brand glyph, mute glyph, ⋯; active row grey rounded rect; floating footer: gear circle + "+ New Space" pill + "Edit" pill |
| 6 | Desktop promo | inbox on a desktop frame: traffic lights, "Inbox ⌄", ☰ / ⌕ / compose; selected row = grey rounded inset card |

Jáchym's five own shots agree: white cards, grey captions, blue unread pills, blue accent,
floating pill toolbars, grey active row, huge gradient profile avatar with camera FAB,
per-sender coloured names, "View Replies", reaction pills, composer = circular `+` + grey
pill with mic. Two disagreements: (a) the circle row is *pinned conversations* (max 9), not
stories; (b) "+ New Space" is a grey pill inside the sheet, not a blue FAB. The floating
bottom bar over the inbox is real: `pref_bottom_pins_title` "Bottom Pins Toolbar" — "Show
pinned chats as a compact floating toolbar at the bottom of the inbox".

## Settings taxonomy (string resources)

`pref_category_*` set, order **not** recoverable (alphabetical in resources): Appearance · App
Icon · Theme Settings · Color Palette · Colors (light/dark) · Bubbles · Sender Appearance ·
Emojis · Stickers · Inbox · Reading experience · Notifications · Privacy & Security ·
Disappearing messages · Media · Storage · Transcriptions · Chat Accounts · Subscriptions ·
Profile · General · Preferences · Labs · Help · Changelog · Developer · [INTERNAL].
Supporting labels: `account_details` "Account Details", `plan_title` "Plan", `plan_beeper_free`,
`chat_accounts_title`, `inbox_section_{inbox,spaces,chats,frequently_contacted,group_members}`,
`inbox_filter_{all,dm,unread,groups,drafts,unanswered}`, `view_replies`, `pref_bottom_pins_*`,
`pref_inbox_mode_{pro,minimal}` (with `inbox_setting_pro_dark|light` previews),
`pref_theme_{beeper,beeper_light,beeper_dark,dynamic,custom}`, `pref_category_incognito`, and
`NetworkSettings{SectionTitle,ListItem,DeviceItem,Divider}` — the settings screen is section
titles + rows + dividers.

## Delta: Beeper measured → ppipac today

| element | Beeper | ppipac today | change |
|---|---|---|---|
| ground | `#FFFFFF` light / `#000000` night, flat, no card shadow | palette `ground` (warm dark) in `lib/theme.ts` | add a light scheme; the `beeper` mode in `lib/appearance.ts` pins `#1F1F1F` — the real client is white in light mode |
| accent | `#0A4EFB` | `#1E88E5` (mode `sendColor`/`unreadBadge`) | one blue for bubble, chip, badge, FAB |
| ink pair | `#000000` / `#6B6B6B` | cream `colors.text` / `colors.muted` | light-mode ink |
| fills | `#F0F0F0` chip, `#EBEBEB` search, `#E0E0E0` selected | `#2E2E2E` / `#2A2A2A` | grey ramp; selection is a filled inset rect, not a tint |
| bubbles | `#F6F6F6` in / blue out, radius ≈22 px, no tail | `#2E2E2E`, `bubbleRadius 18`, `tailRadius 0` | light bubble, larger radius |
| inbox row | avatar + 16 dp network badge, name/timestamp one baseline, 2-line preview, count pill, inset hairline | `components/chat-row.tsx`: 1-line preview (truncate 90), badge yes, no network glyph | second preview line + network glyph |
| composer | circular `+` (44) + grey pill holding the mic, floating | `components/composer.tsx`: radius 22 pill, 44 send circle | `+` / pill-with-mic, floating with shadow |
| settings | index of separate white cards under grey captions | `components/settings/` flat list | card grouping + captions (APPEARANCE-V2 owns the architecture) |

## What we must not imitate

- Icon set: `ic_*_network_24`, `inbox_*_16px`, `composer_*_icon`, `plan_badge_*` — redraw from
  ppipac geometry.
- Gradient avatar artwork and the exact gradient swatch stops.
- `haskoy_*.ttf`, `knicknack_bold.ttf`, `material_symbols_rounded.ttf`, and the Lottie
  onboarding animations (`onboarding_email|key|username`, `exclamation/heart/joy_laughing`).
- Beeper copy strings verbatim ("Bottom Pins Toolbar", "Rate Beeper", …) and the wordmark.
