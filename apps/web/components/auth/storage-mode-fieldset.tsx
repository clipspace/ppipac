"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import type { StorageMode } from "@ppipac/contracts";

import { useI18n } from "@/lib/i18n";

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
  const { t } = useI18n();

  return (
    <div className="border-t border-rule pt-5">
      <p className="text-sm leading-6 text-ink">{t("auth.storageQuestion")}</p>
      <p className="mt-1 text-xs leading-5 text-moss">
        {t("auth.storageExplain")}
      </p>

      <fieldset className="mt-4">
        <legend className="text-xs font-semibold text-ink">
          {t("auth.storageHeading")}
        </legend>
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
                {t("auth.storageEncryptedAtRest")}
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-moss">
                {t("auth.storageEncryptedHint")}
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
                {t("auth.storagePlainOption")}
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-moss">
                {t("auth.storagePlainHint")}
              </span>
            </span>
          </label>
        </div>
      </fieldset>
    </div>
  );
}
