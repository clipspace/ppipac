# WhatsApp Android — measured reference

Ground truth for making ppipac read as WhatsApp (`com.whatsapp`). Measurements,
colours and geometry only: no WhatsApp code, assets, icon set, wallpaper or font
ships. Screenshots live in `/tmp/opencode/wa/shots/` and are cited by URL, never
vendored.

Read with `docs/APPEARANCE-V2.md` (what ppipac hard-codes today) and
`docs/BEEPER-REFERENCE.md` (the same treatment for Beeper — note its lesson:
Beeper is Compose, so nothing was recoverable; WhatsApp is XML-inflated, so a
large part *is*).

Status: research, `beta`, 2026-12-14. No app code changed.

## 0. Provenance

| field | value |
|---|---|
| app id | `com.whatsapp`, entry `com.whatsapp.AppShell` |
| version | **2.26.48.78**, versionCode `264807811`, minSdk 23, targetSdk 36, compileSdk 37 |
| apk | APKPure single APK, 164 039 967 B, sha256 `c131e2faf761c341e1044c6da0435b65aae9be7b80c481e2f3c3575b2cb2f2e4` |
| source | `d.apkpure.com/b/APK/com.whatsapp?versionCode=264807811` (needs a mobile UA; a desktop UA gets a Cloudflare challenge), 2026-12-14 |
| shots | APKPure's mirror of the Play gallery, `image.winudf.com/v2/image1/Y29tLndoYXRzYXBwX3NjcmVlbl9maWxf{0..4}_…/screen-N.jpg` (1080×1920, need `?fakeurl=1&type=.jpg`), plus `…_screen_{5,6,7}_…` (384×384 tiles) |
| tools | `aapt2` 2.19-11948202 (`~/.android-ppipac/sdk/build-tools/35.0.0`), a 200-line AXML reader written for this study, `sharp` for pixel sampling. Nothing installed, nothing run, no sign-in |
| licence | **proprietary** — measured numbers only |

Shots map: **0** light inbox · **1** light 1:1 chat · **2** call UI (ignored) ·
**3** dark **group** chat · **4** status viewer (ignored) · **5–7** inbox tiles
(dark rows, listing card previews).

## 1. How much is knowable (and what is not)

WhatsApp ships **AndResGuard-style obfuscation**: every `attr`, `style`, `dimen`,
`color`, `layout` and `drawable` **name** is stripped from `resources.arsc`
(`(name removed)`), but the **values survive** — `5164 dimen` entries with
qualifiers, `2507 color` entries, `6698 layout` files, `2048 style` entries.
`id` names are **not** stripped: **19 748** of them (`conversation_row_text`,
`conversations_filter_debug_view_id_unread`, …).

So:

| recoverable | how |
|---|---|
| every literal `dp`/`sp` inside a layout | AXML attribute values, attributable to a **named id** (e.g. `@id/input_layout minHeight=48dp`) |
| every `@dimen` reference | resolve by resource id → value, still nameless |
| every literal colour hex | the colour table, by value |
| font file names | `type font` kept its names |
| full id vocabulary | what screens and components exist, and roughly what they contain |
| copy deck | 25 193 strings (taxonomy only — do not copy text) |

| not recoverable | why |
|---|---|
| which `?attr` means "outgoing bubble" | attr names stripped, and a style's `@color` references print **without** a resource id, so the theme chain cannot be resolved to hex |
| bubble radius / padding / tail geometry | drawn in code (`BubbleDrawable`); layouts only reference `drawable/bubble_circle_{in,outgoing}` which are **plain rects** (no `<corners>`), i.e. the radius is a canvas constant, not a resource |
| the settings row template | layout is inflated from `preference_fragment` + `row_*` ids; the numbers are library/Material defaults |
| WhatsApp Web's stylesheet | `web.whatsapp.com` answers **400** to a plain fetch, so no cross-check was possible |

Fonts found (do **not** ship): `font/optimistic_vf_app_lite` (`res/gyr.ttf`),
`font/optimistic_text_bold` (`res/gyp.ttf`),
`font/optimistic_text_medium_regular` (`res/gyq.ttf`) — Meta's proprietary
**Optimistic Text** variable family — plus `payment_icons_regular` and
`roboto_medium_numbers`.

