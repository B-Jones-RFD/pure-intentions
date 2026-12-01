/** Each route is parse → execute → one positional `fold(onLeft, onRight)`. */
import { Either } from "@b-jones-rfd/func-help";
import { Hono } from "hono";
import { html } from "hono/html";
import type { Execute } from "../../app/execute.js";
import {
  addTodo,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../../app/todos.js";
import { parseId, parseTitle } from "../../domain/parse.js";
import { logIfDb, statusFor } from "../http.js";
import { errorView } from "../views/errors.js";
import { page } from "../views/layout.js";
import { clearFormError, todoItem } from "../views/todo.js";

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
        (todo) => c.html(html`${todoItem(todo)}${clearFormError}`),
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
        (todo) => c.html(todoItem(todo)),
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
        () => c.body(null, 200), // empty body + outerHTML swap removes the <li>
      ),
  );

  return routes;
};
