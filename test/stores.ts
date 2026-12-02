/**
 * Every Repo the use-case tests run against (async-adapter AC-2): the in-memory fake, SQLite
 * in memory, and a JSON file in a fresh temp folder. Each starts with the same seed rows.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Repo } from "../src/app/ports.js";
import { makeJsonRepo } from "../src/data/json-repo.js";
import { migrate } from "../src/data/schema.js";
import { makeSqliteRepo } from "../src/data/sqlite-repo.js";
import type { Todo } from "../src/domain/todo.js";
import { makeFakeRepo } from "./fake-repo.js";

export type StoreUnderTest = {
  readonly repo: Repo;
  /** Frees what the store holds (database, temp folder). Call it in afterEach. */
  close(): void;
};

export type StoreName = "fake" | "sqlite" | "json";

/** An open in-memory SQLite database with the schema, and `seed` inserted as given. */
export const seededSqlite = (seed: readonly Todo[] = []): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const insert = db.prepare(
    "INSERT INTO todos (id, title, done, due, priority) VALUES (?, ?, ?, ?, ?)",
  );
  for (const t of seed) insert.run(t.id, t.title, t.done ? 1 : 0, t.due, t.priority);
  return db;
};

/** A temp folder holding `todos.json` with `seed` in it (or no file, for an empty seed). */
export const seededJsonFile = (seed: readonly Todo[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), "pure-intentions-"));
  const path = join(dir, "todos.json");
  if (seed.length > 0) {
    const nextId = Math.max(...seed.map((t) => t.id)) + 1;
    writeFileSync(path, JSON.stringify({ nextId, todos: seed }));
  }
  return { path, remove: () => rmSync(dir, { recursive: true, force: true }) };
};

export const stores: [StoreName, (seed?: readonly Todo[]) => StoreUnderTest][] = [
  ["fake", (seed) => ({ repo: makeFakeRepo(seed).repo, close: () => undefined })],
  [
    "sqlite",
    (seed) => {
      const db = seededSqlite(seed);
      return { repo: makeSqliteRepo(db), close: () => db.close() };
    },
  ],
  [
    "json",
    (seed) => {
      const file = seededJsonFile(seed);
      return { repo: makeJsonRepo(file.path), close: file.remove };
    },
  ],
];
