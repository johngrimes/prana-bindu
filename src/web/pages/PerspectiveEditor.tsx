import { useState, type CSSProperties } from "react";
import { useNavigate, useParams } from "react-router";
import type { Perspective } from "../../shared/schemas";
import { actions, useFolders, usePerspectives, useProjects, useTags } from "../api/queries";
import { Icon, PERSPECTIVE_ICONS } from "../components/Icons";
import { Dialog } from "../components/Overlay";
import { toast } from "../components/Toasts";
import { Workspace } from "../components/Workspace";
import { newId } from "../lib/drafts";
import { flattenTree } from "../lib/entities";
import { CATEGORY_HEXES, categoryOfColor, categoryToken, sortPerspectives } from "../lib/perspectives";
import {
  BOOLEAN_RULES,
  DATE_CONDITIONS,
  DATE_FIELDS,
  RULE_KIND_LABELS,
  buildDateRule,
  dateCondition,
  defaultRule,
  inner,
  isDisabled,
  moveAt,
  replaceInner,
  ruleKind,
  setEnabled,
  updateAt,
  type DateCondition,
  type Rule,
  type RuleKind,
} from "../lib/rules";

type Aggregation = Perspective["aggregation"];
type Presentation = Perspective["presentation"];

interface Draft {
  name: string;
  icon: string;
  color: string | null;
  favorite: boolean;
  aggregation: Aggregation;
  rules: Rule[];
  presentation: Presentation;
}

function toDraft(p: Perspective): Draft {
  return { name: p.name, icon: p.icon, color: p.color, favorite: p.favorite, aggregation: p.aggregation, rules: p.rules, presentation: p.presentation };
}

function Select<T extends string | number>({ value, onChange, options, label, className = "" }: { value: T; onChange: (v: T) => void; options: Array<[T, string]>; label: string; className?: string }) {
  return (
    <select
      className={`gambol-input pb-input-auto ${className}`}
      aria-label={label}
      value={String(value)}
      onChange={(e) => {
        const raw = e.target.value;
        onChange((typeof value === "number" ? Number(raw) : raw) as T);
      }}
    >
      {options.map(([v, l]) => (
        <option key={String(v)} value={String(v)}>
          {l}
        </option>
      ))}
    </select>
  );
}

