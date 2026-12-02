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
            validate.ts, view.ts, stats.ts
  app/      ports.ts, todos.ts, execute.ts    use cases and the one place effects run
  data/     sqlite-repo.ts, schema.ts         SQLite adapter implementing Repo
            json-repo.ts                      JSON-file adapter implementing Repo
            gate.ts                           keeps one store's changes from interleaving
  web/      app.ts, http.ts, routes/, views/  Hono routes and htmx fragments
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

  `check` builds the values with `Either.right` and `Either.left`. Note the order of the type arguments: `Either.right<R, L>` takes the right type first, and `Either.left<L, R>` takes the left type first.

- **Every bad field at once with `validateAll`.** `Either.do` and `Either.sequence` stop at the first `Left`: right for dependent checks inside one field, wrong for a form of independent fields. `validateAll` in `domain/validate.ts` is `Either.sequence` that collects every `Left` instead, and `bimap` turns the result into one `invalid` error or a `TodoPatch` in one step:

  ```ts
  validateAll([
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

- **Combining steps with `bind`, `mapLeft` and `fold`.** Each route parses, runs a use case, logs database errors, then folds both cases into one HTTP response:

  ```ts
  parsePatch(body)
    .bind((patch) => execute(addTodo(patch)))
    .mapLeft(logIfDb)
    .fold(
      (err) => c.html(errorView(err), statusFor(err)),
      (todo) => c.html(item(todo)),
    );
  ```

  The toggle and delete routes use `Either.do` instead, so the parsed id and the use case read as two sequential lines.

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
(
  await useCase
    .run(env) // AsyncIO<Either<AppError, A>>
    .attempt() // AsyncIO<Except<Either<AppError, A>>>
    .run() // Promise<Except<Either<AppError, A>>>, never rejects
)
  .toEither() // Either<Error, Either<AppError, A>>
  .mapLeft(dbError) // Either<AppError, Either<AppError, A>>
  .bind((inner) => inner); // Either<AppError, A>
```

`AsyncIO.attempt()` catches anything the query throws or rejects with, such as a constraint violation or an unreadable file, as a failed `Except`. `toEither().mapLeft(dbError)` converts it into the app's error type, and `bind` flattens the two layers of `Either`. Routes get `execute` from the request context, await it, and only ever see `Either<AppError, A>`. A route that chains a second step after `execute` uses `bindAsync` (`web/http.ts`), because `Either#bind` can't wait for a promise.

## License

MIT
