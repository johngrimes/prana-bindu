import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { Perspective, Settings } from "../../shared/schemas";
import { useContents, usePerspectives, useSettingsValue } from "../api/queries";
import { Icon } from "../components/Icons";
import { ReviewSchedule, formatInterval } from "../components/inspector/ReviewSchedule";
import { Outline } from "../components/outline/Outline";
import { Popover } from "../components/Overlay";
import { ReviewSidebar } from "../components/Sidebars";
import { Workspace } from "../components/Workspace";
import { formatDayOnly, toWall, weekdayName, weekdayOf } from "../lib/dates";
import { hasCommandKey, isTypingTarget } from "../lib/keys";
import { perspectiveColor, perspectiveIcon } from "../lib/perspectives";
import { markReviewedAndAdvance, reviewPath, useReviewSession } from "../lib/review";
import { nextUnreviewed, type ReviewItem } from "../lib/reviewModel";
import { clearSelection, overlayOpen, ui } from "../lib/ui";

/**
 * Review perspective (docs/spec.md §3): the projects due for review in the sidebar, one project at a time
 * in the outline, and Mark reviewed moving on to the next unreviewed project.
 */
export function ReviewPage() {
  const { data: perspectives } = usePerspectives();
  const perspective = perspectives?.find((p) => p.id === "review");
  if (!perspective) {
    return (
      <Workspace title="Review" icon="review" inspector={false} canCleanUp={false} canCreate={false} canReorder={false}>
        <div className="gambol-empty">
          <p className="gambol-empty-text">{perspectives ? "Perspective not found." : "Loading…"}</p>
        </div>
      </Workspace>
    );
  }
  return <ReviewView perspective={perspective} />;
}

interface Nav {
  item: ReviewItem;
  prev: string | null;
  next: string | null;
  go: (id: string) => void;
  markReviewed: () => void;
}

