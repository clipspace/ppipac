<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->

# AGPL-3.0 and self-hosting ppipac

> **Not legal advice.** This is a plain-language explanation for operators, not
> a legal opinion. If you modify ppipac and offer it to others, or if you are
> unsure whether your deployment triggers the AGPL, consult a lawyer who knows
> free-software licensing.

## 1. Which licence applies

ppipac is licensed under the **GNU Affero General Public License, version 3 or
later** (SPDX: `AGPL-3.0-or-later`).

- The full licence text is in [`LICENSE`](../../LICENSE) at the repository
  root. It is the standard GNU AGPL version 3 text, 661 lines beginning with
  "GNU AFFERO GENERAL PUBLIC LICENSE, Version 3, 19 November 2007". It is not a
  modified or partial copy.
- The Cargo workspace, the desktop workspace, and the JavaScript package
  manifests declare `AGPL-3.0-or-later`.
- The licence is a **strong copyleft licence with a network-use clause**. It is
  not the same as MIT, Apache-2.0, or the ordinary GPL.

## 2. What the AGPL adds

The AGPL is the GPL with an additional section 13. In broad terms:

- If you **run** an unmodified copy of the software on a server, the AGPL does
  not by itself force you to publish anything. Section 13 is triggered when a
  **modified version** lets users interact with it remotely over a network.
- If you **distribute** the software (including shipping a web bundle, an APK,
  a desktop binary, or a container image to someone else), the GPL/AGPL source
  and notice obligations apply to that distribution.
- If you **modify** ppipac and make the modified version available to users over
  a network, you must offer those users the **Corresponding Source** of the
  modified version, at no charge, in a way that is practical and easy to find.
  The offer must let them rebuild and run the modified software.

"Corresponding Source" is more than a link to your unmodified fork. It includes
the source code, build scripts, configuration needed to build and install, and
the materials needed to generate the object code — for the version you are
actually running.

## 3. How to comply if you modify and host it

1. **Keep the licence and notices.** Do not remove `LICENSE`, copyright
   notices, or the licence headers from files.
2. **Publish your modifications under the AGPL.** If you distribute or operate
   a modified version for remote users, the modified work must remain under
   AGPL-3.0-or-later (or a compatible licence). You cannot relicense it as
   proprietary and keep offering it over the network.
3. **Offer the source from the running service.** Add a visible "Source" link
   in the UI (the stock legal footer is a good place). It should point to a
   public repository or source archive containing your exact version, or to a
   written offer to provide the source, valid for at least three years.
4. **Include the buildable source.** Do not publish only the changed files.
   Publish the complete Corresponding Source for the deployed version, including
   the server, the web client, the mobile client if you distribute it, the
   bridges, and your build/deployment configuration that is needed to compile
   and run it.
5. **Do not add restrictions.** You may not add terms that prohibit users from
   inspecting, modifying, or redistributing the AGPL-covered code.
6. **Keep third-party notices.** Dependencies have their own licences (some
   GPL, LGPL, MPL, OFL, or data licences). See
   [THIRD-PARTY.md](THIRD-PARTY.md). Do not relicense those components.
7. **Mobile and desktop builds.** If you ship an APK, IPA, or desktop binary,
   include the licence text and a source offer in the distribution. An app-store
   listing is not a substitute for the source offer.

If you run the **unmodified** upstream release and do not distribute it, you
can still add a source link as good practice, but section 13's network-source
obligation is aimed at modified versions. Do not rely on this summary as a legal
conclusion.

## 4. What an operator should put in the UI

The stock legal pages live at:

- `/legal/privacy`
- `/legal/terms`
- `/legal/third-party`
- `/legal/storage`
- `/legal/agpl`

Before publishing an instance, replace the placeholder source link with either:

- the upstream repository and the exact commit/tag you run, or
- your own repository containing your modifications and build instructions.

Example wording:

> This instance runs ppipac, licensed under AGPL-3.0-or-later. Source for the
> version running here: `<https://your-source.example/ppipac/tree/<commit>>`.
> Upstream: <https://github.com/OckoTajny/ppipac>.

## 5. Common misunderstandings

- **"Self-hosting means no obligations."** Not if you modify it and let others
  use it over a network, or if you distribute builds.
- **"A link to GitHub is enough."** Only if that link contains the Corresponding
  Source for the exact version you run, including your modifications and build
  scripts.
- **"The AGPL applies to my users' messages."** No. The AGPL covers the
  software, not user content. Your users' content is governed by your privacy
  policy and terms.
- **"AGPL is automatically GDPR-compliant."** No. Licence compliance and data
  protection are separate. See [PRIVACY.md](PRIVACY.md).
- **"I can use a proprietary bridge and keep the rest closed."** The bridge
  interacts with the AGPL server; whether it forms a combined work depends on
  the facts. Get advice before distributing a proprietary bridge.

## 6. Where the licence text lives

- Repository root: [`LICENSE`](../../LICENSE)
- SPDX identifier: `AGPL-3.0-or-later`
- Canonical text: <https://www.gnu.org/licenses/agpl-3.0.txt>
- Why the AGPL exists: <https://www.gnu.org/licenses/why-affero-gpl.html>

If a file or dependency says otherwise, that file or dependency keeps its own
licence. The project's AGPL notice does not override third-party licences.
