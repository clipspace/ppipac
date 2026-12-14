# Instagram Android — measured reference

Ground truth for making ppipac's Instagram mode read as Instagram Direct
(`com.instagram.android`). Measurements, colours and geometry only: no
Instagram code, assets, icons, gradient artwork, typeface or copy ships.
Screenshots live in `/tmp/opencode/ig/shots/` and are cited by URL, never
vendored.

Read with `docs/WHATSAPP-REFERENCE.md` (the same treatment for WhatsApp, and
the scale/dp method this file reuses), `docs/BEEPER-REFERENCE.md` (the
"Compose means nothing is recoverable" case — Instagram is the opposite), and
`docs/APPEARANCE-V2.md` (the variant layer that consumes these numbers).

Status: research, `beta`, 2026-12-14. Pass 1 read the APK and the Play gallery;
pass 2 added four web assets (§0) and settled the outgoing fill. No app code
changed.

## 0. Provenance

| field | value |
|---|---|
| app id | `com.instagram.android` |
| version | **374.0.0.43.67**, versionCode `377811854`, minSdk 28, targetSdk 35, compileSdk 35 |
| apk | APKPure **single APK** (the site's `b/APK` endpoint; the XAPK endpoint answered HTML), 86 300 172 B, sha256 `14d1971f66139b996be51ad1365cd57dc09427e21323de092f59fcb35c04468b` |
| source | `d.apkpure.com/b/APK/com.instagram.android?versionCode=377811854`, 2026-12-14 — needs a mobile UA and `apkpure.com` as referer |
| shots | Play listing gallery (19 images): `play.google.com/store/apps/details?id=com.instagram.android&hl=en&gl=US`, each at `=w2000`. Used: **shot 4** "Send messages, memes, and more" (phone, **light** group chat) and **shot 12** (tablet inbox + chat, two-pane). APKPure's mirror of the same Play set is `image-eo.winudf.com/v2/image1/Y29tLmluc3RhZ3JhbS5hbmRyb2lkX3NjcmVlbl8*…` (1080×1920 crops, `?fakeurl=1&type=.jpg`) |
| tools | `aapt2` 2.19-11948202 (`~/.android-ppipac/sdk/build-tools/35.0.0`) for the resource table and XML drawables; a 160-line AXML reader plus a 12-line resolver for `@color`/`@dimen`/`?attr` chains; `sharp` for pixel sampling. Nothing installed, nothing run, no sign-in |
| licence | **proprietary** — measured numbers only |

Shots map: **4** light 1:1/group chat, full phone mock · **12** tablet inbox +
chat · **5** feed with the story tray (not DM) · **7** Notes composer (not DM)
· **2/10** comments sheet (not DM) · 1/3/6/8/9/11/13–19 Reels, Stories,
profile, marketing cards — none of them DM.

### Second pass — web sources, accessed 2026-12-14

The Play gallery was the only asset in pass 1. These four were added to settle
the outgoing bubble and the long-press menu; all are Meta artboards or press
captures, **none is a plain Android device capture**. Downloaded to
`/tmp/opencode/ig/shots/`, cited by URL, not vendored.

| file | source | what it shows | limits |
|---|---|---|---|
| `ipad-direct.png` | App Store iPad shot, `itunes.apple.com/lookup?id=389801252&country=us` version 458.0.0 (2026-12-07), `…/10.5__Direct.png/1668x2224bb.png` — delivered **1668×1251**, sRGB, no ICC | DM inbox + thread, light, two-pane; exact PNG hexes | a promo frame, not 1:1; only ratios are usable |
| `bundle.jpg` | Meta press bundle, `about.fb.com/wp-content/uploads/2024/03/IG-Messaging-Bundle_Header.jpg`, **1920×1080** | long-press reaction bar + action card, outgoing bubble | hero art, scale unknown |
| `ta-pin.png` | `img.tuttoandroid.net/wp-content/uploads/2025/02/Instagram-DM-fissare-messaggi-in-cima-alle-conversazioni-1.png`, **1920×1080** | pin-message announcement: thread, long-press card, composer | same |
| `pcmag.jpg` | `sm.pcmag.com/pcmag_au/photo/i/instagrams/instagrams-new-message-scheduling-feature_zvs6.jpg`, **3840×2160** | device capture of a light thread + schedule sheet | iOS, and one phone is dimmed |

Negative result worth recording: `help.instagram.com/<id>` answers **400** to
`curl` with any browser UA. Through `r.jina.ai` the article text comes back, but
its only images are 1× UI chips
(`static.xx.fbcdn.net/assets/?set=content_operations_help_center&name=instagram-direct*`) —
no full screens, so nothing measurable. Image search engines likewise return
logo/stock art for every query; they are not a source.

## 1. How much is knowable — the opposite of Beeper

Instagram is mostly **XML-inflated**, not Compose. Every layout name survived
(`direct_thread_*`, `direct_composer_*`, `thread_message_*`, `action_sheet_*`,
`direct_inbox_*`), and so did every `style`, `dimen`, `color` and `attr` name —
unlike WhatsApp, where only `id` names survived.

Two packaging details matter:

| fact | detail |
|---|---|
| layouts are **not files** | the APK has **0** `res/layout/*.xml`. All 6079 layout resources point at `assets/layouts.bin.xz` (861 008 B → 9 921 960 B) as `"L\|offset\|size\|crc"`, and each offset is a plain **AXML chunk** (`0x00080003`) — they decode with the same reader WhatsApp needed |
| colours are **not literals** | the DM palette is a theme: `DirectLightMode` / `DirectDarkMode` (41 items each) → `@color/grey_*` → literal hex; the global layer is `IgdsSemanticColorsLight` / `IgdsSemanticColorsDark` (260 / 242 items) → `@color/igds_prism_*` → literal hex |

So, unlike Beeper:

| recoverable | how |
|---|---|
| full DM palette, light and dark | `DirectLightMode` / `DirectDarkMode`, resolved through `@color` to hex |
| full IGDS semantic palette | `IgdsSemanticColors{Light,Dark}` + `@color/igds_prism_*` ramps |
| every literal `dp`/`sp` in a layout | AXML attribute values, attributable to a named `id` |
| every `@dimen` reference | resolved by id → value (`directRowHeight` = 72 dp, `directRowAvatar` 56 dp, …) |
| type scale | `style/DirectTextMessageStyle` (16 sp), `DirectMessageAttachmentHeader.Title` (16 sp bold), `…Subtitle` (12 sp), `thread_message_timestamp_separator` (12 sp), … |
| DM screen taxonomy | **521** DM-named layouts (`direct*`, `thread_message*`, `action_sheet*`): `direct_inbox_filter_option`, `direct_composer_external_send_button`, `thread_message_seen_indicator`, `action_sheet_row`, … |
| vector icon geometry | short XML vectors with real path data (`instagram_photo_outline_24`, `instagram_direct_filled_24`) — size/order only, **not** to copy |

| not recoverable | why |
|---|---|
| **the bubble fill and its gradient** | `messageFromMeMask` / `messageFromOthersMask` are **9-patch masks** (`unified_inbox_my_message_mask`, 134×134 px @xxhdpi) whose opaque area is a *ring*, i.e. a border cut-out, not a fill. The fill is painted underneath in Kotlin. **The "gradient bubble" candidate is now dead:** `style/DirectGradientStyle` (`0x7f14016c`) is five attrs and nothing else — `gradientColor1..5` = `@color/ring_gradient_colour1..5` (`0x7f0604f7`–`0x7f0604fb`, `#4AC9FF #4CAEFF #4D93FF #2A6DEA #0747D5`), i.e. the **story-ring** ramp. No message layout references it, so those stops were never a bubble (`§3.5`) |
| **bubble radius as a number** | the mask's inner arc measures ≈63 px at its minimum shape (= a capsule), so the 9-patch's stretch rows are what make the real corners; the radius is decided in code. Sampled instead (§6) |
| bubble padding, max width | no dimen; drawn by the message container. Sampled (§6) |
| the **outgoing fill hex** | sampled `#2961FF` on the Play mock, resource gradient `#4AC9FF→#0747D5`, shipped palette `igds_prism_indigo_05 #4A5DF9` — three different answers, see §3 |
| Instagram Sans | only the wordmark-ish assets; the typeface is not in the APK. Do not ship either |
| copy deck | **425** `string` resources, and their **names are stripped** (`string/(name removed)`; only a few library names survive, e.g. `gcm_defaultSenderId`). Instagram's product text lives in `assets/strings/*` packs. The surface taxonomy comes from layout/attr **names**, the copy does not |

Design-system surface, from class names: `com.instagram.igds.components.*`
(`IgdsMediaButton`, `IgdsTabView`, `igds_color_*` attrs) plus the newer
**Prism** layer (`igds_prism_*` colours, `prism_avatar_*` dimens). ppipac's
`lib/variant.ts` is the equivalent hook; there is no single "IGDS" number set
to import.

## 2. Reference device and the px→dp scale

There is no 1× phone render of the DM thread, so the phone chat is measured on
the Play mock in **shot 4** and the scale is anchored on a value the APK gives:

| calibration | px | ÷ dp | px/dp |
|---|---|---|---|
| chat header avatar (APK `DirectMessageBorderless.avatarSize` = **32 dp**) | 93 | 32 | **2.91** |
| sender avatar in the same render (APK grouped `avatarSize` = **28 dp**) | 83 | 28 | 2.96 |
| composer bar (APK textarea `minHeight` = **50 dp**) | 145 | 50 | 2.90 |

**scale = 2.91 px/dp**, spreading 2.90–2.96 (±2 %). Mock content width
1100 px ⇒ **378 dp**, i.e. the mock is a ~390 dp phone rendered slightly
small. Every `sampled` number below is `px ÷ 2.91`, rounded to 0.5 dp, and
carries the pixel it came from. Where the APK gives a dp, the APK wins; §12
lists the two places they disagree.

## 3. Colour tokens

### 3.1 DM surface palette — **light** (`style/DirectLightMode`, exact)

| role | value | token |
|---|---|---|
| ground / list / sheet | `#FFFFFF` | `backgroundColorPrimary` |
| raised surface | `#FFFFFF` | `elevatedBackgroundColor` |
| secondary fill (also composer, reaction pill, incoming bubble) | **`#EFEFEF`** | `messageFromOthersGrayBackground` → `chat_sticker_chat_bubble_color` (`0x7f06011a`) → `grey_1` (`0x7f0602df`) = `#FFEFEFEF`; same chain for `messageComposerRedesignBackgroundColor`, `reactionsMessagePillBackgroundColor`, `commentsMessagePillBackgroundColor`, `actionBarPressedColor` |
| divider / border | `#DBDBDB` | `dividerColor`, `messageComposerBorderColor` |
| primary text | **`#262626`** | `textColorPrimary` |
| secondary text | **`#999999`** | `textColorSecondary` |
| composer hint | `#6B6B6B` | `messageComposerRedesignHintTextColor` |
| tertiary glyph | `#C7C7C7` | `glyphColorTertiary` |
| action bar | `#FFFFFF`, pressed `#EFEFEF` | `actionBarBackgroundColor/PressedColor` |
| unread dot / list badge | **`#0095F6`** | `igds_color_list_badge` (= `igds_prism_blue_05`) |
| link / send label | `emphasized_action_color` (selector) | `DirectTextMessageStyle` -> `igds_color_primary_text`; links use `textColorLink` |

### 3.2 DM surface palette — **dark** (`style/DirectDarkMode`, exact)

| role | value | token |
|---|---|---|
| ground / list | **`#000000`** | `backgroundColorPrimary` |
| raised surface | `#262626` | `elevatedBackgroundColor` |
| second raised | `#1A1A1A` | `actionBarBackgroundColor` |
| incoming bubble / reaction pill / composer | **`#262626`** | `messageFromOthersGrayBackground`, `reactionsMessagePillBackgroundColor`, `messageComposerRedesignBackgroundColor` |
| divider | `#262626` | `dividerColor` |
| composer border (shh mode) | `#737373` | `messageComposerBorderColor` |
| primary text | **`#F5F5F5`** | `textColorPrimary` |
| secondary text | **`#999999`** | `textColorSecondary` |
| tertiary glyph | `#737373` | `glyphColorTertiary` |
| pressed row | `#363636` | `actionBarPressedColor`, `gradient_dark` |
| unread dot | `#0095F6` | `igds_color_list_badge` |

### 3.3 Global IGDS layer (profile, settings, sheets — exact)

| role | light | dark |
|---|---|---|
| primary background | `#FFFFFF` | `#000000` |
| secondary background | `#F5F5F5` | `#1A1A1A` |
| highlight / pressed | `#EFEFEF` | `#262626` |
| primary text | `#000000` | `#F5F5F5` |
| secondary text | `#737373` | `#A8A8A8` |
| separator | `#DBDBDB` | `#262626` |
| active badge (presence green) | `#1CD14F` | `#1CD14F` |
| badge (list dot) | `#0095F6` | `#0095F6` |
| primary button (indigo) | `#4A5DF9` | `#4A5DF9` |

### 3.4 The Prism ramp (literals in the colour table)

`#0095F6` blue-05 · `#0B6ED3` blue-06 · `#4A5DF9` indigo-05 · `#7638FA`
purple-05 · `#D300C5` lavender-05 · `#FF0169` pink-05 · `#FE1D37` red-05 ·
`#FF7A00` orange-05 · `#FFD600` yellow-05 · `#1CD164` green-05 ·
`#F8F9F9 #F3F5F7 #E9EDF0 #DBDFE4 #A2AAB4 #838993 #6F7680 #5E646D #2B3036
#25292E #212328` grey ramp.

### 3.5 The outgoing bubble: settled on `#4A5DF9`

Pass 1 left four candidates. The second pass took eight measurements across six
assets and the answer is the shipped palette value — flat, no gradient:

| candidate | verdict | why |
|---|---|---|
| **`#4A5DF9`** — `igds_prism_indigo_05`, `igds_color_primary_button_indigo` | **taken** | exact in the APK palette; exact (`#4A5DF9`, five samples across a 130 px flat run) in the App Store iPad PNG; `#4A5CF8` (Δ1) on a plain sent bubble in the PCMag device capture at 3840×2160, where the wall on the same row is `#FFFFFF` (i.e. not dimmed) |
| `#2961FF` — Play phone mock | rejected | the **same image** carries a second outgoing bubble at `#4A48FF` (`74,72,255`, y 2250). One mock, two identical-purpose fills ⇒ the artboards disagree with each other, so neither is a token |
| gradient `#4AC9FF→#0747D5` | rejected | those five stops are `ring_gradient_colour1..5`, the story-ring ramp; `DirectGradientStyle` is only `gradientColor1..5` pointing at them, and no `direct_*` message layout consumes it (§1) |
| `#3797F0` — ppipac today | rejected | not a value in the APK's colour table at all |

What the six assets actually measure, so the disagreement is on record:

| asset | size | element | measured |
|---|---|---|---|
| App Store iPad `10.5__Direct.png` | 1668×1251 PNG | "this is such a good shot" | `#4A5DF9` ×5, flat across x 1310→1438 |
| same image | | "love it" (plain text, same thread) | **`#0095F6`**, flat across x 1214→1438 |
| Play shot 12 (tablet) | 1600×900 JPEG | wide outgoing bubble | `#455EFF` = `#4A5DF9` + JPEG drift |
| Play shot 4 (phone) | 1743×3098 JPEG | "Yes! I'm down…" | `#2962FF` |
| Play shot 4 (phone) | | "Whoa! Yeah also saw this" | `#4A48FF` |
| PCMag scheduling capture | 3840×2160 JPEG | "HAPPY BIRTHDAY…" | `#4A5CF8` |
| Meta press bundle 2024-03 | 1920×1080 JPEG | "Can you send the pick…" | `#5F39FE` |
| tuttoandroid 2025-02 | 1920×1080 PNG | "That cliff jump was INSANE!!" | `#5441FF` |

So Meta's own artboards use four different blues for the same element, and the
**only** value that also exists as a shipped resource, and that a device capture
reproduces, is `#4A5DF9`. The freshest asset is also the one that agrees with
the APK: the App Store listing is version 458.0.0 dated 2026-12-07, while the
two violet renders are 2024-03 and 2025-02. Confidence **medium-high, ~0.8**:
the remaining doubt is the `#0095F6` bubble in the iPad mock (Instagram's action
blue, used for a plain text bubble in the same thread — either a Figma slip or a
chat theme, and nothing in these assets proves which). What would raise it to
certain: one screenshot of Jáchym's own thread on Android (§12, gap 1).

**Figma drift, so nobody re-opens this:** the mocks are systematically 4–8
units lighter than the shipped tokens. The incoming bubble measures
`#F3F5F7` in the iPad PNG and `243,245,247` in Play shot 4 — both the same
artboard grey — while the APK resolves to `#EFEFEF`. The APK wins every time;
a mock hex is only evidence when it agrees with the palette, which is why
`#4A5DF9` survives and `#2961FF` does not.

## 4. Type

| role | size / line | weight | provenance |
|---|---|---|---|
| bubble body | **16 sp** | regular | `style/DirectTextMessageStyle` |
| sender name above a bubble run | **12 sp** | regular, secondary ink | `DirectMessageSmallReplyText` (12 sp, `igds_color_secondary_text`); sampled identical |
| timestamp / day separator | **12 sp** | regular | `thread_message_timestamp_separator` |
| "Seen by" line | **12 sp** | regular | `thread_message_seen_indicator` (`seen_state_text`) |
| seen overflow ("+3") | **10 sp** | regular, 4/2 padding, r12 chip | `thread_message_seen_indicator` + `direct_seen_state_overflow_background` |
| chat header title | **14 sp** (APK) / ~16.5 dp ink (sampled) | bold | `direct_thread_action_bar_left_aligned`; **conflict, see §12** |
| chat header subtitle/handle | **12 sp** | regular, secondary | same layout |
| composer field | **16 sp**, `minHeight 50 dp`, `maxLines` from `@integer` | regular | `direct_composer_bar_text_and_camera_only` |
| composer "Send" word variant | **18 sp** bold | bold | same layout (the text send button, mostly hidden behind the arrow) |
| inbox row name | **14 sp**? | semibold | UNVERIFIED — no phone inbox render |
| attachment header title | **16 sp** bold | bold | `DirectMessageAttachmentHeader.Title` |
| attachment header subtitle | **12 sp** | regular | `DirectMessageAttachmentHeader.Subtitle` |
| settings / details row title | **14 sp** | regular | `DirectMessagesOptionsText` (14 sp) |

Instagram Sans cannot ship. A mode changes size and weight only; ppipac keeps
Instrument Sans / Bricolage.

## 5. Inbox (Direct)

Reference: **shot 12** (tablet two-pane) plus `10.5__Direct.png` (iPad, exact
PNG). There is still **no phone inbox render** in either store gallery, so the
absolute dp column stays APK-derived; the iPad shot only contributes ratios
(pitch ÷ avatar) and colours. Anything pixel-absolute here is UNVERIFIED.

| element | spec | provenance |
|---|---|---|
| header | compose/pencil **left**, `username ⌄` (account switcher) as title; **neither tablet render has any right-side icon in the inbox header** — pass 1 attributed the chat's call+video pair to this row, which both `shot 12` and `10.5__Direct.png` contradict; the phone header's right side is UNVERIFIED | shot 12 + `10.5__Direct.png` |
| search | full-width grey pill, `#EFEFEF`/`#262626`, magnifier left, placeholder "Ask Meta AI or Search", 36–38 dp tall | shot 12 + UNVERIFIED height |
| filter row | `direct_inbox_header_pill_layout` = a horizontal RecyclerView with **8 dp** top/bottom margins; `direct_inbox_filter_option` + `direct_inbox_filter_option_divider`; pill radius **99 dp** (i.e. capsule) | APK layouts + `direct_inbox_filter_pill_radius` |
| notes row | circular note bubbles ("Your note", emoji notes) above Messages | shot 12 |
| section label | `Messages` left, `Requests` right | shot 12 |
| row height | **72 dp** (`directRowHeight` → `@dimen/action_button_min_width`) | APK attr |
| avatar | **56 dp** (`directRowAvatar` → `style/Avatar.Creation.Redesign`, 56×56 dp) | APK attr |
| row name | left of the avatar + 12–14 dp, semibold, single line | shot 12 |
| timestamp | **inline at the end of the preview line** (`We have to go! · 5h`), not top-right | shot 12 |
| unread | **8 dp dot** (`blue_dot_medium`: 8×8 dp shape), `#0095F6`, at the row's trailing edge; **no count**. Measured in the iPad render: 6–7 px on a 52 px avatar ⇒ **7–7.5 dp**, colour `#0095F6` exact | APK drawable + `igds_color_list_badge`; dot at (611,559)–(616,565) |
| pin / mute | 12 dp pin glyph (`instagram_pin_pano_filled_12`), mute drawable inline in the name line | APK layouts |
| selected row | grey rounded inset rect spanning the row with a small gutter; shipped fill `#EFEFEF` (`actionBarPressedColor` → `chat_sticker_chat_bubble_color`); the iPad render measures `#F3F5F7` (the artboard grey, Δ8) | shot 12 + `10.5__Direct.png` |
| divider | none inside Messages; rows are separated by ground | shot 12 |
| row pitch ↔ avatar | **1.288** measured (67 px ÷ 52 px), against `directRowHeight`/`directRowAvatar` = 72/56 = **1.286** — scale-free, so the APK pair is confirmed without a 1:1 phone shot | `10.5__Direct.png`, avatars at y 536/669/736 |
| preview with a receipt | the "Seen by" string also appears **in the inbox preview**: `Seen by miura.art.599 · 2d`, one line like any other | same image, row 3 |
| FAB | **none** — compose lives in the header | shot 12 |
| bottom nav | phone build has the app's 5-tab bottom bar; tablet replaces it with a left icon rail | shot 12 (rail) |

ppipac today (`components/chat-row.tsx`, `app/(app)/index.tsx`): 68 dp row
(77 in WhatsApp mode), avatar 44 (49), timestamp in the top row, unread **count
pill**, chips `r=height/2`, inset hairline, 3-item speed-dial FAB. In
Instagram mode `lib/variant.ts` already sets none of these, so the inbox is
still ppipac's.

## 6. Chat

Reference: **shot 4** (phone, light, group) and **shot 12** (tablet). All dp
below are `px ÷ 2.91`; the pixel is in the last column.

| element | spec | px it came from |
|---|---|---|
| header | back ‹, avatar **32 dp**, title + 12 sp subtitle/handle, then **voice call + video**; height ≈ 40 dp of content (116 px band) | avatar 93×94 at (164,116) |
| header gutter | avatar starts **16 dp** from the left edge | x = 47 |
| wall | flat `#FFFFFF` light / `#000000` dark. No pattern, no gradient | shot 4 background |
| bubble radius | **≈17 dp** (corner arc 50 px; the shape is slightly squircle, so 17–18) | corner profile x 207→158 over 45 px |
| **tail** | **none** — all four corners equal | shot 4 crops |
| incoming fill | `#EFEFEF` light / `#262626` dark — the token; the mocks paint the artboard grey `#F3F5F7` (`243,245,247`, §3.5) | 243,245,247 sampled |
| outgoing fill | **`#4A5DF9`**, flat, no gradient (§3.5) | x 1310–1438 in `10.5__Direct.png` |
| padding | **≈13 dp** horizontal, **≈10 dp** top / **≈8 dp** bottom | glyph x 197 vs bubble x 158; ink y 1650 vs bubble y 1613 |
| height, one line 16 sp | **38.5 dp** | 111 px |
| max width | **79 %** of the content width (longest bubble 871 px of 1100) | x 177–1048 |
| bubble inset from the edge | ≈**18 dp** right for outgoing, ≈**14 dp** left + 28 dp avatar + 12 dp gap for incoming | right edge 1048, avatar x 47 |
| gap between two bubbles of one sender | **≈2 dp** | 1728 − 1723 = 5 px |
| gap between runs | ≈**12 dp** + a 12 sp name line | 1873 − 1838 = 35 px |
| group sender name | **above** the first bubble of a run, 12 sp grey, left-aligned to the bubble, 28 dp avatar at the left | shot 4 ("Ana Santos") |
| time | **centred time separators only; no right-aligned stamp per run.** The separator ink is anchored on the pane's centre line (x 984–1108, centre 1046, against a pane centre of 1050) and "9:41 AM" below the run sits on the same axis — pass 1 read that as "right-aligned per run", which no asset supports | `10.5__Direct.png`, y 400–407 |
| receipts | **no ticks anywhere.** The only readout is **"Seen by Ana, Alex Walker +3"**, 12 sp grey, right-aligned, ~12 dp below the last bubble, right inset ≈31 dp | ink box x 601–1010, y 2070–2103 |
| reactions | pill **straddling the bubble's bottom edge**: taller than WhatsApp's (24 dp vs 22), emoji + count, fill `#EFEFEF`/`#262626`, 2 dp overlap into the bubble and an 8 dp stand-off below | pill y 1979–2047 (69 px), bubble ends 1984 |
| double-tap heart | **19 dp** heart glyph, margins 14 start / 4 end / 2 vertical (`DirectMessageBorderless`) | APK style |
| media bubble (single) | image card, same radius, up to **9:16** tall (494×888 px = 170×305 dp on the mock), caption **inside** the bottom of the image over a scrim, sender handle chip top-left, 90 px (31 dp) heart button at the right | components at y 465–1352, heart 90 px at (707,831) |
| multi-media | stacked images, `layout_marginVertical 6 dp`, three `direct_multi_media_image_view` layers | `direct_multi_media_message` |
| voice note | **48 dp** bar: 48 dp play/pause with 16 dp padding, 16 dp mic glyph, title, `·`, timer, reply glyph, 48 dp close; 1 dp bottom shadow | `layout_voice_message_bar_v2` |
| link / XMA card | `direct_standard_dxma_background` + CTA row (`DirectXMACTAButtons`), media context line 1 dp | APK drawables/styles |
| poll | `direct_poll_message_content` / `_option` / `_voters`; bar radius `poll_vote_bar_corner_radius` | APK layouts |
| day separator | **centred grey text**, 12 sp, 8 dp padding, full-width gravity centre — **no chip, no rules**; the current render uppercases date-time (`YESTERDAY AT 3:22 PM`), the phone mocks show plain `9:41 AM` | `thread_message_timestamp_separator` + `10.5__Direct.png` |
| system / action log | centred 12 sp secondary text (`thread_message_action_log_layout`) | APK layout |
| unread divider | none found in the DM layouts; the jump affordance is a **floating 32 dp avatar bubble** at the bottom (`direct_new_message_indicator`), not a divider | APK layout |
| scroll-to-bottom | UNVERIFIED — no layout/dimen found; likely a floating circle with a down-chevron | — |
| typing | 36 dp animation (Lottie) at a **56 dp** start inset with 12 dp horizontal padding, sender avatar at the left | `thread_message_typing_indicator_default` |
| empty thread | `direct_thread_null_state_container` (+ name background); UNVERIFIED visually | APK layout |

ppipac today (`components/message-row.tsx`, `app/(app)/chat/[id].tsx`): pad
11/8/10, maxW 82 %, sender **above** the bubble (already IG-like), time inline
on the last line, reply as a 2 dp accent bar, **day separator = rule–text–rule**,
reactions already hug the bubble edge, no "Seen by" line at all.

## 7. Composer

Reference: shot 4 (the bar) + `direct_composer_bar_text_and_camera_only`
(the candidates this build can inflate).

| element | spec | provenance |
|---|---|---|
| shape | **one** pill, 48–50 dp tall, radius = height/2, fill `#EFEFEF` light / `#262626` dark, **no border** | shot 4 + APK `minHeight 50 dp` |
| insets | 7–8 dp from the screen edges, ~6 dp above the nav bar | pill x 20…1080 of 1100 |
| left | **blue circular camera button inside the pill** (≈30 dp, primary/indigo, white camera glyph), then the 16 sp field | shot 4 + `direct_message_composer_thread_camera` |
| placeholder | "Message…" in `#6B6B6B` light / `#999999` dark | `…HintTextColor` |
| right icons | **mic, gallery, sticker** — 3 glyphs, ~24 dp, inside the pill's right end; **no send button while empty** | shot 4 |
| right icons, newer builds | **4, all inside the pill**: mic, gallery, sticker, then **`+`** (overflow/attach moved in) — the pill's grey carries on past the `+`. The tablet mocks still show 3, so this differs per platform/build | `ta-pin.png` (2025-02), composer at y 900–945; `10.5__Direct.png` right end x 1250–1480 shows 3 |
| camera button colour | **`#4A5CF8`** on the pill's left circle — the same indigo as §3.5, not `#0095F6` | `ta-pin.png` at (185–225, 900–945) |
| send | with text, the *arrow* appears in place of the mic (`instagram_direct_filled_24`, accent tint) or a text "Send" (18 sp bold) variant exists | `direct_composer_external_send_button` |
| attachments | button row: `…_button_gallery`, `…_button_sticker`, `…_button_music`, `…_button_overflow`, `…_button_camera`; 38 dp each, 6 dp bottom margin | `direct_composer_bar_with_overflow_for_composer_buttons` |
| reply bar | 1 px divider, `Replying to…` 12 sp primary + quoted 12 sp secondary (1 line), 32 dp media thumbnail / voice glyph, 40 dp close, 16 dp start inset, 10 dp top | `direct_composer_message_reply_bar` |
| edit bar | 1 px divider, `Editing message` 12 sp, 40 dp close, same insets | `direct_composer_message_edit_bar` |
| staged media | `direct_composer_selected_media_layout`, textarea above | APK layout |
| recording | a separate **drag-to-lock** sheet (`direct_voice_messaging_composer` + lock button); not the same bar | APK layouts |

ppipac today (`components/composer.tsx`): pill minHeight 44 (48 in WhatsApp
mode), **camera + attach on the left**, one 44/48 dp send circle outside the
pill on the right, attachments via a text menu, paste chip. Instagram's
camera-inside-pill + 3–4 right glyphs + no send-when-empty is a **structure**
change in all three modes.

## 8. Sheets and secondary screens

| surface | what the build says | confidence |
|---|---|---|
| message action menu | **not a bottom sheet and not a 44 dp bar**: a floating white drop-shadow **card anchored to the message**, whose first row is that message's time (`1:55 PM`, small grey, centred), then five rows with a glyph each; the emoji reaction capsule floats above it. Card ≈312×442 px, capsule ≈676×100 px in a 1920×1080 frame (scale unknown) | `bundle.jpg`, `ta-pin.png` |
| action card rows | 2024-03 artboard: **`Reply / Edit / Forward / Copy / Unsend`**, glyphs on the **right**, delete red. 2025-02 artboard: **`Reply / Save / Forward / Pin / Delete for you`**, glyphs on the **left**. Same component, two builds — take the row set from the build you imitate, never mix | same two files |
| reactions picker | `fragment_reactions_picker` + `emoji_reactions_creation_row_container` + `customize_reactions_header`; custom emoji tab exists | APK layouts |
| chat details | `direct_thread_details_home_fragment`: rows = 24 dp icon + 12 dp gap + title/subtitle, padding **16 dp × 11 dp**, blue dot for unread, "new" badge; `direct_thread_details_tab_view` for tabs | APK layout |
| action sheet rows (global) | `action_sheet_header` 60 dp min, 56 dp avatar, 16 dp start, divider; `action_sheet_row_with_icon` | APK layouts |
| settings | native settings are Bloks/React screens; no XML. Only `DirectMessagesOptionsText` (14 sp) and `action_sheet_row*` generalise | **UNVERIFIED — needs screenshot** |
| profile | not part of DM; the DM entry point is a header tap | **UNVERIFIED — needs screenshot** |
| gallery picker | `gallery_grid` + `gallery_grid_item` (16:9 cells, cancel ✕ left, title centre, gear right, 76 dp delete bar, thumbnail tray at the bottom) | APK layouts |
| photo viewer | not in the DM layouts; `zoomable_image`-like class names only | **UNVERIFIED — needs screenshot** |

## 9. Motion (observed + resource hints)

| animates | does not |
|---|---|
| reaction bar springs in over a dimmer (the action menu is an emoji bar first) | no entrance stagger of inbox rows |
| typing indicator is a Lottie animation (`direct_indicator_animation`, 36 dp) | no per-bubble slide-in |
| double-tap heart scales (19 dp glyph, `scaleX/scaleY` start 0) | no elevation change on scroll |
| sheets slide up, scrim fades | no shared-element avatar transition |
| pressed rows tint to `#EFEFEF`/`#363636` | |

## 10. What we must not copy

- **The ring gradient.** `DirectGradientStyle`'s five stops are the **story/Camera
  ring** ramp (`ring_gradient_colour1..5`) and Meta artwork; they are not a
  bubble fill (§3.5). ppipac draws a solid or two-stop fill of its own.
- **The icon set** — `instagram_*_24`, `*_filled_24`, `*_pano_outline_16`,
  the camera aperture, the sticker-with-face. Redraw in `ui/icons.tsx` at the
  same sizes and order.
- **Instagram Sans**, the wordmark, the Notes/story gradient rings, the camera
  blue button's exact gradient stops.
- **Copy** — "Message…", "Seen by", "Ask Meta AI or Search", "Requests" are
  Instagram product text. Mirror structure, write ppipac's own words.
- **Receipts and read state we do not have.** The "Seen by" line may only be
  drawn from the bridge's read receipts; no invented names.

## 11. Delta: Instagram → ppipac today

`T` = token (colour/number), `S` = structure, `K` = kind.

| # | element | Instagram | ppipac today | change | K |
|---|---|---|---|---|---|
| 1 | inbox row | 72 dp, avatar 56, no divider | `chat-row.tsx` 68/44, hairline | row/avatar tokens (already exist) | T |
| 2 | row timestamp | inline at the end of the preview | top-right in the top row | **move to the preview line** | S |
| 3 | unread | 8 dp `#0095F6` dot, no count | 21 dp count pill | dot, no count | S |
| 4 | pin/mute | inline in the name line, 12 dp | inline glyphs | same | — |
| 5 | inbox header | pencil left, `user ⌄`; no right-side icons in either tablet render (§5) | search pill (or title+2 icons) | header variant with a **left** action | S |
| 6 | inbox filters | capsule pills, 99 dp radius, 8 dp band margins | 36 dp chips r18, 5 tabs | radius + taxonomy (`Requests` vs `Archived`) | T/S |
| 7 | notes row | circle notes above Messages | none | product decision, not a port | — |
| 8 | FAB | none | 3-item speed-dial | **remove in IG mode** | S |
| 9 | chat header | avatar 32, title+handle, call+video | avatar 32, meta line, search+more | action icons + 2-line title | S |
| 10 | bubble radius | 17–18 | 18 | token already declared | T |
| 11 | bubble padding | 13 / 10 / 8 | 11 / 8 / 10 | token | T |
| 12 | bubble max width | 79 % | 82 % | token | T |
| 13 | tail | none | corner tail | token (`tailRadius 0`) | T |
| 14 | bubble fill out | `#4A5DF9`, flat, no gradient (§3.5) | `#3797F0` | token | T |
| 15 | group sender | above, 12 sp grey, 28 dp avatar | above, `colorForKey`, 13 sp | size/colour token | T |
| 16 | time | centred time separators only, no per-run stamp | inline on the last line | **`meta.inline = false`**, separator becomes plain text | S |
| 17 | receipts | "Seen by …" 12 sp right-aligned, and the same string can occupy the inbox preview | none | new component | S |
| 18 | reactions | pill on the bubble edge, emoji+count | already on the edge | radius/fill token | T |
| 19 | day separator | centred 12 sp grey text | rule–text–rule | **`daySeparator: "text"`** | S |
| 20 | reply quote | `Replying to…` above the bubble | 2 dp accent bar inside | block style | S |
| 21 | composer | one pill, camera **inside left**, mic/gallery/sticker (+ `+` on newer builds) right, no send when empty | camera+attach left, send circle outside | **`composerIcons: "inside"`** | S |
| 22 | composer height | 48–50 | 44 | token | T |
| 23 | attachment sheet | gallery grid, 16:9 cells, 76 dp tray | `MediaPicker` route | structure (exists, needs IG shape) | S |
| 24 | action menu | floating reaction capsule **above** + an **anchored white card** whose first row is the message's time (rows vary by build, §8) | bottom sheet | **different component family** | S |
| 25 | details | 24 dp icons, 16×11 rows, tabs | 96 dp avatar, 4 circles, tab row | rows, not circles | S |
| 26 | settings rows | 14 sp, no chevron (`DirectMessagesOptionsText`) | label + `›` | **UNVERIFIED** (no screenshot) | ? |
| 27 | inbox entrance | none | 55 ms stagger + rise (`chat-row.tsx:69`) | disable in IG mode | S |
| 28 | empty state | centred | editorial brass mark, left | `emptyState: "centred"` | S |

## 12. Conflicts and UNVERIFIED — the exact screenshots that settle them

Each is one screenshot from Jáchym's own Instagram (Android, default font
size), and each closes a whole block above. Ranked by how many cells it closes.

