"use client";

import type { StorageMode } from "@ppipac/contracts";

interface StorageModeFieldsetProps {
  mode: StorageMode;
  onChange: (mode: StorageMode) => void;
  /** Radio group name; keep unique when two forms could render at once. */
  name?: string;
}

/**
 * The storage explanation and the two choices, shared by registration and
 * first-run setup so the honest copy cannot drift.
 */
export function StorageModeFieldset({
  mode,
  onChange,
  name = "storage-mode",
}: StorageModeFieldsetProps) {
  return (
    <div className="border-t border-rule pt-5">
      <p className="text-sm leading-6 text-ink">
        Choose how this server stores messages.
      </p>
      <p className="mt-1 text-xs leading-5 text-moss">
        Encrypted mode encrypts content at rest. While the vault is unlocked,
        the server can read messages to sync them with WhatsApp. Plain mode does
        not encrypt stored content at all.
      </p>

      <fieldset className="mt-4">
        <legend className="text-xs font-semibold text-ink">Storage</legend>
        <div className="mt-2 space-y-2">
          <label
            className={`flex cursor-pointer items-start gap-3 border px-3 py-3 transition-colors ${
              mode === "encrypted"
                ? "border-ink bg-paper"
                : "border-rule hover:bg-paper"
            }`}
          >
            <input
              type="radio"
              name={name}
              value="encrypted"
              checked={mode === "encrypted"}
              onChange={() => onChange("encrypted")}
              className="mt-1 h-4 w-4 accent-ink"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">
                Encrypted at rest
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-moss">
                A PIN you choose derives the key on this device. There is no
                recovery if you lose it. The server holds the key in memory
                while unlocked.
              </span>
            </span>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-3 border px-3 py-3 transition-colors ${
              mode === "plain"
                ? "border-ink bg-paper"
                : "border-rule hover:bg-paper"
            }`}
          >
            <input
              type="radio"
              name={name}
              value="plain"
              checked={mode === "plain"}
              onChange={() => onChange("plain")}
              className="mt-1 h-4 w-4 accent-ink"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">
                Plain, unencrypted
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-moss">
                Anyone who can read the server files can read your messages. No
                PIN is needed, and there is no vault to lock.
              </span>
            </span>
          </label>
        </div>
      </fieldset>
    </div>
  );
}
