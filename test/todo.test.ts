/** AC-4 (domain half): isOverdue compares against a date passed in, never the clock. */
import { describe, expect, it } from "vitest";
import { isOverdue } from "../src/domain/todo.js";
import { makeTodo } from "./fake-repo.js";

const today = "2026-12-02";
const todo = (due: string | null, done = false) => makeTodo({ id: 1, title: "t", done, due });

describe("isOverdue", () => {
  it("is true only for a due date before today", () => {
    expect(isOverdue(todo("2026-12-01"), today)).toBe(true);
    expect(isOverdue(todo("2025-12-31"), today)).toBe(true);
    expect(isOverdue(todo("2026-12-02"), today)).toBe(false);
    expect(isOverdue(todo("2026-12-03"), today)).toBe(false);
  });

  it("is false with no due date, or once the todo is done", () => {
    expect(isOverdue(todo(null), today)).toBe(false);
    expect(isOverdue(todo("2026-12-01", true), today)).toBe(false);
  });
});