| # | screenshot | settles |
|---|---|---|
| 1 | **A DM thread, light theme**, with an outgoing message, an incoming one, a reaction and a "Seen" line | bubble radius, padding, max width, time/receipt placement, reaction pill geometry — 5 rows (the outgoing fill is settled, §3.5) |
| 2 | **The DM inbox, light**, with an unread chat, a pinned chat and a selected row | row height, avatar, timestamp placement, dot size/colour, pin glyph, selected-row shape — 5 rows (pitch÷avatar and the dot are now confirmed; what a phone shot adds is the 360 dp absolute) |
| 3 | **The same two screens, dark** | dark parity of both above |
| 4 | **The composer with text typed** (arrow visible) and **while recording** | send affordance, mic↔arrow swap, recording bar |
| 5 | **Long-press a message** | which row set the build ships (`Reply/Edit/Forward/Copy/Unsend` vs `…/Save/Pin/Delete for you`) and the card's dp — its shape is already measured (IG §8) |
| 6 | **Chat details** (tap the title) | details rows, tabs, 14 sp label claim |
| 7 | **Settings** (profile → ☰ → Settings) | the 14 sp / no-chevron claim, section headers |
| 8 | **A media message with a caption** and **a voice note** | media radius/caption scrim, voice bar |

Three conflicts to record now, because they change a token:

