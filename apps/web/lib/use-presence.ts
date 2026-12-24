"use client";

import { useEffect, useState } from "react";

import { M3_MOTION } from "@/lib/m3";

/**
 * Keeps an overlay mounted while its emphasized-accelerate exit animation
 * runs. `open` controls intent; `mounted` stays true until exit completes.
 */
export function usePresence(
  open: boolean,
  duration: number = M3_MOTION.duration.short4,
): { mounted: boolean; leaving: boolean } {
  const [rendered, setRendered] = useState(open);

  useEffect(() => {
    if (open) {
      setRendered(true);
      return;
    }
    if (!rendered) return;
    const timer = window.setTimeout(() => setRendered(false), duration);
    return () => window.clearTimeout(timer);
  }, [open, rendered, duration]);

  return {
    mounted: open || rendered,
    leaving: !open && rendered,
  };
}
