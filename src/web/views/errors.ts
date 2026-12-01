import { html } from "hono/html";
import type { AppError } from "../../domain/errors.js";

export const errorView = (e: AppError) => {
  switch (e.kind) {
    case "validation":
      return html`<p class="error">${e.message}</p>`;
    case "notFound":
      return html`<p class="error">Todo ${e.id} not found</p>`;
    case "db":
      return html`<p class="error">
        Something went wrong saving that. Try again.
      </p>`;
  }
};
