//Co-created by ai DeepSeek V4.1 Flash 1017
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `onboarding.ts` reads and writes one file on the device and keeps a
 * one-process state for a device that cannot write, so the module is
 * re-imported per test (`vi.resetModules`) exactly like a relaunch. The fake
 * document directory is shared through `vi.hoisted`.
 */
const store = vi.hoisted(() => ({
  files: new Map<string, string>(),
  unreadable: false,
  readOnly: false,
}));

vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    readonly name: string;
    constructor(_directory: string, name: string) {
      this.name = name;
    }
    get exists() {
      return store.files.has(this.name);
    }
    textSync() {
      if (store.unreadable) throw new Error(`unreadable ${this.name}`);
      const value = store.files.get(this.name);
      if (value === undefined) throw new Error(`missing ${this.name}`);
      return value;
    }
    writeSync(text: string) {
      if (store.readOnly) throw new Error(`read-only ${this.name}`);
      store.files.set(this.name, text);
    }
    delete() {
      store.files.delete(this.name);
    }
  },
}));

import {
  APPEARANCE_MODES,
  hasStoredAppearanceMode,
  readAppearanceMode,
  writeAppearanceMode,
} from "./appearance";
import { paletteById } from "./palettes";

const ONBOARDING_FILE = "ppipac-onboarded.txt";
const APPEARANCE_FILE = "ppipac-appearance-v2.txt";
const LEGACY_APPEARANCE_FILE = "ppipac-appearance.txt";
const PALETTE_FILE = "ppipac-palette.txt";

/** A fresh module instance, i.e. what the app sees after a relaunch. */
async function onboarding() {
  return import("./onboarding");
}

beforeEach(() => {
  store.files.clear();
  store.unreadable = false;
  store.readOnly = false;
  vi.resetModules();
});

describe("the onboarding-needed predicate", () => {
  it("covers every state × stored-mode combination", async () => {
    const { needsOnboarding } = await onboarding();
    // Never offered, nothing chosen: a fresh install or a new account.
    expect(needsOnboarding({ onboarding: "absent", modeStored: false })).toBe(true);
    // A look was chosen in Settings before this screen existed: do not nag.
    expect(needsOnboarding({ onboarding: "absent", modeStored: true })).toBe(false);
    // Started and not finished: resume, whatever the mode file says.
    expect(needsOnboarding({ onboarding: "open", modeStored: false })).toBe(true);
    expect(needsOnboarding({ onboarding: "open", modeStored: true })).toBe(true);
    // Confirmed or skipped: never again.
    expect(needsOnboarding({ onboarding: "done", modeStored: false })).toBe(false);
    expect(needsOnboarding({ onboarding: "done", modeStored: true })).toBe(false);
  });

  it("asks a fresh device and stops asking after the flag is written", async () => {
    const first = await onboarding();
    expect(first.readOnboardingState()).toBe("absent");
    expect(first.shouldShowOnboarding()).toBe(true);

    first.markOnboarded();
    expect(store.files.get(ONBOARDING_FILE)).toBe("done");
    expect(first.shouldShowOnboarding()).toBe(false);

    // Relaunch: read from the file, not the in-memory state.
    vi.resetModules();
    const second = await onboarding();
    expect(second.readOnboarded()).toBe(true);
    expect(second.shouldShowOnboarding()).toBe(false);
  });

  it("treats a legacy appearance file as an already-stored mode", async () => {
    store.files.set(LEGACY_APPEARANCE_FILE, "ppipac");
    const { shouldShowOnboarding } = await onboarding();
    expect(shouldShowOnboarding()).toBe(false);
    // Reading migrates the legacy default to yord, writes v2 once and removes
    // the legacy file; the gate still sees a stored mode.
    expect(readAppearanceMode()).toBe("yord");
    expect(store.files.get(APPEARANCE_FILE)).toBe("yord");
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);
    expect(hasStoredAppearanceMode()).toBe(true);
  });

  it("keeps the step open after a card tap, so the picker comes back", async () => {
    const first = await onboarding();
    expect(first.shouldShowOnboarding()).toBe(true);

    // Exactly what the screen does: record the tap, then persist the mode.
    first.markOnboardingOpen();
    writeAppearanceMode("whatsapp");
    expect(store.files.get(ONBOARDING_FILE)).toBe("open");

    // The reload is a relaunch: the gate must not mistake the stored mode for
    // "the user finished", or tapping a card would send them to the inbox.
    vi.resetModules();
    const relaunched = await onboarding();
    expect(relaunched.readOnboardingState()).toBe("open");
    expect(relaunched.shouldShowOnboarding()).toBe(true);
    expect(readAppearanceMode()).toBe("whatsapp");

    // Confirming ends it; the applied look stays.
    relaunched.markOnboarded();
    expect(relaunched.shouldShowOnboarding()).toBe(false);
    expect(readAppearanceMode()).toBe("whatsapp");
  });

  it("never writes the mode or the palette just because it was offered", async () => {
    const { shouldShowOnboarding, markOnboarded } = await onboarding();
    expect(shouldShowOnboarding()).toBe(true);
    // Skipping changes nothing about the look; yord is read as the default.
    markOnboarded();
    expect(store.files.has(APPEARANCE_FILE)).toBe(false);
    expect(store.files.has(PALETTE_FILE)).toBe(false);
    expect(readAppearanceMode()).toBe("yord");
    expect(store.files.get(ONBOARDING_FILE)).toBe("done");
  });

  it("reads anything unknown as never offered", async () => {
    store.files.set(ONBOARDING_FILE, "opened?");
    const { readOnboardingState } = await onboarding();
    expect(readOnboardingState()).toBe("absent");
  });

  it("treats an unreadable file as never offered", async () => {
    store.files.set(ONBOARDING_FILE, "done");
    store.unreadable = true;
    const { readOnboarded, shouldShowOnboarding } = await onboarding();
    expect(readOnboarded()).toBe(false);
    expect(shouldShowOnboarding()).toBe(true);
  });

  it("lets the user through even when the flag cannot be written", async () => {
    store.readOnly = true;
    const { markOnboarded, readOnboarded, shouldShowOnboarding } = await onboarding();
    markOnboarded();
    // No file, but the route gate must not bounce back into the picker today.
    expect(store.files.has(ONBOARDING_FILE)).toBe(false);
    expect(readOnboarded()).toBe(true);
    expect(shouldShowOnboarding()).toBe(false);

    // A device that cannot write honestly asks again after a relaunch.
    vi.resetModules();
    const relaunched = await onboarding();
    expect(relaunched.readOnboarded()).toBe(false);
  });
});

