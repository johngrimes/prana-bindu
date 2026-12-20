import { ui } from "../lib/ui";
import { Dialog } from "./Overlay";

const SECTIONS: Array<{ title: string; keys: Array<[string, string]> }> = [
  {
    title: "Global",
    keys: [
      ["C", "Quick entry"],
      ["N", "New item in current location"],
      ["O", "Quick open"],
      ["P", "Perspectives"],
      ["V", "View options"],
      ["K", "Clean up"],
      ["S", "Refresh"],
      ["/", "Search"],
      ["Z / ⌘Z", "Undo"],
      ["⇧Z / ⌘⇧Z", "Redo"],
      ["⇧S", "Toggle sidebar"],
      ["⇧I", "Toggle inspector"],
      ["?", "Keyboard shortcuts"],
    ],
  },
  {
    title: "Outline",
    keys: [
      ["↑ / ↓", "Move selection"],
      ["⇧↑ / ⇧↓", "Extend selection"],
      ["← / →", "Collapse / expand"],
      ["Enter", "New item after selection"],
      ["⇧Enter", "New item above"],
      ["E, Tab, ⌘Enter", "Edit title"],
      ["'", "Edit note"],
      ["] / [, ⌘] / ⌘[", "Indent / outdent"],
      ["} / {", "Add child / add outdented item"],
      ["G / U", "Group / ungroup"],
      ["⇧← / ⇧→", "Move item out / in"],
      ["⌥⇧↑ / ⌥⇧↓", "Move item up / down"],
      ["Space", "Complete / uncomplete"],
      ["F", "Toggle flag"],
      ["⌫ / Delete", "Delete selection"],
      ["Esc", "Stop editing / clear selection / end reorder"],
    ],
  },
  {
    title: "Review",
    keys: [
      ["⌘⇧R", "Mark reviewed"],
      ["⌘⌥↑ / ⌘⌥↓", "Previous / next project"],
    ],
  },
];

export function ShortcutsSheet() {
  return (
    <Dialog title="Keyboard shortcuts" onClose={() => ui.set({ shortcuts: false })} wide>
      <div className="gambol-shortcuts">
        {SECTIONS.map((s) => (
          <section key={s.title} className="gambol-shortcuts-group" aria-labelledby={`pb-shortcuts-${s.title}`}>
            <h3 className="gambol-section-label" id={`pb-shortcuts-${s.title}`}>
              {s.title}
            </h3>
            <dl>
              {s.keys.map(([k, label]) => (
                <div key={k}>
                  <dt>{label}</dt>
                  <dd>
                    <kbd>{k}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="gambol-muted">Single-key shortcuts are ignored while typing in a field.</p>
    </Dialog>
  );
}
