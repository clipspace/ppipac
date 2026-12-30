import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  settle: vi.fn(),
  startRestore: vi.fn(),
  pushToast: vi.fn(),
  status: vi.fn(),
  action: vi.fn(),
}));

vi.mock("@/components/providers", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "alice" },
    status: "unlocked",
    storageMode: "encrypted",
    restorePending: false,
    startRestore: state.startRestore,
    settleWithRestore: state.settle,
    dataEpoch: 0,
  }),
}));

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ pushToast: state.pushToast }),
}));

vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("@/lib/api", () => ({
  api: {
    driveRestoreStatus: state.status,
    driveRestoreAction: state.action,
  },
}));

import {
  DriveRestoreProvider,
  useDriveRestore,
} from "@/components/drive-restore-provider";
import type { RestoreStatus } from "@/lib/drive-restore";

function restore(patch: Partial<RestoreStatus> = {}): RestoreStatus {
  return {
    id: "r1",
    active: true,
    state: "running",
    phase: "files",
    reason: null,
    retry_at: null,
    backup_id: "b1",
    backup_created_at: null,
    messages_restored_at: null,
    finished_at: null,
    download: { done_bytes: 0, total_bytes: 0 },
    chats: 0,
    messages: 0,
    files: {
      total: 0,
      done: 0,
      pending: 0,
      failed: 0,
      missing: 0,
      damaged: 0,
      total_bytes: 0,
      done_bytes: 0,
      never_backed_up: 0,
    },
    previous_copy_until: null,
    ...patch,
  };
}

function capture() {
  let captured: ReturnType<typeof useDriveRestore> | undefined;
  function Probe() {
    captured = useDriveRestore();
    return null;
  }
  renderToStaticMarkup(
    createElement(DriveRestoreProvider, { children: createElement(Probe) }),
  );
  if (!captured) throw new Error("DriveRestoreProvider did not render");
  return captured;
}

beforeEach(() => {
  state.settle.mockReset();
  state.settle.mockReturnValue(false);
  state.startRestore.mockReset();
  state.pushToast.mockReset();
  state.status.mockReset();
  state.action.mockReset();
});

describe("DriveRestoreProvider", () => {
  it("requires a provider around useDriveRestore", () => {
    function Outside() {
      useDriveRestore();
      return null;
    }
    expect(() => renderToStaticMarkup(createElement(Outside))).toThrow(
      "inside DriveRestoreProvider",
    );
  });

  it("settles status replies and announces a restored vault once", async () => {
    const next = restore({ messages_restored_at: "2026-12-29T10:01:00Z" });
    state.status.mockResolvedValue(next);
    state.settle.mockReturnValue(true);
    const flow = capture();

    await flow.refresh();

    expect(state.status).toHaveBeenCalledTimes(1);
    expect(state.settle).toHaveBeenCalledWith(next);
    expect(state.pushToast).toHaveBeenCalledWith({
      message: "settings.backupDrive.restore.ready",
      tone: "success",
    });
  });

  it("keeps polling possible after a refused action", async () => {
    const refused = Object.assign(new Error("refused"), { status: 409 });
    state.action.mockRejectedValueOnce(refused);
    state.action.mockResolvedValue(restore({ active: false, state: "cancelled" }));
    state.status.mockResolvedValue(restore());
    const flow = capture();

    await expect(flow.act("cancel")).rejects.toBe(refused);
    await expect(flow.act("retry")).resolves.toBeUndefined();
    await expect(flow.refresh()).resolves.toBeUndefined();
    expect(state.action.mock.calls.map(([action]) => action)).toEqual([
      "cancel",
      "retry",
    ]);
    expect(state.status).toHaveBeenCalledTimes(1);
  });

  it("forwards the previous restore id when starting one", async () => {
    state.startRestore.mockResolvedValue(restore());
    state.settle.mockReturnValue(false);
    const flow = capture();
    const key = {
      dek: new Uint8Array(32),
      vault: {},
    } as never;

    await flow.start({ backupId: "b1", key, replaceExisting: true });

    expect(state.startRestore).toHaveBeenCalledWith({
      backupId: "b1",
      key,
      replaceExisting: true,
      previousId: null,
    });
  });

  it("returns an idempotent watch cleanup", () => {
    const flow = capture();
    const stop = flow.watch();
    expect(() => {
      stop();
      stop();
    }).not.toThrow();
  });
});
