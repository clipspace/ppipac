import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  register: vi.fn(),
  setup: vi.fn(),
  login: vi.fn(),
  notice: false,
  instance: {
    setup_complete: true,
    registration_open: true,
    max_users: 0,
    user_count: 1,
    public_url: "https://chat.example.com",
    version: "0.1.0",
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/components/auth/require-auth", () => ({
  GuestOnly: ({ children }: { children: React.ReactNode }) => children,
  LockedOnly: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/components/instance-provider", () => ({
  useInstance: () => ({
    instance: state.instance,
    status: "ready",
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@/components/providers", () => ({
  useAuth: () => ({
    register: state.register,
    setup: state.setup,
    login: state.login,
    status: "signedOut",
    storageMigrationRequired: state.notice,
  }),
  authErrorMessage: (error: unknown) => String(error),
}));

import LoginPage from "@/app/login/page";
import RegisterPage from "@/app/register/page";
import SetupPage from "@/app/setup/page";
import { I18nProvider } from "@/lib/i18n";

function readWeb(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

function renderPage(page: React.ReactElement): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: "en",
      children: page,
    }),
  );
}

beforeEach(() => {
  state.notice = false;
  state.instance = {
    setup_complete: true,
    registration_open: true,
    max_users: 0,
    user_count: 1,
    public_url: "https://chat.example.com",
    version: "0.1.0",
  };
});

describe("encrypted-only auth forms", () => {
  it("renders no plain/unencrypted storage option on register", () => {
    const html = renderPage(createElement(RegisterPage));
    expect(html).toContain("Create an account");
    expect(html).not.toContain('type="radio"');
    expect(html).not.toMatch(/plain|unencrypted|storage-mode/i);
  });

  it("renders no plain/unencrypted storage option on first-run setup", () => {
    state.instance = { ...state.instance, setup_complete: false };
    const html = renderPage(createElement(SetupPage));
    expect(html).toContain("Finish setup");
    expect(html).not.toContain('type="radio"');
    expect(html).not.toMatch(/plain|unencrypted|storage-mode/i);
    expect(html).not.toContain("setup-storage-mode");
  });

  it("shows migration guidance on sign-in when a legacy plain session was refused", () => {
    state.notice = true;
    const html = renderPage(createElement(LoginPage));
    expect(html).toContain("Encrypted storage is required.");
  });

  it("removes the storage-mode fieldset and always sends encrypted vault payloads", () => {
    const register = readWeb("app/register/page.tsx");
    const setup = readWeb("app/setup/page.tsx");
    const providers = readWeb("components/providers.tsx");
    const fieldset = fileURLToPath(
      new URL("../components/auth/storage-mode-fieldset.tsx", import.meta.url),
    );
    expect(() => readFileSync(fieldset, "utf8")).toThrow();
    for (const source of [register, setup]) {
      expect(source).not.toContain("StorageModeFieldset");
      expect(source).not.toContain("storage-mode-fieldset");
      expect(source).not.toMatch(/mode\s*===?\s*["']plain["']/);
    }
    expect(providers).not.toMatch(/storage_mode:\s*["']plain["']/);
    expect(providers).not.toMatch(/mode:\s*["']plain["']/);
    expect(providers).toContain("encryptedAccountFields(created.vault)");
    expect((providers.match(/encryptedAccountFields\(created\.vault\)/g) ?? []).length).toBe(2);
  });
});
