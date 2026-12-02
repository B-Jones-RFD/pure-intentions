/** AC-6: the real app over an in-memory SQLite database, driven by app.request(). No file on disk. */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import { makeRepo } from "../src/data/repo.js";
import { migrate } from "../src/data/schema.js";
import { createApp } from "../src/web/app.js";

let db: DatabaseSync;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  migrate(db);
  app = createApp(makeExecute({ repo: makeRepo(db) }));
});

afterEach(() => {
  db.close();
});

const post = (form: Record<string, string>) =>
  app.request("/todos", { method: "POST", body: new URLSearchParams(form) });
const toggle = (id: string) =>
  app.request(`/todos/${id}/toggle`, { method: "PATCH" });
const remove = (id: string) => app.request(`/todos/${id}`, { method: "DELETE" });
const listPage = async () => (await app.request("/")).text();

describe("GET /", () => {
  it("returns 200 with the page", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="todo-list"');
  });
});

describe("POST /todos", () => {
  it("returns 200 with the new <li>, which then appears in the list", async () => {
    const res = await post({ title: "  Buy milk  " });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('id="todo-1"');
    expect(body).toContain(">Buy milk<");
    expect(await listPage()).toContain('id="todo-1"');
  });

  it.each([
    ["an empty title", { title: "" }],
    ["a blank title", { title: "   " }],
    ["no title field", {} as Record<string, string>],
  ])("returns 422 with the retarget headers for %s", async (_, form) => {
    const res = await post(form);
    expect(res.status).toBe(422);
    expect(res.headers.get("HX-Retarget")).toBe("#form-error");
    expect(res.headers.get("HX-Reswap")).toBe("innerHTML");
    expect(await res.text()).toContain("Title is required");
    expect(await listPage()).not.toContain('id="todo-1"');
  });
});

describe("PATCH /todos/:id/toggle", () => {
  it("returns 200 with the toggled <li>", async () => {
    await post({ title: "Walk dog" });
    const res = await toggle("1");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('class="todo done"');
    expect(body).toContain("checked");
  });

  it("returns 404 for a missing id", async () => {
    const res = await toggle("99");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Todo 99 not found");
  });

  it.each(["abc", "0", "0x1", "1e0"])("returns 422 for the bad id %j", async (id) => {
    expect((await toggle(id)).status).toBe(422);
  });
});

describe("DELETE /todos/:id", () => {
  it("returns 200 with an empty body and removes the todo", async () => {
    await post({ title: "Gone soon" });
    const res = await remove("1");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(await listPage()).not.toContain('id="todo-1"');
  });

  it("returns 404 for a missing id", async () => {
    const res = await remove("99");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Todo 99 not found");
  });
});

const bulk = (action: "complete-all" | "clear-completed") =>
  app.request(`/todos/${action}`, { method: "POST" });
const toolbarHtml = async () => (await app.request("/toolbar")).text();
/** The opening tag of the button whose hx-post is `action`. */
const buttonTag = (page: string, action: string) =>
  page.match(new RegExp(`<button[^>]*hx-post="/todos/${action}"[^>]*>`))?.[0] ?? "";
const isDisabled = (page: string, action: string) =>
  /\sdisabled[\s>]/.test(buttonTag(page, action));

/** Fails any UPDATE (or DELETE) touching row `id`, so a bulk action breaks partway. */
const failRow = (event: "UPDATE" | "DELETE", id: number) =>
  db.exec(`CREATE TRIGGER fail_${event} BEFORE ${event} ON todos
    WHEN OLD.id = ${id} BEGIN SELECT RAISE(ABORT, 'boom'); END`);

const seedTodos = async (...titles: string[]) => {
  for (const title of titles) await post({ title });
};

