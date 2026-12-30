import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  APPEARANCE_MODES,
  APPEARANCE_SCHEMES,
  DEFAULT_APPEARANCE,
  appearanceAttributes,
} from "./appearance";

function readWeb(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

const css = readWeb("app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function blockBody(source: string, selector: string): string {
  const match = source.match(
    new RegExp(`${escapeRegExp(selector)}\\s*\\{([^}]*)\\}`),
  );
  return match?.[1] ?? "";
}

function declarationIn(body: string, name: string): string {
  const match = body.match(
    new RegExp(`${escapeRegExp(name)}\\s*:\\s*([^;]+);`, "i"),
  );
  return match?.[1]?.trim().toLowerCase() ?? "";
}

function cssVariable(selector: string, name: string): string {
  return declarationIn(blockBody(css, selector), name);
}

function hasClass(source: string, className: string): boolean {
  return new RegExp(`\\.${escapeRegExp(className)}(?![\\w-])`).test(source);
}

function htmlSelector(mode: string, scheme: string): string {
  const attrs = appearanceAttributes(
    mode as (typeof APPEARANCE_MODES)[number],
    scheme as (typeof APPEARANCE_SCHEMES)[number],
  );
  return `html[${Object.entries(attrs)
    .map(([name, value]) => `${name}="${value}"`)
    .join("][")}]`;
}

function listTsxFiles(relativeDir: string): string[] {
  const root = fileURLToPath(new URL(`../${relativeDir}`, import.meta.url));
  const files: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      files.push(...listTsxFiles(`${relativeDir}/${entry.name}`));
    } else if (entry.name.endsWith(".tsx")) {
      files.push(`${relativeDir}/${entry.name}`);
    }
  }
  return files;
}

