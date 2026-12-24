"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { CloseIcon } from "@/components/ui/icons";
import { M3_MOTION } from "@/lib/m3";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "sm" | "md";
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

let modalSequence = 0;
const modalStack: number[] = [];

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = "sm",
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const instanceRef = useRef(0);
  if (instanceRef.current === 0) instanceRef.current = ++modalSequence;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Keep the dialog mounted for the 200ms emphasized-accelerate exit.
  const [rendered, setRendered] = useState(open);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (open) {
      setRendered(true);
      setLeaving(false);
      return;
    }
    if (!rendered) return;
    setLeaving(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setLeaving(false);
    }, M3_MOTION.duration.short4);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const instance = instanceRef.current;
    modalStack.push(instance);
    restoreRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (modalStack.at(-1) !== instance) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (node) => node.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const firstNode = nodes[0];
      const lastNode = nodes.at(-1);
      if (!firstNode || !lastNode) return;
      if (event.shiftKey && document.activeElement === firstNode) {
        event.preventDefault();
        lastNode.focus();
      } else if (!event.shiftKey && document.activeElement === lastNode) {
        event.preventDefault();
        firstNode.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const index = modalStack.lastIndexOf(instance);
      if (index !== -1) modalStack.splice(index, 1);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
  }, [open]);

  if ((!open && !rendered) || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={`m3-dialog-scrim fixed inset-0 z-[60] grid place-items-center overflow-y-auto p-4 ${
        leaving ? "m3-leaving" : ""
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && open) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`m3-dialog-panel my-auto w-full ${
          leaving ? "m3-leaving" : ""
        } ${width === "md" ? "max-w-[42rem]" : "max-w-[35rem]"}`}
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-headline-small text-on-surface">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-2 text-body-medium text-on-surface-variant">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mt-1 -mr-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-on-surface-variant hover:text-on-surface max-md:h-12 max-md:w-12"
            aria-label="Close"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-4 text-body-medium text-on-surface">{children}</div>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 px-6 pb-6 pt-2">
            {footer}
          </div>
        ) : (
          <div className="pb-2" />
        )}
      </div>
    </div>,
    document.body,
  );
}
