/**
 * EitherT over AsyncIO: async steps that can each fail with a Left. Haskell's `ExceptT`.
 *
 * `EitherT<L, A>` wraps an `AsyncIO<Either<L, A>>`, so `bind` and `do` see through both layers
 * at once: a Left skips every later step. A rejection is not a Left; it passes through and
 * `run().run()` rejects, as it does for a plain AsyncIO.
 *
 * Like AsyncIO, it is only a description: nothing happens until the AsyncIO from `run` or
 * `fold` is run. Long chains don't overflow the stack, because AsyncIO's don't.
 *
 * `src/fp/` sits outside the layers; any of them may import it.
 */
import { AsyncIO, Do, Either, type Monad } from "@b-jones-rfd/func-help";

export class EitherT<L, A> implements Monad<A> {
  private constructor(private readonly inner: AsyncIO<Either<L, A>>) {}

  /** A Right. Haskell's `pure`. */
  static of<A>(value: A): EitherT<never, A> {
    return new EitherT(AsyncIO.of(Either.of(value)));
  }

  /** A Left: the chain ends here. Haskell's `throwError`. */
  static left<L, A = never>(value: L): EitherT<L, A> {
    return new EitherT(AsyncIO.of(Either.left<L, A>(value)));
  }

  /** An Either that is already known. Haskell's `liftEither`. */
  static fromEither<L, A>(either: Either<L, A>): EitherT<L, A> {
    return new EitherT(AsyncIO.of(either));
  }

  /** An effect that can't give a Left: its value is always a Right. Haskell's `lift`. */
  static lift<A>(io: AsyncIO<A>): EitherT<never, A> {
    return new EitherT(io.map((a) => Either.of(a)));
  }

  /** An effect that already gives an Either. The inverse of `run`. Haskell's `ExceptT`. */
  static from<L, A>(io: AsyncIO<Either<L, A>>): EitherT<L, A> {
    return new EitherT(io);
  }

  map<B>(f: (a: A) => B): EitherT<L, B> {
    return new EitherT(this.inner.map((either) => either.map(f)));
  }

  mapLeft<L2>(f: (l: L) => L2): EitherT<L2, A> {
    return new EitherT(this.inner.map((either) => either.mapLeft(f)));
  }

  /** The next step, given this one's Right. A Left skips `f`. */
  bind<B>(f: (a: A) => EitherT<L, B>): EitherT<L, B> {
    return new EitherT(
      this.inner.bind((either) =>
        either.fold<AsyncIO<Either<L, B>>>(
          (l) => AsyncIO.of(Either.left<L, B>(l)),
          (a) => f(a).inner,
        ),
      ),
    );
  }

  /** Handles both sides, which leaves a plain AsyncIO. */
  fold<C>(onLeft: (l: L) => C, onRight: (a: A) => C): AsyncIO<C> {
    return this.inner.map((either) => either.fold(onLeft, onRight));
  }

  /** The AsyncIO inside. Haskell's `runExceptT`. */
  run(): AsyncIO<Either<L, A>> {
    return this.inner;
  }

  /**
   * do notation: `const a = yield* step`. A Left ends the block. The Left type is the union of
   * the steps' Left types, as for `Either.do`.
   */
  static do<Y extends EitherT<any, any>, A>(
    block: () => Generator<Y, A, unknown>,
  ): EitherT<Y extends EitherT<infer L, any> ? L : never, A> {
    return Do.run(EitherT.of, block) as EitherT<Y extends EitherT<infer L, any> ? L : never, A>;
  }

  /** Lets a `do` block `yield*` this value. */
  *[Symbol.iterator](): Generator<this, A, unknown> {
    return (yield this) as A;
  }
}
