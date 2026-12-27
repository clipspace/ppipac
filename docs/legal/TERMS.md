<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->

# Terms of use

> **Template, not legal advice.** These terms are a starting point for the
> person or organisation that runs a ppipac instance. They are not a legal
> review and are not tailored to your jurisdiction, business model, or users.
> Have a qualified lawyer review them before you open registration to the
> public. Replace every `<...>` placeholder.

**Document version:** template for ppipac beta · **Instance:** `<https://your-instance.example>` · **Last updated:** `<YYYY-MM-DD>`

## 1. Who provides the service

The service at `<https://your-instance.example>` is provided by:

- **Operator:** `<operator legal name>`
- **Address:** `<postal address>`
- **Registration / VAT number (if any):** `<IČO / DIČ>`
- **Contact:** `<contact@example.invalid>`
- **Takedown / abuse contact:** `<abuse@example.invalid>`

The ppipac project publishes source-available software under the Functional
Source License, Version 1.1, Apache 2.0 Future License (`FSL-1.1-Apache-2.0`),
except the WhatsApp bridge, which is under AGPL-3.0-or-later. The project is **not** the provider of this
instance and does not operate, monitor, or support it. These terms are between
you and the operator.

## 2. The service

ppipac is a self-hosted universal messaging hub. The operator runs the server,
the web client, optional bridge services, and the infrastructure. You bring your
own account and, if you choose, your own connections to external messaging
networks.

The instance is currently **beta software**:

- features can change or disappear;
- bugs, data loss, and protocol breakage are possible;
- bridges depend on unofficial or third-party APIs that can change without
  notice;
- there is no service-level agreement, uptime commitment, or support promise
  unless the operator separately agrees in writing.

## 3. Eligibility and accounts

- You must be at least `<16>` years old, or the age of digital consent in your
  country, and legally able to accept these terms.
- Provide accurate account information and keep your password, vault PIN,
  session token, and device secure.
- Do not share an account. The operator may limit the number of accounts
  (`MAX_USERS`; `0`, the default, means unlimited, and any positive value is an
  optional cap) and may close registration.
- The first account is the instance owner and can change instance settings.
- You are responsible for activity under your account.
- The operator may suspend or terminate an account for a material breach of
  these terms, illegal use, or a security risk.

## 4. Your content

You keep ownership of the messages, media, and other content you submit.

You grant the operator a limited licence to store, copy, transmit, and display
that content **only as needed to run the service**, including backups and
bridge delivery to networks you connect. This licence ends when the content is
deleted, except for copies still in backups or required by law.

You are responsible for having the right to send the content you send, and for
the people whose data appears in it. Do not upload content you do not have
permission to share.

## 5. Acceptable use

You must not use the instance to:

- break the law, including child sexual abuse material, unlawful threats,
  harassment, fraud, or infringement of intellectual-property rights;
- distribute malware, phishing links, or spam;
- gain unauthorised access to the server, another account, a bridge, or a
  third-party network;
- evade a ban, rate limit, or security control;
- connect an external account you do not own or are not authorised to use;
- violate the terms of WhatsApp, Telegram, Discord, Slack, Matrix, Meta, or any
  other connected network;
- process special-category data, medical data, financial data, or other
  regulated data without the operator's prior written agreement and a legal
  review;
- overload the service, probe it for vulnerabilities without permission, or
  use it to attack another system.

Security research is welcome under the project's `SECURITY.md` policy. Do not
test against an instance you do not own without permission from its operator.

## 6. External networks and bridges

Bridges are optional. If you connect an account:

- your content and metadata are sent to that network under its terms;
- the operator's bridge holds credentials for that account and may keep session
  state in memory;
- the WhatsApp bridge uses Baileys, an unofficial client. It is not endorsed by
  WhatsApp/Meta and can lead to account restrictions or bans;
- Meta, Telegram, Discord, Slack, and Matrix may require developer accounts,
  app review, or paid plans;
- the operator cannot guarantee that a bridge will keep working.

The operator may disable a bridge at any time for security, legal, or
operational reasons.

## 7. Licence and source code