Design-system surface visible in class names: `com.whatsapp.ui.wds.components.*`
— `WDSFab`, `WDSButton`, `WDSTextView`, **`WDSWallpaper`** (the doodle is a
*component*, i.e. drawn), `wds.components.wallpaper`, `wds.components.textview`.
WhatsApp has a real design system with its own attrs; ppipac's `variant` layer is
the equivalent hook.

### What the APK says about structure

Measured, attributable dp (layouts decompiled, ids named):

| element | value | evidence |
|---|---|---|
| inbox list top padding | **8 dp**, `clipToPadding=false` | `@id/conversation_list` in layout `g77` |
| inbox switcher (`⌄`) | label + **1 dp** divider (`marginTop/Bottom 12 dp`) + **32 dp** caret (`vec_ic_expand_more`) | layout `h_7` |
| composer pill | `@id/input_layout` **minHeight 48 dp**, `paddingRight 9 dp`, background drawable, `@id/input_layout_content` minHeight 48 dp | layout `hzx` |
| composer text field | `@id/entry` `paddingTop/Bottom 4 dp`, `paddingRight 8 dp`, `maxLines 6` | layout `hzx` |
| composer action button | `ConversationEntryActionButton` inside `@id/buttons` with `marginRight/Bottom 2 dp` + own `3.25 dp` margins | layout `hzx` |
| emoji button | `38 dp` contextual-hint slot around it, `?attr` style | layout `hzx` |
| attach / camera / dictation | `48 dp` touch targets | layout `hzx` |
| voice-note drag button | **94 dp** circle (`input_circle_large`), `marginLeft 8 dp` | layout `hzo` |
| chat header | `?attr/actionBarSize`, `elevation 4 dp` on the holder | layout `hyq` |
| floating chat pills | `search_fab` 56×46 dp, `scroll_bottom` 56×46 dp, `side_chat_fab` 48×48 dp | layout `hyq` |
| composer variant `composer_evolution_input_round` | **radius 28 dp** | drawable `fa7` |
| typing indicator | `com.airbnb.lottie.LottieAnimationView` 24 dp, `@raw/typing_indicator_bounce` | layout `g0k` |

Inbox filter taxonomy (from the id names, i.e. what chips exist in this build):
`all · unread · favorite · groups · communities · channels · archived · drafts ·
contacts · business · custom_list · requests · mentions · priority · locked ·
ai_handoff · ai_responding · ad_replies · interop · new_order`.
ppipac ships `all · unread · archived · starred · snoozed`.

Bottom navigation exists in the APK (`bottom_nav_container`,
`bottom_nav_indicator_badge`, `bottom_nav_divider`) — Chats / Updates /
Communities / Calls. It is cut off in every Play shot.

## 2. Reference device and the px→dp scale

Target device: **360 dp wide** = the 720×1600 px @2x phone ppipac runs on.

The Play renders are 1080×1920 composites of a phone mock-up, so they need
calibrating before anything can be called dp. Two independent calibrations
agree:

| calibration | px | ÷ dp | px/dp |
|---|---|---|---|
| app content area of the mock-up (white inbox body, row `y=1300`, shot 0) | 761 | 360 | 2.114 |
| FAB diameter (Material FAB is 56 dp, shot 0) | 118 | 56 | 2.107 |

**scale = 2.11 px/dp**, ±1 %. Every `sampled` number below is
`px ÷ 2.11`, rounded to 0.5 dp, and carries the pixel measurement it came from.
Where the APK gives an attributable dp for the same element, the APK wins — and
I say so when the two disagree (the composer does, by 8 dp).

## 3. Colour tokens

`literal` = the hex exists in the shipped colour table (count in the table is a
weak proxy for "used as a token"). `sampled` = pixel-measured on a Play render
(JPEG, ±3 per channel, and the renders are composites, so treat sampled values
as candidates).

### Light

