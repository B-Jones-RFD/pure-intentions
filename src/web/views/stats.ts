import { html } from "hono/html";
import type { Stats } from "../../domain/stats.js";

const stat = (value: string | number, label: string) =>
  html`<li class="stat">
    <span class="stat-value">${value}</span><span class="stat-label">${label}</span>
  </li>`;

/**
 * The progress panel. Every route that changes todos sends it again with `oob`, so htmx swaps
 * it into #stats out-of-band, whatever the response's main target is.
 */
export const statsPanel = (s: Stats, oob = false) =>
  html`<section
    id="stats"
    class="stats"
    aria-label="Progress"
    ${oob ? html`hx-swap-oob="true"` : ""}
  >
    <ul class="stat-list">
      ${stat(s.total, "total")} ${stat(s.active, "active")} ${stat(s.done, "done")}
      ${stat(`${s.percent}%`, "complete")} ${stat(s.overdue, "overdue")}
    </ul>
    <div
      class="meter"
      role="progressbar"
      aria-label="Complete"
      aria-valuenow="${s.percent}"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <span style="width: ${s.percent}%"></span>
    </div>
  </section>`;
