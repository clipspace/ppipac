import type { ChatSource } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";

interface SourceBadgeProps {
  source: ChatSource;
  className?: string;
}

/** A source is a label, not an icon-only mystery. */
export function SourceBadge({ source, className = "" }: SourceBadgeProps) {
  const local = source === "local";
  return (
    <span
      className={`inline-flex min-h-6 items-center gap-1 rounded-sm border border-outline px-2 py-0.5 text-label-medium text-on-surface-variant ${className}`}
      title={
        local
          ? "Source: ppipac (server-local)"
          : `Source: ${SOURCE_LABELS[source]}`
      }
    >
      {local ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 8"
          className="h-2 w-4 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
        >
          <circle cx="4" cy="4" r="2.6" />
          <circle cx="12" cy="4" r="2.6" />
          <path d="M6.6 4h2.8" />
        </svg>
      ) : null}
      {SOURCE_LABELS[source]}
    </span>
  );
}
