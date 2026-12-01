export type AppError =
  | { kind: "validation"; field: string; message: string }
  | { kind: "notFound"; id: number }
  | { kind: "db"; error: Error };

export const validation = (field: string, message: string): AppError => ({
  kind: "validation",
  field,
  message,
});
export const notFound = (id: number): AppError => ({ kind: "notFound", id });
export const dbError = (error: Error): AppError => ({ kind: "db", error });
