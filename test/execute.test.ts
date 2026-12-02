/** AC-5: execute turns a throwing repo into Left({ kind: "db" }) and never throws. */
import type { Either } from "@b-jones-rfd/func-help";
import { describe, expect, it } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import { addTodo, listTodos, toggleTodo } from "../src/app/todos.js";
import type { AppError } from "../src/domain/errors.js";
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

describe("execute", () => {
  it("returns Left db holding the thrown Error, without throwing", () => {
    const { fake, execute } = setup();
    const boom = new Error("boom");
    fake.failNext(boom);

    let result: Either<AppError, unknown> | undefined;
    expect(() => {
      result = execute(listTodos(defaultView));
    }).not.toThrow();

    expect(result?.isLeft()).toBe(true);
    expect(expectLeft(result!)).toEqual({ kind: "db", error: boom });
  });

  it("wraps a non-Error throw as an Error inside a db AppError", () => {
    const { fake, execute } = setup();
    fake.failNext("not an Error");

    const err = expectLeft(execute(addTodo(makePatch("x"))));
    expect(err.kind).toBe("db");
    if (err.kind === "db") expect(err.error).toBeInstanceOf(Error);
  });

  it("passes a use case's own Left through unchanged, and logs no error for it", () => {
    const { execute, lines } = setup();
    expect(expectLeft(execute(toggleTodo(42)))).toEqual({
      kind: "notFound",
      id: 42,
    });
    expect(lines).toEqual([]);
  });

  it("returns Right on success, and the next call after a failure succeeds", () => {
    const { fake, execute } = setup();
    fake.failNext(new Error("once"));
    expect(execute(listTodos(defaultView)).isLeft()).toBe(true);
    expect(expectRight(execute(addTodo(makePatch("after")))).title).toBe("after");
  });
});
