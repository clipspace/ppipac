import { useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";

import { SLOW_FILE_MS } from "@/lib/drive-offload";
import { useI18n } from "@/lib/i18n";
import { colors } from "@/lib/theme";
import { AppText } from "./ui/app-text";

/** True once the component has been on screen for `ms`. */
function useAfter(ms: number): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setPassed(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return passed;
}

/**
 * Explains a long wait: the file may be coming from Google Drive. Mount it
 * while nothing has arrived yet; a quick load never shows it.
 */
export function SlowFileNote({ color = colors.muted }: { color?: string }) {
  const { t } = useI18n();
  const slow = useAfter(SLOW_FILE_MS);
  if (!slow) return null;
  return (
    <AppText variant="micro" color={color} style={{ textAlign: "center" }}>
      {t("settings.backupDrive.offload.file.slow")}
    </AppText>
  );
}

/** A spinner that skips the flash of a cached photo, then the explanation. */
export function PhotoWait() {
  const visible = useAfter(400);
  if (!visible) return null;
  return (
    <>
      <ActivityIndicator size="small" color={colors.text} />
      <SlowFileNote color={colors.text} />
    </>
  );
}
