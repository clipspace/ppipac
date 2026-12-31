# Orbit component architecture — the puzzle guide

Status: living contract for the standalone Orbit "Soft Signal" showcase
(`web/`, `mobile-kotlin/`, `backend-rust/`, `desktop/`). It is self-contained:
do not reference or reuse any other repository/app code, docs, brands or
endpoints. Backend is Rust only (Axum + Tokio).

Goal: every piece of UI or API is a self-contained puzzle piece. Any piece can
be tweaked, previewed or swapped without breaking its neighbours, and many
agents can edit different pieces in parallel without stepping on each other.

---

## 1 · Principles (non-negotiable)

1. **One source of truth for tokens.** Values live only in
   `web/css/tokens.css` (`--orbit-*`), `ui/theme/Theme.kt` (`OrbitColors`,
   `OrbitType`, `OrbitShapes`, `OrbitMotion` via `OrbitTheme`), and
   `backend-rust/src/config.rs` for server runtime config. Components never
   invent colours, sizes, radii, durations or shadows.
2. **One component = one folder/file/contract.** Web component = one folder
   under `web/components/<id>/`; Compose = one file under
   `ui/components/`; Rust handler = one module under `handlers/`. A component
   owns its markup, styles, behaviour, fixtures-side state mapping, tests and
   catalog entry.
3. **Composable through slots, not flags.** A component exposes named slots
   (`data-slot` / Kotlin `slots` data class with lambdas). New page need →
   compose existing pieces or add one slot/variant; never copy-paste the whole
   component into a screen.
4. **State goes through attributes/props.** Web uses `data-state` plus
   `data-*` properties and modifier classes; Compose uses immutable state
   objects + hoisted callbacks. No hidden global state inside a component.
5. **Dependency direction is one-way:**
   `tokens → primitives → composites → screens → app shell`.
   Primitives import only tokens. Composites import tokens + primitives.
   Screens import tokens + primitives + composites + feature state. Never the
   reverse; no component imports a screen or a route; no cross-screen styles.
6. **No monolith, no cross-page leakage.** No page-specific selector may reach
   into a component's internals (`.view--feed .orbit-bubble …` is forbidden).
   Page layout lives in `web/css/screens/*.css` / `features/*`; a component's
   look is identical everywhere it is dropped.
7. **Naming is mechanical** (section 2): web classes `orbit-*`, component IDs
   `data-component="PascalCase"`, Compose `Orbit*`, Rust `snake_case` modules
   and JSON `camelCase` fields.
8. **Stable test hooks.** Every interactive component root has
   `data-testid` (web) / `Modifier.testTag` (Compose) from one constants file
   per surface; IDs are part of the contract and never renamed casually.
9. **Strings are isolated.** No hard-coded UI copy in component CSS/JS/Kotlin;
   use `data-i18n` keys / `stringResource(R.string.orbit_*)` keyed by the same
   copy key. Rust returns stable error `code` + fallback `message`; clients map
   codes to localized copy. One language ships now (English), adding a locale
   must not touch components.
10. **Fixtures are separate from UI.** Mock data lives in `web/fixtures/`,
    `MockFixtures.kt` and Rust `seed.rs` behind `OrbitApi`/`AppState`. A UI
    component receives plain data and callbacks; it never imports fixtures,
    `fetch`, `localStorage` or `OrbitStore`.
11. **Graceful degradation.** Missing/partial data renders a designed
    `empty` or `error` state, never `undefined`/`NaN`/broken layout. Web works
    with JavaScript off for static content (state inputs/CSS fallback), from
    `file://` (classic script + local assets, no CDN/fetch requirement), and
    with `prefers-reduced-motion`. Images have width/height + deterministic
    placeholder; failed media shows a fallback tile.
12. **Design guardrails are part of the contract:** cobalt ≤ ~5% of pixels;
    glass only on the whitelisted floating chrome; flat (no shadow) on rows,
    bubbles, feed posts, media; only the 8 radii + 9 type sizes in tokens;
    transform/opacity motion only; 44px web / 48dp Compose hit targets; 12px
    minimum text.

---

## 2 · Naming and contract vocabulary

| Thing | Web | Kotlin Compose | Rust |
| --- | --- | --- | --- |
| Component/domain ID | `data-component="ChatRow"` | `OrbitChatRow` | `chats` module, `Chat` DTO |
| CSS / package | `.orbit-chat-row` (BEM `__el`, `--mod`) | `ui.components.chat.OrbitChatRow` | `handlers::chats`, `models::chats` |
| Root hook | `data-testid="chat-row"` | `Modifier.testTag("chat-row")` | route path `/chats` |
| Lifecycle state | root `data-state="ready"` | `OrbitState.Ready` / `uiState` | not a DTO field; request state |
| Props / modifiers | `data-variant`, `data-size`, `data-selected`, `aria-*` | `variant: OrbitXVariant`, `size`, params | query params / request body |
| Slots | child `[data-slot="leading|body|trailing|actions"]` | `OrbitXSlots` lambda data class | n/a |
| Events/actions | `CustomEvent('orbit:chat-row-select')` or callback attr | callback lambdas | WS `{seq,type,ts,chatId?,data}` |

Canonical lifecycle state values (identical on all surfaces):
`loading`, `empty`, `error`, `offline`, `ready`, plus component-local
`disabled`, `pending`, `failed`. State is expressed on the component root:
`data-state="loading"` / `OrbitState.Loading`. Interaction flags are separate
(`data-selected="true"`, `aria-pressed="true"`; Kotlin `selected` semantics).

Component ID ↔ web class ↔ Kotlin name ↔ fixture key always derive from the
same PascalCase ID: `ChatRow` → `.orbit-chat-row` → `OrbitChatRow` →
`chatRow`. Never introduce a second name for the same piece.

Test hooks: web `web/js/testids.js` exports frozen `TEST_IDS`
(`chatRow: 'chat-row'`, `chatRowUnread: 'chat-row-unread'`); Kotlin
`ui/catalog/OrbitTestTags.kt` mirrors the same strings. `data-testid` is for
tests only; styling/behaviour selectors use `data-component`/classes/`data-*`.

---

## 3 · Web (HTML + CSS + vanilla JS)

### 3.1 Target layout

