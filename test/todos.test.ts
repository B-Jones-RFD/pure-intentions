/** Use cases against the in-memory fake: no SQLite, nothing imported from src/data/ (AC-3). */
import { describe, expect, it } from "vitest";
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
import { makeFakeRepo, makePatch, makeTodo } from "./fake-repo.js";
import { testEnv } from "./logger.js";

const seed: Todo[] = [
  makeTodo({ id: 1, title: "Buy milk", done: false }),
  makeTodo({ id: 2, title: "Walk dog", done: true }),
];

const setup = () => {
  const { repo } = makeFakeRepo(seed);
  // Back in id order: these tests check what is stored, not the default (newest-first) sort.
  const list = () =>
    expectRight(listTodos(defaultView).run(testEnv(repo)).run()).sort((a, b) => a.id - b.id);
  return { repo, list };
};

describe("listTodos", () => {
  it("returns every stored todo, newest first, with the default view", () => {
    const { repo } = makeFakeRepo(seed);
    expect(expectRight(listTodos(defaultView).run(testEnv(repo)).run())).toEqual([...seed].reverse());
  });

  it("applies the view it is given", () => {
    const { repo } = makeFakeRepo(seed);
    const view = { ...defaultView, show: "done" as const };
    expect(expectRight(listTodos(view).run(testEnv(repo)).run())).toEqual([seed[1]]);
  });

  it("returns Right([]) for an empty repo", () => {
    const { repo } = makeFakeRepo();
    expect(expectRight(listTodos(defaultView).run(testEnv(repo)).run())).toEqual([]);
  });
});

describe("addTodo", () => {
  it("returns the new todo, not done, and it appears in the list", () => {
    const { repo, list } = setup();
    const patch = makePatch("Write tests", { due: "2026-12-31", priority: "high" });
    const todo = expectRight(addTodo(patch).run(testEnv(repo)).run());
    expect(todo).toEqual({ id: 3, done: false, ...patch });
    expect(list()).toContainEqual(todo);
  });
});

describe("getTodo", () => {
  it("returns the todo, or Left notFound for a missing id", () => {
    const { repo } = setup();
    expect(expectRight(getTodo(2).run(testEnv(repo)).run())).toEqual(seed[1]);
    expect(expectLeft(getTodo(99).run(testEnv(repo)).run())).toEqual({ kind: "notFound", id: 99 });
  });
});

describe("editTodo", () => {
  it("replaces title, due and priority and keeps done (AC-2)", () => {
    const { repo, list } = setup();
    const patch = makePatch("Walk the dog", { due: "2026-12-05", priority: "low" });
    const edited = expectRight(editTodo(2, patch).run(testEnv(repo)).run());
    expect(edited).toEqual({ id: 2, done: true, ...patch });
    expect(list().find((t) => t.id === 2)).toEqual(edited);
  });

  it("gives Left notFound for a missing id and changes nothing", () => {
    const { repo, list } = setup();
    expect(expectLeft(editTodo(99, makePatch("x")).run(testEnv(repo)).run())).toEqual({
      kind: "notFound",
      id: 99,
    });
    expect(list()).toEqual(seed);
  });
});

describe("toggleTodo", () => {
  it("flips done, and toggling twice flips it back", () => {
    const { repo, list } = setup();
    expect(expectRight(toggleTodo(1).run(testEnv(repo)).run()).done).toBe(true);
    expect(list().find((t) => t.id === 1)?.done).toBe(true);
    expect(expectRight(toggleTodo(1).run(testEnv(repo)).run()).done).toBe(false);
  });

  it("gives Left notFound for a missing id", () => {
    const { repo, list } = setup();
    expect(expectLeft(toggleTodo(99).run(testEnv(repo)).run())).toEqual({
      kind: "notFound",
      id: 99,
    });
    expect(list()).toEqual(seed);
  });
});

describe("removeTodo", () => {
  it("returns the removed todo and drops it from the list", () => {
    const { repo, list } = setup();
    expect(expectRight(removeTodo(2).run(testEnv(repo)).run())).toEqual(seed[1]);
    expect(list()).toEqual([seed[0]]);
  });

  it("gives Left notFound for a missing id, including one already removed", () => {
    const { repo } = setup();
    expect(removeTodo(2).run(testEnv(repo)).run().isRight()).toBe(true);
    expect(expectLeft(removeTodo(2).run(testEnv(repo)).run())).toEqual({
      kind: "notFound",
      id: 2,
    });
  });
});