| role | value | provenance |
|---|---|---|
| ground / list | `#FFFFFF` | literal (34×), sampled shot 0 |
| incoming bubble | `#FFFFFF` | sampled shot 1 |
| outgoing bubble | **`#D9FDD3`** | literal (1×), sampled `#D9FED3` |
| selected filter chip | `#D9FDD3` | sampled `#D9FED3` — same fill as the outgoing bubble |
| unselected filter chip / composer pill | `#F5F5F5` | literal, sampled `#F6F4F5` |
| primary text | `#111B21` | literal (7×) |
| secondary text (preview, meta) | `#667781` | literal (night cfg only, 1×); sampled preview ≈ `#5F6265` — **UNVERIFIED which** |
| hairline | `#D1D7DB` | literal (7×) |
| brand green (header title, unread pill, FAB) | `#1DAA61` / `#21C063` | literal (3× / 2×); sampled FAB `#1DAB61`, badge `#19AD63` |
| read tick | `#53BDEB` | literal (1×) — carries over from the classic palette |
| danger | `#EA0038` | literal (6×) |
| chat wall | doodle over `#EFEAE2` | classic value; **not** in the table → UNVERIFIED (component-drawn) |

### Dark

| role | value | provenance |
|---|---|---|
| chat wall | **`#0A1014`** | literal (6×), sampled `#0B1014` (Δ1) — **not** `#0B141A`, which also exists (2×) |
| list surface | `#111B21` | literal (7×) |
| incoming bubble | `#20272B` (candidate) | sampled `#1F272A`; nearest literals `#20272B` (Δ2, 3×). Classic `#202C33` is **absent** from this build |
| outgoing bubble | `#144D37` (candidate) | sampled `#1D4938`; nearest literal `#144D37` (Δ14). Classic `#005C4B` is **absent** |
| composer pill | `#1C2B33` (candidate) | sampled `#242C2F`; literals `#1C2B33` (5×) and `#233138` (1×) both fit |
| primary text | `#E9EDEF` | literal (5× night) |
| secondary text | `#8696A0` | literal (8×) |
| meta / timestamp in bubble | `#8696A0`-family | sampled; classic value |
| read tick | `#53BDEB` | literal (2×) |
| send / voice circle | `#21C063` (candidate) | sampled `#1EBC67` |
| danger | `#F15C6D` | literal (2× night) |

**The single biggest colour finding:** the dark theme ppipac ships
(`#005C4B` outgoing, `#202C33` incoming, `#00A884` accent — `lib/appearance.ts`
lines 185–209) is the **2021** palette. In 2.26.48 neither `#005C4B` nor
`#202C33` occurs anywhere in the resource table, while `#144D37`, `#20272B`,
`#21C063` and `#0A1014` do. The 2026 WhatsApp dark is colder, darker and has a
much brighter green action circle.

## 4. Type

WhatsApp scales all of this with the system font-size setting; the values below
are the default step.

| role | size / line | weight | provenance |
|---|---|---|---|
| inbox title (wordmark) | ~22 sp, ink 42 px = 20 dp | bold | sampled shot 0 |
| inbox row name | ~17 sp, ink 28 px = 13.2 dp | semibold when unread | sampled shot 0 |
| inbox row preview | ~14 sp, ink 24 px = 11.4 dp | regular | sampled shot 0 |
| inbox row timestamp | ~12 sp | regular | sampled |
| filter chip label | ~14 sp | medium | sampled |
| chat header title | ~17 sp | semibold | sampled (ink 26 px) |
| chat header participants line | ~13 sp | regular, secondary ink | sampled shot 3 |
| bubble body | **16 sp / 20 dp line** | regular | sampled: two baselines 42 px apart = 19.9 dp |
| bubble meta (time + ticks) | ~11–12 sp | regular | sampled |
| group sender name | ~13 sp | semibold, per-sender colour | sampled shot 3 |
| day chip | ~12 sp | medium | sampled |
| settings row label | ~16 sp | regular | UNVERIFIED (no screenshot) |

ppipac today: inbox name 16/21, preview 13.5/18, time 11, bubble text 16 with
`lineHeight 22`. The bubble's **line height is 2 dp too loose** and the name is
1 sp small — cheap wins.

## 5. Inbox

Reference: shot 0 (light), shot 5 (dark tile). No status/story row: WhatsApp
moved Status into the Updates tab; the inbox starts with filter chips.

