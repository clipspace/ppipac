"use client";

import { useI18n } from "@/lib/i18n";
import { unsentMessageCount } from "@/lib/outbox-store";

/** Inside a sign-out dialog: what would be lost, including other tabs' messages. */
export function UnsentWarning({ userId }: { userId: string | undefined }) {
  const { t } = useI18n();
  const count = userId ? unsentMessageCount(userId) : 0;
  if (count === 0) return null;
  return (
    <p role="alert" className="mb-3 border-l-2 border-danger pl-3 text-sm leading-6 text-danger">
      {t("auth.unsentLost", { count })}
    </p>
  );
}
