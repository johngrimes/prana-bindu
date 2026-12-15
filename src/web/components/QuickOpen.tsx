import { useState } from "react";
import { useNavigate } from "react-router";
import type { QuickOpenResult } from "../../shared/schemas";
import { usePerspectives, useQuickOpen } from "../api/queries";
import { perspectivePath } from "../lib/perspectives";
import { ui } from "../lib/ui";
import { Icon } from "./Icons";
import { Dialog } from "./Overlay";
import { Highlight } from "./SmartMatch";

const TYPE_ICON: Record<QuickOpenResult["type"], string> = {
  perspective: "layers",
  folder: "folder",
  project: "project-parallel",
  tag: "tag",
};

/** Quick open (O): fuzzy jump to a perspective, folder, project or tag. */
export function QuickOpen() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const { data: results = [] } = useQuickOpen(q);
  const { data: perspectives = [] } = usePerspectives();
  const close = () => ui.set({ quickOpen: false });

  function open(r: QuickOpenResult | undefined) {
    if (!r) return;
    close();
    if (r.type === "perspective") {
      const p = perspectives.find((x) => x.id === r.id);
      navigate(p ? perspectivePath(p) : `/perspectives/${encodeURIComponent(r.id)}`);
    } else if (r.type === "project") navigate(`/projects?project=${encodeURIComponent(r.id)}`);
    else if (r.type === "folder") navigate(`/projects?folder=${encodeURIComponent(r.id)}`);
    else navigate(`/tags?tag=${encodeURIComponent(r.id)}`);
  }

  return (
    <Dialog title="Quick open" onClose={close} hideTitle command testId="quick-open">
      <div className="gambol-command-search">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Perspective, folder, project or tag"
          aria-label="Quick open"
          role="combobox"
          aria-expanded={results.length > 0}
          aria-controls="pb-quick-open-list"
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(results.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              open(results[active]);
            }
          }}
        />
      </div>
      <ul id="pb-quick-open-list" role="listbox" aria-label="Matches" className="gambol-listbox">
        {results.map((r, i) => (
          <li
            key={`${r.type}:${r.id}`}
            role="option"
            aria-selected={i === active}
            id={`pb-quick-open-${i}`}
            className="gambol-option"
            onClick={() => open(r)}
            onMouseEnter={() => setActive(i)}
          >
            <Icon name={TYPE_ICON[r.type]} />
            <span>
              <Highlight text={r.name} ranges={r.matches} />
            </span>
            <span className="gambol-option-meta">{r.type}</span>
          </li>
        ))}
      </ul>
      {q && results.length === 0 && <p className="gambol-listbox-empty" role="status">No matches</p>}
      <div className="gambol-dialog-footer">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> to move, <kbd>Enter</kbd> to open
        </span>
      </div>
    </Dialog>
  );
}
