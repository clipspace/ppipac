"use client";

import Link from "next/link";

import {
  LandingAccentMark,
  LandingShell,
} from "@/components/landing-shell";
import { ChevronLeftIcon, RetryIcon } from "@/components/ui/icons";

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <LandingShell>
      <div className="w-full max-w-[380px]">
        <LandingAccentMark />
        <h1 className="mt-2.5 font-display text-[23px] leading-8 font-bold tracking-[-0.025em] text-ink sm:text-title sm:leading-[1.15]">
          Something went wrong
        </h1>
        <p className="mt-3 max-w-[330px] text-[15px] leading-[21.75px] text-moss">
          This page could not finish loading. Try again; if it keeps happening,
          check the ppipac server logs. Your conversations are still safe on the
          server.
        </p>
        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            onClick={reset}
            className="yord-button yord-button-signal yord-button-md w-full active:scale-[0.97] sm:w-auto"
          >
            <RetryIcon className="h-[17px] w-[17px]" />
            Try again
          </button>
          <Link
            href="/app"
            className="yord-button yord-button-outline yord-button-md w-full active:scale-[0.97] sm:w-auto"
          >
            <ChevronLeftIcon className="h-[17px] w-[17px]" />
            Back to conversations
          </Link>
        </div>
      </div>
    </LandingShell>
  );
}
