import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FullPaneState, LoadingScreen, PpipacMark } from "@/components/loading-screen";

const css = readFileSync(
  fileURLToPath(
    new URL("../components/loading-screen.module.css", import.meta.url),
  ),
  "utf8",
);

describe("LoadingScreen", () => {
  it("renders the native spectacles mark only — no app-icon tile and no progress bar", () => {
    const html = renderToStaticMarkup(createElement(LoadingScreen));

    expect(html).not.toContain("/brand/logo/ppipac-app-icon.svg");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("progress");
    expect(html).toContain("viewBox=\"40 320 944 384\"");
    expect(html).toContain("cx=\"304.9\"");
    expect(html).toContain("cx=\"719.1\"");
    expect(html).toContain("M420.4 415 Q512 385.6 603.6 415");
    expect(html).toContain("aria-hidden=\"true\"");
    expect(html).toContain("min-h-dvh");
    expect(html).toContain("items-center");
    expect(html).toContain("justify-center");
    expect(html).toContain("text-signal");
    expect(html).not.toContain("A control room for conversations");
    expect(html).not.toContain("Opening the desk");
  });

  it("keeps an accessible PpipacMark helper for the same stroke geometry", () => {
    const html = renderToStaticMarkup(createElement(PpipacMark));

    expect(html).toContain("stroke=\"currentColor\"");
    expect(html).toContain("stroke-width=\"50.1\"");
    expect(html).toContain("stroke-width=\"45.8\"");
    expect(html).toContain("focusable=\"false\"");
  });

  it("announces loading through role=status and a visually hidden label", () => {
    const html = renderToStaticMarkup(createElement(LoadingScreen));

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('<span class="sr-only">Loading ppipac…</span>');
  });

  it("keeps a custom localized label visually hidden", () => {
    const html = renderToStaticMarkup(
      createElement(LoadingScreen, { label: "Kontrola serveru…" }),
    );

    expect(html).toContain('<span class="sr-only">Kontrola serveru…</span>');
    expect(html).not.toContain("Loading ppipac…");
  });
});

describe("LoadingScreen motion", () => {
  it("matches the native 1.4s spectacles breathing without a progress bar", () => {
    expect(css).toContain(".mark");
    expect(css).toContain("@keyframes mark-breathe");
    expect(css).toContain("1.4s");
    expect(css).toContain("opacity: 0.62");
    expect(css).toContain("scale(0.96)");
    expect(css).toContain("clamp(96px, 30vmin, 144px)");
    expect(css).not.toContain(".progress");
    expect(css).not.toContain("@keyframes progress-slide");
  });

  it("leaves the mark static when reduced motion is requested", () => {
    const reduce = css.slice(
      css.indexOf("@media (prefers-reduced-motion: reduce)"),
    );

    expect(reduce).toContain(".mark");
    expect(reduce).toContain("animation: none");
    expect(reduce).toContain("transform: none");
    expect(reduce).toContain("opacity: 1");
  });
});

describe("FullPaneState", () => {
  it("still renders non-loading empty and error panes with an action", () => {
    const html = renderToStaticMarkup(
      createElement(FullPaneState, {
        title: "Offline",
        body: "No connection.",
        action: createElement("button", null, "Retry"),
      }),
    );

    expect(html).toContain("Offline");
    expect(html).toContain("No connection.");
    expect(html).toContain("Retry");
  });
});
