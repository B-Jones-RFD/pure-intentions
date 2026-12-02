/**
 * Use cases against every store: the in-memory fake (no SQLite, nothing from src/data/;
 * pure-core-tests AC-3), SQLite and the JSON file (async-adapter AC-2). Same assertions for all.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  addTodo,
  editTodo,
  getTodo,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../src/app/todos.js";
import type { Todo } from "../src/domain/todo.js";
import { defaultView } from "../src/domain/view.js";
import { expectLeft, expectRight } from "./either.js";
import { makePatch, makeTodo } from "./fake-repo.js";
import { testEnv } from "./logger.js";
import { type StoreUnderTest, stores } from "./stores.js";

const seed: Todo[] = [
  makeTodo({ id: 1, title: "Buy milk", done: false }),
  makeTodo({ id: 2, title: "Walk dog", done: true }),
];

describe.each(stores)("on the %s store", (_, makeStore) => {
  let open: StoreUnderTest[] = [];
  afterEach(() => {
    for (const s of open) s.close();
    open = [];
  });
  const repoWith = (rows: readonly Todo[]) => {
    const store = makeStore(rows);
    open.push(store);
    return store.repo;
  };

  const setup = () => {
    const repo = repoWith(seed);
    // Back in id order: these tests check what is stored, not the default (newest-first) sort.
    const list = async () =>
      expectRight(await listTodos(defaultView).run(testEnv(repo)).run()).sort(
        (a, b) => a.id - b.id,
      );
    return { repo, list };
  };

  describe("listTodos", () => {
    it("returns every stored todo, newest first, with the default view", async () => {
      const repo = repoWith(seed);
      expect(expectRight(await listTodos(defaultView).run(testEnv(repo)).run())).toEqual([...seed].reverse());
    });

    it("applies the view it is given", async () => {
      const repo = repoWith(seed);
      const view = { ...defaultView, show: "done" as const };
      expect(expectRight(await listTodos(view).run(testEnv(repo)).run())).toEqual([seed[1]]);
    });

    it("returns Right([]) for an empty repo", async () => {
      const repo = repoWith([]);
      expect(expectRight(await listTodos(defaultView).run(testEnv(repo)).run())).toEqual([]);
    });
  });

  describe("addTodo", () => {
    it("returns the new todo, not done, and it appears in the list", async () => {
      const { repo, list } = setup();
      const patch = makePatch("Write tests", { due: "2026-12-31", priority: "high" });
      const todo = expectRight(await addTodo(patch).run(testEnv(repo)).run()).value;
      expect(todo).toEqual({ id: 3, done: false, ...patch });
      expect(await list()).toContainEqual(todo);
    });
  });

  describe("getTodo", () => {
    it("returns the todo, or Left notFound for a missing id", async () => {
      const { repo } = setup();
      expect(expectRight(await getTodo(2).run(testEnv(repo)).run())).toEqual(seed[1]);
      expect(expectLeft(await getTodo(99).run(testEnv(repo)).run())).toEqual({ kind: "notFound", id: 99 });
    });
  });

  describe("editTodo", () => {
    it("replaces title, due and priority and keeps done (AC-2)", async () => {
      const { repo, list } = setup();
      const patch = makePatch("Walk the dog", { due: "2026-12-05", priority: "low" });
      const edited = expectRight(await editTodo(2, patch).run(testEnv(repo)).run()).value;
      expect(edited).toEqual({ id: 2, done: true, ...patch });
      expect((await list()).find((t) => t.id === 2)).toEqual(edited);
    });

    it("gives Left notFound for a missing id and changes nothing", async () => {
      const { repo, list } = setup();
      expect(expectLeft(await editTodo(99, makePatch("x")).run(testEnv(repo)).run())).toEqual({
        kind: "notFound",
        id: 99,
      });
      expect(await list()).toEqual(seed);
    });
  });

  describe("toggleTodo", () => {
    it("flips done, and toggling twice flips it back", async () => {
      const { repo, list } = setup();
      expect(expectRight(await toggleTodo(1).run(testEnv(repo)).run()).value.done).toBe(true);
      expect((await list()).find((t) => t.id === 1)?.done).toBe(true);
      expect(expectRight(await toggleTodo(1).run(testEnv(repo)).run()).value.done).toBe(false);
    });

    it("gives Left notFound for a missing id", async () => {
      const { repo, list } = setup();
      expect(expectLeft(await toggleTodo(99).run(testEnv(repo)).run())).toEqual({
        kind: "notFound",
        id: 99,
      });
      expect(await list()).toEqual(seed);
    });
  });

  describe("removeTodo", () => {
    it("returns the removed todo and drops it from the list", async () => {
      const { repo, list } = setup();
      expect(expectRight(await removeTodo(2).run(testEnv(repo)).run()).value).toEqual(seed[1]);
      expect(await list()).toEqual([seed[0]]);
    });

    it("gives Left notFound for a missing id, including one already removed", async () => {
      const { repo } = setup();
      expect((await removeTodo(2).run(testEnv(repo)).run()).isRight()).toBe(true);
      expect(expectLeft(await removeTodo(2).run(testEnv(repo)).run())).toEqual({
        kind: "notFound",
        id: 2,
      });
    });
  });
});
