<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->

# Privacy policy

> **Template, not legal advice.** This document describes what the ppipac
> software can process. It is a starting point for the person or organisation
> that runs an instance (the **operator**). It is not a legal review, not a
> GDPR certification, and not a substitute for advice from a qualified lawyer
> or data-protection professional in your jurisdiction.
>
> Replace every `<...>` placeholder before publishing. Delete sections that do
> not apply. If you change the software, your description must match what your
> instance actually does.

**Document version:** template for ppipac beta · **Applies to:** `<instance name>` at `<https://your-instance.example>`

## 1. Who is responsible for your data

The ppipac project publishes the software. The project does **not** run this
instance and does not receive data from it.

The controller responsible for personal data on this instance is:

- **Operator / controller:** `<operator legal name>`
- **Address:** `<postal address>`
- **Company or registration number (if any):** `<IČO / registration>`
- **Privacy contact:** `<privacy@example.invalid>` (use a real, monitored address)
- **Data-protection contact (if one is required):** `<name or role>`

The operator decides why and how data is processed on this server. The software
is self-hosted: there is no ppipac cloud, no central account directory, and no
telemetry sent to the project.

## 2. What this policy covers

This policy covers the ppipac instance at `<https://your-instance.example>`,
including the web client, the mobile app when connected to this instance, the
desktop client when connected to this instance, and the bridge services the
operator runs to connect external messaging networks.

It does not cover:

- the messaging networks you connect through a bridge (WhatsApp, Telegram,
  Discord, Slack, Matrix, Facebook Messenger, Instagram), which have their own
  privacy policies and are separate controllers;
- your device, browser, operating system, or network provider;
- other instances run by other people, even if they use the same software.

## 3. What data the software processes

The exact set depends on how you use the instance. In the current beta the
software stores the following categories.

### Account and authentication data

| Data | Purpose | Notes |
| --- | --- | --- |
| Username | Login, display, per-user storage path | Chosen by the user. Treated as an identifier, not necessarily a real name. |
| Account password hash | Login | Argon2id PHC string. The plaintext password is never stored or logged. |
| Role (`owner` / `user`) | Instance administration | The first account is the instance owner. |
| Storage mode (`encrypted` / `plain`) | Tell clients how content is stored | Chosen at registration. |
| Account creation time | Account records | Unix timestamp. |
| Session token hash | Keep sessions signed in | The token itself is held by the client; the server stores only a SHA-256 hash. |
| Session timestamps and expiry | Session security | Created, last-seen and expiry times. |

### Vault data (encrypted mode)

| Data | Purpose | Notes |
| --- | --- | --- |
| Wrapped data-encryption key (DEK) | Unlock content on a client | Encrypted with a key derived from the user's vault PIN. The server cannot unwrap it without the DEK. |
| KDF parameters and salt | Reproduce the PIN-derived key | Public parameters (for example Argon2id cost, salt). Not the PIN. |
| Verifier | Reject a wrong DEK on unlock | HMAC of the DEK and username. Not usable to recover the DEK. |

In **plain mode** no vault key exists and content is stored without encryption
at rest. This is an explicit choice shown at registration, not a fallback.

### Messages, media and conversation metadata

| Data | Purpose | Encrypted at rest? |
| --- | --- | --- |
| Message text, captions, poll text, rule definitions, scheduled text and reminder notes | Provide messaging features | In encrypted mode, yes. In plain mode, no. |
| Media files (images, audio, video, documents, thumbnails) | Send and receive attachments | In encrypted mode, yes (per-file container). In plain mode, no. |
| Chat title, chat kind, source, account id, unread count, pin/mute/archive flags, labels, drafts | Render the chat list and workspace | No — metadata is stored in plaintext. |
| Sender id/name, direction, timestamps, delivery status, edit/delete flags, reactions, receipts, thread/reply ids, poll votes | Deliver and display messages | Mostly metadata, stored in plaintext. Some associated text fields may be encrypted. |
| Contact name, remote id, phone number (if the connected network provides it), avatar URL | Address book and chat display | No — stored in plaintext. |
| Starred/saved flags and local preferences | User features | Stored per client or as metadata. |
| Deleted-message archive and view-once archive | Product behaviour: deleted and view-once content is retained so the owner can reveal it | Content is encrypted in encrypted mode, but the record and metadata remain. |

The software also stores bridge account records (source, display name, remote
account id, connection status, capabilities, last error) and, when you connect
an external account, encrypted provider credentials in
`data/users/<username>/whatsapp/creds.enc` or the equivalent encrypted field.

### Logs and technical data

- The Rust server writes operational logs (startup, errors, HTTP method and
  path). The stock server deliberately omits the query string from its own
  request logs because the WebSocket handshake carries a token in the query.
