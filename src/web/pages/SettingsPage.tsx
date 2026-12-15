import { useMemo, useState, type ReactNode } from "react";
import type { Settings } from "../../shared/schemas";
import { actions, useLastImport, useSettingsValue, useTags } from "../api/queries";
import { Icon } from "../components/Icons";
import { Dialog } from "../components/Overlay";
import { Workspace } from "../components/Workspace";
import { browserTimeZone, formatDateTime } from "../lib/dates";

const DUE_SOON: Array<[number, string]> = [
  [0, "Today"],
  [86400, "24 hours"],
  [172800, "2 days"],
  [259200, "3 days"],
  [345600, "4 days"],
  [432000, "5 days"],
  [518400, "6 days"],
  [604800, "1 week"],
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function Card({ title, children, description }: { title: string; children: ReactNode; description?: string }) {
  return (
    <section className="gambol-card" aria-labelledby={`pb-settings-${title}`}>
      <div className="gambol-card-header">
        <h2 className="gambol-card-title" id={`pb-settings-${title}`}>
          {title}
        </h2>
        {description && <p>{description}</p>}
      </div>
      <div className="gambol-card-body">{children}</div>
    </section>
  );
}

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="gambol-field-row">
      <label className="gambol-field-row-label" htmlFor={htmlFor}>
        {label}
      </label>
      <div className="pb-field-control">{children}</div>
    </div>
  );
}

