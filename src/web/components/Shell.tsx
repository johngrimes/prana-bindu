import { useEffect, useLayoutEffect, useState, type CSSProperties } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import type { Perspective } from "../../shared/schemas";
import { actions, usePerspectives, useSettings } from "../api/queries";
import { cleanUp, redo, refresh, resetSticky, signOut, undo } from "../lib/commands";
import { browserTimeZone } from "../lib/dates";
import { hasCommandKey, isTypingTarget } from "../lib/keys";
import { perspectiveColor, perspectiveIcon, perspectiveIdFromPath, perspectivePath, sortPerspectives } from "../lib/perspectives";
import { useStore } from "../lib/store";
import { clearSelection, closeOverlays, outline, overlayOpen, ui } from "../lib/ui";
import { Icon, Logo } from "./Icons";
import { Dialog, MenuItem } from "./Overlay";
import { QuickEntry } from "./QuickEntry";
import { QuickOpen } from "./QuickOpen";
import { ShortcutsSheet } from "./ShortcutsSheet";

function useGlobalShortcuts() {
  const navigate = useNavigate();
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      const key = e.key;
      const cmd = hasCommandKey(e);
      if (cmd && key.toLowerCase() === "z") {
        e.preventDefault();
        void (e.shiftKey ? redo() : undo());
        return;
      }
      if (cmd || e.altKey) return;
      if (overlayOpen()) return;
      const lower = key.toLowerCase();
      if (e.shiftKey) {
        if (lower === "s") ui.set((s) => ({ sidebarOpen: !s.sidebarOpen }));
        else if (lower === "i") ui.set((s) => ({ inspectorOpen: !s.inspectorOpen }));
        else if (lower === "z") void redo();
        else if (key === "?") ui.set({ shortcuts: true });
        else return;
        e.preventDefault();
        return;
      }
      switch (key) {
        case "c":
          ui.set({ quickEntry: true });
          break;
        case "o":
          ui.set({ quickOpen: true });
          break;
        case "p":
          ui.set({ perspectivesMenu: true });
          break;
        case "v":
          ui.set({ viewOptions: true });
          break;
        case "k":
          void cleanUp();
          break;
        case "z":
          void undo();
          break;
        case "s":
          refresh();
          break;
        case "n":
          if (outline()) outline()?.newItem();
          else ui.set({ quickEntry: true });
          break;
        case "/":
          navigate("/search");
          window.setTimeout(() => document.getElementById("pb-search-input")?.focus(), 30);
          break;
        case "?":
          ui.set({ shortcuts: true });
          break;
        case "Escape": {
          // While reordering, Escape clears a selection first, then ends reorder mode (whichever of this and the
          // outline's handler runs first takes the press).
          const s = ui.get();
          if (!s.reordering) return;
          if (s.selection.length) clearSelection();
          else ui.set({ reordering: false });
          break;
        }
        default:
          return;
      }
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
}

function railItems(perspectives: Perspective[], currentId: string | null): Perspective[] {
  const sorted = sortPerspectives(perspectives);
  const favorites = sorted.filter((p) => p.favorite);
  const current = currentId ? sorted.find((p) => p.id === currentId) : undefined;
  if (current && !current.favorite) favorites.push(current);
  return favorites;
}

function Rail({ perspectives, currentId }: { perspectives: Perspective[]; currentId: string | null }) {
  const items = railItems(perspectives, currentId);
  return (
    <nav className="gambol-rail" aria-label="Perspectives">
      <NavLink to="/" className="gambol-brand" aria-label="Home">
        <span className="gambol-brand-mark">
          <Logo />
        </span>
      </NavLink>
      {items.map((p) => (
        <NavLink
          key={p.id}
          to={perspectivePath(p)}
          className="gambol-rail-item"
          title={p.name}
          aria-label={p.name}
          style={{ "--gambol-tint": perspectiveColor(p) } as CSSProperties}
        >
          <Icon name={perspectiveIcon(p)} />
        </NavLink>
      ))}
      <div className="gambol-rail-end">
        <NavLink to="/settings" className="gambol-rail-item" title="Settings" aria-label="Settings">
          <Icon name="gear" />
        </NavLink>
      </div>
    </nav>
  );
}

function BottomBar({ perspectives, currentId }: { perspectives: Perspective[]; currentId: string | null }) {
  const items = railItems(perspectives, currentId).slice(0, 4);
  const [more, setMore] = useState(false);
  const navigate = useNavigate();
  return (
    <>
      <nav className="gambol-tabbar" aria-label="Perspectives">
        {items.map((p) => (
          <NavLink key={p.id} to={perspectivePath(p)} className="gambol-tabbar-item">
            <Icon name={perspectiveIcon(p)} />
            <span>{p.name}</span>
          </NavLink>
        ))}
        <button type="button" className="gambol-tabbar-item" onClick={() => setMore(true)}>
          <Icon name="more" />
          <span>More</span>
        </button>
      </nav>
      {more && (
        <Dialog title="All perspectives" onClose={() => setMore(false)}>
          <PerspectiveList
            perspectives={perspectives}
            onPick={(p) => {
              setMore(false);
              navigate(perspectivePath(p));
            }}
          />
          <hr className="gambol-divider" />
          <ul className="gambol-menu" role="menu" aria-label="Perspective actions">
            <MenuItem icon="plus" label="New perspective" onSelect={() => { setMore(false); navigate(NEW_PERSPECTIVE_PATH); }} />
            <MenuItem icon="gear" label="Settings" onSelect={() => { setMore(false); navigate("/settings"); }} />
            <MenuItem icon="help" label="Keyboard shortcuts" onSelect={() => { setMore(false); ui.set({ shortcuts: true }); }} />
            <MenuItem icon="logout" label="Sign out" onSelect={() => void signOut()} />
          </ul>
        </Dialog>
      )}
    </>
  );
}

