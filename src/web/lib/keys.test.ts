// Author: John Grimes
import { describe, expect, it } from "vitest";
import { indentShortcut } from "./keys";

const key = (k: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("indentShortcut", () => {
  // ⌘] / ⌘[ on Apple platforms, Ctrl+] / Ctrl+[ elsewhere (OmniFocus convention).
  it("maps ⌘] to indent and ⌘[ to outdent", () => {
    expect(indentShortcut(key("]", { metaKey: true }))).toBe("indent");
    expect(indentShortcut(key("[", { metaKey: true }))).toBe("outdent");
  });

  it("maps Ctrl+] to indent and Ctrl+[ to outdent", () => {
    expect(indentShortcut(key("]", { ctrlKey: true }))).toBe("indent");
    expect(indentShortcut(key("[", { ctrlKey: true }))).toBe("outdent");
  });

  // The bare bracket keys are separate single-key shortcuts, handled elsewhere.
  it("ignores brackets without the command modifier", () => {
    expect(indentShortcut(key("]"))).toBeNull();
    expect(indentShortcut(key("["))).toBeNull();
  });

  // ⌘⇧[ / ⌘⇧] switch browser tabs on macOS; ⌘⌥ combinations are left alone too.
  it("ignores brackets with Shift or Alt added", () => {
    expect(indentShortcut(key("]", { metaKey: true, shiftKey: true }))).toBeNull();
    expect(indentShortcut(key("[", { ctrlKey: true, altKey: true }))).toBeNull();
  });

  it("ignores other command keys", () => {
    expect(indentShortcut(key("z", { metaKey: true }))).toBeNull();
    expect(indentShortcut(key("Enter", { ctrlKey: true }))).toBeNull();
  });
});
