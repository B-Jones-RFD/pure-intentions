/**
 * SQLite implementation of Repo. node:sqlite's DatabaseSync is synchronous, so IO (not AsyncIO).
 * Single-statement writes with RETURNING: no read-then-write races, and a missing id
 * simply returns no row.
 */
import { IO } from "@b-jones-rfd/func-help";
import type { DatabaseSync } from "node:sqlite";
import type { Repo } from "../app/ports.js";
import type { Todo } from "../domain/todo.js";

type Row = Record<string, unknown>;

const toTodo = (r: Row): Todo => ({
  id: Number(r.id),
  title: String(r.title),
  done: r.done === 1,
});
const toMaybeTodo = (r: Row | undefined): Todo | undefined =>
  r ? toTodo(r) : undefined;

export const makeRepo = (db: DatabaseSync): Repo => {
  const stmts = {
    list: db.prepare("SELECT id, title, done FROM todos ORDER BY id"),
    insert: db.prepare(
      "INSERT INTO todos (title) VALUES (?) RETURNING id, title, done",
    ),
    toggle: db.prepare(
      "UPDATE todos SET done = 1 - done WHERE id = ? RETURNING id, title, done",
    ),
    remove: db.prepare(
      "DELETE FROM todos WHERE id = ? RETURNING id, title, done",
    ),
  };
  return {
    list: () => IO.from(() => stmts.list.all().map((r) => toTodo(r as Row))),
    insert: (title) => IO.from(() => toTodo(stmts.insert.get(title) as Row)),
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
