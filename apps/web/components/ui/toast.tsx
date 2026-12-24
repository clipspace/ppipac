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
        className="pointer-events-none fixed inset-x-3 top-16 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4 sm:top-4 sm:w-[22rem]"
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
      className={`pointer-events-auto w-full border border-edge border-l-[3px] bg-paper-raised px-3 py-2.5 shadow-none ${toneClass}`}
      role={toast.tone === "error" ? "alert" : "status"}
    >
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-sm leading-5 text-ink">
          {toast.message}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-1 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink max-md:h-11 max-md:w-11"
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
      {toast.action ? (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss();
          }}
          className="mt-2 text-xs font-medium text-ink underline decoration-edge underline-offset-4 hover:decoration-signal"
        >
          {toast.action.label}
        </button>
      ) : null}
    </div>
  );
}
