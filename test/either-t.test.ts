/** AC-5 (func-help-1-0): EitherT's laws, short-circuiting, laziness and long chains. */
import { AsyncIO, Either } from "@b-jones-rfd/func-help";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EitherT } from "../src/fp/either-t.js";
import { expectLeft, expectRight } from "./either.js";

type M<A> = EitherT<string, A>;
/** What running `m` gives, as plain data, so two chains can be compared. */
const outcome = async <A>(m: M<A>) =>
  (await m.run().run()).fold<{ left: string } | { right: A }>(
    (left) => ({ left }),
    (right) => ({ right }),
  );

const of = <A>(a: A): M<A> => EitherT.of(a);
const chain = fc.oneof(
  fc.integer().map(of),
  fc.integer().map((n): M<number> => EitherT.lift(AsyncIO.from(async () => n))),
  fc.string().map((l): M<number> => EitherT.left(l)),
);
/** A step that gives a Left for some inputs and a Right for others. */
const step = fc
  .tuple(fc.integer(), fc.integer({ min: 1, max: 4 }))
  .map(([k, d]) => (n: number): M<number> =>
    n % d === 1 ? EitherT.left(`no ${n}`) : of(n + k),
  );

/** Counts how often it is run. */
const counter = () => {
  const c = { runs: 0 };
  const io = AsyncIO.from(async () => ++c.runs);
  return { c, io };
};

const STEPS = 100_000;

describe("monad laws", () => {
  it("left identity: of(a).bind(f) is f(a)", () =>
    fc.assert(
      fc.asyncProperty(fc.integer(), step, async (a, f) => {
        expect(await outcome(of(a).bind(f))).toEqual(await outcome(f(a)));
      }),
    ));

  it("right identity: m.bind(of) is m", () =>
    fc.assert(
      fc.asyncProperty(chain, async (m) => {
        expect(await outcome(m.bind(of))).toEqual(await outcome(m));
      }),
    ));

  it("associativity: m.bind(f).bind(g) is m.bind((a) => f(a).bind(g))", () =>
    fc.assert(
      fc.asyncProperty(chain, step, step, async (m, f, g) => {
        expect(await outcome(m.bind(f).bind(g))).toEqual(
          await outcome(m.bind((a) => f(a).bind(g))),
        );
      }),
    ));
});

describe("a Left ends the chain", () => {
  it("skips every later bind and map", async () => {
    const { c, io } = counter();
    const m = EitherT.left<string, number>("stop")
      .bind(() => EitherT.lift(io))
      .map((n) => n + 1);
    expect(await outcome(m)).toEqual({ left: "stop" });
    expect(c.runs).toBe(0);
  });

  it("ends a do block, and gives the block's Left", async () => {
    const { c, io } = counter();
    const m = EitherT.do(function* () {
      const before = yield* EitherT.lift(io);
      yield* EitherT.left("stop");
      yield* EitherT.lift(io);
      return before;
    });
    expect(await outcome(m)).toEqual({ left: "stop" });
    expect(c.runs).toBe(1);
  });

  it("binds each Right in a do block", async () => {
    const m = EitherT.do(function* () {
      const a = yield* EitherT.fromEither(Either.right<string, number>(1));
      const b = yield* EitherT.from(AsyncIO.of(Either.right<string, number>(2)));
      return a + b;
    });
    expect(await outcome(m)).toEqual({ right: 3 });
  });

  it("mapLeft changes a Left only", async () => {
    const shout = (s: string) => s.toUpperCase();
    expect(await outcome(EitherT.left<string, number>("no").mapLeft(shout))).toEqual({ left: "NO" });
    expect(await outcome(of(1).mapLeft(shout))).toEqual({ right: 1 });
  });
});

describe("fold and run", () => {
  it("fold is run, then Either#fold", () =>
    fc.assert(
      fc.asyncProperty(chain, async (m) => {
        const onLeft = (l: string) => `left ${l}`;
        const onRight = (n: number) => `right ${n}`;
        expect(await m.fold(onLeft, onRight).run()).toBe((await m.run().run()).fold(onLeft, onRight));
      }),
    ));

  it("run gives back what from was given", () => {
    const io = AsyncIO.of(Either.right<string, number>(1));
    expect(EitherT.from(io).run()).toBe(io);
  });
});

describe("effects", () => {
  it("nothing runs until the AsyncIO is run, and each run runs it again", async () => {
    const { c, io } = counter();
    const built = EitherT.do(function* () {
      return yield* EitherT.lift(io).bind(() => EitherT.lift(io));
    });
    const run = built.run();
    const folded = built.fold(() => 0, (n) => n);
    expect(c.runs).toBe(0);
    await run.run();
    expect(c.runs).toBe(2);
    await folded.run();
    expect(c.runs).toBe(4);
  });

  it("a rejection stays a rejection, not a Left", async () => {
    const boom = new Error("boom");
    const m = EitherT.lift(AsyncIO.failed<number>(boom)).fold(() => "left", () => "right");
    await expect(m.run()).rejects.toBe(boom);
  });
});

describe(`${STEPS} steps don't overflow the stack`, () => {
  it("chained binds", async () => {
    let m = of(0);
    for (let i = 0; i < STEPS; i++) m = m.bind((n) => of(n + 1));
    expect(expectRight(await m.run().run())).toBe(STEPS);
  });

  it("chained binds after a Left", async () => {
    let m: M<number> = EitherT.left("stop");
    for (let i = 0; i < STEPS; i++) m = m.bind((n) => of(n + 1));
    expect(expectLeft(await m.run().run())).toBe("stop");
  });

  it("a do loop", async () => {
    const m = EitherT.do(function* () {
      let n = 0;
      for (let i = 0; i < STEPS; i++) n = yield* of(n + 1);
      return n;
    });
    expect(expectRight(await m.run().run())).toBe(STEPS);
  });
});