```
web/
  index.html                 app shell only: links CSS, mounts screen roots, loads scripts
  catalog.html               component playground (every piece × states × theme)
  css/
    tokens.css               @layer order + ALL --orbit-* tokens + theme blocks
    base.css                 reset, typography roles, focus-visible, scrollbars, a11y helpers
    layout.css               breakpoints, shell grid, containers, safe-area
    screens/*.css            page-only layout (inbox.css, chat.css, feed.css, …)
    overlays.css             sheets/dialogs/scrim mechanics (or per-component)
  components/
    <id>/<id>.css            e.g. components/chat-row/chat-row.css
    <id>/<id>.js             behaviour (optional for pure visual primitives)
    <id>/<id>.html           canonical copy-paste snippet + slot/state examples
    <id>/<id>.md             short contract: props, slots, events, states
  js/
    index.js                 ES-module barrel for the interaction engine
    engine.classic.js        generated bundle for file:// (never hand-edit)
    build-classic.mjs        regenerates engine.classic.js
    api.js                   OrbitAPI contract + mock/http adapters (only place with URLs)
    i18n.js                  t(key, vars), locale switch, data-i18n binding
    strings/en.js            all UI copy keys (classic-script friendly, no fetch)
    testids.js               frozen test-id constants
    state.js                 screen/UI state (ready/loading/empty/error/offline)
    screens/<screen>.js      screen behaviour; composes components only
  fixtures/
    demo.js                  invented demo chats/posts/reels/stories (no UI imports)
  assets/{fonts,photos,video,icons.svg}
```

Migration rule: the current flat `web/css/app.css`, `overlays.css`, `js/data.js`
and engine files stay until a component is touched. When you touch a
component, extract its block into `web/components/<id>/` and add the contract
hooks; do not mass-rewrite files another builder is editing.

### 3.2 CSS order, layers and tokens

`tokens.css` declares the layer order first, then tokens:

```css
@layer reset, base, primitives, components, patterns, screens, utilities;

@layer tokens {
  :root {
    --orbit-bg: #F5F6F8; --orbit-surface: #FFFFFF; /* …see tokens.css */
    --orbit-fs-body: 15px; --orbit-lh-body: 21px;
    --orbit-r-bubble: 20px; --orbit-d3: 220ms;
    --orbit-ease-standard: cubic-bezier(.2,.8,.2,1);
  }
}
/* Dark "Graphite": :root[data-theme="dark"] + prefers-color-scheme blocks */
```

- Document `<link>` order: `tokens.css` → `base.css` → `layout.css` →
  component CSS files (alphabetical or manifest order) → `screens/*.css` →
  `overlays.css`. No inline `<style>`, no CDN, no CSS framework.
- Every component CSS wraps rules in `@layer components { … }` (or
  `primitives`/`patterns` for cross-screen pieces). Rules reference only
  `var(--orbit-*)`; literals are allowed only for 0, 1px hairlines and
  layout-neutral values like `100%`.
- Token bridge: legacy aliases (`--bg`, `--surface`, `--mk-*`) may exist only
  inside `tokens.css` as `--bg: var(--orbit-bg);` while files migrate. Never
  define a new `--mk-*` or duplicate a palette value in a component.
- Container queries own responsive layout inside composites where practical;
  screens own breakpoint grids at 600px / 1024px (360–1440 supported).
- Theme switching: `data-theme="light|dark|auto"` on `<html>` + system
  media query; one controller updates attribute, radio and `localStorage`.
- Motion: use `var(--orbit-d1..d5/detent/d-exit)` and ease tokens. A global
  `@media (prefers-reduced-motion: reduce)` kill-switch + JS
  `prefersReducedMotion()` must both be honoured.
- Glass/backdrop-filter only on the whitelist selectors; solid 96% fallback
  under `@supports not (backdrop-filter: …)`. Never put glass on a component
  by default.

### 3.3 Copy-paste snippet contract

Each `web/components/<id>/<id>.html` is the canonical markup. Example:

```html
<article class="orbit-post-card" data-component="PostCard" data-state="ready"
         data-variant="feed" data-testid="post-card" data-post-id="p1"
         aria-labelledby="post-p1-author">
  <header class="orbit-post-card__header" data-slot="header">…</header>
  <div class="orbit-post-card__media" data-slot="media">…</div>
  <div class="orbit-post-card__body" data-slot="body">…</div>
  <footer class="orbit-post-card__actions" data-slot="actions">…</footer>
</article>
```

Rules: root carries `orbit-<id>` + `data-component` + `data-state` +
`data-testid`; optional regions are `data-slot`; modifiers are BEM `--mod`
(not inline styles); every button is real `<button>`/`<a>` with accessible
name and >=44px hit area (invisible padding allowed); loading/empty/error/
offline variants are either `data-state` CSS or a dedicated component, listed
in the component `.md`; JS attaches by `[data-component="PostCard"]` inside
the folder and exposes events via `CustomEvent` or callback props, never by
querying another component's private nodes.

### 3.4 Adding a web component (step-by-step)

1. Pick PascalCase ID + kebab name (`EmptyState` / `empty-state`); check the
   parity matrix for an existing equivalent.
2. Create `web/components/<id>/<id>.css` inside `@layer components` using only
   `--orbit-*` tokens and the 8 radii / 9 type sizes.
3. Add `<id>.html` snippet; cover states and slots; add `<id>.js` only if
   behaviour is needed (no fixture/API imports).
4. Add `TEST_IDS` entry in `web/js/testids.js`; add copy keys in
   `web/js/strings/en.js` and use `data-i18n`.
5. Add the CSS link in `index.html` (correct order) and register a catalog
   example in `catalog.html` with light/dark + every state.
6. Add/extend a fixture in `web/fixtures/demo.js` if data is needed; add
   screen adapter mapping only in the owning screen module.
7. Run checks: `node --check` on touched JS; `node web/js/build-classic.mjs`
   if engine modules changed; open `index.html` from a static server and from
   `file://`; inspect catalog; run the QA checklist in section 7.
8. Update the parity matrix + component `.md`; commit only your owned files
   with explicit path.