/** The editor for a not-yet-saved perspective; it is only created on Save. */
const NEW_PERSPECTIVE_PATH = "/perspectives/new/edit";

/** All perspectives with favourite stars (perspectives menu and mobile "More"). */
export function PerspectiveList({ perspectives, onPick }: { perspectives: Perspective[]; onPick: (p: Perspective) => void }) {
  return (
    <ul className="gambol-menu" aria-label="Perspectives">
      {sortPerspectives(perspectives).map((p) => (
        <li key={p.id}>
          <div className="gambol-row">
            <button type="button" className="gambol-menu-item" onClick={() => onPick(p)}>
              <span style={{ color: perspectiveColor(p) } as CSSProperties}>
                <Icon name={perspectiveIcon(p)} />
              </span>
              <span>{p.name}</span>
            </button>
            <button
              type="button"
              className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-flag"
              aria-label={p.favorite ? `Remove ${p.name} from favourites` : `Add ${p.name} to favourites`}
              aria-pressed={p.favorite}
              onClick={() => void actions.patchPerspective(p.id, { favorite: !p.favorite })}
            >
              <Icon name="star" filled={p.favorite} />
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function TimeZoneBanner() {
  const { data: settings } = useSettings();
  const browserTz = browserTimeZone();
  const dismissKey = settings ? `pb.tzdismiss.${settings.timeZone}.${browserTz}` : "";
  const [dismissed, setDismissed] = useState(() => (dismissKey ? localStorage.getItem(dismissKey) === "1" : false));
  if (!settings || settings.timeZone === browserTz || dismissed || localStorage.getItem(dismissKey) === "1") return null;
  return (
    <div role="region" aria-label="Time zone" className="gambol-banner gambol-banner-warning">
      <Icon name="globe" />
      <span className="gambol-banner-text">
        Your device is in <strong>{browserTz}</strong> but prana-bindu uses <strong>{settings.timeZone}</strong>. Floating dates follow the app setting.
      </span>
      <div className="gambol-banner-actions">
        <button type="button" className="gambol-btn gambol-btn-sm" onClick={() => void actions.patchSettings({ timeZone: browserTz })}>
          Use {browserTz}
        </button>
        <button
          type="button"
          className="gambol-btn gambol-btn-sm gambol-btn-quiet"
          onClick={() => {
            localStorage.setItem(dismissKey, "1");
            setDismissed(true);
          }}
        >
          Keep
        </button>
      </div>
    </div>
  );
}

function PerspectivesMenu({ perspectives }: { perspectives: Perspective[] }) {
  const navigate = useNavigate();
  const close = () => ui.set({ perspectivesMenu: false });
  return (
    <Dialog title="Perspectives" onClose={close}>
      <PerspectiveList
        perspectives={perspectives}
        onPick={(p) => {
          close();
          navigate(perspectivePath(p));
        }}
      />
      <hr className="gambol-divider" />
      <ul className="gambol-menu" role="menu" aria-label="Perspective actions">
        <MenuItem icon="plus" label="New perspective" onSelect={() => { close(); navigate(NEW_PERSPECTIVE_PATH); }} />
      </ul>
    </Dialog>
  );
}

export function Shell() {
  const location = useLocation();
  const { data: perspectives = [] } = usePerspectives();
  const currentId = perspectiveIdFromPath(location.pathname);
  const quickEntry = useStore(ui, (s) => s.quickEntry);
  const quickOpen = useStore(ui, (s) => s.quickOpen);
  const shortcuts = useStore(ui, (s) => s.shortcuts);
  const perspectivesMenu = useStore(ui, (s) => s.perspectivesMenu);
  useGlobalShortcuts();

  // Navigating to another view drops kept-visible rows and the selection (as Clean Up would), and ends reorder mode.
  // A layout effect, so that it runs before the pages' effects (QuickEntryFromUrl opens Quick Entry in one).
  useLayoutEffect(() => {
    resetSticky();
    clearSelection();
    closeOverlays();
    ui.set({ reordering: false });
  }, [location.pathname]);

  return (
    <div className="gambol-shell pb-root">
      <a className="gambol-skip-link" href="#main">
        Skip to content
      </a>
      <TimeZoneBanner />
      <div className="gambol-workspace">
        <Rail perspectives={perspectives} currentId={currentId} />
        <Outlet />
        <BottomBar perspectives={perspectives} currentId={currentId} />
      </div>
      {quickEntry && <QuickEntry />}
      {quickOpen && <QuickOpen />}
      {shortcuts && <ShortcutsSheet />}
      {perspectivesMenu && <PerspectivesMenu perspectives={perspectives} />}
    </div>
  );
}

/**
 * Layout route around the pages: `?quickEntry=1` opens Quick Entry (the Scriptable widget's "+" button uses it), then
 * is removed from the URL so that a reload or Back does not reopen it. Redirect routes are outside this layout and keep
 * the query string, so the parameter takes effect where they land.
 */
export function QuickEntryFromUrl() {
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get("quickEntry") !== "1") return;
    ui.set({ quickEntry: true });
    const rest = new URLSearchParams(searchParams);
    rest.delete("quickEntry");
    setSearchParams(rest, { replace: true });
  }, [searchParams, setSearchParams]);
  return <Outlet />;
}
