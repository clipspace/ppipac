# ppipac web — design notes

Status: phase 1. This is the plan I built against, followed by the critique that
changed it.

## The desk

ppipac is a correspondence desk with an instrument panel. The conversation is
paper; the switchboard is the frame around it. The interface should feel left
running on a desk, not opened in a tab: cool paper, dark ink, one signal lamp,
fine rules where a lesser product would put a card.

Primary theme is light. Dark follows the system preference with the same
hierarchy, not a different personality.

## Tokens

Six named colours, plus tints derived from them.

| Token | Hex | Role |
| --- | --- | --- |
| `paper` | `#E8ECE4` | cool green-grey ground; reading surface |
| `ink` | `#17211A` | body text, headings, structural marks |
| `moss` | `#55645A` | metadata, secondary labels, timestamps (5.2:1 on paper) |
| `rule` | `#C2CCBD` | hairline separators; `edge` `#6F7F70` for input boundaries |
| `signal` | `#A8500F` | unread, attention, focus, one action at a time (4.6:1 on paper) |
| `spine` | `#16241B` | the status spine; `spine-ink` `#E6EBDD` (13.3:1) |

Derived tints: `paper-sunk` `#E1E7DD` for the chat list, `wash` `#DFE7DC` for
outgoing correspondence, `danger` `#9B2C1F` reserved for destructive copy and
confirmation, never for ordinary state. Dark mode swaps the values, keeping the
same relationships: `#111711` ground, `#E3E9DF` ink, `#A3B0A5` moss,
`#2E3B31` rule, `#E39A5C` signal, `#0B100C` spine.

Status is never colour alone. Each state carries a word and a shape: a filled
square for present/connected, a hollow square for absent, a half-filled square
for in-between, a cross for error. The signal colour only marks the state that
needs the operator.

### Type

- **Familjen Grotesk** (variable 400–700, self-hosted) for the interface. A
  grotesque with a little warmth in the curves; it keeps dense labels from
  feeling like a terminal.
- **Literata** (variable, self-hosted, roman + italic) for message text and the
  one-sentence product statement. It is a reading face, not a display face; it
  earns its place because the conversation is the content.
- Scale: 11/12 micro, 13 meta, 14 UI, 15 message meta, 17 message body,
  20 section, 26 page title, 44–64 wordmark. Message measure 66–72ch. UI text
  left-aligned everywhere. No justified text, no all-caps labels, no italics
  used as an accent.

## Layout

Four zones above 1280px. Hairlines, not shadows. The chat list sits on a
slightly sunk plane; the conversation sits on paper; details is an open drawer
at the right, not a card.

```
┌──────┬─────────────────┬───────────────────────────────┬──────────────┐
│ pp   │ Conversations   │ Alice                         │ Alice        │
│      │ ┌─────────────┐ │ WhatsApp · online             │ WhatsApp     │
│Vault │ │ search      │ │                               │ +44 …        │
│Locked│ └─────────────┘ │ Tuesday, 2 December           │              │
│  ◇   │                 │ ───────────────────────────── │ Vault        │
│      │ Alice      2    │ Alice                         │ Encrypted    │
│Whats │ 14:32           │ 14:30                         │ Unlocked     │
│Conn  │ Yesterday I…    │ Yesterday I walked to the…    │              │
│  ●   │                 │                               │ [Lock now]   │
│      │ Bob             │ You                           │              │
│Sync  │ Mon             │ 14:32 · Delivered             │ Danger zone  │
│Live  │ The photos are… │ Sounds good. See you there.   │ [Log out]    │
│  ●   │                 │                               │              │
│      │                 │ ┌ reply preview ────────────┐ │              │
│acct  │                 │ │ Reply to Alice…           │ │              │
│      │                 │ └───────────────────────────┘ │              │
│      │                 │ Write a message…              │              │
│      │                 │ Attach   Enter sends          │              │
└──────┴─────────────────┴───────────────────────────────┴──────────────┘
```

- **Spine** 72px. Wordmark at the top, then three circuits: vault, WhatsApp,
  sync. Each is a real button with an icon, a state word, and a second line
  naming the thing. A single hairline runs through the nodes, so the column
  reads as a circuit rather than a row of badges. The account cell sits at the
  bottom. On tablet the spine narrows to 56px and drops the second line; on
  mobile it becomes a status button in the header that opens a sheet.
- **Chat list** 320px. One `h1` ("Conversations"), search, a two-way filter
  (All / Unread), then rows separated by hairlines. Rows are not cards. Unread
  is a signal-coloured count plus a heavier title. Source is a small word, not
  an icon-only badge.
- **Conversation** flexible. Header is a single rule-separated band with title,
  source, presence/typing, and a details toggle. The reading column is centred
  at 70ch. Both directions share one column: incoming is plain, outgoing gets a
  pale wash and a short left rule, with "You" and delivery state in the meta
  line. This is correspondence, not a bubble fight. Consecutive messages from
  one sender group under one meta line. Day separators are a rule with the date
  set on it.
- **Composer** is a writing surface, not a chat box: a top rule, a growing
  textarea, then a footer with Attach, the Enter/Shift+Enter hint, and Send.
  Reply/edit previews sit above the textarea. Upload progress replaces the
  hint.