Regression checks (web): no horizontal scroll at 360px; no text <12px; no raw
hex/rgb literals outside `tokens.css`; no external URLs/fonts/CDN; no selector
from `css/screens/` matching inside `.orbit-*`; `engine.classic.js` in sync
with ES modules (`build-classic.mjs` idempotent); every `[data-component]` in
HTML matches a catalog entry; every state in the matrix is renderable via the
dev-state panel.

---

## 4 · Kotlin / Jetpack Compose

### 4.1 Target packages (under `dev.orbit.showcase`)

```
ui/theme/        Theme.kt: OrbitColors (Porcelain/Graphite), OrbitTypography,
                 OrbitShapes, OrbitMotion, OrbitTheme, reduced-motion + haptics + i18n locals
ui/icons/        OrbitIcons (own 24px stroke vector icons + filled variants)
ui/components/   Orbit* stateless components, grouped by domain folder:
                 primitives/ (Avatar, Badge, Button, IconButton, Chip, Skeleton,
                 EmptyState, StateHost, Sheet, Snackbar, Toggle, Segmented),
                 chat/ (ChatRow, MessageBubble, ReplyQuote, Composer, PollCard,
                 ReactionTray, DatePill, TypingIndicator),
                 feed/ (StoryTray, StoryViewer, PostCard, CommentSheet, Lightbox),
                 reels/ (ReelCard, ReelActions, ReelPager),
                 nav/ (GlassDock, NavRail, TopBar)
ui/motion/       OrbitMotion wrappers (spring specs, press scale, shared-axis,
                 reduced-motion resolver) — reads Animatable in graphicsLayer
ui/gestures/     swipe-reveal, swipe-reply, drag-dismiss, zoom/pan wrappers
ui/catalog/      CatalogScreen.kt (component playground/dev route),
                 OrbitTestTags.kt (frozen test tags), previews
features/        one folder per screen/flow: inbox/, chat/, feed/, stories/,
                 reels/, search/, saved/, profile/, settings/, auth/, calls/
                 — <Name>Screen.kt (UI), <Name>State.kt (immutable UiState),
                   <Name>Actions.kt (callbacks) or ViewModel/store binding
data/            Models.kt, OrbitApi.kt (interface), MockOrbitApi.kt,
                 HttpOrbitApi.kt (future), MockFixtures.kt, OrbitLogic.kt (pure reducers)
```

Current code uses `ui/screens/` + a single `OrbitStore`; that is acceptable
while in flight. New work goes into `ui/components/` + `features/` + `catalog/`;
when you touch an existing screen, move its screen file into `features/<flow>/`
and keep route/state names stable. Components must never receive
`OrbitStore` — a feature screen passes plain state + lambdas.

### 4.2 Stateless component API + slots + variants

```kotlin
@Immutable
data class OrbitChatRowState(
    val id: String, val name: String, val preview: String,
    val time: String, val initials: String, val avatarTone: Int,
    val unread: Int = 0, val online: Boolean = false,
    val muted: Boolean = false, val pinned: Boolean = false,
)

@Immutable
data class OrbitChatRowSlots(
    val leading: (@Composable () -> Unit)? = null,
    val trailing: (@Composable () -> Unit)? = null,
)

@Composable
fun OrbitChatRow(
    state: OrbitChatRowState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: OrbitChatRowVariant = OrbitChatRowVariant.Default,
    slots: OrbitChatRowSlots = OrbitChatRowSlots(),
) { /* stateless; tokens from OrbitTheme; semantics + testTag("chat-row") */ }
```

- State hoisted; components are pure functions of `state`, `variant`, `slots`.
- Variants are immutable objects/data classes/enums per component
  (`OrbitButtonVariant.Primary`, `OrbitButtonSize.Md`), mapped to tokens; no
  raw `Color(0x…)`/`.dp` literals inside a component beyond token references.
- Lifecycle states use a shared sealed/enum `OrbitUiState` (`Loading`, `Empty`,
  `Error`, `Offline`, `Ready`) rendered by `OrbitStateHost`; per-component
  `@Preview` for light/dark × loading/empty/error/offline/ready, and a
  `CatalogScreen` entry showing the same.
- Motion/gesture wrappers isolate haptics, reduced motion, pointer input and
  `graphicsLayer` reads so components don't reimplement physics. `Modifier`
  parameter is always first optional param; callbacks follow; testTag/semantics
  are inside the component, overridable only via `testTag` param if needed.
- Text only through `stringResource(R.string.orbit_*)` (add keys to
  `res/values/strings.xml`); dates/times via format helpers; no concatenated
  user-facing format strings (`"You: " + …` → format string key).
- Accessibility: `contentDescription`/`semantics { role; heading; selected }`,
  `liveRegion` for new messages/snackbars, 48dp minimum targets (add invisible
  padding in wrappers), focus order sane, back handling via
  `PredictiveBackHandler` at flow/screen level, not inside a primitive.

### 4.3 Adding a Compose component + build/test

1. Confirm parity entry (web counterpart + Rust backing) exists or add it.
2. Create `ui/components/<domain>/Orbit<Name>.kt` with `@Immutable` state,
   variant/slots, stateless `@Composable`, token-only styling, semantics +
   testTag constant in `OrbitTestTags`.
3. Add previews (light/dark × states) and a `CatalogScreen` entry (with
   dev-only route/panel access).
4. Add strings to `res/values/strings.xml`; if behaviour logic is non-trivial
   put pure functions in `OrbitLogic.kt` + unit tests in
   `app/src/test/.../OrbitLogicTest.kt`.
5. Add Compose UI test assertions against testTag for states/interactions when
   the screen is wired; keep `@Preview` compile-checked.
6. Run:
   ```sh
   cd mobile-kotlin
   # JDK 17 + Android SDK (ANDROID_HOME/JAVA_HOME set per mobile-kotlin/README.md)
   ./gradlew :app:testDebugUnitTest :app:assembleDebug --offline
   ```
   (drop `--offline` only if the Gradle cache is cold). Fix warnings introduced
   by your files; check previews/catalog in the installed debug APK.

---

## 5 · Rust mock backend (`backend-rust`, crate `orbit-server`)

### 5.1 Module structure

