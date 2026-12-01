/** Input parsing: Either, first failure wins. */
import { Either } from "@b-jones-rfd/func-help";
import { type AppError, validation } from "./errors.js";

const check = (ok: boolean, err: AppError): Either<AppError, true> =>
  ok ? Either.right<true, AppError>(true) : Either.left<AppError, true>(err);

export const parseTitle = (raw: unknown): Either<AppError, string> =>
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

export const parseId = (raw: string): Either<AppError, number> => {
  const n = Number(raw);
  return check(
    Number.isInteger(n) && n > 0,
    validation("id", `Bad id: ${raw}`),
  ).map(() => n);
};
