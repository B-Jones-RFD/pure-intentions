/** AC-6: the real app over an in-memory SQLite database, driven by app.request(). No file on disk. */
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