```
backend-rust/src/
  main.rs            config load, bind, serve only
  lib.rs             pub mod re-exports + build_router() composition ONLY
  config.rs          env/config (port, web_dir, demo/open mode, media dir)
  error.rs           ApiError {status, code, message, retryable} + JSON error envelope
                     + ApiJson<T> extractor (uniform validation errors)
  auth.rs            session/token helpers, optional-auth extractor, demo open mode
  state.rs           AppState { store, events, event_log, active_ws, config }
  store/
    mod.rs           repository traits: UserRepo, ChatRepo, FeedRepo, PollRepo,
                     CallRepo, MediaRepo (one per domain; handlers depend on these,
                     not on concrete storage)
    memory.rs        in-memory implementation (current / demo mode)
    seed.rs          deterministic showcase fixtures (mirrors shared fixtures)
    sqlite.rs        later sqlx/SQLite/Postgres implementation of the same traits
  models/
    mod.rs           re-exports, API_BASE, pagination constants
    common.rs        Page<T> {items, nextCursor}, PageParams, ApiErrorBody
    users.rs chats.rs feed.rs polls.rs media.rs calls.rs realtime.rs
                     serde structs, #[serde(rename_all = "camelCase")]
  handlers/
    mod.rs           pub mod auth; … ; routes() merging each module's routes()
    auth.rs chats.rs feed.rs polls.rs media.rs calls.rs profile.rs health.rs ws.rs
                     each exposes `pub fn routes() -> Router<AppState>` + handlers
  realtime/
    mod.rs           RealtimeEvent envelope {seq, type, ts, chatId?, data}, event types
    hub.rs           broadcast + bounded replay log + per-chat rooms
    ws.rs sse.rs sync.rs   WS /api/v1/ws?ticket=, SSE /api/v1/events, /sync?since=
  media.rs           upload/thumbnail/serve helpers
tests/
  common/mod.rs      test app builder + request helpers
  rest.rs            endpoint contract/status/shape/auth tests
  realtime.rs        WS/SSE/sync/idempotency tests
  contract.rs        validates shared fixture JSON against DTOs + route table
```

Current single-file `store.rs`/`models.rs`/`handlers/*.rs` may be split
incrementally. Non-negotiable seams: handlers never reach into storage fields
directly; every route is registered by its domain's `routes()` and merged in
`lib.rs`; URL strings live only in `models::API_BASE` + route modules +
`web/js/api.js`.

### 5.2 Shared DTO / error / pagination / store contract

- All JSON fields `camelCase`; enum values `snake_case` where already frozen
  by the API contract (e.g. chat kind, message kind). List endpoints return
  `{ "items": [...], "nextCursor": "opaque|null" }`; cursor is opaque, keyset
  pagination, `limit` clamped to `MAX_PAGE_LIMIT`; create endpoints are
  idempotent on `clientId` (messages) / idempotency key where defined.
- Errors: every failure (including JSON deserialization, 404 route, auth) is
  `{ "error": { "code": "snake_case", "message": "human fallback", "retryable": bool } }`
  with the correct HTTP status (400/401/403/404/409/422/429/500/503). Clients
  switch on `code`; never parse message text for logic.
- Realtime envelope: `{seq, type, ts, chatId?, data}`; events
  `message.new|updated|deleted`, `reaction.updated`, `receipt.read`, `typing`,
  `presence`, `poll.updated`, `story.seen`, `call.incoming|call.state`,
  `sync.required`. Publish through `AppState::publish` (assigns `seq`, appends
  replay log, broadcasts). WS is hint; `/sync?since=seq` is truth; `typing`
  and server state expire (typing 5s). WS ticket is short-lived from
  `POST /auth/ws-ticket`; SSE fallback replays via `Last-Event-ID`.
- Fixtures: canonical shared data set in `shared/fixtures/orbit.json` (or
  `contract/fixtures/`), consumed/validated by Rust `seed` + `contract.rs`,
  web `fixtures/`, and Kotlin `MockFixtures.kt`. IDs, copy-bearing names,
  counts, capabilities and fixture media must match across surfaces; contract
  test replays fixtures against adapters on all three surfaces.

### 5.3 Adding an endpoint or realtime event

1. Add/extend DTO in `models/<domain>.rs` (`Serialize`/`Deserialize`,
   `camelCase`, request structs `deny_unknown_fields` where strict).
2. Add the repository trait method + `memory` implementation (+ seed/fixture
   if it needs new data). Keep domain logic in pure helpers testable without
   HTTP.
3. Add handler in `handlers/<domain>.rs`: validate input, auth/extract,
   map errors via `ApiError`, return JSON/`StatusCode`; register the route in
   that module's `routes()`.
4. If state changes are observable, call `AppState::publish` with the canonical
   event type + `data` shape; make sure `/sync?since=` replay covers it.
5. Add contract test in `tests/rest.rs` or `tests/realtime.rs`: success shape,
   auth failure, validation error envelope, idempotency/pagination edge case;
   update shared fixtures only if the contract changes (all clients together).
6. Run:
   ```sh
   cd backend-rust
   cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
   ```

Web endpoints live only in `ENDPOINTS` in `web/js/api.js`; Kotlin methods only
on `OrbitApi` (`MockOrbitApi` + eventual `HttpOrbitApi`). Adding a route means
updating all three + parity matrix in the same batch.

---

## 6 · Parity contract matrix

Every row is one puzzle piece present on all surfaces, with the same states,
copy keys and behaviour. Keep this table updated when a component/endpoint is
added or renamed; record intentional platform deviations in `PARITY.md`
(require explicit user acknowledgement before a gap counts as done).

