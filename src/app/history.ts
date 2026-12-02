/**
 * Where history meets storage. `apply` writes a Change to the repo; `undoChange` and
 * `redoChange` pop the history (pure State, domain/history.ts) and apply what it gives back,
 * as one StateT over AsyncIO. execute runs them against the one History it holds.
 */
import {
  AsyncIO,
  Either,
  Except,
  type Monad,
  Reader,
  type State,
  StateT,
} from "@b-jones-rfd/func-help";
import { type AppError, notFound } from "../domain/errors.js";
import { type Change, type History, redo, undo } from "../domain/history.js";
import type { Todo } from "../domain/todo.js";
import type { Env, Repo, UseCase } from "./ports.js";

/**
 * Carries a missing row out of the transaction as a rejection, so the transaction rolls back,
 * then back into an AppError. A batch is all or nothing: half an undo is worse than none.
 */
class Rollback extends Error {
  constructor(readonly appError: AppError) {
    super("rolled back");
  }
}

const found =
  (id: number) =>
  (t: Todo | undefined): AsyncIO<Todo[]> =>
    t ? AsyncIO.of([t]) : AsyncIO.fromExcept(Except.failed(new Rollback(notFound(id))));

/** One change against the repo. Rejects with Rollback if a row it needs isn't there. */
const write = (repo: Repo, c: Change): AsyncIO<Todo[]> => {
  switch (c.kind) {
    case "added":
      return repo.restore(c.todo).map((t) => [t]);
    case "removed":
      return repo.remove(c.todo.id).bind(found(c.todo.id));
    case "toggled":
      return repo.toggle(c.id).bind(found(c.id));
    case "edited":
      return repo.update(c.id, c.after).bind(found(c.id));
    case "batch":
      return AsyncIO.traverse(c.changes, (child) => write(repo, child)).map((ts) => ts.flat());
  }
};

/** Writes `change` in one transaction. Right holds the todos it touched. */
export const apply = (change: Change): UseCase<Todo[]> =>
  Reader.asks(({ repo }: Env) =>
    repo
      .transaction(write(repo, change))
      .attempt()
      .bind((result) =>
        result.fold(
          (e) =>
            e instanceof Rollback
              ? AsyncIO.of(Either.left<AppError, Todo[]>(e.appError))
              : AsyncIO.fromExcept(Except.failed<Either<AppError, Todo[]>>(e)), // execute's db error
          (todos) => AsyncIO.of(Either.right<Todo[], AppError>(todos)),
        ),
      ),
  );

/** AsyncIO's `of`, typed as the `Mof` every StateT call takes. */
const ofAsync = <T>(value: T): Monad<T> => AsyncIO.of(value);

/**
 * Undo or redo: a StateT over AsyncIO, read from the Env. Its value is the Change it applied,
 * or undefined when there was nothing to move. Run it with `execute.travel`.
 */
export type Travel = Reader<Env, StateT<History, Either<AppError, Change | undefined>>>;

/**
 * Gets the history, works out the move with the pure State, applies the change, and only then
 * puts the new history. A Left from `apply` skips the put, and a rejection never reaches it,
 * so a failed undo leaves the history as it was.
 */
const travel = (name: "undo" | "redo", move: State<History, Change | undefined>): Travel =>
  Reader.asks((env: Env) =>
    StateT.do(function* () {
      const before = yield* StateT.get<History>(ofAsync);
      const [change, after] = move.run(before);
      if (!change) return Either.right<Change | undefined, AppError>(undefined);
      const applied = yield* StateT.lift<History, Either<AppError, Todo[]>>(
        apply(change).run(env),
        ofAsync,
      );
      if (applied.isLeft()) return applied.map((): Change | undefined => change);
      yield* StateT.put(after, ofAsync);
      env.log.info(`history.${name}`, { requestId: env.requestId, change: change.kind });
      return Either.right<Change | undefined, AppError>(change);
    }, ofAsync),
  );

export const undoChange: Travel = travel("undo", undo);
export const redoChange: Travel = travel("redo", redo);
