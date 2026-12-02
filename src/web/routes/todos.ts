/** Each route is parse → execute → one positional `fold(onLeft, onRight)`. */
import { Either } from "@b-jones-rfd/func-help";
import { Hono } from "hono";
import { html } from "hono/html";
import type { Execute } from "../../app/execute.js";
import type { UseCase } from "../../app/ports.js";
import {
  addTodo,
  clearCompleted,
  completeAll,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../../app/todos.js";
import { parseId, parseTitle } from "../../domain/parse.js";
import { logIfDb, statusFor } from "../http.js";
import { errorView } from "../views/errors.js";
import { page } from "../views/layout.js";
import { clearFormError, todoItem } from "../views/todo.js";
import { changed, toolbar } from "../views/toolbar.js";

export const todoRoutes = (execute: Execute) => {
  const routes = new Hono();

  routes.get("/", (c) =>
    execute(listTodos)
      .mapLeft(logIfDb)
      .fold(
        (err) => c.html(errorView(err), 500),
        (todos) => c.html(page(todos)),
      ),
  );

  routes.post("/todos", async (c) => {
    const body = await c.req.parseBody();
    return parseTitle(body.title)
      .bind((title) => execute(addTodo(title)))
      .mapLeft(logIfDb)
      .fold(
        (err) =>
          c.html(errorView(err), statusFor(err), {
            "HX-Retarget": "#form-error",
            "HX-Reswap": "innerHTML",
          }),
        (todo) =>
          c.html(html`${todoItem(todo)}${clearFormError}`, 200, changed),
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
        (todo) => c.html(todoItem(todo), 200, changed),
      ),
  );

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
          (todos) => c.html(html`${todos.map(todoItem)}`, 200, changed),
        ),
    );

  bulk("/todos/complete-all", completeAll);
  bulk("/todos/clear-completed", clearCompleted);

  return routes;
};
