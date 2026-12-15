/**
 * Each route is parse → execute → one positional `fold(onLeft, onRight)`. A route with more
 * than one of those steps chains them as an EitherT, wrapping each `execute` call with
 * `fromExecute` (http.ts), and runs the chain once, at the end.
 * GET / reads the view from its own query string; every other route reads the view the
 * browser is showing from HX-Current-URL, so a change keeps the current filter.
 * Every successful change also sends the stats panel out-of-band. Writes run with
 * `execute.recorded`, so each one can be undone.
 */
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { redoChange, type Travel, undoChange } from "../../app/history.js";
import type { Command } from "../../app/ports.js";
import type { AppError } from "../../domain/errors.js";
import type { Todo } from "../../domain/todo.js";
import {
  addTodo,
  clearCompleted,
  completeAll,
  editTodo,
  getStats,
  getTodo,
  listTodos,
  pageData,
  removeTodo,
  toggleTodo,
  withStats,
} from "../../app/todos.js";
import { available } from "../../domain/history.js";
import { parseId, parsePatch } from "../../domain/parse.js";
import { EitherT } from "../../fp/either-t.js";
import type { AppEnv } from "../app.js";
import { matches, parseView } from "../../domain/view.js";
import { fromExecute, statusFor, viewFromCurrentUrl } from "../http.js";
import { errorView } from "../views/errors.js";
import { historyButtons } from "../views/history.js";
import { page } from "../views/layout.js";
import { listFragment, todoList } from "../views/list.js";
import { statsPanel } from "../views/stats.js";
import {
  clearFormError,
  editItem,
  editValuesFrom,
  editValuesOf,
  todoItem,
} from "../views/todo.js";
import { bulkButtons, changed } from "../views/toolbar.js";

/**
 * An htmx request wants only the list. A history restore (htmx's cache missed on Back) also
 * sends HX-Request, but it swaps the whole body, so it gets the full page.
 */
const wantsFragment = (c: Context<AppEnv>) =>
  c.req.header("HX-Request") === "true" &&
  c.req.header("HX-History-Restore-Request") !== "true";

/** The same URL serves a page or a fragment, so caches must key on HX-Request. */
const vary = { Vary: "HX-Request" } as const;

const currentView = (c: Context<AppEnv>) => viewFromCurrentUrl(c.req.header("HX-Current-URL"));

/** The id from the path. Its Left is widened to AppError, so `bind` can follow with `execute`. */
const idFrom = (raw: string) => EitherT.fromEither<AppError, number>(parseId(raw));

/**
 * `today` reads the clock (YYYY-MM-DD); routes pass its value down so views stay pure.
 * Each handler runs use cases with `c.var.execute`, made for this request by the middleware
 * in app.ts, so every log line carries the request id.
 */
