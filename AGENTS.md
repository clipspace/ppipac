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

## Navigation: use zoxide, not `cd`

The repo lives in `/home/jachym/ai_slop/ppipac (clipspace remaster)` — spaces and
parentheses, so typing `cd` with a quoted path is noisy and easy to get wrong.
Use zoxide instead:

```sh
z ppipac                      # jump to this repo (substring match)
z -                           # jump back to the previous directory
z apps/mobile                 # jump to a remembered subdirectory
zoxide query -l ppipac        # list matches when several repos look similar
```

- In an interactive shell `z` is already loaded from `~/.zshrc`.
- In a non-interactive shell (agent tool calls, scripts) the `z` function is not
  defined, so use `cd "$(zoxide query ppipac)"` or run
  `eval "$(zoxide init zsh)"` once in that shell.
- Never add a new `cd "/home/jachym/ai_slop/ppipac (clipspace remaster)"` prefix
  to commands; pass `workdir` to the tool or jump with `z`.
- Only fall back to an explicit path when the target is outside `~/ai_slop`, and
  quote it because of the space.

