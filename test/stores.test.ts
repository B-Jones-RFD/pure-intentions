/**
 * async-adapter: the two stores behind one port.
 * AC-1 same app on both, AC-3 list and stats together, AC-5 no lost writes, AC-6 rejections.
 */
import { AsyncIO } from "@b-jones-rfd/func-help";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import type { Repo } from "../src/app/ports.js";
import { addTodo, clearCompleted, completeAll, listTodos, toggleTodo } from "../src/app/todos.js";
import { makeJsonRepo } from "../src/data/json-repo.js";
import { makeSqliteRepo } from "../src/data/sqlite-repo.js";
import { defaultView } from "../src/domain/view.js";
import { createApp } from "../src/web/app.js";
import { expectLeft, expectRight } from "./either.js";
import { makeFakeRepo, makePatch, makeTodo } from "./fake-repo.js";
import { makeCollectingLogger, TEST_REQUEST_ID } from "./logger.js";
import { seededJsonFile, seededSqlite } from "./stores.js";

const TODAY = "2026-12-02";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

const jsonFile = () => {
  const file = seededJsonFile();
  cleanups.push(file.remove);
  return file.path;
};

const executeOn = (repo: Repo) =>
  makeExecute({ repo, log: makeCollectingLogger().log })(TEST_REQUEST_ID);

describe("the same app on sqlite and json (AC-1)", () => {
  const appOn = (repo: Repo) =>
    createApp(
      makeExecute({ repo, log: makeCollectingLogger().log }),
      () => TODAY,
      () => "fixed-request-id",
    );

  const htmx = (path = "/") => ({
    "HX-Request": "true",
    "HX-Current-URL": `http://localhost${path}`,
  });

  type Step = { method?: string; form?: Record<string, string>; headers?: Record<string, string> };

  /** Every feature, in an order that leaves something for each step to act on. */
  const script: [string, Step?][] = [
    ["/"],
    ["/todos", { method: "POST", form: { title: "Pay rent", due: "2026-12-01", priority: "high" } }],
    ["/todos", { method: "POST", form: { title: "Buy milk" } }],
    ["/todos", { method: "POST", form: { title: "Call mum", due: "2026-12-20", priority: "low" } }],
    ["/todos", { method: "POST", form: { title: "", due: "2026-02-30" } }],
    ["/todos/2/toggle", { method: "PATCH", headers: htmx("/?show=active") }],
    ["/todos/1/edit"],
    ["/todos/1", { method: "PUT", form: { title: "Pay rent now", due: "2026-11-30", priority: "normal" } }],
    ["/todos/1", { method: "PUT", form: { title: "" } }],
    ["/todos/1"],
    ["/?show=active&sort=title&q=a", { headers: htmx() }],
    ["/?show=done"],
    ["/toolbar/bulk"],
    ["/todos/complete-all", { method: "POST", headers: htmx("/?sort=due") }],
    ["/todos/3", { method: "DELETE" }],
    ["/todos/clear-completed", { method: "POST", headers: htmx() }],
    ["/todos/99/toggle", { method: "PATCH" }],
    ["/todos/abc", { method: "DELETE" }],
    ["/"],
  ];

  const runScript = async (repo: Repo) => {
    const app = appOn(repo);
    const out = [];
    for (const [path, { method = "GET", form, headers } = {}] of script) {
      // A fresh body per run: a request body can be read once only.
      const body = form && new URLSearchParams(form);
      const res = await app.request(path, { method, headers, body });
      out.push({
        request: `${method} ${path}`,
        status: res.status,
        trigger: res.headers.get("HX-Trigger"),
        body: await res.text(),
      });
    }
    return out;
  };

  it("gives the same status, headers and HTML for every request", async () => {
    const db = seededSqlite();
    cleanups.push(() => db.close());
    const sqlite = await runScript(makeSqliteRepo(db));
    const json = await runScript(makeJsonRepo(jsonFile()));
    expect(json).toEqual(sqlite);
    // The script did reach every feature, rather than failing early on both.
    expect(sqlite.map((r) => r.status)).toEqual([
      200, 200, 200, 200, 422, 200, 200, 200, 422, 200, 200, 200, 200, 200, 200, 200, 404, 422, 200,
    ]);
  });
});

describe("GET / runs the list and stats queries together (AC-3)", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** The fake, with `list` and `stats` slowed down, recording when each starts and ends. */
  const slowRepo = (events: string[]): Repo => {
    const { repo } = makeFakeRepo([makeTodo({ id: 1, title: "Slow", done: false })]);
    const slow =
      <A>(name: string, ms: number, inner: () => AsyncIO<A>) =>
      () =>
        AsyncIO.from(async () => {
          events.push(`${name}:start`);
          await sleep(ms);
          const value = await inner().run();
          events.push(`${name}:end`);
          return value;
        });
    return {
      ...repo,
      list: slow("list", 100, () => repo.list()),
      stats: (today) => slow("stats", 150, () => repo.stats(today))(),
    };
  };

  it("starts both before either ends, so the page takes about as long as the slower one", async () => {
    const events: string[] = [];
    const app = createApp(
      makeExecute({ repo: slowRepo(events), log: makeCollectingLogger().log }),
      () => TODAY,
    );

    const started = performance.now();
    const res = await app.request("/");
    const elapsed = performance.now() - started;

    expect(res.status).toBe(200);
    expect(events.slice(0, 2).sort()).toEqual(["list:start", "stats:start"]);
    expect(elapsed).toBeGreaterThanOrEqual(145); // the slower one (150 ms), with timer slack
    expect(elapsed).toBeLessThan(230); // well under the sum (250 ms)
  });
});