| element | spec | provenance |
|---|---|---|
| header | wordmark `WhatsApp` left, **green**, x-inset 14 dp; **no search field** — three icons right: camera, search, `⋮` (spacing ~16 dp, touch 44–48 dp) | sampled |
| search | a *screen*, not a field. If ppipac keeps a field, the closest honest shape is a flat `#F5F5F5` row 40 dp tall with 16 dp radius — but the real app has **no field on the inbox** | sampled |
| filter chips | row inset 14 dp, gap **10 dp** (22 px), chip **height 32 dp** (68 px), fully rounded (`r=height/2`), label 14 sp, selected fill `#D9FDD3` + dark-green ink (`#15603E`-family), unselected fill `#F5F5F5` + grey ink | sampled |
| chip set | all / unread / favorites / groups / … (see §1) | APK ids |
| row pitch | **77 dp** (162.5 px, six consecutive rows 162–164 px) | sampled |
| row padding | avatar inset **14 dp** (29 px) from the left edge, ~14–16 dp right | sampled |
| avatar | **49 dp** circle (104 px), no ring, no status dot | sampled |
| name | left of the avatar + 18 dp gutter, single line, ellipsised; semibold + green timestamp when unread | sampled |
| timestamp | top-right, 12 sp, right inset 14 dp; green when the row is unread | sampled |
| unread pill | **20 dp circle** (44×44 px), fill `#1DAA61`, white 12 sp count, right-aligned under the timestamp | sampled |
| pin / mute glyphs | ~9 dp, sit directly **under the timestamp**, not next to the name | sampled shot 0 |
| preview | second line under the name, 14 sp secondary, group rows prefix `Sender: `, media rows a 16 dp glyph then text, blue double-tick prefix for your own last message | sampled |
| divider | **none.** The gap between rows is pure ground (`#FFFFFF`) — there is no hairline anywhere in the list | sampled (row gaps read `#FEFFFD`) |
| selection | rows are full-bleed flat; the *tile* renders (shot 5) show rounded row cards `r≈20 dp` with a 4 dp gutter — that is a tablet/compact variant, UNVERIFIED which one a phone gets | sampled |
| FAB | **56 dp** (118 px) rounded square, `r≈16 dp`, fill `#1DAA61`, white compose glyph, right inset **15 dp**, floating above the list | sampled |
| bottom nav | Chats / Updates / Communities / Calls (exists in APK) | APK ids |

ppipac today (`components/chat-row.tsx`, `app/(app)/index.tsx`): row 68 dp with
16/11 padding, avatar 44, hairline divider inset 71, pill search 48 dp r24 with a
hairline border, chips 36 dp r18 `colors.signal` fill, speed-dial FAB. That is
five structural differences, all visible at a glance.

## 6. Chat

Reference: shots 1 and 3.

