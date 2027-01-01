import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";
import {
  Field,
  inputClass,
  underlineInputClass,
} from "@/components/ui/field";
import { I18nProvider } from "@/lib/i18n";

function readWeb(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

describe("auth mobile parity primitives", () => {
  it("exposes a native signal button alongside the legible ink primary", () => {
    const signal = renderToStaticMarkup(
      createElement(Button, { variant: "signal" }, "Sign in"),
    );
    expect(signal).toContain("bg-signal");
    expect(signal).toContain("text-accent-ink");
    expect(signal).toContain("border-signal");

    const primary = renderToStaticMarkup(
      createElement(Button, { variant: "primary" }, "Continue"),
    );
    expect(primary).toContain("bg-ink");
    expect(primary).toContain("text-paper");
  });

  it("keeps the boxed inputClass for other forms and adds a native underline variant", () => {
    expect(inputClass).toContain("min-h-12");
    expect(inputClass).toContain("rounded-xl");
    expect(inputClass).toContain("bg-paper-raised");

    expect(underlineInputClass).toContain("border-b");
    expect(underlineInputClass).toContain("bg-transparent");
    expect(underlineInputClass).toContain("min-h-12");
    expect(underlineInputClass).not.toContain("bg-paper-raised");
    expect(underlineInputClass).not.toContain("rounded-xl");
  });

  it("renders underline Field label, error and aria wiring", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: "en",
        children: createElement(Field, {
          label: "Username",
          htmlFor: "login-username",
          appearance: "underline",
          error: "Required",
          children: createElement("input", {
            id: "login-username",
            className: underlineInputClass,
          }),
        }),
      }),
    );

    expect(html).toContain('data-field-appearance="underline"');
    expect(html).toContain('for="login-username"');
    expect(html).toContain("Username");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Required");
    expect(html).toContain('aria-describedby="login-username-error"');
    expect(html).toContain('aria-invalid="true"');
  });
});

describe("auth routes and shell use native mobile structure", () => {
  it("login uses underline fields, a signal button and the Change-server link", () => {
    const login = readWeb("app/login/page.tsx");
    expect(login).toContain("underlineInputClass");
    expect(login).toContain('appearance="underline"');
    expect(login).toContain('variant="signal"');
    expect(login).toContain('href="/setup"');
    expect(login).toContain('t("auth.changeServer")');
    expect(login).toContain('href="/register"');
    expect(login).not.toContain("yord-input min-h-12 rounded-card");
  });

  it("unlock skips the letterhead/tagline and uses the same auth shell", () => {
    const unlock = readWeb("app/unlock/page.tsx");
    expect(unlock).toContain('import { AuthShell } from "@/components/auth/auth-shell"');
    expect(unlock).toContain("letterhead={false}");
    expect(unlock).toContain("underlineInputClass");
    expect(unlock).toContain('variant="signal"');
    expect(unlock).not.toContain("UnlockShell");
    expect(unlock).not.toContain("unlockLede");
  });

  it("auth shell keeps footer legal links subtle and hides translation feedback on mobile", () => {
    const shell = readWeb("components/auth/auth-shell.tsx");
    expect(shell).toContain("letterhead = true");
    expect(shell).toContain("max-w-[400px]");
    expect(shell).toContain("gap-[30px]");
    expect(shell).toContain('className="max-md:hidden"');
    expect(shell).toContain("<LegalLinks");
    expect(shell).toContain("serverUrl");
    expect(shell).not.toContain("sm:rounded-card");
  });
});
