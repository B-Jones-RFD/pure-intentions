/** Use cases: Reader<Env, AsyncIO<Either<AppError, A>>>. The repo is injected; nothing runs until asked. */
import { AsyncIO, Either, Reader } from "@b-jones-rfd/func-help";
import { type AppError, notFound } from "../domain/errors.js";
import type { Stats } from "../domain/stats.js";
import type { Todo, TodoPatch } from "../domain/todo.js";
import { applyView, type ViewOptions } from "../domain/view.js";
import type { Env, UseCase } from "./ports.js";

/** The list, read under an environment that also carries the view for this request. */
type ViewEnv = Env & { view: ViewOptions };

const listViewed: Reader<ViewEnv, AsyncIO<Either<AppError, Todo[]>>> = Reader.asks(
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

/** The stats panel on its own: what /toolbar/bulk needs. */
export const getStats = (today: string): UseCase<Stats> =>
  Reader.asks(({ repo }: Env) =>
    repo.stats(today).map((stats) => Either.right<Stats, AppError>(stats)),
  );

/**
 * What the full page needs: the todos in view and the stats. AsyncIO.concurrently starts both
 * queries at once, so the page waits for the slower one, not for both in turn. The tuple's
 * types are inferred without `as const` (concurrently takes a `const` type parameter).
 */
export const pageData = (
  view: ViewOptions,
  today: string,
): UseCase<{ todos: Todo[]; stats: Stats }> =>
  Reader.asks(({ repo }: Env) =>
    AsyncIO.concurrently([repo.list(), repo.stats(today)]).map(([todos, stats]) =>
      Either.right<{ todos: Todo[]; stats: Stats }, AppError>({
        todos: applyView(todos, view),
        stats,
      }),
    ),
  );

/**
 * Runs `write`, then, only if it succeeded, reads the stats for the panel's out-of-band
 * refresh. The stats query has to wait for the write, so this is `bind`, not `concurrently`.
 */
export const withStats = <A>(write: UseCase<A>, today: string): UseCase<[A, Stats]> =>
  Reader.asks((env: Env) =>
    write.run(env).bind((result) =>
      result.fold(
        (e) => AsyncIO.of(Either.left<AppError, [A, Stats]>(e)),
        (a) =>
          env.repo
            .stats(today)
            .map((stats) => Either.right<[A, Stats], AppError>([a, stats])),
      ),
    ),
  );

/*
 * Logging. A use case logs inside its AsyncIO, so a line is written only when the query runs:
 * building or reading a use case logs nothing. `insert` always gives a todo, so addTodo uses
 * AsyncIO#tap. The others can find no row, so they log with Either#tap inside `map`, which runs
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
 * Bulk actions. Both list the rows, then run one query per row with AsyncIO.traverse, inside
 * repo.transaction so either every row changes or none does. In a real app a single
 * `UPDATE todos SET done = 1 WHERE done = 0` (or `DELETE … WHERE done = 1`) would be better;
 * the per-row version is on purpose, to exercise traverse and the transaction.
 *
 * traverse, not mapConcurrently: each write starts after the one before it finishes. The JSON
 * store needs that (its transaction changes one copy in memory), and it keeps "every row or
 * none" meaning what it did with IO. Reads may run together; see pageData.
 *
 * A row that vanishes between list and toggle/remove gives Left notFound via Either.traverse.
 * That check runs after the transaction has committed; inside one transaction (which both
 * adapters keep other requests out of) the rows can't vanish, so it is a guard, not a
 * rollback path.
 *
 * completeAll is written as an AsyncIO.do block and clearCompleted with `bind`, to compare.
 */

/** Marks every active todo done. Right holds the todos it changed. */
export const completeAll: UseCase<Todo[]> = Reader.asks(({ repo }: Env) =>
  repo
    .transaction(
      AsyncIO.do(function* () {
        const todos = yield* repo.list();
        return yield* AsyncIO.traverse(
          todos.filter((t) => !t.done),
          (t) =>
            repo
              .toggle(t.id)
              .map((r) => Either.fromNullable<AppError, Todo>(r, () => notFound(t.id))),
        );
      }),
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
          AsyncIO.traverse(done, (t) =>
            repo
              .remove(t.id)
              .map((r) => Either.fromNullable<AppError, Todo>(r, () => notFound(t.id))),
          ),
        ),
    )
    .map((results) => Either.traverse(results, (r) => r).map((removed) => removed.length)),
);
