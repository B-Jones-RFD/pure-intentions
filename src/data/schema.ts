import type { DatabaseSync } from "node:sqlite";

/** The original table. Columns added later are applied below, so new and old files end up the same. */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS todos (
    id    INTEGER PRIMARY KEY,
    title TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
    done  INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
  )`;

/** edit-todos: each column is added only when PRAGMA table_info shows it missing. */
const ADDED_COLUMNS: [name: string, ddl: string][] = [
  ["due", "ALTER TABLE todos ADD COLUMN due TEXT"],
  [
    "priority",
    "ALTER TABLE todos ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high'))",
  ],
];

export const migrate = (db: DatabaseSync): void => {
  db.exec(SCHEMA);
  const have = new Set(
    db
      .prepare("SELECT name FROM pragma_table_info('todos')")
      .all()
      .map((r) => String(r.name)),
  );
  for (const [name, ddl] of ADDED_COLUMNS) if (!have.has(name)) db.exec(ddl);
};
