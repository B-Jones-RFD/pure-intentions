/**
 * Mistakes over() turns into compile errors. Each line marked @ts-expect-error must fail to
 * type-check; if one starts compiling, tsc reports the unused directive. Nothing here is run.
 *
 *   pnpm exec tsc -p test/types
 */
import { AsyncIO, Either, IO } from "@b-jones-rfd/func-help";
import { EitherT } from "../../src/fp/either-t.js";
import { over } from "../../src/fp/state-t.js";

type History = { past: string[] };
const H = over<History>(AsyncIO);
const T = over<History, string>(EitherT);

// Lifting a value of the wrong monad.
// @ts-expect-error: H sits on AsyncIO; an EitherT doesn't fit
H.lift(EitherT.of(1));
// @ts-expect-error: nor does an Either
H.lift(Either.right<string, number>(1));
// @ts-expect-error: T sits on EitherT; an AsyncIO needs EitherT.lift first
T.lift(AsyncIO.of(1));
H.lift(AsyncIO.of(1)); // fine
T.lift(EitherT.lift(AsyncIO.of(1))); // fine

// Reading the result as the wrong monad.
// @ts-expect-error: run gives an AsyncIO, not an EitherT
const asEitherT: EitherT<string, [number, History]> = H.of(1).run({ past: [] });
// @ts-expect-error: run gives an EitherT, not an AsyncIO
const asAsyncIO: AsyncIO<[number, History]> = T.of(1).run({ past: [] });
const plain: AsyncIO<[number, History]> = H.of(1).run({ past: [] }); // fine, no cast
const typed: EitherT<string, [number, History]> = T.of(1).run({ past: [] }); // fine, no cast

// Mixing two stacks in one chain.
// @ts-expect-error: bind needs a StateT over AsyncIO, not EitherT
H.get().bind(() => T.of(1));

// Wrong state type.
// @ts-expect-error: the state is a History
H.put({ past: "not an array" });

// A do block only takes yields from the same over().
// TypeScript reports this on the H.do call, not on the yield line.
// @ts-expect-error: T's values belong to a different stack
H.do(function* () {
  yield* H.get();
  yield* T.get();
  return 1;
});

// EitherT's Left type is checked.
// @ts-expect-error: Left must be string
T.lift(EitherT.left<number, number>(1));
T.lift(EitherT.left<string, number>("no")); // fine

// over() only takes the monads it knows, and EitherT needs its Left type named.
// @ts-expect-error: IO isn't in Kinds
over<History>(IO);
// @ts-expect-error: not a supported monad
over<History>({ of: (x: unknown) => x });
// @ts-expect-error: the Left type is missing
over<History>(EitherT);

export { asAsyncIO, asEitherT, plain, typed };