describe("re-entering the picker", () => {
  it("does not clear or downgrade the flag", async () => {
    const first = await onboarding();
    first.markOnboarded();
    expect(store.files.get(ONBOARDING_FILE)).toBe("done");

    // What the Settings row does: render the screen again. That only reads.
    const again = await onboarding();
    again.onboardingChoices(paletteById("graphite"));
    expect(again.readOnboarded()).toBe(true);
    expect(store.files.get(ONBOARDING_FILE)).toBe("done");

    // A tap in a replay must not reopen the first-run step on the next launch.
    again.markOnboardingOpen();
    expect(again.readOnboardingState()).toBe("done");

    // Confirming or closing again is idempotent, not a reset.
    again.markOnboarded();
    expect(store.files.get(ONBOARDING_FILE)).toBe("done");
    expect(again.shouldShowOnboarding()).toBe(false);
  });
});

describe("the five cards", () => {
  it("shows YORD first as the default", async () => {
    const { onboardingChoices } = await onboarding();
    const choices = onboardingChoices(paletteById("graphite"));
    expect(choices.map((choice) => choice.id)).toEqual(APPEARANCE_MODES);
    const [first] = choices;
    expect(first?.id).toBe("yord");
    expect(first?.name).toBe("YORD");
    expect(first?.original).toBe(false);
    expect(first?.tag).toBe("Default");
    expect(first?.note).toContain("YORD");
  });

  it("keeps ppipac as the original, named from the active palette", async () => {
    const { onboardingChoices } = await onboarding();
    const choices = onboardingChoices(paletteById("graphite"));
    const original = choices.find((choice) => choice.id === "ppipac");
    expect(original?.original).toBe(true);
    expect(original?.tag).toBe("Original");
    expect(original?.name).toContain("the original");
    // Graphite is the device default: warm black and brass yellow.
    expect(original?.note).toContain("warm black and brass");
    expect(typeof original?.note).toBe("string");
  });

  it("names the palette the user actually has, not a stock colour", async () => {
    const { onboardingChoices } = await onboarding();
    for (const id of ["moss", "clay", "cobalt"] as const) {
      const palette = paletteById(id);
      const original = onboardingChoices(palette).find(
        (choice) => choice.id === "ppipac",
      );
      expect(original?.note).toContain(palette.note.toLowerCase());
    }
  });

  it("leaves the imitation cards exactly as they are", async () => {
    const { onboardingChoices } = await onboarding();
    const choices = onboardingChoices(paletteById("graphite"));
    for (const choice of choices.filter(
      (entry) => entry.id !== "ppipac" && entry.id !== "yord",
    )) {
      expect(choice.original).toBe(false);
      expect(choice.tag).toBe("");
      expect(choice.name.startsWith("ppipac")).toBe(false);
      expect(choice.note.length).toBeGreaterThan(0);
    }
  });
});
