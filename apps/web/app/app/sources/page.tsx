"use client";

import Link from "next/link";

import { RequireAuth } from "@/components/auth/require-auth";
import {
  ConnectionsPanel,
  connectionsSummary,
} from "@/components/connections-panel";
import { useConnections } from "@/components/connections-provider";
import { ControlRoom } from "@/components/control-room";
import { ChevronLeftIcon } from "@/components/ui/icons";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export default function SourcesPage() {
  return (
    <RequireAuth>
      <ControlRoom>
        <SourcesBody />
      </ControlRoom>
    </RequireAuth>
  );
}

function SourcesBody() {
  const { accounts, loading } = useConnections();

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-paper">
      <div className="mx-auto w-full max-w-3xl px-5 pt-5 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-8 md:pb-12">
        <header className="mb-6 space-y-2.5 border-b border-rule pb-5">
          <div className="flex items-center gap-1">
            <Link
              href="/app"
              aria-label="Back to conversations"
              title="Back to conversations"
              className={`-ml-2 inline-grid h-11 w-11 shrink-0 place-items-center rounded-xl text-moss transition-colors hover:bg-paper-sunk hover:text-ink ${FOCUS_RING}`}
            >
              <ChevronLeftIcon className="h-5 w-5" aria-hidden="true" />
            </Link>
            <h1 className="yord-section min-w-0 flex-1 truncate">Sources</h1>
          </div>
          <p className="yord-meta" aria-live="polite">
            {loading ? "Reading accounts…" : connectionsSummary(accounts)}
          </p>
          <p className="max-w-prose yord-body text-moss">
            Connect the networks you use. Each account is a separate line: its
            status, credentials, and limits stay visible. WhatsApp is one source
            here, not the whole product.
          </p>
        </header>

        <ConnectionsPanel />
      </div>
    </div>
  );
}
