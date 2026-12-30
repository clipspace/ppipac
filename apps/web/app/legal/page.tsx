// Co-created by ai DeepSeek V4.1 Flash 1017
import Link from "next/link";

import { LEGAL_DOCS } from "@/lib/legal-docs";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export default function LegalIndexPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl px-5 pt-6 pb-[max(2.5rem,var(--safe-bottom))] sm:px-8 sm:pt-10 sm:pb-14"
    >
      <p className="yord-label">Legal</p>
      <h1 className="yord-title mt-2">Documents for this instance</h1>
      <p className="mt-3 max-w-[60ch] text-[15px] leading-[21.75px] text-moss">
        These pages are templates shipped with ppipac. The operator of this
        instance is responsible for adapting them, filling in the contact
        details, and making sure they match what the server actually does.
        They are not legal advice.
      </p>

      <ul className="mt-6 divide-y divide-rule border-y border-rule">
        {LEGAL_DOCS.map((doc) => (
          <li key={doc.slug}>
            <Link
              href={`/legal/${doc.slug}`}
              className={`group flex min-h-14 items-start justify-between gap-3 py-4 transition-colors ${FOCUS_RING}`}
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[16px] leading-[21px] font-semibold text-ink transition-colors group-hover:text-signal">
                  {doc.title}
                </span>
                <span className="max-w-[60ch] text-meta leading-[18px] text-moss">
                  {doc.description}
                </span>
              </span>
              <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 text-meta leading-[18px] text-moss transition-colors group-hover:text-signal">
                Read →
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-8 max-w-[65ch] text-micro leading-[1.5] text-moss">
        ppipac is source-available under FSL-1.1-Apache-2.0 (Apache-2.0 after
        two years), except the WhatsApp bridge, which stays AGPL-3.0-or-later.
        The operator should replace the project source link with the exact
        version running here. See{" "}
        <Link
          href="/legal/fsl"
          className={`rounded-[2px] text-ink underline decoration-edge underline-offset-4 transition-colors hover:text-signal hover:decoration-signal ${FOCUS_RING}`}
        >
          the licence page
        </Link>
        .
      </p>
    </main>
  );
}
