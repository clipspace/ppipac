import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DriveBackupCardView } from "@/components/drive-backup-card";
import { DriveMediaPanel } from "@/components/drive-media-panel";
import { DrivePrivacySection } from "@/components/drive-privacy";
import type { DriveMediaProgress } from "@/lib/drive-media";
import type { Locale } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/provider";

const MB = 1024 * 1024;

function render(element: ReactElement, initialLocale: Locale = "cs"): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale, children: element }),
  ).replace(/\u00a0/g, " ");
}

function panel(patch: Partial<DriveMediaProgress> = {}, locale?: Locale) {
  const media: DriveMediaProgress = {
    state: "running",
    reason: null,
    retry_at: null,
    total_files: 3667,
    done_files: 1234,
    pending_files: 2433,
    failed_files: 0,
    total_bytes: 1000 * MB,
    done_bytes: 250 * MB,
    pending_bytes: 420 * MB,
    failed_bytes: 0,
    last_uploaded_at: null,
    ...patch,
  };
  return render(
    createElement(DriveMediaPanel, {
      media,
      disabled: false,
      connectBusy: false,
      onAction: vi.fn(),
      onReconnect: vi.fn(),
    }),
    locale,
  );
}

describe("Drive backup UI", () => {
  it("renders the chat list invitation with both answers", () => {
    const html = render(
      createElement(DriveBackupCardView, {
        busy: false,
        onConnect: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain("Zálohuj si zprávy a soubory na svůj Google Drive");
    expect(html).toContain("Připojit</button>");
    expect(html).toContain("Teď ne</button>");
  });

  it("renders accessible progress with a pause button", () => {
    const html = panel();
    expect(html).toContain("Nahráno 1 234 z 3 667 souborů, zbývá 420 MB");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="25"');
    expect(html).toContain("Pozastavit</button>");
  });

  it("offers reconnecting when access was revoked", () => {
    const html = panel({ state: "blocked", reason: "access_revoked" });
    expect(html).toContain("ppipac už nemá přístup");
    expect(html).toContain("Znovu připojit Google Drive</button>");
    expect(html).not.toContain("Pozastavit");
  });

  it("offers one retry button for failed files", () => {
    const html = panel({ failed_files: 3 });
    expect(html).toContain("Nenahrané soubory: 3");
    expect(html.match(/Zkusit znovu/g)).toHaveLength(1);
    const full = panel({
      state: "blocked",
      reason: "drive_full",
      failed_files: 3,
    });
    expect(full.match(/Zkusit znovu/g)).toHaveLength(1);
  });

  it("renders nothing while file backup is off", () => {
    expect(panel({ state: "off" })).toBe("");
  });

  it("states on the privacy page what is and is not sent", () => {
    const html = render(createElement(DrivePrivacySection), "en");
    expect(html).toContain("your Google account, how many files");
    expect(html).toContain("View-once photos");
  });
});
