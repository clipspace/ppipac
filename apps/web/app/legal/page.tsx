// Co-created by ai DeepSeek V4.1 Flash 1017
import Link from "next/link";

import { LEGAL_DOCS } from "@/lib/legal-docs";

export default function LegalIndexPage() {
  return (
    <main id="main" tabIndex={-1} className="mx-auto w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
      <p className="text-2xs uppercase tracking-[0.16em] text-moss">Legal</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-ink">
        Documents for this instance
      </h1>
      <p className="mt-3 max-w-[60ch] text-sm leading-6 text-moss">
        These pages are templates shipped with ppipac. The operator of this
        instance is responsible for adapting them, filling in the contact
        details, and making sure they match what the server actually does.
        They are not legal advice.
      </p>

      <ul className="mt-8 divide-y divide-rule border-y border-rule">
        {LEGAL_DOCS.map((doc) => (
          <li key={doc.slug}>
            <Link
              href={`/legal/${doc.slug}`}
              className="group flex flex-col gap-1 py-4 transition-colors hover:text-ink"
            >
              <span className="flex items-baseline justify-between gap-4">
                <span className="text-md font-semibold text-ink">{doc.title}</span>
                <span className="text-2xs text-moss group-hover:text-signal">
                  Read →
                </span>
              </span>
              <span className="max-w-[60ch] text-sm leading-6 text-moss">
                {doc.description}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-8 text-2xs leading-5 text-moss">
        ppipac is source-available under FSL-1.1-Apache-2.0 (Apache-2.0 after
        two years), except the WhatsApp bridge, which stays AGPL-3.0-or-later.
        The operator should replace the project source link with the exact
        version running here. See{" "}
        <Link
          href="/legal/fsl"
          className="underline decoration-edge underline-offset-4 hover:text-ink"
        >
          the licence page
        </Link>
        .
      </p>
    </main>
  );
}
