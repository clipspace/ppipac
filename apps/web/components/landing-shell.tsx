import type { ReactNode } from "react";
import Link from "next/link";

/**
 * Shared mobile YORD frame for the web boot/landing, error boundary and
 * not-found screens: black studio canvas, Jost 34/36 wordmark header,
 * hairline rules, 44 px touch targets and a raised action plane on wide
 * viewports. Mirrors the mobile auth/boot letterhead rhythm (auth-shell.tsx,
 * boot-screen.tsx) without copying the editorial card language.
 */
export function LandingWordmark({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center font-sans text-[34px] leading-9 font-semibold tracking-[-1.5px] text-ink transition-opacity hover:opacity-80 active:opacity-70"
    >
      ppipac
    </Link>
  );
}

/** The mobile empty-state accent rule mark: 26×2 px, radius 1, signal fill. */
export function LandingAccentMark() {
  return (
    <span
      aria-hidden="true"
      className="block h-0.5 w-[26px] rounded-[1px] bg-signal"
    />
  );
}

interface LandingShellProps {
  children: ReactNode;
  /** Optional raised right-hand plane (desktop split, stacked on narrow web). */
  aside?: ReactNode;
  /** Optional small control aligned with the wordmark in the brand header. */
  headerRight?: ReactNode;
}

export function LandingShell({
  children,
  aside,
  headerRight,
}: LandingShellProps) {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="flex min-h-dvh flex-col bg-paper text-ink lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(29rem,36rem)]"
    >
      <section
        className={[
          "flex flex-col px-6 pt-[max(1.375rem,var(--safe-top))] pb-[max(1.75rem,var(--safe-bottom))] sm:px-10 lg:px-14 lg:py-12",
          aside ? "flex-1" : "min-h-dvh",
        ].join(" ")}
      >
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <LandingWordmark />
          {headerRight}
        </header>
        <div
          className={[
            "flex flex-1 flex-col",
            aside ? "justify-center py-10 sm:py-14" : "justify-center py-10",
          ].join(" ")}
        >
          {children}
        </div>
      </section>

      {aside ? (
        <section className="flex flex-col justify-center border-t border-rule bg-paper-raised px-6 py-10 sm:px-10 lg:border-t-0 lg:border-l lg:px-12">
          {aside}
        </section>
      ) : null}
    </main>
  );
}
