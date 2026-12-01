import type { DatabaseSync } from "node:sqlite";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS todos (
    id    INTEGER PRIMARY KEY,
    title TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
    done  INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
  )`;

export const migrate = (db: DatabaseSync): void => {
  db.exec(SCHEMA);
};