describe("the JSON store", () => {
  it("is empty when the file doesn't exist, and the first write creates it", async () => {
    const path = jsonFile();
    const execute = executeOn(makeJsonRepo(path));
    expect(expectRight(await execute(listTodos(defaultView)))).toEqual([]);
    await execute.recorded(addTodo(makePatch("First")));
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      nextId: 2,
      todos: [{ id: 1, title: "First", done: false, due: null, priority: "normal" }],
    });
  });

  it("leaves no temp file behind", async () => {
    const path = jsonFile();
    await executeOn(makeJsonRepo(path)).recorded(addTodo(makePatch("x")));
    expect(readdirSync(join(path, ".."))).toEqual(["todos.json"]);
  });

  it("doesn't reuse a removed todo's id", async () => {
    const execute = executeOn(makeJsonRepo(jsonFile()));
    await execute.recorded(addTodo(makePatch("a")));
    await execute.recorded(addTodo(makePatch("b")));
    await execute.recorded(toggleTodo(2));
    await execute.recorded(clearCompleted);
    expect(expectRight(await execute.recorded(addTodo(makePatch("c")))).id).toBe(3);
  });

  describe("keeps both of two quick writes (AC-5)", () => {
    it("two adds at once", async () => {
      const execute = executeOn(makeJsonRepo(jsonFile()));
      await Promise.all([execute.recorded(addTodo(makePatch("a"))), execute.recorded(addTodo(makePatch("b")))]);
      const titles = expectRight(await execute(listTodos(defaultView))).map((t) => t.title);
      expect(titles.sort()).toEqual(["a", "b"]);
    });

    it("twenty adds at once, each with its own id", async () => {
      const execute = executeOn(makeJsonRepo(jsonFile()));
      const added = await Promise.all(
        Array.from({ length: 20 }, (_, i) => execute.recorded(addTodo(makePatch(`t${i}`)))),
      );
      const ids = added.map((r) => expectRight(r).id);
      expect(new Set(ids).size).toBe(20);
      expect(expectRight(await execute(listTodos(defaultView)))).toHaveLength(20);
    });

    it("a bulk action and an add at once", async () => {
      const execute = executeOn(makeJsonRepo(jsonFile()));
      await execute.recorded(addTodo(makePatch("a")));
      await execute.recorded(addTodo(makePatch("b")));
      const [completed, added] = await Promise.all([
        execute.recorded(completeAll),
        execute.recorded(addTodo(makePatch("c"))),
      ]);
      expect(expectRight(completed).map((t) => t.title)).toEqual(["a", "b"]);
      expect(expectRight(added).title).toBe("c");
      const all = expectRight(await execute(listTodos(defaultView)));
      expect(all.map((t) => [t.title, t.done])).toEqual([
        ["c", false],
        ["b", true],
        ["a", true],
      ]);
    });
  });

  describe("turns a rejection into a db AppError, not a crash (AC-6)", () => {
    it("for a file that isn't JSON", async () => {
      const path = jsonFile();
      writeFileSync(path, "not json");
      const err = expectLeft(await executeOn(makeJsonRepo(path))(listTodos(defaultView)));
      expect(err.kind).toBe("db");
      if (err.kind === "db") expect(err.error).toBeInstanceOf(SyntaxError);
    });

    it("for JSON that isn't a todo store", async () => {
      const path = jsonFile();
      writeFileSync(path, "[]");
      const err = expectLeft(await executeOn(makeJsonRepo(path)).recorded(addTodo(makePatch("x"))));
      expect(err.kind).toBe("db");
      if (err.kind === "db") expect(err.error.message).toBe(`${path} is not a todo store`);
    });

    it("for a write that fails, and the next write still runs", async () => {
      const execute = executeOn(makeJsonRepo(join(jsonFile(), "..", "missing", "todos.json")));
      expect(expectLeft(await execute.recorded(addTodo(makePatch("x")))).kind).toBe("db");
      expect(expectLeft(await execute.recorded(addTodo(makePatch("y")))).kind).toBe("db"); // not stuck
    });
  });

  it("writes nothing when a transaction's work fails, and a later one still runs", async () => {
    const path = jsonFile();
    const repo = makeJsonRepo(path);
    const execute = executeOn(repo);
    await execute.recorded(addTodo(makePatch("kept")));
    const before = readFileSync(path, "utf8");

    const failing = repo.transaction(
      repo
        .insert(makePatch("lost"))
        .bind(() => AsyncIO.from((): Promise<never> => Promise.reject(new Error("boom")))),
    );
    await expect(failing.run()).rejects.toThrow("boom");
    expect(readFileSync(path, "utf8")).toBe(before);

    expect(expectRight(await execute.recorded(completeAll)).map((t) => t.title)).toEqual(["kept"]);
  });
});

describe("the SQLite store", () => {
  it("runs a transaction and other writes at once without mixing them", async () => {
    const db = seededSqlite([makeTodo({ id: 1, title: "a", done: false })]);
    cleanups.push(() => db.close());
    const execute = executeOn(makeSqliteRepo(db));

    const results = await Promise.all([
      execute.recorded(completeAll),
      execute.recorded(addTodo(makePatch("b"))),
      execute.recorded(clearCompleted),
      execute.recorded(addTodo(makePatch("c"))),
    ]);
    expect(results.map((r) => r.isRight())).toEqual([true, true, true, true]);
    // Run in the order they were started: a done and cleared, then b and c added.
    const titles = expectRight(await execute(listTodos(defaultView))).map((t) => t.title);
    expect(titles).toEqual(["c", "b"]);
  });
});
