/** Use cases against the in-memory fake: no SQLite, nothing imported from src/data/ (AC-3). */
import { describe, expect, it } from "vitest";
import {
  addTodo,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../src/app/todos.js";
import type { Todo } from "../src/domain/todo.js";
import { expectLeft, expectRight } from "./either.js";
import { makeFakeRepo } from "./fake-repo.js";

const seed: Todo[] = [
  { id: 1, title: "Buy milk", done: false },
  { id: 2, title: "Walk dog", done: true },
];

const setup = () => {
  const { repo } = makeFakeRepo(seed);
  return { repo, list: () => expectRight(listTodos.run({ repo }).run()) };
};

describe("listTodos", () => {
  it("returns the stored todos in id order", () => {
    const { list } = setup();
    expect(list()).toEqual(seed);
  });

  it("returns Right([]) for an empty repo", () => {
    const { repo } = makeFakeRepo();
    expect(expectRight(listTodos.run({ repo }).run())).toEqual([]);
  });
});

describe("addTodo", () => {
  it("returns the new todo, not done, and it appears in the list", () => {
    const { repo, list } = setup();
    const todo = expectRight(addTodo("Write tests").run({ repo }).run());
    expect(todo).toEqual({ id: 3, title: "Write tests", done: false });
    expect(list()).toContainEqual(todo);
  });
});

describe("toggleTodo", () => {
  it("flips done, and toggling twice flips it back", () => {
    const { repo, list } = setup();
    expect(expectRight(toggleTodo(1).run({ repo }).run()).done).toBe(true);
    expect(list().find((t) => t.id === 1)?.done).toBe(true);
    expect(expectRight(toggleTodo(1).run({ repo }).run()).done).toBe(false);
  });

  it("gives Left notFound for a missing id", () => {
    const { repo, list } = setup();
    expect(expectLeft(toggleTodo(99).run({ repo }).run())).toEqual({
      kind: "notFound",
      id: 99,
    });
    expect(list()).toEqual(seed);
  });
});

describe("removeTodo", () => {
  it("returns the removed todo and drops it from the list", () => {
    const { repo, list } = setup();
    expect(expectRight(removeTodo(2).run({ repo }).run())).toEqual(seed[1]);
    expect(list()).toEqual([seed[0]]);
  });

  it("gives Left notFound for a missing id, including one already removed", () => {
    const { repo } = setup();
    expect(removeTodo(2).run({ repo }).run().isRight()).toBe(true);
    expect(expectLeft(removeTodo(2).run({ repo }).run())).toEqual({
      kind: "notFound",
      id: 2,
    });
  });
});
