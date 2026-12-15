import type { CSSProperties } from "react";
import type { RepeatRule } from "../../../shared/schemas";
import { buildRule, defaultRepeat, parseRule, summarizeRepeat, WEEKDAY_CODES, type Freq, type RepeatForm, type WeekdayCode } from "../../lib/repeat";
import { Segmented } from "./Fields";

const FREQS: Array<{ value: Freq; label: string }> = [
  { value: "DAILY", label: "Day" },
  { value: "WEEKLY", label: "Week" },
  { value: "MONTHLY", label: "Month" },
  { value: "YEARLY", label: "Year" },
];
const DAY_SHORT: Record<WeekdayCode, string> = { SU: "S", MO: "M", TU: "T", WE: "W", TH: "T", FR: "F", SA: "S" };
const DAY_LONG: Record<WeekdayCode, string> = { SU: "Sunday", MO: "Monday", TU: "Tuesday", WE: "Wednesday", TH: "Thursday", FR: "Friday", SA: "Saturday" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Repeat editor (docs/spec.md §3): none / every N units with FREQ-specific options, schedule, anchor, catch-up, end. */
export function RepeatEditor({ repeat, onChange }: { repeat: RepeatRule | null; onChange: (repeat: RepeatRule | null) => void }) {
  if (!repeat) {
    return (
      <div className="gambol-row">
        <span className="gambol-muted">Doesn’t repeat</span>
        <button type="button" className="gambol-btn" onClick={() => onChange(defaultRepeat())}>
          Add repeat
        </button>
      </div>
    );
  }
  const form = parseRule(repeat.rule);
  const update = (patch: Partial<RepeatForm>) => onChange({ ...repeat, rule: buildRule({ ...form, ...patch }) });
  const isMonthOrYear = form.freq === "MONTHLY" || form.freq === "YEARLY";

  return (
    <div className="gambol-stack" data-testid="repeat-editor">
      <div className="gambol-card gambol-card-flat">
        <div className="gambol-card-body" data-testid="repeat-summary">
          {summarizeRepeat(repeat)}
        </div>
      </div>
      <div className="gambol-row">
        <span>Every</span>
        <input
          type="number"
          min={1}
          className="gambol-input pb-input-narrow"
          aria-label="Repeat interval"
          value={form.interval}
          onChange={(e) => update({ interval: Math.max(1, Number(e.target.value) || 1) })}
        />
        <select
          className="gambol-input pb-input-auto"
          aria-label="Repeat unit"
          value={form.freq}
          onChange={(e) => {
            const freq = e.target.value as Freq;
            update({ freq, byDay: [], monthlyMode: "none", byMonthDay: [], byMonth: [] });
          }}
        >
          {FREQS.map((f) => (
            <option key={f.value} value={f.value}>
              {form.interval === 1 ? f.label.toLowerCase() : `${f.label.toLowerCase()}s`}
            </option>
          ))}
          {!FREQS.some((f) => f.value === form.freq) && <option value={form.freq}>{form.freq.toLowerCase()}</option>}
        </select>
      </div>

      {form.freq === "WEEKLY" && (
        <div className="gambol-toggle-grid gambol-toggle-grid-round" role="group" aria-label="Repeat on weekdays">
          {WEEKDAY_CODES.map((d) => {
            const on = form.byDay.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={DAY_LONG[d]}
                onClick={() => update({ byDay: on ? form.byDay.filter((x) => x !== d) : [...form.byDay, d] })}
              >
                {DAY_SHORT[d]}
              </button>
            );
          })}
        </div>
      )}

      {form.freq === "YEARLY" && (
        <div className="gambol-toggle-grid" role="group" aria-label="Repeat in months" style={{ "--gambol-columns": 6 } as CSSProperties}>
          {MONTHS.map((m, i) => {
            const on = form.byMonth.includes(i + 1);
            return (
              <button
                key={m}
                type="button"
                aria-pressed={on}
                onClick={() => update({ byMonth: on ? form.byMonth.filter((x) => x !== i + 1) : [...form.byMonth, i + 1] })}
              >
                {m}
              </button>
            );
          })}
        </div>
      )}

      {isMonthOrYear && (
        <div className="gambol-stack gambol-gap-sm">
          <Segmented
            label="Monthly repeat mode"
            value={form.monthlyMode}
            onChange={(monthlyMode) => update({ monthlyMode, byMonthDay: monthlyMode === "dayOfMonth" && form.byMonthDay.length === 0 ? [1] : form.byMonthDay })}
            options={[
              { value: "none", label: "Same day" },
              { value: "dayOfMonth", label: "Day of month" },
              { value: "nthWeekday", label: "Weekday" },
            ]}
          />
          {form.monthlyMode === "dayOfMonth" && (
            <div className="gambol-row">
              <span>On day</span>
              <select
                className="gambol-input pb-input-auto"
                aria-label="Day of month"
                value={form.byMonthDay[0] ?? 1}
                onChange={(e) => update({ byMonthDay: [Number(e.target.value)] })}
              >
                {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
                <option value={-1}>last</option>
              </select>
            </div>
          )}
          {form.monthlyMode === "nthWeekday" && (
            <div className="gambol-row">
              <span>On the</span>
              <select className="gambol-input pb-input-auto" aria-label="Week of month" value={form.nth} onChange={(e) => update({ nth: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, -1].map((n) => (
                  <option key={n} value={n}>
                    {n === -1 ? "last" : ["first", "second", "third", "fourth", "fifth"][n - 1]}
                  </option>
                ))}
              </select>
              <select className="gambol-input pb-input-auto" aria-label="Weekday" value={form.nthWeekday} onChange={(e) => update({ nthWeekday: e.target.value as WeekdayCode })}>
                {WEEKDAY_CODES.map((d) => (
                  <option key={d} value={d}>
                    {DAY_LONG[d]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      <div className="gambol-field">
        <span className="gambol-hint">Schedule</span>
        <Segmented
          label="Repeat schedule"
          value={repeat.scheduleType}
          onChange={(scheduleType) => onChange({ ...repeat, scheduleType })}
          options={[
            { value: "regularly", label: "Regularly" },
            { value: "fromCompletion", label: "From completion" },
          ]}
        />
      </div>
      <div className="gambol-field">
        <span className="gambol-hint">Anchor date</span>
        <Segmented
          label="Repeat anchor date"
          value={repeat.anchorDate}
          onChange={(anchorDate) => onChange({ ...repeat, anchorDate })}
          options={[
            { value: "due", label: "Due" },
            { value: "defer", label: "Defer" },
            { value: "planned", label: "Planned" },
          ]}
        />
      </div>
      {repeat.scheduleType === "regularly" && (
        <label className="gambol-check">
          <input
            type="checkbox"
            className="gambol-checkbox"
            checked={repeat.catchUpAutomatically}
            onChange={(e) => onChange({ ...repeat, catchUpAutomatically: e.target.checked })}
          />
          Catch up automatically
        </label>
      )}
      <div className="gambol-field">
        <span className="gambol-hint">Ends</span>
        <Segmented
          label="Repeat end"
          value={form.end.kind}
          onChange={(kind) =>
            update({
              end: kind === "never" ? { kind } : kind === "count" ? { kind, count: 5 } : { kind, date: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) },
            })
          }
          options={[
            { value: "never", label: "Never" },
            { value: "count", label: "After" },
            { value: "until", label: "On date" },
          ]}
        />
        {form.end.kind === "count" && (
          <div className="gambol-row">
            <input
              type="number"
              min={1}
              className="gambol-input pb-input-narrow"
              aria-label="Number of occurrences"
              value={form.end.count}
              onChange={(e) => update({ end: { kind: "count", count: Math.max(1, Number(e.target.value) || 1) } })}
            />
            <span>times</span>
          </div>
        )}
        {form.end.kind === "until" && (
          <input
            type="date"
            className="gambol-input pb-input-auto"
            aria-label="Repeat until"
            value={form.end.date}
            onChange={(e) => e.target.value && update({ end: { kind: "until", date: e.target.value } })}
          />
        )}
      </div>
      <button type="button" className="gambol-btn gambol-btn-danger-quiet pb-self-start" onClick={() => onChange(null)}>
        Remove repeat
      </button>
    </div>
  );
}
