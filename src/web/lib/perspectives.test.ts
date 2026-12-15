import { describe, expect, it } from "vitest";
import { CATEGORY_HEXES, categoryOfColor, perspectiveColor } from "./perspectives";

describe("perspective colours", () => {
  it("maps each Gambol category hex to its theme-aware token", () => {
    CATEGORY_HEXES.forEach((hex, index) => {
      expect(categoryOfColor(hex)).toBe(index + 1);
      expect(perspectiveColor({ id: `custom-${index}`, builtin: false, color: hex })).toBe(`var(--color-category-${index + 1})`);
    });
  });

  it("maps imported arbitrary hex colours to the nearest Gambol category", () => {
    // Orange from OmniFocus imports is closer to the amber category than red.
    expect(perspectiveColor({ id: "imported", builtin: false, color: "#ff8000" })).toBe("var(--color-category-2)");
    expect(perspectiveColor({ id: "imported-blue", builtin: false, color: "#4f6fd1" })).toBe("var(--color-category-6)");
  });

  it("maps built-in perspectives to category tokens when they have no stored colour", () => {
    expect(perspectiveColor({ id: "inbox", builtin: true, color: null })).toBe("var(--color-category-6)");
    expect(perspectiveColor({ id: "projects", builtin: true, color: null })).toBe("var(--color-category-4)");
    expect(perspectiveColor({ id: "tags", builtin: true, color: null })).toBe("var(--color-category-7)");
  });

  it("falls back to the accent category for unrecognised colour values", () => {
    expect(perspectiveColor({ id: "unknown", builtin: false, color: null })).toBe("var(--color-category-6)");
    expect(perspectiveColor({ id: "unknown", builtin: false, color: "not-a-colour" })).toBe("var(--color-category-6)");
  });
});
