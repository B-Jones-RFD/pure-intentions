export type Priority = "low" | "normal" | "high";
export const PRIORITIES: readonly Priority[] = ["low", "normal", "high"];

/** `due` is an ISO calendar date (YYYY-MM-DD) or null. */
export type Todo = {
  id: number;
  title: string;
  done: boolean;
  due: string | null;
  priority: Priority;
};

/** The editable fields: what the add and edit forms parse into. */
export type TodoPatch = { title: string; due: string | null; priority: Priority };

/**
 * True when the todo has a due date before `today` (YYYY-MM-DD) and isn't done.
 * ISO dates compare correctly as strings. `today` is passed in so the domain never reads the clock.
 */
export const isOverdue = (todo: Todo, today: string): boolean =>
  !todo.done && todo.due !== null && todo.due < today;