function IdChecklist({ label, items, selected, onChange }: { label: string; items: Array<{ id: string; name: string; depth: number; icon: string }>; selected: string[]; onChange: (ids: string[]) => void }) {
  return (
    <fieldset className="gambol-fieldset pb-checklist">
      <legend className="gambol-visually-hidden">{label}</legend>
      {items.length === 0 && <p className="gambol-muted">Nothing to choose from.</p>}
      {items.map((i) => (
        <label
          key={i.id}
          className="gambol-check"
          style={{ paddingInlineStart: `calc(var(--space-2) + ${Math.min(i.depth, 6)} * var(--space-4))` }}
        >
          <input
            type="checkbox"
            className="gambol-checkbox"
            checked={selected.includes(i.id)}
            onChange={(e) => onChange(e.target.checked ? [...selected, i.id] : selected.filter((x) => x !== i.id))}
          />
          <Icon name={i.icon} small />
          <span>{i.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

function RuleParams({ rule, onChange }: { rule: Rule; onChange: (r: Rule) => void }) {
  const { data: tags = [] } = useTags();
  const { data: projects = [] } = useProjects();
  const { data: folders = [] } = useFolders();
  const r = inner(rule);
  const kind = ruleKind(rule);
  const set = (next: Rule) => onChange(replaceInner(rule, next));
  switch (kind) {
    case "availability":
      return (
        <Select
          label="Availability"
          value={String(r.actionAvailability)}
          onChange={(v) => set({ actionAvailability: v })}
          options={[
            ["firstAvailable", "First available"],
            ["available", "Available"],
            ["remaining", "Remaining"],
            ["completed", "Completed"],
            ["dropped", "Dropped"],
          ]}
        />
      );
    case "status":
      return (
        <Select
          label="Status"
          value={String(r.actionStatus)}
          onChange={(v) => set({ actionStatus: v })}
          options={[
            ["due", "Due or due soon"],
            ["flagged", "Flagged"],
          ]}
        />
      );
    case "boolean":
      return (
        <Select label="Property" value={Object.keys(r)[0] ?? "actionHasDueDate"} onChange={(k) => set({ [k]: true })} options={BOOLEAN_RULES.map((b) => [b.key, b.label])} />
      );
    case "withinDuration":
      return (
        <Select
          label="Duration"
          value={Number(r.actionWithinDuration) || 30}
          onChange={(v) => set({ actionWithinDuration: v })}
          options={[5, 15, 30, 60, 120, 240].map((m) => [m, m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? "s" : ""}`])}
        />
      );
    case "date": {
      const cond = dateCondition(rule);
      const field = String(r.actionDateField ?? "due");
      const rel = (r.actionDateIsInThePast ?? r.actionDateIsInTheNext) as { relativeBeforeAmount?: number; relativeAfterAmount?: number; relativeComponent?: string } | undefined;
      const amount = rel?.relativeBeforeAmount ?? rel?.relativeAfterAmount ?? 1;
      const component = rel?.relativeComponent ?? "week";
      const setRel = (a: number, c: string) =>
        set({ actionDateField: field, [cond]: cond === "actionDateIsInThePast" ? { relativeBeforeAmount: a, relativeComponent: c } : { relativeAfterAmount: a, relativeComponent: c } });
      const spec = (key: string) => String((r[key] as { dynamic?: string } | undefined)?.dynamic ?? "");
      return (
        <div className="gambol-cluster">
          <Select label="Date field" value={field} onChange={(f) => set(buildDateRule(f, cond, r))} options={DATE_FIELDS.map((f) => [f, `${f[0]?.toUpperCase()}${f.slice(1)} date`])} />
          <Select<DateCondition> label="Date condition" value={cond} onChange={(c) => set(buildDateRule(field, c, r))} options={DATE_CONDITIONS.map((c) => [c.key, c.label])} />
          {(cond === "actionDateIsInThePast" || cond === "actionDateIsInTheNext") && (
            <>
              <input
                type="number"
                min={1}
                className="gambol-input pb-input-narrow"
                aria-label="Amount"
                value={amount}
                onChange={(e) => setRel(Math.max(1, Number(e.target.value) || 1), component)}
              />
              <Select label="Unit" value={component} onChange={(c) => setRel(amount, c)} options={["hour", "day", "week", "month", "year"].map((u) => [u, `${u}s`])} />
            </>
          )}
          {cond === "actionDateIsOnDateSpec" && (
            <input
              className="gambol-input pb-input-auto"
              aria-label="Date"
              placeholder="e.g. today, dec 25"
              value={spec("actionDateIsOnDateSpec")}
              onChange={(e) => set({ ...r, actionDateIsOnDateSpec: { dynamic: e.target.value } })}
            />
          )}
          {cond === "between" && (
            <>
              <input
                className="gambol-input pb-input-auto"
                aria-label="From date"
                value={spec("actionDateIsAfterDateSpec")}
                onChange={(e) => set({ ...r, actionDateIsAfterDateSpec: { dynamic: e.target.value } })}
              />
              <span>and</span>
              <input
                className="gambol-input pb-input-auto"
                aria-label="To date"
                value={spec("actionDateIsBeforeDateSpec")}
                onChange={(e) => set({ ...r, actionDateIsBeforeDateSpec: { dynamic: e.target.value } })}
              />
            </>
          )}
        </div>
      );
    }
    case "tagStatus":
      return (
        <Select
          label="Tag status"
          value={String(r.actionHasTagWithStatus)}
          onChange={(v) => set({ actionHasTagWithStatus: v })}
          options={[
            ["active", "Active"],
            ["remaining", "Remaining"],
            ["onHold", "On hold"],
            ["dropped", "Dropped"],
            ["stalled", "Stalled"],
          ]}
        />
      );
    case "anyTags":
    case "allTags": {
      const key = kind === "anyTags" ? "actionHasAnyOfTags" : "actionHasAllOfTags";
      return (
        <IdChecklist
          label="Tags"
          items={flattenTree(tags).map(({ item, depth }) => ({ id: item.id, name: item.name, depth, icon: "tag" }))}
          selected={Array.isArray(r[key]) ? (r[key] as string[]) : []}
          onChange={(ids) => set({ [key]: ids })}
        />
      );
    }
    case "projectStatus":
      return (
        <Select
          label="Project status"
          value={String(r.actionHasProjectWithStatus)}
          onChange={(v) => set({ actionHasProjectWithStatus: v })}
          options={[
            ["active", "Active"],
            ["remaining", "Remaining"],
            ["onHold", "On hold"],
            ["completed", "Completed"],
            ["dropped", "Dropped"],
            ["stalled", "Stalled"],
            ["pending", "Pending"],
          ]}
        />
      );
    case "focus":
      return (
        <IdChecklist
          label="Projects and folders"
          items={[
            ...flattenTree(folders).map(({ item, depth }) => ({ id: item.id, name: item.name, depth, icon: "folder" })),
            ...projects.map((p) => ({ id: p.id, name: p.task.name, depth: 0, icon: "project-parallel" })),
          ]}
          selected={Array.isArray(r.actionWithinFocus) ? (r.actionWithinFocus as string[]) : []}
          onChange={(ids) => set({ actionWithinFocus: ids })}
        />
      );
    case "search":
      return (
        <input
          className="gambol-input"
          aria-label="Search terms"
          placeholder="Terms, separated by commas"
          defaultValue={Array.isArray(r.actionMatchingSearch) ? (r.actionMatchingSearch as string[]).join(", ") : ""}
          onBlur={(e) =>
            set({
              actionMatchingSearch: e.target.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
        />
      );
    default:
      return null;
  }
}

function RuleList({ rules, path, onRules, depth }: { rules: Rule[]; path: number[]; onRules: (fn: (rules: Rule[]) => Rule[]) => void; depth: number }) {
  return (
    <ol className="gambol-stack gambol-gap-sm">
      {rules.map((rule, i) => (
        <RuleNode key={`${path.join(".")}.${i}`} rule={rule} path={[...path, i]} onRules={onRules} depth={depth} first={i === 0} last={i === rules.length - 1} />
      ))}
    </ol>
  );
}

function AddRule({ onAdd, label = "Add rule" }: { onAdd: (r: Rule) => void; label?: string }) {
  return (
    <select
      className="gambol-input pb-input-auto pb-self-start"
      aria-label={label}
      value=""
      onChange={(e) => {
        if (e.target.value) onAdd(defaultRule(e.target.value as Exclude<RuleKind, "unknown">));
      }}
    >
      <option value="">+ {label}…</option>
      {RULE_KIND_LABELS.map((k) => (
        <option key={k.kind} value={k.kind}>
          {k.label}
        </option>
      ))}
    </select>
  );
}

function RuleNode({ rule, path, onRules, depth, first, last }: { rule: Rule; path: number[]; onRules: (fn: (rules: Rule[]) => Rule[]) => void; depth: number; first: boolean; last: boolean }) {
  const kind = ruleKind(rule);
  const disabled = isDisabled(rule);
  const r = inner(rule);
  const replace = (next: Rule | null) => onRules((rules) => updateAt(rules, path, () => next));
  return (
    <li data-testid="rule" data-rule-kind={kind} className={`gambol-card gambol-card-flat${disabled ? " pb-disabled" : ""}`}>
      <div className="gambol-card-body">
        <div className="gambol-cluster">
          <label className="gambol-check pb-rule-toggle">
            <input
              type="checkbox"
              className="gambol-checkbox"
              checked={!disabled}
              onChange={(e) => replace(setEnabled(rule, e.target.checked))}
              aria-label="Rule enabled"
            />
          </label>
          {kind === "unknown" ? (
            <span className="gambol-muted">Unsupported rule (kept)</span>
          ) : (
            <select
              className="gambol-input pb-input-auto"
              aria-label="Rule type"
              value={kind}
              onChange={(e) => replace(replaceInner(rule, defaultRule(e.target.value as Exclude<RuleKind, "unknown">)))}
            >
              {RULE_KIND_LABELS.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </select>
          )}
          {kind === "group" && (
            <Select
              label="Group matches"
              value={String(r.aggregateType ?? "any") as Aggregation}
              onChange={(v) => replace(replaceInner(rule, { ...r, aggregateType: v }))}
              options={[
                ["all", "All of"],
                ["any", "Any of"],
                ["none", "None of"],
              ]}
            />
          )}
          <span className="gambol-push" />
          <button type="button" className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-sm" aria-label="Move rule up" disabled={first} onClick={() => onRules((rules) => moveAt(rules, path, -1))}>
            <Icon name="arrow-up" />
          </button>
          <button type="button" className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-sm" aria-label="Move rule down" disabled={last} onClick={() => onRules((rules) => moveAt(rules, path, 1))}>
            <Icon name="arrow-down" />
          </button>
          <button type="button" className="gambol-btn gambol-btn-danger-quiet gambol-btn-icon gambol-btn-sm" aria-label="Remove rule" onClick={() => replace(null)}>
            <Icon name="trash" />
          </button>
        </div>
        {kind !== "group" && kind !== "unknown" && (
          <div>
            <RuleParams rule={rule} onChange={(next) => replace(next)} />
          </div>
        )}
        {kind === "group" && (
          <div className="gambol-stack pb-rule-group">
            <RuleList rules={Array.isArray(r.aggregateRules) ? (r.aggregateRules as Rule[]) : []} path={path} onRules={onRules} depth={depth + 1} />
            <AddRule
              label="Add rule to group"
              onAdd={(child) =>
                replace(replaceInner(rule, { ...r, aggregateRules: [...(Array.isArray(r.aggregateRules) ? (r.aggregateRules as Rule[]) : []), child] }))
              }
            />
          </div>
        )}
      </div>
    </li>
  );
}

/** Draft shown for `/perspectives/new/edit`; nothing is stored until Save. */
const NEW_PERSPECTIVE: Perspective = {
  id: "new",
  builtin: false,
  name: "New perspective",
  icon: "layers",
  color: CATEGORY_HEXES[5],
  favorite: true,
  rank: 0,
  aggregation: "all",
  rules: [{ actionAvailability: "available" }],
  presentation: { layout: "projects", grouping: "none", sorting: "manual", sidebar: "projects" },
  viewOptions: {},
};

export function PerspectiveEditorPage() {
  const { id = "" } = useParams();
  const { data: perspectives } = usePerspectives();
  if (id === "new") return <PerspectiveEditor key="new" perspective={NEW_PERSPECTIVE} perspectives={perspectives ?? []} isNew />;
  const perspective = perspectives?.find((p) => p.id === id);
  if (!perspectives) {
    return (
      <Workspace title="Loading…" icon="layers" inspector={false} canCleanUp={false} canCreate={false} canReorder={false}>
        <div className="gambol-empty" aria-busy="true">
          <span className="gambol-spinner" aria-hidden="true" />
          <p className="gambol-empty-text">Loading…</p>
        </div>
      </Workspace>
    );
  }
  if (!perspective) {
    return (
      <Workspace title="Perspective not found" icon="layers" inspector={false} canCleanUp={false} canCreate={false} canReorder={false}>
        <div className="gambol-empty">
          <p className="gambol-empty-text">Perspective not found.</p>
        </div>
      </Workspace>
    );
  }
  if (perspective.builtin) {
    return (
      <Workspace title={perspective.name} icon="layers" inspector={false} canCleanUp={false} canCreate={false} canReorder={false}>
        <div className="gambol-empty">
          <p className="gambol-empty-text">Built-in perspectives cannot be edited.</p>
        </div>
      </Workspace>
    );
  }
  return <PerspectiveEditor key={id} perspective={perspective} perspectives={perspectives} />;
}

function PerspectiveEditor({ perspective, perspectives, isNew = false }: { perspective: Perspective; perspectives: Perspective[]; isNew?: boolean }) {
  const id = perspective.id;
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(() => toDraft(perspective));
  const [dirty, setDirty] = useState(isNew);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const update = (patch: Partial<Draft>) => {
    setDraft({ ...draft, ...patch });
    setDirty(true);
  };
  const onRules = (fn: (rules: Rule[]) => Rule[]) => update({ rules: fn(draft.rules) });

  function save() {
    if (isNew) {
      const newPerspectiveId = newId();
      void actions.createPerspective({ id: newPerspectiveId, ...draft });
      toast("Perspective saved");
      navigate(`/perspectives/${encodeURIComponent(newPerspectiveId)}/edit`, { replace: true });
      return;
    }
    void actions.patchPerspective(id, { ...draft });
    setDirty(false);
    toast("Perspective saved");
  }

  function duplicate() {
    const copyId = newId();
    void actions.createPerspective({ id: copyId, ...draft, name: `${draft.name} copy` });
    navigate(`/perspectives/${encodeURIComponent(copyId)}/edit`);
  }

  function reorder(delta: -1 | 1) {
    const sorted = sortPerspectives(perspectives ?? []);
    const idx = sorted.findIndex((p) => p.id === id);
    const other = sorted[idx + delta];
    const me = sorted[idx];
    if (!other || !me) return;
    void actions.patchPerspective(me.id, { rank: other.rank });
    void actions.patchPerspective(other.id, { rank: me.rank });
  }

  const presentation = draft.presentation;
  const setPresentation = (patch: Partial<Presentation>) => update({ presentation: { ...presentation, ...patch } });
  const selectedCategory = categoryOfColor(draft.color);
  const colourToken = categoryToken(selectedCategory);

  return (
    <Workspace title={`Edit “${perspective.name}”`} icon={draft.icon} color={colourToken} inspector={false} canCleanUp={false} canCreate={false} canReorder={false}>
      <form
        className="gambol-page gambol-page-narrow"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <section className="gambol-card" aria-label="Perspective">
          <div className="gambol-card-body">
            <div className="gambol-stack">
              <div className="gambol-field">
                <label className="gambol-label" htmlFor="pb-perspective-name">
                  Name
                </label>
                <input
                  id="pb-perspective-name"
                  className="gambol-input"
                  value={draft.name}
                  onChange={(e) => update({ name: e.target.value })}
                  required
                  aria-label="Perspective name"
                />
              </div>
              <fieldset className="gambol-tiles" style={{ "--gambol-tint": colourToken } as CSSProperties}>
                <legend className="gambol-section-label">Icon</legend>
                {PERSPECTIVE_ICONS.map((icon) => (
                  <label key={icon} className="gambol-tile">
                    <input type="radio" name="pb-perspective-icon" aria-label={icon} checked={draft.icon === icon} onChange={() => update({ icon })} />
                    <Icon name={icon} />
                  </label>
                ))}
              </fieldset>
              <fieldset className="gambol-swatches">
                <legend className="gambol-section-label">Colour</legend>
                {CATEGORY_HEXES.map((hex, index) => (
                  <input
                    key={hex}
                    type="radio"
                    name="pb-perspective-colour"
                    className="gambol-swatch"
                    aria-label={`Colour ${index + 1}`}
                    style={{ "--gambol-swatch": categoryToken(index + 1) } as CSSProperties}
                    checked={selectedCategory === index + 1}
                    onChange={() => update({ color: hex })}
                  />
                ))}
              </fieldset>
              <label className="gambol-check">
                <input type="checkbox" className="gambol-checkbox" checked={draft.favorite} onChange={(e) => update({ favorite: e.target.checked })} />
                <Icon name="star" filled={draft.favorite} />
                Show in the perspectives bar (favourite)
              </label>
            </div>
          </div>
        </section>

        <section className="gambol-card" aria-label="Rules">
          <div className="gambol-card-body">
            <div className="gambol-stack">
              <div className="gambol-cluster">
                <h2 className="gambol-card-title">Actions matching</h2>
                <Select<Aggregation>
                  label="Top-level aggregation"
                  value={draft.aggregation}
                  onChange={(aggregation) => update({ aggregation })}
                  options={[
                    ["all", "all"],
                    ["any", "any"],
                    ["none", "none"],
                  ]}
                />
                <span>of these rules</span>
              </div>
              {draft.rules.length === 0 && <p className="gambol-muted">No rules: the perspective shows all remaining actions.</p>}
              <RuleList rules={draft.rules} path={[]} onRules={onRules} depth={0} />
              <AddRule onAdd={(r) => update({ rules: [...draft.rules, r] })} />
            </div>
          </div>
        </section>

        <section className="gambol-card" aria-label="Presentation">
          <div className="gambol-card-header">
            <h2 className="gambol-card-title">Presentation</h2>
          </div>
          <div className="gambol-card-body">
            <div className="gambol-form-row">
              <div className="gambol-field">
                <label className="gambol-label">Layout</label>
                <Select label="Layout" value={presentation.layout} onChange={(layout) => setPresentation({ layout })} options={[["projects", "Projects hierarchy"], ["flat", "Individual actions"]]} />
              </div>
              <div className="gambol-field">
                <label className="gambol-label">Sidebar</label>
                <Select label="Sidebar" value={presentation.sidebar} onChange={(sidebar) => setPresentation({ sidebar })} options={[["projects", "Projects"], ["tags", "Tags"], ["none", "None"]]} />
              </div>
              <div className="gambol-field">
                <label className="gambol-label">Group by</label>
                <Select
                  label="Group by"
                  value={presentation.grouping}
                  onChange={(grouping) => setPresentation({ grouping })}
                  options={[
                    ["none", "None"],
                    ["tag", "Tag"],
                    ["tagsCombined", "Tags (combined)"],
                    ["project", "Project"],
                    ["folder", "Folder"],
                    ["due", "Due date"],
                    ["defer", "Defer date"],
                    ["planned", "Planned date"],
                    ["completed", "Completed date"],
                    ["dropped", "Dropped date"],
                    ["added", "Added date"],
                    ["changed", "Changed date"],
                    ["flagged", "Flagged"],
                  ]}
                />
              </div>
              <div className="gambol-field">
                <label className="gambol-label">Sort by</label>
                <Select
                  label="Sort by"
                  value={presentation.sorting}
                  onChange={(sorting) => setPresentation({ sorting })}
                  options={[
                    ["manual", "Manual"],
                    ["due", "Due"],
                    ["defer", "Defer"],
                    ["planned", "Planned"],
                    ["completed", "Completed"],
                    ["added", "Added"],
                    ["changed", "Changed"],
                    ["flagged", "Flagged"],
                    ["duration", "Duration"],
                    ["name", "Name"],
                  ]}
                />
              </div>
            </div>
          </div>
        </section>

        <div className="pb-editor-actions">
          <button type="submit" className="gambol-btn gambol-btn-primary" disabled={!dirty}>
            Save
          </button>
          {isNew ? (
            <button
              type="button"
              className="gambol-btn"
              onClick={() => {
                // react-router records the in-app history index; a directly opened editor has nowhere to go back to.
                const state: unknown = window.history.state;
                const idx = state && typeof state === "object" && "idx" in state ? state.idx : 0;
                if (typeof idx === "number" && idx > 0) navigate(-1);
                else navigate("/", { replace: true });
              }}
            >
              Cancel
            </button>
          ) : (
            <>
              <button type="button" className="gambol-btn" onClick={() => navigate(`/perspectives/${encodeURIComponent(id)}`)}>
                View
              </button>
              <button type="button" className="gambol-btn" onClick={duplicate}>
                <Icon name="duplicate" /> Duplicate
              </button>
              <button type="button" className="gambol-btn gambol-btn-icon" aria-label="Move perspective up" onClick={() => reorder(-1)}>
                <Icon name="arrow-up" />
              </button>
              <button type="button" className="gambol-btn gambol-btn-icon" aria-label="Move perspective down" onClick={() => reorder(1)}>
                <Icon name="arrow-down" />
              </button>
              <span className="gambol-push" />
              <button type="button" className="gambol-btn gambol-btn-danger" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" /> Delete
              </button>
            </>
          )}
        </div>
      </form>
      {confirmDelete && (
        <Dialog
          title="Delete perspective?"
          role="alertdialog"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button type="button" className="gambol-btn" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="gambol-btn gambol-btn-danger"
                onClick={() => {
                  setConfirmDelete(false);
                  void actions.deletePerspective(id);
                  navigate("/");
                }}
              >
                Delete perspective
              </button>
            </>
          }
        >
          <p>“{perspective.name}” will be deleted. You can undo this.</p>
        </Dialog>
      )}
    </Workspace>
  );
}
