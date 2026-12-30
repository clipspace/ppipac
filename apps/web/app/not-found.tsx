import Link from "next/link";

import {
  LandingAccentMark,
  LandingShell,
} from "@/components/landing-shell";
import { ChevronLeftIcon } from "@/components/ui/icons";

export default function NotFound() {
  return (
    <LandingShell>
      <div className="w-full max-w-[380px]">
        <LandingAccentMark />
        <h1 className="mt-2.5 font-display text-[23px] leading-8 font-bold tracking-[-0.025em] text-ink sm:text-title sm:leading-[1.15]">
          We couldn&apos;t find that page
        </h1>
        <p className="mt-3 max-w-[330px] text-[15px] leading-[21.75px] text-moss">
          The address may be mistyped, or the conversation may have moved. Your
          messages are still safe on the server.
        </p>
        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Link
            href="/app"
            className="yord-button yord-button-signal yord-button-md w-full active:scale-[0.97] sm:w-auto"
          >
            <ChevronLeftIcon className="h-[17px] w-[17px]" />
            Back to conversations
          </Link>
          <Link
            href="/"
            className="yord-button yord-button-outline yord-button-md w-full active:scale-[0.97] sm:w-auto"
          >
            Go home
          </Link>
        </div>
      </div>
    </LandingShell>
  );
}
