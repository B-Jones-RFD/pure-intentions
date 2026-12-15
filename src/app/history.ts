/**
 * Where history meets storage. `apply` writes a Change to the repo; `undoChange` and
 * `redoChange` pop the history (pure State, domain/history.ts) and apply what it gives back,
 * as one StateT over EitherT. execute runs them against the one History it holds.
 */
import {
  AsyncIO,
  Either,
  Reader,
  type State,
} from "@b-jones-rfd/func-help";
import { type AppError, notFound } from "../domain/errors.js";
import { type Change, type History, redo, undo } from "../domain/history.js";
import type { Todo } from "../domain/todo.js";
import { EitherT } from "../fp/either-t.js";
import { over, type StateT } from "../fp/state-t.js";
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
    t ? AsyncIO.of([t]) : AsyncIO.failed(new Rollback(notFound(id)));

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
              : AsyncIO.failed<Either<AppError, Todo[]>>(e), // execute's db error
          (todos) => AsyncIO.of(Either.right<AppError, Todo[]>(todos)),
        ),
      ),
  );

/** StateT over EitherT: steps that share the History, do IO, and can end early with a Left. */
const H = over<History, AppError>(EitherT);

/**
 * Undo or redo, read from the Env. Its value is the Change it applied, or undefined when there
 * was nothing to move. Run it with `execute.travel`.
 */
export type Travel = Reader<Env, StateT<"EitherT", History, Change | undefined, AppError>>;

/**
 * Moves the history with the pure State, then applies the change. The move comes first, but a
 * Left or a rejection from `apply` ends the chain and no new history comes out, so a failed
 * undo leaves the history as it was. (Over AsyncIO a Left would only be a value, and the move
 * would have to wait until after `apply`.)
 */
const travel = (name: "undo" | "redo", move: State<History, Change | undefined>): Travel =>
  Reader.asks((env: Env) =>
    H.do(function* () {
      const change = yield* H.fromState(move);
      if (!change) return undefined;
      yield* H.lift(EitherT.from(apply(change).run(env)));
      env.log.info(`history.${name}`, { requestId: env.requestId, change: change.kind });
      return change;
    }),
  );

export const undoChange: Travel = travel("undo", undo);
export const redoChange: Travel = travel("redo", redo);
