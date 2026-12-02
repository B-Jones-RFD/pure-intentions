/** filters-sort-search: parseView and applyView are pure, so these run with no repo at all. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PRIORITIES, type Todo } from "../src/domain/todo.js";
import {
  applyView,
  defaultView,
  matches,
  MAX_QUERY,
  parseView,
  SHOWS,
  SORTS,
  type ViewOptions,
} from "../src/domain/view.js";
import { makeTodo } from "./fake-repo.js";

const view = (v: Partial<ViewOptions>): ViewOptions => ({ ...defaultView, ...v });
const ids = (todos: Todo[]) => todos.map((t) => t.id);

describe("parseView", () => {
  it("reads show, sort and q", () => {
    expect(parseView({ show: "done", sort: "title", q: "milk" })).toEqual({
      show: "done",
      sort: "title",
      q: "milk",
    });
  });

  it("gives the default view for an empty query", () => {
    expect(parseView({})).toEqual(defaultView);
  });

  it("falls back to the default for an unknown show or sort (AC-2)", () => {
    expect(parseView({ show: "bogus", sort: "nope", q: "x" })).toEqual(view({ q: "x" }));
    expect(parseView({ show: "", sort: "TITLE" })).toEqual(defaultView);
  });

  it("trims q and caps it at MAX_QUERY characters", () => {
    expect(parseView({ q: "  milk  " }).q).toBe("milk");
    expect(parseView({ q: "a".repeat(MAX_QUERY + 50) }).q).toHaveLength(MAX_QUERY);
  });

  it("never fails, whatever the query holds", () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.constantFrom("show", "sort", "q", "other"), fc.string()),
        (query) => {
          const v = parseView(query);
          expect(SHOWS).toContain(v.show);
          expect(SORTS).toContain(v.sort);
          expect(v.q.length).toBeLessThanOrEqual(MAX_QUERY);
        },
      ),
    );
  });
});

const seed: Todo[] = [
  makeTodo({ id: 1, title: "buy Milk", done: false, due: "2026-12-10", priority: "low" }),
  makeTodo({ id: 2, title: "Walk dog", done: true, due: null, priority: "high" }),
  makeTodo({ id: 3, title: "almond milk", done: true, due: "2026-12-05", priority: "normal" }),
  makeTodo({ id: 4, title: "Call mum", done: false, due: "2026-12-05", priority: "high" }),
];

describe("applyView: filter and search", () => {
  it("shows every todo, active only, or done only", () => {
    expect(ids(applyView(seed, view({ show: "all" })))).toEqual([4, 3, 2, 1]);
    expect(ids(applyView(seed, view({ show: "active" })))).toEqual([4, 1]);
    expect(ids(applyView(seed, view({ show: "done" })))).toEqual([3, 2]);
  });

  it("searches titles without regard to case, together with the filter", () => {
    expect(ids(applyView(seed, view({ q: "MILK" })))).toEqual([3, 1]);
    expect(ids(applyView(seed, view({ q: "milk", show: "done" })))).toEqual([3]);
    expect(applyView(seed, view({ q: "nothing like it" }))).toEqual([]);
  });

  it("leaves its input as it was", () => {
    const before = structuredClone(seed);
    applyView(seed, view({ sort: "title" }));
    expect(seed).toEqual(before);
  });
});

describe("applyView: sort", () => {
  it("created: newest first", () => {
    expect(ids(applyView(seed, view({ sort: "created" })))).toEqual([4, 3, 2, 1]);
  });

  it("due: soonest first, no due date last, ties newest first", () => {
    expect(ids(applyView(seed, view({ sort: "due" })))).toEqual([4, 3, 1, 2]);
  });

  it("priority: high, normal, low, ties newest first", () => {
    expect(ids(applyView(seed, view({ sort: "priority" })))).toEqual([4, 2, 3, 1]);
  });

  it("title: A to Z without regard to case", () => {
    expect(ids(applyView(seed, view({ sort: "title" })))).toEqual([3, 1, 4, 2]);
  });

  it("title: equal titles break newest first", () => {
    const twins = [makeTodo({ id: 1, title: "Same", done: false }), makeTodo({ id: 2, title: "same", done: false })];
    expect(ids(applyView(twins, view({ sort: "title" })))).toEqual([2, 1]);
  });
});

describe("matches", () => {
  it("agrees with applyView about which todos are in view", () => {
    const v = view({ show: "done", q: "milk" });
    expect(seed.filter((t) => matches(t, v))).toEqual(seed.filter((t) => applyView(seed, v).includes(t)));
  });
});

/** Distinct ids, as the database guarantees. */
const todosArb = fc
  .uniqueArray(
    fc.record({
      id: fc.integer({ min: 1, max: 10_000 }),
      title: fc.string({ minLength: 1, maxLength: 20 }),
      done: fc.boolean(),
      due: fc.option(
        fc.date({ min: new Date("2000-01-01"), max: new Date("2099-12-31"), noInvalidDate: true })
          .map((d) => d.toISOString().slice(0, 10)),
        { nil: null },
      ),
      priority: fc.constantFrom(...PRIORITIES),
    }),
    { selector: (t) => t.id, maxLength: 30 },
  );

const viewArb: fc.Arbitrary<ViewOptions> = fc.record({
  show: fc.constantFrom(...SHOWS),
  sort: fc.constantFrom(...SORTS),
  q: fc.string({ maxLength: 3 }),
});

describe("applyView properties (AC-5)", () => {
  it("never adds a todo: every result is one of the inputs, each at most once", () => {
    fc.assert(
      fc.property(todosArb, viewArb, (todos, v) => {
        const result = applyView(todos, v);
        expect(result.length).toBeLessThanOrEqual(todos.length);
        expect(new Set(ids(result)).size).toBe(result.length);
        for (const t of result) expect(todos).toContainEqual(t);
      }),
    );
  });

  it("returns every todo with the default view", () => {
    fc.assert(
      fc.property(todosArb, (todos) => {
        const result = applyView(todos, defaultView);
        expect([...result].sort((a, b) => a.id - b.id)).toEqual(
          [...todos].sort((a, b) => a.id - b.id),
        );
      }),
    );
  });

  it("is idempotent: applying the same view twice changes nothing", () => {
    fc.assert(
      fc.property(todosArb, viewArb, (todos, v) => {
        const once = applyView(todos, v);
        expect(applyView(once, v)).toEqual(once);
      }),
    );
  });
});
