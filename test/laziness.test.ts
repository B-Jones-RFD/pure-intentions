/**
 * AC-4: a use case is a description. Supplying the env runs nothing; running the AsyncIO runs its
 * effects: one each, except editTodo, which reads the row (for undo's `before`) and then updates.
 */
import { describe, expect, it } from "vitest";
import type { UseCase } from "../src/app/ports.js";
import {
  addTodo,
  editTodo,
  getTodo,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../src/app/todos.js";
import { defaultView } from "../src/domain/view.js";
import { makeFakeRepo, makePatch, makeTodo } from "./fake-repo.js";
import { testEnv } from "./logger.js";

const cases: [string, () => UseCase<unknown>, number][] = [
  ["listTodos", () => listTodos(defaultView), 1],
  ["getTodo", () => getTodo(1), 1],
  ["addTodo", () => addTodo(makePatch("Lazy")), 1],
  ["editTodo", () => editTodo(1, makePatch("Edited")), 2],
  ["toggleTodo", () => toggleTodo(1), 1],
  ["removeTodo", () => removeTodo(1), 1],
];

describe("use cases are lazy", () => {
  it.each(cases)("%s runs no effect until its AsyncIO is run, then %i", async (_, build, effects) => {
    const fake = makeFakeRepo([makeTodo({ id: 1, title: "Seed", done: false })]);

    const io = build().run(testEnv(fake.repo));
    expect(fake.effects).toBe(0);

    await io.run();
    expect(fake.effects).toBe(effects);
  });

  it("runs the effect again each time the same AsyncIO is run", async () => {
    const fake = makeFakeRepo();
    const io = listTodos(defaultView).run(testEnv(fake.repo));
    await io.run();
    await io.run();
    expect(fake.effects).toBe(2);
  });
});
