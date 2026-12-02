/**
 * undo-redo: History as pure State, no IO. `run`, `eval` and `exec` against plain values.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  available,
  type Change,
  emptyHistory,
  HISTORY_LIMIT,
  type History,
  invert,
  record,
  redo,
  undo,
} from "../src/domain/history.js";
import { PRIORITIES, type Todo, type TodoPatch } from "../src/domain/todo.js";
import { makeTodo } from "./fake-repo.js";

const patchArb: fc.Arbitrary<TodoPatch> = fc.record({
  title: fc.string({ minLength: 1, maxLength: 10 }),
  due: fc.option(fc.constantFrom("2026-12-01", "2027-01-15"), { nil: null }),
  priority: fc.constantFrom(...PRIORITIES),
});

const todoArb: fc.Arbitrary<Todo> = fc
  .tuple(fc.integer({ min: 1, max: 1000 }), fc.boolean(), patchArb)
  .map(([id, done, patch]) => ({ id, done, ...patch }));

const changeArb: fc.Arbitrary<Change> = fc.letrec<{ change: Change }>((tie) => ({
  change: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    todoArb.map((todo): Change => ({ kind: "added", todo })),
    todoArb.map((todo): Change => ({ kind: "removed", todo })),
    fc.integer({ min: 1, max: 1000 }).map((id): Change => ({ kind: "toggled", id })),
    fc
      .tuple(fc.integer({ min: 1, max: 1000 }), patchArb, patchArb)
      .map(([id, before, after]): Change => ({ kind: "edited", id, before, after })),
    fc
      .array(tie("change"), { maxLength: 4 })
      .map((changes): Change => ({ kind: "batch", changes })),
  ),
})).change;

/** Records every change in turn, starting from `from`. */
const recordAll = (changes: Change[], from: History = emptyHistory): History =>
  changes.reduce((h, c) => record(c).exec(h), from);

/** Runs `step` until it has nothing left to move; gives the history it leaves. */
const drain = (step: typeof undo, from: History): History => {
  let h = from;
  for (;;) {
    const [moved, next] = step.run(h);
    if (moved === undefined) return h;
    h = next;
  }
};

const todo = makeTodo({ id: 1, title: "a", done: false });
const added: Change = { kind: "added", todo };
const toggled: Change = { kind: "toggled", id: 1 };

describe("invert", () => {
  it("is its own inverse: invert(invert(c)) equals c (AC-6)", () => {
    fc.assert(
      fc.property(changeArb, (c) => {
        expect(invert(invert(c))).toEqual(c);
      }),
    );
  });

  it("swaps added and removed, keeps toggled, swaps an edit's before and after", () => {
    expect(invert(added)).toEqual({ kind: "removed", todo });
    expect(invert(toggled)).toEqual(toggled);
    const before = { title: "a", due: null, priority: "low" } as const;
    const after = { title: "b", due: "2026-12-05", priority: "high" } as const;
    expect(invert({ kind: "edited", id: 1, before, after })).toEqual({
      kind: "edited",
      id: 1,
      before: after,
      after: before,
    });
  });

  it("reverses a batch and inverts each change in it", () => {
    const removed: Change = { kind: "removed", todo };
    expect(invert({ kind: "batch", changes: [added, toggled] })).toEqual({
      kind: "batch",
      changes: [toggled, removed],
    });
  });
});

describe("undo and redo", () => {
  it("give undefined and leave the history alone when there is nothing to move", () => {
    expect(undo.run(emptyHistory)).toEqual([undefined, emptyHistory]);
    expect(redo.run(emptyHistory)).toEqual([undefined, emptyHistory]);
  });

  it("undo gives the inverse of the latest change and moves it to the future", () => {
    const h = recordAll([toggled, added]);
    expect(undo.run(h)).toEqual([
      invert(added),
      { past: [toggled], future: [added] },
    ]);
  });

  it("redo gives the change itself and moves it back", () => {
    const [, undone] = undo.run(recordAll([added]));
    expect(redo.run(undone)).toEqual([added, { past: [added], future: [] }]);
  });

  it("undoing everything then redoing everything leaves History where it started (AC-5)", () => {
    fc.assert(
      fc.property(fc.array(changeArb, { maxLength: 60 }), (changes) => {
        const start = recordAll(changes);
        expect(drain(redo, drain(undo, start))).toEqual(start);
      }),
    );
  });

  it("each undo is reversed by the redo after it", () => {
    fc.assert(
      fc.property(fc.array(changeArb, { minLength: 1, maxLength: 20 }), (changes) => {
        const start = recordAll(changes);
        const [, undone] = undo.run(start);
        expect(redo.exec(undone)).toEqual(start);
      }),
    );
  });
});

describe("record", () => {
  it("clears the redo stack (AC-3)", () => {
    const [, undone] = undo.run(recordAll([added, toggled]));
    expect(undone.future).toHaveLength(1);
    expect(record(toggled).exec(undone)).toEqual({ past: [added, toggled], future: [] });
  });

  it("keeps only the latest changes, up to the limit", () => {
    const changes = Array.from(
      { length: HISTORY_LIMIT + 5 },
      (_, i): Change => ({ kind: "toggled", id: i + 1 }),
    );
    const h = recordAll(changes);
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.past[0]).toEqual({ kind: "toggled", id: 6 });
    expect(h.past.at(-1)).toEqual({ kind: "toggled", id: HISTORY_LIMIT + 5 });
  });

  it("skips a batch that changes nothing, and keeps the redo stack", () => {
    const [, undone] = undo.run(recordAll([added]));
    const empty: Change = { kind: "batch", changes: [{ kind: "batch", changes: [] }] };
    expect(record(empty).exec(undone)).toEqual(undone);
  });
});

describe("available", () => {
  it("says what can be undone and redone (eval: the value only)", () => {
    expect(available.eval(emptyHistory)).toEqual({ undo: false, redo: false });
    const h = recordAll([added]);
    expect(available.eval(h)).toEqual({ undo: true, redo: false });
    expect(available.eval(undo.exec(h))).toEqual({ undo: false, redo: true });
  });
});
