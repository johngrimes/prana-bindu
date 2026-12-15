import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useHistory } from "../api/queries";
import { cleanUp, redo, signOut, undo } from "../lib/commands";
import { useStore } from "../lib/store";
import { outline, ui } from "../lib/ui";
import { useStalled } from "../lib/writes";
import { Icon } from "./Icons";
import { Drawer, MenuItem, Popover } from "./Overlay";
import { Inspector } from "./inspector/Inspector";

/** Visible labels follow Gambol's sentence case even when the journal stores Title Case. */
function sentenceCase(label: string): string {
  return label.length === 0 ? label : `${label[0]!.toUpperCase()}${label.slice(1).toLowerCase()}`;
}

function HeaderButton({
  icon,
  label,
  onClick,
  disabled,
  pressed,
  shortcut,
  className = "",
  buttonRef,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  shortcut?: string;
  className?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`gambol-btn gambol-btn-quiet gambol-btn-icon ${className}`}
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}

/**
 * Page frame for every signed-in view: Gambol workspace panes, header actions (docs/spec.md §2), optional sidebar
 * (column on wide screens, drawer below), content, and the inspector (column or full-screen sheet). `footer` is the
 * phone's sticky action bar.
 */
export function Workspace({
  title,
  icon,
  color,
  sidebar,
  sidebarTitle,
  viewOptions,
  children,
  inspector = true,
  canCleanUp = true,
  canCreate = true,
  canReorder = true,
  contentLabel,
  footer,
}: {
  title: string;
  icon: string;
  color?: string;
  sidebar?: ReactNode;
  sidebarTitle?: string;
  viewOptions?: ReactNode;
  children: ReactNode;
  inspector?: boolean;
  canCleanUp?: boolean;
  canCreate?: boolean;
  /** The page shows an outline whose actions can be dragged (Reorder in the menus). */
  canReorder?: boolean;
  contentLabel?: string;
  footer?: ReactNode;
}) {
  const navigate = useNavigate();
  const sidebarOpen = useStore(ui, (s) => s.sidebarOpen);
  const inspectorOpen = useStore(ui, (s) => s.inspectorOpen);
  const drawerOpen = useStore(ui, (s) => s.drawerOpen);
  const viewOptionsOpen = useStore(ui, (s) => s.viewOptions);
  const appMenu = useStore(ui, (s) => s.appMenu);
  const reordering = useStore(ui, (s) => s.reordering);
  const { data: history } = useHistory();
  const stalled = useStalled();
  const viewBtnDesktop = useRef<HTMLButtonElement>(null);
  const viewBtnMobile = useRef<HTMLButtonElement>(null);
  const menuBtnDesktop = useRef<HTMLButtonElement>(null);
  const menuBtnMobile = useRef<HTMLButtonElement>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const isPhone = () => window.matchMedia("(max-width: 48rem)").matches;
  const newItem = () => {
    const o = outline();
    if (o) o.newItem();
    else ui.set({ quickEntry: true });
  };
  // V on a page without view options would leave an invisible overlay that suspends every shortcut.
  const hasViewOptions = !!viewOptions;
  useEffect(() => {
    if (viewOptionsOpen && !hasViewOptions) ui.set({ viewOptions: false });
  }, [viewOptionsOpen, hasViewOptions]);

  const undoLabel = history?.undoLabel ? `Undo ${sentenceCase(history.undoLabel)}` : "Undo";
  const redoLabel = history?.redoLabel ? `Redo ${sentenceCase(history.redoLabel)}` : "Redo";

  return (
    <>
      {sidebar && sidebarOpen && (
        <aside aria-label={sidebarTitle ?? "Sidebar"} className="gambol-workspace-sidebar">
          {sidebar}
        </aside>
      )}
      <main id="main" tabIndex={-1} aria-label={contentLabel ?? title} className="gambol-workspace-main">
        <header className="gambol-topbar">
          {sidebar && (
            <button
              type="button"
              className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-hide-wide"
              aria-label="Show sidebar"
              onClick={() => ui.set({ drawerOpen: true })}
            >
              <Icon name="sidebar" />
            </button>
          )}
          {sidebar && (
            <HeaderButton
              icon="sidebar"
              label="Toggle sidebar"
              shortcut="⇧S"
              className="gambol-hide-narrow"
              pressed={sidebarOpen}
              onClick={() => ui.set((s) => ({ sidebarOpen: !s.sidebarOpen }))}
            />
          )}
          <HeaderButton
            icon="menu"
            label="Perspectives"
            shortcut="P"
            className="gambol-hide-narrow gambol-hide-bar-narrow"
            onClick={() => ui.set({ perspectivesMenu: true })}
          />
          <h1 className="gambol-topbar-title" style={color ? ({ "--gambol-tint": color } as CSSProperties) : undefined}>
            <Icon name={icon} /> <span>{title}</span>
          </h1>
          {stalled && (
            <span role="status" className="gambol-status-pill" data-testid="saving">
              <span className="gambol-status-pill-text">Saving…</span>
            </span>
          )}
          {reordering && (
            <button type="button" className="gambol-btn gambol-btn-primary" aria-label="Done reordering" onClick={() => ui.set({ reordering: false })}>
              Done
            </button>
          )}
          <div className="gambol-topbar-actions gambol-hide-narrow">
            {viewOptions && (
              <HeaderButton
                buttonRef={viewBtnDesktop}
                icon="sliders"
                label="View options"
                shortcut="V"
                className="gambol-hide-bar-narrow"
                pressed={viewOptionsOpen}
                onClick={() => ui.set({ viewOptions: true })}
              />
            )}
            {canCleanUp && <HeaderButton icon="broom" label="Clean up" shortcut="K" onClick={() => void cleanUp()} />}
            <button
              type="button"
              className="gambol-btn gambol-btn-quiet gambol-btn-label-narrow"
              onClick={() => ui.set({ quickEntry: true })}
              title="Quick entry (C)"
              aria-label="Quick entry"
            >
              <Icon name="plus" />
              <span>Quick entry</span>
            </button>
            {canCreate && (
              <HeaderButton
                icon="edit"
                label="New item"
                shortcut="N"
                className="gambol-hide-bar-narrow"
                onClick={newItem}
              />
            )}
            <HeaderButton icon="undo" label={undoLabel} shortcut="Z" disabled={!history?.canUndo} onClick={() => void undo()} />
            <HeaderButton icon="redo" label={redoLabel} shortcut="⇧Z" disabled={!history?.canRedo} onClick={() => void redo()} />
            <HeaderButton
              icon="search"
              label="Search"
              shortcut="/"
              className="gambol-hide-bar-narrow"
              onClick={() => navigate("/search")}
            />
            {inspector && (
              <HeaderButton
                icon="inspector"
                label="Toggle inspector"
                shortcut="⇧I"
                className="gambol-hide-bar-narrow"
                pressed={inspectorOpen}
                onClick={() => ui.set((s) => ({ inspectorOpen: !s.inspectorOpen }))}
              />
            )}
            <HeaderButton buttonRef={menuBtnDesktop} icon="more" label="App menu" onClick={() => ui.set({ appMenu: true })} />
          </div>
          <div className="gambol-topbar-actions gambol-hide-wide">
            {!reordering && (
              <>
                {canCleanUp && <HeaderButton icon="broom" label="Clean up" onClick={() => void cleanUp()} />}
                <HeaderButton icon="search" label="Search" onClick={() => navigate("/search")} />
                {viewOptions && (
                  <HeaderButton
                    buttonRef={viewBtnMobile}
                    icon="sliders"
                    label="View options"
                    pressed={viewOptionsOpen}
                    onClick={() => ui.set({ viewOptions: true })}
                  />
                )}
              </>
            )}
            <HeaderButton buttonRef={menuBtnMobile} icon="more" label="More actions" onClick={() => setMobileMenu(true)} />
          </div>
        </header>
        {children}
        {footer && <div className="gambol-footerbar">{footer}</div>}
      </main>
      {inspector && inspectorOpen && (
        <aside aria-label="Inspector" className="gambol-workspace-inspector">
          <Inspector />
        </aside>
      )}
      {inspector && <MobileInspector />}
      <button
        type="button"
        className="gambol-fab gambol-hide-wide"
        aria-label="Quick entry"
        onClick={() => ui.set({ quickEntry: true })}
      >
        <Icon name="plus" />
      </button>
      {sidebar && drawerOpen && (
        <Drawer title={sidebarTitle ?? "Sidebar"} onClose={() => ui.set({ drawerOpen: false })}>
          <div
            onClickCapture={(e) => {
              if ((e.target as HTMLElement).closest("[data-closes-drawer]")) window.setTimeout(() => ui.set({ drawerOpen: false }), 0);
            }}
          >
            {sidebar}
          </div>
        </Drawer>
      )}
      {viewOptions && viewOptionsOpen && (
        <Popover
          anchor={() => (isPhone() ? viewBtnMobile.current : viewBtnDesktop.current)}
          onClose={() => ui.set({ viewOptions: false })}
          label="View options"
          wide
        >
          {viewOptions}
        </Popover>
      )}
      {appMenu && (
        <Popover anchor={() => menuBtnDesktop.current} onClose={() => ui.set({ appMenu: false })} label="App menu" align="right">
          <ul className="gambol-menu" role="menu" aria-label="App menu">
            {canReorder && <ReorderMenuItem close={() => ui.set({ appMenu: false })} />}
            <li role="separator" className="gambol-menu-separator" />
            <AppMenuItems
              close={() => ui.set({ appMenu: false })}
              canCreate={canCreate}
              canCleanUp={canCleanUp}
              hasViewOptions={hasViewOptions}
              inspector={inspector}
              onNewItem={newItem}
              onViewOptions={() => ui.set({ viewOptions: true })}
              onCleanUp={() => void cleanUp()}
            />
          </ul>
        </Popover>
      )}
      {mobileMenu && (
        <Popover anchor={() => menuBtnMobile.current} onClose={() => setMobileMenu(false)} label="More actions" align="right">
          <ul className="gambol-menu" role="menu" aria-label="More actions">
            {canCreate && (
              <MenuItem
                icon="edit"
                label="New item"
                onSelect={() => {
                  setMobileMenu(false);
                  newItem();
                }}
              />
            )}
            <MenuItem
              icon="undo"
              label={undoLabel}
              disabled={!history?.canUndo}
              onSelect={() => {
                setMobileMenu(false);
                void undo();
              }}
            />
            <MenuItem
              icon="redo"
              label={redoLabel}
              disabled={!history?.canRedo}
              onSelect={() => {
                setMobileMenu(false);
                void redo();
              }}
            />
            {canReorder && <ReorderMenuItem close={() => setMobileMenu(false)} />}
            <li role="separator" className="gambol-menu-separator" />
            <AppMenuItems close={() => setMobileMenu(false)} />
          </ul>
        </Popover>
      )}
    </>
  );
}

