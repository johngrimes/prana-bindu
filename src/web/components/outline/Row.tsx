import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { OutlineRow, Settings, Tag, Task } from "../../../shared/schemas";
import { formatDateChip } from "../../lib/dates";
import { dragStarter, type DragSource } from "../../lib/dnd";
import { indentShortcut } from "../../lib/keys";
import { Icon } from "../Icons";
import { StatusCircle } from "./StatusCircle";

export interface RowCallbacks {
  onSelect(e: React.MouseEvent | React.KeyboardEvent): void;
  onToggleComplete(): void;
  onToggleFlag(): void;
  onToggleCollapse(): void;
  onStartEdit(): void;
  onCommitEdit(text: string, then?: "after" | "above" | "indent" | "outdent" | "stop"): void;
  onRemoveTag(tagId: string): void;
  onMenu(anchor: HTMLElement): void;
  onDelete(): void;
  dragSource(): DragSource | null;
}

const SWIPE_COMPLETE = 88;
const SWIPE_REVEAL = 132;

function DateChip({
  value,
  implied,
  tone,
  kind,
  icon,
  label,
  settings,
}: {
  value: string;
  implied: boolean;
  tone: "danger" | "warn" | "muted";
  kind?: "deferred";
  icon: string;
  label: string;
  settings: Settings;
}) {
  const toneClass = tone === "danger" ? " gambol-date-chip-overdue" : tone === "warn" ? " gambol-date-chip-soon" : "";
  const kindClass = kind === "deferred" ? " gambol-date-chip-deferred" : "";
  return (
    <span className={`gambol-date-chip${toneClass}${kindClass}${implied ? " gambol-date-chip-implied" : ""}`} title={label}>
      <Icon name={icon} small />
      <span>
        <span className="gambol-visually-hidden">{label} </span>
        {formatDateChip(value, settings)}
      </span>
    </span>
  );
}

function TitleEditor({ initial, onCommit, label }: { initial: string; onCommit: RowCallbacks["onCommitEdit"]; label: string }) {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const commit = (then?: Parameters<RowCallbacks["onCommitEdit"]>[1]) => {
    if (done.current) return;
    // Indent/outdent keep editing the same row, so the editor stays live for the next commit.
    if (then !== "indent" && then !== "outdent") done.current = true;
    onCommit(text, then);
  };
  return (
    <input
      className="gambol-tree-title-input"
      aria-label={label}
      data-testid="row-title-input"
      value={text}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => commit()}
      onKeyDown={(e) => {
        e.stopPropagation();
        const indent = indentShortcut(e);
        if (indent) {
          e.preventDefault();
          commit(indent);
        } else if (e.key === "Enter") {
          e.preventDefault();
          commit(e.shiftKey ? "stop" : e.metaKey || e.ctrlKey ? "stop" : "after");
        } else if (e.key === "Escape") {
          e.preventDefault();
          commit("stop");
        } else if (e.key === "Tab") {
          e.preventDefault();
          commit(e.shiftKey ? "outdent" : "indent");
        }
      }}
    />
  );
}

