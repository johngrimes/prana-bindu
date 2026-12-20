import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { Forecast, OutlineGroup } from "../../shared/schemas";
import { usePerspectives, useForecast, useSettingsValue } from "../api/queries";
import { Outline } from "../components/outline/Outline";
import { ViewOptionsPanel } from "../components/ViewOptions";
import { Workspace } from "../components/Workspace";
import { addDaysToKey, formatDayKey, startOfWeekKey, weekdayName } from "../lib/dates";
import { isFlatPerspective } from "../lib/perspectives";

type Day = Forecast["days"][number];

function dayLabel(d: Day, today: string): { top: string; bottom: string } {
  if (d.key === "PAST") return { top: "Past", bottom: "" };
  if (d.key === "FUTURE") return { top: "Future", bottom: "" };
  if (d.key === "TODAY" || d.date === today) return { top: "Today", bottom: "" };
  const date = d.date ?? d.key;
  const [y, m, dd] = date.split("-").map(Number);
  return { top: weekdayName(new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, dd ?? 1)).getUTCDay()), bottom: String(dd ?? "") };
}

function Badge({ count, tone }: { count: number; tone: "overdue" | "dueSoon" | null }) {
  if (count <= 0) return null;
  const cls = tone === "overdue" ? " gambol-badge-solid gambol-badge-danger" : tone === "dueSoon" ? " gambol-badge-solid gambol-badge-warning" : "";
  return <span className={`gambol-badge gambol-badge-count${cls}`}>{count}</span>;
}

/** Sidebar calendar: Past, five weeks from the start of the current week, Future (docs/spec.md §4 Forecast). */
function ForecastCalendar({ forecast, selected, firstWeekday }: { forecast: Forecast; selected: string | null; firstWeekday: number }) {
  const navigate = useNavigate();
  const past = forecast.days.find((d) => d.key === "PAST");
  const future = forecast.days.find((d) => d.key === "FUTURE");
  const counts = new Map(forecast.calendar.map((c) => [c.date, c]));
  const start = forecast.calendar[0]?.date ?? startOfWeekKey(forecast.today, firstWeekday);
  const cells = Array.from({ length: 35 }, (_, i) => addDaysToKey(start, i));
  const go = (day: string) => navigate(`/forecast?day=${day}`);
  const headerDays = Array.from({ length: 7 }, (_, i) => weekdayName(firstWeekday - 1 + i));
  return (
    <div className="gambol-stack gambol-gap-sm" aria-label="Forecast calendar">
      <button
        type="button"
        data-closes-drawer
        className="gambol-btn gambol-btn-block"
        aria-current={selected === "PAST" ? "page" : undefined}
        onClick={() => go("PAST")}
      >
        Past <Badge count={past?.dueCount ?? 0} tone="overdue" />
      </button>
      <table className="gambol-calendar pb-calendar" role="grid" aria-label="Next five weeks">
        <thead>
          <tr>
            {headerDays.map((d) => (
              <th scope="col" key={d} abbr={d}>
                {d.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 5 }, (_, week) => (
            <tr key={week}>
              {cells.slice(week * 7, week * 7 + 7).map((date) => {
                const c = counts.get(date);
                const isToday = date === forecast.today;
                const isSel = selected === date || (selected === "TODAY" && isToday);
                const isPast = date < forecast.today;
                return (
                  <td
                    key={date}
                    role="gridcell"
                    className="gambol-calendar-day"
                    tabIndex={isSel ? 0 : -1}
                    aria-current={isToday ? "date" : undefined}
                    aria-selected={isSel}
                    aria-disabled={isPast ? "true" : undefined}
                    aria-label={`${formatDayKey(date)}${c?.dueCount ? `, ${c.dueCount} due` : ""}`}
                    data-closes-drawer
                    onClick={() => {
                      if (!isPast) go(isToday ? "TODAY" : date);
                    }}
                  >
                    <span className="gambol-calendar-date">{Number(date.slice(8))}</span>
                    {c && c.dueCount > 0 && <Badge count={c.dueCount} tone={date < forecast.today ? "overdue" : date === forecast.today ? "dueSoon" : null} />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        data-closes-drawer
        className="gambol-btn gambol-btn-block"
        aria-current={selected === "FUTURE" ? "page" : undefined}
        onClick={() => go("FUTURE")}
      >
        Future <Badge count={future?.dueCount ?? 0} tone={null} />
      </button>
    </div>
  );
}

export function ForecastPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const settings = useSettingsValue();
  const selected = params.get("day");
  const { data: forecast, isPending } = useForecast();
  const outside = !!forecast && !!selected && /^\d{4}-\d{2}-\d{2}$/.test(selected) && !forecast.days.some((d) => d.key === selected || d.date === selected);
  const { data: single } = useForecast(outside && selected ? { from: selected, days: 1 } : {});
  const { data: perspectives } = usePerspectives();
  const perspective = perspectives?.find((p) => p.id === "forecast");

  const groups: OutlineGroup[] = useMemo(() => {
    if (!forecast) return [];
    const source = outside && single ? single.days.filter((d) => d.date === selected) : forecast.days;
    return source
      .filter((d) => !selected || outside || d.key === selected || d.date === selected || (selected === "TODAY" && d.date === forecast.today))
      .map((d) => ({
        key: d.key,
        title: d.key === "PAST" ? "Past" : d.key === "FUTURE" ? "Future" : d.key === "TODAY" || d.date === forecast.today ? `Today: ${formatDayKey(d.date ?? forecast.today)}` : d.date ? formatDayKey(d.date) : d.title,
        kind: "date" as const,
        rows: d.rows,
      }));
  }, [forecast, single, selected, outside]);

  const strip = forecast?.days ?? [];

  return (
    <Workspace
      title="Forecast"
      icon="forecast"
      color="var(--color-category-1)"
      sidebar={forecast ? <ForecastCalendar forecast={forecast} selected={selected} firstWeekday={settings.firstWeekday} /> : undefined}
      sidebarTitle="Calendar"
      viewOptions={perspective ? <ViewOptionsPanel perspective={perspective} /> : undefined}
    >
      <nav className="gambol-daystrip" aria-label="Forecast days">
        {strip.map((d) => {
          const l = dayLabel(d, forecast?.today ?? "");
          const key = d.key === "TODAY" || d.date === forecast?.today ? "TODAY" : (d.date ?? d.key);
          const isSel = selected === key || selected === d.key;
          return (
            <button
              key={d.key}
              type="button"
              className="gambol-daystrip-day"
              aria-pressed={isSel}
              data-testid="forecast-strip-day"
              onClick={() => navigate(isSel ? "/forecast" : `/forecast?day=${key}`)}
            >
              <span className="gambol-daystrip-weekday">{l.top}</span>
              {l.bottom && <span className="gambol-daystrip-date">{l.bottom}</span>}
              <Badge count={d.dueCount} tone={d.badge} />
            </button>
          );
        })}
      </nav>
      {isPending ? (
        <div className="gambol-empty" aria-busy="true">
          <span className="gambol-spinner" aria-hidden="true" />
          <p className="gambol-empty-text">Loading…</p>
        </div>
      ) : (
        <Outline groups={groups} scopeKey={`forecast?${selected ?? ""}`} newItemTarget={{ inbox: true }} flatLayout={!perspective || isFlatPerspective(perspective)} showProject emptyText="No items" label="Forecast" />
      )}
    </Workspace>
  );
}
