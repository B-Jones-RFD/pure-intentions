/**
 * The one place effects run. AsyncIO.attempt() turns a rejected (or thrown) storage error into
 * a failed Except, which is folded into AppError, so callers only ever see
 * Either<AppError, A>. The promise this returns never rejects.
 *
 * It also holds the undo history: the one piece of mutable state, kept here at the edge.
 * Everything that changes it is a pure State (domain/history.ts) or the StateT built from one
 * (app/history.ts); execute only runs them and stores the result.
 */
import type { AsyncIO, Either, State, StatePair } from "@b-jones-rfd/func-help";
import { type AppError, dbError } from "../domain/errors.js";
import { type Change, emptyHistory, type History, record } from "../domain/history.js";
import type { Travel } from "./history.js";
import type { BaseEnv, Command, Env, UseCase } from "./ports.js";

export type Execute = {
  /** Runs a use case. */
  <A>(useCase: UseCase<A>): Promise<Either<AppError, A>>;
  /** Runs a write and, if it succeeded, records its Change. */
  recorded<A>(command: Command<A>): Promise<Either<AppError, A>>;
  /** Runs an undo or redo. The history changes only if the storage write succeeded. */
  travel(step: Travel): Promise<Either<AppError, Change | undefined>>;
  /** Reads the history without changing it, such as which buttons to enable. */
  history<A>(query: State<History, A>): A;
};

/** Gives the Execute for one request. The web layer calls it once per request. */
export type ExecuteFor = (requestId: string) => Execute;

/** The history, shared by every request. One process, one user: a cell is enough. */
export type HistoryCell = { current: History };

/**
 * Runs `f` on a Left and returns the Either unchanged. func-help 0.6.4 has `tap` for the Right
 * side only. The other ways to do this:
 *
 *   either.mapLeft((e) => { log(e); return e; })   // hides an effect in a function meant to
 *                                                   // change the value (what logIfDb did)
 *   either.fold((e) => { log(e); return either; }, () => either)
 *                                                   // honest, but noisy at every call site
 *
 * This helper is the `fold` version with a name.
 */
const tapLeft = <L, R>(either: Either<L, R>, f: (l: L) => void): Either<L, R> =>
  either.fold(
    (l) => {
      f(l);
      return either;
    },
    () => either,
  );

/**
 * `local` turns each UseCase (a Reader over Env) into a Reader over BaseEnv by adding this
 * request's id. It does the same as `useCase.run({ ...base, requestId })`, but it says where
 * the id comes from: the request, not the shared env.
 *
 * Writes and undo/redo take turns (`inTurn`), so a change and its record, or a pop and its
 * apply, can't interleave with another request's: two quick Ctrl+Z presses undo two changes,
 * not the same one twice. Reads don't wait.
 */
export const makeExecute = (
  base: BaseEnv,
  history: HistoryCell = { current: emptyHistory },
): ExecuteFor => {
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <A>(task: () => Promise<A>): Promise<A> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };

  return (requestId) => {
    const withId = (b: BaseEnv): Env => ({ ...b, requestId });

    /** Runs an effect to an Either, never rejecting, and logs a db error. */
    const settle = async <A>(io: AsyncIO<Either<AppError, A>>): Promise<Either<AppError, A>> =>
      tapLeft(
        (
          await io
            .attempt() //         AsyncIO<Except<Either<AppError, A>>>
            .run() //             Promise<Except<Either<AppError, A>>>, never rejects
        )
          .toEither() //          Either<Error, Either<AppError, A>>
          .mapLeft(dbError) //    Either<AppError, Either<AppError, A>>
          .bind((inner) => inner), // Either<AppError, A>
        (e) => {
          // The error goes to the log only; the browser gets the generic message.
          if (e.kind === "db") base.log.error("db.error", { requestId, error: e.error });
        },
      );

    const execute = <A>(useCase: UseCase<A>): Promise<Either<AppError, A>> =>
      settle(useCase.local(withId).run(base)); // Reader<BaseEnv, …> → AsyncIO<Either<AppError, A>>

    /** `exec`: only the new history is wanted. */
    const recorded = <A>(command: Command<A>): Promise<Either<AppError, A>> =>
      inTurn(async () =>
        (await execute(command))
          .tap(({ change }) => {
            history.current = record(change).exec(history.current);
          })
          .map(({ value }) => value),
      );

    /**
     * `run`: the value (what was applied) and the new history are both wanted. StateT.run
     * returns the bare Monad interface, so it is cast back to the AsyncIO it wraps.
     */
    const travel = (step: Travel): Promise<Either<AppError, Change | undefined>> =>
      inTurn(async () => {
        const run = step.local(withId).run(base).run(history.current) as AsyncIO<
          StatePair<History, Either<AppError, Change | undefined>>
        >;
        return (
          await settle(run.map(([result, after]) => result.map((change) => ({ change, after }))))
        )
          .tap(({ after }) => {
            history.current = after;
          })
          .map(({ change }) => change);
      });

    /** `eval`: only the value is wanted; the history is left as it was. */
    const read = <A>(query: State<History, A>): A => query.eval(history.current);

    return Object.assign(execute, { recorded, travel, history: read });
  };
};
