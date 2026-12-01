/**
 * Todo app: Node + Hono + HTMX + node:sqlite, built on @b-jones-rfd/func-help 0.6.4.
 *
 * Composition root, and the only module with side effects at import time.
 * Layers depend inward only: domain ← app ← data / web ← index.ts.
 */
import { serve } from "@hono/node-server";
import { DatabaseSync } from "node:sqlite";
import { makeExecute } from "./app/execute.js";
import { makeRepo } from "./data/repo.js";
import { migrate } from "./data/schema.js";
import { createApp } from "./web/app.js";

const db = new DatabaseSync(process.env.TODO_DB ?? "todos.db"); // tests: new DatabaseSync(':memory:')
migrate(db);

const app = createApp(makeExecute({ repo: makeRepo(db) }));

serve({ fetch: app.fetch, port: 3000 }, (info) =>
  console.log(`http://localhost:${info.port}`),
);
