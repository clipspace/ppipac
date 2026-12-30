"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

import { CloseIcon } from "@/components/ui/icons";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "sm" | "md" | "lg";
  /** When false, Escape, the backdrop and the close X cannot dismiss it. */
  dismissible?: boolean;
}

const WIDTH_CLASS: Record<NonNullable<ModalProps["width"]>, string> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
};

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

let modalSequence = 0;
const modalStack: number[] = [];

let appShellInertCount = 0;
let appShellInertTarget: HTMLElement | null = null;

function inertAppShell(): () => void {
  if (typeof document === "undefined") return () => {};
  const shell = document.querySelector<HTMLElement>(".app-shell");
  if (!shell) return () => {};
  if (appShellInertCount === 0) {
    appShellInertTarget = shell;
    shell.setAttribute("inert", "");
  }
  appShellInertCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    appShellInertCount = Math.max(0, appShellInertCount - 1);
    if (appShellInertCount === 0) {
      appShellInertTarget?.removeAttribute("inert");
      appShellInertTarget = null;
    }
  };
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = "sm",
  dismissible = true,
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const instanceRef = useRef(0);
  if (instanceRef.current === 0) instanceRef.current = ++modalSequence;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;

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
        if (dismissibleRef.current) onCloseRef.current();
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
    const releaseInert = inertAppShell();

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const index = modalStack.lastIndexOf(instance);
      if (index !== -1) modalStack.splice(index, 1);
      document.body.style.overflow = previousOverflow;
      releaseInert();
      restoreRef.current?.focus();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-[color-mix(in_srgb,#0a120c_55%,transparent)] p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && dismissible) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`my-auto w-full rounded-card border border-edge bg-paper-raised ${WIDTH_CLASS[width]}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-rule px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-sm text-moss">
                {description}
              </p>
            ) : null}
          </div>
          {dismissible ? (
            <button
              type="button"
              onClick={onClose}
              className="-mr-2 -mt-1 grid h-10 w-10 shrink-0 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink"
              aria-label="Close"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          ) : null}
        </div>
        <div className="px-5 py-5">{children}</div>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule px-5 py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
