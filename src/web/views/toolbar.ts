import { html } from "hono/html";
import type { Stats } from "../../domain/stats.js";
import {
  defaultView,
  MAX_QUERY,
  SHOWS,
  type Show,
  type Sort,
  SORTS,
  type ViewOptions,
} from "../../domain/view.js";

/**
 * Event name sent in the HX-Trigger header by every route that changes todos. The bulk
 * buttons listen for it and re-fetch themselves, so their disabled state stays current after
 * a single toggle, delete or add as well as after a bulk action.
 */
export const TODOS_CHANGED = "todos-changed";

/** Response headers for a successful change. */
export const changed = { "HX-Trigger": TODOS_CHANGED } as const;

const SHOW_LABELS: Record<Show, string> = { all: "All", active: "Active", done: "Done" };
const SORT_LABELS: Record<Sort, string> = {
  created: "Newest",
  due: "Due date",
  priority: "Priority",
  title: "Title",
};

/** The page URL for `view`, leaving out values that are already the default. */
export const viewHref = (view: ViewOptions): string => {
  const params = new URLSearchParams();
  if (view.show !== defaultView.show) params.set("show", view.show);
  if (view.sort !== defaultView.sort) params.set("sort", view.sort);
  if (view.q !== defaultView.q) params.set("q", view.q);
  const query = params.toString();
  return query ? `/?${query}` : "/";
};

/** hx-get on "/" with HX-Request returns only the list, swapped into #todo-list. */
const listRequest = (href: string) =>
  html`hx-get="${href}" hx-target="#todo-list" hx-swap="innerHTML" hx-push-url="true"`;

/**
 * The show links. Each keeps the current search and sort. The hidden #show input lets the
 * search box and sort select send the current filter. List responses replace this nav
 * out-of-band (`oob`), so the current link and every href stay in step with the view.
 */
export const filters = (view: ViewOptions, oob = false) =>
  html`<nav
    id="filters"
    class="filters"
    aria-label="Show"
    ${oob ? html`hx-swap-oob="true"` : ""}
  >
    <input type="hidden" id="show" name="show" value="${view.show}" />
    ${SHOWS.map((show) => {
      const href = viewHref({ ...view, show });
      return html`<a
        href="${href}"
        ${listRequest(href)}
        ${show === view.show ? html`aria-current="page"` : ""}
        >${SHOW_LABELS[show]}</a
      >`;
    })}
  </nav>`;

const disabledIf = (cond: boolean) => (cond ? "disabled" : "");

/** Enabled by what exists across every todo, not just the ones in view: the stats' counts. */
export const bulkButtons = ({ active, done }: Pick<Stats, "active" | "done">) => {
  const anyActive = active > 0;
  const anyDone = done > 0;
  return html`<div
    id="bulk"
    class="bulk"
    hx-get="/toolbar/bulk"
    hx-trigger="${TODOS_CHANGED} from:body"
    hx-swap="outerHTML"
  >
    <button
      hx-post="/todos/complete-all"
      hx-target="#todo-list"
      hx-swap="innerHTML"
      ${disabledIf(!anyActive)}
    >
      Complete all
    </button>
    <button
      class="danger"
      hx-post="/todos/clear-completed"
      hx-target="#todo-list"
      hx-swap="innerHTML"
      ${disabledIf(!anyDone)}
    >
      Clear completed
    </button>
  </div>`;
};

/** `stats` decides the bulk buttons; `view` decides the filter, search and sort controls. */
export const toolbar = (stats: Stats, view: ViewOptions) =>
  html`<div class="toolbar">
    ${filters(view)}
    <input
      id="search"
      class="search"
      type="search"
      name="q"
      value="${view.q}"
      maxlength="${MAX_QUERY}"
      placeholder="Search…"
      aria-label="Search"
      hx-get="/"
      hx-trigger="input changed delay:300ms, search"
      hx-target="#todo-list"
      hx-swap="innerHTML"
      hx-include="#show, #sort"
      hx-push-url="true"
    />
    <select
      id="sort"
      name="sort"
      aria-label="Sort"
      hx-get="/"
      hx-target="#todo-list"
      hx-swap="innerHTML"
      hx-include="#show, #search"
      hx-push-url="true"
    >
      ${SORTS.map(
        (sort) =>
          html`<option value="${sort}" ${sort === view.sort ? "selected" : ""}>
            ${SORT_LABELS[sort]}
          </option>`,
      )}
    </select>
    ${bulkButtons(stats)}
  </div>`;
