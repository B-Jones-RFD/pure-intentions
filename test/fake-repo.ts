/**
 * In-memory Repo over a Map: no SQLite. Every method returns AsyncIO.from(...), so calling
 * repo.list() only builds a description; `effects` counts only AsyncIOs that actually run.
 */
import { AsyncIO } from "@b-jones-rfd/func-help";
import type { Repo } from "../src/app/ports.js";
import { statsOf } from "../src/domain/stats.js";
import type { Todo, TodoPatch } from "../src/domain/todo.js";

/** A todo with the edit-todos defaults (no due date, normal priority) unless given. */
export const makeTodo = (t: Pick<Todo, "id" | "title" | "done"> & Partial<Todo>): Todo => ({
  due: null,
  priority: "normal",
  ...t,
});

/** A patch with the same defaults. */
export const makePatch = (title: string, rest: Partial<TodoPatch> = {}): TodoPatch => ({
  title,
  due: null,
  priority: "normal",
  ...rest,
});

export type FakeRepo = {
  readonly repo: Repo;
  /** How many repo effects have run (incremented inside the AsyncIO thunk). */
  readonly effects: number;
  /** The next effect that runs throws `error` instead of touching the Map. One-shot. */
  failNext(error: unknown): void;
  /**
   * The nth effect to run from now (1-based) throws `error`; the ones before it run normally.
   * One-shot. For a bulk action the list is effect 1, so "row 3" is `failOn(4, …)`.
   */
  failOn(n: number, error: unknown): void;
  /** How many times `transaction` has rolled back. */
  readonly rollbacks: number;
};

export const makeFakeRepo = (seed: readonly Todo[] = []): FakeRepo => {
  const rows = new Map<number, Todo>(seed.map((t) => [t.id, { ...t }]));
  let nextId = Math.max(0, ...seed.map((t) => t.id)) + 1;
  let effects = 0;
  let rollbacks = 0;
  let pending: { remaining: number; error: unknown } | undefined;

  // An async function: a throw in the body becomes a rejection, as in a real async store.
  const effect = <A>(body: () => A): AsyncIO<A> =>
    AsyncIO.from(async () => {
      effects++;
      if (pending && --pending.remaining === 0) {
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
    get: (id) =>
      effect(() => {
        const current = rows.get(id);
        return current ? { ...current } : undefined;
      }),
    insert: (patch) =>
      effect(() => {
        const todo: Todo = { id: nextId++, done: false, ...patch };
        rows.set(todo.id, todo);
        return { ...todo };
      }),
    update: (id, patch) =>
      effect(() => {
        const current = rows.get(id);
        if (!current) return undefined;
        const next = { ...current, ...patch };
        rows.set(id, next);
        return { ...next };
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
    restore: (todo) =>
      effect(() => {
        if (rows.has(todo.id)) throw new Error(`todo ${todo.id} already exists`);
        rows.set(todo.id, { ...todo });
        nextId = Math.max(nextId, todo.id + 1);
        return { ...todo };
      }),
    stats: (today) => effect(() => statsOf([...rows.values()], today)),
    // Same shape as the SQLite adapter: snapshot (BEGIN), attempt the work, restore on
    // failure (ROLLBACK) or keep the changes (COMMIT), then hand the result back with
    // fromExcept. Not itself an effect. No gate: tests run one use case at a time.
    transaction: (work) =>
      AsyncIO.of(undefined)
        .map(() => ({ rows: new Map(rows), nextId }))
        .bind((snapshot) => work.attempt().map((result) => ({ snapshot, result })))
        .map(({ snapshot, result }) => {
          result.fold(
            () => {
              rows.clear();
              for (const [id, t] of snapshot.rows) rows.set(id, t);
              nextId = snapshot.nextId;
              rollbacks++;
            },
            () => undefined,
          );
          return result;
        })
        .bind((result) => AsyncIO.fromExcept(result)),
  };

  return {
    repo,
    get effects() {
      return effects;
    },
    get rollbacks() {
      return rollbacks;
    },
    failNext(error) {
      pending = { remaining: 1, error };
    },
    failOn(n, error) {
      pending = { remaining: n, error };
    },
  };
};
