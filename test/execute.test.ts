/**
 * AC-5: execute turns a throwing repo into Left({ kind: "db" }) and never throws.
 * async-adapter: its promise never rejects, so a rejected query is a Left too (AC-6).
 */
import { describe, expect, it } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import { addTodo, listTodos, toggleTodo } from "../src/app/todos.js";
import { defaultView } from "../src/domain/view.js";
import { expectLeft, expectRight } from "./either.js";
import { makeFakeRepo, makePatch } from "./fake-repo.js";
import { makeCollectingLogger, TEST_REQUEST_ID } from "./logger.js";

const setup = () => {
  const fake = makeFakeRepo();
  const logger = makeCollectingLogger();
  return {
    fake,
    lines: logger.lines,
    execute: makeExecute({ repo: fake.repo, log: logger.log })(TEST_REQUEST_ID),
  };
};

describe("execute", async () => {
  it("returns Left db holding the thrown Error, without rejecting", async () => {
    const { fake, execute } = setup();
    const boom = new Error("boom");
    fake.failNext(boom);

    const pending = execute(listTodos(defaultView));
    await expect(pending).resolves.toBeDefined();
    const result = await pending;

    expect(result.isLeft()).toBe(true);
    expect(expectLeft(result)).toEqual({ kind: "db", error: boom });
  });

  it("wraps a non-Error throw as an Error inside a db AppError", async () => {
    const { fake, execute } = setup();
    fake.failNext("not an Error");

    const err = expectLeft(await execute.recorded(addTodo(makePatch("x"))));
    expect(err.kind).toBe("db");
    if (err.kind === "db") expect(err.error).toBeInstanceOf(Error);
  });

  it("passes a use case's own Left through unchanged, and logs no error for it", async () => {
    const { execute, lines } = setup();
    expect(expectLeft(await execute.recorded(toggleTodo(42)))).toEqual({
      kind: "notFound",
      id: 42,
    });
    expect(lines).toEqual([]);
  });

  it("returns Right on success, and the next call after a failure succeeds", async () => {
    const { fake, execute } = setup();
    fake.failNext(new Error("once"));
    expect((await execute(listTodos(defaultView))).isLeft()).toBe(true);
    expect(expectRight(await execute.recorded(addTodo(makePatch("after")))).title).toBe("after");
  });
});
