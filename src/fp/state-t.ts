/**
 * StateT: a state threaded through a chain of steps run in another monad. Haskell's `StateT`.
 *
 * `over(M)` fixes the wrapped monad and the state type once. Everything it builds carries the
 * monad's name in its type, so `run` comes back as that monad with no cast, `lift` only accepts
 * that monad, and a chain can't mix two stacks.
 *
 * TypeScript has no higher-kinded types, so "the monad" is a name looked up in `Kinds` (the
 * same idea as fp-ts's URIs). `over` only supports the monads listed there.
 *
 * Over AsyncIO, a Left held as a value doesn't stop the chain, so the state moves on. Over
 * EitherT, a Left ends the chain and no state comes out. That difference decides which to use.
 */
import { type AsyncIO, Do, type Monad, type State, type StatePair } from "@b-jones-rfd/func-help";
import type { EitherT } from "./either-t.js";

/** The monads `over` can sit on, by name. `E` is the Left type; only `EitherT` uses it. */
export interface Kinds<A, E> {
  AsyncIO: AsyncIO<A>;
  EitherT: EitherT<E, A>;
}

export type Name = keyof Kinds<unknown, unknown>;

/** `Kind<"AsyncIO", A>` is `AsyncIO<A>`; `Kind<"EitherT", A, E>` is `EitherT<E, A>`. */
export type Kind<N extends Name, A, E = never> = Kinds<A, E>[N];

type Of = <T>(value: T) => Monad<T>;
type Step<S, A> = (state: S) => Monad<StatePair<S, A>>;

/**
 * `N` names the wrapped monad, `S` is the state, `A` the value, and `E` the Left type when `N`
 * is `"EitherT"`. Build one with the functions `over` returns, not with `new`.
 */
export class StateT<N extends Name, S, A, E = never> implements Monad<A> {
  /** @internal */
  constructor(
    private readonly step: Step<S, A>,
    private readonly of: Of,
  ) {}

  /**
   * This step, started inside the wrapped monad. Calling `step` directly from `map` or `bind`
   * would call the step before it, and so on back to the first: one stack frame per link, which
   * overflows on a long chain.
   */
  private start(state: S): Monad<StatePair<S, A>> {
    return this.of(undefined).bind(() => this.step(state));
  }

  map<B>(f: (a: A) => B): StateT<N, S, B, E> {
    return new StateT<N, S, B, E>(
      (s) => this.start(s).map(([a, next]): StatePair<S, B> => [f(a), next]),
      this.of,
    );
  }

  /** The next step, given this one's value and state. It must be over the same monad and state. */
  bind<B>(f: (a: A) => StateT<N, S, B, E>): StateT<N, S, B, E> {
    return new StateT<N, S, B, E>(
      (s) => this.start(s).bind(([a, next]) => f(a).step(next)),
      this.of,
    );
  }

  /**
   * The value and the final state. Haskell's `runStateT`.
   *
   * The casts from `Monad` to the named monad are only here, in `eval` and in `exec`. They are
   * safe because `over(M)` chose both `of` and `N` from the same `M`.
   */
  run(initial: S): Kind<N, StatePair<S, A>, E> {
    return this.step(initial) as unknown as Kind<N, StatePair<S, A>, E>;
  }

  /** Only the value. Haskell's `evalStateT`. */
  eval(initial: S): Kind<N, A, E> {
    return this.step(initial).map(([a]) => a) as unknown as Kind<N, A, E>;
  }

  /** Only the final state. Haskell's `execStateT`. */
  exec(initial: S): Kind<N, S, E> {
    return this.step(initial).map(([, s]) => s) as unknown as Kind<N, S, E>;
  }

  /** Lets a `do` block `yield*` this value. */
  *[Symbol.iterator](): Generator<this, A, unknown> {
    return (yield this) as A;
  }
}

/** What `over(M)` returns: StateT's constructors with the monad and the state type fixed. */
export interface StateTFor<N extends Name, S, E = never> {
  /** A value, leaving the state alone. Haskell's `pure`. */
  of<A>(value: A): StateT<N, S, A, E>;
  /** Runs a value of the wrapped monad inside the chain. Haskell's `lift`. */
  lift<A>(ma: Kind<N, A, E>): StateT<N, S, A, E>;
  /** Reads the state. Haskell's `get`. */
  get(): StateT<N, S, S, E>;
  /** Replaces the state. Haskell's `put`. */
  put(state: S): StateT<N, S, void, E>;
  /** Updates the state. Haskell's `modify`. */
  modify(f: (state: S) => S): StateT<N, S, void, E>;
  /** Reads part of the state. Haskell's `gets`. */
  gets<A>(f: (state: S) => A): StateT<N, S, A, E>;
  /** Runs a pure `State` over the same state inside the chain. Haskell's `state`. */
  fromState<A>(state: State<S, A>): StateT<N, S, A, E>;
  /** do notation: `yield*` values from this same `over`. */
  do<A>(block: () => Generator<StateT<N, S, unknown, E>, A, unknown>): StateT<N, S, A, E>;
}

/**
 * Fixes the wrapped monad and the state type for a group of StateT values.
 *
 * @example
 * const H = over<History, AppError>(EitherT);
 * const step = H.do(function* () {
 *   const change = yield* H.fromState(undo);
 *   yield* H.lift(save(change)); // only an EitherT<AppError, …> fits here
 *   return change;
 * });
 * step.run(initial); // EitherT<AppError, [Change | undefined, History]>
 */
export function over<S>(M: typeof AsyncIO): StateTFor<"AsyncIO", S>;
export function over<S, E>(M: typeof EitherT): StateTFor<"EitherT", S, E>;
export function over<S>(M: { of: Of }): StateTFor<Name, S, unknown> {
  const of: Of = (value) => M.of(value);
  const wrap = <A>(step: Step<S, A>) => new StateT<Name, S, A, unknown>(step, of);
  const pure = <A>(value: A) => wrap<A>((s) => of<StatePair<S, A>>([value, s]));

  // A caller's function runs inside `map`, so a throw in it surfaces when the result is run.
  return {
    of: pure,
    lift: <A>(ma: Kind<Name, A, unknown>) => {
      const m: Monad<A> = ma;
      return wrap<A>((s) => m.map((a): StatePair<S, A> => [a, s]));
    },
    get: () => wrap<S>((s) => of<StatePair<S, S>>([s, s])),
    put: (state) => wrap<void>(() => of<StatePair<S, void>>([undefined, state])),
    modify: (f) => wrap<void>((s) => of(s).map((s0): StatePair<S, void> => [undefined, f(s0)])),
    gets: <A>(f: (state: S) => A) =>
      wrap<A>((s) => of(s).map((s0): StatePair<S, A> => [f(s0), s0])),
    fromState: <A>(state: State<S, A>) => wrap<A>((s) => of(s).map((s0) => state.run(s0))),
    do: <A>(block: () => Generator<StateT<Name, S, unknown, unknown>, A, unknown>) =>
      Do.run(pure, block) as StateT<Name, S, A, unknown>,
  };
}
