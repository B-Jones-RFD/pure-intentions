/** request-logging: request ids, use-case log lines and db error lines, checked with a collecting logger. */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeExecute } from "../src/app/execute.js";
import { addTodo, getTodo, removeTodo, toggleTodo } from "../src/app/todos.js";
import { makeSqliteRepo } from "../src/data/sqlite-repo.js";
import { migrate } from "../src/data/schema.js";
import { parsePatch } from "../src/domain/parse.js";
import { EitherT } from "../src/fp/either-t.js";
import { createApp } from "../src/web/app.js";
import { fromExecute } from "../src/web/http.js";
import { expectLeft, expectRight } from "./either.js";
import { makeFakeRepo, makePatch, makeTodo } from "./fake-repo.js";
import { type CollectingLogger, makeCollectingLogger, testEnv } from "./logger.js";

const fakeSetup = (requestId = "req-1") => {
  const fake = makeFakeRepo([makeTodo({ id: 1, title: "Seed", done: false })]);
  const logger = makeCollectingLogger();
  const executeFor = makeExecute({ repo: fake.repo, log: logger.log });
  return { fake, lines: logger.lines, executeFor, execute: executeFor(requestId) };
};

describe("use-case log lines (AC-2)", () => {
  it.each([
    ["addTodo", "todo.added", addTodo(makePatch("New")), 2],
    ["toggleTodo", "todo.toggled", toggleTodo(1), 1],
    ["removeTodo", "todo.removed", removeTodo(1), 1],
  ] as const)("%s logs one info line with the request id and todo id", async (_, msg, useCase, id) => {
    const { execute, lines } = fakeSetup();
    expectRight(await execute.recorded(useCase));
    expect(lines).toEqual([{ level: "info", msg, fields: { requestId: "req-1", id } }]);
  });

  it("logs nothing when the todo isn't found", async () => {
    const { execute, lines } = fakeSetup();
    expectLeft(await execute.recorded(toggleTodo(99)));
    expectLeft(await execute.recorded(removeTodo(99)));
    expect(lines).toEqual([]);
  });

  it("logs nothing for a read", async () => {
    const { execute, lines } = fakeSetup();
    expectRight(await execute(getTodo(1)));
    expect(lines).toEqual([]);
  });

  it("each request's execute adds its own id (Reader.local)", async () => {
    const { executeFor, lines } = fakeSetup();
    await executeFor("req-a").recorded(addTodo(makePatch("a")));
    await executeFor("req-b").recorded(addTodo(makePatch("b")));
    expect(lines.map((l) => l.fields.requestId)).toEqual(["req-a", "req-b"]);
  });
});

describe("db error log lines (AC-3, execute)", () => {
  it("logs one error line with the request id and the thrown Error", async () => {
    const { fake, execute, lines } = fakeSetup();
    const boom = new Error("boom");
    fake.failNext(boom);
    expect(expectLeft(await execute.recorded(addTodo(makePatch("x"))))).toEqual({ kind: "db", error: boom });
    expect(lines).toEqual([
      { level: "error", msg: "db.error", fields: { requestId: "req-1", error: boom } },
    ]);
  });
});

describe("nothing logs unless the AsyncIO runs (AC-5)", () => {
  it("a use case that fails validation logs nothing, because the AsyncIO never ran", async () => {
    const { fake, execute, lines } = fakeSetup();
    const result = await EitherT.fromEither(parsePatch({ title: "   " }))
      .bind((patch) => fromExecute(() => execute.recorded(addTodo(patch))))
      .run()
      .run();
    expect(expectLeft(result).kind).toBe("invalid");
    expect(fake.effects).toBe(0);
    expect(lines).toEqual([]);
  });

  it("supplying the env builds the AsyncIO but logs nothing until it is run", async () => {
    const fake = makeFakeRepo();
    const { log, lines } = makeCollectingLogger();
    const io = addTodo(makePatch("Lazy")).run(testEnv(fake.repo, log));
    expect(lines).toEqual([]);
    await io.run();
    expect(lines).toHaveLength(1);
  });
});

describe("the web edge", () => {
  let db: DatabaseSync;
  let logger: CollectingLogger;
  let ids: string[];
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    migrate(db);
    logger = makeCollectingLogger();
    let n = 0;
    ids = [];
    app = createApp(
      makeExecute({ repo: makeSqliteRepo(db), log: logger.log }),
      () => "2026-12-02",
      () => {
        const id = `0123abcd-req-${++n}`;
        ids.push(id);
        return id;
      },
    );
  });

  afterEach(() => {
    db.close();
  });

  const post = (title: string) =>
    app.request("/todos", { method: "POST", body: new URLSearchParams({ title }) });

  it("sets X-Request-Id on every response, and the footer shows its first 8 characters (AC-1)", async () => {
    const page = await app.request("/");
    expect(page.headers.get("X-Request-Id")).toBe("0123abcd-req-1");
    expect(await page.text()).toContain('<footer class="app-footer">request 0123abcd</footer>');

    const responses = [
      await post("a"),
      await app.request("/todos/1/toggle", { method: "PATCH" }),
      await app.request("/todos/abc", { method: "DELETE" }), // 422
      await app.request("/styles/base.css"),
    ];
    expect(responses.map((r) => r.headers.get("X-Request-Id"))).toEqual(ids.slice(1));
  });

  it("makes a new UUID per request by default (AC-1)", async () => {
    const real = createApp(
      makeExecute({ repo: makeSqliteRepo(db), log: logger.log }),
      () => "2026-12-02",
    );
    const [a, b] = [await real.request("/"), await real.request("/")];
    const id = a.headers.get("X-Request-Id") ?? "";
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(b.headers.get("X-Request-Id")).not.toBe(id);
    expect(await a.text()).toContain(`request ${id.slice(0, 8)}</footer>`);
  });

  it("logs add, toggle and remove with the id of the request that did them (AC-2)", async () => {
    await post("a"); // request 1
    await app.request("/todos/1/toggle", { method: "PATCH" }); // request 2
    await app.request("/todos/1", { method: "DELETE" }); // request 3
    expect(logger.lines).toEqual([
      { level: "info", msg: "todo.added", fields: { requestId: ids[0], id: 1 } },
      { level: "info", msg: "todo.toggled", fields: { requestId: ids[1], id: 1 } },
      { level: "info", msg: "todo.removed", fields: { requestId: ids[2], id: 1 } },
    ]);
  });

  it("logs one error line for a db failure, and the browser gets only the generic message (AC-3)", async () => {
    db.exec("DROP TABLE todos");
    const res = await post("a");
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain("Something went wrong saving that. Try again.");
    expect(body).not.toContain("no such table");

    expect(logger.lines).toHaveLength(1);
    const [line] = logger.lines;
    expect(line).toMatchObject({ level: "error", msg: "db.error", fields: { requestId: ids[0] } });
    expect(line?.fields.error).toBeInstanceOf(Error);
  });

  it("logs nothing for a request that fails validation (AC-5)", async () => {
    expect((await post("   ")).status).toBe(422);
    expect(logger.lines).toEqual([]);
  });
});

describe("routes don't log (AC-4)", () => {
  it("has no console or logIfDb in the routes or web helpers", () => {
    for (const file of ["src/web/routes/todos.ts", "src/web/http.ts"]) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/console\.|logIfDb/);
    }
  });
});
