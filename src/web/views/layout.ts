import { html } from "hono/html";
import type { Todo } from "../../domain/todo.js";
import { todoItem } from "./todo.js";

// htmx 2 doesn't swap 4xx/5xx by default; this lets our error fragments render.
const htmxConfig = JSON.stringify({
  responseHandling: [
    { code: "204", swap: false },
    { code: "[23]..", swap: true },
    { code: "(422|404|500)", swap: true, error: false },
    { code: "[45]..", swap: false, error: true },
  ],
});

export const page = (todos: Todo[]) =>
  html`<!doctype html>
    <html>
      <head>
        <meta name="htmx-config" content="${htmxConfig}" />
        <script src="https://unpkg.com/htmx.org@2"></script>
        <style>
          .done span {
            text-decoration: line-through;
            opacity: 0.6;
          }
          .error {
            color: crimson;
          }
        </style>
      </head>
      <body>
        <h1>Todos</h1>
        <form
          hx-post="/todos"
          hx-target="#todo-list"
          hx-swap="beforeend"
          hx-on::after-request="if (event.detail.xhr.status === 200) this.reset()"
        >
          <input name="title" placeholder="What needs doing?" autofocus />
          <button>Add</button>
          <div id="form-error"></div>
        </form>
        <ul id="todo-list">
          ${todos.map(todoItem)}
        </ul>
      </body>
    </html>`;
