import { useEffect, useRef, useState } from "react";
import { createStore, useStore } from "../lib/store";
import { Icon } from "./Icons";

export interface Toast {
  id: number;
  message: string;
  kind: "info" | "error";
  durationMs: number;
  action?: { label: string; run: () => void };
}

const toastStore = createStore<{ toasts: Toast[] }>({ toasts: [] });
let nextId = 1;

export function dismissToast(id: number): void {
  toastStore.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function toast(message: string, options: { kind?: Toast["kind"]; action?: Toast["action"]; durationMs?: number } = {}): number {
  const id = nextId++;
  const kind = options.kind ?? "info";
  const entry: Toast = { id, message, kind, durationMs: options.durationMs ?? (kind === "error" ? 7000 : 5000), action: options.action };
  toastStore.set((s) => ({ toasts: [...s.toasts.slice(-3), entry] }));
  return id;
}

export function toastError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  toast(message, { kind: "error" });
}

/** One toast, whose dismissal timer pauses while hovered or focused. */
function ToastItem({ entry }: { entry: Toast }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(entry.durationMs);
  const started = useRef(0);

  useEffect(() => {
    if (paused) return;
    started.current = Date.now();
    const timeout = window.setTimeout(() => {
      remaining.current = 0;
      dismissToast(entry.id);
    }, remaining.current);
    return () => {
      window.clearTimeout(timeout);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started.current));
    };
  }, [paused, entry.id]);

  return (
    <div
      data-testid="toast"
      className={`gambol-toast${entry.kind === "error" ? " gambol-toast-danger" : ""}`}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
    >
      <span className="gambol-toast-text">{entry.message}</span>
      {entry.action && (
        <button
          type="button"
          className="gambol-toast-action"
          onClick={() => {
            entry.action?.run();
            dismissToast(entry.id);
          }}
        >
          {entry.action.label}
        </button>
      )}
      <button type="button" className="gambol-toast-dismiss" aria-label="Dismiss" onClick={() => dismissToast(entry.id)}>
        <Icon name="close" small />
      </button>
    </div>
  );
}

export function Toasts() {
  const toasts = useStore(toastStore, (s) => s.toasts);
  return (
    <div className="gambol-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} entry={t} />
      ))}
    </div>
  );
}