| element | spec | provenance |
|---|---|---|
| header | back arrow, avatar **40 dp** (84 px sampled), name 17 sp + participants line 13 sp, then **video, call, `⋮`** (three icons, not two); height ≈ 56–60 dp; `elevation 4 dp` on the holder | sampled + APK |
| wall | doodle texture over a flat colour; in dark the flat base is `#0A1014`. ppipac must use a **flat** wall (see §10) | sampled + literal |
| bubble radius | **≈10 dp** (top-left corner inset falls 21 px→0 over 19 rows = 21 px = 10 dp) | sampled |
| **tail** | **there is none.** Modern WhatsApp bubbles are plain rounded rectangles, all four corners equal. Two 6×/5× crops of the bottom-left corners (`shots/s1-in.png`, `shots/s3-bubble-corner.png`) show a clean rounded corner and no protrusion. A "tail" is only the *visual memory* of the 2019 design | sampled, verified |
| max width | ≈79 % of the content width (630 px of 761 px); long bubbles stop there | sampled |
| padding | `padX ≈ 10 dp` (first glyph at 22 px = 10.4 dp from the edge), `padTop ≈ 6 dp`, `padBottom ≈ 6 dp` for a plain text bubble; media bubbles add a 4 dp frame | sampled |
| incoming fill | `#FFFFFF` light / `#20272B` dark | sampled |
| outgoing fill | `#D9FDD3` light / `#144D37` dark | sampled |
| body | 16 sp / 20 dp line, ink `#111B21` light, `#E9EDEF` dark | sampled |
| meta | **inline, bottom-right of the last line**, ~11 sp grey `#667781` / `#8696A0`, then the double tick (blue `#53BDEB` when read) directly after the time with a 3–4 dp gap. When the last line fills the bubble the meta drops to its own right-aligned line — no reserved gutter is drawn | sampled + crop |
| day separator | centred **pill chip**: dark translucent fill (`#0B141A`-family), 12 sp medium white text, height ≈20–22 dp, radius = height/2, no rules either side | sampled (exact fill UNVERIFIED) |
| group sender name | **inside** the bubble, on top, 13 sp semibold, **hashed per-sender colour** (pink/magenta for "Susan", green for "Pablo" in the shot); sender avatar 28 dp to the left of the bubble at group starts | sampled |
| reply / quote block | inset block inside the bubble above the text: 3 dp coloured left bar (tone of the quoted sender), quoted author 13 sp in that colour, quoted text 13 sp grey, one to two lines, `r≈6 dp` on the block | sampled shot 1 (the reply arrow affordance) + UNVERIFIED for the block itself |
| reactions | pill **straddling the bubble's bottom edge** (its top third overlaps the bubble), height ≈ 22 dp, `r = height/2`, fill `#FFFFFF`/`#233138`, emoji 16 sp + count 11 sp, emojis overlap each other by ~4 dp; the pill may extend **outside** the bubble's left edge | sampled, crop `shots/s3-react.png` |
| media bubble | image fills the bubble with a 4 dp frame, `r≈10 dp` inner corners, caption area under it in the same fill, **time overlay** bottom-right over a bottom-up scrim (~35 % black at the bottom edge) | sampled |
| voice note | `#FFFFFF`/`#20272B` bubble; play triangle 20 dp left; waveform 1 dp bars, 2 dp gap, played part `#1DAA61`, rest grey; duration 12 sp bottom-left; sender mic avatar 28 dp top-right with a green mic badge | sampled shot 1 |
| link preview | full-width card inside the bubble: image, then a title line 14 sp and a description line 13 sp, separated from the message text by a hairline | sampled shot 3 (location card) |
| system messages | centred pill, 12 sp, same family as the day chip; the E2EE notice is a **tinted card** (`#FFE6C4`-family light) spanning most of the width with 12 dp radius, not a pill | sampled shot 1 |
| unread divider | "Unread messages" chip, same geometry as the day chip | APK id `conversation_unread_divider` |

ppipac today (`components/message-row.tsx`): pad 11/8/10, `maxWidth 82%`,
sender *above* the bubble (`:524`), time in a `timeRow` that can be inline /
float / stacked (`:939–948`), reply as a 2 dp accent bar above the text
(`:957`), reactions 24 dp chip r12 with a brass `#D9A441` tint (`:976–991`),
day separator as rule–text–rule (`chat/[id].tsx:1671`).

## 7. Composer

| element | spec | provenance |
|---|---|---|
| pill | one rounded capsule across the width, `minHeight 48 dp`; sampled height 80 px = 38 dp **but the mock-up is a composite** — trust the APK: 48 dp | measured (layout) vs sampled — conflict noted |
| radius | capsule (`r = height/2` ≈ 24 dp); the newer "round" variant is 28 dp | measured (`composer_evolution_input_round`) |
| fill | `#F5F5F5` light / `#1C2B33` dark, **no border** | sampled + literal |
| insets | 8 dp from the screen edges, ~4 dp from the bottom | sampled + layout paddings |
| text field | 16 sp, 20 dp line, `maxLines 6`, placeholder `Message` in secondary grey, `paddingTop/Bottom 4 dp` inside | measured + sampled |
| icons inside the pill | **emoji smiley at the left edge**, `attach` (paperclip) and **`camera`** at the right edge, 48 dp touch targets, ~20 dp glyphs | measured (ids) + sampled |
| send / mic | **one 48 dp circle outside the pill**, right, gap ~8 dp. Empty field → microphone (outline); typing → send arrow; recording → the circle grows to a 94 dp drag target with a cancel row | measured + sampled |
| circle colour | `#21C063` dark / `#1DAA61` light, white glyph | sampled |
| attachment sheet | bottom sheet, `r≈16 dp` top corners, grabber, **grid of 4 columns** with 24 dp tiles over a 48 dp rounded-square tile background, label under each; the camera sits first | UNVERIFIED (no shot of the sheet) |
| `⌘` detail | the emoji picker replaces the keyboard (a panel, not a sheet) | APK ids `emoji_search_keyboard_container` |