- **Details** 300px at ≥1280; overlay drawer below that. Contact identity,
  source, vault state, then destructive actions separated by a rule and a
  confirmation that spells out consequences.
- **Tablet** 768–1279: spine 56 + chat list 300 + conversation. Details is an
  overlay. **Mobile** <768: one pane. Chat list or conversation, with a back
  action and a status button. Composer respects safe areas.

### Auth

```
┌───────────────────────────────┬──────────────────────────────┐
│ ppipac                        │ Sign in                      │
│                               │                              │
│ A control room for            │ Username                     │
│ conversations that live on    │ [__________________________] │
│ your machine.                 │ Password                     │
│                               │ [__________________________] │
│ ─────────────────────────     │ [ Sign in ]                  │
│ No cloud account.             │                              │
│ No telemetry.                 │ New here? Create an account. │
│ Your server.                  │                              │
└───────────────────────────────┴──────────────────────────────┘
```

A letterhead and a form, separated by a rule. No card, no hero, no feature
grid. The wordmark is large and lowercase; the sentence is set in Literata.
Register keeps the explanation of storage modes above the choice, not in a
tooltip. Unlock is a calm resting room: username, one sentence, PIN field,
honest helper. It is not styled as an error page.

## Principles

1. **State is content.** Lock, bridge, and sync are readable in words from
   anywhere in the workspace, and each has an action where it lives.
2. **Rules are structure.** A line separates things that are genuinely
   different. No card, shadow, or tint pretends to be structure.
3. **One lamp.** Signal amber is scarce: unread, attention, focus, one primary
   action. Everything else is ink on paper.
4. **Reading first.** The conversation gets the widest measure and the least
   chrome. Metadata is small, but never below 11px.
5. **Honest edges.** Empty, loading, locked, offline, gone, and error states are
   designed, not hidden. Encryption language says "encrypted at rest" and says
   what the server can read while unlocked.
6. **Motion explains.** A message arriving, a drawer opening, a lock engaging.
   Nothing loops; nothing fades up on load.

## Critique: what read as a default, and what changed

**First plan:** dark green-black spine, green-grey paper, amber signal, serif
messages, four columns, hairline rules. On review, three parts were defaults
wearing a costume:

1. **The dark spine was a decorative rail.** A narrow dark strip with three
   coloured dots is the "infrastructure dashboard" default. It looked like
   status without being status. *Changed:* the spine is now a column of labelled
   circuits. Each cell says what it is and what state it is in ("Vault /
   Locked"), each is the action for that state, and the connecting hairline is
   the only ornament. If a cell cannot act, it does not get a node.
2. **A serif message face plus green paper is one step from "literary
   stationery".** The brief warned against warm cream + serif + terracotta; cool
   green is not cream, but the same trap is nearby. *Changed:* the serif is
   confined to message text and one sentence on auth. All headings, labels,
   dates, buttons, and status are the grotesque. The palette has no warm neutral
   and no paper texture. The result should read as an instrument, not a
   letterpress.
3. **Right-aligned bubbles are the generic chat default.** They also break the
   reading column for long correspondence. *Changed:* one column for both
   directions. Outgoing is distinguished by a pale wash, a short left rule, and
   "You" in the meta line. This is the riskiest layout choice; it is also the
   one most specific to asynchronous correspondence.

Also rejected: a marketing hero on login, a grid of rounded settings cards,
all-caps section eyebrows, numbered onboarding, a dark-mode-first "terminal",
and a fake demo workspace in the production build. Screenshots of workspace
states use a separate mock server, never shipped data.

**The one memorable element:** the status spine as a labelled circuit column.
It is the first thing that tells you this is a control room rather than a chat
app, and it is useful before it is beautiful. Everything else stays quiet.

## Build notes (after implementation)

**Routes.** `/login`, `/register`, `/unlock`, `/app`, `/app/chat/[id]`,
`/app/settings`, plus styled `not-found` and `error` pages. `/` routes by
session and lock state.

**What changed while building.**

- The status spine is shared by the workspace and settings, not duplicated. On
  mobile it becomes the header status button and a sheet. Plain-mode accounts
  show `Plain` in the vault circuit rather than pretending to be unlocked.
- The details drawer is a real column at 1280+, an overlay below that, and the
  chat list/conversation swap is one pane below 768.
- Read and typing calls are defensive: the published contract does not include
  them yet, so a 404/405 is ignored and the UI keeps working.
- The chat list reads optional `source` and `last_message_preview` fields when
  the backend sends them, and falls back to honest local copy when it does not.
- View-once has three visible states: unopened, opened once, and revealed. The
  reveal copy says that it keeps the archived copy in history.
- Auth explains the two storage modes before the choice, generates the vault on
  the device, and unlocks immediately after encrypted registration. The DEK
  stays in a ref and is never written to storage.
- Skeletons are static rather than looping, following the "nothing loops"
  principle.

**Known gaps.**

- The message list is paginated but not virtualised. A very long loaded history
  keeps every mounted message.
- Media is downloaded as a whole blob before rendering; large videos are not
  streamed.
- Reactions are displayed but not sent; the public contract has no reaction
  write endpoint yet.
- Read and typing endpoints are used defensively and may be absent until the
  backend lands them.
- Account deletion is not implemented and is not offered in settings.
- Screenshots were not captured in this environment (no browser runtime); the
  responsive rules were checked in the built CSS and route render, not visually.

