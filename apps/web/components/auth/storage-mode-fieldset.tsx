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

  const options: Array<{
    value: StorageMode;
    label: string;
    hint: string;
  }> = [
    {
      value: "encrypted",
      label: t("auth.storageEncryptedAtRest"),
      hint: t("auth.storageEncryptedHint"),
    },
    {
      value: "plain",
      label: t("auth.storagePlainOption"),
      hint: t("auth.storagePlainHint"),
    },
  ];

  return (
    <div className="border-t border-rule pt-5">
      <p className="yord-body text-ink">{t("auth.storageQuestion")}</p>
      <p className="mt-1 yord-meta text-moss">{t("auth.storageExplain")}</p>

      <fieldset className="mt-4">
        <legend className="yord-label mb-2">{t("auth.storageHeading")}</legend>
        <div className="flex flex-col gap-2">
          {options.map((option) => {
            const selected = mode === option.value;
            return (
              <label
                key={option.value}
                className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-card border px-3.5 py-3 transition-colors duration-[var(--motion-press)] focus-within:ring-2 focus-within:ring-signal focus-within:ring-offset-2 focus-within:ring-offset-paper active:scale-[0.99] ${
                  selected
                    ? "border-signal bg-accent-tint-6"
                    : "border-rule bg-paper-raised hover:bg-paper-sunk"
                }`}
              >
                <input
                  type="radio"
                  name={name}
                  value={option.value}
                  checked={selected}
                  onChange={() => onChange(option.value)}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] transition-colors ${
                    selected ? "border-signal" : "border-edge"
                  }`}
                >
                  {selected ? (
                    <span className="h-2.5 w-2.5 rounded-full bg-signal" />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={`block text-[15px] leading-[21px] text-ink ${
                      selected ? "font-medium" : ""
                    }`}
                  >
                    {option.label}
                  </span>
                  <span className="mt-0.5 block text-meta leading-[18px] text-moss">
                    {option.hint}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
