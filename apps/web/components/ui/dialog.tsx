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

function inertBackground(panel: HTMLElement | null): () => void {
  if (typeof document === "undefined") return () => {};
  const changed: HTMLElement[] = [];
  let portalRoot: HTMLElement | null = null;
  let current: HTMLElement | null = panel;
  while (current && current.parentElement && current.parentElement !== document.body) {
    current = current.parentElement;
  }
  if (current && current.parentElement === document.body) portalRoot = current;

  const nodes: HTMLElement[] = [];
  if (portalRoot) {
    for (const child of Array.from(document.body.children)) {
      if (child === portalRoot || !(child instanceof HTMLElement)) continue;
      nodes.push(child);
    }
  } else {
    const shell = document.querySelector<HTMLElement>(".app-shell");
    if (shell) nodes.push(shell);
  }

  for (const node of nodes) {
    if (node.tagName === "SCRIPT" || node.tagName === "STYLE") continue;
    if (node.getAttribute("aria-label") === "Notifications") continue;
    if (node.hasAttribute("inert")) continue;
    node.setAttribute("inert", "");
    changed.push(node);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const node of changed) node.removeAttribute("inert");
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
    const releaseInert = inertBackground(panel);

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
      className="fixed inset-0 z-[60] flex items-end justify-center overflow-y-auto bg-[color-mix(in_srgb,var(--color-backdrop)_62%,transparent)] p-0 sm:items-center sm:p-4"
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
        className={`relative max-h-[92dvh] w-full max-w-full overflow-y-auto bg-paper shadow-2xl shadow-black/30 max-sm:max-w-none max-sm:rounded-t-2xl max-sm:border-0 sm:my-auto sm:max-h-[85dvh] sm:rounded-2xl sm:border sm:border-edge sm:border-control-edge! sm:bg-paper-raised ${WIDTH_CLASS[width]}`}
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 rounded-full bg-rule sm:hidden"
        />
        <div className="flex items-start justify-between gap-3 border-b border-rule px-5 pb-3 pt-3 sm:gap-4 sm:px-6 sm:pb-4 sm:pt-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="font-display text-xl leading-tight font-semibold tracking-tight text-ink"
            >
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-sm leading-5 text-moss">
                {description}
              </p>
            ) : null}
          </div>
          {dismissible ? (
            <button
              type="button"
              onClick={onClose}
              className="-mr-1 -mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-xl text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper sm:-mr-2"
              aria-label="Close"
            >
              <CloseIcon className="h-[18px] w-[18px]" />
            </button>
          ) : null}
        </div>
        <div
          className={`px-5 py-4 sm:px-6 sm:py-5 ${
            footer ? "" : "max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]"
          }`}
        >
          {children}
        </div>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule px-5 py-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-6">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
