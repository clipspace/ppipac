import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DriveOffloadSection,
  DriveUnlinkedFiles,
} from "@/components/drive-offload-section";
import { MediaProblem } from "@/components/media-view";
import { api, configureApi, setApiToken } from "@/lib/api";
import type { DriveOffload } from "@/lib/drive-media";
import { onlyOnDrive } from "@/lib/drive-offload";
import { I18nProvider } from "@/lib/i18n/provider";

function render(element: ReactElement): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale: "cs", children: element }),
  ).replace(/\u00a0/g, " ");
}

const OFFLOAD: DriveOffload = {
  enabled: true,
  older_than_days: 30,
  state: "idle",
  reason: null,
  files: 120,
  bytes: 5 * 1024 * 1024,
  lost_files: 0,
  lost_bytes: 0,
  fetch_back: null,
};

function section(patch: Partial<DriveOffload> = {}): string {
  return render(
    createElement(DriveOffloadSection, {
      offload: { ...OFFLOAD, ...patch },
      disabled: false,
      connectBusy: false,
      onToggle: vi.fn(),
      onFetchBack: vi.fn(),
      onStop: vi.fn(),
      onReconnect: vi.fn(),
      onResume: vi.fn(),
      onGiveUp: vi.fn(),
    }),
  );
}

function answer(body: unknown, status = 200) {
  setApiToken("token");
  const fetchMock = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  configureApi({ getToken: () => null, onUnauthorized: null, onLocked: null });
  setApiToken(null);
  vi.unstubAllGlobals();
});

describe("files only on Drive", () => {
  it("shows how much space is freed", () => {
    const html = section();
    expect(html).toContain("Starší soubory nechat jen na Drive");
    expect(html).toContain("Soubory jen na Drive: 120");
    expect(html).toContain("5 MB");
    expect(html).not.toContain("Stáhnout zpátky");
  });

  it("offers the files back once it is off", () => {
    expect(section({ enabled: false, state: "off" })).toContain(
      "Stáhnout zpátky</button>",
    );
  });

  it("explains a failed test and lets the user go on", () => {
    const html = section({ state: "stopped", reason: "sample_failed" });
    expect(html).toContain("nic dalšího nemaže");
    expect(html).toContain("Zkusit znovu</button>");
  });

  it("shows the way back with its end", () => {
    const html = section({
      enabled: false,
      state: "off",
      fetch_back: {
        then: "disconnect",
        remove_files: false,
        state: "running",
        reason: null,
        retry_at: null,
        done_files: 3,
        total_files: 10,
        done_bytes: 25,
        total_bytes: 100,
        needed_bytes: 75,
        free_bytes: 1000,
      },
    });
    expect(html).toContain('aria-valuenow="25"');
    expect(html).toContain("Google Drive se odpojí");
    expect(html).toContain("Zastavit</button>");
  });

  it("names files that wait for the account and those that are gone", () => {
    const html = render(
      createElement(DriveUnlinkedFiles, {
        offload: { ...OFFLOAD, lost_files: 2, lost_bytes: 2048 },
      }),
    );
    expect(html).toContain("stejný účet Google");
    expect(html).toContain("už na Drive nejsou: 2");
  });

  it("never leaves a failed file without another try", () => {
    const html = render(
      createElement(MediaProblem, {
        text: "Důvod",
        busy: false,
        onRetry: vi.fn(),
      }),
    );
    expect(html).toContain("Důvod");
    expect(html).toContain("Zkusit znovu</button>");
    expect(html).not.toContain("<img");
  });
});

describe("offload requests", () => {
  it("reads the counts of a refused disconnect", async () => {
    answer(
      {
        error: {
          code: "files_only_on_drive",
          message: "",
          details: { files: 10, bytes: 456, lost_files: 0 },
        },
      },
      409,
    );
    const cause = await api
      .driveBackupDisconnect(true)
      .catch((error: unknown) => error);
    expect(onlyOnDrive(cause, undefined)).toEqual({
      files: 10,
      bytes: 456,
      lost: false,
    });
  });

  it("gives files up only when told to", async () => {
    const fetchMock = answer({ configured: true });
    const sent = (index: number) =>
      JSON.parse(String(fetchMock.mock.calls[index]?.[1]?.body));
    await api.driveBackupDisconnect(false);
    await api.driveBackupDisconnect(true, true);
    await api.driveFetchBack({ disconnect: true, removeFiles: true });
    expect(sent(0)).toEqual({ remove_files: false });
    expect(sent(1)).toEqual({ remove_files: true, discard_offloaded: true });
    expect(sent(2)).toEqual({ disconnect: true, remove_files: true });
    expect(fetchMock.mock.calls[2]?.[0]).toContain("/offload/fetch-back");
  });
});
