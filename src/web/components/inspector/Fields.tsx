import { useId, useRef, useState, type ReactNode } from "react";
import type { Settings } from "../../../shared/schemas";
import { bumpDate, formatDateInput, formatDateTime, toWall, wallDayKey, withDay, type DateField as DateFieldKind } from "../../lib/dates";
import { formatDuration, parseDuration, previewDate } from "../../lib/nl";
import { Icon } from "../Icons";

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  const headingId = useId();
  return (
    <section className="gambol-panel" aria-labelledby={headingId}>
      <div className="gambol-panel-header">
        <h3 className="gambol-section-label" id={headingId}>
          {title}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function FieldRow({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="gambol-field-row">
      <label htmlFor={htmlFor} className="gambol-field-row-label">
        {label}
      </label>
      <div className="pb-field-control">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  mixed,
}: {
  options: Array<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T) => void;
  label: string;
  mixed?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="gambol-segmented">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={!mixed && value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Text that commits on blur or Enter. */
export function CommitInput({
  value,
  onCommit,
  label,
  placeholder,
  variant = "input",
  id,
  multiline = false,
}: {
  value: string;
  onCommit: (text: string) => void;
  label: string;
  placeholder?: string;
  variant?: "input" | "title";
  id?: string;
  multiline?: boolean;
}) {
  // While focused the field edits a local draft; otherwise it shows the server value.
  const [draft, setDraft] = useState<string | null>(null);
  const common = {
    id,
    "aria-label": label,
    placeholder,
    value: draft ?? value,
    onFocus: () => setDraft(value),
    onBlur: () => {
      if (draft !== null && draft !== value) onCommit(draft);
      setDraft(null);
    },
  };
  if (multiline) {
    return (
      <textarea
        {...common}
        rows={10}
        className="gambol-input"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
        }}
      />
    );
  }
  return (
    <textarea
      {...common}
      rows={1}
      className={variant === "title" ? "gambol-inspector-title" : "gambol-input"}
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
    />
  );
}

/**
 * Natural-language date field with instant preview, calendar picker and collapsible shortcuts.
 * `effective` shows an inherited value as implied (italic).
 */
export function DateField({
  label,
  field,
  value,
  effective,
  settings,
  onChange,
  mixed = false,
  dateOnly = false,
  showShortcuts = false,
}: {
  label: string;
  field: DateFieldKind;
  value: string | null;
  effective?: string | null;
  settings: Settings;
  onChange: (value: string | null) => void;
  mixed?: boolean;
  dateOnly?: boolean;
  showShortcuts?: boolean;
}) {
  const id = useId();
  const display = value ? (dateOnly ? formatDateInput(value, settings).split(" ")[0] ?? "" : formatDateInput(value, settings)) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  const firstShortcut = useRef<HTMLButtonElement>(null);
  const wall = value ? toWall(value, settings.timeZone) : null;
  const nativeValue = wall ? (dateOnly ? wallDayKey(wall) : `${wallDayKey(wall)}T${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`) : "";
  // Value chosen in the touch picker, committed when the picker closes (iOS fires input events while scrolling).
  const [picked, setPicked] = useState<string | null>(null);
  const fromNative = (raw: string) => (raw === "" ? null : dateOnly ? withDay(value, raw, field, settings) : `${raw}:00.000`);
  const pickedValue = picked === null || picked === nativeValue ? undefined : fromNative(picked);
  const shown = pickedValue === undefined ? display : pickedValue === null ? "" : dateOnly ? formatDateInput(pickedValue, settings).split(" ")[0] ?? "" : formatDateInput(pickedValue, settings);
  const editing = draft !== null;
  const text = draft ?? shown;
  const preview = editing && text.trim() && text !== display ? previewDate(text, field, settings) : null;
  const invalid = editing && !!text.trim() && text !== display && !preview;
  const commit = () => {
    setDraft(null);
    if (cancelled.current || draft === null || draft === display) {
      cancelled.current = false;
      return;
    }
    onChange(draft.trim() ? draft.trim() : null);
  };
  const implied = !value && effective;
  return (
    <div className="gambol-field" data-testid={`date-field-${field}`}>
      <div className="pb-date-row">
        <input
          id={id}
          className={`gambol-input${implied ? " pb-date-implied" : ""}`}
          aria-label={label}
          aria-invalid={invalid || undefined}
          placeholder={mixed ? "Multiple values" : implied ? formatDateInput(effective, settings) : "None"}
          value={text}
          onFocus={() => setDraft(display)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === "Escape") {
              cancelled.current = true;
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <button
          type="button"
          className="gambol-btn gambol-btn-quiet gambol-btn-icon pb-desktop-only"
          aria-label={`Pick ${label} from calendar`}
          onClick={() => {
            const el = pickerRef.current;
            if (!el) return;
            try {
              el.showPicker();
            } catch {
              el.focus();
            }
          }}
        >
          <Icon name="calendar" />
        </button>
        {/* Touch devices: the native input itself takes the tap, since iOS ignores showPicker() on hidden inputs. */}
        <label className="gambol-btn gambol-btn-quiet gambol-btn-icon pb-touch-only pb-picker-label">
          <Icon name="calendar" />
          <input
            type={dateOnly ? "date" : "datetime-local"}
            aria-label={`Pick ${label} from calendar`}
            className="pb-picker-input"
            value={picked ?? nativeValue}
            onFocus={() => setPicked(nativeValue)}
            onChange={(e) => {
              // Without focus there is no picker session to wait for, so the change commits at once.
              if (document.activeElement === e.currentTarget) setPicked(e.target.value);
              else if (e.target.value !== nativeValue) onChange(fromNative(e.target.value));
            }}
            onBlur={() => {
              setPicked(null);
              if (pickedValue !== undefined) onChange(pickedValue);
            }}
          />
        </label>
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          className="pb-picker-hidden"
          value={value ? wallDayKey(toWall(value, settings.timeZone)) : ""}
          onChange={(e) => {
            if (e.target.value) onChange(withDay(value, e.target.value, field, settings));
          }}
        />
        {dateOnly && (value || mixed) && (
          <button type="button" className="gambol-btn gambol-btn-quiet gambol-btn-icon" aria-label={`Clear ${label}`} onClick={() => onChange(null)}>
            <Icon name="close" />
          </button>
        )}
      </div>
      {editing && text.trim() && text !== display && (
        <output className="gambol-parse" data-state={invalid ? "error" : "ok"} aria-live="polite">
          {preview ? formatDateTime(preview, settings) : "Unable to parse date"}
        </output>
      )}
      {showShortcuts && (
        <div className="gambol-cluster gambol-gap-sm" role="group" aria-label={`${label} date shortcuts`}>
          {(["day", "week", "month"] as const).map((unit) => (
            <button
              key={unit}
              ref={unit === "day" ? firstShortcut : undefined}
              type="button"
              className="gambol-btn gambol-btn-quiet gambol-btn-sm"
              onClick={() => onChange(bumpDate(value, 1, unit, field, settings))}
            >
              +1 {unit}
            </button>
          ))}
          {(value || mixed) && (
            <button
              type="button"
              className="gambol-btn gambol-btn-quiet gambol-btn-sm"
              onClick={() => {
                // The clear button disappears when the date is empty.
                firstShortcut.current?.focus();
                onChange(null);
              }}
            >
              Clear {label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function DurationField({ value, onChange, mixed = false }: { value: number | null; onChange: (minutes: number | null) => void; mixed?: boolean }) {
  const display = value === null ? "" : formatDuration(value);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? display;
  const parsed = text.trim() ? parseDuration(text) : null;
  const invalid = draft !== null && !!text.trim() && parsed === null;
  return (
    <div className="gambol-field">
      <input
        className="gambol-input"
        aria-label="Duration"
        aria-invalid={invalid || undefined}
        placeholder={mixed ? "Multiple values" : "None"}
        value={text}
        onFocus={() => setDraft(display)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setDraft(null);
          if (draft === null || draft === display) return;
          if (!draft.trim()) onChange(null);
          else if (parsed !== null) onChange(parsed);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
      {invalid && <span className="gambol-error">Unable to parse duration</span>}
    </div>
  );
}

export function ReadOnly({ label, value, settings }: { label: string; value: string | null; settings: Settings }) {
  if (!value) return null;
  return (
    <div className="gambol-field-row">
      <span className="gambol-field-row-label">{label}</span>
      <span className="gambol-field-row-value">{formatDateTime(value, settings)}</span>
    </div>
  );
}