1. **Header title size** — the APK says `14 dp` on `thread_title`; the Play
   mock's ink is 16.5 dp tall. The APK attribute is a `textSize` fed from a
   dimen, so it may be a non-`sp` value; the mock may be an older build.
   Keep 14 sp until gap 1/2 is answered.
2. **Composer height** — APK `minHeight 50 dp`; the mock's pill measures
   48 dp. Keep 48 in tokens, note 50.
3. **Time stamps** — pass 1 read shot 12's `9:41 AM` as a right-aligned
   per-run stamp. The iPad PNG puts it on the pane's centre line (§6), so it
   is the separator; PARITY row 20 changes with it and the "time per run"
   work in B9 disappears.

### Still unverified — the 11 cells no public asset closes

These are exactly the PARITY Instagram cells that still contain `UNVERIFIED`.
Every one of them needs a screen that only exists behind a signed-in account,
so no store listing, press bundle or help-centre article contains it — and a
1× help-centre chip cannot give dp:

| PARITY # | surface | why the web has nothing | what closes it |
|---|---|---|---|
| 10 | empty inbox | every asset shows an inbox with mail in it | one screenshot of a fresh DM inbox |
| 13 | DM search screen | not in any asset; the help article only embeds a 1× search chip | screenshot of `Search` inside Direct |
| 14 | search result row | same screen as 13 | same |
| 28 | poll bar radius | none of the six DM assets contains a poll | a thread with a poll |
| 32 | link / XMA card rows | no shared link in any asset | a thread with a shared post/link |
| 39 | staged media sizes | no asset shows media staged above the field | composer with a photo attached, not sent |
| 43 | photo viewer | outside the DM surfaces these assets cover | full-screen viewer over a chat |
| 44 | poll composer | needs the poll creation sheet | the poll builder |
| 51 | gallery albums rail | the grid itself is already layout-only; no asset shows the sheet | the gallery sheet with albums |
| 52 | settings index | settings are Bloks/React, so not even the APK has them | `profile → ☰ → Settings` |
| 53 | settings section | same | one settings sub-page |

Row 19 (outgoing fill) left this list in the second pass. Do not fill the rest
from an SEO screenshot: unattributable and unscaled is worse than `UNVERIFIED`.