/** Outline row for a task, project or folder (docs/spec.md §3 Row). */
export function Row({
  row,
  title,
  subtitle,
  depth,
  selected,
  editing,
  hasChildren,
  reordering,
  leaving,
  collapsed,
  showProject,
  settings,
  tags,
  dropState,
  revealed,
  onReveal,
  cb,
}: {
  row: OutlineRow;
  title: string;
  subtitle?: string;
  depth: number;
  selected: boolean;
  editing: boolean;
  hasChildren: boolean;
  /** Reorder mode: actions show a drag grip at the trailing edge. */
  reordering: boolean;
  /** Clean Up will remove this row from the view; it is muted until then. */
  leaving: boolean;
  collapsed: boolean;
  showProject: boolean;
  settings: Settings;
  tags: Map<string, Tag>;
  dropState: "before" | "after" | "inside" | null;
  revealed: boolean;
  onReveal(open: boolean): void;
  cb: RowCallbacks;
}) {
  const task: Task | undefined = row.kind === "task" ? row.task : row.kind === "project" ? row.project?.task : undefined;
  const isProject = row.kind === "project";
  const isFolder = row.kind === "folder";
  // Live swipe offset while a touch swipe is in progress; otherwise the row rests at 0 or revealed.
  const [swipeDx, setSwipeDx] = useState<number | null>(null);
  const dx = swipeDx ?? (revealed ? -SWIPE_REVEAL : 0);
  const swipe = useRef<{ x: number; y: number; id: number; horizontal: boolean | null } | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const swiped = useRef(false);

  useEffect(() => {
    if (selected && !editing && rowRef.current && document.activeElement !== rowRef.current) {
      const active = document.activeElement;
      // Follow the keyboard selection without stealing focus from fields elsewhere.
      if (!active || active === document.body || active.closest("[data-outline]")) rowRef.current.focus({ preventScroll: false });
    }
  }, [selected, editing]);

  const completed = !!task && (task.completed !== null || task.effectiveCompleted);
  const dropped = !!task && (task.dropped !== null || task.effectiveDropped);
  const stateParts: string[] = [];
  if (completed) stateParts.push("completed");
  else if (dropped) stateParts.push("dropped");
  else if (task?.status === "blocked") stateParts.push("blocked");
  else if (isProject && row.project?.effectiveStatus === "onHold") stateParts.push("dimmed");
  if (leaving) stateParts.push("leaving");
  if (swipeDx !== null) stateParts.push("swiping");
  const rowState = stateParts.length > 0 ? stateParts.join(" ") : undefined;
  const taskTags = task ? task.tagIds.map((id) => tags.get(id)).filter((t): t is Tag => !!t) : [];
  const hasMeta =
    !!task &&
    (!!subtitle ||
      (showProject && !isProject && !!(task.projectName || task.inInbox)) ||
      taskTags.length > 0 ||
      !!task.effectiveDueDate ||
      !!(task.deferred && task.effectiveDeferDate) ||
      !!task.repeat ||
      !!task.note.trim() ||
      task.attachmentCount > 0 ||
      (isProject && !!row.project));

  const onPointerDown = (e: React.PointerEvent) => {
    swiped.current = false;
    if (e.pointerType === "touch" && task && !editing && !(e.target as HTMLElement).closest("[data-drag-handle]")) {
      swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId, horizontal: null };
    }
    dragStarter(cb.dragSource)(e);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = swipe.current;
    if (!s || s.id !== e.pointerId) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (s.horizontal === null && Math.hypot(mx, my) > 10) s.horizontal = Math.abs(mx) > Math.abs(my) * 1.2;
    if (s.horizontal) setSwipeDx(Math.max(-SWIPE_REVEAL - 30, Math.min(SWIPE_COMPLETE + 40, mx + (revealed ? -SWIPE_REVEAL : 0))));
  };
  const onPointerUp = () => {
    const s = swipe.current;
    swipe.current = null;
    if (!s?.horizontal) return;
    swiped.current = true;
    setSwipeDx(null);
    if (dx >= SWIPE_COMPLETE) {
      onReveal(false);
      cb.onToggleComplete();
    } else onReveal(dx <= -SWIPE_REVEAL / 2);
  };

  const style = {
    "--gambol-depth": Math.min(depth, 12),
    "--gambol-swipe": `${dx}px`,
    touchAction: "pan-y",
  } as CSSProperties;

  return (
    <div
      data-testid={isProject ? "project-row" : isFolder ? "folder-row" : "row"}
      data-row-id={row.id}
      data-status={task?.status}
      data-leaving={leaving || undefined}
    >
      <div
        ref={rowRef}
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={selected}
        aria-expanded={hasChildren ? !collapsed : undefined}
        aria-label={title || "Untitled"}
        tabIndex={selected ? 0 : -1}
        data-drop-kind="row"
        data-drop-id={row.id}
        data-drop-modes={isFolder ? "inside" : isProject ? "inside" : "before,after,inside"}
        data-drop={dropState ?? undefined}
        data-state={rowState}
        style={style}
        className="gambol-tree-row"
        onClick={(e) => {
          if (swiped.current) {
            swiped.current = false;
            return;
          }
          if (revealed) {
            onReveal(false);
            return;
          }
          cb.onSelect(e);
        }}
        onDoubleClick={(e) => {
          e.preventDefault();
          cb.onStartEdit();
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          swipe.current = null;
          setSwipeDx(null);
        }}
      >
        {task && (dx !== 0 || revealed) && (
          <div className="gambol-tree-swipe" aria-hidden={!revealed}>
            <div className="gambol-tree-swipe-lead">
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  onReveal(false);
                  cb.onToggleComplete();
                }}
              >
                <Icon name="check" />
                Complete
              </button>
            </div>
            <div className="gambol-tree-swipe-trail">
              <button
                type="button"
                tabIndex={-1}
                className="gambol-tree-swipe-flag"
                onClick={() => {
                  onReveal(false);
                  cb.onToggleFlag();
                }}
              >
                <Icon name="flag" />
                {task.flagged ? "Unflag" : "Flag"}
              </button>
              <button
                type="button"
                tabIndex={-1}
                className="gambol-tree-swipe-delete"
                onClick={() => {
                  onReveal(false);
                  cb.onDelete();
                }}
              >
                <Icon name="trash" />
                Delete
              </button>
            </div>
          </div>
        )}
        <div className="gambol-tree-content">
          {hasChildren && (
            <button
              type="button"
              className="gambol-disclosure"
              aria-expanded={!collapsed}
              aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
              onClick={(e) => {
                e.stopPropagation();
                cb.onToggleCollapse();
              }}
            >
              <Icon name="chevron-right" small />
            </button>
          )}
          {task ? (
            <StatusCircle task={task} onToggle={cb.onToggleComplete} label={title || "Untitled"} project={isProject} />
          ) : (
            <span className="pb-tree-glyph" aria-hidden="true">
              <Icon name={isFolder ? "folder" : "tag"} />
            </span>
          )}
          <div className="gambol-tree-body">
            {editing ? (
              <TitleEditor initial={title} onCommit={cb.onCommitEdit} label={`Title of ${title || "new item"}`} />
            ) : (
              <span
                data-testid="row-title"
                className={`gambol-tree-title${isProject || isFolder ? " gambol-tree-title-strong" : ""}`}
                onClick={(e) => {
                  if (selected && !e.shiftKey && !e.metaKey && !e.ctrlKey && window.matchMedia("(min-width: 48rem)").matches) {
                    e.stopPropagation();
                    cb.onStartEdit();
                  }
                }}
              >
                {title || "Untitled"}
              </span>
            )}
            {hasMeta && task && (
              <span className="gambol-tree-meta">
                {subtitle && <span className="gambol-truncate">{subtitle}</span>}
                {showProject && !isProject && (task.projectName || task.inInbox) && (
                  <span className="gambol-truncate" data-testid="row-project">
                    <Icon name={task.inInbox ? "inbox" : "project-parallel"} small />
                    <span className="gambol-truncate">{task.inInbox ? "Inbox" : task.projectName}</span>
                  </span>
                )}
                {taskTags.map((t) => (
                  <span key={t.id} className="gambol-chip gambol-chip-accent" data-testid="tag-pill">
                    <span>{t.name}</span>
                    <button
                      type="button"
                      data-no-drag
                      className="gambol-chip-remove"
                      aria-label={`Remove tag ${t.name} from ${title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        cb.onRemoveTag(t.id);
                      }}
                    >
                      <Icon name="close" small />
                    </button>
                  </span>
                ))}
                {task.effectiveDueDate && (
                  <DateChip
                    value={task.effectiveDueDate}
                    implied={!task.dueDate}
                    tone={task.overdue ? "danger" : task.dueSoon ? "warn" : "muted"}
                    icon="clock"
                    label="Due"
                    settings={settings}
                  />
                )}
                {task.deferred && task.effectiveDeferDate && (
                  <DateChip
                    value={task.effectiveDeferDate}
                    implied={!task.deferDate}
                    tone="muted"
                    kind="deferred"
                    icon="calendar"
                    label="Deferred until"
                    settings={settings}
                  />
                )}
                {task.repeat && (
                  <span>
                    <Icon name="repeat" small title="Repeats" />
                  </span>
                )}
                {task.note.trim() && (
                  <span>
                    <Icon name="note" small title="Has note" />
                  </span>
                )}
                {task.attachmentCount > 0 && (
                  <span>
                    <Icon name="paperclip" small title={`${task.attachmentCount} attachments`} />
                  </span>
                )}
                {isProject && row.project && (
                  <span>
                    <Icon
                      name={row.project.type === "sequential" ? "project-sequential" : row.project.type === "singleActions" ? "project-single" : "project-parallel"}
                      small
                    />
                    <span>{row.project.status === "onHold" ? "On hold" : row.project.status === "active" ? `${row.project.remainingCount} remaining` : row.project.status}</span>
                  </span>
                )}
              </span>
            )}
          </div>
          {task && (
            <div className="gambol-tree-actions">
              <button
                type="button"
                data-no-drag
                className={`gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-sm gambol-btn-flag${!task.flagged && task.effectiveFlagged ? " pb-flag-inherited" : ""}${!task.flagged && !task.effectiveFlagged ? " gambol-hide-narrow" : ""}`}
                aria-label={task.flagged ? `Unflag ${title}` : `Flag ${title}`}
                aria-pressed={task.flagged}
                onClick={(e) => {
                  e.stopPropagation();
                  cb.onToggleFlag();
                }}
              >
                <Icon name="flag" filled={task.flagged} />
              </button>
              <button
                type="button"
                data-no-drag
                className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-sm gambol-hide-narrow"
                aria-label={`More actions for ${title}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation();
                  cb.onMenu(e.currentTarget);
                }}
              >
                <Icon name="more" />
              </button>
              {reordering && row.kind === "task" && (
                <span
                  data-drag-handle
                  className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-sm gambol-tree-grip"
                  aria-hidden="true"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Icon name="grip" />
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
