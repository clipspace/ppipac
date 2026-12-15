/**
 * The one checkbox rule: a tap toggles, a disabled box keeps its value.
 *
 * Kept out of the component so the behaviour is testable in the node test
 * runner (the component itself needs a renderer). `null` means "ignore the
 * tap", which is why it is not just `!checked`.
 */
export function checkboxNext(checked: boolean, disabled = false): boolean | null {
  if (disabled) return null;
  return !checked;
}
