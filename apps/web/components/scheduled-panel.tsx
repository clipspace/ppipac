"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
} from "react";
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

type ActionTone = "ink" | "moss" | "danger";

const ACTION_TONE: Record<ActionTone, string> = {
  ink: "text-ink hover:text-ink",
  moss: "text-moss hover:text-ink",
  danger: "text-danger hover:text-danger",
};

function describe(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

function RowAction({
  tone = "ink",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: ActionTone }) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-[8px] px-2 text-[15px] leading-[19.5px] font-medium transition-opacity hover:opacity-75 active:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-45 disabled:active:opacity-45 ${ACTION_TONE[tone]} ${className}`}
      {...props}
    />
  );
}

function PanelEmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-start gap-2.5 px-1 py-10">
      <span
        aria-hidden="true"
        className="h-[2px] w-[26px] rounded-[1px] bg-signal"
      />
      <p className="font-display text-[23px] leading-[32px] font-bold tracking-[-0.01em] text-ink">
        {title}
      </p>
      <p className="max-w-[330px] text-[15px] leading-[21.75px] text-moss">
        {body}
      </p>
    </div>
  );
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
      <li key={item.id} className="border-b border-rule py-3 last:border-b-0">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 break-words text-[15px] leading-[21.75px] text-ink">
              {item.text ?? "Attachment"}
            </p>
            <p className="mt-1 text-[13px] leading-[18.2px] text-moss tabular-nums">
              {formatDueTime(item.send_at)} · {relativeDueTime(item.send_at)} ·{" "}
              {STATUS_COPY[item.status]}
            </p>
            {item.last_error ? (
              <p className="mt-1 text-[11px] leading-[15.4px] text-danger">
                {item.last_error}
              </p>
            ) : null}
          </div>
          {item.status === "blocked_locked" ? (
            <span className="yord-chip min-h-6 shrink-0 px-2 text-[11px] leading-[15.4px]">
              Locked
            </span>
          ) : null}
        </div>
        {canManage || item.status === "failed" ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {canManage ? (
              <div className="relative">
                <RowAction
                  tone="moss"
                  disabled={busyId !== null}
                  onClick={() =>
                    setRescheduleId((value) => (value === item.id ? null : item.id))
                  }
                >
                  <ClockIcon className="h-4 w-4" />
                  Reschedule
                </RowAction>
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
              <RowAction
                tone="danger"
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
              </RowAction>
            ) : null}
            {item.status === "failed" ? (
              <RowAction
                tone="ink"
                disabled={busyId !== null}
                onClick={() =>
                  withBusy(item.id, async () => {
                    const next = await api.retryScheduled(item.id);
                    await replaceItem(next);
                  })
                }
              >
                Retry now
              </RowAction>
            ) : null}
            {item.message_id && onOpenChat ? (
              <RowAction
                tone="moss"
                onClick={() => {
                  onOpenChat(item.chat_id);
                  onClose();
                }}
              >
                Open chat
              </RowAction>
            ) : null}
          </div>
        ) : null}
        {busyId === item.id ? (
          <p className="mt-1 text-[11px] leading-[15.4px] text-moss">Updating…</p>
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
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="yord-segmented min-w-0 flex-1 basis-56 border border-rule bg-paper">
            {(["scheduled", "reminders"] as const).map((value) => {
              const active = tab === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTab(value)}
                  aria-pressed={active}
                  className={`yord-segment min-h-11 px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper ${
                    active ? "yord-segment-active" : "text-moss hover:text-ink"
                  }`}
                >
                  {value === "scheduled" ? "Scheduled" : "Reminders"}
                  {value === "scheduled" && pending.length > 0 ? (
                    <span
                      className={`ml-1.5 tabular-nums ${
                        active ? "text-accent-ink" : "text-signal"
                      }`}
                    >
                      {pending.length}
                    </span>
                  ) : null}
                  {value === "reminders" && openReminders.length > 0 ? (
                    <span
                      className={`ml-1.5 tabular-nums ${
                        active ? "text-accent-ink" : "text-signal"
                      }`}
                    >
                      {openReminders.length}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <Button
            variant="quiet"
            size="sm"
            className="shrink-0"
            onClick={() => void load()}
            disabled={loading}
          >
            Refresh
          </Button>
        </div>

        {error ? (
          <p role="alert" className="yord-notice yord-notice-danger">
            {error}
          </p>
        ) : null}

        {loading ? (
          <p className="yord-meta py-6 text-center" aria-live="polite">
            Loading…
          </p>
        ) : tab === "scheduled" ? (
          scheduled.length === 0 ? (
            <PanelEmptyState
              title="Nothing scheduled"
              body="Use the clock next to Send to queue a message."
            />
          ) : (
            <div className="max-h-[60vh] overflow-y-auto pr-1">
              {pending.length > 0 ? (
                <ul aria-label="Scheduled messages">
                  {pending.map(renderScheduled)}
                </ul>
              ) : null}
              {past.length > 0 ? (
                <details className="mt-2">
                  <summary className="yord-label flex min-h-11 cursor-pointer items-center rounded-[8px] py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper">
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
          <PanelEmptyState
            title="No reminders"
            body="Use a message menu to add one."
          />
        ) : (
          <ul
            className="max-h-[60vh] overflow-y-auto pr-1"
            aria-label="Reminders"
          >
            {reminders.map((reminder) => (
              <li
                key={reminder.id}
                className="border-b border-rule py-3 last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="line-clamp-2 break-words text-[15px] leading-[21.75px] text-ink">
                    {reminder.note ?? "Message reminder"}
                  </p>
                  <p className="mt-1 text-[13px] leading-[18.2px] text-moss tabular-nums">
                    {reminder.done_at
                      ? `Done ${formatDueTime(reminder.done_at)}`
                      : `${formatDueTime(reminder.due_at)} · ${relativeDueTime(reminder.due_at)}${reminder.fired_at ? " · Missed" : ""}`}
                  </p>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {!reminder.done_at ? (
                    <RowAction
                      tone="ink"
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
                    </RowAction>
                  ) : (
                    <RowAction
                      tone="ink"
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
                    </RowAction>
                  )}
                  <RowAction
                    tone="danger"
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
                  </RowAction>
                </div>
                {busyId === reminder.id ? (
                  <p className="mt-1 text-[11px] leading-[15.4px] text-moss">
                    Updating…
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
