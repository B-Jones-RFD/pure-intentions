/** AC-6 (func-help-1-0): StateT's laws, laziness and long chains, over AsyncIO and EitherT. */
import { AsyncIO, State } from "@b-jones-rfd/func-help";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EitherT } from "../src/fp/either-t.js";
import { over, type StateT, type StateTFor } from "../src/fp/state-t.js";

const STEPS = 100_000;

const A = over<number>(AsyncIO);
const E = over<number, string>(EitherT);

/** What running an EitherT gives, as plain data. */
const settled = async <T>(m: EitherT<string, T>) =>
  (await m.run().run()).fold<{ left: string } | { right: T }>(
    (left) => ({ left }),
    (right) => ({ right }),
  );

/* The same tests run over both monads, so the monad's name is `any` here. The types themselves
 * are checked in test/types. `out` unwraps a Right, or gives a Left as { left }. */
type AnyM<T> = StateT<any, number, T, any>;
const stacks: [string, StateTFor<any, number, any>, (m: any) => Promise<any>, AnyM<number>[]][] = [
  ["AsyncIO", A, (m: AsyncIO<unknown>) => m.run(), []],
  [
    "EitherT",
    E,
    async (m: EitherT<string, unknown>) => {
      const r = await settled(m);
      return "right" in r ? r.right : r;
    },
    [E.lift(EitherT.left<string, number>("stop"))],
  ],
];

describe.each(stacks)("StateT over %s", (name, M, out, failing) => {
  const run = <T>(m: AnyM<T>, s: number) => out(m.run(s));
  /** Returns nothing: fast-check reads a returned value as the property's result. */
  const same = async <T>(a: AnyM<T>, b: AnyM<T>, s: number): Promise<void> => {
    expect(await run(a, s)).toEqual(await run(b, s));
  };
  const lifted = <T>(value: T) =>
    M.lift(name === "AsyncIO" ? AsyncIO.of(value) : EitherT.of(value)) as AnyM<T>;

  const int = fc.integer({ min: -1000, max: 1000 });
  /** Steps that read the state, change it, do neither, or (over EitherT) fail. */
  const step = fc.oneof(
    int.map((k) => (n: number): AnyM<number> => M.of(n + k)),
    int.map((k) => (n: number): AnyM<number> => M.put(n + k).map(() => k)),
    int.map((k) => (n: number): AnyM<number> => M.gets((s) => s * k + n)),
    int.map((k) => (n: number): AnyM<number> => M.modify((s) => s - k).bind(() => lifted(n))),
    ...failing.map((m) => fc.constant((_: number) => m)),
  );
  const chain = fc.tuple(int, step).map(([n, f]) => f(n));

  describe("monad laws", () => {
    it("left identity", () =>
      fc.assert(fc.asyncProperty(int, step, int, (a, f, s) => same(M.of(a).bind(f), f(a), s))));

    it("right identity", () =>
      fc.assert(fc.asyncProperty(chain, int, (m, s) => same(m.bind((a) => M.of(a)), m, s))));

    it("associativity", () =>
      fc.assert(
        fc.asyncProperty(chain, step, step, int, (m, f, g, s) =>
          same(m.bind(f).bind(g), m.bind((a) => f(a).bind(g)), s),
        ),
      ));
  });

  describe("state laws", () => {
    it("put then get gives what was put", () =>
      fc.assert(
        fc.asyncProperty(int, int, (x, s) =>
          same(M.put(x).bind(() => M.get()), M.put(x).map(() => x), s),
        ),
      ));

    it("get then put changes nothing", () =>
      fc.assert(
        fc.asyncProperty(int, (s) => same(M.get().bind((x) => M.put(x)), M.of(undefined), s)),
      ));

    it("the second of two puts wins", () =>
      fc.assert(
        fc.asyncProperty(int, int, int, (x, y, s) =>
          same(M.put(x).bind(() => M.put(y)), M.put(y), s),
        ),
      ));

    it("modify is get then put", () =>
      fc.assert(
        fc.asyncProperty(int, int, (k, s) =>
          same(M.modify((n) => n * k), M.get().bind((n) => M.put(n * k)), s),
        ),
      ));
  });

  it("fromState agrees with State#run", () =>
    fc.assert(
      fc.asyncProperty(int, int, async (k, s) => {
        const state = State.get<number>().bind((n) => State.put(n + k).map(() => n * k));
        expect(await run(M.fromState(state), s)).toEqual(state.run(s));
      }),
    ));

  it("run gives the pair, eval the value, exec the state", async () => {
    const m = M.do(function* () {
      const before = yield* M.get();
      yield* M.put(before + 1);
      return `was ${before}`;
    });
    expect(await out(m.run(1))).toEqual(["was 1", 2]);
    expect(await out(m.eval(1))).toBe("was 1");
    expect(await out(m.exec(1))).toBe(2);
  });

  it("calls nothing until the wrapped monad is run", async () => {
    let calls = 0;
    const count = (n: number) => {
      calls++;
      return n;
    };
    const ms = [
      M.modify(count),
      M.gets(count),
      M.fromState(State.gets(count)),
      M.get().map(count),
      M.do(function* () {
        return count(0);
      }),
    ].map((m) => m.run(0));
    expect(calls).toBe(0);
    for (const m of ms) await out(m);
    expect(calls).toBe(5);
  });

  describe(`${STEPS} steps don't overflow the stack`, () => {
    it("chained binds", async () => {
      let m: AnyM<void> = M.of(undefined);
      for (let i = 0; i < STEPS; i++) m = m.bind(() => M.modify((n) => n + 1));
      expect(await out(m.exec(0))).toBe(STEPS);
    });

    it("a recursive bind", async () => {
      const loop = (): AnyM<number> =>
        M.get().bind((n) => (n >= STEPS ? M.of(n) : M.put(n + 1).bind(loop)));
      expect(await out(loop().eval(0))).toBe(STEPS);
    });

    it("a do loop", async () => {
      const m = M.do(function* () {
        for (let i = 0; i < STEPS; i++) yield* M.modify((n) => n + 1);
      });
      expect(await out(m.exec(0))).toBe(STEPS);
    });
  });
});

describe("when a step fails", () => {
  it("over EitherT, a Left ends the chain and gives no state back", async () => {
    let reached = false;
    const m = E.do(function* () {
      yield* E.put(1);
      yield* E.lift(EitherT.left("stop"));
      reached = true;
    });
    expect(await settled(m.run(0))).toEqual({ left: "stop" });
    expect(await settled(m.exec(0))).toEqual({ left: "stop" });
    expect(reached).toBe(false);
  });

  it("over AsyncIO, a rejection passes through", async () => {
    const boom = new Error("boom");
    const m = A.put(1).bind(() => A.lift(AsyncIO.failed<number>(boom)));
    await expect(m.run(0).run()).rejects.toBe(boom);
  });
});