The ppipac software is licensed under **FSL-1.1-Apache-2.0**, not under these
terms, except `services/whatsapp-bridge`, which remains
**AGPL-3.0-or-later** (see `services/whatsapp-bridge/LICENSE`). These terms
govern the service, not your rights to the code. The licence texts are in the
repository's `LICENSE` and `services/whatsapp-bridge/LICENSE` files. See
[FSL.md](FSL.md) for what the licence allows, the competing-use restriction,
the two-year conversion to Apache-2.0, and the AGPL obligations for the
WhatsApp bridge.

If the operator runs a modified WhatsApp bridge, they must offer the
corresponding source to network users as required by AGPL section 13. The
operator should publish the source link here (good practice in all cases):

- **Source for this instance:** `<https://your-source.example/ppipac>`
- **Upstream project:** <https://github.com/clipspace/ppipac>

Third-party components keep their own licences. See
[THIRD-PARTY.md](THIRD-PARTY.md).

## 8. Availability, changes, and termination

- The operator may change, suspend, or discontinue the service, in whole or in
  part, with reasonable notice where practicable.
- The operator may perform maintenance, apply security updates, or restore from
  backups. Some downtime is normal.
- You may stop using the service at any time. Ask the operator how to export
  your data and how to request erasure.
- On termination, the operator may delete the account and its content after the
  retention period. Backups may retain copies longer.

## 9. No warranty

The service and software are provided **"as is"**, without warranty of any
kind, to the maximum extent permitted by law. In particular, the operator does
not warrant that the service will be uninterrupted, error-free, secure, or fit
for a particular purpose, or that data will never be lost.

The FSL-1.1-Apache-2.0 licence contains its own warranty and liability
disclaimers, and the AGPL-3.0-or-later bridge contains warranty disclaimers in
sections 15 and 16. Those disclaimers apply to the software. This section
addresses the service.

Nothing in these terms excludes rights that cannot be excluded by law,
including mandatory consumer rights in the Czech Republic and the European
Union.

## 10. Limitation of liability

To the maximum extent permitted by law, the operator is not liable for indirect,
incidental, special, consequential, or punitive damages, or for lost data,
lost profits, or business interruption arising from the service.

Where liability cannot be excluded, it is limited to `<amount / remedy>`,
except for intent, gross negligence, personal injury, or other liability that
the law does not allow to be limited.

If you are a consumer, mandatory consumer-protection rules apply and prevail
over this section where they conflict.

## 11. Indemnity

To the extent permitted by law, you are responsible for claims arising from
your content or your breach of these terms, including claims by a messaging
network or a third party whose rights you infringed. The operator may ask you
to cooperate in defending such a claim.

## 12. Privacy

The operator's privacy policy explains what data is processed and why. Read it
at `/legal/privacy` or `<privacy policy URL>`. Local storage on your devices is
described in [STORAGE.md](STORAGE.md).

## 13. Copyright and takedown

To report infringing content or another legal problem, contact
`<abuse@example.invalid>` with:

- identification of the material and its location on the instance;
- your contact details;
- a statement that you have a good-faith belief the use is unlawful;
- a statement that the information is accurate and that you are authorised to
  act.

The operator may remove content, suspend an account, or preserve evidence while
investigating. Knowingly false reports may have legal consequences.

## 14. Not a compliance certification

ppipac is not certified for HIPAA, medical, financial, or any other regulated
data regime. The operator must assess its own legal obligations. Do not use the
instance for regulated data without a separate agreement and legal review.

## 15. Governing law and disputes

These terms are governed by the laws of the **Czech Republic**, without
prejudice to mandatory consumer protections.

- **Courts:** `<court / venue>`
- **Consumer complaints:** the Czech Trade Inspection Authority (ČOI) and the
  European Consumer Centre. Consumers keep any mandatory right to bring a
  dispute before a competent court.

Before a formal dispute, contact the operator and try to resolve the issue
directly.

## 16. Changes to these terms

The operator may update these terms. Material changes should be announced in
advance where practicable. Continuing to use the service after the effective
date means you accept the updated terms. If you do not agree, stop using the
service and ask for erasure.

## 17. Contact

- **Operator:** `<operator legal name>`
- **Email:** `<contact@example.invalid>`
- **Abuse / takedown:** `<abuse@example.invalid>`
- **Security:** `<security@example.invalid>`
- **Postal address:** `<address>`
