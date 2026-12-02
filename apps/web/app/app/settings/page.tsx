"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { RequireAuth } from "@/components/auth/require-auth";
import { ControlRoom, useControlRoom } from "@/components/control-room";
import { InstanceSettings } from "@/components/instance-settings";
import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { LockIcon } from "@/components/ui/icons";
import { formatFullTimestamp } from "@/lib/format";

export default function SettingsPage() {
  return (
    <RequireAuth>
      <ControlRoom>
        <SettingsBody />
      </ControlRoom>
    </RequireAuth>
  );
}

function SettingsBody() {
  const { user, storageMode, locked, lock, logout } = useAuth();
  const { bridgeStatus } = useRealtime();
  const { openWhatsApp } = useControlRoom();
  const router = useRouter();
  const [logoutOpen, setLogoutOpen] = useState(false);

  const bridgeLabel = bridgeStatus?.connected
    ? "Connected"
    : bridgeStatus?.state === "pairing"
      ? "Pairing"
      : bridgeStatus?.state === "error"
        ? "Bridge error"
        : "Disconnected";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-10">
        <header className="border-b border-rule pb-5">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Settings</h1>
          <p className="mt-1 text-sm leading-6 text-moss">
            Account, storage, and the control room state. These settings apply to
            this server, not to a cloud service.
          </p>
        </header>

        <div className="divide-y divide-rule">
          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">Account</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-moss">Username</dt>
                <dd className="font-medium text-ink">{user?.username ?? "—"}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-moss">Storage mode</dt>
                <dd className="text-ink">
                  {storageMode === "plain" ? "Plain, unencrypted" : "Encrypted at rest"}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-moss">Account created</dt>
                <dd className="text-ink">
                  {user ? formatFullTimestamp(user.created_at) : "—"}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-3">
                <dt className="text-moss">Account id</dt>
                <dd className="max-w-full break-all text-right text-2xs text-moss">
                  {user?.id ?? "—"}
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-xs leading-5 text-moss">
              The session token lives in this tab&apos;s sessionStorage. Closing
              the tab forgets it. The vault key is never persisted by the web
              client.
            </p>
          </section>

          <InstanceSettings />

          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">Storage and encryption</h2>
            {storageMode === "encrypted" ? (
              <div className="mt-3 space-y-3 text-sm leading-6 text-moss">
                <p>
                  Messages and media are encrypted at rest with a key derived
                  from your vault PIN. The server holds the key in memory while
                  the vault is unlocked so it can sync with WhatsApp, and drops
                  it after the idle timeout or when you lock.
                </p>
                <p>
                  This is encryption at rest. While unlocked, the server can
                  read message content to sync it. A system that kept the
                  server locked out would need a different key design.
                </p>
                <p>
                  Anyone who steals the vault can guess a weak PIN offline. A
                  longer PIN or a few unrelated words is safer.
                </p>
                <p className="border-l-2 border-signal pl-3 text-ink">
                  There is no PIN recovery. Losing the PIN loses the encrypted
                  content.
                </p>
              </div>
            ) : (
              <div className="mt-3 border-l-2 border-signal pl-3 text-sm leading-6 text-ink">
                <p className="font-medium">This account stores messages without encryption.</p>
                <p className="mt-1 text-moss">
                  Anyone who can read the server files or backups can read your
                  messages and media. This was an explicit choice at
                  registration; it is not a fallback.
                </p>
              </div>
            )}
          </section>

          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">Vault and lock behavior</h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              {storageMode === "encrypted"
                ? locked
                  ? "The vault is locked. Read and send remain unavailable until you unlock with the PIN."
                  : "The vault is unlocked. Locking drops the server's key immediately; pending content becomes unreadable until the next unlock."
                : "Plain-mode accounts are always unlocked. There is no vault key to drop."}
            </p>
            {storageMode === "encrypted" && !locked ? (
              <Button
                variant="secondary"
                className="mt-3"
                onClick={async () => {
                  await lock();
                  router.push("/unlock");
                }}
              >
                <LockIcon className="h-4 w-4" />
                Lock now
              </Button>
            ) : null}
            <p className="mt-3 text-xs leading-5 text-moss">
              The server auto-locks after its configured idle timeout. The web
              client has no separate idle timer; it follows the server&apos;s
              lock state over the event stream and on the next request.
            </p>
          </section>

          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">WhatsApp bridge</h2>
            <p className="mt-2 text-sm text-moss">
              Status: <span className="text-ink">{bridgeLabel}</span>
              {bridgeStatus?.phone_number ? ` · ${bridgeStatus.phone_number}` : ""}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              Pairing is available from the status spine at any time. The bridge
              is a linked WhatsApp device, not a separate account.
            </p>
            <Button variant="secondary" className="mt-3" onClick={openWhatsApp}>
              Manage WhatsApp connection
            </Button>
          </section>

          <section className="py-6">
            <h2 className="text-md font-semibold text-danger">Danger zone</h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              Logging out revokes the session token and locks the vault. Messages
              stay on the server. Account deletion is not available in this
              build, and this page will not pretend otherwise.
            </p>
            <Button
              variant="danger"
              className="mt-3"
              onClick={() => setLogoutOpen(true)}
            >
              Log out
            </Button>
          </section>
        </div>
      </div>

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
          Messages stay on the server and the vault locks. To return, sign in
          with your account password, then unlock with your PIN. Deleting the
          account itself is not offered here.
        </p>
      </ConfirmDialog>
    </div>
  );
}
