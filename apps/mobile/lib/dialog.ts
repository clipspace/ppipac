/**
 * State and small rules behind the in-app dialog.
 *
 * Kept out of the component so the behaviour is testable in the node test
 * runner (the component itself needs a renderer). The queue is deliberate:
 * a callback can open another dialog while the first one is still on screen,
 * and the second must wait instead of replacing it.
 */

import { translateCurrent } from "./i18n/locales";

export type DialogAction = {
  label: string;
  onPress?: () => void;
  /** Red action for deletes, sign-out and other irreversible steps. */
  destructive?: boolean;
  /** Quiet action; backdrop and back dismiss the dialog the same way. */
  cancel?: boolean;
};

export type DialogRequest = {
  title: string;
  message?: string;
  /** Rendered in this order, 1–3 actions. Empty means a single OK. */
  actions: DialogAction[];
};

export type DialogState = {
  current: DialogRequest | null;
  queue: DialogRequest[];
};

export const emptyDialogState: DialogState = { current: null, queue: [] };

export type DialogEvent =
  | { type: "show"; dialog: DialogRequest }
  | { type: "dismiss" };

export function dialogReducer(
  state: DialogState,
  event: DialogEvent,
): DialogState {
  switch (event.type) {
    case "show":
      return state.current
        ? { ...state, queue: [...state.queue, event.dialog] }
        : { ...state, current: event.dialog };
    case "dismiss":
      return {
        current: state.queue[0] ?? null,
        queue: state.queue.slice(1),
      };
  }
}

/** A plain `Alert.alert(title, message)` gets one OK button; so does this. */
export function dialogActions(dialog: DialogRequest): DialogAction[] {
  return dialog.actions.length > 0
    ? dialog.actions
    : [{ label: translateCurrent("common.ok"), cancel: true }];
}

export type DialogTone = "cancel" | "danger" | "primary";

/** Destructive wins over cancel so a red delete is never painted quiet. */
export function dialogTone(action: DialogAction): DialogTone {
  if (action.destructive) return "danger";
  if (action.cancel) return "cancel";
  return "primary";
}