function ReviewView({ perspective }: { perspective: Perspective }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const current = params.get("project");
  const items = useReviewSession();
  const settings = useSettingsValue();

  const index = items?.findIndex((i) => i.project.id === current) ?? -1;
  const item = items?.[index];
  const nav = useMemo((): Nav | null => {
    if (!items || !item) return null;
    return {
      item,
      prev: items[index - 1]?.project.id ?? null,
      next: items[index + 1]?.project.id ?? null,
      go: (id) => navigate(reviewPath(id)),
      markReviewed: () => markReviewedAndAdvance(item.project.id, navigate),
    };
  }, [items, item, index, navigate]);

  // With no project open (or one no longer listed), open the first unreviewed one, if any.
  useEffect(() => {
    if (!items || item) return;
    const first = nextUnreviewed(items, null);
    if (first !== current) navigate(reviewPath(first), { replace: true });
  }, [items, item, current, navigate]);

  // A selection belongs to the project it was made in; the phone inspector sheet closes with it.
  useEffect(() => {
    clearSelection();
    ui.set({ inspectorSheet: false });
  }, [current]);

  // The open project is read from the URL at key time: navigate changes it before the page re-renders.
  useEffect(() => {
    if (!items) return;
    const list = items;
    function onKey(e: KeyboardEvent) {
      if (!hasCommandKey(e) || isTypingTarget(e.target) || overlayOpen()) return;
      // ⌘⇧R marks reviewed; ⌘⌥↑ / ⌘⌥↓ step between projects (⌘[ / ⌘] indent and outdent in the outline).
      const key = e.key.toLowerCase();
      const command =
        e.shiftKey && !e.altKey && key === "r" ? "review" : e.altKey && !e.shiftKey ? (key === "arrowup" ? "prev" : key === "arrowdown" ? "next" : null) : null;
      const at = list.findIndex((i) => i.project.id === new URLSearchParams(window.location.search).get("project"));
      if (!command || at < 0) return;
      e.preventDefault();
      if (command === "review") markReviewedAndAdvance(list[at]!.project.id, navigate);
      else {
        const target = list[command === "prev" ? at - 1 : at + 1];
        if (target) navigate(reviewPath(target.project.id));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, navigate]);

  return (
    <Workspace
      title={item?.project.task.name ?? perspective.name}
      icon={perspectiveIcon(perspective)}
      color={perspectiveColor(perspective)}
      sidebar={items?.length ? <ReviewSidebar items={items} current={current} /> : undefined}
      sidebarTitle="Projects to review"
      contentLabel="Review outline"
      canReorder={!!nav}
      footer={nav ? <ReviewButtons nav={nav} /> : undefined}
    >
      {!items ? (
        <div className="gambol-empty" aria-busy="true">
          <span className="gambol-spinner" aria-hidden="true" />
          <p className="gambol-empty-text">Loading…</p>
        </div>
      ) : items.length === 0 ? (
        <div className="gambol-empty">
          <p className="gambol-empty-text">No projects to review</p>
        </div>
      ) : !nav ? (
        <div className="gambol-empty" data-testid="review-done">
          <div className="gambol-empty-icon">
            <Icon name="check" />
          </div>
          <h3 className="gambol-empty-title">All projects reviewed</h3>
          <p className="gambol-empty-text">Clean up clears the reviewed projects from the list.</p>
        </div>
      ) : (
        <>
          <ReviewBar key={nav.item.project.id} nav={nav} left={items.filter((i) => !i.reviewed).length} total={items.length} settings={settings} />
          <ProjectOutline id={nav.item.project.id} name={nav.item.project.task.name} />
        </>
      )}
    </Workspace>
  );
}

function ReviewButtons({ nav }: { nav: Nav }) {
  return (
    <>
      <button
        type="button"
        className="gambol-btn gambol-btn-icon"
        aria-label="Previous project"
        title="Previous project (⌘⌥↑)"
        disabled={!nav.prev}
        onClick={() => nav.prev && nav.go(nav.prev)}
      >
        <Icon name="arrow-up" />
      </button>
      <button
        type="button"
        className="gambol-btn gambol-btn-icon"
        aria-label="Next project"
        title="Next project (⌘⌥↓)"
        disabled={!nav.next}
        onClick={() => nav.next && nav.go(nav.next)}
      >
        <Icon name="arrow-down" />
      </button>
      <button type="button" className="gambol-btn gambol-btn-primary" title="Mark reviewed (⌘⇧R)" onClick={nav.markReviewed}>
        <Icon name="review" /> Mark reviewed
      </button>
    </>
  );
}

function ReviewBar({ nav, left, total, settings }: { nav: Nav; left: number; total: number; settings: Settings }) {
  const { project, reviewed } = nav.item;
  const scheduleBtn = useRef<HTMLButtonElement>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const last = toWall(project.lastReview, settings.timeZone);
  return (
    <div role="region" aria-label="Review" className="gambol-subbar">
      <span data-testid="review-progress">
        <strong className="gambol-num">{left}</strong> of {total} left
      </span>
      {reviewed && (
        <span className="gambol-badge gambol-badge-success">
          <Icon name="check" small /> Reviewed
        </span>
      )}
      <span className="gambol-muted">
        Last reviewed {weekdayName(weekdayOf(last))} {formatDayOnly(last, settings.dateFormat)}
      </span>
      <button
        ref={scheduleBtn}
        type="button"
        className="gambol-btn gambol-btn-sm gambol-push"
        aria-haspopup="dialog"
        onClick={() => setScheduleOpen(true)}
      >
        <Icon name="repeat" small /> Review every {formatInterval(project.reviewInterval)}
      </button>
      <div className="gambol-row gambol-hide-narrow">
        <ReviewButtons nav={nav} />
      </div>
      {scheduleOpen && (
        <Popover anchor={() => scheduleBtn.current} onClose={() => setScheduleOpen(false)} label="Review schedule" wide>
          <div className="gambol-stack">
            <ReviewSchedule id={project.id} project={project} settings={settings} />
          </div>
        </Popover>
      )}
    </div>
  );
}

function ProjectOutline({ id, name }: { id: string; name: string }) {
  const params = useMemo(() => ({ project: id }), [id]);
  const newItemTarget = useMemo(() => ({ projectId: id }), [id]);
  const { data: contents, isPending, isError, isPlaceholderData } = useContents("review", params);
  // Never show the previous project's rows under this project's bar while it loads.
  if ((isPending && !contents) || isPlaceholderData) {
    return (
      <div className="gambol-empty" aria-busy="true">
        <span className="gambol-spinner" aria-hidden="true" />
        <p className="gambol-empty-text">Loading…</p>
      </div>
    );
  }
  if (isError && !contents) {
    return (
      <div className="gambol-empty">
        <p className="gambol-empty-text">This project could not be loaded.</p>
      </div>
    );
  }
  return (
    <Outline
      groups={contents?.groups ?? []}
      scopeKey={`review?project=${id}`}
      newItemTarget={newItemTarget}
      showProject={false}
      emptyText={contents?.emptyText ?? "No items"}
      label={name}
    />
  );
}
