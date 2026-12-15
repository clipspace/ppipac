import { describe, expect, it } from "vitest";

import {
  dialogActions,
  dialogReducer,
  dialogTone,
  emptyDialogState,
  type DialogRequest,
} from "./dialog";

const confirm: DialogRequest = {
  title: "Delete chat?",
  message: "This cannot be undone.",
  actions: [
    { label: "Cancel", cancel: true },
    { label: "Delete", destructive: true, onPress: () => {} },
  ],
};

describe("dialog reducer", () => {
  it("shows the first request immediately", () => {
    const state = dialogReducer(emptyDialogState, { type: "show", dialog: confirm });
    expect(state.current).toBe(confirm);
    expect(state.queue).toEqual([]);
  });

  it("queues a request that arrives while one is open", () => {
    const first = dialogReducer(emptyDialogState, { type: "show", dialog: confirm });
    const info: DialogRequest = { title: "Up to date", actions: [] };
    const second = dialogReducer(first, { type: "show", dialog: info });
    expect(second.current).toBe(confirm);
    expect(second.queue).toEqual([info]);
  });

  it("dismiss promotes the next queued request", () => {
    const info: DialogRequest = { title: "Up to date", actions: [] };
    let state = dialogReducer(emptyDialogState, { type: "show", dialog: confirm });
    state = dialogReducer(state, { type: "show", dialog: info });
    state = dialogReducer(state, { type: "dismiss" });
    expect(state.current).toBe(info);
    expect(state.queue).toEqual([]);
    state = dialogReducer(state, { type: "dismiss" });
    expect(state.current).toBeNull();
  });

  it("dismiss on an empty dialog is a no-op", () => {
    expect(dialogReducer(emptyDialogState, { type: "dismiss" })).toEqual(
      emptyDialogState,
    );
  });
});

describe("dialog actions", () => {
  it("keeps the given order and flags", () => {
    expect(dialogActions(confirm)).toEqual(confirm.actions);
  });

  it("falls back to a single OK when no actions are given", () => {
    const actions = dialogActions({ title: "Saved", actions: [] });
    expect(actions).toHaveLength(1);
    expect(actions[0]?.label).toBe("OK");
    expect(actions[0]?.cancel).toBe(true);
  });

  it("paints destructive over cancel, cancel over primary", () => {
    expect(dialogTone({ label: "Delete", destructive: true })).toBe("danger");
    expect(dialogTone({ label: "Keep", cancel: true })).toBe("cancel");
    expect(dialogTone({ label: "Restart" })).toBe("primary");
    expect(
      dialogTone({ label: "Both", destructive: true, cancel: true }),
    ).toBe("danger");
  });
});
