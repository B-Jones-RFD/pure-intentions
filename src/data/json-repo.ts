/**
 * JSON-file implementation of Repo, through fs/promises, so every method is AsyncIO.from.
 *
 * Each call reads the whole file. A change reads it, changes it in memory and writes the
 * whole file back: to a temp file first, then a rename, so a reader never sees half a file.
 * Changes queue at the gate, so two requests can't both read the old file and each write
 * back their own version (one of them would be lost).
 *
 * A transaction holds the gate, reads the file once, runs its work on that copy in memory and
 * writes once at the end. If the work fails nothing is written, which is the rollback.
 *
 * A missing file is an empty store. A file that isn't a store rejects, like any I/O error,
 * and execute turns that into a db AppError.
 */
import { AsyncIO } from "@b-jones-rfd/func-help";
import { readFile, rename, writeFile } from "node:fs/promises";
import type { Repo } from "../app/ports.js";
import { statsOf } from "../domain/stats.js";
import type { Todo } from "../domain/todo.js";
import { makeGate } from "./gate.js";

/** The file's contents. `nextId` only grows, as SQLite's ids do, so a removed id isn't reused. */
type Store = { nextId: number; todos: Todo[] };

const parseStore = (text: string, path: string): Store => {
  const data: unknown = JSON.parse(text);
  const ok =
    typeof data === "object" &&
    data !== null &&
    Number.isInteger((data as Store).nextId) &&
    Array.isArray((data as Store).todos);
  if (!ok) throw new Error(`${path} is not a todo store`);
  return data as Store;
};

const load = (path: string): Promise<Store> =>
  readFile(path, "utf8").then(
    (text) => parseStore(text, path),
    (e: NodeJS.ErrnoException) =>
      e.code === "ENOENT" ? { nextId: 1, todos: [] } : Promise.reject(e),
  );

const save = async (path: string, store: Store): Promise<void> => {
  const temp = `${path}.tmp`; // one writer at a time (the gate), so one temp name is enough
  await writeFile(temp, `${JSON.stringify(store, null, 2)}\n`);
  await rename(temp, path);
};

/** Callers get copies, so nothing outside can change a store held by a transaction. */
const copy = (t: Todo | undefined): Todo | undefined => (t ? { ...t } : undefined);
const find = (store: Store, id: number) => store.todos.find((t) => t.id === id);

export const makeJsonRepo = (path: string): Repo => {
  const gate = makeGate<Store>();

  /** Reads need no turn at the gate: the rename means the file is always whole. */
  const read = <A>(f: (store: Store) => A): AsyncIO<A> =>
    AsyncIO.from(() => {
      const tx = gate.current();
      return tx ? Promise.resolve(f(tx)) : load(path).then(f);
    });

  /** Inside a transaction, change its copy; outside, take a turn and write the file. */
  const change = <A>(f: (store: Store) => A): AsyncIO<A> =>
    AsyncIO.from(() => {
      const tx = gate.current();
      return tx
        ? Promise.resolve(f(tx))
        : gate.exclusive(async () => {
            const store = await load(path);
            const result = f(store);
            await save(path, store);
            return result;
          });
    });

  return {
    list: () => read((s) => [...s.todos].sort((a, b) => a.id - b.id).map((t) => ({ ...t }))),
    get: (id) => read((s) => copy(find(s, id))),
    insert: (patch) =>
      change((s) => {
        const todo: Todo = { id: s.nextId++, done: false, ...patch };
        s.todos.push(todo);
        return { ...todo };
      }),
    update: (id, { title, due, priority }) =>
      change((s) => {
        const todo = find(s, id);
        if (todo) Object.assign(todo, { title, due, priority });
        return copy(todo);
      }),
    toggle: (id) =>
      change((s) => {
        const todo = find(s, id);
        if (todo) todo.done = !todo.done;
        return copy(todo);
      }),
    remove: (id) =>
      change((s) => {
        const todo = find(s, id);
        s.todos = s.todos.filter((t) => t.id !== id);
        return copy(todo);
      }),
    restore: (todo) =>
      change((s) => {
        if (find(s, todo.id)) throw new Error(`todo ${todo.id} already exists`);
        s.todos.push({ ...todo });
        s.nextId = Math.max(s.nextId, todo.id + 1);
        return { ...todo };
      }),
    stats: (today) => read((s) => statsOf(s.todos, today)),
    transaction: (work) =>
      AsyncIO.from(() =>
        gate.current()
          ? work.run() // already inside one: join it
          : gate.exclusive(async () => {
              const store = await load(path);
              const result = await gate.within(store, () => work.run());
              await save(path, store);
              return result;
            }),
      ),
  };
};
