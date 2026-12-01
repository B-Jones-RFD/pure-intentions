/** Use cases: Reader<Env, IO<Either<AppError, A>>>. The repo is injected; nothing runs until asked. */
import { Either, Reader } from "@b-jones-rfd/func-help";
import { type AppError, notFound } from "../domain/errors.js";
import type { Todo } from "../domain/todo.js";
import type { Env, UseCase } from "./ports.js";

export const listTodos: UseCase<Todo[]> = Reader.asks(({ repo }: Env) =>
  repo.list().map((todos) => Either.right<Todo[], AppError>(todos)),
);

export const addTodo = (title: string): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.insert(title).map((todo) => Either.right<Todo, AppError>(todo)),
  );

export const toggleTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.toggle(id).map((t) => Either.fromNullable(t, () => notFound(id))),
  );

export const removeTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.remove(id).map((t) => Either.fromNullable(t, () => notFound(id))),
  );
