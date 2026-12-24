"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Reminder, ScheduledMessage } from "@ppipac/contracts";

import { ScheduleMenu } from "@/components/schedule-menu";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { ClockIcon } from "@/components/ui/icons";
import { api, isApiError } from "@/lib/api";
import { formatDueTime, relativeDueTime } from "@/lib/scheduling";

interface ScheduledPanelProps {
  open: boolean;
  onClose: () => void;
  onOpenChat?: (chatId: string) => void;
}

type Tab = "scheduled" | "reminders";

const STATUS_COPY: Record<ScheduledMessage["status"], string> = {
  pending: "Pending",
  sending: "Sending",
  blocked_locked: "Will send when unlocked",
  sent: "Sent",
  failed: "Failed",
  canceled: "Canceled",
};

function describe(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

export function ScheduledPanel({ open, onClose, onOpenChat }: ScheduledPanelProps) {
  const [tab, setTab] = useState<Tab>("scheduled");
  const [scheduled, setScheduled] = useState<ScheduledMessage[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextScheduled, nextReminders] = await Promise.all([
        api.listScheduled(),
        api.listReminders(true),
      ]);
      setScheduled(nextScheduled);
      setReminders(nextReminders);
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const pending = useMemo(
    () =>
      scheduled.filter((item) =>
        ["pending", "sending", "blocked_locked", "failed"].includes(item.status),
      ),
    [scheduled],
  );
  const past = useMemo(
    () =>
      scheduled.filter((item) => ["sent", "canceled"].includes(item.status)),
    [scheduled],
  );
  const openReminders = useMemo(
    () => reminders.filter((reminder) => !reminder.done_at),
    [reminders],
  );

  async function replaceItem(next: ScheduledMessage) {
    setScheduled((current) =>
      current.map((item) => (item.id === next.id ? next : item)),
    );
  }

  async function withBusy(id: string, action: () => Promise<void>) {
    setBusyId(id);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setBusyId(null);
    }
  }

  function renderScheduled(item: ScheduledMessage) {
    const canManage =
      item.status === "pending" || item.status === "blocked_locked";
    return (
      <li key={item.id} className="border-b border-outline-variant px-1 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-label-large text-on-surface">
              {item.text ?? "Attachment"}
            </p>
            <p className="mt-0.5 text-label-small text-on-surface-variant">
              {formatDueTime(item.send_at)} · {relativeDueTime(item.send_at)} ·{" "}
              {STATUS_COPY[item.status]}
            </p>
            {item.last_error ? (
              <p className="mt-0.5 text-label-small text-error">{item.last_error}</p>
            ) : null}
          </div>
          <span className="shrink-0 text-label-small text-on-surface-variant">
            {item.status === "blocked_locked" ? "Locked" : ""}
          </span>
        </div>
        {canManage || item.status === "failed" ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {canManage ? (
              <div className="relative">
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={busyId !== null}
                  onClick={() =>
                    setRescheduleId((value) => (value === item.id ? null : item.id))
                  }
                >
                  <ClockIcon className="h-3.5 w-3.5" />
                  Reschedule
                </Button>
                <ScheduleMenu
                  open={rescheduleId === item.id}
                  onClose={() => setRescheduleId(null)}
                  align="left"
                  label="Reschedule send"
                  disabled={busyId !== null}
                  onPick={(at) =>
                    withBusy(item.id, async () => {
                      const next = await api.rescheduleScheduled(
                        item.id,
                        at.toISOString(),
                      );
                      await replaceItem(next);
                    })
                  }
                />
              </div>
            ) : null}
            {canManage ? (
              <Button
                variant="quiet"
                size="sm"
                disabled={busyId !== null}
                onClick={() => {
                  if (
                    !window.confirm(
                      "Cancel this scheduled message? The text will be discarded.",
                    )
                  ) {
                    return;
                  }
                  void withBusy(item.id, async () => {
                    const next = await api.cancelScheduled(item.id);
                    await replaceItem(next);
                  });
                }}
              >
                Cancel
              </Button>
            ) : null}
            {item.status === "failed" ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={busyId !== null}
                onClick={() =>
                  withBusy(item.id, async () => {
                    const next = await api.retryScheduled(item.id);
                    await replaceItem(next);
                  })
                }
              >
                Retry now
              </Button>
            ) : null}
            {item.message_id && onOpenChat ? (
              <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                  onOpenChat(item.chat_id);
                  onClose();
                }}
              >
                Open chat
              </Button>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Later"
      description="Messages queued on the server, plus your reminders. Nothing here is sent while the vault is locked."
      width="md"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-outline-variant pb-2">
        {(["scheduled", "reminders"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            aria-pressed={tab === value}
            className={`m3-state min-h-8 rounded-sm border px-3 text-label-large capitalize max-md:min-h-12 ${
              tab === value
                ? "border-transparent bg-secondary-container text-on-secondary-container"
                : "border-outline bg-surface text-on-surface-variant"
            }`}
          >
            {value === "scheduled" ? "Scheduled" : "Reminders"}
            {value === "scheduled" && pending.length > 0 ? (
              <span className="ml-1 text-label-medium">{pending.length}</span>
            ) : null}
            {value === "reminders" && openReminders.length > 0 ? (
              <span className="ml-1 text-label-medium">{openReminders.length}</span>
            ) : null}
          </button>
        ))}
        <Button
          variant="quiet"
          size="sm"
          className="ml-auto"
          onClick={() => void load()}
          disabled={loading}
        >
          Refresh
        </Button>
      </div>

      {error ? (
        <p role="alert" className="mt-2 rounded-md bg-error-container px-4 py-3 text-body-small text-on-error-container">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="py-6 text-center text-body-small text-on-surface-variant" aria-live="polite">
          Loading…
        </p>
      ) : tab === "scheduled" ? (
        scheduled.length === 0 ? (
          <p className="py-6 text-center text-body-small text-on-surface-variant">
            Nothing scheduled. Use the clock next to Send to queue a message.
          </p>
        ) : (
          <div className="max-h-[60vh] overflow-y-auto">
            <ul aria-label="Scheduled messages">{pending.map(renderScheduled)}</ul>
            {past.length > 0 ? (
              <details className="mt-2">
                <summary className="cursor-pointer py-2 text-title-small text-on-surface-variant">
                  History ({past.length})
                </summary>
                <ul aria-label="Scheduled message history">
                  {past.map(renderScheduled)}
                </ul>
              </details>
            ) : null}
          </div>
        )
      ) : reminders.length === 0 ? (
        <p className="py-6 text-center text-body-small text-on-surface-variant">
          No reminders. Use a message menu to add one.
        </p>
      ) : (
        <ul className="max-h-[60vh] overflow-y-auto" aria-label="Reminders">
          {reminders.map((reminder) => (
            <li key={reminder.id} className="border-b border-outline-variant px-1 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-label-large text-on-surface">
                    {reminder.note ?? "Message reminder"}
                  </p>
                  <p className="mt-0.5 text-label-small text-on-surface-variant">
                    {reminder.done_at
                      ? `Done ${formatDueTime(reminder.done_at)}`
                      : `${formatDueTime(reminder.due_at)} · ${relativeDueTime(reminder.due_at)}${reminder.fired_at ? " · Missed" : ""}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {!reminder.done_at ? (
                    <Button
                      variant="quiet"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() =>
                        withBusy(reminder.id, async () => {
                          const next = await api.updateReminder(reminder.id, {
                            done: true,
                          });
                          setReminders((current) =>
                            current.map((entry) =>
                              entry.id === next.id ? next : entry,
                            ),
                          );
                        })
                      }
                    >
                      Done
                    </Button>
                  ) : (
                    <Button
                      variant="quiet"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() =>
                        withBusy(reminder.id, async () => {
                          const next = await api.updateReminder(reminder.id, {
                            done: false,
                          });
                          setReminders((current) =>
                            current.map((entry) =>
                              entry.id === next.id ? next : entry,
                            ),
                          );
                        })
                      }
                    >
                      Reopen
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    size="sm"
                    disabled={busyId !== null}
                    onClick={() => {
                      if (!window.confirm("Delete this reminder?")) return;
                      void withBusy(reminder.id, async () => {
                        await api.deleteReminder(reminder.id);
                        setReminders((current) =>
                          current.filter((entry) => entry.id !== reminder.id),
                        );
                      });
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
