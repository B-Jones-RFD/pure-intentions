/** Use cases: Reader<Env, IO<Either<AppError, A>>>. The repo is injected; nothing runs until asked. */
import { Either, IO, Reader } from "@b-jones-rfd/func-help";
import { type AppError, notFound } from "../domain/errors.js";
import type { Todo, TodoPatch } from "../domain/todo.js";
import type { Env, UseCase } from "./ports.js";

export const listTodos: UseCase<Todo[]> = Reader.asks(({ repo }: Env) =>
  repo.list().map((todos) => Either.right<Todo[], AppError>(todos)),
);

export const getTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.get(id).map((t) => Either.fromNullable(t, () => notFound(id))),
  );

export const addTodo = (patch: TodoPatch): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.insert(patch).map((todo) => Either.right<Todo, AppError>(todo)),
  );

/** Replaces title, due and priority; keeps `done`. */
export const editTodo = (id: number, patch: TodoPatch): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.update(id, patch).map((t) => Either.fromNullable(t, () => notFound(id))),
  );

export const toggleTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.toggle(id).map((t) => Either.fromNullable(t, () => notFound(id))),
  );

export const removeTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.remove(id).map((t) => Either.fromNullable(t, () => notFound(id))),
  );

/*
 * Bulk actions. Both list the rows, then run one query per row with IO.traverse, inside
 * repo.transaction so either every row changes or none does. In a real app a single
 * `UPDATE todos SET done = 1 WHERE done = 0` (or `DELETE … WHERE done = 1`) would be better;
 * the per-row version is on purpose, to exercise traverse and the transaction.
 *
 * A row that vanishes between list and toggle/remove gives Left notFound via Either.traverse.
 * That check runs after the transaction has committed; inside one SQLite transaction on one
 * connection the rows can't vanish, so it is a guard, not a rollback path.
 */

/** Marks every active todo done. Right holds the todos it changed. */
export const completeAll: UseCase<Todo[]> = Reader.asks(({ repo }: Env) =>
  repo
    .transaction(
      repo
        .list()
        .map((todos) => todos.filter((t) => !t.done))
        .bind((active) =>
          IO.traverse(active, (t) =>
            repo
              .toggle(t.id)
              .map((r) => Either.fromNullable<AppError, Todo>(r, () => notFound(t.id))),
          ),
        ),
    )
    .map((results) => Either.traverse(results, (r) => r)),
);

/** Removes every done todo. Right holds how many it removed. */
export const clearCompleted: UseCase<number> = Reader.asks(({ repo }: Env) =>
  repo
    .transaction(
      repo
        .list()
        .map((todos) => todos.filter((t) => t.done))
        .bind((done) =>
          IO.traverse(done, (t) =>
            repo
              .remove(t.id)
              .map((r) => Either.fromNullable<AppError, Todo>(r, () => notFound(t.id))),
          ),
        ),
    )
    .map((results) => Either.traverse(results, (r) => r).map((removed) => removed.length)),
);
