/**
 * Mark the siblings of `element` along its ancestor chain as `inert` while a
 * modal surface is open. The element itself and its ancestors stay usable.
 * The toast region (`aria-label="Notifications"`) is skipped so status
 * messages remain available to assistive tech.
 */
export function inertSiblings(element: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  let current: HTMLElement | null = element;
  while (current) {
    const parent: HTMLElement | null = current.parentElement;
    if (!parent || parent === document.body) break;
    for (const child of Array.from(parent.children)) {
      if (child === current || !(child instanceof HTMLElement)) continue;
      if (child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
      if (child.getAttribute("aria-label") === "Notifications") continue;
      if (child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      changed.push(child);
    }
    current = parent;
  }
  return () => {
    for (const node of changed) node.removeAttribute("inert");
  };
}
