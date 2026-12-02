/**
 * Each route is parse → execute → one positional `fold(onLeft, onRight)`.
 * GET / reads the view from its own query string; every other route reads the view the
 * browser is showing from HX-Current-URL, so a change keeps the current filter.
 */
import { Either } from "@b-jones-rfd/func-help";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { UseCase } from "../../app/ports.js";
import type { Todo } from "../../domain/todo.js";
import {
  addTodo,
  clearCompleted,
  completeAll,
  editTodo,
  getTodo,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../../app/todos.js";
import { parseId, parsePatch } from "../../domain/parse.js";
import type { AppEnv } from "../app.js";
import { defaultView, matches, parseView } from "../../domain/view.js";
import { statusFor, viewFromCurrentUrl } from "../http.js";
import { errorView } from "../views/errors.js";
import { page } from "../views/layout.js";
import { listFragment, todoList } from "../views/list.js";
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

/**
 * `today` reads the clock (YYYY-MM-DD); routes pass its value down so views stay pure.
 * Each handler runs use cases with `c.var.execute`, made for this request by the middleware
 * in app.ts, so every log line carries the request id.
 */
export const todoRoutes = (today: () => string) => {
  const routes = new Hono<AppEnv>();
  const item = (todo: Todo) => todoItem(todo, today());

  /** Full page on a normal load; only the list (and show links, out-of-band) for htmx. */
  routes.get("/", (c) => {
    const { execute, requestId } = c.var;
    const view = parseView(c.req.query());
    return wantsFragment(c)
      ? execute(listTodos(view))
          .fold(
            (err) => c.html(errorView(err), 500, vary),
            (visible) => c.html(listFragment(visible, view, today()), 200, vary),
          )
      : Either.do(function* () {
          const visible = yield* execute(listTodos(view));
          const all = yield* execute(listTodos(defaultView));
          return { visible, all };
        })
          .fold(
            (err) => c.html(errorView(err), 500, vary),
            ({ visible, all }) =>
              c.html(page({ all, visible, view, today: today(), requestId }), 200, vary),
          );
  });

  /** Adds, then re-renders the list: the new todo's place depends on the view's sort. */
  routes.post("/todos", async (c) => {
    const { execute } = c.var;
    const body = await c.req.parseBody();
    const view = currentView(c);
    return parsePatch(body)
      .bind((patch) => execute(addTodo(patch)))
      .bind(() => execute(listTodos(view)))
      .fold(
        (err) =>
          c.html(errorView(err), statusFor(err), {
            "HX-Retarget": "#form-error",
            "HX-Reswap": "innerHTML",
          }),
        (visible) =>
          c.html(
            html`${todoList(visible, view, today())}${clearFormError}`,
            200,
            changed,
          ),
      );
  });

  /** A toggled todo that no longer fits the view gets an empty body, which removes its <li>. */
  routes.patch("/todos/:id/toggle", (c) => {
    const { execute } = c.var;
    const view = currentView(c);
    return Either.do(function* () {
      const id = yield* parseId(c.req.param("id"));
      return yield* execute(toggleTodo(id));
    })
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todo) =>
          matches(todo, view)
            ? c.html(item(todo), 200, changed)
            : c.body(null, 200, changed),
      );
  });

  /** Read-only item: what Cancel swaps back in. Saves nothing. */
  routes.get("/todos/:id", (c) =>
    Either.do(function* () {
      const id = yield* parseId(c.req.param("id"));
      return yield* c.var.execute(getTodo(id));
    })
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todo) => c.html(item(todo)),
      ),
  );

  routes.get("/todos/:id/edit", (c) =>
    Either.do(function* () {
      const id = yield* parseId(c.req.param("id"));
      return yield* c.var.execute(getTodo(id));
    })
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todo) => c.html(editItem(todo.id, editValuesOf(todo))),
      ),
  );

  /**
   * Save an edit. A bad id is an error like any other route's; once the id is good, invalid
   * fields re-render the edit form with every issue and the values as submitted (422).
   */
  routes.put("/todos/:id", async (c) => {
    const { execute } = c.var;
    const body = await c.req.parseBody();
    return parseId(c.req.param("id")).fold(
      (err) => c.html(errorView(err), statusFor(err)),
      (id) =>
        parsePatch(body)
          .bind((patch) => execute(editTodo(id, patch)))
          .fold(
            (err) =>
              err.kind === "invalid"
                ? c.html(editItem(id, editValuesFrom(body), err.issues), 422)
                : c.html(errorView(err), statusFor(err)),
            (todo) => c.html(item(todo), 200, changed),
          ),
    );
  });

  routes.delete("/todos/:id", (c) =>
    Either.do(function* () {
      const id = yield* parseId(c.req.param("id"));
      return yield* c.var.execute(removeTodo(id));
    })
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        () => c.body(null, 200, changed), // empty body + outerHTML swap removes the <li>
      ),
  );

  /** Re-fetched by the bulk buttons themselves whenever a route sends HX-Trigger: todos-changed. */
  routes.get("/toolbar/bulk", (c) =>
    c.var.execute(listTodos(defaultView))
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (all) => c.html(bulkButtons(all)),
      ),
  );

  /**
   * Bulk actions: run the transaction, then read the list back in the current view and
   * re-render it into #todo-list. A failure goes to #form-error instead, so the list stays
   * as it was.
   */
  const bulk = (path: string, action: UseCase<unknown>) =>
    routes.post(path, (c) => {
      const { execute } = c.var;
      const view = currentView(c);
      return execute(action)
        .bind(() => execute(listTodos(view)))
        .fold(
          (err) =>
            c.html(errorView(err), statusFor(err), {
              "HX-Retarget": "#form-error",
              "HX-Reswap": "innerHTML",
            }),
          (visible) => c.html(todoList(visible, view, today()), 200, changed),
        );
    });

  bulk("/todos/complete-all", completeAll);
  bulk("/todos/clear-completed", clearCompleted);

  return routes;
};