ppipac today (`components/composer.tsx`): pill `minHeight 44` with
`chromeTokens.composerRadius`, camera+attach on the left (`inputPill` at
`:1061`), a text menu for attachments (`:690`), 44 dp action circle. Radius and
fill are already tokenised; the **left/right icon order and the 48 dp height**
are not.

## 8. Settings and plain lists

The APK confirms the structure but not the numbers: `preference_fragment`,
`row_addon_start`, `row_addon_end`, `row_chevron`, `chevron_category_row`,
`preferences_subtitle`, plus per-feature `settings_*_stub` slots
(`settings_appearance`, `settings_account_info`, `settings_ai_agents`, …).

What that means for a rebuild, and what is **UNVERIFIED**:

- full-bleed rows, ~56–60 dp tall, leading 24 dp icon at a 16 dp inset, label
  16 sp, trailing chevron or switch/checkbox (`row_addon_end_*`);
- section headers as **category rows** with their own chevron (collapsible), not
  plain uppercase captions;
- dividers inset to the label start (after the icon), 1 dp, `#D1D7DB`-family;
- the account card at the top is a row with avatar + name + status, not a card.

**Needs a screenshot to settle**: exact row height, divider inset, section
header type, and whether the account header is a card or a row.

## 9. Motion

Measured facts: 97 `anim` + 27 `animator` resources; the typing indicator is a
**Lottie** (`LottieAnimationView`, 24 dp, `@raw/typing_indicator_bounce`);
vector animations exist for calls (`vec_anim_video_call`, `vec_anim_voice_call`);
`progress_circular_indeterminate_animated`.

Observed behaviour (from the renders and everyday use, not from the binary —
mark as **observed**):

| animates | does not |
|---|---|
| row **ripple** on press (RippleDrawable on every list row) | no entrance stagger of rows |
| sheets slide up from the bottom, scrim fades | no shared-element avatar transitions |
| send: the bubble appears with a short scale/fade, the list scrolls to it | no bubble slide-in per message |
| the mic↔send swap is an icon cross-fade inside one circle | no bubble "pop" sound-driven animation |
| FAB in chat (scroll-to-bottom) fades in/out on scroll direction | no elevation change on scroll |
| typing indicator bounces (Lottie) | |
| reaction pill scales in when added | |

ppipac today animates row **entrance** (`chat-row.tsx:69–82`, stagger 55 ms,
10 dp rise), which WhatsApp does not do at all. On a WhatsApp-mode inbox that
alone makes it read as "not WhatsApp".

## 10. What we must not copy

- **Doodle wallpaper** — `WDSWallpaper` is drawn artwork. ppipac paints a flat
  `wallColor`; a WhatsApp mode must stay flat (or draw its own pattern).
- **Icon set** — the WDS/`vec_ic_*` glyphs (camera, search, `⋮`, attach,
  camera-in-composer, mic, ticks). Redraw from `components/ui/icons.tsx`
  geometry; keep the sizes and the order, not the artwork.
- **Optimistic Text** (`optimistic_vf_app_lite.ttf`, `optimistic_text_bold.ttf`,
  `optimistic_text_medium_regular.ttf`) — commercially licensed. Keep Instrument
  Sans / Bricolage and match only size, weight and line height.
- **Sticker packs, avatars, emoji artwork** in the shots.
- **Copy strings** — "Simple. Reliable. Private.", the chip labels and the
  settings taxonomy are WhatsApp's product text. Mirror the *structure*; write
  ppipac's own words.
