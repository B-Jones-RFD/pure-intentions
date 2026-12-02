/**
 * SQLite implementation of Repo. node:sqlite's DatabaseSync is synchronous, so the queries are
 * written as IO (sqliteQueries, unchanged from before async-adapter) and lifted into AsyncIO
 * with AsyncIO.fromIO. Single-statement writes with RETURNING: no read-then-write races, and a
 * missing id simply returns no row.
 */
import { AsyncIO, IO } from "@b-jones-rfd/func-help";
import type { DatabaseSync } from "node:sqlite";
import type { Repo } from "../app/ports.js";
import { type Stats, statsFrom } from "../domain/stats.js";
import type { Priority, Todo, TodoPatch } from "../domain/todo.js";
import { makeGate } from "./gate.js";

type Row = Record<string, unknown>;

const toTodo = (r: Row): Todo => ({
  id: Number(r.id),
  title: String(r.title),
  done: r.done === 1,
  due: r.due == null ? null : String(r.due),
  priority: String(r.priority) as Priority, // the column's CHECK keeps it to the three values
});
const toMaybeTodo = (r: Row | undefined): Todo | undefined =>
  r ? toTodo(r) : undefined;

/** The queries as IO: what the adapter was before async-adapter, minus transaction. */
const sqliteQueries = (db: DatabaseSync) => {
  const cols = "id, title, done, due, priority";
  const stmts = {
    list: db.prepare(`SELECT ${cols} FROM todos ORDER BY id`),
    get: db.prepare(`SELECT ${cols} FROM todos WHERE id = ?`),
    insert: db.prepare(
      `INSERT INTO todos (title, due, priority) VALUES (?, ?, ?) RETURNING ${cols}`,
    ),
    update: db.prepare(
      `UPDATE todos SET title = ?, due = ?, priority = ? WHERE id = ? RETURNING ${cols}`,
    ),
    toggle: db.prepare(
      `UPDATE todos SET done = 1 - done WHERE id = ? RETURNING ${cols}`,
    ),
    remove: db.prepare(`DELETE FROM todos WHERE id = ? RETURNING ${cols}`),
    // A taken id fails the primary key, so the insert throws and the AsyncIO rejects.
    restore: db.prepare(
      `INSERT INTO todos (${cols}) VALUES (?, ?, ?, ?, ?) RETURNING ${cols}`,
    ),
    // Same rule as isOverdue: not done, has a due date, and it is before today.
    stats: db.prepare(`SELECT count(*) AS total,
        coalesce(sum(done), 0) AS done,
        coalesce(sum(done = 0 AND due IS NOT NULL AND due < ?), 0) AS overdue
      FROM todos`),
  };
  return {
    list: () => IO.from(() => stmts.list.all().map((r) => toTodo(r as Row))),
    get: (id: number) =>
      IO.from(() => toMaybeTodo(stmts.get.get(id) as Row | undefined)),
    insert: ({ title, due, priority }: TodoPatch) =>
      IO.from(() => toTodo(stmts.insert.get(title, due, priority) as Row)),
    update: (id: number, { title, due, priority }: TodoPatch) =>
      IO.from(() =>
        toMaybeTodo(
          stmts.update.get(title, due, priority, id) as Row | undefined,
        ),
      ),
    toggle: (id: number) =>
      IO.from(() => toMaybeTodo(stmts.toggle.get(id) as Row | undefined)),
    remove: (id: number) =>
      IO.from(() => toMaybeTodo(stmts.remove.get(id) as Row | undefined)),
    restore: ({ id, title, done, due, priority }: Todo) =>
      IO.from(() => toTodo(stmts.restore.get(id, title, done ? 1 : 0, due, priority) as Row)),
    stats: (today: string): IO<Stats> =>
      IO.from(() => {
        const r = stmts.stats.get(today) as Row;
        return statsFrom({
          total: Number(r.total),
          done: Number(r.done),
          overdue: Number(r.overdue),
        });
      }),
  };
};

export const makeSqliteRepo = (db: DatabaseSync): Repo => {
  const q = sqliteQueries(db);
  /*
   * One connection is shared by every request, and a transaction now spans awaits. A query
   * from another request that ran while one was open would join it (and be rolled back with
   * it), and a second BEGIN would fail. So everything outside a transaction waits its turn at
   * the gate; queries inside one run straight away.
   */
  const gate = makeGate<"open">();
  const lift = <A>(io: IO<A>): AsyncIO<A> => {
    const once = AsyncIO.fromIO(io);
    return AsyncIO.from(() =>
      gate.current() ? once.run() : gate.exclusive(() => once.run()),
    );
  };
  const exec = (sql: string) => AsyncIO.fromIO(IO.from(() => db.exec(sql)));

  /**
   * BEGIN, run `work` under attempt(), then COMMIT or ROLLBACK and hand the Except back with
   * AsyncIO.fromExcept. The IO version had to rethrow from inside `map` (0.6.4 has no
   * IO.fromExcept); AsyncIO has one, so no throw is needed here.
   */
  const inTransaction = <A>(work: AsyncIO<A>): AsyncIO<A> =>
    exec("BEGIN")
      .bind(() => work.attempt())
      .bind((result) =>
        exec(result.fold(() => "ROLLBACK", () => "COMMIT")).map(() => result),
      )
      .bind((result) => AsyncIO.fromExcept(result));

  return {
    list: () => lift(q.list()),
    get: (id) => lift(q.get(id)),
    insert: (patch) => lift(q.insert(patch)),
    update: (id, patch) => lift(q.update(id, patch)),
    toggle: (id) => lift(q.toggle(id)),
    remove: (id) => lift(q.remove(id)),
    restore: (todo) => lift(q.restore(todo)),
    stats: (today) => lift(q.stats(today)),
    transaction: (work) => {
      const tx = inTransaction(work);
      return AsyncIO.from(() =>
        gate.current()
          ? work.run() // already inside one: SQLite has no nested BEGIN, so join it
          : gate.exclusive(() => gate.within("open", () => tx.run())),
      );
    },
  };
};
