import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FullPaneState, LoadingScreen } from "@/components/loading-screen";

const css = readFileSync(
  fileURLToPath(
    new URL("../components/loading-screen.module.css", import.meta.url),
  ),
  "utf8",
);

describe("LoadingScreen", () => {
  it("renders the centered ppipac mark and a quiet activity cue only", () => {
    const html = renderToStaticMarkup(createElement(LoadingScreen));

    expect(html).toContain("/brand/logo/ppipac-app-icon.svg");
    expect(html).toContain('alt=""');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("h-24 w-24");
    expect(html).toContain("min-h-dvh");
    expect(html).toContain("items-center");
    expect(html).toContain("justify-center");
    expect(html).not.toContain("A control room for conversations");
    expect(html).not.toContain("Opening the desk");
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
  it("defines restrained mark and progress animations", () => {
    expect(css).toContain(".mark");
    expect(css).toContain("@keyframes mark-breathe");
    expect(css).toContain(".progress");
    expect(css).toContain("@keyframes progress-slide");
  });

  it("leaves both indicators static when reduced motion is requested", () => {
    const reduce = css.slice(
      css.indexOf("@media (prefers-reduced-motion: reduce)"),
    );

    expect(reduce).toContain(".mark");
    expect(reduce).toContain(".progress");
    expect(reduce).toContain("animation: none");
    expect(reduce).toContain("transform: none");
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
