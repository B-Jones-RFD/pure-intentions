/** bulk-actions: completeAll / clearCompleted against the fake repo (AC-1–AC-4, fake half of AC-3). */
import { describe, expect, it } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import { clearCompleted, completeAll, listTodos } from "../src/app/todos.js";
import type { Todo } from "../src/domain/todo.js";
import { defaultView } from "../src/domain/view.js";
import { expectLeft, expectRight } from "./either.js";
import { makeFakeRepo, makeTodo } from "./fake-repo.js";
import { makeCollectingLogger, TEST_REQUEST_ID, testEnv } from "./logger.js";

const seed: Todo[] = [
  makeTodo({ id: 1, title: "One", done: false }),
  makeTodo({ id: 2, title: "Two", done: true }),
  makeTodo({ id: 3, title: "Three", done: false }),
  makeTodo({ id: 4, title: "Four", done: true }),
  makeTodo({ id: 5, title: "Five", done: false }),
];

const setup = (rows: readonly Todo[] = seed) => {
  const fake = makeFakeRepo(rows);
  const execute = makeExecute({ repo: fake.repo, log: makeCollectingLogger().log })(
    TEST_REQUEST_ID,
  );
  // Back in id order: these tests check what is stored, not the default (newest-first) sort.
  const list = () =>
    expectRight(execute(listTodos(defaultView))).sort((a, b) => a.id - b.id);
  return { fake, execute, list };
};

describe("completeAll", () => {
  it("marks every active todo done and returns the ones it changed", () => {
    const { execute, list } = setup();
    const changed = expectRight(execute(completeAll));
    expect(changed.map((t) => t.id)).toEqual([1, 3, 5]);
    expect(changed.every((t) => t.done)).toBe(true);
    expect(list().every((t) => t.done)).toBe(true);
  });

  it("gives Right([]) and changes nothing when every todo is already done", () => {
    const allDone = seed.map((t) => ({ ...t, done: true }));
    const { execute, list } = setup(allDone);
    expect(expectRight(execute(completeAll))).toEqual([]);
    expect(list()).toEqual(allDone);
  });

  it("gives Right([]) for an empty repo", () => {
    const { execute } = setup([]);
    expect(expectRight(execute(completeAll))).toEqual([]);
  });

  it("changes no row when the third row throws, and rolls back once", () => {
    const { fake, execute, list } = setup();
    const boom = new Error("row 3");
    fake.failOn(4, boom); // effect 1 is the list; rows 1 and 2 succeed, row 3 throws

    expect(expectLeft(execute(completeAll))).toEqual({ kind: "db", error: boom });
    expect(fake.rollbacks).toBe(1);
    expect(list()).toEqual(seed);
  });

  it("is lazy: nothing runs until the IO is run", () => {
    const { fake } = setup();
    const io = completeAll.run(testEnv(fake.repo));
    expect(fake.effects).toBe(0);
    io.run();
    expect(fake.effects).toBe(4); // list + three toggles
  });
});

describe("clearCompleted", () => {
  it("removes every done todo and returns the count", () => {
    const { execute, list } = setup();
    expect(expectRight(execute(clearCompleted))).toBe(2);
    expect(list()).toEqual(seed.filter((t) => !t.done));
  });

  it("gives Right(0) and changes nothing when no todo is done", () => {
    const active = seed.filter((t) => !t.done);
    const { execute, list } = setup(active);
    expect(expectRight(execute(clearCompleted))).toBe(0);
    expect(list()).toEqual(active);
  });

  it("changes no row when a later row throws, and rolls back once", () => {
    const { fake, execute, list } = setup();
    fake.failOn(3, new Error("row 2")); // list, row 1 succeed; row 2 (the last) throws

    expect(expectLeft(execute(clearCompleted)).kind).toBe("db");
    expect(fake.rollbacks).toBe(1);
    expect(list()).toEqual(seed);
  });
});
