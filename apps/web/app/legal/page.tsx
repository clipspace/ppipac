// Co-created by ai DeepSeek V4.1 Flash 1017
import Link from "next/link";

import { LEGAL_DOCS } from "@/lib/legal-docs";

export default function LegalIndexPage() {
  return (
    <main id="main" tabIndex={-1} className="m3-page mx-auto w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
      <p className="text-label-medium text-on-surface-variant uppercase">Legal</p>
      <h1 className="mt-2 text-headline-large text-on-surface">
        Documents for this instance
      </h1>
      <p className="mt-3 max-w-[60ch] text-body-large text-on-surface-variant">
        These pages are templates shipped with ppipac. The operator of this
        instance is responsible for adapting them, filling in the contact
        details, and making sure they match what the server actually does.
        They are not legal advice.
      </p>

      <ul className="mt-8 divide-y divide-outline-variant border-y border-outline-variant">
        {LEGAL_DOCS.map((doc) => (
          <li key={doc.slug}>
            <Link
              href={`/legal/${doc.slug}`}
              className="m3-state group flex flex-col gap-1 rounded-md px-2 py-4 transition-colors"
            >
              <span className="flex items-baseline justify-between gap-4">
                <span className="text-title-medium text-on-surface">{doc.title}</span>
                <span className="text-label-large text-primary">
                  Read →
                </span>
              </span>
              <span className="max-w-[60ch] text-body-medium text-on-surface-variant">
                {doc.description}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-8 text-body-small text-on-surface-variant">
        ppipac is source-available under FSL-1.1-Apache-2.0 (Apache-2.0 after
        two years), except the WhatsApp bridge, which stays AGPL-3.0-or-later.
        The operator should replace the project source link with the exact
        version running here. See{" "}
        <Link
          href="/legal/fsl"
          className="text-primary underline underline-offset-4"
        >
          the licence page
        </Link>
        .
      </p>
    </main>
  );
}
