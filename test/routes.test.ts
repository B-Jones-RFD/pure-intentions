/** AC-6: the real app over an in-memory SQLite database, driven by app.request(). No file on disk. */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import { makeSqliteRepo } from "../src/data/sqlite-repo.js";
import { migrate } from "../src/data/schema.js";
import { createApp } from "../src/web/app.js";
import { statsPanelIn, statValues, withoutStats } from "./html.js";
import { type CollectingLogger, makeCollectingLogger } from "./logger.js";

let db: DatabaseSync;
let app: ReturnType<typeof createApp>;
let logger: CollectingLogger;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  migrate(db);
  logger = makeCollectingLogger();
  // A fixed request id, so two renders of the same list give the same page, footer included.
  app = createApp(
    makeExecute({ repo: makeSqliteRepo(db), log: logger.log }),
    () => TODAY,
    () => "fixed-request-id",
  );
});

/** The fixed "today" the app is built with, so overdue doesn't depend on the clock. */
const TODAY = "2026-12-02";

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
  it("returns 200 with only the stats out-of-band and removes the todo", async () => {
    await post({ title: "Gone soon" });
    const res = await remove("1");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(withoutStats(body)).toBe("");
    expect(statsPanelIn(body)).toContain('hx-swap-oob="true"');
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
const toolbarHtml = async () => (await app.request("/toolbar/bulk")).text();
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

    const res = await bulk("complete-all");
    expect(res.status).toBe(500);
    expect(res.headers.get("HX-Retarget")).toBe("#form-error");
    expect(res.headers.get("HX-Trigger")).toBeNull();
    expect(logger.lines.filter((l) => l.level === "error")).toHaveLength(1);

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

  it("returns 200 with only the empty-state item for an empty list (AC-4)", async () => {
    const res = await bulk("complete-all");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain('class="todo');
    expect(body).toContain('class="empty"');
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

    expect((await bulk("clear-completed")).status).toBe(500);
    expect(logger.lines.filter((l) => l.level === "error")).toHaveLength(1);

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

const put = (id: string, form: Record<string, string>) =>
  app.request(`/todos/${id}`, { method: "PUT", body: new URLSearchParams(form) });
/** The opening tag of the form control named `name`. */
const controlTag = (body: string, name: string) =>
  body.match(new RegExp(`<(?:input|select)[^>]*name="${name}"[^>]*>`))?.[0] ?? "";
const isInvalid = (body: string, name: string) =>
  controlTag(body, name).includes('aria-invalid="true"');

describe("POST /todos with due and priority", () => {
  it("saves both and shows them in .todo-meta", async () => {
    const res = await post({ title: "Renew", due: "2026-12-20", priority: "high" });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('data-priority="high"');
    expect(body).toMatch(/<span class="badge priority">high<\/span>/);
    expect(body).toContain('<time class="due" datetime="2026-12-20"');
    expect(body).toContain("Due Dec 20");
  });

  it("reports every bad field at once", async () => {
    const res = await post({ title: "", due: "2026-02-30", priority: "urgent" });
    expect(res.status).toBe(422);
    expect(res.headers.get("HX-Retarget")).toBe("#form-error");
    const body = await res.text();
    expect(body).toContain("Title is required");
    expect(body).toContain("Due date isn&#39;t a real date");
    expect(body).toContain("Priority must be low, normal or high");
  });
});

describe("GET /todos/:id/edit", () => {
  it("returns the item as li.todo.editing with .edit-form and the current values", async () => {
    await post({ title: "Edit me", due: "2026-12-20", priority: "low" });
    const res = await app.request("/todos/1/edit");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('class="todo editing"');
    expect(body).toContain('class="edit-form"');
    expect(body).toContain('hx-put="/todos/1"');
    expect(controlTag(body, "title")).toContain('value="Edit me"');
    expect(controlTag(body, "due")).toContain('value="2026-12-20"');
    expect(body).toMatch(/<option value="low" selected>/);
    expect(body).not.toContain("aria-invalid");
  });

  it("returns 404 for a missing id", async () => {
    expect((await app.request("/todos/99/edit")).status).toBe(404);
  });
});

describe("PUT /todos/:id", () => {
  it("shows both errors at once with aria-invalid on both fields (AC-1)", async () => {
    await post({ title: "Keep me" });
    const res = await put("1", { title: "", due: "2026-02-30", priority: "normal" });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('class="todo editing"');
    expect(body).toContain("Title is required");
    expect(body).toContain("Due date isn&#39;t a real date");
    expect(isInvalid(body, "title")).toBe(true);
    expect(isInvalid(body, "due")).toBe(true);
    expect(isInvalid(body, "priority")).toBe(false);
    expect(controlTag(body, "due")).toContain('value="2026-02-30"'); // what was typed
    expect(res.headers.get("HX-Trigger")).toBeNull();
    expect(await listPage()).toContain(">Keep me<"); // nothing saved
  });

  it("replaces the item in place and keeps its done state (AC-2)", async () => {
    await post({ title: "Old" });
    await toggle("1");
    const res = await put("1", { title: "New", due: "2026-12-24", priority: "high" });
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Trigger")).toBe("todos-changed");
    const body = await res.text();
    expect(body).toContain('id="todo-1"');
    expect(body).toContain('class="todo done"');
    expect(body).toContain("checked");
    expect(body).toContain(">New<");
    expect(body).toContain('data-priority="high"');
    const page = await listPage();
    expect(page).toContain(">New<");
    expect(page).not.toContain(">Old<");
  });

  it("returns 404 for a missing id and 422 for a bad one", async () => {
    expect((await put("99", { title: "x" })).status).toBe(404);
    const bad = await put("abc", { title: "x" });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain("Bad id: abc");
  });
});

describe("GET /todos/:id (Cancel, AC-3)", () => {
  it("restores the read-only item without saving", async () => {
    await post({ title: "Unchanged", priority: "low" });
    await app.request("/todos/1/edit");
    const res = await app.request("/todos/1");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('class="todo"');
    expect(body).not.toContain("editing");
    expect(body).toContain(">Unchanged<");
    expect(body).toContain('data-priority="low"');
    expect(res.headers.get("HX-Trigger")).toBeNull();
  });

  it("is what the edit form's Cancel button fetches", async () => {
    await post({ title: "x" });
    const form = await (await app.request("/todos/1/edit")).text();
    expect(form).toMatch(/<button\s+type="button"\s+hx-get="\/todos\/1"/);
  });
});

describe(".overdue (AC-4)", () => {
  it("marks only items due before today", async () => {
    await post({ title: "Yesterday", due: "2026-12-01" });
    await post({ title: "Today", due: TODAY });
    await post({ title: "No date" });
    const page = await listPage();
    const liTag = (id: number) => page.match(new RegExp(`<li\\s+id="todo-${id}"[^>]*>`))?.[0] ?? "";
    expect(liTag(1)).toContain("overdue");
    expect(liTag(2)).not.toContain("overdue");
    expect(liTag(3)).not.toContain("overdue");
    expect(page).toContain("Due Dec 1 · overdue");
  });
});

describe("migrate (AC-5)", () => {
  it("upgrades a database with the old table without losing rows", async () => {
    const old = new DatabaseSync(":memory:");
    old.exec(`CREATE TABLE todos (
      id    INTEGER PRIMARY KEY,
      title TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
      done  INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
    )`);
    old.exec("INSERT INTO todos (title, done) VALUES ('Old one', 0), ('Old two', 1)");

    migrate(old);
    migrate(old); // a second run is a no-op

    expect(old.prepare("SELECT id, title, done, due, priority FROM todos ORDER BY id").all()).toEqual([
      { id: 1, title: "Old one", done: 0, due: null, priority: "normal" },
      { id: 2, title: "Old two", done: 1, due: null, priority: "normal" },
    ]);
    expect(() => old.exec("UPDATE todos SET priority = 'urgent' WHERE id = 1")).toThrow();
    old.close();
  });
});

describe("stats panel (async-adapter AC-4)", () => {
  const putForm = (id: string, form: Record<string, string>) =>
    app.request(`/todos/${id}`, { method: "PUT", body: new URLSearchParams(form) });

  it("is on the page, not out-of-band, with zeros for no todos", async () => {
    const page = await listPage();
    const panel = statsPanelIn(page);
    expect(panel).toContain('class="stats"');
    expect(panel).not.toContain("hx-swap-oob");
    expect(statValues(page)).toEqual({
      total: "0",
      active: "0",
      done: "0",
      complete: "0%",
      overdue: "0",
    });
  });

  it("comes back out-of-band, up to date, after add, toggle, edit and delete", async () => {
    const add = await (await post({ title: "a", due: "2026-12-01" })).text();
    expect(statsPanelIn(add)).toContain('hx-swap-oob="true"');
    expect(statValues(add)).toMatchObject({ total: "1", active: "1", overdue: "1" });

    await post({ title: "b" });
    const toggled = await (await toggle("1")).text();
    expect(statValues(toggled)).toEqual({
      total: "2",
      active: "1",
      done: "1",
      complete: "50%",
      overdue: "0", // a done todo is never overdue
    });

    const edited = await (await putForm("2", { title: "b", due: "2026-11-30" })).text();
    expect(statsPanelIn(edited)).toContain('hx-swap-oob="true"');
    expect(statValues(edited)).toMatchObject({ overdue: "1" });

    const removed = await (await remove("1")).text();
    expect(statValues(removed)).toMatchObject({ total: "1", done: "0", complete: "0%" });
  });

  it("comes back out-of-band after both bulk actions", async () => {
    await seedTodos("a", "b", "c");
    const completed = await (await bulk("complete-all")).text();
    expect(statsPanelIn(completed)).toContain('hx-swap-oob="true"');
    expect(statValues(completed)).toMatchObject({ total: "3", done: "3", complete: "100%" });

    const cleared = await (await bulk("clear-completed")).text();
    expect(statValues(cleared)).toMatchObject({ total: "0", done: "0", complete: "0%" });
  });

  it("isn't sent when a change fails", async () => {
    expect(statsPanelIn(await (await toggle("99")).text())).toBe("");
    expect(statsPanelIn(await (await post({ title: "" })).text())).toBe("");
  });

  it("sets the meter's width and aria-valuenow to the percent complete", async () => {
    await seedTodos("a", "b", "c");
    const panel = statsPanelIn(await (await toggle("1")).text());
    expect(panel).toContain('aria-valuenow="33"');
    expect(panel).toContain('style="width: 33%"');
  });
});

describe("undo and redo (undo-redo)", () => {
  const undo = () => app.request("/undo", { method: "POST" });
  const redo = () => app.request("/redo", { method: "POST" });
  const historyHtml = async () => (await app.request("/toolbar/history")).text();
  /** The opening tag of the history button whose hx-post is `path`. */
  const historyButton = (page: string, path: "/undo" | "/redo") =>
    page.match(new RegExp(`<button[^>]*hx-post="${path}"[^>]*>`))?.[0] ?? "";
  const disabled = (page: string, path: "/undo" | "/redo") =>
    /\sdisabled[\s>]/.test(historyButton(page, path));

  it("both buttons are disabled with nothing to undo or redo (AC-4)", async () => {
    const page = await listPage();
    expect(page).toContain('id="history"');
    expect(disabled(page, "/undo")).toBe(true);
    expect(disabled(page, "/redo")).toBe(true);
  });

  it("each button is enabled only while its stack has something (AC-4)", async () => {
    await post({ title: "a" });
    let bar = await historyHtml();
    expect(disabled(bar, "/undo")).toBe(false);
    expect(disabled(bar, "/redo")).toBe(true);

    await undo();
    bar = await historyHtml();
    expect(disabled(bar, "/undo")).toBe(true);
    expect(disabled(bar, "/redo")).toBe(false);
  });

  it("re-fetch on todos-changed, and listen for Ctrl+Z and Ctrl+Shift+Z", async () => {
    const bar = await historyHtml();
    expect(bar).toContain('hx-trigger="todos-changed from:body"');
    expect(historyButton(bar, "/undo")).toContain("!shiftKey&amp;&amp;key.toLowerCase()==&#39;z&#39;");
    expect(historyButton(bar, "/redo")).toMatch(/\|\|metaKey\)&amp;&amp;shiftKey/);
  });

  it("POST /undo after a delete returns the list with the todo back, and the stats", async () => {
    await post({ title: "Keep me", due: "2026-12-24", priority: "high" });
    await toggle("1");
    await remove("1");
    const res = await undo();
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Trigger")).toBe("todos-changed");
    const body = await res.text();
    expect(body).toContain('id="todo-1"');
    expect(body).toContain('class="todo done"');
    expect(body).toContain(">Keep me<");
    expect(body).toContain('datetime="2026-12-24"');
    expect(body).toContain('data-priority="high"');
    expect(statValues(body).total).toBe("1");
  });

  it("POST /redo puts the change back", async () => {
    await post({ title: "a" });
    await undo();
    const body = await (await redo()).text();
    expect(body).toContain('id="todo-1"');
  });

  it("with nothing to undo, returns 200 with the list as it is", async () => {
    await seedTodos("a");
    await undo(); // undoes the add
    const res = await undo();
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('id="todo-1"');
  });

  it("a storage failure gives 500 in #form-error and leaves the history as it was (AC-7, SQLite)", async () => {
    await seedTodos("a");
    await remove("1");
    db.exec(`CREATE TRIGGER fail_INSERT BEFORE INSERT ON todos
      BEGIN SELECT RAISE(ABORT, 'boom'); END`);

    const res = await undo();
    expect(res.status).toBe(500);
    expect(res.headers.get("HX-Retarget")).toBe("#form-error");
    expect(disabled(await historyHtml(), "/undo")).toBe(false);

    db.exec("DROP TRIGGER fail_INSERT");
    expect((await undo()).status).toBe(200);
    expect(await listPage()).toContain('id="todo-1"');
  });
});
