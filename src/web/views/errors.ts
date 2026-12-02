import { html } from "hono/html";
import type { AppError, Issue } from "../../domain/errors.js";

/** Every issue as one list, in the order they were found. */
export const issueList = (issues: readonly Issue[]) =>
  html`<ul>
    ${issues.map((i) => html`<li class="error">${i.message}</li>`)}
  </ul>`;

export const errorView = (e: AppError) => {
  switch (e.kind) {
    case "invalid":
      return issueList(e.issues);
    case "notFound":
      return html`<p class="error">Todo ${e.id} not found</p>`;
    case "db":
      return html`<p class="error">
        Something went wrong saving that. Try again.
      </p>`;
  }
};
