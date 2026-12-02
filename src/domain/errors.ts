export type Issue = { field: string; message: string };

/** Every input failure: one or more issues, one per bad field (or per check within one). */
export type Invalid = { kind: "invalid"; issues: Issue[] };

export type AppError =
  | Invalid
  | { kind: "notFound"; id: number }
  | { kind: "db"; error: Error };

/** One issue on one field. */
export const validation = (field: string, message: string): Invalid => ({
  kind: "invalid",
  issues: [{ field, message }],
});
/** Joins several Invalids into one, keeping their issues in order. */
export const mergeInvalid = (errors: readonly Invalid[]): Invalid => ({
  kind: "invalid",
  issues: errors.flatMap((e) => e.issues),
});
export const notFound = (id: number): AppError => ({ kind: "notFound", id });
export const dbError = (error: Error): AppError => ({ kind: "db", error });
