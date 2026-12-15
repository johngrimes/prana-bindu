import type { Perspective, ViewOptions } from "../../shared/schemas";
import { actions, useSettingsValue, useTags } from "../api/queries";

type Filter = NonNullable<ViewOptions["filter"]>;
type Grouping = NonNullable<ViewOptions["grouping"]>;

const FILTERS: Array<{ value: Filter; label: string; hint: string }> = [
  { value: "next", label: "First available", hint: "The first available action in each project" },
  { value: "available", label: "Available", hint: "Items not blocked, deferred, or on hold" },
  { value: "remaining", label: "Remaining", hint: "Items not completed or dropped" },
  { value: "all", label: "Everything", hint: "Including completed and dropped items" },
];

const FLAGGED_GROUPS: Array<{ value: Grouping; label: string }> = [
  { value: "none", label: "Ungrouped" },
  { value: "tag", label: "Tag" },
  { value: "tagsCombined", label: "Tags (combined)" },
  { value: "project", label: "Project" },
  { value: "due", label: "Due date" },
  { value: "planned", label: "Planned date" },
  { value: "defer", label: "Defer date" },
  { value: "completed", label: "Completed date" },
  { value: "dropped", label: "Dropped date" },
  { value: "added", label: "Added date" },
  { value: "changed", label: "Changed date" },
];

export const DEFAULT_FILTER: Record<string, Filter> = { inbox: "remaining", flagged: "available", projects: "remaining", tags: "available" };

function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="gambol-check">
      <input type="checkbox" className="gambol-checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="gambol-hint">{hint}</span>}
      </span>
    </label>
  );
}

/** View options popover content (V), saved per perspective on the server (docs/spec.md §4). */
export function ViewOptionsPanel({ perspective }: { perspective: Perspective }) {
  const { data: tags = [] } = useTags();
  const settings = useSettingsValue();
  const vo = perspective.viewOptions;
  const id = perspective.id;
  const save = (patch: Partial<ViewOptions>) => void actions.setViewOptions(id, { ...vo, ...patch });
  const filter = vo.filter ?? DEFAULT_FILTER[id] ?? "remaining";
  const filters = id === "inbox" ? FILTERS.filter((f) => f.value !== "next") : FILTERS;

  if (id === "forecast") {
    const f = vo.forecast ?? {};
    const set = (patch: Partial<NonNullable<ViewOptions["forecast"]>>) => save({ forecast: { ...f, ...patch } });
    return (
      <div className="gambol-stack" data-testid="view-options">
        <fieldset className="gambol-fieldset">
          <legend className="gambol-section-label">In forecast, include</legend>
          <Check label="Items on planned dates" checked={f.includePlanned ?? true} onChange={(v) => set({ includePlanned: v })} />
          <Check label="Items on defer dates" checked={f.includeDefer ?? false} onChange={(v) => set({ includeDefer: v })} />
          <Check label="Items on notification date" checked={f.includeNotification ?? false} onChange={(v) => set({ includeNotification: v })} />
          <Check label="On hold projects" checked={f.includeOnHold ?? false} onChange={(v) => set({ includeOnHold: v })} />
        </fieldset>
        <fieldset className="gambol-fieldset">
          <legend className="gambol-section-label">Today includes</legend>
          <Check label="Flagged items" checked={f.todayIncludesFlagged ?? false} onChange={(v) => set({ todayIncludesFlagged: v })} />
          <Check label="Items tagged with the forecast tag" checked={f.todayIncludesTag ?? true} onChange={(v) => set({ todayIncludesTag: v })} />
        </fieldset>
        <div className="gambol-field">
          <label className="gambol-label" htmlFor="pb-view-forecast-tag">
            Forecast tag
          </label>
          <select
            id="pb-view-forecast-tag"
            className="gambol-input"
            value={settings.forecastTagId ?? ""}
            aria-label="Forecast tag"
            onChange={(e) => void actions.patchSettings({ forecastTagId: e.target.value || null })}
          >
            <option value="">None</option>
            {tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="gambol-field">
          <span className="gambol-label">Structure</span>
          <div className="gambol-segmented" role="group" aria-label="Structure">
            <button type="button" aria-pressed={!f.organized} onClick={() => set({ organized: false })}>
              Flexible
            </button>
            <button type="button" aria-pressed={!!f.organized} onClick={() => set({ organized: true })}>
              Organized
            </button>
          </div>
        </div>
        <Check label="Preserve hierarchy" checked={f.preserveHierarchy ?? false} onChange={(v) => set({ preserveHierarchy: v })} />
        <Check label="Keep sorted" checked={f.keepSorted ?? true} onChange={(v) => set({ keepSorted: v })} />
      </div>
    );
  }

  return (
    <div className="gambol-stack" data-testid="view-options">
      <fieldset className="gambol-fieldset">
        <legend className="gambol-section-label">Filter</legend>
        {filters.map((f) => (
          <label key={f.value} className="gambol-check">
            <input type="radio" name="pb-filter" className="gambol-radio" checked={filter === f.value} onChange={() => save({ filter: f.value })} />
            <span>
              {f.label}
              <span className="gambol-hint">{id === "inbox" && f.value === "available" ? "Items not blocked or deferred" : f.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {id === "projects" && (
        <fieldset className="gambol-fieldset">
          <legend className="gambol-section-label">Structure</legend>
          <Check label="Show inbox" checked={vo.showInbox ?? false} onChange={(v) => save({ showInbox: v })} />
          <Check label="Show folders in outline" checked={vo.showFolders ?? false} onChange={(v) => save({ showFolders: v })} />
        </fieldset>
      )}
      {id === "tags" && <Check label="Sort by due date and flagged" checked={vo.sortByDueAndFlagged ?? false} onChange={(v) => save({ sortByDueAndFlagged: v })} />}
      {id === "flagged" && (
        <div className="gambol-field">
          <label className="gambol-label" htmlFor="pb-view-grouping">
            Group actions by
          </label>
          <select
            id="pb-view-grouping"
            className="gambol-input"
            aria-label="Group actions by"
            value={vo.grouping ?? "none"}
            onChange={(e) => save({ grouping: e.target.value as Grouping })}
          >
            {FLAGGED_GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

/** Perspectives whose view options are user-adjustable (custom perspectives use their saved settings). */
export function hasViewOptions(id: string): boolean {
  return ["inbox", "projects", "tags", "flagged", "forecast"].includes(id);
}
