# pure-intentions

A small todo app built to try out [@b-jones-rfd/func-help](https://www.npmjs.com/package/@b-jones-rfd/func-help) in a real request/response setting. It uses Node, [Hono](https://hono.dev), [htmx](https://htmx.org) and the built-in `node:sqlite` module, or a JSON file.

> **Experimental example only.** This package exists for experimentation and reference. It is not maintained as a product, and **contributions and issues are not accepted**.

## Running it

Requires **Node.js 22.13 or later** (for `node:sqlite`).

```sh
pnpm install
pnpm dev          # tsx watch, http://localhost:3000
```

Or build and run the compiled output:

```sh
pnpm build
pnpm start
```

`TODO_STORE` picks where todos are stored:

| `TODO_STORE`       | Store                     | File setting                                                         |
| ------------------ | ------------------------- | -------------------------------------------------------------------- |
| `sqlite` (default) | SQLite through `node:sqlite` | `TODO_DB`, default `./todos.db`; `:memory:` for a throwaway database |
| `json`             | One JSON file             | `TODO_JSON`, default `./todos.json`                                  |

## Layout

Imports point inward only: `domain ← app ← data / web ← index.ts`.

```
src/
  domain/   todo.ts, errors.ts, parse.ts,     pure types and parsing, no I/O
            view.ts, stats.ts,
            history.ts                        undo/redo history as pure State
  app/      ports.ts, todos.ts, execute.ts    use cases and the one place effects run
            history.ts                        applying a change; undo/redo as StateT
  data/     sqlite-repo.ts, schema.ts         SQLite adapter implementing Repo
            json-repo.ts                      JSON-file adapter implementing Repo
            gate.ts                           keeps one store's changes from interleaving
  web/      app.ts, http.ts, routes/, views/  Hono routes and htmx fragments
  fp/       either-t.ts, state-t.ts           EitherT and StateT, for any layer to import
  index.ts                                    composition root: store → repo → execute → app → serve
public/
  styles/   base.css, theme-card.css          served at /styles/* (run from the project root)
```

`index.ts` is the only module with side effects at import time. Everything else can be imported and tested on its own, for example with `new DatabaseSync(':memory:')` and Hono's `app.request()`.

## How func-help is used

The app follows _functional core, imperative shell_. Each func-help type does one job:

| Type                  | Job in this app                                                | Where                                     |
| --------------------- | -------------------------------------------------------------- | ----------------------------------------- |
| `Either<AppError, A>` | Carries a success or a typed failure as a value, never a throw | `domain/parse.ts`, `app/todos.ts`, routes |
| `IO<A>`               | Describes a SQLite query without running it                    | `data/sqlite-repo.ts`                     |
| `AsyncIO<A>`          | Describes any store query, sync or async, without running it   | `app/ports.ts`, `data/`, `app/todos.ts`   |
| `Reader<Env, A>`      | Injects the repo into use cases                                | `app/todos.ts`                            |
| `Except<A>`           | Catches a rejected or thrown storage error at the edge         | `app/execute.ts`                          |
| `State<S, A>`         | Moves changes between the undo and redo stacks, with no I/O    | `domain/history.ts`                       |
| `EitherT<L, A>`       | Chains async steps that can each fail with a Left              | `fp/either-t.ts`, routes                  |
| `StateT<N, S, A, E>`  | Pops the history and applies the change as one computation     | `fp/state-t.ts`, `app/history.ts`         |

func-help 1.0 has no `EitherT` or `StateT`, so those two are the app's own, built on its types.

### `Either`: errors as data

All failures share one union, `AppError` (`invalid`, `notFound`, `db`), in `domain/errors.ts`. `invalid` carries a list of `{ field, message }` issues, so one error can report several bad fields. Every operation that can fail returns `Either<AppError, A>`, so routes never need `try`/`catch`.

- **Parsing with `Either.do`.** `parseTitle` is a generator. Each `yield*` runs a check, and the first `Left` stops the block and becomes the result:

  ```ts
  Either.do(function* () {
    yield* check(
      typeof raw === "string",
      validation("title", "Title is required"),
    );
    const title = (raw as string).trim();
    yield* check(title.length > 0, validation("title", "Title is required"));
    yield* check(
      title.length <= 120,
      validation("title", "Keep it under 120 characters"),
    );
    return title;
  });
  ```

  `check` builds the values with `Either.right` and `Either.left`. Both take the Left type first, as `Either<L, R>` does: `Either.right<L, R>` and `Either.left<L, R>`.

- **Every bad field at once with `Either.sequenceAll`.** `Either.do` and `Either.sequence` stop at the first `Left`: right for dependent checks inside one field, wrong for a form of independent fields. `Either.sequenceAll` collects every `Left` instead, and `bimap` turns the result into one `invalid` error or a `TodoPatch` in one step:

  ```ts
  Either.sequenceAll([
    parseTitle(body.title),
    parseDue(body.due),
    parsePriority(body.priority),
  ]).bimap(
    (errors): AppError => mergeInvalid(errors),
    ([title, due, priority]) => ({ title, due, priority }),
  );
  ```

- **Missing rows with `Either.fromNullable`.** The repo's toggle and delete return `Todo | undefined`. The use cases turn `undefined` into `notFound(id)`:

  ```ts
  repo.toggle(id).map((t) => Either.fromNullable(t, () => notFound(id)));
  ```

- **One response with `fold`.** Each route ends by folding both cases into one HTTP response. A route with a single use case awaits `execute` and folds the `Either`; a route that chains steps uses `EitherT`, below.

### `EitherT`: async steps that can fail

`Either#bind` can't wait for a promise, and `AsyncIO#bind` doesn't see the `Either` inside. `EitherT<L, A>` (`fp/either-t.ts`) wraps an `AsyncIO<Either<L, A>>` and sees through both, so a route is one chain in which the first `Left` skips the rest:

```ts
EitherT.fromEither(parsePatch(body))
  .bind((patch) => fromExecute(() => execute.recorded(addTodo(patch))))
  .bind(() => fromExecute(() => execute(pageData(view, now))))
  .fold(
    (err) => c.html(errorView(err), statusFor(err)),
    ({ todos }) => c.html(todoList(todos, view, now)),
  )
  .run();
```

`fromExecute` (`web/http.ts`) takes a function, not a promise, so nothing starts until `run()`.

### `IO` and `AsyncIO`: queries as values

The `Repo` port speaks `AsyncIO`, so one port fits a synchronous store and an asynchronous one. `node:sqlite`'s `DatabaseSync` is synchronous, so the SQLite queries are still written as `IO` with `IO.from`, then lifted with `AsyncIO.fromIO`. The JSON store reads and writes its file through `fs/promises`, with `AsyncIO.from`. Nothing touches storage until `run()` is called:

```ts
list: () => IO.from(() => stmts.list.all().map((r) => toTodo(r as Row))); // the SQLite query
list: () => lift(q.list()); // the port: AsyncIO.fromIO, waiting its turn at the gate
```

Use cases add to that description with `map` and `bind`, wrapping the result in an `Either`. The type of a use case is still a lazy value: `AsyncIO<Either<AppError, A>>`.

`AsyncIO` also lets the full page ask for two things at once. `pageData` starts the list and stats queries together with `AsyncIO.concurrently`, so the page waits for the slower one, not for both in turn. Bulk writes go one after another with `AsyncIO.traverse`.

### `Reader`: dependency injection

Use cases need a `Repo` but must not build one. Each is a `Reader<Env, …>` built with `Reader.asks`, which reads the repo out of an environment that is supplied later:

```ts
type UseCase<A> = Reader<Env, AsyncIO<Either<AppError, A>>>;

const getTodo = (id: number): UseCase<Todo> =>
  Reader.asks(({ repo }: Env) =>
    repo.get(id).map((t) => Either.fromNullable(t, () => notFound(id))),
  );
```

`Repo` is an interface in `app/ports.ts`, so a test can pass in a fake repo instead of SQLite.

`listTodos` also reads the view (filter, sort, search) from its environment. `Reader.local` narrows the environment for one request, so the result is still a plain `UseCase`:

```ts
const listViewed: Reader<Env & { view: ViewOptions }, AsyncIO<Either<AppError, Todo[]>>> =
  Reader.asks(({ repo, view }) => repo.list().map((ts) => Either.right(applyView(ts, view))));

const listTodos = (view: ViewOptions): UseCase<Todo[]> =>
  listViewed.local((env: Env) => ({ ...env, view }));
```

### `Except` and `execute`: where effects run

`makeExecute(env)` in `app/execute.ts` returns the one function that runs anything. It supplies the environment, runs the AsyncIO, and turns a storage error into an `AppError`:

```ts
Either.join(
  (
    await useCase
      .run(env) // AsyncIO<Either<AppError, A>>
      .attempt() // AsyncIO<Except<Either<AppError, A>>>
      .run() // Promise<Except<Either<AppError, A>>>, never rejects
  )
    .toEither() // Either<Error, Either<AppError, A>>
    .mapLeft(dbError), // Either<AppError, Either<AppError, A>>
); // Either<AppError, A>
```

`AsyncIO.attempt()` catches anything the query throws or rejects with, such as a constraint violation or an unreadable file, as a failed `Except`. `toEither().mapLeft(dbError)` converts it into the app's error type, and `Either.join` flattens the two layers of `Either`. Routes get `execute` from the request context, and only ever see `Either<AppError, A>`.

### `State` and `StateT`: undo and redo

Every write is a `Command<A>`: a use case whose Right carries a `Change` (`added`, `removed`, `toggled`, `edited`, or a `batch` for the bulk actions) along with its result. The undo history is two stacks of changes, and every move between them is a pure `State<History, …>` in `domain/history.ts`, tested without any storage:

```ts
export const undo: State<History, Change | undefined> = State.do(function* () {
  const h = yield* State.get<History>();
  const last = h.past.at(-1);
  if (!last) return undefined;
  yield* State.put<History>({ past: h.past.slice(0, -1), future: [...h.future, last] });
  return invert(last);
});
```

Undo has to pop the history *and* write to storage, and the pop must not stick if the write fails. `app/history.ts` combines the two as a `StateT` over `EitherT`. `over` (`fp/state-t.ts`) fixes the wrapped monad and the state type once, so every step and the final `run` are typed with no casts:

```ts
const H = over<History, AppError>(EitherT);

H.do(function* () {
  const change = yield* H.fromState(move); // the pure State
  if (!change) return undefined;
  yield* H.lift(EitherT.from(apply(change).run(env))); // a Left ends it here: no new history
  return change;
});
```

The move can come before the write because a failed write ends the chain, and then no new history comes out. Over plain `AsyncIO` a `Left` would only be a value, and the new history would have to be `put` after checking it.

The history itself lives in one mutable cell that only `execute` holds. Each way of running a `State` has one caller there: `execute.recorded(command)` runs the write and then `record(change).exec(history)` (only the new state is wanted), `execute.travel(step)` runs the StateT with `run` (both the value and the new state), and `execute.history(available)` reads the buttons' state with `eval` (only the value). Writes and undo/redo take turns, so two quick Ctrl+Z presses undo two changes, not one twice. The history is in memory: it is lost on restart, and keeps the latest 50 changes.

## License

MIT
