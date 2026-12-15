import { useState } from "react";
import { actions, useFolders, useProjects, useSettingsValue, useTags } from "../api/queries";
import { formatDateTime } from "../lib/dates";
import { newId } from "../lib/drafts";
import { projectChoices, tagChoices } from "../lib/entities";
import { resolveDateInput } from "../lib/optimistic";
import { ui } from "../lib/ui";
import { Icon } from "./Icons";
import { Dialog } from "./Overlay";
import { SmartMatch } from "./SmartMatch";
import { toast } from "./Toasts";

/** Quick entry (C): adds an item to the inbox, or to the start of the chosen project. */
export function QuickEntry() {
  const settings = useSettingsValue();
  const { data: projects } = useProjects();
  const { data: folders } = useFolders();
  const { data: tags } = useTags();
  const [name, setName] = useState("");
  const [project, setProject] = useState<{ id: string; name: string } | null>(null);
  const [tagList, setTagList] = useState<Array<{ id: string; name: string }>>([]);
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [dueError, setDueError] = useState<string | null>(null);
  const close = () => ui.set({ quickEntry: false });
  const duePreview = due.trim() ? resolveDateInput(due, "due", settings) : null;

  function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (!name.trim()) return;
    // Parse the due date before closing so a fast save never loses it, and send the parsed date, so a queued
    // or retried save cannot resolve "tomorrow" differently.
    if (duePreview === undefined) {
      setDueError("Unable to parse date");
      return;
    }
    void actions.createTask({
      id: newId(),
      name: name.trim(),
      note: note || undefined,
      flagged,
      dueDate: duePreview,
      tagIds: tagList.map((t) => t.id),
      ...(project ? { projectId: project.id, position: "start" as const } : { inbox: true }),
    });
    toast(project ? `Added to ${project.name}` : "Added to inbox");
    close();
  }

  function createTag(tagName: string) {
    const id = newId();
    void actions.createTag({ id, name: tagName });
    setTagList((list) => [...list, { id, name: tagName }]);
  }

  function createProject(projectName: string) {
    const id = newId();
    void actions.createProject({ id, name: projectName, type: "parallel" });
    setProject({ id, name: projectName });
  }

  const dueState = dueError || duePreview === undefined ? "error" : "ok";
  const hasDueHint = !!due.trim() || !!dueError;

  return (
    <Dialog
      title={project ? project.name : "Inbox"}
      onClose={close}
      testId="quick-entry"
      footer={
        <>
          <button type="button" className="gambol-btn" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="pb-quick-entry" className="gambol-btn gambol-btn-primary" disabled={!name.trim()}>
            Save
          </button>
        </>
      }
    >
      <form
        id="pb-quick-entry"
        onSubmit={save}
        className="gambol-stack"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
        }}
      >
        <div className="gambol-field">
          <div className="gambol-row">
            <input
              className="gambol-input"
              aria-label="Title"
              placeholder="New item"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-flag"
              aria-label={flagged ? "Unflag" : "Flag"}
              aria-pressed={flagged}
              onClick={() => setFlagged((f) => !f)}
            >
              <Icon name="flag" filled={flagged} />
            </button>
          </div>
        </div>
        <div className="pb-field-row">
          <div className="gambol-form-row">
            <div className="gambol-field">
              <span className="gambol-label">Project</span>
              {project ? (
                <div className="gambol-input-group">
                  <input className="gambol-input" readOnly value={project.name} aria-label="Project" />
                  <button type="button" className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-sm gambol-input-group-end" aria-label="Clear project" onClick={() => setProject(null)}>
                    <Icon name="close" small />
                  </button>
                </div>
              ) : (
                <SmartMatch
                  label="Project"
                  placeholder="Inbox"
                  items={projectChoices(projects, folders)}
                  onPick={(p) => setProject({ id: p.id, name: p.name })}
                  onCreate={createProject}
                />
              )}
            </div>
            <div className="gambol-field">
              <label className="gambol-label" htmlFor="pb-qe-due">
                Due
              </label>
              <input
                id="pb-qe-due"
                className="gambol-input"
                placeholder="e.g. fri 5pm"
                value={due}
                aria-invalid={dueState === "error" && hasDueHint ? true : undefined}
                aria-describedby="pb-qe-due-preview"
                onChange={(e) => {
                  setDue(e.target.value);
                  setDueError(null);
                }}
              />
            </div>
          </div>
          <output id="pb-qe-due-preview" className="gambol-parse" data-state={hasDueHint ? dueState : undefined}>
            {dueError ?? (duePreview === undefined ? (hasDueHint ? "Unable to parse date" : "") : formatDateTime(duePreview, settings))}
          </output>
        </div>
        <div className="gambol-field">
          <span className="gambol-label">Tags</span>
          {tagList.length > 0 && (
            <div className="gambol-cluster" role="list" aria-label="Selected tags">
              {tagList.map((t) => (
                <span key={t.id} className="gambol-chip gambol-chip-accent" role="listitem">
                  <span>{t.name}</span>
                  <button type="button" className="gambol-chip-remove" aria-label={`Remove tag ${t.name}`} onClick={() => setTagList((l) => l.filter((x) => x.id !== t.id))}>
                    <Icon name="close" small />
                  </button>
                </span>
              ))}
            </div>
          )}
          <SmartMatch
            label="Add tag"
            placeholder="Add tag"
            items={tagChoices(tags, tagList.map((t) => t.id))}
            onPick={(t) => setTagList((l) => [...l, { id: t.id, name: t.name }])}
            onCreate={createTag}
          />
        </div>
        {showNote ? (
          <div className="gambol-field">
            <label className="gambol-label" htmlFor="pb-qe-note">
              Note
            </label>
            <textarea id="pb-qe-note" className="gambol-input" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        ) : (
          <button type="button" className="gambol-btn gambol-btn-link pb-self-start" onClick={() => setShowNote(true)}>
            Add note
          </button>
        )}
      </form>
    </Dialog>
  );
}
