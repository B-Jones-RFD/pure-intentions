/** Each route is parse → execute → one positional `fold(onLeft, onRight)`. */
import { Either } from "@b-jones-rfd/func-help";
import { Hono } from "hono";
import { html } from "hono/html";
import type { Execute } from "../../app/execute.js";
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
import { logIfDb, statusFor } from "../http.js";
import { errorView } from "../views/errors.js";
import { page } from "../views/layout.js";
import {
  clearFormError,
  editItem,
  editValuesFrom,
  editValuesOf,
  todoItem,
} from "../views/todo.js";
import { changed, toolbar } from "../views/toolbar.js";

/** `today` reads the clock (YYYY-MM-DD); routes pass its value down so views stay pure. */
export const todoRoutes = (execute: Execute, today: () => string) => {
  const routes = new Hono();
  const item = (todo: Todo) => todoItem(todo, today());

  routes.get("/", (c) =>
    execute(listTodos)
      .mapLeft(logIfDb)
      .fold(
        (err) => c.html(errorView(err), 500),
        (todos) => c.html(page(todos, today())),
      ),
  );

  routes.post("/todos", async (c) => {
    const body = await c.req.parseBody();
    return parsePatch(body)
      .bind((patch) => execute(addTodo(patch)))
      .mapLeft(logIfDb)
      .fold(
        (err) =>
          c.html(errorView(err), statusFor(err), {
            "HX-Retarget": "#form-error",
            "HX-Reswap": "innerHTML",
          }),
        (todo) =>
          c.html(html`${item(todo)}${clearFormError}`, 200, changed),
      );
  });

  routes.patch("/todos/:id/toggle", (c) =>
    Either.do(function* () {
      const id = yield* parseId(c.req.param("id"));
      return yield* execute(toggleTodo(id));
    })
      .mapLeft(logIfDb)
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todo) => c.html(item(todo), 200, changed),
      ),
  );

  /** Read-only item: what Cancel swaps back in. Saves nothing. */
  routes.get("/todos/:id", (c) =>
    Either.do(function* () {
      const id = yield* parseId(c.req.param("id"));
      return yield* execute(getTodo(id));
    })
      .mapLeft(logIfDb)
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todo) => c.html(item(todo)),
      ),
  );

  routes.get("/todos/:id/edit", (c) =>
    Either.do(function* () {
      const id = yield* parseId(c.req.param("id"));
      return yield* execute(getTodo(id));
    })
      .mapLeft(logIfDb)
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
    const body = await c.req.parseBody();
    return parseId(c.req.param("id")).fold(
      (err) => c.html(errorView(err), statusFor(err)),
      (id) =>
        parsePatch(body)
          .bind((patch) => execute(editTodo(id, patch)))
          .mapLeft(logIfDb)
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
      return yield* execute(removeTodo(id));
    })
      .mapLeft(logIfDb)
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        () => c.body(null, 200, changed), // empty body + outerHTML swap removes the <li>
      ),
  );

  /** Re-fetched by the toolbar itself whenever a route sends HX-Trigger: todos-changed. */
  routes.get("/toolbar", (c) =>
    execute(listTodos)
      .mapLeft(logIfDb)
      .fold(
        (err) => c.html(errorView(err), statusFor(err)),
        (todos) => c.html(toolbar(todos)),
      ),
  );

  /**
   * Bulk actions: run the transaction, then read the list back and re-render it into
   * #todo-list. A failure goes to #form-error instead, so the list stays as it was.
   */
  const bulk = (path: string, action: UseCase<unknown>) =>
    routes.post(path, (c) =>
      execute(action)
        .bind(() => execute(listTodos))
        .mapLeft(logIfDb)
        .fold(
          (err) =>
            c.html(errorView(err), statusFor(err), {
              "HX-Retarget": "#form-error",
              "HX-Reswap": "innerHTML",
            }),
          (todos) => c.html(html`${todos.map(item)}`, 200, changed),
        ),
    );

  bulk("/todos/complete-all", completeAll);
  bulk("/todos/clear-completed", clearCompleted);

  return routes;
};
