/**
 * What the use cases need from the outside world. Adapters (data/) implement these;
 * use cases never import an adapter.
 */
import type { AsyncIO, Either, Reader } from "@b-jones-rfd/func-help";
import type { AppError } from "../domain/errors.js";
import type { Change } from "../domain/history.js";
import type { Stats } from "../domain/stats.js";
import type { Todo, TodoPatch } from "../domain/todo.js";

/**
 * Each query is a lazy AsyncIO; nothing touches storage until it is run. A synchronous store
 * (SQLite) lifts its IO with AsyncIO.fromIO; an async one (the JSON file) uses AsyncIO.from.
 */
export interface Repo {
  list(): AsyncIO<Todo[]>;
  get(id: number): AsyncIO<Todo | undefined>;
  insert(patch: TodoPatch): AsyncIO<Todo>;
  /** Sets the editable fields; `done` is left as it is. */
  update(id: number, patch: TodoPatch): AsyncIO<Todo | undefined>;
  toggle(id: number): AsyncIO<Todo | undefined>;
  remove(id: number): AsyncIO<Todo | undefined>;
  /**
   * Puts back a todo exactly as given, id and `done` included: how undo brings back a deleted
   * one. Rejects if a todo with that id already exists.
   */
  restore(todo: Todo): AsyncIO<Todo>;
  /**
   * Runs `work` in one transaction: every change in it is kept, or none is. Rejects with
   * `work`'s error after rolling back. No other request's change lands in the middle.
   */
  transaction<A>(work: AsyncIO<A>): AsyncIO<A>;
  /** Counts for the stats panel. `today` (YYYY-MM-DD) decides what is overdue. */
  stats(today: string): AsyncIO<Stats>;
}

/** Where use cases send log lines. `fields` carry context such as the request id. */
export interface Logger {
  info(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/** What every request shares. Built once, in index.ts. */
export type BaseEnv = { repo: Repo; log: Logger };

/** What a use case reads: the shared env plus the id of the request it runs for. */
export type Env = BaseEnv & { requestId: string };

export type UseCase<A> = Reader<Env, AsyncIO<Either<AppError, A>>>;

/** A write's result together with the Change it made, for execute to record. */
export type Recorded<A> = { value: A; change: Change };

/** A write use case. Run it with `execute.recorded`, which records its Change on success. */
export type Command<A> = UseCase<Recorded<A>>;
