import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icons";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Opens a Gambol native dialog and closes it again when React unmounts it. */
function useNativeDialog(ref: React.RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.open) el.showModal();
    if (!el.contains(document.activeElement)) {
      const auto = el.querySelector<HTMLElement>("[autofocus], [data-autofocus]") ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el;
      auto.focus();
    }
    return () => {
      if (el.open) el.close();
    };
  }, [ref]);
}

/** Closes a modal dialog when its backdrop is clicked. */
function onBackdropClick(onClose: () => void) {
  return (e: React.MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) onClose();
  };
}

/** Modal dialog: centred on wide screens, a bottom sheet on phones, full screen with `fullOnMobile`. */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  wide = false,
  fullOnMobile = false,
  hideTitle = false,
  command = false,
  role = "dialog",
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  fullOnMobile?: boolean;
  hideTitle?: boolean;
  /** Command palette layout: no dialog header or body padding. */
  command?: boolean;
  role?: "dialog" | "alertdialog";
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useNativeDialog(ref);
  const classes = ["gambol-dialog", wide ? "gambol-dialog-wide" : "", fullOnMobile ? "gambol-dialog-full" : "", command ? "gambol-command" : ""].filter(Boolean).join(" ");
  return createPortal(
    <dialog
      ref={ref}
      className={classes}
      role={role}
      aria-label={hideTitle ? title : undefined}
      aria-labelledby={hideTitle ? undefined : titleId}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={onBackdropClick(onClose)}
    >
      {!command && <span className="gambol-sheet-handle" />}
      {!command && !hideTitle && (
        <div className="gambol-dialog-header">
          <h2 className="gambol-dialog-title" id={titleId}>
            {title}
          </h2>
          <button type="button" className="gambol-btn gambol-btn-quiet gambol-btn-icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {command || hideTitle ? children : <div className="gambol-dialog-body">{children}</div>}
      {footer && <div className="gambol-dialog-footer">{footer}</div>}
    </dialog>,
    document.body,
  );
}

/** Slide-over drawer from the start edge (the sidebar on phones). */
export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useNativeDialog(ref);
  return createPortal(
    <dialog
      ref={ref}
      className="gambol-drawer"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={onBackdropClick(onClose)}
    >
      <div className="gambol-dialog-header">
        <h2 className="gambol-dialog-title" id={titleId}>
          {title}
        </h2>
        <button type="button" className="gambol-btn gambol-btn-quiet gambol-btn-icon" aria-label="Close sidebar" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="gambol-dialog-body">{children}</div>
    </dialog>,
    document.body,
  );
}

/** Keeps focus inside a non-modal popover and returns it when the popover closes. */
function usePopoverFocus(container: React.RefObject<HTMLElement | null>, onClose: () => void, anchor: () => HTMLElement | null) {
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = container.current;
    if (el && !el.contains(document.activeElement)) {
      const auto = el.querySelector<HTMLElement>("[autofocus], [data-autofocus]") ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el;
      auto.focus();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target || el?.contains(target) || anchor()?.contains(target)) return;
      closeRef.current();
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
      const moved = document.activeElement && document.activeElement !== document.body && !el?.contains(document.activeElement);
      if (previous && document.contains(previous) && !moved) previous.focus();
    };
  }, [container, anchor]);
}

/** Anchored popover (menus, view options). On phones Gambol renders it as a bottom sheet. */
export function Popover({
  anchor,
  onClose,
  children,
  label,
  align = "left",
  wide = false,
}: {
  anchor: HTMLElement | null | (() => HTMLElement | null);
  onClose: () => void;
  children: ReactNode;
  label: string;
  align?: "left" | "right";
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const anchorRef = useRef(anchor);
  useEffect(() => {
    anchorRef.current = anchor;
  });
  const getAnchor = useCallback(() => {
    const value = anchorRef.current;
    return typeof value === "function" ? value() : value;
  }, []);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; height: number; up: boolean } | null>(null);
  const mobile = window.matchMedia("(max-width: 48rem)").matches;
  usePopoverFocus(ref, onClose, getAnchor);
  useLayoutEffect(() => {
    if (window.matchMedia("(max-width: 48rem)").matches) return;
    const target = getAnchor();
    const pop = ref.current;
    if (!target || !pop) return;
    const rect = target.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const below = rect.bottom + 4;
    const up = below + popRect.height > window.innerHeight - 8 && rect.top - popRect.height - 4 > 8;
    setPos({ top: rect.top, left: rect.left, width: rect.width, height: rect.height, up });
  }, [getAnchor, align, wide]);
  const classes = ["gambol-popover", align === "right" ? "gambol-popover-end" : "", wide ? "gambol-popover-wide" : "", pos?.up ? "gambol-popover-up" : ""]
    .filter(Boolean)
    .join(" ");
  return createPortal(
    <>
      <div className="pb-popover-scrim" onClick={onClose} aria-hidden="true" />
      <div
        className="gambol-anchor pb-popover-anchor"
        style={mobile ? undefined : pos ? { position: "fixed", top: pos.top, left: pos.left, width: pos.width, height: pos.height } : { position: "fixed", top: 0, left: 0, visibility: "hidden" }}
      >
        <div ref={ref} className={classes} role="dialog" aria-label={label} tabIndex={-1}>
          <span className="gambol-sheet-handle" />
          {children}
        </div>
      </div>
    </>,
    document.body,
  );
}

export function MenuItem({
  icon,
  label,
  onSelect,
  danger = false,
  shortcut,
  disabled,
}: {
  icon?: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
  shortcut?: string;
  disabled?: boolean;
}) {
  return (
    <li role="none">
      <button
        type="button"
        role="menuitem"
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (!disabled) onSelect();
        }}
        className={`gambol-menu-item${danger ? " gambol-menu-item-danger" : ""}`}
      >
        {icon && <Icon name={icon} />}
        <span>{label}</span>
        {shortcut && <kbd>{shortcut}</kbd>}
      </button>
    </li>
  );
}
