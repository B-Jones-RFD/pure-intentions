/**
 * View options: which todos to show, how to order them and what to search for. They come from
 * the query string, so a view can be bookmarked. Everything here is pure: no IO, no clock.
 */
import { Either } from "@b-jones-rfd/func-help";
import { type Invalid, validation } from "./errors.js";
import type { Priority, Todo } from "./todo.js";

export const SHOWS = ["all", "active", "done"] as const;
export type Show = (typeof SHOWS)[number];

/** "created" is newest first. Todos have no timestamp; ids only grow, so id order is creation order. */
export const SORTS = ["created", "due", "priority", "title"] as const;
export type Sort = (typeof SORTS)[number];

export type ViewOptions = { show: Show; sort: Sort; q: string };

export const defaultView: ViewOptions = { show: "all", sort: "created", q: "" };

/** Same cap as a title: a longer search can't match anything. */
export const MAX_QUERY = 120;

const oneOf =
  <A extends string>(field: string, allowed: readonly A[]) =>
  (raw: unknown): Either<Invalid, A> =>
    allowed.includes(raw as A)
      ? Either.right<A, Invalid>(raw as A)
      : Either.left<Invalid, A>(validation(field, `Unknown ${field}: ${String(raw)}`));

export const parseShow = oneOf("show", SHOWS);
export const parseSort = oneOf("sort", SORTS);

/**
 * Never fails. A URL is user input, but a bad filter shouldn't be an error page, so an unknown
 * or missing `show` or `sort` falls back to the default with getOrElse.
 */
export const parseView = (query: Record<string, string | undefined>): ViewOptions => ({
  show: parseShow(query.show).getOrElse(() => defaultView.show),
  sort: parseSort(query.sort).getOrElse(() => defaultView.sort),
  q: (query.q ?? "").trim().slice(0, MAX_QUERY),
});

const showMatches = (show: Show, t: Todo): boolean =>
  show === "all" || (show === "done") === t.done;

/** Case-insensitive substring of the title. An empty query matches everything. */
const searchMatches = (q: string, t: Todo): boolean =>
  t.title.toLowerCase().includes(q.toLowerCase());

/** True when `t` belongs in `view`. Used on its own to drop a toggled item that no longer fits. */
export const matches = (t: Todo, view: ViewOptions): boolean =>
  showMatches(view.show, t) && searchMatches(view.q, t);

type Compare = (a: Todo, b: Todo) => number;

const newestFirst: Compare = (a, b) => b.id - a.id;

/** Soonest first; no due date goes last. ISO dates compare correctly as strings. */
const byDue: Compare = (a, b) =>
  a.due === b.due ? 0 : a.due === null ? 1 : b.due === null ? -1 : a.due < b.due ? -1 : 1;

const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };
const byPriority: Compare = (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];

const byTitle: Compare = (a, b) =>
  a.title.localeCompare(b.title, "en", { sensitivity: "base" });

const COMPARE: Record<Sort, Compare> = {
  created: newestFirst,
  due: byDue,
  priority: byPriority,
  title: byTitle,
};

/** Ties always break newest first, so the order is total and stable across requests. */
const thenNewest =
  (first: Compare): Compare =>
  (a, b) =>
    first(a, b) || newestFirst(a, b);

/** Filter, then search, then sort. Returns a new array; `todos` is left as it was. */
export const applyView = (todos: readonly Todo[], view: ViewOptions): Todo[] =>
  todos.filter((t) => matches(t, view)).sort(thenNewest(COMPARE[view.sort]));
