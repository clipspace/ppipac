"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="main" tabIndex={-1} className="grid min-h-dvh place-items-center px-6 py-12">
      <div className="w-full max-w-md">
        <p className="text-3xl leading-none font-semibold tracking-[-0.04em] text-ink">
          ppipac
        </p>
        <hr className="my-6 border-rule" />
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          The desk hit a problem
        </h1>
        <p className="mt-2 text-sm leading-6 text-moss">
          The page could not finish loading. Try again; if it keeps happening,
          check the ppipac server logs.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-11 items-center rounded-control border border-ink bg-ink px-3.5 text-sm font-medium text-paper hover:border-signal hover:bg-signal"
          >
            Try again
          </button>
          <Link
            href="/app"
            className="inline-flex min-h-11 items-center rounded-control border border-edge px-3.5 text-sm font-medium text-ink hover:bg-paper-sunk"
          >
            Back to conversations
          </Link>
        </div>
      </div>
    </main>
  );
}
