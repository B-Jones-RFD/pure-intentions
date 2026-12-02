import { html } from "hono/html";
import type { Issue } from "../../domain/errors.js";
import { isOverdue, PRIORITIES, type Todo } from "../../domain/todo.js";
import { issueList } from "./errors.js";

/** "Nov 28", or "Nov 28, 2027" outside the current year. Formats in UTC so the day never shifts. */
const formatDue = (due: string, today: string) => {
  const [y, m, d] = due.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: due.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
    timeZone: "UTC",
  });
};

const todoMeta = (t: Todo, today: string, overdue: boolean) =>
  html`<span class="todo-meta">
    <span class="badge priority">${t.priority}</span>
    ${t.due
      ? html`<time class="due" datetime="${t.due}"
          >Due ${formatDue(t.due, today)}${overdue ? " · overdue" : ""}</time
        >`
      : ""}
  </span>`;

/** The read-only item. `today` (YYYY-MM-DD) decides `.overdue`. */
export const todoItem = (t: Todo, today: string) => {
  const overdue = isOverdue(t, today);
  const classes = ["todo", t.done && "done", overdue && "overdue"]
    .filter(Boolean)
    .join(" ");
  return html`<li
    id="todo-${t.id}"
    class="${classes}"
    data-priority="${t.priority}"
  >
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
      ${todoMeta(t, today, overdue)}
    </div>
    <div class="todo-actions">
      <button
        class="icon edit"
        aria-label="Edit"
        hx-get="/todos/${t.id}/edit"
        hx-target="#todo-${t.id}"
        hx-swap="outerHTML"
      >
        ✎
      </button>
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
};

/** What the edit form shows: a todo's fields, or the raw values just submitted. */
export type EditValues = { title: string; due: string; priority: string };

export const editValuesOf = (t: Todo): EditValues => ({
  title: t.title,
  due: t.due ?? "",
  priority: t.priority,
});

/** Raw form values, so a rejected submit shows what the user typed. */
export const editValuesFrom = (body: Record<string, unknown>): EditValues => {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    title: str(body.title),
    due: str(body.due),
    priority: str(body.priority),
  };
};

/** The item in edit mode. Fields named in `issues` get aria-invalid and point at the error list. */
export const editItem = (
  id: number,
  values: EditValues,
  issues: readonly Issue[] = [],
) => {
  const errorsId = `todo-${id}-errors`;
  const invalid = (field: string) =>
    issues.some((i) => i.field === field)
      ? html`aria-invalid="true" aria-describedby="${errorsId}"`
      : "";
  return html`<li
    id="todo-${id}"
    class="todo editing"
    data-priority="${values.priority}"
  >
    <form
      class="edit-form"
      hx-put="/todos/${id}"
      hx-target="#todo-${id}"
      hx-swap="outerHTML"
    >
      <input
        name="title"
        value="${values.title}"
        aria-label="Title"
        ${invalid("title")}
      />
      <input
        type="date"
        name="due"
        value="${values.due}"
        aria-label="Due"
        ${invalid("due")}
      />
      <select name="priority" aria-label="Priority" ${invalid("priority")}>
        ${PRIORITIES.map(
          (p) =>
            html`<option value="${p}" ${p === values.priority ? "selected" : ""}>
              ${p}
            </option>`,
        )}
      </select>
      <div id="${errorsId}" class="form-errors">
        ${issues.length > 0 ? issueList(issues) : ""}
      </div>
      <div class="edit-actions">
        <button
          type="button"
          hx-get="/todos/${id}"
          hx-target="#todo-${id}"
          hx-swap="outerHTML"
        >
          Cancel
        </button>
        <button class="primary">Save</button>
      </div>
    </form>
  </li>`;
};

/** Sent alongside a successful add so a stale validation message clears out-of-band. */
export const clearFormError = html`<div
  id="form-error"
  hx-swap-oob="innerHTML"
></div>`;