export const todoRoutes = (today: () => string) => {
  const routes = new Hono<AppEnv>();
  const item = (todo: Todo) => todoItem(todo, today());

  /**
   * Full page on a normal load: the list and the stats, queried at the same time (pageData).
   * Only the list (and show links, out-of-band) for htmx: a filter doesn't change the stats.
   */
  routes.get("/", async (c) => {
    const { execute, requestId } = c.var;
    const view = parseView(c.req.query());
    const now = today();
    if (wantsFragment(c))
      return (await execute(listTodos(view))).fold(
        (err) => c.html(errorView(err), 500, vary),
        (visible) => c.html(listFragment(visible, view, now), 200, vary),
      );
    return (await execute(pageData(view, now))).fold(
      (err) => c.html(errorView(err), 500, vary),
      ({ todos, stats }) =>
        c.html(
          page({
            stats,
            visible: todos,
            view,
            today: now,
            history: execute.history(available),
            requestId,
          }),
          200,
          vary,
        ),
    );
  });

  /** Adds, then re-renders the list: the new todo's place depends on the view's sort. */
  routes.post("/todos", async (c) => {
    const { execute } = c.var;
    const body = await c.req.parseBody();
    const view = currentView(c);
    const now = today();
    return EitherT.fromEither(parsePatch(body))
      .bind((patch) => fromExecute(() => execute.recorded(addTodo(patch))))
      .bind(() => fromExecute(() => execute(pageData(view, now))))
      .fold(
        (err) =>
          c.html(errorView(err), statusFor(err), {
            "HX-Retarget": "#form-error",
            "HX-Reswap": "innerHTML",
          }),
        ({ todos, stats }) =>
          c.html(
            html`${todoList(todos, view, now)}${clearFormError}${statsPanel(stats, true)}`,
            200,
            changed,
          ),
      )
      .run();
  });

  /**
   * A toggled todo that no longer fits the view gets no item, only the stats out-of-band:
   * htmx takes those out first, and the empty rest replaces (removes) the <li>.
   */
  routes.patch("/todos/:id/toggle", async (c) => {
    const { execute } = c.var;
    const view = currentView(c);
    return idFrom(c.req.param("id"))
      .bind((id) => fromExecute(() => execute.recorded(withStats(toggleTodo(id), today()))))
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        ([todo, stats]) =>
          c.html(
            html`${matches(todo, view) ? item(todo) : ""}${statsPanel(stats, true)}`,
            200,
            changed,
          ),
      )
      .run();
  });

  /** Read-only item: what Cancel swaps back in. Saves nothing. */
  routes.get("/todos/:id", async (c) =>
    idFrom(c.req.param("id"))
      .bind((id) => fromExecute(() => c.var.execute(getTodo(id))))
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todo) => c.html(item(todo)),
      )
      .run(),
  );

  routes.get("/todos/:id/edit", async (c) =>
    idFrom(c.req.param("id"))
      .bind((id) => fromExecute(() => c.var.execute(getTodo(id))))
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todo) => c.html(editItem(todo.id, editValuesOf(todo))),
      )
      .run(),
  );

  /**
   * Save an edit. A bad id is an error like any other route's; once the id is good, invalid
   * fields re-render the edit form with every issue and the values as submitted (422).
   */
  routes.put("/todos/:id", async (c) => {
    const { execute } = c.var;
    const body = await c.req.parseBody();
    return parseId(c.req.param("id")).fold(
      async (err) => c.html(errorView(err), statusFor(err)),
      async (id) =>
        EitherT.fromEither(parsePatch(body))
          .bind((patch) =>
            fromExecute(() => execute.recorded(withStats(editTodo(id, patch), today()))),
          )
          .fold(
            (err) =>
              err.kind === "invalid"
                ? c.html(editItem(id, editValuesFrom(body), err.issues), 422)
                : c.html(errorView(err), statusFor(err)),
            ([todo, stats]) =>
              c.html(html`${item(todo)}${statsPanel(stats, true)}`, 200, changed),
          )
          .run(),
    );
  });

  /** Only the stats, out-of-band: the empty rest + the outerHTML swap removes the <li>. */
  routes.delete("/todos/:id", async (c) =>
    idFrom(c.req.param("id"))
      .bind((id) =>
        fromExecute(() => c.var.execute.recorded(withStats(removeTodo(id), today()))),
      )
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        ([, stats]) => c.html(statsPanel(stats, true), 200, changed),
      )
      .run(),
  );

  /** Re-fetched by the bulk buttons themselves whenever a route sends HX-Trigger: todos-changed. */
  routes.get("/toolbar/bulk", async (c) =>
    (await c.var.execute(getStats(today()))).fold(
      (err) => c.html(errorView(err), statusFor(err)),
      (stats) => c.html(bulkButtons(stats)),
    ),
  );

  /** Re-fetched by the history buttons on todos-changed, like the bulk buttons. */
  routes.get("/toolbar/history", (c) =>
    c.html(historyButtons(c.var.execute.history(available))),
  );

  /**
   * Bulk actions, undo and redo: run the change, then read the list back in the current view
   * and re-render it into #todo-list, with the stats out-of-band. A failure goes to
   * #form-error instead, so the list stays as it was.
   */
  const changeAll = (path: string, run: (c: Context<AppEnv>) => EitherT<AppError, unknown>) =>
    routes.post(path, async (c) => {
      const view = currentView(c);
      const now = today();
      return run(c)
        .bind(() => fromExecute(() => c.var.execute(pageData(view, now))))
        .fold(
          (err) =>
            c.html(errorView(err), statusFor(err), {
              "HX-Retarget": "#form-error",
              "HX-Reswap": "innerHTML",
            }),
          ({ todos, stats }) =>
            c.html(
              html`${todoList(todos, view, now)}${clearFormError}${statsPanel(stats, true)}`,
              200,
              changed,
            ),
        )
        .run();
    });

  const bulk = (path: string, action: Command<unknown>) =>
    changeAll(path, (c) => fromExecute(() => c.var.execute.recorded(action)));
  const travel = (path: string, step: Travel) =>
    changeAll(path, (c) => fromExecute(() => c.var.execute.travel(step)));

  bulk("/todos/complete-all", completeAll);
  bulk("/todos/clear-completed", clearCompleted);
  travel("/undo", undoChange);
  travel("/redo", redoChange);

  return routes;
};
