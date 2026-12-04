import type { SourceId } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";

interface SourceBadgeProps {
  source: SourceId;
  className?: string;
}

/** A source is a label, not an icon-only mystery. */
export function SourceBadge({ source, className = "" }: SourceBadgeProps) {
  return (
    <span
      className={`inline-flex items-center border border-rule px-1.5 py-0.5 text-2xs leading-4 font-medium text-moss ${className}`}
      title={`Source: ${SOURCE_LABELS[source]}`}
    >
      {SOURCE_LABELS[source]}
    </span>
  );
}