| Piece (ID) | Web | Kotlin | Rust backing | States |
| --- | --- | --- | --- | --- |
| AppShell / Nav (`Nav`) | `web/index.html`, `js/screens/`, `.orbit-dock`/`.orbit-rail` | `OrbitApp`, `ui/components/nav/GlassDock`, `NavRail` | `GET /me` (avatar/unread) | ready, offline |
| Chat list row (`ChatRow`) | `[data-component="ChatRow"]`, `.orbit-chat-row` | `OrbitChatRow` / `chat-row` | `GET /chats`, `PATCH /chats/{id}` | loading, empty, error, offline, ready; selected, unread, pinned, muted, swipe actions |
| Message bubble (`MessageBubble`) | `.orbit-message-bubble` | `OrbitMessageBubble` / `message-bubble` | `GET/POST /chats/{id}/messages`, `PATCH/DELETE /messages/{id}`, `PUT /messages/{id}/reactions` | sending, sent, delivered, read, failed; grouped, reply quote, reactions |
| Composer (`Composer`) | `.orbit-composer` | `OrbitComposer` / `composer` | `POST /chats/{id}/messages`, `POST /chats/{id}/typing` | idle, typing, disabled, attach/reply active |
| Poll (`PollCard`) | `.orbit-poll-card` | `OrbitPollCard` / `poll-card` | `POST /polls/{id}/votes` | open, voted, closed, error |
| Reactions tray / menu (`ReactionTray`) | `.orbit-reaction-tray`, `.orbit-context-menu` | `OrbitReactionTray`, `OrbitContextSheet` | `PUT /messages/{id}/reactions` (local UI state) | open, armed, dismissed |
| Stories (`StoryTray`/`StoryViewer`) | `.orbit-story-tray`, `.orbit-story-viewer` | `OrbitStoryTray`, `OrbitStoryViewer` | `GET/POST /stories`, `POST /stories/{storyId}/seen` | unseen, seen, own, loading, empty, error |
| Feed post (`PostCard`) | `.orbit-post-card` | `OrbitPostCard` / `post-card` | `GET /feed`, `POST /posts/{id}/like|save`, `GET/POST /posts/{id}/comments` | ready, liked, saved, loading, empty, error, offline |
| Reels (`ReelCard`/`ReelActions`) | `.orbit-reel`, `.orbit-reel-actions` | `OrbitReelCard`, `OrbitReelActions` | `GET/POST /reels`, `POST /reels/{id}/like|save`, comments | playing, paused, liked, saved, muted, loading, error |
| Comments (`CommentSheet`) | `.orbit-comment-sheet` | `OrbitCommentSheet` | `GET/POST /posts|reels/{id}/comments` | loading, empty, ready, submitting, error |
| Search (`SearchResults`) | `.orbit-search-results` | `OrbitSearchResults` | `GET /search?q=&types=` | idle, searching, empty, error, ready |
| Profile (`ProfileHeader`) | `.orbit-profile-header` | `OrbitProfileHeader` | `GET /users/{handle}`, `POST/DELETE /users/{handle}/follow`, `GET/PATCH /me` | loading, ready, following, error, offline |
| Call sheet/log (`CallSheet`) | `.orbit-call-sheet` | `OrbitCallScreen`, `OrbitCallLog` | `GET/POST /calls`, `POST /calls/{id}/end`, `GET /calls/ice` | gated (no capability), ringing, active, ended, missed |
| Sheet / dialog primitives (`Sheet`) | `.orbit-sheet`, `.orbit-dialog` | `OrbitSheet`, `OrbitDialog` | n/a | open, closing, closed; focus-trapped |
| State views (`StateHost`) | `.orbit-empty-state`, `[data-state="loading|empty|error|offline"]` | `OrbitStateHost`, `OrbitEmptyState`, `OrbitSkeleton` | n/a | loading, empty, error, offline, ready |
| Snackbar (`Snackbar`) | `.orbit-snackbar` | `OrbitSnackbarHost` | n/a | info, undo, error, dismissed |
| Dev state panel (`DevPanel`) | state inputs in dev bar | `DevPanelOverlay` | `GET /health`, open-demo config | hidden, open (all states/theme/reduced-motion) |
| Auth (`AuthForm`) | `.orbit-auth-form` | `OrbitAuthScreen` | `POST /auth/login|register|refresh|logout`, `GET /me` | ready, submitting, validation error, server error |

API/event contract parity (all three must agree): REST base `/api/v1` with
`/api` alias; WS `/api/v1/ws?ticket=` + SSE `/api/v1/events` + `/sync?since=`;
same endpoint table in `web/js/api.js::ENDPOINTS`, Kotlin `OrbitApi`, Rust
`routes()`; same fixtures/IDs; same error codes; same realtime event names and
envelope. Web/Kotlin adapters are tested by replaying the shared fixtures;
Rust tests validate the same shapes (`tests/contract.rs`).

---

## 7 · How to play / edit safely

**The puzzle loop for an agent:**

1. **Locate the piece.** Find the component/domain folder, its `.md` contract
   (web) or KDoc (Kotlin) or module docs (Rust), and its parity-matrix row.
   Read only that piece + its direct dependencies.
2. **Stay in owned files.** Change only your component's folder/files plus its
   catalog entry, fixture, strings and matrix/doc row. Do not reformat or
   rewrite a neighbouring file; if a shared token/primitive must change, list
   the ripple (all consumers) and update catalog + matrix in the same batch.
3. **Reuse first.** Need a button, avatar, chip, sheet, empty state, skeleton?
   Use the existing primitive/composite with a variant/slot. Never fork a
   style or duplicate markup into a screen. If existing pieces genuinely can't
   express it, add a variant/slot to the shared piece (and catalog entries).
4. **Props in, events out.** Data comes via attributes/state object; actions
   via callbacks/events. No fixture/API/localStorage/route access inside a
   component. New copy → strings file + key. New icon → own sprite entry.
5. **Prove every state.** Add/adjust catalog entry + preview; ensure
   loading/empty/error/offline/ready are reachable via the dev panel.
6. **Run the checks for every touched surface** (section 8) and any contract
   tests; update the parity matrix + component contract/docs.
7. **Commit scoped:** on `beta-design` only; `git add <explicit paths>`;
   never `git add -A`; never push/touch `beta`; never commit secrets or
   `deploy/.env`.

**Play safely:** touch one piece at a time; the catalog is the scoreboard (if
a piece isn't in the catalog, it isn't done); no page-local overrides of a
shared component; no `!important` except the documented reduced-motion
kill-switch; no inline `style=` except numeric CSS custom properties written by
the component's own JS; don't rename test hooks/IDs or API fields without a
same-batch contract update; don't run destructive scripts/migrations against
shared data; never use another repo's assets/branding.

---

## 8 · QA checklist (run per touched piece + before release)

- **No dead buttons:** every control performs its action through the adapter/
  store or is genuinely disabled with a visible reason; no `data-stub` /
  "coming soon" fake actions left on user-facing surfaces. Optimistic actions
  have retry/undo paths.
- **All states:** loading, empty, error, offline, ready reachable on every
  screen via dev panel; partial/missing data shows fallback, never broken
  layout/`undefined`/`NaN`; error copy + Retry action present.
