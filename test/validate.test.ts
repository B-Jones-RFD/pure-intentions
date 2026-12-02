/** AC-6: validateAll collects every Left in field order; Either.sequence stops at the first. */
import { Either } from "@b-jones-rfd/func-help";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateAll } from "../src/domain/validate.js";
import { expectLeft, expectRight } from "./either.js";

const runs = { numRuns: 100 };

/** A field result, plus what it should contribute: a Left's string or a Right's number. */
const field = fc.oneof(
  fc.string().map((l) => ({ ok: false as const, value: l })),
  fc.integer().map((r) => ({ ok: true as const, value: r })),
);
const toEither = (f: { ok: boolean; value: string | number }): Either<string, number> =>
  f.ok
    ? Either.right<number, string>(f.value as number)
    : Either.left<string, number>(f.value as string);

describe("validateAll", () => {
  it("is Left(every Left, in order) if any field is Left, else Right(every value, in order)", () => {
    fc.assert(
      fc.property(fc.array(field, { maxLength: 8 }), (fields) => {
        const result = validateAll(fields.map(toEither));
        const lefts = fields.filter((f) => !f.ok).map((f) => f.value);
        expect(result.isRight()).toBe(lefts.length === 0);
        if (lefts.length > 0) expect(expectLeft(result)).toEqual(lefts);
        else expect(expectRight(result)).toEqual(fields.map((f) => f.value));
      }),
      runs,
    );
  });

  it("keeps a tuple's types and order", () => {
    const result = validateAll([
      Either.right<string, string>("a"),
      Either.right<number, string>(1),
      Either.right<boolean, string>(true),
    ]);
    const [s, n, b] = expectRight(result);
    expect([s.toUpperCase(), n + 1, !b]).toEqual(["A", 2, false]);
  });

  it("gives Right([]) for no fields", () => {
    expect(expectRight(validateAll([]))).toEqual([]);
  });

  it("collects where Either.sequence stops at the first Left", () => {
    const fields = [
      Either.left<string, number>("first"),
      Either.right<number, string>(2),
      Either.left<string, number>("second"),
    ] as const;
    expect(expectLeft(Either.sequence(fields))).toBe("first");
    expect(expectLeft(validateAll(fields))).toEqual(["first", "second"]);
  });
});
