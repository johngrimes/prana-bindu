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
    <section className="rounded-2xl border border-line bg-surface p-4" aria-labelledby={`pb-${title}`}>
      <h2 id={`pb-${title}`} className="text-base font-semibold">
        {title}
      </h2>
      {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid items-center gap-1 sm:grid-cols-[200px_1fr]">
      <span className="text-sm text-muted">{label}</span>
      {children}
    </label>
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
        <div className="pb-seg" role="group" aria-label="Theme">
          {(["system", "light", "dark"] as const).map((t) => (
            <button key={t} type="button" aria-pressed={settings.theme === t} onClick={() => save({ theme: t })}>
              <span className="inline-flex items-center gap-1.5">
                <Icon name={t === "system" ? "inspector" : t === "light" ? "sun" : "moon"} size={15} />
                {t[0]?.toUpperCase()}
                {t.slice(1)}
              </span>
            </button>
          ))}
        </div>
      </Row>
      <Row label="Time zone">
        <div className="flex flex-col gap-1">
          <select className="pb-input" aria-label="Time zone" value={settings.timeZone} onChange={(e) => save({ timeZone: e.target.value })}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          {settings.timeZone !== browserTimeZone() && (
            <button type="button" className="self-start text-sm text-accent" onClick={() => save({ timeZone: browserTimeZone() })}>
              Use this device’s time zone ({browserTimeZone()})
            </button>
          )}
        </div>
      </Row>
      <Row label="Date format">
        <select className="pb-input" aria-label="Date format" value={settings.dateFormat} onChange={(e) => save({ dateFormat: e.target.value as Settings["dateFormat"] })}>
          {(["MM/dd/yyyy", "dd/MM/yyyy", "yyyy/MM/dd", "yyyy-MM-dd"] as const).map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Start of week">
        <select className="pb-input" aria-label="Start of week" value={settings.firstWeekday} onChange={(e) => save({ firstWeekday: Number(e.target.value) })}>
          {WEEKDAYS.map((d, i) => (
            <option key={d} value={i + 1}>
              {d}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Time format">
        <div className="pb-seg" role="group" aria-label="Time format">
          <button type="button" aria-pressed={!settings.use24HourTime} onClick={() => save({ use24HourTime: false })}>
            12-hour
          </button>
          <button type="button" aria-pressed={settings.use24HourTime} onClick={() => save({ use24HourTime: true })}>
            24-hour
          </button>
        </div>
      </Row>
      <Row label="Default defer time">
        <input type="time" className="pb-input w-auto" aria-label="Default defer time" value={settings.defaultDeferTime} onChange={(e) => e.target.value && save({ defaultDeferTime: e.target.value })} />
      </Row>
      <Row label="Default due time">
        <input type="time" className="pb-input w-auto" aria-label="Default due time" value={settings.defaultDueTime} onChange={(e) => e.target.value && save({ defaultDueTime: e.target.value })} />
      </Row>
      <Row label="Default planned time">
        <input type="time" className="pb-input w-auto" aria-label="Default planned time" value={settings.defaultPlannedTime} onChange={(e) => e.target.value && save({ defaultPlannedTime: e.target.value })} />
      </Row>
      <Row label="Due soon">
        <select className="pb-input" aria-label="Due soon" value={settings.dueSoonSeconds} onChange={(e) => save({ dueSoonSeconds: Number(e.target.value) })}>
          {DUE_SOON.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Forecast tag">
        <select className="pb-input" aria-label="Forecast tag" value={settings.forecastTagId ?? ""} onChange={(e) => save({ forecastTagId: e.target.value || null })}>
          <option value="">None</option>
          {tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </Row>
      <button type="button" className="pb-btn self-start" onClick={() => setConfirm(true)}>
        Restore Defaults
      </button>
      {confirm && (
        <Dialog
          title="Restore default settings?"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button type="button" className="pb-btn" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="pb-btn pb-btn-primary"
                onClick={() => {
                  setConfirm(false);
                  void actions.resetSettings();
                }}
              >
                Restore
              </button>
            </>
          }
        >
          <p className="p-4 text-sm">Date format, week start, time format, default times, due soon, theme and forecast tag return to their defaults. The time zone is kept.</p>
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
        <p className="text-sm text-muted">Loading…</p>
      ) : !run ? (
        <p className="text-sm text-muted">No import has been run.</p>
      ) : (
        <div className="flex flex-col gap-2 text-sm" data-testid="import-run">
          <p>
            <span className="text-muted">Last import:</span> {formatDateTime(run.importedAt, settings)}
          </p>
          <p className="break-all">
            <span className="text-muted">Source:</span> {run.source}
          </p>
          {run.appVersion && (
            <p>
              <span className="text-muted">OmniFocus version:</span> {run.appVersion}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {Object.entries(run.counts).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 rounded-md bg-surface-2 px-2 py-1">
                <dt className="text-muted">{k}</dt>
                <dd className="tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {run.warnings.length > 0 && (
            <details>
              <summary className="cursor-pointer text-warn">{run.warnings.length} warnings</summary>
              <ul className="pb-scroll mt-1 max-h-48 list-disc pl-5 text-xs text-muted">
                {run.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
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
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 pb-24">
        <GeneralSettings />
        <ImportPanel />
      </div>
    </Workspace>
  );
}