- **The blue double tick as decoration.** Only draw receipts the bridge gave us;
  the `supports(capabilities, …)` gates stay.

## 11. Delta: WhatsApp → ppipac today

`T` = token (colour/number), `S` = structure, `K` = kind.

| # | element | WhatsApp | ppipac today (file:line) | change | K |
|---|---|---|---|---|---|
| 1 | inbox divider | none | `index.tsx:1000` hairline `marginLeft 71` | drop the divider entirely | T |
| 2 | row pitch | 77 dp | `chat-row.tsx:210–217` minH 68, pad 11/16 | 72–77 dp, avatar 49 | T |
| 3 | avatar | 49 dp, inset 14 | `chat-row.tsx:220` 44, inset 16 | token | T |
| 4 | row name | ~17 sp, semibold + green time when unread | `chat-row.tsx:250` 16/21, time stays muted | T | T |
| 5 | preview | 14 sp, sender prefix, tick prefix | `chat-row.tsx:254` 13.5/18, prefix only via `chatPreview` | T | T |
| 6 | unread pill | 20 dp circle under the time | `chat-row.tsx:263` 21 dp pill in the preview row | move into the top row | S |
| 7 | pin / mute glyphs | under the timestamp | `chat-row.tsx:158–163` inline with the name | S | S |
| 8 | header | green wordmark 22 sp + camera/search/⋮ | `index.tsx:945` pill search 48 r24 with a hairline border, settings glyph inside | replace with title + 3 icons | S |
| 9 | filters | 32 dp caspsule chips, `#D9FDD3` selected | `index.tsx:988` 36 dp r18, `colors.signal` fill | T | T |
| 10 | FAB | 56 dp square r16, bottom-right | `index.tsx:899` `FabMenu` with 3 items (speed-dial) | one action | S |
| 11 | status row | absent | absent | nothing to do | — |
| 12 | chat header | avatar 40, video+call+⋮ | `chat/[id].tsx:1633` minH 52, avatar 32 (`:1344`), search+more | S | S |
| 13 | bubble radius | ~10 dp | `appearance.ts:181` 7.5 for WhatsApp | 10 | T |
| 14 | **tail** | none (rounded rect) | `message-row.tsx:922–923` (`borderBottom*Radius: bubble.tail`) + `appearance.ts:182` | remove the tail idea; `tailRadius 0` and equal corners | S |
| 15 | bubble padding | ~10 / 6 / 6 | `message-row.tsx:881` 11/8/10 | T | T |
| 16 | bubble max width | ~79 % | `message-row.tsx:870` 82 % | T | T |
| 17 | body line height | 20 | `message-row.tsx:930` 22 | T | T |
| 18 | meta | inline bottom-right, blue read ticks | `message-row.tsx:939` inline/float/stacked + `:949` | T | T |
| 19 | outgoing fill (dark) | `#144D37` | `appearance.ts:186` `#005C4B` | T | T |
| 20 | incoming fill (dark) | `#20272B` | `appearance.ts:185` `#202C33` | T | T |
| 21 | wall (dark) | `#0A1014` | `appearance.ts:197` `#0B141A` | T | T |
| 22 | accent / send / badge | `#21C063` | `appearance.ts:204,208` `#00A884` | T | T |
| 23 | group sender name | inside bubble, per-sender hashed colour | `message-row.tsx:524` above the bubble, `colorForKey` | S | S |
| 24 | day separator | centred pill chip | `chat/[id].tsx:1671` rule–text–rule, uppercase | S | S |
| 25 | reactions | pill on the bubble edge | `message-row.tsx:976` chip r12 + `#D9A44114` | T then S | T/S |
| 26 | reply block | inset quoted block | `message-row.tsx:957` 2 dp accent bar | S | S |
| 27 | composer height | 48 | `composer.tsx:1065` 44 | T | T |
| 28 | composer icons | emoji left, attach + camera right | `composer.tsx:753–784` camera + attach left, text menu for attachments | S | S |
| 29 | send circle | 48 dp, `#21C063` | `composer.tsx:1098` 44 dp | T | T |
| 30 | attachment sheet | 4-column grid with tiles | `MediaPicker` route | S | S |
| 31 | settings rows | icon + label + chevron, category rows | `(app)/settings` label + `›`, no icons, no cards | S | S |
| 32 | row entrance | none | `chat-row.tsx:69` 55 ms stagger + rise | **disable in WhatsApp mode** | S |
| 33 | press feedback | ripple | opacity 0.7 (`index.tsx:527`) | tint-press is fine | T |

