# Agent notes for ppipac

#Co-created by ai DeepSeek V4.1 Flash 1017

## Notifications

When a task is blocked on a decision, an approval, or information only Jachym
can provide, **send the question to `jachym@solta.tech` as well as asking in
chat** — a zaroveň to prožeň přes `ask.mjs` (níž), u urgentních věcí ti to
zazvoní telefonem. Chat se dá přehlédnout; mail a hovor jsou notifikace.

### Telefon (phone-agent)

Když jsi zablokovaný na rozhodnutí, souhlasu nebo údaji, který může dát jen
Jáchym, pošli otázku telefonem — ne jen do chatu:

```sh
node ~/ai_slop/phone-agent/ask.mjs "krátká otázka + doporučená varianta"
node ~/ai_slop/phone-agent/ask.mjs "..." --urgent   # navíc ti zavolá
```

- `--urgent` = zazvoní telefon a česky přečte otázku. Pro věci, co blokují práci.
- Bez `--urgent` = SMS; trial účet vlastní text v SMS neumí (chyba 572006), takže
  to reálně spadne na mail. To je v pořádku, neřeš to.
- Exit 0 = aspoň jeden kanál prošel. Hovor potřebuje běžící tunel:
  `~/ai_slop/phone-agent/up.sh` (jinak `ask.mjs` zahlásí, že URL neodpovídá).
- Piš krátce (čte se to nahlas) a přidej doporučenou variantu.
- Neposílej tím routine progress, testy ani commity — jen co fakt čeká na odpověď.

```sh
msmtp -a bot jachym@solta.tech <<'MAIL'
Subject: [ppipac] <short topic> — needs an answer
...
MAIL
```

Keep it short: what is blocked, the options, and the recommended one. Do not
mail routine progress, test results, or commits. Examples that warrant a mail:
DNS/TLS changes, credentials or tokens, destructive operations, a feature
decision that changes scope, anything that blocks a release.

### ppipac inbox (agent-notify)

Stejná otázka může rovnou přistát v Jáchymově ppipacu jako DM od clip pala
(s push notifikací na telefon):

```sh
node scripts/agent-notify.mjs "Otázka: ... + doporučená varianta"
```

- Čte `AGENT_TOKEN` a port z `deploy/.env`; server musí běžet (loopback only).
- Používej to pro totéž co mail/telefon: rozhodnutí, souhlas nebo údaj, bez
  kterého nemůžeš pokračovat. Ne na routine progress, testy ani commity.
- `--key <idempotency>` dělá retry bezpečným, `--user <name>` vybere účet
  (netřeba, dokud je na instanci jen jeden člověk).
- Exit 0 = zpráva přijata; vypíše id chatu. Non-zero = nepodařilo se.

## Repo conventions

- Work on `beta`; `main` is the stable WhatsApp MVP.
- Do not commit secrets (`deploy/.env` stays `0600`).
- Run the full test matrix before pushing; update `TODO.md` with the batch.
- **Client parity rule (mandatory):** Every request for a change, feature, fix
  or design change on **mobile** (the primary surface) MUST be checked and
  implemented on **desktop AND web in the same batch**. Parity is not optional
  "where sensible": only a platform that genuinely cannot support the change
  may be skipped — and any skip requires an explicit recorded reason in
  `TODO.md` and `docs/CLIENT-PARITY.md` **plus explicit user acknowledgment**
  before the batch counts as done. Update `TODO.md`, `DONE.md` and
  `docs/CLIENT-PARITY.md` in the same batch.
  Pre-finish checklist for every mobile-originated batch:
  - [ ] **Functional parity** on mobile + desktop + web (same behaviour, API
    edge cases, states and error copy; mobile-only leftovers are gaps, not
    skips).
  - [ ] **UX/design-language parity** — desktop and web match the mobile
    layout intent, hierarchy and interaction patterns in their own surface
    language (no stale/untouched screens; note redesigns in progress).
  - [ ] **Tests** added/updated and run for every touched client (mobile, web,
    desktop) plus shared server/bridge suites as applicable.
  - [ ] **Docs** updated in the same batch: `TODO.md`, `DONE.md`,
    `docs/CLIENT-PARITY.md` (matrix + gap/skip entries).
  - [ ] **Release/build** for each changed client as applicable: mobile
    OTA/APK (`node scripts/preflight-release.mjs`), desktop version/tag, web
    build/deploy.
  - [ ] Any skipped platform: gap + concrete reason recorded in `TODO.md` and
    `docs/CLIENT-PARITY.md`, with explicit user OK.
- Watermarks are for files outside the sandbox: anything created or edited
  outside `~/ai_slop` gets `#Co-created by ai <model>` / `//Co-created by ai <model>`.
- Inside `~/ai_slop` — this repo included — new files get no watermark.
- **UI minimalism / icon-first rule (mandatory):** quiet, low-text UI on all
  three clients. Default to one logo/icon first; text is last. Loading/splash
  screens show only the brand mark (ppipac or Šolta.tech) + subtle indicator,
  no copy walls or status paragraphs. Empty/error/offline/permission/queued/
  sync states are one icon + at most one short action (`Retry`,
  `Open settings`); no raw errors/URLs; drop redundant status strings when an
  icon/tick/clock already says it. Details, examples and the reviewer
  checklist live in `docs/UI-GUIDELINES.md`.

## Release rules

Run `node scripts/preflight-release.mjs` before every mobile release; never publish a `versionCode` that already exists. The guard fails when `apps/mobile/app.json`'s version or versionCode is not strictly greater than both local and public `latest.json`, or when a GitHub release or tag already uses that version or versionCode — bump `apps/mobile/app.json` and rerun until it passes.

## Navigation: use `pp`, never a long `cd`

**This is enforced, not advice.** A plugin (`path-guard`) rejects any shell
command that `cd`s into a long `~/ai_slop` path. The repo lives in
`~/ai_slop/ppipac (clipspace remaster)` — 44 characters, a space and two
parentheses. Every full path costs tokens on every command, and every agent on
this server pays it again.

```sh
pp                            # this repo, exactly (function in ~/.zshenv)
pp apps/mobile                # a subdirectory, same call
z server                      # other projects: shortest unique substring
z -                           # jump back
zoxide query -l ppipac        # list matches if several look similar
zoxide add "$PWD"             # index a directory zoxide has not seen yet
```

- **`z pp` is ambiguous** — `services/whatsapp-bridge` also contains "pp", and
  zoxide ranks by recency, so it can land in a subdirectory. Use `pp`.
- Do not write `cd` with the absolute repo path, and do not write
  `cd "$(zoxide query ppipac)"`. Both are rejected by the plugin and are
  exactly what this rule exists to prevent.
- If the tool's `workdir` argument is required, pass the absolute path once per
  command only when the tool cannot start in the target. Otherwise jump in the
  same shell: `pp apps/mobile && npx tsc --noEmit`.
- `~/.zshenv` loads `zoxide init zsh` and defines `pp`, so both work in
  non-interactive shells. If `z` ever says `command not found: z`, run
  `zoxide add "$PWD"` (or `eval "$(zoxide init zsh)"`) once.
- Only fall back to an explicit path when the target is outside `~/ai_slop`, and
  quote it because of the space.

The same applies to every project under `~/ai_slop`: `z portfolio`,
`z phone-agent`, `z clip-pal`, then the shortest subdirectory that is unique.


