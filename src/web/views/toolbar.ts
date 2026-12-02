import { html } from "hono/html";
import type { Todo } from "../../domain/todo.js";

/**
 * Event name sent in the HX-Trigger header by every route that changes todos. The toolbar
 * listens for it and re-fetches itself, so its buttons' disabled state stays current after
 * a single toggle, delete or add as well as after a bulk action.
 */
export const TODOS_CHANGED = "todos-changed";

/** Response headers for a successful change. */
export const changed = { "HX-Trigger": TODOS_CHANGED } as const;

const disabledIf = (cond: boolean) => (cond ? "disabled" : "");

export const toolbar = (todos: Todo[]) => {
  const anyActive = todos.some((t) => !t.done);
  const anyDone = todos.some((t) => t.done);
  return html`<div
    id="toolbar"
    class="toolbar"
    hx-get="/toolbar"
    hx-trigger="${TODOS_CHANGED} from:body"
    hx-swap="outerHTML"
  >
    <div class="bulk">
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
    </div>
  </div>`;
};
