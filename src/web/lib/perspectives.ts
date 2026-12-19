import type { Perspective } from "../../shared/schemas";

export const BUILTIN_ICONS: Record<string, string> = {
  inbox: "inbox",
  projects: "projects",
  tags: "tags",
  forecast: "forecast",
  flagged: "flagged",
  review: "review",
  completed: "completed",
  changed: "changed",
  search: "search",
};

/** Gambol's eight category colours, using the light-theme hex values stored by the API. */
export const CATEGORY_HEXES = ["#af5a48", "#af7928", "#78750a", "#40935e", "#007f82", "#4f87c7", "#7e65b0", "#bb6a95"] as const;

/** The Gambol token for a 1-based category number. */
export function categoryToken(category: number): string {
  return `var(--color-category-${category})`;
}

const FALLBACK_CATEGORY = 6;

function rgbOf(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match?.[1]) return null;
  const hex = match[1].length === 3 ? [...match[1]].map((c) => `${c}${c}`).join("") : match[1];
  return [Number.parseInt(hex.slice(0, 2), 16), Number.parseInt(hex.slice(2, 4), 16), Number.parseInt(hex.slice(4, 6), 16)];
}

/** The 1-based Gambol category nearest a stored CSS colour; unrecognised values use the accent category. */
export function categoryOfColor(color: string | null | undefined): number {
  if (!color) return FALLBACK_CATEGORY;
  const token = /^var\(--color-category-([1-8])\)$/.exec(color.trim());
  if (token?.[1]) return Number(token[1]);
  const rgb = rgbOf(color);
  if (!rgb) return FALLBACK_CATEGORY;
  let best = FALLBACK_CATEGORY;
  let bestDistance = Number.POSITIVE_INFINITY;
  CATEGORY_HEXES.forEach((hex, index) => {
    const other = rgbOf(hex);
    if (!other) return;
    const distance = (rgb[0] - other[0]) ** 2 + (rgb[1] - other[1]) ** 2 + (rgb[2] - other[2]) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index + 1;
    }
  });
  return best;
}

export const BUILTIN_COLORS: Record<string, string> = {
  inbox: "#4f87c7",
  projects: "#40935e",
  tags: "#7e65b0",
  forecast: "#af5a48",
  flagged: "#af7928",
  review: "#4f87c7",
  completed: "#40935e",
  changed: "#af7928",
  search: "#007f82",
};

export function perspectivePath(p: Pick<Perspective, "id" | "builtin">): string {
  return p.builtin ? `/${p.id}` : `/perspectives/${encodeURIComponent(p.id)}`;
}

export function perspectiveIcon(p: Pick<Perspective, "id" | "builtin" | "icon">): string {
  return p.builtin ? (BUILTIN_ICONS[p.id] ?? "layers") : p.icon || "layers";
}

export function perspectiveColor(p: Pick<Perspective, "id" | "builtin" | "color">): string {
  return categoryToken(categoryOfColor(p.color ?? BUILTIN_COLORS[p.id]));
}

/** Built-in perspectives that list actions without the projects and parents that hold them. */
const FLAT_BUILTINS: Record<string, true> = { tags: true, flagged: true, completed: true, changed: true, search: true };

/**
 * Whether a perspective lists actions without their containers, so a new item there should not join the project of
 * the row it is created next to.
 *
 * @param p - The perspective.
 * @returns True for the flat built-ins, Forecast unless "Preserve hierarchy" is on, and custom flat layouts.
 * @example
 * isFlatPerspective({ id: "flagged", builtin: true, presentation, viewOptions: {} }); // true
 */
export function isFlatPerspective(p: Pick<Perspective, "id" | "builtin" | "presentation" | "viewOptions">): boolean {
  if (!p.builtin) return p.presentation.layout === "flat";
  if (p.id === "forecast") return !p.viewOptions.forecast?.preserveHierarchy;
  return FLAT_BUILTINS[p.id] ?? false;
}

/** Perspective id for the current pathname, or null (settings, editor, auth pages). */
export function perspectiveIdFromPath(pathname: string): string | null {
  const custom = /^\/perspectives\/([^/]+)$/.exec(pathname);
  if (custom?.[1]) return decodeURIComponent(custom[1]);
  const builtin = /^\/(inbox|projects|tags|forecast|flagged|review|completed|changed|search)$/.exec(pathname);
  return builtin?.[1] ?? null;
}

export function sortPerspectives(list: Perspective[]): Perspective[] {
  return [...list].sort((a, b) => a.rank - b.rank);
}
