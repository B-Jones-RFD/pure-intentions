import { html } from "hono/html";
import type { Todo } from "../../domain/todo.js";
import type { ViewOptions } from "../../domain/view.js";
import { todoItem } from "./todo.js";
import { filters } from "./toolbar.js";

/** What an empty list says, so it fits the filter and search that emptied it. */
export const emptyMessage = ({ show, q }: ViewOptions): string => {
  if (q !== "") {
    const which = show === "all" ? "todos" : `${show} todos`;
    return `No ${which} match “${q}”.`;
  }
  switch (show) {
    case "all":
      return "Nothing to do yet. Add a todo above.";
    case "active":
      return "Nothing left to do.";
    case "done":
      return "Nothing done yet.";
  }
};

/**
 * The contents of #todo-list. The `.empty` item is always there, last; CSS shows it only
 * while it is the list's only child. So when a toggle or delete removes the last visible
 * item, the message appears without the route having to re-render the list.
 */
export const todoList = (todos: Todo[], view: ViewOptions, today: string) =>
  html`${todos.map((t) => todoItem(t, today))}
    <li class="empty">${emptyMessage(view)}</li>`;

/** What GET / returns to htmx: the list, plus the show links swapped out-of-band. */
export const listFragment = (todos: Todo[], view: ViewOptions, today: string) =>
  html`${todoList(todos, view, today)}${filters(view, true)}`;