- A reverse proxy, load balancer, container platform, or hosting provider in
  front of ppipac may log IP addresses, user agents, request paths, timestamps,
  and full URLs (including the WebSocket `?token=` query). Those logs are
  controlled by the operator, not by ppipac.
- The software has **no telemetry, no analytics, no crash reporting, no
  advertising SDK, and no third-party font or script CDN**. Fonts are served by
  the instance itself.
- The operator may add monitoring, backups, or analytics. If they do, this
  policy must say so.

## 4. Where the data lives

All instance data lives on infrastructure chosen by the operator:

- the server's `DATA_DIR` (by default `./data`), containing `server.db`, the
  per-user `messages.db`, `vault.json`, media files, and bridge credentials;
- the bridge services, which run next to the server and hold provider
  credentials and active session state in memory while connected;
- backups, snapshots, and disaster-recovery copies made by the operator;
- the operator's reverse proxy and hosting provider logs.

Hosting location: `<country / region>`. Hosting provider: `<provider>`.

The project maintainers do not have access to this server. If the operator
offers accounts to other people, the operator is the controller for their data
and must have a lawful basis for processing it.

## 5. Encryption at rest, and what it does not protect

Encrypted mode uses:

- a PIN-derived key on the client (Argon2id) that unwraps a random DEK;
- XChaCha20-Poly1305 for message fields and media files;
- the DEK held in server memory only while the vault is unlocked.

Important limits, stated plainly:

- **This is encryption at rest, not end-to-end encryption.** While the vault is
  unlocked, the server holds the DEK and can read message content. It must do so
  to sync with bridges and serve clients. A compromised server process while
  unlocked can read content.
- **The operator can read content while the vault is unlocked.** If you need a
  system where the server can never read content, ppipac as designed does not
  provide it.
- **Metadata is not encrypted.** Chat titles, participant identifiers,
  timestamps, message types, sizes, delivery states, and similar records remain
  readable from the database and backups.
- **Plain mode is not encrypted at all.** Anyone with access to the files or a
  backup can read the content.
- **A stolen vault can be attacked offline.** Argon2id raises the cost of
  guessing, but a short numeric PIN is weak. Use a longer PIN or passphrase.
- **There is no PIN recovery.** Losing the PIN loses the encrypted content.
- **Deletion is logical, not cryptographic shredding.** Deleted messages and
  media are retained as soft-deleted records so the owner can reveal them.
  Backups and SSD wear-levelling can keep older copies. Do not promise secure
  erasure the software cannot deliver.
- **Transport encryption depends on the operator.** Use HTTPS/TLS. Without it,
  passwords, tokens, and message content are exposed on the network.

## 6. Why the data is processed (GDPR legal bases)

Where the GDPR applies, the operator typically relies on:

- **Performance of a contract** (Art. 6(1)(b)) for account, message, and media
  data needed to provide the service the user asked for;
- **Legitimate interests** (Art. 6(1)(f)) for security, abuse prevention,
  debugging, and keeping the service available, balanced against user rights;
- **Legal obligation** (Art. 6(1)(c)) where the operator must retain or disclose
  something under applicable law;
- **Consent** (Art. 6(1)(a)) only where the operator actually asks for it, for
  example for optional analytics the stock software does not include.

Do not use consent as a catch-all. If the operator processes special-category
data (health, political opinions, religion, sexual orientation, biometrics,
etc.), a separate Art. 9 condition is required. ppipac is not designed for
special-category data and the operator should not encourage it.

## 7. Third-party messaging networks and bridges

ppipac can connect to external networks. When you use those features:

- message content, attachments, participant identifiers, and metadata are sent
  to the relevant network (WhatsApp/Meta, Telegram, Discord, Slack, Matrix) and
  are processed under that network's terms and privacy policy;
- the operator's bridge service holds provider credentials and connects to the
  provider on your behalf;
- the WhatsApp bridge uses Baileys, an unofficial WhatsApp client library. It
  is not endorsed by WhatsApp/Meta. Accounts can be limited or banned, and the
  provider may change its protocol at any time;
- Meta (Facebook Messenger Pages / Instagram) requires app credentials and may
  require App Review. Data sent through Meta is subject to Meta's terms;
- the project cannot control those networks, their retention, or their
  international transfers.

If you do not connect an external account, no data is sent to those networks.
Disconnecting or logging out of a bridge account stops the bridge from using
that account's credentials, but it does not delete data the external network
already holds.

## 8. Cookies and local storage

The stock clients do not use advertising or tracking cookies. They use
browser/app storage that is strictly necessary to keep you signed in and to
remember local preferences. See [STORAGE.md](STORAGE.md) for the exact keys and
their purposes.

