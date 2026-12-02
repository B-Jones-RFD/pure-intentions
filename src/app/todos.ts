/** Use cases: Reader<Env, IO<Either<AppError, A>>>. The repo is injected; nothing runs until asked. */
import { Either, IO, Reader } from "@b-jones-rfd/func-help";
import { type AppError, notFound } from "../domain/errors.js";
import type { Todo, TodoPatch } from "../domain/todo.js";
import { applyView, type ViewOptions } from "../domain/view.js";
import type { Env, UseCase } from "./ports.js";

/** The list, read under an environment that also carries the view for this request. */
type ViewEnv = Env & { view: ViewOptions };

const listViewed: Reader<ViewEnv, IO<Either<AppError, Todo[]>>> = Reader.asks(
  ({ repo, view }: ViewEnv) =>
    repo.list().map((todos) => Either.right<Todo[], AppError>(applyView(todos, view))),
);

/**
 * The todos that `view` shows, in its order. `local` narrows the environment for one request:
 * it turns the Reader<ViewEnv, …> above into a Reader<Env, …>, so this is still a UseCase and
 * `execute` doesn't change.
 *
 * The plain-argument version, which the brief asked to compare, reads like this:
 *
 *   export const listTodos = (view: ViewOptions): UseCase<Todo[]> =>
 *     Reader.asks(({ repo }: Env) =>
 *       repo.list().map((todos) => Either.right<Todo[], AppError>(applyView(todos, view))));
 *
 * It is shorter and needs no ViewEnv. `local` is kept because it separates *what the use case
 * reads* (repo and view, both from the environment) from *where the view comes from* (this one
 * request), which pays off once more than one use case reads the same per-request value.
 */
export const listTodos = (view: ViewOptions): UseCase<Todo[]> =>
  listViewed.local((env: Env) => ({ ...env, view }));

export const getTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.get(id).map((t) => Either.fromNullable(t, () => notFound(id))),
  );

/*
 * Logging. A use case logs inside its IO, so a line is written only when the query runs:
 * building or reading a use case logs nothing. `insert` always gives a todo, so addTodo uses
 * IO#tap. The others can find no row, so they log with Either#tap inside `map`, which runs
 * on Right (the row was found) only.
 */

export const addTodo = (patch: TodoPatch): UseCase<Todo> =>
  Reader.asks(({ repo, log, requestId }: Env) =>
    repo
      .insert(patch)
      .tap((t) => log.info("todo.added", { requestId, id: t.id }))
      .map((todo) => Either.right<Todo, AppError>(todo)),
  );

/** Replaces title, due and priority; keeps `done`. */
export const editTodo = (id: number, patch: TodoPatch): UseCase<Todo> =>
  Reader.asks(({ repo, log, requestId }: Env) =>
    repo.update(id, patch).map((t) =>
      Either.fromNullable<AppError, Todo>(t, () => notFound(id)).tap((found) =>
        log.info("todo.edited", { requestId, id: found.id }),
      ),
    ),
  );

export const toggleTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo, log, requestId }: Env) =>
    repo.toggle(id).map((t) =>
      Either.fromNullable<AppError, Todo>(t, () => notFound(id)).tap((found) =>
        log.info("todo.toggled", { requestId, id: found.id }),
      ),
    ),
  );

export const removeTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo, log, requestId }: Env) =>
    repo.remove(id).map((t) =>
      Either.fromNullable<AppError, Todo>(t, () => notFound(id)).tap((found) =>
        log.info("todo.removed", { requestId, id: found.id }),
      ),
    ),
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
