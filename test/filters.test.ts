/** filters-sort-search: the routes over an in-memory SQLite database, driven by app.request(). */
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import type { UseCase } from "../src/app/ports.js";
import { listTodos } from "../src/app/todos.js";
import { makeSqliteRepo } from "../src/data/sqlite-repo.js";
import { migrate } from "../src/data/schema.js";
import type { Todo } from "../src/domain/todo.js";
import { defaultView } from "../src/domain/view.js";
import { createApp } from "../src/web/app.js";
import { withoutStats } from "./html.js";
import { makeCollectingLogger } from "./logger.js";

let db: DatabaseSync;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  migrate(db);
  app = createApp(
    makeExecute({ repo: makeSqliteRepo(db), log: makeCollectingLogger().log }),
    () => "2026-12-02",
  );
});

afterEach(() => {
  db.close();
});

/** Headers htmx sends from a page showing `path`. */
const htmx = (path = "/") => ({
  "HX-Request": "true",
  "HX-Current-URL": `http://localhost${path}`,
});

const post = (title: string, from = "/") =>
  app.request("/todos", {
    method: "POST",
    body: new URLSearchParams({ title }),
    headers: htmx(from),
  });
const toggle = (id: number, from = "/") =>
  app.request(`/todos/${id}/toggle`, { method: "PATCH", headers: htmx(from) });
const remove = (id: number, from = "/") =>
  app.request(`/todos/${id}`, { method: "DELETE", headers: htmx(from) });
const pageAt = async (path: string) => (await app.request(path)).text();
const fragmentAt = async (path: string) => (await app.request(path, { headers: htmx() })).text();

/** The ids of the todo items in some HTML, in document order. */
const idsIn = (html: string) => [...html.matchAll(/id="todo-(\d+)"/g)].map((m) => Number(m[1]));
/** The text of the show link marked aria-current="page". */
const currentFilter = (html: string) =>
  html.match(/<a[^>]*aria-current="page"[^>]*>([^<]*)<\/a/)?.[1].trim();

/** Seeds Banana, apple, Cherry (ids 1–3) and marks apple done. */
const seed = async () => {
  for (const title of ["Banana", "apple", "Cherry"]) await post(title);
  await toggle(2);
};

describe("GET / with a view in the query", () => {
  it("shows only done items, sorted by title, with Done current (AC-1)", async () => {
    await seed();
    await toggle(3);
    const page = await pageAt("/?show=done&sort=title");
    expect(idsIn(page)).toEqual([2, 3]); // apple, Cherry
    expect(currentFilter(page)).toBe("Done");
    expect(page).toMatch(/<option value="title"\s+selected/);
  });

  it("falls back to the default for unknown show and sort values, with no error (AC-2)", async () => {
    await seed();
    const res = await app.request("/?show=bogus&sort=nope");
    expect(res.status).toBe(200);
    const page = await res.text();
    expect(idsIn(page)).toEqual([3, 2, 1]); // all, newest first
    expect(currentFilter(page)).toBe("All");
  });

  it("searches titles and keeps q in the search box and the show links (AC-3)", async () => {
    await seed();
    const page = await pageAt("/?q=AN");
    expect(idsIn(page)).toEqual([1]); // Banana
    expect(page).toContain('value="AN"');
    expect(page).toContain('href="/?show=done&amp;q=AN"');
  });

  it("wires the search box to refresh the list after a pause and push the URL (AC-3)", async () => {
    const page = await pageAt("/");
    expect(page).toContain('hx-trigger="input changed delay:300ms, search"');
    expect(page).toMatch(/id="search"[\s\S]*?hx-push-url="true"/);
  });
});

describe("GET / from htmx", () => {
  it("returns only the list and the show links out-of-band", async () => {
    await seed();
    const res = await app.request("/?show=active", { headers: htmx() });
    expect(res.status).toBe(200);
    expect(res.headers.get("Vary")).toBe("HX-Request");
    const body = await res.text();
    expect(body).not.toContain("<html");
    expect(idsIn(body)).toEqual([3, 1]);
    expect(body).toContain('hx-swap-oob="true"');
    expect(currentFilter(body)).toBe("Active");
  });

  it("returns the full page for a history restore", async () => {
    const res = await app.request("/", {
      headers: { ...htmx(), "HX-History-Restore-Request": "true" },
    });
    expect(await res.text()).toContain("<html");
  });
});

describe("the empty state", () => {
  it.each([
    ["/", "Nothing to do yet"],
    ["/?show=active", "Nothing left to do"],
    ["/?show=done", "Nothing done yet"],
    ["/?show=done&q=kale", "No done todos match “kale”"],
  ])("at %s says %j", async (path, message) => {
    expect(await fragmentAt(path)).toContain(message);
  });

  it("is always the list's last item, for CSS to show once it is alone", async () => {
    await seed();
    const body = await fragmentAt("/");
    expect(body.lastIndexOf('class="empty"')).toBeGreaterThan(body.lastIndexOf('id="todo-'));
  });
});

describe("changes keep the view", () => {
  it("toggling an item done with show=active removes it from view (AC-4)", async () => {
    await seed();
    const res = await toggle(1, "/?show=active");
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Trigger")).toBe("todos-changed");
    expect(withoutStats(await res.text())).toBe(""); // only the stats, out-of-band
  });

  it("toggling an item that still fits returns the item", async () => {
    await seed();
    const body = await (await toggle(1, "/?show=all")).text();
    expect(body).toContain('id="todo-1"');
  });

  it("adding re-renders the list in the view's order and filter", async () => {
    await seed();
    const sorted = await (await post("Avocado", "/?sort=title")).text();
    expect(idsIn(sorted)).toEqual([2, 4, 1, 3]); // apple, Avocado, Banana, Cherry
    const done = await (await post("Date", "/?show=done")).text();
    expect(idsIn(done)).toEqual([2]); // the new todo is active, so it is out of view
  });

  it("a bulk action re-renders the list in the current view", async () => {
    await seed();
    const res = await app.request("/todos/complete-all", {
      method: "POST",
      headers: htmx("/?show=active"),
    });
    const body = await res.text();
    expect(idsIn(body)).toEqual([]);
    expect(body).toContain("Nothing left to do");
  });

  it("falls back to the default view for a bad HX-Current-URL", async () => {
    await seed();
    const res = await app.request("/todos/1/toggle", {
      method: "PATCH",
      headers: { "HX-Request": "true", "HX-Current-URL": "not a url" },
    });
    expect(await res.text()).toContain('id="todo-1"');
  });

  it("deleting still returns no item, only the stats out-of-band", async () => {
    await seed();
    expect(withoutStats(await (await remove(1, "/?show=active")).text())).toBe("");
  });
});

describe("bulk buttons", () => {
  it("count every todo, not just the ones in view", async () => {
    await seed();
    const page = await pageAt("/?show=done");
    expect(page).toMatch(/<button\s+hx-post="\/todos\/complete-all"[^>]*>/);
    expect(page).not.toMatch(/<button\s+hx-post="\/todos\/complete-all"[^>]*\sdisabled[\s>]/);
  });
});

describe("listTodos (AC-6)", () => {
  it("is still a UseCase<Todo[]>, so execute takes it unchanged", () => {
    expectTypeOf(listTodos(defaultView)).toEqualTypeOf<UseCase<Todo[]>>();
  });
});