describe("POST /todos/complete-all", () => {
  it("marks every todo done and returns the whole list (AC-1)", async () => {
    await seedTodos("a", "b", "c");
    await toggle("2");
    const res = await bulk("complete-all");
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Trigger")).toBe("todos-changed");
    const body = await res.text();
    for (const id of [1, 2, 3]) expect(body).toContain(`id="todo-${id}"`);
    expect(body.match(/class="todo done"/g)).toHaveLength(3);
  });

  it("changes no row when row 3 fails partway (AC-3, SQLite)", async () => {
    await seedTodos("a", "b", "c", "d");
    failRow("UPDATE", 3);
    const before = await listPage();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await bulk("complete-all");
    expect(res.status).toBe(500);
    expect(res.headers.get("HX-Retarget")).toBe("#form-error");
    expect(res.headers.get("HX-Trigger")).toBeNull();
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();

    expect(await listPage()).toBe(before);
    expect(before).not.toContain('class="todo done"');
    // The transaction was closed: a later bulk action can BEGIN again.
    db.exec("DROP TRIGGER fail_UPDATE");
    expect((await bulk("complete-all")).status).toBe(200);
  });

  it("returns 200 with the list unchanged when nothing is active (AC-4)", async () => {
    await seedTodos("a");
    await toggle("1");
    const res = await bulk("complete-all");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('class="todo done"');
  });

  it("returns 200 with an empty body for an empty list (AC-4)", async () => {
    const res = await bulk("complete-all");
    expect(res.status).toBe(200);
    expect((await res.text()).trim()).toBe("");
  });
});

describe("POST /todos/clear-completed", () => {
  it("removes every done todo and returns the remaining list (AC-2)", async () => {
    await seedTodos("a", "b", "c");
    await toggle("1");
    await toggle("3");
    const res = await bulk("clear-completed");
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Trigger")).toBe("todos-changed");
    const body = await res.text();
    expect(body).toContain('id="todo-2"');
    expect(body).not.toContain('id="todo-1"');
    expect(body).not.toContain('id="todo-3"');
    expect(await listPage()).not.toContain('id="todo-3"');
  });

  it("changes no row when a later row fails partway (AC-3, SQLite)", async () => {
    await seedTodos("a", "b", "c");
    for (const id of ["1", "2", "3"]) await toggle(id);
    failRow("DELETE", 3);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await bulk("clear-completed")).status).toBe(500);
    spy.mockRestore();

    const page = await listPage();
    for (const id of [1, 2, 3]) expect(page).toContain(`id="todo-${id}"`);
  });

  it("returns 200 with the list unchanged when nothing is done (AC-4)", async () => {
    await seedTodos("a", "b");
    const res = await bulk("clear-completed");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('id="todo-1"');
    expect(body).toContain('id="todo-2"');
  });
});

describe("bulk buttons (AC-5)", () => {
  it("are both disabled with no todos", async () => {
    const page = await listPage();
    expect(isDisabled(page, "complete-all")).toBe(true);
    expect(isDisabled(page, "clear-completed")).toBe(true);
  });

  it("enable Complete all only while something is active, Clear completed only while something is done", async () => {
    await seedTodos("a");
    let bar = await toolbarHtml();
    expect(isDisabled(bar, "complete-all")).toBe(false);
    expect(isDisabled(bar, "clear-completed")).toBe(true);

    await toggle("1");
    bar = await toolbarHtml();
    expect(isDisabled(bar, "complete-all")).toBe(true);
    expect(isDisabled(bar, "clear-completed")).toBe(false);
  });

  it("re-fetch on todos-changed, which every successful change sends", async () => {
    expect(await toolbarHtml()).toContain('hx-trigger="todos-changed from:body"');
    expect((await post({ title: "a" })).headers.get("HX-Trigger")).toBe("todos-changed");
    expect((await toggle("1")).headers.get("HX-Trigger")).toBe("todos-changed");
    expect((await remove("1")).headers.get("HX-Trigger")).toBe("todos-changed");
    expect((await toggle("1")).headers.get("HX-Trigger")).toBeNull(); // 404
  });
});

describe("routes (AC-6)", () => {
  it("contain no try/catch", () => {
    const src = readFileSync(new URL("../src/web/routes/todos.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/\btry\s*\{|\bcatch\s*\(/);
  });
});
