import { describe, expect, it } from "vitest";
import type { Perspective } from "../../shared/schemas";
import { CATEGORY_HEXES, categoryOfColor, isFlatPerspective, perspectiveColor } from "./perspectives";

/** The fields isFlatPerspective reads, with a hierarchical default presentation. */
function perspective(over: Partial<Pick<Perspective, "id" | "builtin" | "presentation" | "viewOptions">>): Pick<Perspective, "id" | "builtin" | "presentation" | "viewOptions"> {
  return { id: "custom", builtin: false, presentation: { layout: "projects", grouping: "none", sorting: "manual", sidebar: "projects" }, viewOptions: {}, ...over };
}

describe("isFlatPerspective", () => {
  // Flat perspectives list actions without their projects, so new items there do not join a project.
  it("treats built-in perspectives that list actions without their containers as flat", () => {
    for (const id of ["flagged", "tags", "completed", "changed", "search"]) expect(isFlatPerspective(perspective({ id, builtin: true }))).toBe(true);
  });

  it("treats built-in perspectives that show projects or the inbox hierarchy as not flat", () => {
    for (const id of ["inbox", "projects", "review"]) expect(isFlatPerspective(perspective({ id, builtin: true }))).toBe(false);
  });

  it("treats Forecast as flat unless Preserve hierarchy is on", () => {
    expect(isFlatPerspective(perspective({ id: "forecast", builtin: true }))).toBe(true);
    expect(isFlatPerspective(perspective({ id: "forecast", builtin: true, viewOptions: { forecast: { preserveHierarchy: false } } }))).toBe(true);
    expect(isFlatPerspective(perspective({ id: "forecast", builtin: true, viewOptions: { forecast: { preserveHierarchy: true } } }))).toBe(false);
  });

  it("follows the layout of a custom perspective", () => {
    expect(isFlatPerspective(perspective({}))).toBe(false);
    expect(isFlatPerspective(perspective({ presentation: { layout: "flat", grouping: "none", sorting: "manual", sidebar: "projects" } }))).toBe(true);
  });

  it("does not take a built-in id for a custom perspective's layout", () => {
    // A custom perspective's id never matches a built-in, but its layout is what counts either way.
    expect(isFlatPerspective(perspective({ id: "flagged", builtin: false }))).toBe(false);
  });
});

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
