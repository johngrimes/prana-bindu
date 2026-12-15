// prana-bindu icons use Gambol's Lucide sprite (see src/web/public/lucide-LICENSE.txt).
// Copyright © 2026, John Grimes.

/** Maps prana-bindu's persisted icon keys to Lucide icon names. */
const LUCIDE: Record<string, string> = {
  inbox: "inbox",
  projects: "folders",
  tags: "tags",
  forecast: "calendar-days",
  flagged: "flag",
  review: "refresh-cw",
  completed: "circle-check",
  changed: "history",
  search: "search",
  menu: "menu",
  sidebar: "panel-left",
  sliders: "sliders-horizontal",
  broom: "paintbrush",
  plus: "plus",
  undo: "undo-2",
  redo: "redo-2",
  inspector: "panel-right",
  more: "ellipsis",
  close: "x",
  "chevron-right": "chevron-right",
  "chevron-down": "chevron-down",
  "chevron-left": "chevron-left",
  check: "check",
  flag: "flag",
  note: "notebook-pen",
  paperclip: "paperclip",
  trash: "trash-2",
  gear: "settings",
  logout: "log-out",
  help: "circle-help",
  folder: "folder",
  "project-parallel": "list",
  "project-sequential": "list-ordered",
  "project-single": "list-checks",
  tag: "tag",
  grip: "grip-vertical",
  calendar: "calendar",
  clock: "clock",
  repeat: "repeat",
  bell: "bell",
  download: "download",
  upload: "upload",
  copy: "copy",
  key: "key",
  edit: "pencil",
  star: "star",
  duplicate: "copy-plus",
  "arrow-up": "arrow-up",
  "arrow-down": "arrow-down",
  "arrow-right": "arrow-right",
  globe: "globe",
  sun: "sun",
  moon: "moon",
  eye: "eye",
  bolt: "zap",
  heart: "heart",
  home: "home",
  briefcase: "briefcase",
  book: "book",
  cart: "shopping-cart",
  phone: "phone",
  leaf: "leaf",
  target: "target",
  coffee: "coffee",
  mail: "mail",
  bulb: "lightbulb",
  list: "list",
  layers: "layers",
  pause: "pause",
  external: "external-link",
  link: "link",
  image: "image",
  file: "file",
};

/** Fixed icon set offered for custom perspectives (docs/spec.md §1.2). */
export const PERSPECTIVE_ICONS = [
  "layers",
  "star",
  "bolt",
  "heart",
  "home",
  "briefcase",
  "book",
  "cart",
  "phone",
  "sun",
  "moon",
  "leaf",
  "target",
  "coffee",
  "mail",
  "bulb",
  "list",
  "eye",
  "flag",
  "calendar",
] as const;

export type IconName = keyof typeof LUCIDE | (string & {});

/** The Lucide sprite symbol name for a persisted prana-bindu icon key. */
export function lucideIconName(name: string): string {
  return LUCIDE[name] ?? "layers";
}

export function Icon({
  name,
  small = false,
  className = "",
  filled = false,
  title,
}: {
  name: IconName;
  small?: boolean;
  className?: string;
  filled?: boolean;
  title?: string;
}) {
  const classes = ["gambol-icon", small ? "gambol-icon-sm" : "", filled ? "gambol-icon-fill" : "", className].filter(Boolean).join(" ");
  return (
    <svg className={classes} aria-hidden={title ? undefined : true} role={title ? "img" : undefined} focusable="false">
      {title && <title>{title}</title>}
      <use href={`/lucide-sprite.svg#lucide-${lucideIconName(name)}`} />
    </svg>
  );
}

/** Brand mark: a ring with a point at its centre (bindu), drawn inside a Gambol brand tile. */
export function Logo() {
  return (
    <svg className="gambol-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="2.75" fill="currentColor" />
    </svg>
  );
}