- **Accessibility:** body text ≥4.5:1, large ≥3:1, icon/border ≥3:1; no text
  <12px; visible `:focus-visible` 2px cobalt ring on every interactive node;
  targets ≥44px web / ≥48dp Compose; labels on inputs, accessible names on
  icon buttons; focus trapped + restored for sheets/dialogs, `inert` behind;
  `aria-live` for new messages/snackbar; colour never sole carrier (online dot
  + word, unread badge number, poll check); TalkBack labels on Compose.
- **Reduced motion:** CSS `prefers-reduced-motion` kill switch + JS
  `matchMedia`; Compose `MotionDurationScale == 0` / dev toggle; non-essential
  animation ≤120ms opacity or none; reels/tabs jump-cut, typing static.
- **Responsive:** 360, 600, 768, 1024, 1440 widths (and Compose 360×800,
  412×915, 768×1024, 1440×900 parity shots); zero horizontal scroll at 360px;
  zero clipped text; safe areas respected; desktop keyboard shortcuts work.
- **Performance:** transform/opacity only; no layout reads in rAF; ≤3
  simultaneous backdrop-filter layers; `will-change` only during active drag;
  lazy images with dimensions; `content-visibility: auto` offscreen;
  chat scroll/tab swipe/reels pager 60fps target (Macrobenchmark on device).
- **Offline/static:** app works from `file://` and any static server with zero
  network calls in mock mode; all fonts/photos/video/icons local; offline
  state + retry; no console errors; `engine.classic.js` regenerated when
  engine sources change.
- **Design guardrails:** cobalt/emerald/red pixel share ≤5% on Inbox/Feed/
  Settings; distinct solid UI colours ≤17; radii only from token set; shadows
  only e1/e2 whitelist; glass only whitelist; 9-size type scale; no emoji as
  icons; sentence-case literal labels; no "·" / " — " / "→" in UI copy; no
  fade-up-on-everything.
- **Builds/tests/attribution:** web: `node --check` touched JS + `build-classic.mjs` if
  engine changed; Kotlin: `:app:testDebugUnitTest :app:assembleDebug`;
  Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`,
  `cargo test`; contract test green on shared fixtures; every borrowed piece is
  permissive, vendored locally, wrapped, and listed in its `OPEN-SOURCE.md`.

---

## 9 · Known extension points

| Extension | How to plug in without touching components |
| --- | --- |
| **Mock ↔ real API** | Web: config flag `window.OrbitConfig = { adapter: 'mock' \| 'http', baseUrl: '/api/v1', wsUrl }` / `?mock=1`; `createApi()` picks `mockAdapter` or `httpAdapter` (`web/js/api.js` only place with URLs). Kotlin: `OrbitApi` interface; construct `MockOrbitApi()` or `HttpOrbitApi(baseUrl, tokenProvider)` in the app entry/store factory (config/DI seam). Rust: `Config` (bind, `web_dir`, demo/open mode, media dir). Components see only state/callbacks and the canonical `loading/error/offline` states. |
| **New network/backend** | New adapter implements the existing `OrbitApi` contract; shared fixtures + `tests/contract.rs` validate it; WS reconnect uses `/sync?since=seq`; SSE fallback same JSON. No UI changes. |
| **New environment/shell** | Desktop: reuse `web/` assets inside a thin WebView shell now, native Rust shell later (shared Rust API/realtime logic). Native bridge exposed as a narrow adapter (window chrome, deep links, notifications, file drops), never as direct DOM/state mutation. Mobile stays native Compose. |
| **New screen/route** | Web: `web/js/screens/<screen>.js` + `css/screens/<screen>.css` + HTML mount; Kotlin: `features/<flow>/<Name>Screen.kt` + `Route` entry; Compose components reused; add catalog state link + parity row. URL owns state on desktop (`/chats/:id`, `/reels/:id`, …). |
| **New component** | Follow sections 3.4 / 4.3; add parity row, fixture, strings, test ids, catalog entry. |
| **New theme/brand** | Change tokens once (`tokens.css` + `OrbitColors`/`OrbitTheme`) and wordmark copy key; no per-screen tinted themes. Rename brand via one string token/wordmark, not selectors. |
| **New locale** | Add `web/js/strings/<locale>.js` + `res/values-<locale>/strings.xml` with the same keys; locale switch updates `lang`/data-i18n/Compose strings; check Czech diacritics/latin-ext fonts. |
| **New storage/DB** | Implement existing repository traits in `store/sqlite.rs` (sqlx SQLite dev / Postgres prod) + migrations; `memory` store stays for demo/offline; handlers unchanged. |
| **Media/storage** | `media.rs` seam: local `./data/media` now, S3-compatible later; same `Media`/thumb endpoints. |
| **Push notifications** | Out of scope for showcase; later add as shell/adapter capability, not inside components. |
| **Capabilities gating** | Server `capabilities` (e.g. `call`) controls which actions render; unsupported features are not faked — state/capability comes from data, not hardcoded UI branches. |

---

## 10 · Open-source component strategy

Agents do **not** have to build every piece from scratch. Borrow a proven
open-source component/library only when it is permissive, self-contained,
nice enough to match Orbit, and cheap to replace — then wrap it as an Orbit
puzzle piece. A borrowed library is an implementation detail behind a
component contract, never a second design system.

### 10.1 Approved licenses

| Allowed (permissive) | Not allowed |
| --- | --- |
| MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD, Unlicense (code); CC0 / OFL for assets and fonts (with attribution where required) | GPL-2.0/3.0, AGPL-3.0, LGPL (avoid in vendored UI), SSPL, BUSL, Commons Clause, "non-commercial", unknown/unverifiable licenses, proprietary/closed-source snippets, CDN-only services |

- Verify the license from the project's `LICENSE`/`COPYING` file and repository
  metadata (SPDX identifier + copyright line); do not trust a README badge or
  memory. If there is no license file, treat it as not allowed.
- Preserve copyright/license headers in vendored files; do not relicense or
  strip notices. Fonts/images must already be OFL/CC0/permissive and listed in
  `CREDITS.md`; reference/trade-dress assets from other apps stay forbidden.
- If a dependency is dual-licensed, pick and record the permissive option.
  Rust crates are checked at the dependency level too; keep `Cargo.lock`
  committed and record new direct crates in the register.

### 10.2 Vendoring rules

- **Web:** `web/vendor/<name>/<version>/` contains only the files we actually
  use: pinned source (`<name>.js`, optional `.css`), the upstream `LICENSE`
  (and `NOTICE` if Apache-2.0), and a short `PATCHES.md` (upstream URL + tag or
  commit, local patches/diff, update notes). Never hand-edit vendor code
  silently; either use its public API or record the patch.
- **No CDN/runtime network dependency.** No `<script src="https://…">`, no
  Google Fonts, no remote icon/JS/CSS fetch. Everything is local and works from
  `file://` and any static server; web vendor files must be classic-script/ES
  module compatible with the existing module + `engine.classic.js` strategy
  (or vendored as a module imported only by the wrapper).
