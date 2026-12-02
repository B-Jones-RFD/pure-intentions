/**
 * undo-redo through execute: each write records its Change, and undo/redo apply it to storage
 * (StateT over AsyncIO). What they do is checked on every store; the failure cases (AC-7) need
 * the fake's failure injection.
 */
import { afterEach, describe, expect, it } from "vitest";
import { type HistoryCell, makeExecute } from "../src/app/execute.js";
import { redoChange, undoChange } from "../src/app/history.js";
import type { Repo } from "../src/app/ports.js";
import {
  addTodo,
  clearCompleted,
  completeAll,
  editTodo,
  listTodos,
  removeTodo,
  toggleTodo,
} from "../src/app/todos.js";
import { available, emptyHistory } from "../src/domain/history.js";
import type { Todo } from "../src/domain/todo.js";
import { defaultView } from "../src/domain/view.js";
import { expectLeft, expectRight } from "./either.js";
import { makeFakeRepo, makePatch, makeTodo } from "./fake-repo.js";
import { makeCollectingLogger, TEST_REQUEST_ID } from "./logger.js";
import { type StoreUnderTest, stores } from "./stores.js";

const seed: Todo[] = [
  makeTodo({ id: 1, title: "One", done: false, due: "2026-12-24", priority: "high" }),
  makeTodo({ id: 2, title: "Two", done: true, due: null, priority: "low" }),
  makeTodo({ id: 3, title: "Three", done: false }),
  makeTodo({ id: 4, title: "Four", done: true, due: "2027-01-02" }),
];

const executeOn = (repo: Repo) => {
  const history: HistoryCell = { current: emptyHistory };
  const execute = makeExecute({ repo, log: makeCollectingLogger().log }, history)(TEST_REQUEST_ID);
  const list = async () =>
    expectRight(await execute(listTodos(defaultView))).sort((a, b) => a.id - b.id);
  const undo = async () => expectRight(await execute.travel(undoChange));
  const redo = async () => expectRight(await execute.travel(redoChange));
  const buttons = () => execute.history(available);
  return { execute, history, list, undo, redo, buttons };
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

  it("undo after delete brings the todo back exactly: id, title, due, priority, done (AC-1)", async () => {
    const { execute, list, undo } = setup();
    for (const id of [1, 2]) expectRight(await execute.recorded(removeTodo(id)));
    await undo();
    await undo();
    expect(await list()).toEqual(seed);
  });

  it("undo after Clear completed restores every cleared todo in one step (AC-2)", async () => {
    const { execute, list, undo, buttons } = setup();
    expect(expectRight(await execute.recorded(clearCompleted))).toBe(2);
    await undo();
    expect(await list()).toEqual(seed);
    expect(buttons()).toEqual({ undo: false, redo: true });
  });

  it("undo after Complete all marks only the todos it changed active again", async () => {
    const { execute, list, undo } = setup();
    expectRight(await execute.recorded(completeAll));
    await undo();
    expect(await list()).toEqual(seed);
  });

  it("undo and redo an add, keeping its id", async () => {
    const { execute, list, undo, redo } = setup();
    const todo = expectRight(await execute.recorded(addTodo(makePatch("New"))));
    await undo();
    expect(await list()).toEqual(seed);
    await redo();
    expect(await list()).toEqual([...seed, todo]);
  });

  it("undo and redo an edit", async () => {
    const { execute, list, undo, redo } = setup();
    const patch = makePatch("Renamed", { due: "2027-02-01", priority: "low" });
    const edited = expectRight(await execute.recorded(editTodo(1, patch)));
    await undo();
    expect(await list()).toEqual(seed);
    await redo();
    expect((await list())[0]).toEqual(edited);
  });

  it("undo a toggle flips it back", async () => {
    const { execute, list, undo } = setup();
    expectRight(await execute.recorded(toggleTodo(3)));
    await undo();
    expect(await list()).toEqual(seed);
  });

  it("undoes several changes in reverse order, then redoes them", async () => {
    const { execute, list, undo, redo } = setup();
    expectRight(await execute.recorded(toggleTodo(1)));
    expectRight(await execute.recorded(editTodo(1, makePatch("Edited"))));
    expectRight(await execute.recorded(removeTodo(1)));
    const after = await list();
    for (let i = 0; i < 3; i++) await undo();
    expect(await list()).toEqual(seed);
    for (let i = 0; i < 3; i++) await redo();
    expect(await list()).toEqual(after);
  });

  it("a new change after an undo clears the redo stack (AC-3)", async () => {
    const { execute, undo, redo, buttons } = setup();
    expectRight(await execute.recorded(toggleTodo(1)));
    await undo();
    expect(buttons().redo).toBe(true);
    expectRight(await execute.recorded(toggleTodo(3)));
    expect(buttons()).toEqual({ undo: true, redo: false });
    expect(await redo()).toBeUndefined();
  });

  it("undo and redo with nothing to move give Right(undefined) and change nothing", async () => {
    const { list, undo, redo } = setup();
    expect(await undo()).toBeUndefined();
    expect(await redo()).toBeUndefined();
    expect(await list()).toEqual(seed);
  });

  it("a failed write records nothing", async () => {
    const { execute, buttons } = setup();
    expectLeft(await execute.recorded(toggleTodo(99)));
    expect(buttons()).toEqual({ undo: false, redo: false });
  });

  it("Complete all with nothing active records nothing", async () => {
    const { execute, buttons } = setup(seed.map((t) => ({ ...t, done: true })));
    expect(expectRight(await execute.recorded(completeAll))).toEqual([]);
    expect(buttons().undo).toBe(false);
  });
});

describe("if applying an undo fails in storage, the history is not changed (AC-7)", () => {
  it("a rejected write: Left db, history and rows as they were", async () => {
    const fake = makeFakeRepo(seed);
    const { execute, history, list } = executeOn(fake.repo);
    expectRight(await execute.recorded(clearCompleted));
    const before = history.current;
    const rows = await list();

    fake.failOn(2, new Error("disk full")); // the first restore succeeds, the second throws
    expect(expectLeft(await execute.travel(undoChange)).kind).toBe("db");
    expect(history.current).toBe(before);
    expect(await list()).toEqual(rows); // the transaction rolled the first restore back
  });

  it("a missing row: Left notFound, rolled back, history as it was", async () => {
    const fake = makeFakeRepo(seed);
    const { execute, history, list } = executeOn(fake.repo);
    expectRight(await execute.recorded(completeAll)); // toggled 1, then 3
    // Row 1 vanishes behind the history's back (another client, say). Undo toggles 3 back
    // first, then finds 1 missing, so the toggle of 3 has to be rolled back.
    await fake.repo.remove(1).run();
    const before = history.current;
    const rows = await list();

    expect(expectLeft(await execute.travel(undoChange))).toEqual({ kind: "notFound", id: 1 });
    expect(history.current).toBe(before);
    expect(await list()).toEqual(rows);
  });
});

describe("taking turns", () => {
  it("two undos at once undo two changes, not the same one twice", async () => {
    const { execute, list, undo } = executeOn(makeFakeRepo(seed).repo);
    expectRight(await execute.recorded(toggleTodo(1)));
    expectRight(await execute.recorded(toggleTodo(3)));
    await Promise.all([undo(), undo()]);
    expect(await list()).toEqual(seed);
  });
});