function GeneralSettings() {
  const settings = useSettingsValue();
  const { data: tags = [] } = useTags();
  const zones = useMemo(() => {
    const list = Intl.supportedValuesOf("timeZone");
    return list.includes(settings.timeZone) ? list : [settings.timeZone, ...list];
  }, [settings.timeZone]);
  const save = (patch: Partial<Settings>) => void actions.patchSettings(patch);
  const [confirm, setConfirm] = useState(false);

  return (
    <Card title="General">
      <Row label="Theme">
        <div className="gambol-segmented" role="group" aria-label="Theme">
          {(["system", "light", "dark"] as const).map((t) => (
            <button key={t} type="button" aria-pressed={settings.theme === t} onClick={() => save({ theme: t })}>
              <Icon name={t === "system" ? "inspector" : t === "light" ? "sun" : "moon"} small />
              {t === "system" ? "System" : t === "light" ? "Light" : "Dark"}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Time zone" htmlFor="pb-settings-time-zone">
        <div className="gambol-stack gambol-gap-sm">
          <select id="pb-settings-time-zone" className="gambol-input" aria-label="Time zone" value={settings.timeZone} onChange={(e) => save({ timeZone: e.target.value })}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          {settings.timeZone !== browserTimeZone() && (
            <button type="button" className="gambol-btn gambol-btn-link pb-self-start" onClick={() => save({ timeZone: browserTimeZone() })}>
              Use this device’s time zone ({browserTimeZone()})
            </button>
          )}
        </div>
      </Row>
      <Row label="Date format" htmlFor="pb-settings-date-format">
        <select
          id="pb-settings-date-format"
          className="gambol-input"
          aria-label="Date format"
          value={settings.dateFormat}
          onChange={(e) => save({ dateFormat: e.target.value as Settings["dateFormat"] })}
        >
          {(["MM/dd/yyyy", "dd/MM/yyyy", "yyyy/MM/dd", "yyyy-MM-dd"] as const).map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Start of week" htmlFor="pb-settings-week-start">
        <select
          id="pb-settings-week-start"
          className="gambol-input"
          aria-label="Start of week"
          value={settings.firstWeekday}
          onChange={(e) => save({ firstWeekday: Number(e.target.value) })}
        >
          {WEEKDAYS.map((d, i) => (
            <option key={d} value={i + 1}>
              {d}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Time format">
        <div className="gambol-segmented" role="group" aria-label="Time format">
          <button type="button" aria-pressed={!settings.use24HourTime} onClick={() => save({ use24HourTime: false })}>
            12-hour
          </button>
          <button type="button" aria-pressed={settings.use24HourTime} onClick={() => save({ use24HourTime: true })}>
            24-hour
          </button>
        </div>
      </Row>
      <Row label="Default defer time" htmlFor="pb-settings-defer-time">
        <input
          id="pb-settings-defer-time"
          type="time"
          className="gambol-input pb-input-auto"
          aria-label="Default defer time"
          value={settings.defaultDeferTime}
          onChange={(e) => e.target.value && save({ defaultDeferTime: e.target.value })}
        />
      </Row>
      <Row label="Default due time" htmlFor="pb-settings-due-time">
        <input
          id="pb-settings-due-time"
          type="time"
          className="gambol-input pb-input-auto"
          aria-label="Default due time"
          value={settings.defaultDueTime}
          onChange={(e) => e.target.value && save({ defaultDueTime: e.target.value })}
        />
      </Row>
      <Row label="Default planned time" htmlFor="pb-settings-planned-time">
        <input
          id="pb-settings-planned-time"
          type="time"
          className="gambol-input pb-input-auto"
          aria-label="Default planned time"
          value={settings.defaultPlannedTime}
          onChange={(e) => e.target.value && save({ defaultPlannedTime: e.target.value })}
        />
      </Row>
      <Row label="Due soon" htmlFor="pb-settings-due-soon">
        <select
          id="pb-settings-due-soon"
          className="gambol-input"
          aria-label="Due soon"
          value={settings.dueSoonSeconds}
          onChange={(e) => save({ dueSoonSeconds: Number(e.target.value) })}
        >
          {DUE_SOON.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Forecast tag" htmlFor="pb-settings-forecast-tag">
        <select
          id="pb-settings-forecast-tag"
          className="gambol-input"
          aria-label="Forecast tag"
          value={settings.forecastTagId ?? ""}
          onChange={(e) => save({ forecastTagId: e.target.value || null })}
        >
          <option value="">None</option>
          {tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </Row>
      <button type="button" className="gambol-btn gambol-btn-danger-quiet pb-self-start" onClick={() => setConfirm(true)}>
        Restore defaults
      </button>
      {confirm && (
        <Dialog
          title="Restore default settings?"
          role="alertdialog"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button type="button" className="gambol-btn" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="gambol-btn gambol-btn-danger"
                onClick={() => {
                  setConfirm(false);
                  void actions.resetSettings();
                }}
              >
                Restore defaults
              </button>
            </>
          }
        >
          <p>Date format, week start, time format, default times, due soon, theme and forecast tag return to their defaults. The time zone is kept.</p>
        </Dialog>
      )}
    </Card>
  );
}

function ImportPanel() {
  const settings = useSettingsValue();
  const { data: run, isPending } = useLastImport();
  return (
    <Card title="Import" description="Imports replace all data and run from the CLI or the API (prana-bindu import <path|url>).">
      {isPending ? (
        <p className="gambol-muted">Loading…</p>
      ) : !run ? (
        <p className="gambol-muted">No import has been run.</p>
      ) : (
        <div className="gambol-stack" data-testid="import-run">
          <p>
            <span className="gambol-muted">Last import:</span> {formatDateTime(run.importedAt, settings)}
          </p>
          <p className="pb-break">
            <span className="gambol-muted">Source:</span> {run.source}
          </p>
          {run.appVersion && (
            <p>
              <span className="gambol-muted">OmniFocus version:</span> {run.appVersion}
            </p>
          )}
          <dl className="gambol-stats">
            {Object.entries(run.counts).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {run.warnings.length > 0 && (
            <details className="gambol-details gambol-details-warning">
              <summary>{run.warnings.length} warnings</summary>
              <div className="gambol-details-body">
                <ul>
                  {run.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            </details>
          )}
        </div>
      )}
    </Card>
  );
}

export function SettingsPage() {
  return (
    <Workspace title="Settings" icon="gear" inspector={false} canCleanUp={false} canCreate={false} canReorder={false}>
      <div className="gambol-page gambol-page-narrow">
        <GeneralSettings />
        <ImportPanel />
      </div>
    </Workspace>
  );
}
