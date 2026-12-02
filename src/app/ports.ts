/**
 * What the use cases need from the outside world. Adapters (data/) implement these;
 * use cases never import an adapter.
 */
import type { Either, IO, Reader } from "@b-jones-rfd/func-help";
import type { AppError } from "../domain/errors.js";
import type { Todo, TodoPatch } from "../domain/todo.js";

/** Each query is a lazy IO; nothing touches storage until it is run. */
export interface Repo {
  list(): IO<Todo[]>;
  get(id: number): IO<Todo | undefined>;
  insert(patch: TodoPatch): IO<Todo>;
  /** Sets the editable fields; `done` is left as it is. */
  update(id: number, patch: TodoPatch): IO<Todo | undefined>;
  toggle(id: number): IO<Todo | undefined>;
  remove(id: number): IO<Todo | undefined>;
  /** Runs `work` in one transaction. Rolls back and rethrows if it throws. */
  transaction<A>(work: IO<A>): IO<A>;
}

export type Env = { repo: Repo };

export type UseCase<A> = Reader<Env, IO<Either<AppError, A>>>;
