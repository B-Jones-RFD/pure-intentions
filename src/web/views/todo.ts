import { html } from "hono/html";
import type { Todo } from "../../domain/todo.js";

export const todoItem = (t: Todo) =>
  html`<li id="todo-${t.id}" class="todo${t.done ? " done" : ""}">
    <input
      type="checkbox"
      aria-label="Done"
      ${t.done ? "checked" : ""}
      hx-patch="/todos/${t.id}/toggle"
      hx-target="#todo-${t.id}"
      hx-swap="outerHTML"
    />
    <div class="todo-body">
      <span class="todo-title">${t.title}</span>
    </div>
    <div class="todo-actions">
      <button
        class="icon delete"
        aria-label="Delete"
        hx-delete="/todos/${t.id}"
        hx-target="#todo-${t.id}"
        hx-swap="outerHTML"
      >
        ✕
      </button>
    </div>
  </li>`;

/** Sent alongside a successful add so a stale validation message clears out-of-band. */
export const clearFormError = html`<div
  id="form-error"
  hx-swap-oob="innerHTML"
></div>`;
