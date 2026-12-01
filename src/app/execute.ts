/**
 * The one place effects run. IO.attempt() turns a thrown storage error into a failed Except,
 * which is folded into AppError so callers only ever see Either<AppError, A>.
 */
import type { Either } from "@b-jones-rfd/func-help";
import { type AppError, dbError } from "../domain/errors.js";
import type { Env, UseCase } from "./ports.js";

export type Execute = <A>(useCase: UseCase<A>) => Either<AppError, A>;

export const makeExecute =
  (env: Env): Execute =>
  <A>(useCase: UseCase<A>): Either<AppError, A> =>
    useCase
      .run(env) //            IO<Either<AppError, A>>
      .attempt() //           IO<Except<Either<AppError, A>>>
      .run() //               Except<Either<AppError, A>>
      .toEither() //          Either<Error, Either<AppError, A>>
      .mapLeft(dbError) //    Either<AppError, Either<AppError, A>>
      .bind((inner) => inner); // Either<AppError, A>
