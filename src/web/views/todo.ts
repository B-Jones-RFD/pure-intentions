import { html } from "hono/html";
import type { Todo } from "../../domain/todo.js";

export const todoItem = (t: Todo) =>
  html` <li id="todo-${t.id}" class="${t.done ? "done" : ""}">
    <input
      type="checkbox"
      ${t.done ? "checked" : ""}
      hx-patch="/todos/${t.id}/toggle"
      hx-target="#todo-${t.id}"
      hx-swap="outerHTML"
    />
    <span>${t.title}</span>
    <button
      hx-delete="/todos/${t.id}"
      hx-target="#todo-${t.id}"
      hx-swap="outerHTML"
    >
      ✕
    </button>
  </li>`;

/** Sent alongside a successful add so a stale validation message clears out-of-band. */
export const clearFormError = html`<div
  id="form-error"
  hx-swap-oob="innerHTML"
></div>`;