- **Kotlin:** prefer built-in Compose/Material3/Foundation APIs; when a
  library is needed, add it pinned in the Gradle version catalog/build file
  with its license (Apache-2.0/MIT/BSD) recorded in
  `mobile-kotlin/OPEN-SOURCE.md`; avoid heavy frameworks and dynamic-colour/
  theme overrides. Vendored source snippets go under `ui/vendor/` with license
  header, never directly into a screen.
- **Rust:** crates pinned by `Cargo.lock`, minimal feature flags, permissive
  only, recorded in `backend-rust/OPEN-SOURCE.md`; prefer `std`/`axum`/`tokio`
  primitives over large frameworks. Offline/self-hosted media only.
- **License/attribution register:** keep one `OPEN-SOURCE.md` per surface
  (`web/OPEN-SOURCE.md`, `mobile-kotlin/OPEN-SOURCE.md`,
  `backend-rust/OPEN-SOURCE.md`) plus the aggregate pointer
  `docs/OPEN-SOURCE.md` and `web/vendor/README.md`. Every borrowed item gets a
  row: name, version/commit, license (SPDX), upstream URL, files vendored,
  wrapper component ID, local patches, alternative/replacement note. Commit
  the register with the vendored code in the same batch.

### 10.3 "Nice enough" evaluation checklist (before borrowing)

Score each candidate 1–5 and record the winner + rejected alternatives in the
register/PR note. Borrow only if it scores well on all of:

1. **Visual quality + brand fit** — can be themed entirely through `--orbit-*`
   / `OrbitTheme` tokens (or is headless) and looks right next to Orbit pieces;
   no default purple/glow/skin that fights "Soft Signal". Easy to restyle
   without fighting specificity.
2. **Accessibility** — keyboard/focus behaviour, ARIA roles/semantics, screen
   reader labels, reduced-motion support, ≥44px/48dp target compatibility; we
   must not lose the a11y floor by adopting it.
3. **Performance** — small bundle/payload, no layout thrash, transform/opacity
   animation, no required network or heavy worker; works offline; lazy-load
   friendly; no forced continuous animation.
4. **Maintenance** — active/pinned release, clear license, small dependency
   tree, readable code we could patch or reimplement, sane release cadence.
5. **Size / footprint** — only the needed feature; tree-shakeable or single
   module; CSS/JS footprint reasonable for a static showcase (avoid pulling a
   framework for one toast).
6. **Portability** — can the same behaviour be reproduced/replaced in Kotlin
   Compose and, where relevant, Rust-backed web without changing contract?
   Prefer patterns with a direct platform primitive (pager, sheet, focus trap,
   blur, image loader) over unique/opaque implementations.
7. **Security/privacy** — no telemetry, no remote calls/beacons, no eval/
   unsafe HTML ingestion of fixture strings; content sanitized for user text.

### 10.4 Portability matrix (candidate map — verify current repo registers)

This table maps common needs to permissive candidates and their per-language
alternatives. It is a decision map, **not** a claim that an item is already
vendored: check `OPEN-SOURCE.md` first, and use the platform primitive when it
already covers the need.

| Need / borrowed web piece (permissive candidate) | Kotlin Compose equivalent / alternative | Rust / web alternative | Notes |
| --- | --- | --- | --- |
| Own icon set / Lucide-style glyphs (ISC) | Convert paths into `OrbitIcons` vector assets (own wrappers), or Material Symbols/Icons (Apache-2.0) as fallback only | Own inline SVG sprite (already the default) | Prefer drawing/converting to Orbit 24px/1.75 stroke; no icon fonts, no emoji as icons |
| WAAPI motion helper (Motion One, MIT) or custom spring engine | `Animatable`/`animate*AsState`/`spring()` in `OrbitMotion` wrappers | Existing `web/js/animations.js` + `engine.classic.js` (own) | Web already has tokens/springs; adopt a lib only if it replaces a concrete gap and honours reduced motion |
| Carousel / snap pager (Embla Carousel, MIT) | Foundation `HorizontalPager`/`VerticalPager` (built-in, Apache-2.0) | CSS scroll-snap + own pager, or vendored Embla wrapped in `ReelPager`/`StoryTray` | Prefer built-in pager; keep thresholds from tokens |
| Anchored popover / context menu (Floating UI, MIT) | `Popup`/`DropdownMenu` with Orbit styling or custom `OrbitContextSheet` | Own overlay stack + CSS positioning | Must preserve focus trap, `inert`, Esc/back, safe-area, reduced motion |
| Focus trap / scroll lock (focus-trap, MIT) | Compose focus traversal + `PredictiveBackHandler` | Existing overlay stack helpers (own) | Keep a11y contract: focus returns to trigger |
| Gesture recognizer (drag/swipe/zoom; e.g. `@use-gesture/vanilla`, MIT) | `pointerInput`/`anchoredDraggable`/`transformable` wrappers in `ui/gestures/` | Existing `web/js/gestures.js` (own) or vendored wrapper | One gesture wrapper per interaction; thresholds in tokens |
| Lightbox / zoom-pan viewer (PhotoSwipe, MIT; or custom) | `OrbitLightbox` using `pointerInput` + `TransformableState` | Existing `web/js/media.js` lightbox (own) or wrapped lib | Must work offline, lazy media, captions, keyboard arrows/Esc |
| Glass blur on Android (Haze, Apache-2.0) | Haze or `RenderEffect` blur (API-dependent) with solid fallback; `OrbitGlass` wrapper | CSS `backdrop-filter` with `@supports` solid fallback | Whitelist only; max 3 blurred layers; Compose <12 uses translucent fill |
| Image loading/caching (e.g. PhotoSwipe-style helpers, or none) | Coil 3 (Apache-2.0) behind `OrbitImage` | Native `<img loading="lazy" decoding="async">` + placeholder tile; Rust `media.rs` thumbs | Local assets only; deterministic fallback while loading/failed |
| Vertical video/reel playback (e.g. video.js, MIT) | Media3 ExoPlayer (Apache-2.0) pool of 3 in `OrbitReelCard` | Native `<video playsinline>` + own `OrbitReel` wrapper; Rust serves media | Offscreen release/preload ±1; captions/controls accessible; no autoplay sound |
| Toast/snackbar (e.g. Sonner-like, MIT) | `OrbitSnackbarHost` (own over Compose) | Existing snackbar component (own) or wrapped lib | Owner of the single live region; undo timing from tokens |
| Date/time formatting (date-fns, MIT; or Intl) | `java.time` + formatter helpers | Native `Intl.DateTimeFormat` | Don't ship a large date lib for a few formats; tabular numerals |
| Forms/validation helpers (e.g. Zod, MIT) | Kotlin data-class validation in `OrbitLogic` | Small own validators in `web/js/state.js`/forms | Server stays authoritative; same error codes/messages |
| HTTP/WebSocket client (none needed for web) | Ktor client or OkHttp (Apache-2.0) inside `HttpOrbitApi` only | Native `fetch`/`WebSocket`/`EventSource` in `web/js/api.js` | Never leak client libs into components; mock adapter remains default |
| UI primitives / design system (e.g. Radix-style headless, MIT; shadcn snippets, MIT) | Material3 primitives fully overridden by `OrbitTheme`; no Material defaults visible | Own `orbit-*` primitives over tokens | Headless/unstyled only; reject opinionated themes that bypass tokens |
| Rust web framework/middleware | — | `axum` + `tokio` + `tower-http` + `serde` (MIT/Apache-2.0, already the stack) | Keep one crate; add crates sparingly, record in `backend-rust/OPEN-SOURCE.md` |