describe("YORD design-language foundation tokens", () => {
  const darkSelector = htmlSelector("yord", "dark");
  const lightSelector = htmlSelector("yord", "light");

  it("pins the YORD dark surfaces, signal accent and ink contrast", () => {
    expect(cssVariable(darkSelector, "--color-paper")).toBe("#000000");
    expect(cssVariable(darkSelector, "--color-paper-sunk")).toBe("#0b0b0b");
    expect(cssVariable(darkSelector, "--color-paper-raised")).toBe("#100f11");
    expect(cssVariable(darkSelector, "--color-rule")).toBe("#212121");
    expect(cssVariable(darkSelector, "--color-edge")).toBe("#3a383b");
    expect(cssVariable(darkSelector, "--color-ink")).toBe("#ffffff");
    expect(cssVariable(darkSelector, "--color-moss")).toBe("#a4a3a6");
    expect(cssVariable(darkSelector, "--color-signal")).toBe("#ec2555");
    expect(cssVariable(darkSelector, "--color-accent-tint-15")).toBe(
      "#ec255526",
    );
    expect(cssVariable(darkSelector, "--color-bubble-in")).toBe("#100f11");
    expect(cssVariable(darkSelector, "--color-bubble-out")).toBe("#ec2555");
    expect(cssVariable(darkSelector, "--color-bubble-out-ink")).toBe("#000000");
    expect(cssVariable(darkSelector, "--color-accent-ink")).toBe("#000000");
  });

  it("pins the YORD light derivation and signal accent", () => {
    expect(cssVariable(lightSelector, "--color-paper")).toBe("#f5f4f5");
    expect(cssVariable(lightSelector, "--color-paper-sunk")).toBe("#f5f4f5");
    expect(cssVariable(lightSelector, "--color-paper-raised")).toBe("#ffffff");
    expect(cssVariable(lightSelector, "--color-rule")).toBe("#e3e1e2");
    expect(cssVariable(lightSelector, "--color-edge")).toBe("#d6d3d5");
    expect(cssVariable(lightSelector, "--color-ink")).toBe("#161519");
    expect(cssVariable(lightSelector, "--color-moss")).toBe("#6b6669");
    expect(cssVariable(lightSelector, "--color-signal")).toBe("#d4174a");
    expect(cssVariable(lightSelector, "--color-accent-tint-15")).toBe(
      "#d4174a26",
    );
    expect(cssVariable(lightSelector, "--color-bubble-in")).toBe("#ffffff");
    expect(cssVariable(lightSelector, "--color-bubble-out")).toBe("#d4174a");
    expect(cssVariable(lightSelector, "--color-bubble-out-ink")).toBe("#ffffff");
    expect(cssVariable(lightSelector, "--color-accent-ink")).toBe("#ffffff");
  });

  it("keeps the mobile radius ladder and geometry vars", () => {
    const theme = blockBody(css, "@theme");
    expect(declarationIn(theme, "--radius-compact")).toBe("6px");
    expect(declarationIn(theme, "--radius-control")).toBe("12px");
    expect(declarationIn(theme, "--radius-card")).toBe("12px");
    expect(declarationIn(theme, "--radius-sheet")).toBe("16px");
    expect(declarationIn(theme, "--radius-bubble")).toBe("16px");
    expect(declarationIn(theme, "--radius-composer")).toBe("22px");
    expect(declarationIn(theme, "--radius-pill")).toBe("999px");

    const root = blockBody(css, ":root");
    expect(declarationIn(root, "--bubble-radius")).toBe("16px");
    expect(declarationIn(root, "--bubble-tail-radius")).toBe("0px");
    expect(declarationIn(root, "--bubble-max-width")).toBe("79%");
    expect(declarationIn(root, "--touch-target")).toBe("44px");
    expect(declarationIn(root, "--screen-padding")).toBe("20px");
    expect(declarationIn(root, "--dock-height")).toBe("56px");
    expect(declarationIn(root, "--header-height")).toBe("56px");

    const yordGeometry = blockBody(css, 'html[data-appearance="yord"]');
    expect(declarationIn(yordGeometry, "--bubble-radius")).toBe("16px");
    expect(declarationIn(yordGeometry, "--bubble-tail-radius")).toBe("0px");
    expect(declarationIn(yordGeometry, "--row-height")).toBe("72px");
  });

  it("exposes the reusable .yord-* surface, control, row, chat and type utilities", () => {
    const classes = [
      // surfaces
      "yord-screen",
      "yord-panel",
      "yord-card",
      "yord-sheet",
      "yord-sheet-grip",
      "yord-dialog",
      "yord-overlay",
      "yord-divider",
      // controls
      "yord-input",
      "yord-input-underline",
      "yord-pill",
      "yord-chip",
      "yord-chip-active",
      "yord-segmented",
      "yord-segment",
      "yord-segment-active",
      "yord-button",
      "yord-button-md",
      "yord-button-solid",
      "yord-button-signal",
      "yord-button-outline",
      "yord-button-quiet",
      "yord-button-danger",
      "yord-badge",
      // rows and headers
      "yord-header",
      "yord-row",
      "yord-row-list",
      "yord-row-icon",
      "yord-row-copy",
      "yord-row-title",
      "yord-row-subtitle",
      "yord-row-value",
      "yord-row-danger",
      // chat
      "yord-bubble",
      "yord-bubble-in",
      "yord-bubble-out",
      "yord-bubble-meta",
      "yord-composer",
      "yord-composer-field",
      "yord-composer-send",
      // dock, avatar, notices
      "yord-dock",
      "yord-dock-item",
      "yord-avatar",
      "yord-notice",
      "yord-notice-danger",
      "yord-notice-warn",
      "yord-notice-plain",
      // type
      "yord-display",
      "yord-title",
      "yord-section",
      "yord-reading",
      "yord-body",
      "yord-meta",
      "yord-micro",
      "yord-label",
    ];
    for (const className of classes) {
      expect(hasClass(css, className), `.${className}`).toBe(true);
    }

    const dockRule = css.match(/\.yord-dock,\s*\.mobile-dock\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(dockRule).toContain("var(--color-shell)");
    expect(dockRule).toContain("var(--color-shell-line)");
    expect(dockRule).toContain("var(--color-shell-text)");
    expect(css).toMatch(/\.yord-dock-item\.is-active[^{]*\{([^}]*)\}/);
    expect(
      css.match(/\.yord-dock-item\.is-active[^{]*\{([^}]*)\}/)?.[1] ?? "",
    ).toContain("var(--color-accent-tint-15)");
  });

  it("defines safe-area utilities, mobile dock placement and motion guards", () => {
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(cssVariable(":root", `--safe-${side}`)).toContain(
        `env(safe-area-inset-${side}`,
      );
    }
    for (const className of [
      "pt-safe",
      "pb-safe",
      "pl-safe",
      "pr-safe",
      "px-safe",
      "py-safe",
      "mt-safe",
      "mb-safe",
    ]) {
      expect(hasClass(css, className), `.${className}`).toBe(true);
    }
    for (const className of [
      "mobile-dock",
      "mobile-dock-fixed",
      "yord-dock",
      "yord-dock-item",
    ]) {
      expect(hasClass(css, className), `.${className}`).toBe(true);
    }
    expect(css).toMatch(
      /\.mobile-dock-fixed\s*\{[^}]*var\(--safe-bottom\)/,
    );
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (pointer: coarse)");
  });
});

