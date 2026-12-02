import type { AppError } from "../domain/errors.js";
import { defaultView, parseView, type ViewOptions } from "../domain/view.js";

/**
 * The view the browser is showing, read from the query string of the HX-Current-URL header
 * that htmx sends with every request. Write routes use it to keep the filter after a change.
 * No header, or one that isn't a URL, means the default view.
 */
export const viewFromCurrentUrl = (header: string | undefined): ViewOptions =>
  header !== undefined && URL.canParse(header)
    ? parseView(Object.fromEntries(new URL(header).searchParams))
    : defaultView;

export const statusFor = (e: AppError) =>
  e.kind === "invalid" ? 422 : e.kind === "notFound" ? 404 : 500;

export const logIfDb = (e: AppError) => {
  if (e.kind === "db") console.error(e.error); // never sent to the browser
  return e;
};

/** Reads the clock: today's date as YYYY-MM-DD in the server's local time zone. */
export const localToday = (): string => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};
