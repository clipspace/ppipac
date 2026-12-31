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

import { CloseIcon } from "@/components/ui/icons";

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

/** For optional surfaces that may render outside the app shell (SSR tests). */
export function useOptionalToast(): ToastContextValue | null {
  return useContext(ToastContext);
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
        className="pointer-events-none fixed inset-x-3 bottom-4 z-50 flex flex-col items-stretch gap-2 sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-4 sm:w-[22rem] sm:items-end"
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
  useEffect(() => {
    const duration =
      toast.duration ?? (toast.tone === "error" ? 10000 : 6000);
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
  }, [toast.duration, toast.tone, onDismiss]);

  const toneClass =
    toast.tone === "error"
      ? "border-l-danger"
      : toast.tone === "success"
        ? "border-l-ink"
        : "border-l-signal";

  return (
    <div
      className={`pointer-events-auto w-full rounded-xl border border-rule border-l-[3px] bg-paper-raised px-3.5 py-3 shadow-lg shadow-black/20 ${toneClass}`}
      role={toast.tone === "error" ? "alert" : "status"}
    >
      <div className="flex items-start gap-2.5">
        <p className="min-w-0 flex-1 pt-1.5 text-sm leading-5 text-ink">
          {toast.message}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-1.5 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-xl text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper max-md:h-11 max-md:w-11"
          aria-label="Dismiss notification"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>
      {toast.action ? (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss();
          }}
          className="mt-1 inline-flex min-h-8 items-center text-xs font-medium text-signal underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper max-sm:min-h-11"
        >
          {toast.action.label}
        </button>
      ) : null}
    </div>
  );
}
