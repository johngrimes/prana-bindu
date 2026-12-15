import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { Task } from "../../shared/schemas";
import { actions, useSearch, useSettingsValue } from "../api/queries";
import { Icon } from "../components/Icons";
import { Highlight } from "../components/SmartMatch";
import { StatusCircle } from "../components/outline/StatusCircle";
import { Workspace } from "../components/Workspace";
import { formatDateChip } from "../lib/dates";
import { matchRanges } from "../lib/fuzzy";
import { useStore } from "../lib/store";
import { showInspector, ui } from "../lib/ui";

function noteSnippet(note: string, query: string): string | null {
  const ranges = matchRanges(note, query);
  const first = ranges[0];
  if (!first) return null;
  const start = Math.max(0, first[0] - 40);
  return `${start > 0 ? "…" : ""}${note.slice(start, start + 140).replace(/\s+/g, " ")}${start + 140 < note.length ? "…" : ""}`;
}

function TaskResult({ task, query }: { task: Task; query: string }) {
  const settings = useSettingsValue();
  const selected = useStore(ui, (s) => s.selection.includes(task.id));
  const snippet = noteSnippet(task.note, query);
  const completed = task.completed !== null || task.dropped !== null;
  return (
    <li
      className="gambol-list-item"
      aria-selected={selected}
      data-testid="search-task"
      onClick={() => {
        ui.set({ selection: [task.id], anchor: task.id });
        showInspector();
      }}
    >
      <span className="gambol-list-lead">
        <StatusCircle task={task} label={task.name} onToggle={() => void actions.complete(task.id, task.completed === null)} />
      </span>
      <div className="gambol-list-body">
        <p className={`gambol-list-title${completed ? " pb-done" : ""}`}>
          <Highlight text={task.name || "Untitled"} ranges={matchRanges(task.name, query)} />
        </p>
        {snippet && (
          <p className="gambol-list-meta">
            <Highlight text={snippet} ranges={matchRanges(snippet, query)} />
          </p>
        )}
        <p className="gambol-list-meta">
          <span>{task.inInbox ? "Inbox" : (task.projectName ?? "")}</span>
          {task.effectiveDueDate && (
            <span className={task.overdue ? "pb-overdue" : task.dueSoon ? "pb-due-soon" : undefined}>
              {" "}
              Due {formatDateChip(task.effectiveDueDate, settings)}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [text, setText] = useState(q);
  const [availability, setAvailability] = useState("remaining");
  const { data, isFetching } = useSearch(q, availability);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (text !== q) setParams(text ? { q: text } : {}, { replace: true });
    }, 200);
    return () => window.clearTimeout(t);
  }, [text, q, setParams]);

  const total = data ? data.tasks.length + data.projects.length + data.folders.length + data.tags.length : 0;

  return (
    <Workspace title="Search" icon="search" color="var(--color-category-5)" canCleanUp={false} canReorder={false}>
      <div className="gambol-subbar">
        <div className="gambol-toolbar">
          <div className="gambol-input-group" role="search">
            <Icon name="search" className="gambol-input-group-icon" />
            <input
              id="pb-search-input"
              type="search"
              className="gambol-input"
              placeholder="Search tasks, notes, projects, folders and tags"
              aria-label="Search"
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="gambol-segmented" role="group" aria-label="Filter">
            {[
              ["available", "Available"],
              ["remaining", "Remaining"],
              ["all", "Everything"],
            ].map(([value, label]) => (
              <button key={value} type="button" aria-pressed={availability === value} onClick={() => setAvailability(value ?? "remaining")}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {!q && (
        <div className="gambol-empty">
          <p className="gambol-empty-text">Type to search names and notes.</p>
        </div>
      )}
      {q && data && total === 0 && !isFetching && (
        <div className="gambol-empty">
          <p className="gambol-empty-text">No matches for “{q}”</p>
        </div>
      )}
      {q && data && (
        <div className="pb-search-results" aria-live="polite">
          {data.projects.length > 0 && (
            <section aria-label="Projects" className="pb-search-section">
              <h2 className="gambol-section-label">Projects</h2>
              <ul className="gambol-list">
                {data.projects.map((p) => (
                  <li key={p.id} className="gambol-list-item gambol-list-item-link">
                    <span className="gambol-list-lead">
                      <Icon name="project-parallel" />
                    </span>
                    <div className="gambol-list-body">
                      <Link to={`/projects?project=${encodeURIComponent(p.id)}`} className="gambol-list-title">
                        <Highlight text={p.task.name} ranges={matchRanges(p.task.name, q)} />
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.folders.length > 0 && (
            <section aria-label="Folders" className="pb-search-section">
              <h2 className="gambol-section-label">Folders</h2>
              <ul className="gambol-list">
                {data.folders.map((f) => (
                  <li key={f.id} className="gambol-list-item gambol-list-item-link">
                    <span className="gambol-list-lead">
                      <Icon name="folder" />
                    </span>
                    <div className="gambol-list-body">
                      <Link to={`/projects?folder=${encodeURIComponent(f.id)}`} className="gambol-list-title">
                        <Highlight text={f.name} ranges={matchRanges(f.name, q)} />
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.tags.length > 0 && (
            <section aria-label="Tags" className="pb-search-section">
              <h2 className="gambol-section-label">Tags</h2>
              <ul className="gambol-list">
                {data.tags.map((t) => (
                  <li key={t.id} className="gambol-list-item gambol-list-item-link">
                    <span className="gambol-list-lead">
                      <Icon name="tag" />
                    </span>
                    <div className="gambol-list-body">
                      <Link to={`/tags?tag=${encodeURIComponent(t.id)}`} className="gambol-list-title">
                        <Highlight text={t.name} ranges={matchRanges(t.name, q)} />
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.tasks.length > 0 && (
            <section aria-label="Actions" className="pb-search-section">
              <h2 className="gambol-section-label">Actions</h2>
              <ul className="gambol-list">
                {data.tasks.map((t) => (
                  <TaskResult key={t.id} task={t} query={q} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Workspace>
  );
}
