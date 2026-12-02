/**
 * Input parsing. Within one field, Either.do stops at the first failed check (they depend on
 * each other). Across fields, parsePatch uses validateAll so every bad field is reported at once.
 */
import { Either } from "@b-jones-rfd/func-help";
import {
  type AppError,
  type Invalid,
  mergeInvalid,
  validation,
} from "./errors.js";
import { PRIORITIES, type Priority, type TodoPatch } from "./todo.js";
import { validateAll } from "./validate.js";

const check = (ok: boolean, err: Invalid): Either<Invalid, true> =>
  ok ? Either.right<true, Invalid>(true) : Either.left<Invalid, true>(err);

export const parseTitle = (raw: unknown): Either<Invalid, string> =>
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

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True when y-m-d names a real calendar day (so 2026-02-30 and 2026-13-01 are false). */
const isCalendarDate = (y: number, m: number, d: number): boolean => {
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d); // not Date.UTC, which maps years 0–99 to 1900–1999
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
};

/** Missing or empty means no due date. Otherwise a real ISO calendar date, YYYY-MM-DD. */
export const parseDue = (raw: unknown): Either<Invalid, string | null> =>
  Either.do(function* () {
    if (raw === undefined || raw === "") return null;
    const match = typeof raw === "string" ? ISO_DATE.exec(raw) : null;
    yield* check(
      match !== null,
      validation("due", "Use a date like 2026-12-31"),
    );
    const [, y, m, d] = match!.map(Number);
    yield* check(
      isCalendarDate(y, m, d),
      validation("due", "Due date isn't a real date"),
    );
    return raw as string;
  });

const isPriority = (raw: unknown): raw is Priority =>
  PRIORITIES.includes(raw as Priority);

/** Missing or empty means "normal". */
export const parsePriority = (raw: unknown): Either<Invalid, Priority> =>
  raw === undefined || raw === ""
    ? Either.right<Priority, Invalid>("normal")
    : check(
        isPriority(raw),
        validation("priority", "Priority must be low, normal or high"),
      ).map(() => raw as Priority);

/** Parses the add and edit forms, reporting every bad field at once (in form order). */
export const parsePatch = (
  body: Record<string, unknown>,
): Either<AppError, TodoPatch> =>
  validateAll([
    parseTitle(body.title),
    parseDue(body.due),
    parsePriority(body.priority),
  ]).bimap(
    (errors): AppError => mergeInvalid(errors),
    ([title, due, priority]) => ({ title, due, priority }),
  );

/** Plain decimal digits, no sign, no leading zero: rejects "0x10", "1e3", " 5", "+5", "5.0", "007". */
const POSITIVE_INT = /^[1-9][0-9]*$/;

export const parseId = (raw: string): Either<Invalid, number> => {
  const n = Number(raw);
  return check(
    POSITIVE_INT.test(raw) && Number.isSafeInteger(n),
    validation("id", `Bad id: ${raw}`),
  ).map(() => n);
};
