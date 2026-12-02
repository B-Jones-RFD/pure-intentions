/**
 * bulk-actions: completeAll / clearCompleted (AC-1–AC-4). What they do is checked on every
 * store (async-adapter AC-2); rollback after a failing row and laziness need the fake's
 * failure injection and effect count, so those run on the fake only.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { Repo } from "../src/app/ports.js";
import { makeExecute } from "../src/app/execute.js";
import { clearCompleted, completeAll, listTodos } from "../src/app/todos.js";
import type { Todo } from "../src/domain/todo.js";
import { defaultView } from "../src/domain/view.js";
import { expectLeft, expectRight } from "./either.js";
import { makeFakeRepo, makeTodo } from "./fake-repo.js";
import { makeCollectingLogger, TEST_REQUEST_ID, testEnv } from "./logger.js";
import { type StoreUnderTest, stores } from "./stores.js";

const seed: Todo[] = [
  makeTodo({ id: 1, title: "One", done: false }),
  makeTodo({ id: 2, title: "Two", done: true }),
  makeTodo({ id: 3, title: "Three", done: false }),
  makeTodo({ id: 4, title: "Four", done: true }),
  makeTodo({ id: 5, title: "Five", done: false }),
];

const executeOn = (repo: Repo) => {
  const execute = makeExecute({ repo, log: makeCollectingLogger().log })(TEST_REQUEST_ID);
  // Back in id order: these tests check what is stored, not the default (newest-first) sort.
  const list = async () =>
    expectRight(await execute(listTodos(defaultView))).sort((a, b) => a.id - b.id);
  return { execute, list };
};

describe.each(stores)("on the %s store", (_, makeStore) => {
  let open: StoreUnderTest[] = [];
  afterEach(() => {
    for (const s of open) s.close();
    open = [];
  });
  const setup = (rows: readonly Todo[] = seed) => {
    const store = makeStore(rows);
    open.push(store);
    return executeOn(store.repo);
  };

  describe("completeAll", () => {
    it("marks every active todo done and returns the ones it changed", async () => {
      const { execute, list } = setup();
      const changed = expectRight(await execute.recorded(completeAll));
      expect(changed.map((t) => t.id)).toEqual([1, 3, 5]);
      expect(changed.every((t) => t.done)).toBe(true);
      expect((await list()).every((t) => t.done)).toBe(true);
    });

    it("gives Right([]) and changes nothing when every todo is already done", async () => {
      const allDone = seed.map((t) => ({ ...t, done: true }));
      const { execute, list } = setup(allDone);
      expect(expectRight(await execute.recorded(completeAll))).toEqual([]);
      expect(await list()).toEqual(allDone);
    });

    it("gives Right([]) for an empty repo", async () => {
      const { execute } = setup([]);
      expect(expectRight(await execute.recorded(completeAll))).toEqual([]);
    });
  });

  describe("clearCompleted", () => {
    it("removes every done todo and returns the count", async () => {
      const { execute, list } = setup();
      expect(expectRight(await execute.recorded(clearCompleted))).toBe(2);
      expect(await list()).toEqual(seed.filter((t) => !t.done));
    });

    it("gives Right(0) and changes nothing when no todo is done", async () => {
      const active = seed.filter((t) => !t.done);
      const { execute, list } = setup(active);
      expect(expectRight(await execute.recorded(clearCompleted))).toBe(0);
      expect(await list()).toEqual(active);
    });
  });
});

describe("on the fake store", () => {
  const setup = () => {
    const fake = makeFakeRepo(seed);
    return { fake, ...executeOn(fake.repo) };
  };

  it("completeAll changes no row when the third row throws, and rolls back once", async () => {
    const { fake, execute, list } = setup();
    const boom = new Error("row 3");
    fake.failOn(4, boom); // effect 1 is the list; rows 1 and 2 succeed, row 3 throws

    expect(expectLeft(await execute.recorded(completeAll))).toEqual({ kind: "db", error: boom });
    expect(fake.rollbacks).toBe(1);
    expect(await list()).toEqual(seed);
  });

  it("completeAll is lazy: nothing runs until the AsyncIO is run", async () => {
    const { fake } = setup();
    const io = completeAll.run(testEnv(fake.repo));
    expect(fake.effects).toBe(0);
    await io.run();
    expect(fake.effects).toBe(4); // list + three toggles
  });

  it("clearCompleted changes no row when a later row throws, and rolls back once", async () => {
    const { fake, execute, list } = setup();
    fake.failOn(3, new Error("row 2")); // list, row 1 succeed; row 2 (the last) throws

    expect(expectLeft(await execute.recorded(clearCompleted)).kind).toBe("db");
    expect(fake.rollbacks).toBe(1);
    expect(await list()).toEqual(seed);
  });
});
