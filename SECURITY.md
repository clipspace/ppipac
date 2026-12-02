# Security policy

ppipac encrypts data **at rest**, not end-to-end. The server can read message
content while the vault is unlocked; WhatsApp itself sees plaintext. Read the
full threat model and design limits in [docs/SECURITY.md](docs/SECURITY.md)
before deploying it with real conversations.

## Supported versions

The project is pre-1.0. Security fixes target the current `main` branch; there
are no maintained release branches yet.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private vulnerability reporting:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Include affected version/commit, reproduction steps, impact, and any proposed
   fix.

You will get an acknowledgement as soon as possible. Please allow time for a fix
and coordinated disclosure. Do not include real message content, credentials, or
personal data in the report; use synthetic data.

## Scope

In scope:

- authentication, session tokens, vault/PIN handling, encryption at rest;
- path traversal, media handling, view-once/reveal authorization;
- the internal server ↔ WhatsApp bridge boundary;
- deployment mistakes that the code can prevent (CORS, headers, body limits).

Out of scope:

- WhatsApp protocol security and account bans (the bridge is an unofficial
  linked device);
- a compromised host, root access, or stolen unlocked devices;
- the fact that the server can read content while unlocked (documented);
- third-party dependency advisories without a demonstrated impact on ppipac.

## Safe deployment checklist

- Terminate TLS in front of the server; never expose the bridge port.
- Set a strong `BRIDGE_TOKEN`; keep `INTERNAL_URL` loopback/private.
- Use encrypted storage mode for real conversations; choose a strong PIN.
- Back up ciphertext, not plaintext; protect the vault and PIN separately.
- Keep the server and dependencies patched.
