"use client";

import { ExternalIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";

function hostFromUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return rawUrl.replace(/^https?:\/\//i, "").split("/")[0] ?? rawUrl;
  }
}

function displayFromUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./i, "");
    const path = `${url.pathname === "/" ? "" : url.pathname}${url.search}`;
    return `${host}${path}` || rawUrl;
  } catch {
    return rawUrl.replace(/^https?:\/\//i, "");
  }
}

/**
 * Compact, bubble-aware link preview card built from the URL itself. It stays
 * inside the bubble surface (currentColor mixes) so incoming, outgoing and every
 * appearance mode keep readable contrast without hardcoded colours.
 */
export function LinkPreviewCard({
  url,
  className = "",
}: {
  url: string;
  className?: string;
}) {
  const { t } = useI18n();
  const host = hostFromUrl(url);
  const display = displayFromUrl(url);
  const initial = host.trim().slice(0, 1).toUpperCase() || "•";

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={t("a11y.linkPreviewOpen", { title: host })}
      className={`block w-[236px] max-w-full overflow-hidden rounded-[12px] border border-[color-mix(in_srgb,currentColor_20%,transparent)] bg-[color-mix(in_srgb,currentColor_8%,transparent)] text-inherit no-underline transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper ${className}`}
    >
      <span className="flex items-center gap-2 px-2.5 py-2">
        <span
          aria-hidden="true"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[color-mix(in_srgb,currentColor_12%,transparent)] text-micro font-semibold leading-none"
        >
          {initial}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 text-micro leading-[15.4px] opacity-75">
            <span className="truncate">{host}</span>
            <ExternalIcon className="h-3 w-3 shrink-0" />
          </span>
          <span className="block truncate text-meta font-medium leading-[18px]">
            {display}
          </span>
        </span>
      </span>
    </a>
  );
}
