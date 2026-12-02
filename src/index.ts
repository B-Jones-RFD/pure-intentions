/**
 * Todo app: Node + Hono + HTMX + node:sqlite (or a JSON file), built on @b-jones-rfd/func-help 0.6.4.
 *
 * Composition root, and the only module with side effects at import time.
 * Layers depend inward only: domain ← app ← data / web ← index.ts.
 */
import { serve } from "@hono/node-server";
import { DatabaseSync } from "node:sqlite";
import { makeExecute } from "./app/execute.js";
import type { Logger, Repo } from "./app/ports.js";
import { makeJsonRepo } from "./data/json-repo.js";
import { migrate } from "./data/schema.js";
import { makeSqliteRepo } from "./data/sqlite-repo.js";
import { createApp } from "./web/app.js";

/**
 * TODO_STORE picks the adapter: sqlite (the default; file from TODO_DB) or json (file from
 * TODO_JSON). Any other value stops the server before it starts.
 */
const makeStore = (store = "sqlite"): Repo => {
  switch (store) {
    case "sqlite": {
      const db = new DatabaseSync(process.env.TODO_DB ?? "todos.db"); // tests: ':memory:'
      migrate(db);
      return makeSqliteRepo(db);
    }
    case "json":
      return makeJsonRepo(process.env.TODO_JSON ?? "todos.json");
    default:
      throw new Error(`TODO_STORE must be sqlite or json, not ${JSON.stringify(store)}`);
  }
};

/** Writes to the console. The only logger outside the tests. */
const consoleLogger: Logger = {
  info: (msg, fields = {}) => console.log(msg, fields),
  error: (msg, fields = {}) => console.error(msg, fields),
};

const app = createApp(makeExecute({ repo: makeStore(process.env.TODO_STORE), log: consoleLogger }));

serve({ fetch: app.fetch, port: 3000 }, (info) =>
  console.log(`http://localhost:${info.port}`),
);
