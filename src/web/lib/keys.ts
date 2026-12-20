/** True when keyboard focus is in a text-entry control (single-key shortcuts must not fire). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (target as HTMLInputElement).type;
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color"].includes(type);
}

/** Platform "command" modifier: ⌘ on Apple platforms, Ctrl elsewhere. */
export function hasCommandKey(e: KeyboardEvent | React.KeyboardEvent): boolean {
  return e.metaKey || e.ctrlKey;
}

type ModifiedKey = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/**
 * Reads the OmniFocus-style indent / outdent shortcut: ⌘] / ⌘[ (Ctrl+] / Ctrl+[ elsewhere), with no Shift or Alt.
 *
 * @param e - The keyboard event.
 * @returns "indent" for ⌘], "outdent" for ⌘[, otherwise null.
 * @example indentShortcut({ key: "]", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }); // "indent"
 */
export function indentShortcut(e: ModifiedKey): "indent" | "outdent" | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return null;
  return e.key === "]" ? "indent" : e.key === "[" ? "outdent" : null;
}
