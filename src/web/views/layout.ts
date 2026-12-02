import { html } from "hono/html";
import type { Available } from "../../domain/history.js";
import type { Stats } from "../../domain/stats.js";
import type { Todo } from "../../domain/todo.js";
import type { ViewOptions } from "../../domain/view.js";
import { historyButtons } from "./history.js";
import { todoList } from "./list.js";
import { statsPanel } from "./stats.js";
import { toolbar } from "./toolbar.js";

// htmx 2 doesn't swap 4xx/5xx by default; this lets our error fragments render.
const htmxConfig = JSON.stringify({
  responseHandling: [
    { code: "204", swap: false },
    { code: "[23]..", swap: true },
    { code: "(422|404|500)", swap: true, error: false },
    { code: "[45]..", swap: false, error: true },
  ],
});

/**
 * What the full page shows: the stats (for the panel and the bulk buttons) and the todos in
 * view, what can be undone or redone, plus the id of the request that rendered it, for the
 * footer.
 */
export type PageData = {
  stats: Stats;
  visible: Todo[];
  view: ViewOptions;
  today: string;
  history: Available;
  requestId: string;
};

/** Styles: public/styles/base.css (layout, components) + theme-card.css (tokens). */
export const page = ({ stats, visible, view, today, history, requestId }: PageData) =>
  html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Todos</title>
        <meta name="htmx-config" content="${htmxConfig}" />
        <link rel="stylesheet" href="/styles/base.css" />
        <link rel="stylesheet" href="/styles/theme-card.css" />
        <script src="https://unpkg.com/htmx.org@2"></script>
      </head>
      <body>
        <main class="app">
          <header class="app-header">
            <h1>Todos</h1>
            ${historyButtons(history)}
          </header>

          ${statsPanel(stats)}

          <div class="add-form-wrap">
            <form
              class="add-form"
              hx-post="/todos"
              hx-target="#todo-list"
              hx-swap="innerHTML"
              hx-on::after-request="if (event.detail.xhr.status === 200) this.reset()"
            >
              <label class="visually-hidden" for="new-title">Title</label>
              <input
                id="new-title"
                name="title"
                placeholder="What needs doing?"
                autofocus
              />
              <label class="visually-hidden" for="new-due">Due</label>
              <input id="new-due" type="date" name="due" />
              <label class="visually-hidden" for="new-priority">Priority</label>
              <select id="new-priority" name="priority">
                <option value="low">Low</option>
                <option value="normal" selected>Normal</option>
                <option value="high">High</option>
              </select>
              <button class="primary">Add</button>
            </form>
            <div id="form-error" class="form-errors"></div>
          </div>

          ${toolbar(stats, view)}

          <ul id="todo-list" class="todo-list">
            ${todoList(visible, view, today)}
          </ul>

          <footer class="app-footer">request ${requestId.slice(0, 8)}</footer>
        </main>
      </body>
    </html>`;