## 12. Backlog — ranked by visible impact per hour

Ten changes that make ppipac read as WhatsApp, in the order to do them. Rows
1–6 are pure token wiring and land in under 3 h together.

| # | change | files | h | why it reads |
|---|---|---|---|---|
| 1 | Wire the ten dead bubble/chrome tokens the mode already declares (`padX/padY`, fills, ink, chip, wall, list) | `message-row.tsx`, `chat-row.tsx`, `theme.ts` | 1.5 | 23 of 26 tokens are currently ignored; five visible bugs disappear |
| 2 | Dark palette to the 2026 values: wall `#0A1014`, in `#20272B`, out `#144D37`, accent `#21C063` | `appearance.ts` | 0.25 | the single most "this is not WhatsApp" signal |
| 3 | Bubble radius 10, **tail 0**, padding 10/6/6, maxW 79 %, line height 20 | `appearance.ts`, `message-row.tsx` | 0.75 | bubble shape is the mode |
| 4 | Meta inline bottom-right with blue read ticks | `message-row.tsx` | 0.5 | every sent message |
| 5 | Reaction pill on the bubble edge, dark fill (kill `#D9A441`) | `message-row.tsx` | 0.5 | shows on every reacted message |
| 6 | Composer: 48 dp, icons emoji-left / attach+camera-right, one 48 dp green circle | `composer.tsx` | 1.5 | the second-most-looked-at bar |
| 7 | Inbox row: 49 dp avatar, 77 dp pitch, name 17, preview 14, badge 20 dp under the time, **no divider** | `chat-row.tsx`, `(app)/index.tsx` | 1.5 | the first screen anyone sees |
| 8 | Inbox header: green wordmark + camera/search/⋮, chips 32 dp `#D9FDD3`, FAB 56 dp | `(app)/index.tsx` | 2.5 | replaces the four strongest "editorial" tells |
| 9 | Chat header: avatar 40, video+call+⋮, name+participants | `chat/[id].tsx` | 1.5 | |
| 10 | Day separator as a centred chip; group sender inside the bubble | `chat/[id].tsx`, `message-row.tsx` | 2 | |

Then: reply block (1.5), settings rows with icons (2), attachment sheet grid
(2), mute/pin glyph placement (0.5), `chat-row` entrance off in imitations (0.25).

Everything above is `S`-shaped once `docs/APPEARANCE-V2.md` §2 (`variant.ts`)
exists — items 1–6 need no structure at all and can be done today.

## 13. UNVERIFIED — the exact screenshots that would settle it

Each of these is one screenshot from Jáchym's own WhatsApp (Android, 360 dp
phone, default font size), and each closes a whole row of the tables above.

| # | screenshot | settles |
|---|---|---|
| 1 | **Settings** top level (chat list → `⋮` → Settings) | account card vs row, row height, leading icons, divider inset, category headers |
| 2 | **Attachment sheet** open (paperclip in a chat) | grid columns, tile size, tile radius, labels, sheet radius |
| 3 | **Inbox with an unread chat and a pinned chat**, light theme | badge geometry, pin glyph position, unread timestamp colour, chip ink |
| 4 | **A chat with a reply/quote in progress**, dark theme | quote block bar width, fill, radius, author line |
| 5 | **A chat at the "Unread messages" divider**, dark | unread divider chip fill and height |
| 6 | **Empty field composer + typed field composer**, dark | mic↔send swap, placeholder colour, exact pill height at 1× |
| 7 | **A group chat scrolled to a media bubble with a caption** | media bubble radius, caption padding, time-overlay scrim |
| 8 | **Dark theme, light theme, inbox and chat** with `Settings → Chats → Wallpaper` set to the *plain* (no-doodle) wallpaper | whether the flat wall colour is exposed at all — this is the value ppipac should paint |
