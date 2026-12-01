import type { AppError } from "../domain/errors.js";

export const statusFor = (e: AppError) =>
  e.kind === "validation" ? 422 : e.kind === "notFound" ? 404 : 500;

export const logIfDb = (e: AppError) => {
  if (e.kind === "db") console.error(e.error); // never sent to the browser
  return e;
};