The web client keeps the session token in `sessionStorage`, not in a persistent
cookie. Closing the tab forgets the token. The mobile client uses the OS
keychain/keystore; the desktop client stores its session token in a `0600`
configuration file. Local caches may contain conversation data in readable form
on the device.

If the operator adds analytics, embedded media, or any non-essential cookie,
this section and the consent approach must be updated before deployment.

## 9. Retention and deletion

The software does not impose one universal retention period. The operator must
define one and write it here.

Suggested template:

- Account data: kept while the account exists, then `<N days>` in backups.
- Messages and media: kept until the user deletes them or the account is
  erased. Deleted messages remain in the soft-delete archive until
  `<policy>`; the owner can reveal them.
- View-once media: archived on receipt; kept until `<policy>`.
- Sessions: expire after `SESSION_TTL_DAYS` (default 30 days) or on logout.
- Server and proxy logs: kept `<N days>`.
- Backups: kept `<N days>`; backups are not instantly updated when a user
  deletes something.

Deletion in the current beta:

- The web client can log out and lock the vault, but **does not expose account
  self-deletion**.
- The operator must handle erasure requests manually: remove the user's rows
  from `server.db`, remove `data/users/<username>/` (messages, media, vault,
  bridge credentials), revoke bridge sessions, and expire backups according to
  the retention policy.
- Chat export is available to the instance owner for individual chats. A full
  account export is not built into the beta UI; the operator can provide a copy
  from the database and media directory.
- Because deleted content is soft-deleted by design, an erasure request must
  include the soft-deleted rows and archived media, not only the visible
  messages.

## 10. Your rights under the GDPR

If the GDPR applies, you have the right to:

- **access** your personal data and receive a copy (Art. 15);
- **rectify** inaccurate data (Art. 16);
- **erase** data ("right to be forgotten") in the cases in Art. 17;
- **restrict** processing (Art. 18);
- **data portability** (Art. 19/20) — a machine-readable export of the data you
  provided;
- **object** to processing based on legitimate interests (Art. 21);
- **withdraw consent** at any time where processing is based on consent,
  without affecting prior lawful processing;
- **lodge a complaint** with a supervisory authority.

The operator must verify identity before acting on a request and must respond
within the GDPR deadlines (generally one month, extendable). The software does
not provide automated decision-making or profiling.

In the Czech Republic the supervisory authority is the **Úřad pro ochranu
osobních údajů (ÚOOÚ)**, <https://www.uoou.cz>. You can also complain to the
authority in your country of residence or workplace.

## 11. International transfers

The operator's server is in `<country>`. If the operator or a bridge sends data
outside the European Economic Area, the operator must put an appropriate
transfer mechanism in place (for example an adequacy decision or Standard
Contractual Clauses) and tell users about it. External messaging networks may
process data in the United States or other countries under their own terms.

## 12. Security

The software uses Argon2id password hashing, hashed session tokens, optional
encryption at rest, per-user storage directories, and TLS when the operator
configures it. The operator is responsible for patching, hardening the host,
restricting the bridge ports, protecting backups, configuring proxy log
redaction, and responding to incidents.

A personal-data breach that is likely to result in a risk to people's rights
must be reported to the supervisory authority within 72 hours of becoming
aware (GDPR Art. 33), and to affected users where the risk is high (Art. 34).
The operator, not the ppipac project, is responsible for that assessment.

## 13. Children

The instance is not intended for children under `<16>` unless the operator has
a lawful basis and appropriate safeguards. The operator must set and enforce an
age policy. Do not use ppipac for children's data without a legal review.

## 14. Not a compliance certification

ppipac is **not certified** for HIPAA, GDPR, ISO 27001, PCI DSS, medical-device
rules, financial-services rules, or any other regulated regime. Running the
software does not make an organisation compliant. The operator must assess its
own obligations, including sector-specific rules, records of processing,
DPIA requirements, and breach procedures. A self-hosted deployment can reduce
some risks; it does not transfer them to the project.

## 15. Changes to this policy

The operator should date every change and tell users about material changes.
Template:

- **Last updated:** `<YYYY-MM-DD>`
- **Previous version:** `<link or "none">`
- **Material changes:** `<summary>`

## 16. Contact

Questions, access requests, erasure requests, and complaints:

- **Email:** `<privacy@example.invalid>`
- **Postal address:** `<address>`
- **Security contact:** `<security@example.invalid>`
- **Project issue tracker (software bugs only, not personal-data requests):**
  <https://github.com/clipspace/ppipac/issues>

Do not send personal data, passwords, vault PINs, or session tokens to the
project issue tracker.