describe("appearance data attributes match theme selectors", () => {
  it("targets every registered mode and scheme from appearanceAttributes()", () => {
    expect(DEFAULT_APPEARANCE).toBe("yord");
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const selector = htmlSelector(mode, scheme);
        expect(css, selector).toContain(selector);
        const body = blockBody(css, selector);
        expect(body, selector).toContain("--color-paper:");
        expect(body, selector).toContain("--color-signal:");
        expect(body, selector).toContain("--color-backdrop:");
      }
    }
  });

  it("boots the document with the default YORD attributes and extras selectors", () => {
    const layout = readWeb("app/layout.tsx");
    expect(layout).toContain(`data-appearance="${DEFAULT_APPEARANCE}"`);
    expect(layout).toContain('data-appearance-scheme="dark"');
    expect(layout).toContain("appearanceBootScript()");
    expect(layout).toContain("viewportFit: \"cover\"");

    for (const attr of [
      "data-avatar-shape",
      "data-emoji-background",
      "data-wallpaper",
    ]) {
      expect(css).toContain(attr);
    }
  });
});

describe("components/ui primitives follow the YORD foundation", () => {
  const uiFiles = [
    "button",
    "confirm",
    "dialog",
    "field",
    "icon-button",
    "switch",
    "toast",
  ];
  const semanticToken =
    /\b(?:bg|text|border|ring|outline|fill)-(?:paper(?:-sunk|-raised)?|ink|moss|rule|edge|signal|danger|wash|spine(?:-ink|-soft|-signal)?|accent(?:-ink|-hover)?|bubble-[a-z-]+|success|warn|fill|chip|shell(?:-line|-text|-strong)?|on-solid|faint)\b/;

  it("avoids hardcoded colour literals in UI primitives", () => {
    for (const name of uiFiles) {
      const source = readWeb(`components/ui/${name}.tsx`);
      expect(source.length, name).toBeGreaterThan(0);
      expect(source, name).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(source, name).not.toMatch(/\bhsla?\(/i);
      expect(source, name).not.toMatch(/\brgba?\((?!\s*0\s*,\s*0\s*,\s*0\s*,)/i);
    }
  });

  it("uses semantic tokens and 44px touch targets in controls", () => {
    const button = readWeb("components/ui/button.tsx");
    expect(button).toMatch(semanticToken);
    expect(button).toMatch(/min-h-11/);
    expect(button).toMatch(/min-h-12/);
    expect(button).toMatch(/rounded-xl/);
    expect(button).toMatch(/focus-visible:ring-signal/);

    const iconButton = readWeb("components/ui/icon-button.tsx");
    expect(iconButton).toMatch(semanticToken);
    expect(iconButton).toMatch(/h-11\s+w-11/);
    expect(iconButton).toMatch(/h-12\s+w-12/);
    expect(iconButton).toMatch(/rounded-xl/);
    expect(iconButton).toMatch(/ring-signal/);

    const field = readWeb("components/ui/field.tsx");
    expect(field).toMatch(/export const inputClass/);
    expect(field).toMatch(semanticToken);
    expect(field).toMatch(/min-h-12/);
    expect(field).toMatch(/rounded-xl/);
    expect(field).toMatch(/border-edge/);
    expect(field).toMatch(/ring-signal/);

    const switchControl = readWeb("components/ui/switch.tsx");
    expect(switchControl).toMatch(semanticToken);
    expect(switchControl).toMatch(/role="switch"/);
    expect(switchControl).toMatch(/aria-checked/);
    expect(switchControl).toMatch(/border-signal/);
    expect(switchControl).toMatch(/bg-signal/);
    expect(switchControl).toMatch(/(?:after:-inset|min-h-11|h-11)/);
  });

  it("uses YORD modal and toast language", () => {
    const dialog = readWeb("components/ui/dialog.tsx");
    expect(dialog).toMatch(semanticToken);
    expect(dialog).toMatch(/role="dialog"/);
    expect(dialog).toMatch(/aria-modal="true"/);
    expect(dialog).toMatch(/h-11\s+w-11/);
    expect(dialog).toMatch(/rounded-t-2xl|rounded-sheet/);
    expect(dialog).toMatch(/safe-area-inset-bottom|pb-safe/);

    const confirm = readWeb("components/ui/confirm.tsx");
    expect(confirm).toMatch(/from "@\/components\/ui\/button"/);
    expect(confirm).toMatch(/from "@\/components\/ui\/dialog"/);

    const toast = readWeb("components/ui/toast.tsx");
    expect(toast).toMatch(semanticToken);
    expect(toast).toMatch(/border-rule/);
    expect(toast).toMatch(/bg-paper-raised/);
    expect(toast).toMatch(/role=/);
    expect(toast).toMatch(/max-md:h-11|min-h-11/);
  });
});

describe("YORD adoption in core web surfaces", () => {
  const coreSurfaces = [
    "app/app/settings/page.tsx",
    "components/auth/auth-shell.tsx",
    "components/chat-list.tsx",
    "components/command-palette.tsx",
    "components/composer.tsx",
    "components/control-room.tsx",
    "components/conversation.tsx",
    "components/details-drawer.tsx",
    "components/loading-screen.tsx",
    "components/message-item.tsx",
    "components/new-chat-dialog.tsx",
    "components/poll-card.tsx",
    "components/settings-hub.tsx",
    "components/shell-dock.tsx",
    "components/status-spine.tsx",
    "components/thread-panel.tsx",
    "components/workspace.tsx",
    "components/whatsapp-panel.tsx",
  ];

  const yordOrToken =
    /(?:\byord-[a-z0-9-]+\b|var\(--(?:color|radius|bubble|poll|shadow|touch|safe|spine)[a-z0-9-]*\)|\b(?:bg|text|border|ring|outline|fill)-(?:paper(?:-sunk|-raised)?|ink|moss|rule|edge|signal|danger|wash|spine(?:-ink|-soft|-signal)?|accent(?:-ink|-hover)?|bubble-[a-z-]+|success|warn|fill|chip|shell(?:-line|-text|-strong)?|on-solid|faint)\b)/;

  it("uses YORD helpers, semantic tokens or design vars in every core surface", () => {
    for (const path of coreSurfaces) {
      const source = readWeb(path);
      expect(source.length, path).toBeGreaterThan(0);
      expect(source, path).toMatch(yordOrToken);
    }
  });

  it("has no residual legacy hardcoded colours in redesigned surfaces", () => {
    const cleanSurfaces = [
      ...coreSurfaces,
      "components/ui/button.tsx",
      "components/ui/confirm.tsx",
      "components/ui/dialog.tsx",
      "components/ui/field.tsx",
      "components/ui/icon-button.tsx",
      "components/ui/switch.tsx",
      "components/ui/toast.tsx",
    ];
    for (const path of cleanSurfaces) {
      const source = readWeb(path);
      expect(source, `${path} raw hex colour`).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(source, `${path} hsl colour`).not.toMatch(/\bhsla?\(/i);
      expect(source, `${path} rgb colour`).not.toMatch(
        /\brgba?\((?!\s*0\s*,\s*0\s*,\s*0\s*,)/i,
      );
    }
  });

  it("tied the audit-flagged overlays and QR frames to semantic tokens", () => {
    const palette = readWeb("components/command-palette.tsx");
    expect(palette).not.toContain("#0a120c");
    expect(palette).toMatch(/bg-overlay|var\(--color-overlay\)/);

    const newChat = readWeb("components/new-chat-dialog.tsx");
    expect(newChat).not.toMatch(/\bhsl\(/i);

    const whatsapp = readWeb("components/whatsapp-panel.tsx");
    expect(whatsapp).toMatch(/bgColor="var\(--color-(?:ink|paper)\)"/);
    expect(whatsapp).toMatch(/fgColor="var\(--color-(?:ink|paper)\)"/);
  });

  it("adopts .yord-* utilities across many web files and core surfaces", () => {
    const files = [
      ...listTsxFiles("components"),
      ...listTsxFiles("app"),
    ];
    const yordClasses = new Set<string>();
    const filesUsingYord = new Set<string>();
    for (const file of files) {
      const source = readWeb(file);
      for (const match of source.matchAll(/\byord-[a-z0-9-]+\b/g)) {
        yordClasses.add(match[0]);
        filesUsingYord.add(file);
      }
    }
    expect(yordClasses.size).toBeGreaterThanOrEqual(10);
    expect(filesUsingYord.size).toBeGreaterThanOrEqual(15);
    const coreUsingYord = coreSurfaces.filter((path) =>
      Array.from(
        readWeb(path).matchAll(/\byord-[a-z0-9-]+\b/g),
      ).some(() => true),
    );
    expect(coreUsingYord.length).toBeGreaterThanOrEqual(4);
  });
});
