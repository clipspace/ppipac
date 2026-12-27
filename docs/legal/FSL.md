<!-- Co-created by ai DeepSeek V4.1 Flash 1214 -->

# FSL-1.1 and self-hosting ppipac

> **Not legal advice.** This is a plain-language explanation for operators, not
> a legal opinion. If you redistribute ppipac, modify it, or run the WhatsApp
> bridge, consult a lawyer who knows source-available and free-software
> licensing.

## 1. Which licence applies

ppipac is **source-available** — not OSI open source — under the **Functional
Source License, Version 1.1, Apache 2.0 Future License**
(SPDX: `FSL-1.1-Apache-2.0`), with one exception:

- **Everything except `services/whatsapp-bridge`** is licensed under
  `FSL-1.1-Apache-2.0`. The full licence text is in [`LICENSE`](../../LICENSE)
  at the repository root. The root `package.json`, the other JavaScript
  manifests, and both Cargo workspaces (`Cargo.toml` and
  `apps/desktop/Cargo.toml`) declare `FSL-1.1-Apache-2.0`.
- **`services/whatsapp-bridge` stays `AGPL-3.0-or-later`.** Its own licence
  text is [`services/whatsapp-bridge/LICENSE`](../../services/whatsapp-bridge/LICENSE),
  and its `package.json` declares `AGPL-3.0-or-later`. The bridge is a separate
  sidecar service; the server, web, desktop, mobile, and other bridges do not
  bundle it.

Under the FSL, you may use, copy, modify, create derivative works, publicly
display, and redistribute the non-bridge code for any **Permitted Purpose**.
The one restriction is **Competing Use**: you may not make the software
available to others in a commercial product or service that substitutes for
ppipac or offers the same or substantially similar functionality.

Each release also converts automatically: on the **second anniversary of the
date a version is made available**, that version may be used under the
**Apache License, Version 2.0** instead of the FSL. The FSL text contains the
exact grant.

## 2. What the FSL allows and requires

In broad terms:

- **Use, modify, and self-host.** Internal use, personal projects,
  non-commercial education and research, and professional services for a
  licensee are permitted purposes. You do not need to publish your changes
  merely because you run the software on a server.
- **Do not build a competing product or service.** While a version is under
  the FSL, offering a commercial product or service that substitutes for
  ppipac is not a Permitted Purpose. After the two-year Change Date, that
  version is available under Apache-2.0 and that restriction no longer
  applies to it.
- **Keep the licence and notices when redistributing.** If you redistribute
  copies, modifications, or derivatives, include a copy of, or a link to, the
  FSL terms and keep the copyright notices.
- **Patents and trademarks.** The licence includes a patent grant for
  permitted use (which ends if you sue over the software), but gives no right
  to use the ppipac name or marks beyond identifying the origin. See
  [`brand/README.md`](../../brand/README.md).
- **No warranty.** The software is provided "as is", without warranties; the
  licence also disclaims liability. See [`DISCLAIMER.md`](../../DISCLAIMER.md).

## 3. The WhatsApp bridge exception

`services/whatsapp-bridge` remains under **AGPL-3.0-or-later**. That is
deliberate:

- The bridge uses Baileys, which pulls in GPL-3.0 dependencies:
  `@cryptography/aes` under GPL-3.0-or-later, and older `libsignal` 6.x under
  GPL-3.0 (`libsignal` 7.0.1 in the current lockfile is MIT). The FSL is not
  GPL-compatible for a combined work, so the bridge cannot be distributed under
  the FSL.
- The AGPL-3.0-or-later licence is compatible with those GPL-3.0 components
  through GPLv3 section 13. Those components keep their own licences and
  source/notice obligations.
- If you **modify the bridge and offer it to users over a network**, AGPL
  section 13 requires you to offer those users the Corresponding Source for
  your modified version.
- If you **distribute the bridge** (for example in a container image or
  bundle), include its licence text, source, and third-party notices.
- Do not relicense the bridge or its GPL dependencies under the FSL. The rest
  of ppipac does not include the bridge's GPL dependencies.

Third-party components keep their own licences. See
[THIRD-PARTY.md](THIRD-PARTY.md) for the inventory.

## 4. How to comply if you modify or distribute it

1. **Keep the licence and notices.** Do not remove `LICENSE`,
   `services/whatsapp-bridge/LICENSE`, copyright notices, or notice files.
2. **Do not use it for a Competing Use** while the version you run is still
   under the FSL. After the two-year date for that release, Apache-2.0 applies.
3. **Include the licence when redistributing.** Ship a copy of or a link to
   the FSL terms with any redistributed copy, modification, or derivative.
   Because the licence covers each version from the date it is made available,
   include the release date or version identifier where practical.
4. **Handle the bridge separately.** If you redistribute or host a modified
   WhatsApp bridge, comply with AGPL-3.0-or-later section 13 (offer the
   Corresponding Source to network users) and include the GPL/AGPL notices and
   source for the bridge and its dependencies.
5. **Mobile and desktop builds.** If you ship an APK, IPA, or desktop binary,
   include the licence text and notices in the distribution. Include the
   bridge's AGPL licence only if the bridge is part of that distribution.
6. **Keep third-party notices.** Dependencies have their own licences (some
   GPL, LGPL, MPL, OFL, or data licences). See [THIRD-PARTY.md](THIRD-PARTY.md).
   Do not relicense those components.

If you run an unmodified upstream release for yourself, the redistribution
obligations do not arise. The source link below is still good practice, and is
required for a modified bridge offered over a network.

## 5. What an operator should put in the UI

The stock legal pages live at:

- `/legal/privacy`
- `/legal/terms`
- `/legal/third-party`
- `/legal/storage`
- `/legal/fsl`

Before publishing an instance, replace the placeholder source link with either:

- the upstream repository and the exact commit/tag you run, or
- your own repository containing your modifications and build instructions.

Example wording:

> This instance runs ppipac, source-available under FSL-1.1-Apache-2.0 (each
> release converts to Apache-2.0 after two years), except the WhatsApp bridge
> under AGPL-3.0-or-later. Source for the version running here:
> `<https://your-source.example/ppipac/tree/<commit>>`. Upstream:
> <https://github.com/clipspace/ppipac>.

## 6. Common misunderstandings

- **"FSL is open source."** It is source-available (Fair Source), not OSI
  open source, because of the competing-use restriction. Each release becomes
  Apache-2.0 after two years.
- **"FSL has an AGPL-style network clause."** It does not. Running a modified
  non-bridge copy for users over a network does not by itself trigger a source
  publication duty. That duty comes from the AGPL for a modified WhatsApp
  bridge.
- **"I can ignore the bridge's AGPL because the rest is FSL."** No. The bridge
  is distributed under AGPL-3.0-or-later and has its own obligations.
- **"The licence applies to my users' messages."** No. The licence covers the
  software, not user content. User content is governed by your privacy policy
  and terms.
- **"A licence makes us GDPR-compliant."** No. Licence compliance and data
  protection are separate. See [PRIVACY.md](PRIVACY.md).

## 7. Where the licence text lives

- Repository root (all code except the bridge): [`LICENSE`](../../LICENSE)
- WhatsApp bridge: [`services/whatsapp-bridge/LICENSE`](../../services/whatsapp-bridge/LICENSE)
- SPDX identifiers: `FSL-1.1-Apache-2.0`; bridge: `AGPL-3.0-or-later`
- FSL information: <https://fsl.software/>
- GNU AGPL text: <https://www.gnu.org/licenses/agpl-3.0.txt>

If a file or dependency says otherwise, that file or dependency keeps its own
licence. The project's licence notice does not override third-party licences.
