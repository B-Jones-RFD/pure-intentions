/**
 * The one place effects run. AsyncIO.attempt() turns a rejected (or thrown) storage error into
 * a failed Except, which is folded into AppError, so callers only ever see
 * Either<AppError, A>. The promise this returns never rejects.
 */
import type { Either } from "@b-jones-rfd/func-help";
import { type AppError, dbError } from "../domain/errors.js";
import type { BaseEnv, Env, UseCase } from "./ports.js";

export type Execute = <A>(useCase: UseCase<A>) => Promise<Either<AppError, A>>;

/** Gives the Execute for one request. The web layer calls it once per request. */
export type ExecuteFor = (requestId: string) => Execute;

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
 */
export const makeExecute =
  (base: BaseEnv): ExecuteFor =>
  (requestId) =>
  async <A>(useCase: UseCase<A>): Promise<Either<AppError, A>> =>
    tapLeft(
      (
        await useCase
          .local((b: BaseEnv): Env => ({ ...b, requestId })) // Reader<BaseEnv, AsyncIO<Either<AppError, A>>>
          .run(base) //         AsyncIO<Either<AppError, A>>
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
