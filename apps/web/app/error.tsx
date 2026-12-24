"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="main" tabIndex={-1} className="m3-page grid min-h-dvh place-items-center bg-surface px-6 py-12">
      <div className="w-full max-w-md">
        <p className="text-headline-medium text-on-surface">
          ppipac
        </p>
        <hr className="my-6 border-outline-variant" />
        <h1 className="text-headline-small text-on-surface">
          The desk hit a problem
        </h1>
        <p className="mt-2 text-body-medium text-on-surface-variant">
          The page could not finish loading. Try again; if it keeps happening,
          check the ppipac server logs.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={reset}
            className="m3-state inline-flex min-h-10 items-center rounded-full border border-transparent bg-primary px-6 text-label-large text-on-primary"
          >
            Try again
          </button>
          <Link
            href="/app"
            className="m3-state inline-flex min-h-10 items-center rounded-full border border-outline px-6 text-label-large text-primary"
          >
            Back to conversations
          </Link>
        </div>
      </div>
    </main>
  );
}
