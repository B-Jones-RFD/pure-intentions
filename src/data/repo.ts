/**
 * SQLite implementation of Repo. node:sqlite's DatabaseSync is synchronous, so IO (not AsyncIO).
 * Single-statement writes with RETURNING: no read-then-write races, and a missing id
 * simply returns no row.
 */
import { IO } from "@b-jones-rfd/func-help";
import type { DatabaseSync } from "node:sqlite";
import type { Repo } from "../app/ports.js";
import type { Priority, Todo } from "../domain/todo.js";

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

export const makeRepo = (db: DatabaseSync): Repo => {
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
  };
  return {
    list: () => IO.from(() => stmts.list.all().map((r) => toTodo(r as Row))),
    get: (id) =>
      IO.from(() => toMaybeTodo(stmts.get.get(id) as Row | undefined)),
    insert: ({ title, due, priority }) =>
      IO.from(() => toTodo(stmts.insert.get(title, due, priority) as Row)),
    update: (id, { title, due, priority }) =>
      IO.from(() =>
        toMaybeTodo(
          stmts.update.get(title, due, priority, id) as Row | undefined,
        ),
      ),
    toggle: (id) =>
      IO.from(() => toMaybeTodo(stmts.toggle.get(id) as Row | undefined)),
    remove: (id) =>
      IO.from(() => toMaybeTodo(stmts.remove.get(id) as Row | undefined)),
    /**
     * BEGIN, run `work` under attempt(), then COMMIT or ROLLBACK. func-help 0.6.4 has no
     * IO counterpart to AsyncIO.fromExcept, so the failure is rethrown from inside `map`
     * after ROLLBACK; execute's own attempt() catches it and makes it a db AppError.
     */
    transaction: <A>(work: IO<A>): IO<A> =>
      IO.from(() => db.exec("BEGIN"))
        .bind(() => work.attempt())
        .map((result) =>
          result.fold(
            (err) => {
              db.exec("ROLLBACK");
              throw err;
            },
            (a) => {
              db.exec("COMMIT");
              return a;
            },
          ),
        ),
  };
};
