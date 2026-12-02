/**
 * Undo and redo as pure State transitions. Nothing here touches storage: `undo` and `redo` only
 * move a Change between the two stacks and say what to apply. app/history.ts applies it, and
 * execute keeps the one History there is.
 */
import { State } from "@b-jones-rfd/func-help";
import type { Todo, TodoPatch } from "./todo.js";

/** One change to the todos, with what it takes to reverse it. */
export type Change =
  | { kind: "added"; todo: Todo }
  | { kind: "removed"; todo: Todo }
  | { kind: "toggled"; id: number }
  | { kind: "edited"; id: number; before: TodoPatch; after: TodoPatch }
  | { kind: "batch"; changes: Change[] };

/** `past` ends with the latest change; `future` ends with the next one to redo. */
export type History = { past: Change[]; future: Change[] };

export const emptyHistory: History = { past: [], future: [] };

/** The most changes kept. Older ones drop off the start of `past`. */
export const HISTORY_LIMIT = 50;

/** The change that reverses `c`. A batch is reversed in reverse order. */
export const invert = (c: Change): Change => {
  switch (c.kind) {
    case "added":
      return { kind: "removed", todo: c.todo };
    case "removed":
      return { kind: "added", todo: c.todo };
    case "toggled":
      return c; // flipping again is its own inverse
    case "edited":
      return { kind: "edited", id: c.id, before: c.after, after: c.before };
    case "batch":
      return { kind: "batch", changes: c.changes.toReversed().map(invert) };
  }
};

/** A batch that changes nothing, such as Complete all with nothing active. */
const isEmpty = (c: Change): boolean => c.kind === "batch" && c.changes.every(isEmpty);

/**
 * Adds `c` to the past and clears the future. A change that changes nothing is not recorded,
 * so it neither takes an undo step nor clears the redo stack.
 */
export const record = (c: Change): State<History, void> =>
  isEmpty(c)
    ? State.of<History, void>(undefined)
    : State.modify<History>((h) => ({
        past: [...h.past, c].slice(-HISTORY_LIMIT),
        future: [],
      }));

/** Moves the latest change to the future. The value is what to apply: its inverse. */
export const undo: State<History, Change | undefined> = State.do(function* () {
  const h = yield* State.get<History>();
  const last = h.past.at(-1);
  if (!last) return undefined;
  yield* State.put<History>({ past: h.past.slice(0, -1), future: [...h.future, last] });
  return invert(last);
});

/**
 * Moves the next change back to the past. The value is what to apply: the change itself.
 * Written with `bind`, to compare with `undo`'s do block. No cap needed: past and future
 * together never hold more than `record` allowed.
 */
export const redo: State<History, Change | undefined> = State.get<History>().bind((h) => {
  const next = h.future.at(-1);
  return next
    ? State.put<History>({ past: [...h.past, next], future: h.future.slice(0, -1) }).map(
        () => next,
      )
    : State.of<History, Change | undefined>(undefined);
});

/** Whether there is anything to undo or redo: what the history buttons need. */
export type Available = { undo: boolean; redo: boolean };

export const available: State<History, Available> = State.gets((h: History) => ({
  undo: h.past.length > 0,
  redo: h.future.length > 0,
}));
