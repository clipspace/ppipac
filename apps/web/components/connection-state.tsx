import type { AccountStatus } from "@/lib/beta";
import { accountStatusLabel } from "@/lib/account-form";

type NodeState = "on" | "off" | "partial" | "error";

function nodeFor(status: AccountStatus): NodeState {
  switch (status) {
    case "connected":
      return "on";
    case "connecting":
      return "partial";
    case "error":
      return "error";
    case "disconnected":
      return "off";
  }
}

/** Squares and crosses, matching the status spine. Never colour alone. */
export function ConnectionGlyph({ status }: { status: AccountStatus }) {
  const node = nodeFor(status);
  return (
    <svg
      viewBox="0 0 12 12"
      className={`h-3 w-3 ${
        node === "error" ? "text-error" : "text-current"
      }`}
      aria-hidden="true"
      focusable="false"
    >
      {node === "on" ? (
        <rect x="1" y="1" width="10" height="10" fill="currentColor" />
      ) : null}
      {node === "off" ? (
        <rect
          x="1.5"
          y="1.5"
          width="9"
          height="9"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
        />
      ) : null}
      {node === "partial" ? (
        <>
          <rect
            x="1.5"
            y="1.5"
            width="9"
            height="9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
          />
          <path d="M2 2h4v8H2z" fill="currentColor" />
        </>
      ) : null}
      {node === "error" ? (
        <path
          d="m1.5 1.5 9 9m0-9-9 9"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
        />
      ) : null}
    </svg>
  );
}

export function ConnectionState({
  status,
  mock = false,
  className = "",
}: {
  status: AccountStatus;
  mock?: boolean;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-label-small text-on-surface-variant ${className}`}>
      <ConnectionGlyph status={status} />
      <span>{accountStatusLabel(status)}</span>
      {mock ? (
        <span className="rounded-sm border border-outline-variant px-2 py-0.5 text-label-small text-on-surface-variant">
          Mock
        </span>
      ) : null}
    </span>
  );
}