### 10.5 Wrap and adapt rule (no raw default styling)

A borrowed piece never appears raw in a screen. It must be wrapped as one
Orbit puzzle component:

- **Wrapper location:** web `web/components/<id>/` (vendor code stays in
  `web/vendor/…` and is imported only there); Compose
  `ui/components/<domain>/Orbit<Name>.kt` (library types stay inside, not in
  public state/slots unless intended). Rust crates stay behind handler/store
  seams.
- **Orbit contract:** wrapper root carries `orbit-*` class,
  `data-component="PascalCase"`, `data-state`, `data-testid` / Compose
  `testTag`, slots, callbacks, i18n keys and accessible semantics. Default
  vendor CSS/theme classes must not leak; override via tokens (`--orbit-*` /
  `OrbitTheme`), not magic hex values. Enforce the design guardrails (radii,
  type scale, glass whitelist, flat surfaces, 44/48dp hit areas).
- **Swappable:** all vendor-specific calls live behind the wrapper; screens
  and fixture/API code never import vendor modules directly. Removing or
  replacing the vendor later must touch only the wrapper + register +
  catalog/tests. Keep a fallback (JS-off / reduced-motion / blur-unsupported /
  media-error / offline) and document it in the component `.md`/KDoc.
- **Portability note:** each wrapper's contract file notes the Compose
  equivalent/alternative and any platform deviation; if the Kotlin side uses a
  different library/primitive, record the parity reason in `PARITY.md`.

### 10.6 Agent workflow for researching, vendoring, adapting

1. **Search / shortlist:** check existing Orbit pieces and register first; if
   missing, research 2–3 open-source candidates (official repo/releases), verify
   the license file, latest pinned version, size, maintenance and
   accessibility/performance claims. Prefer the platform primitive or the
   smallest permissive library.
2. **Evaluate:** walk §10.3, record scores + decision + rejected alternatives
   in your change note (and register). Reject GPL/AGPL/proprietary/unknown,
   CDN-only, telemetry, or theme-opinionated candidates.
3. **Vendor:** add pinned files under `web/vendor/<name>/<version>/` (or Gradle/
   Cargo dependency) with LICENSE/NOTICE + `PATCHES.md`; add rows to the
   surface `OPEN-SOURCE.md` + `web/vendor/README.md`/`docs/OPEN-SOURCE.md`;
   never fetch at runtime, never commit minified blobs without source/license.
4. **Adapt:** build the Orbit wrapper component (tokens, states, slots, i18n,
   test hooks, fallback), add catalog entry/previews, add/extend fixtures and
   tests for states + interactions + reduced motion/a11y.
5. **Document & verify:** update the component contract `.md`, parity matrix
   (including the Kotlin/Rust alternative) and `CREDITS.md` if assets; run the
   QA checklist and surface builds/tests; commit only owned paths + register on
   `beta-design`.

---

## 11 · Agent edit rules (short version)

- Edit only your component/domain files; never rewrite another builder's
  in-flight file. Explicit `git add <paths>` only, on `beta-design`; never
  touch `beta`; never commit secrets.
- Reuse primitives/composites; don't fork styles/markup into a screen; add a
  variant/slot instead.
- Tokens/strings/fixtures/test ids are contracts: change them once, at the
  source, and update catalog + parity matrix + docs in the same batch.
- No raw colours/sizes/durations/URLs/copy in components; no page-specific
  selectors into components; no `!important` (except reduced-motion switch).
- Borrow only permissive (MIT/Apache-2.0/BSD/ISC, OFL/CC0 assets), never
  GPL/AGPL/proprietary/unknown; no CDN/network runtime; vendor locally with
  LICENSE/NOTICE + `OPEN-SOURCE.md` register row; wrap/adapt behind an Orbit
  component contract instead of raw default styling (section 10).
- Every new/tweaked piece must be visible in the catalog (web + Compose
  preview), cover all lifecycle states, and pass the QA checklist for its
  surface.
- Report what changed, what was verified (tests/commands), and what remains
  unverified; record any platform deviation in `PARITY.md`.
