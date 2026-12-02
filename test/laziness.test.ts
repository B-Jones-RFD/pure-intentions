/** AC-4: a use case is a description. Supplying the env runs nothing; running the IO runs one effect. */
import { describe, expect, it } from "vitest";
import type { UseCase } from "../src/app/ports.js";
import {
  addTodo,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../src/app/todos.js";
import { makeFakeRepo } from "./fake-repo.js";

const cases: [string, () => UseCase<unknown>][] = [
  ["listTodos", () => listTodos],
  ["addTodo", () => addTodo("Lazy")],
  ["toggleTodo", () => toggleTodo(1)],
  ["removeTodo", () => removeTodo(1)],
];

describe("use cases are lazy", () => {
  it.each(cases)("%s runs no effect until its IO is run, then exactly one", (_, build) => {
    const fake = makeFakeRepo([{ id: 1, title: "Seed", done: false }]);

    const io = build().run({ repo: fake.repo });
    expect(fake.effects).toBe(0);

    io.run();
    expect(fake.effects).toBe(1);
  });

  it("runs the effect again each time the same IO is run", () => {
    const fake = makeFakeRepo();
    const io = listTodos.run({ repo: fake.repo });
    io.run();
    io.run();
    expect(fake.effects).toBe(2);
  });
});
