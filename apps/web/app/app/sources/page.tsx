"use client";

import Link from "next/link";

import { RequireAuth } from "@/components/auth/require-auth";
import {
  ConnectionsPanel,
  connectionsSummary,
} from "@/components/connections-panel";
import { useConnections } from "@/components/connections-provider";
import { ControlRoom } from "@/components/control-room";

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
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-5 py-8 sm:px-8 sm:py-10">
        <header className="border-b border-rule pb-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Sources</h1>
            <Link
              href="/app"
              className="text-2xs text-moss underline decoration-edge underline-offset-4 hover:text-ink"
            >
              Back to conversations
            </Link>
          </div>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-moss">
            Connect the networks you use. Each account is a separate line: its
            status, credentials, and limits stay visible. WhatsApp is one source
            here, not the whole product.
          </p>
          <p className="mt-2 text-xs text-moss" aria-live="polite">
            {loading ? "Reading accounts…" : connectionsSummary(accounts)}
          </p>
        </header>

        <ConnectionsPanel />
      </div>
    </div>
  );
}
