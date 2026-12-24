"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { M3_MOTION } from "@/lib/m3";

type ToastTone = "info" | "error" | "success";

export interface ToastInput {
  message: string;
  tone?: ToastTone;
  /** Milliseconds before the toast dismisses itself. Errors stay longer. */
  duration?: number;
  action?: {
    label: string;
    onClick: () => void;
  };
}

interface Toast extends ToastInput {
  id: number;
  tone: ToastTone;
}

interface ToastContextValue {
  pushToast: (input: ToastInput) => number;
  dismissToast: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) {
    throw new Error("useToast must be used inside ToastProvider");
  }
  return value;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback((input: ToastInput) => {
    const id = nextId.current++;
    const tone = input.tone ?? "info";
    setToasts((current) => [...current.slice(-3), { ...input, id, tone }]);
    return id;
  }, []);

  const value = useMemo(
    () => ({ pushToast, dismissToast }),
    [pushToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-label="Notifications"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-center gap-2 sm:bottom-6 sm:left-1/2 sm:right-auto sm:w-[min(42rem,calc(100vw-3rem))] sm:-translate-x-1/2"
      >
        {toasts.map((toast) => (
          <ToastItem
            key={toast.id}
            toast={toast}
            onDismiss={() => dismissToast(toast.id)}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: Toast;
  onDismiss: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef(toast.duration ?? 4000);
  const startedRef = useRef(0);

  const beginClose = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setLeaving(true);
    window.setTimeout(onDismiss, M3_MOTION.duration.short4);
  }, [onDismiss]);

  const resumeTimer = useCallback(() => {
    if (leavingRef.current) return;
    startedRef.current = Date.now();
    timerRef.current = window.setTimeout(beginClose, remainingRef.current);
  }, [beginClose]);

  const pauseTimer = useCallback(() => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
    const elapsed = Date.now() - startedRef.current;
    remainingRef.current = Math.max(0, remainingRef.current - elapsed);
  }, []);

  useEffect(() => {
    resumeTimer();
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
    // The snackbar timer starts once for this toast id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className={`m3-snackbar pointer-events-auto flex min-h-12 w-full max-w-[42rem] items-center gap-2 px-4 py-3 ${
        leaving ? "m3-leaving" : ""
      }`}
      role={toast.tone === "error" ? "alert" : "status"}
      onMouseEnter={pauseTimer}
      onMouseLeave={resumeTimer}
      onFocus={pauseTimer}
      onBlur={resumeTimer}
    >
      <p className="min-w-0 flex-1 text-body-medium text-inverse-on-surface">
        {toast.message}
      </p>
      {toast.action ? (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            beginClose();
          }}
          className="-mx-2 inline-flex min-h-10 shrink-0 items-center rounded-full px-3 text-label-large text-inverse-primary"
        >
          {toast.action.label}
        </button>
      ) : null}
      <button
        type="button"
        onClick={beginClose}
        className="-mr-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-inverse-on-surface max-md:h-12 max-md:w-12"
        aria-label="Dismiss notification"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="m5 5 10 10M15 5 5 15" />
        </svg>
      </button>
    </div>
  );
}
