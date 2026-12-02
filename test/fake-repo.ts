/**
 * In-memory Repo over a Map: no SQLite. Every method returns IO.from(...), so calling
 * repo.list() only builds a description; `effects` counts only IOs that actually run.
 */
import { IO } from "@b-jones-rfd/func-help";
import type { Repo } from "../src/app/ports.js";
import type { Todo } from "../src/domain/todo.js";

export type FakeRepo = {
  readonly repo: Repo;
  /** How many repo effects have run (incremented inside the IO thunk). */
  readonly effects: number;
  /** The next effect that runs throws `error` instead of touching the Map. One-shot. */
  failNext(error: unknown): void;
};

export const makeFakeRepo = (seed: readonly Todo[] = []): FakeRepo => {
  const rows = new Map<number, Todo>(seed.map((t) => [t.id, { ...t }]));
  let nextId = Math.max(0, ...seed.map((t) => t.id)) + 1;
  let effects = 0;
  let pending: { error: unknown } | undefined;

  const effect = <A>(body: () => A): IO<A> =>
    IO.from(() => {
      effects++;
      if (pending) {
        const { error } = pending;
        pending = undefined;
        throw error;
      }
      return body();
    });

  const repo: Repo = {
    list: () =>
      effect(() =>
        [...rows.values()].sort((a, b) => a.id - b.id).map((t) => ({ ...t })),
      ),
    insert: (title) =>
      effect(() => {
        const todo: Todo = { id: nextId++, title, done: false };
        rows.set(todo.id, todo);
        return { ...todo };
      }),
    toggle: (id) =>
      effect(() => {
        const current = rows.get(id);
        if (!current) return undefined;
        const next = { ...current, done: !current.done };
        rows.set(id, next);
        return { ...next };
      }),
    remove: (id) =>
      effect(() => {
        const current = rows.get(id);
        rows.delete(id);
        return current ? { ...current } : undefined;
      }),
  };

  return {
    repo,
    get effects() {
      return effects;
    },
    failNext(error) {
      pending = { error };
    },
  };
};
