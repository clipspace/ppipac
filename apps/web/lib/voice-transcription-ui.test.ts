import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { VoiceTranscriptPanel } from "@/components/media-view";
import type { Locale } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/provider";
import type { TranscriptUiState } from "@/lib/media";

function render(
  state: TranscriptUiState,
  patch: Partial<Parameters<typeof VoiceTranscriptPanel>[0]> = {},
  locale: Locale = "en",
): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: locale,
      children: createElement(VoiceTranscriptPanel, {
        state,
        canRequest: true,
        transcriptOpen: false,
        online: true,
        copyNotice: null,
        onToggleOpen: vi.fn(),
        onTranscribe: vi.fn(),
        onCopy: vi.fn(),
        onShare: vi.fn(),
        ...patch,
      }),
    }),
  );
}

describe("VoiceTranscriptPanel transcript ready states", () => {
  const ready: TranscriptUiState = {
    phase: "ready",
    text: "Hello\nsecond line",
    errorKind: null,
  };

  it("renders a collapsed transcript disclosure with an accessible toggle", () => {
    const html = render(ready);
    expect(html).toContain("Show transcript");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("data-voice-transcript");
    expect(html).not.toContain("Machine-generated transcript");
    expect(html).not.toContain("Copy transcript");
    expect(html).not.toContain("Share transcript");
  });

  it("expands to selectable text with machine label, copy and share controls", () => {
    const html = render(ready, { transcriptOpen: true });
    expect(html).toContain("Hide transcript");
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Transcript"');
    expect(html).toContain("Machine-generated transcript");
    expect(html).toContain("data-voice-transcript");
    expect(html).toContain("Hello\nsecond line");
    expect(html).toContain("Copy transcript");
    expect(html).toContain("Share transcript");
    expect(html).toContain("min-h-11");
    expect(html).toContain("min-w-11");
  });

  it("announces copied and copy-failed feedback politely", () => {
    expect(
      render(ready, { transcriptOpen: true, copyNotice: "copied" }),
    ).toContain("Copied");
    const failed = render(ready, {
      transcriptOpen: true,
      copyNotice: "failed",
    });
    expect(failed).toContain("Could not copy the transcript.");
    expect(failed).toContain('aria-live="polite"');
  });

  it("uses the Czech labels when the locale is Czech", () => {
    const collapsed = render(ready, {}, "cs");
    expect(collapsed).toContain("Zobrazit přepis");
    const expanded = render(ready, { transcriptOpen: true }, "cs");
    expect(expanded).toContain("Skrýt přepis");
    expect(expanded).toContain("Strojově vytvořený přepis");
    expect(expanded).toContain("Kopírovat přepis");
    expect(expanded).toContain("Sdílet přepis");
  });
});

describe("VoiceTranscriptPanel transcribe action states", () => {
  it("shows the idle transcribe button when a server message id exists", () => {
    const html = render({ phase: "idle", text: null, errorKind: null });
    expect(html).toContain("Transcribe");
    expect(html).toContain('aria-label="Transcribe"');
    expect(html).not.toContain('disabled=""');
    expect(html).toContain("min-h-11");
  });

  it("hides the action for local/unsent rows without a server id", () => {
    expect(
      render(
        { phase: "idle", text: null, errorKind: null },
        { canRequest: false },
      ),
    ).toBe("");
  });

  it("disables the idle action offline with tooltip and aria copy", () => {
    const html = render(
      { phase: "idle", text: null, errorKind: null },
      { online: false },
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain(
      "title=\"You&#x27;re offline. Connect to transcribe.\"",
    );
    expect(html).toContain(
      "aria-label=\"You&#x27;re offline. Connect to transcribe.\"",
    );
    expect(html).toContain("You&#x27;re offline. Connect to transcribe.");
  });

  it("renders submitting/polling with a reduced-motion spinner", () => {
    for (const phase of ["submitting", "polling"] as const) {
      const html = render({ phase, text: null, errorKind: null });
      expect(html).toContain("Transcribing…");
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-live="polite"');
      expect(html).toContain("animate-spin");
      expect(html).toContain("motion-reduce:animate-none");
      expect(html).not.toContain("Retry");
    }
  });

  it("renders failure with a retry button and maps vault/offline/busy copy", () => {
    const locked = render({
      phase: "failed",
      text: null,
      errorKind: "locked",
    });
    expect(locked).toContain("The vault is locked. Unlock to transcribe voice notes.");
    expect(locked).toContain("Retry");
    expect(locked).toContain('role="alert"');

    const offline = render(
      { phase: "failed", text: null, errorKind: "offline" },
      { online: false },
    );
    expect(offline).toContain("You&#x27;re offline. Connect to transcribe.");
    expect(offline).toContain('disabled=""');
    expect(offline).toContain(
      "title=\"You&#x27;re offline. Connect to transcribe.\"",
    );

    expect(
      render({ phase: "failed", text: null, errorKind: "busy" }),
    ).toContain("Transcription is busy right now. Try again in a moment.");
    expect(
      render({ phase: "failed", text: null, errorKind: "timeout" }),
    ).toContain("Transcription is taking longer than expected. Try again.");
  });

  it("renders unavailable without a retry action", () => {
    const html = render({
      phase: "unavailable",
      text: null,
      errorKind: "not_audio",
    });
    expect(html).toContain("Only voice notes can be transcribed.");
    expect(html).not.toContain("Retry");
    expect(html).toContain('aria-live="polite"');
  });

  it("renders the Czech transcribe and pending copy", () => {
    expect(
      render({ phase: "idle", text: null, errorKind: null }, {}, "cs"),
    ).toContain("Přepsat");
    expect(
      render({ phase: "polling", text: null, errorKind: null }, {}, "cs"),
    ).toContain("Přepisuji…");
  });
});