function ReorderMenuItem({ close }: { close: () => void }) {
  const reordering = useStore(ui, (s) => s.reordering);
  return (
    <MenuItem
      icon="grip"
      label={reordering ? "Done reordering" : "Reorder"}
      onSelect={() => {
        close();
        ui.set({ reordering: !reordering });
      }}
    />
  );
}

function AppMenuItems({
  close,
  canCreate = false,
  canCleanUp = false,
  hasViewOptions = false,
  inspector = false,
  onNewItem,
  onViewOptions,
  onCleanUp,
}: {
  close: () => void;
  canCreate?: boolean;
  canCleanUp?: boolean;
  hasViewOptions?: boolean;
  inspector?: boolean;
  onNewItem?: () => void;
  onViewOptions?: () => void;
  onCleanUp?: () => void;
}) {
  const navigate = useNavigate();
  const inspectorOpen = useStore(ui, (s) => s.inspectorOpen);
  return (
    <>
      <MenuItem
        icon="menu"
        label="Perspectives"
        onSelect={() => {
          close();
          ui.set({ perspectivesMenu: true });
        }}
      />
      {onNewItem && canCreate && (
        <MenuItem
          icon="edit"
          label="New item"
          onSelect={() => {
            close();
            onNewItem();
          }}
        />
      )}
      {onViewOptions && hasViewOptions && (
        <MenuItem
          icon="sliders"
          label="View options"
          onSelect={() => {
            close();
            onViewOptions();
          }}
        />
      )}
      {onCleanUp && canCleanUp && (
        <MenuItem
          icon="broom"
          label="Clean up"
          onSelect={() => {
            close();
            onCleanUp();
          }}
        />
      )}
      <MenuItem
        icon="search"
        label="Search"
        onSelect={() => {
          close();
          navigate("/search");
        }}
      />
      {inspector && (
        <MenuItem
          icon="inspector"
          label={inspectorOpen ? "Hide inspector" : "Show inspector"}
          onSelect={() => {
            close();
            ui.set((s) => ({ inspectorOpen: !s.inspectorOpen }));
          }}
        />
      )}
      <li role="separator" className="gambol-menu-separator" />
      <MenuItem icon="gear" label="Settings" onSelect={() => { close(); navigate("/settings"); }} />
      <MenuItem icon="help" label="Keyboard shortcuts" shortcut="?" onSelect={() => { close(); ui.set({ shortcuts: true }); }} />
      <MenuItem icon="logout" label="Sign out" onSelect={() => { close(); void signOut(); }} />
    </>
  );
}

function MobileInspector() {
  const open = useStore(ui, (s) => s.inspectorSheet);
  if (!open) return null;
  return <InspectorSheet />;
}

function InspectorSheet() {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        ui.set({ inspectorSheet: false });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <aside className="gambol-workspace-inspector pb-mobile-inspector" data-state="open" role="dialog" aria-modal="true" aria-label="Inspector">
      <div className="gambol-subbar">
        <button type="button" className="gambol-btn gambol-btn-quiet" onClick={() => ui.set({ inspectorSheet: false })}>
          <Icon name="chevron-left" /> Done
        </button>
      </div>
      <Inspector />
    </aside>
  );
}
