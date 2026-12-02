"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Chat } from "@ppipac/contracts";

import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { CloseIcon, LockIcon, UnlockIcon } from "@/components/ui/icons";
import {
  chatSource,
  formatFullTimestamp,
  initials,
} from "@/lib/format";

interface DetailsDrawerProps {
  chat: Chat;
  open: boolean;
  onClose: () => void;
  onLock: () => Promise<void>;
  onOpenWhatsApp: () => void;
}

const KIND_LABEL: Record<Chat["kind"], string> = {
  direct: "Direct conversation",
  group: "Group conversation",
  channel: "Channel",
  unknown: "Conversation",
};

export function DetailsDrawer({
  chat,
  open,
  onClose,
  onLock,
  onOpenWhatsApp,
}: DetailsDrawerProps) {
  const { user, locked, storageMode, logout } = useAuth();
  const { bridgeStatus } = useRealtime();
  const router = useRouter();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // A modal confirmation on top of the drawer owns Escape.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      restoreRef.current?.focus();
    };
  }, [open]);

  const bridgeLabel = bridgeStatus?.connected
    ? bridgeStatus.phone_number
      ? `Connected · ${bridgeStatus.phone_number}`
      : "Connected"
    : bridgeStatus?.state === "pairing"
      ? "Pairing"
      : bridgeStatus?.state === "error"
        ? "Bridge error"
        : "Disconnected";

  return (
    <>
      <aside
        id="conversation-details"
        aria-label="Conversation details"
        className="fixed inset-y-0 right-0 z-40 flex w-[min(22rem,100vw)] flex-col overflow-y-auto border-l border-rule bg-paper-raised xl:static xl:z-auto xl:w-auto xl:bg-paper"
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-rule px-4">
          <h2 className="text-sm font-semibold text-ink">Details</h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-10 w-10 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink xl:hidden"
            aria-label="Close details"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-6 px-4 py-5">
          <section>
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="grid h-12 w-12 place-items-center rounded-full border border-rule bg-paper-sunk text-sm font-semibold uppercase text-moss"
              >
                {initials(chat.title)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-md font-semibold text-ink" title={chat.title}>
                  {chat.title}
                </p>
                <p className="text-2xs text-moss">{KIND_LABEL[chat.kind]}</p>
              </div>
            </div>
            <dl className="mt-4 space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-moss">Source</dt>
                <dd className="text-right text-ink">{chatSource(chat)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-moss">Bridge</dt>
                <dd className="max-w-[11rem] truncate text-right text-ink" title={bridgeLabel}>
                  {bridgeLabel}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-moss">Last activity</dt>
                <dd className="text-right text-ink">
                  {chat.last_message_at
                    ? formatFullTimestamp(chat.last_message_at)
                    : "No messages yet"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-moss">Unread</dt>
                <dd className="text-right text-ink">{chat.unread_count}</dd>
              </div>
            </dl>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3 w-full"
              onClick={onOpenWhatsApp}
            >
              Manage WhatsApp connection
            </Button>
          </section>

          <section className="border-t border-rule pt-5">
            <h3 className="text-xs font-semibold text-ink">Vault</h3>
            <p className="mt-1 flex items-center gap-2 text-sm text-ink">
              {locked ? (
                <LockIcon className="h-4 w-4" />
              ) : (
                <UnlockIcon className="h-4 w-4" />
              )}
              {storageMode === "plain"
                ? "Plain storage"
                : locked
                  ? "Encrypted · locked"
                  : "Encrypted · unlocked"}
            </p>
            <p className="mt-1 text-2xs leading-5 text-moss">
              {storageMode === "plain"
                ? "Messages are stored without encryption. Anyone with access to the server files can read them."
                : locked
                  ? "Content is unreadable until you unlock. The server holds no key while locked."
                  : "The server holds the key in memory while unlocked so it can sync messages. It drops the key after the idle timeout or when you lock."}
            </p>
            {!locked && storageMode === "encrypted" ? (
              <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => void onLock()}>
                <LockIcon className="h-4 w-4" />
                Lock now
              </Button>
            ) : null}
          </section>

          <section className="border-t border-rule pt-5">
            <h3 className="text-xs font-semibold text-ink">Applies to this conversation</h3>
            <ul className="mt-2 space-y-1.5 text-2xs leading-5 text-moss">
              <li>Deleting a message keeps an archived copy on your server.</li>
              <li>View-once media is best effort; screenshots cannot be prevented.</li>
              <li>System notices from the bridge are shown inline.</li>
            </ul>
          </section>

          <section className="border-t border-rule pt-5">
            <h3 className="text-xs font-semibold text-danger">Danger zone</h3>
            <p className="mt-1 text-2xs leading-5 text-moss">
              Logging out revokes this session and locks the vault. It does not
              delete messages. Account deletion is not available in this build.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="mt-3 w-full"
              onClick={() => setLogoutOpen(true)}
            >
              Log out
            </Button>
          </section>
        </div>
      </aside>

      <ConfirmDialog
        open={logoutOpen}
        onClose={() => setLogoutOpen(false)}
        title="Log out?"
        description="This revokes the session token on the server and clears it from this tab."
        confirmLabel="Log out"
        tone="danger"
        onConfirm={async () => {
          await logout();
          router.replace("/login");
        }}
      >
        <p className="text-sm leading-6 text-moss">
          Messages stay on the server. The vault locks when the session ends. To
          return, sign in as {user?.username ?? "this account"}, then unlock.
        </p>
      </ConfirmDialog>
    </>
  );
}
