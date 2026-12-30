import type { ChatSource } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";

interface SourceBadgeProps {
  source: ChatSource;
  className?: string;
}

const SOURCE_MONOGRAMS: Record<ChatSource, string> = {
  whatsapp: "WA",
  telegram: "TG",
  discord: "DC",
  slack: "SL",
  matrix: "MX",
  instagram: "IG",
  facebook: "FB",
  snapchat: "SC",
  sms: "SMS",
  local: "PP",
};

function sourceTitle(source: ChatSource): string {
  if (source === "local") return "Source: ppipac (server-local)";
  return `Source: ${SOURCE_LABELS[source]}`;
}

/**
 * A source is a label, not an icon-only mystery. In text contexts it stays a
 * quiet YORD micro badge: 11 px moss on a hairline rule with a 6 px radius.
 */
export function SourceBadge({ source, className = "" }: SourceBadgeProps) {
  const local = source === "local";
  const snapchat = source === "snapchat";
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-[6px] border border-rule px-1.5 py-0.5 text-[11px] leading-[15.4px] font-normal text-moss ${className}`}
      style={
        // Snapchat's brand yellow is the one documented presentation-data
        // exception; every other source follows the semantic YORD tokens.
        snapchat
          ? {
              backgroundColor: "#FFFC00",
              borderColor: "#131f1a",
              color: "#131f1a",
              fontWeight: 600,
            }
          : undefined
      }
      data-source={source}
      title={sourceTitle(source)}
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
      {snapchat ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="h-3 w-3 shrink-0"
          fill="currentColor"
        >
          <path d="M8 1.4c-2.6 0-4.2 2.05-4.2 4.55v3.45L2.4 11.4c-.32.44.01 1.05.56 1.05h1.1c.15 1.15.82 1.95 1.72 1.95.66 0 1.18-.35 1.48-.95.3.6.82.95 1.48.95.26 0 .5-.05.72-.16.22.11.46.16.72.16.9 0 1.57-.8 1.72-1.95h1.1c.55 0 .88-.61.56-1.05l-1.4-2V5.95C12.2 3.45 10.6 1.4 8 1.4Zm-1.4 5.1a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Zm2.8 0a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z" />
        </svg>
      ) : null}
      {SOURCE_LABELS[source]}
    </span>
  );
}

/**
 * Inbox avatar corner tag (mobile chat-row sourceTag): 18×18, 6 px radius,
 * 2 px list-colour border, monogram 9/11 Jost 600. The full source name stays
 * available to assistive tech and as the native tooltip.
 */
export function SourceTag({ source, className = "" }: SourceBadgeProps) {
  const label = sourceTitle(source);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-source={source}
      className={`pointer-events-none absolute -right-0.5 -bottom-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-[6px] border-2 border-paper bg-paper-raised px-[3px] text-ink ${className}`}
    >
      <span
        aria-hidden="true"
        className="text-[9px] leading-[11px] font-semibold tracking-[0.2px]"
      >
        {SOURCE_MONOGRAMS[source] ?? "PP"}
      </span>
    </span>
  );
}
