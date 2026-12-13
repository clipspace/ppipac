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

## Repo conventions

- Work on `beta`; `main` is the stable WhatsApp MVP.
- Do not commit secrets (`deploy/.env` stays `0600`).
- Run the full test matrix before pushing; update `TODO.md` with the batch.
- New files get `#Co-created by ai <model>` / `//Co-created by ai <model>`.

## Navigation: use `z pp`, never a long `cd`

**This is a token rule, not a style preference.** The repo lives in a path with
spaces and parentheses (`~/ai_slop/ppipac (clipspace remaster)`, 44 characters
and two shell hazards). Every full path you type costs tokens on every command,
and every agent on this server pays it again. Use the short form always:

```sh
z pp                          # this repo (substring match; `z pp` is enough)
z apps/mobile                 # a remembered subdirectory
z server                      # fuzzy: the shortest unique substring wins
z -                           # jump back
zoxide query -l ppipac        # list matches if several look similar
zoxide add "$PWD"             # index a directory zoxide has not seen yet
```

- Do not write `cd "/home/jachym/ai_slop/ppipac (clipspace remaster)/apps/web"`
  and do not write `cd "$(zoxide query ppipac)"`. Both are exactly what this
  rule exists to prevent.
- If the tool starts in the repo already, `z pp` prints "already in the only
  match" and exits 1; just run the command without jumping, or use the tool's
  `workdir` argument for a subdirectory.
- If the tool's `workdir` argument is required, pass the absolute path once per
  command only when the tool cannot start in the target. Prefer switching the
  session's working directory (`session.move`) or a subdirectory `z` jump in the
  same shell: `z apps/mobile && npx tsc --noEmit`.
- `~/.zshenv` loads `zoxide init zsh`, so `z` also works in non-interactive
  shells. If it ever says `command not found: z`, run
  `zoxide add "$PWD"` (or `eval "$(zoxide init zsh)"`) once, from the directory
  you want indexed, and the short name works from then on.
- Only fall back to an explicit path when the target is outside `~/ai_slop`, and
  quote it because of the space.

The same applies to every project under `~/ai_slop`: `z portfolio`,
`z phone-agent`, `z clip-pal`, then the shortest subdirectory that is unique.


