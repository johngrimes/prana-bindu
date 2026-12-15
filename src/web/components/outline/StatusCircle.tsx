import type { Task } from "../../../shared/schemas";
import { Icon } from "../Icons";

/** Visual state of a task's status mark (docs/spec.md §3 row), using Gambol mark states. */
export function circleState(task: Task): string {
  if (task.completed || task.effectiveCompleted) return "completed";
  if (task.dropped || task.effectiveDropped) return "dropped";
  if (task.overdue) return "overdue";
  if (task.dueSoon) return "due-soon";
  if (task.effectiveFlagged) return "flagged";
  if (task.blocked) return "blocked";
  if (task.repeat) return "repeating";
  if (task.firstAvailable) return "next";
  return "available";
}

export function StatusCircle({
  task,
  onToggle,
  label,
  project = false,
  className = "",
}: {
  task: Task;
  onToggle: () => void;
  label: string;
  project?: boolean;
  className?: string;
}) {
  const state = circleState(task);
  const done = state === "completed";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`Complete ${label}`}
      data-state={state}
      data-testid="status-circle"
      className={`gambol-mark${project ? " gambol-mark-square" : ""}${className ? ` ${className}` : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {task.repeat && state !== "repeating" && !done && (
        <span className="gambol-mark-badge">
          <Icon name="repeat" />
        </span>
      )}
    </button>
  );
}
