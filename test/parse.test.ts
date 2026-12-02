import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseId, parseTitle } from "../src/domain/parse.js";
import { expectLeft, expectRight } from "./either.js";

/** AC-2: every property runs at least 100 cases. */
const runs = { numRuns: 100 };

const whitespace = fc.string({
  unit: fc.constantFrom(" ", "\t", "\n", "\r", " "),
  maxLength: 5,
});
/** 1–120 characters with no surrounding whitespace. */
const cleanTitle = fc
  .string({ minLength: 1, maxLength: 120 })
  .filter((s) => s.length > 0 && s.trim() === s);

describe("parseTitle", () => {
  it("gives Right(trimmed) for any string whose trimmed length is 1–120", () => {
    fc.assert(
      fc.property(whitespace, cleanTitle, whitespace, (pre, title, post) => {
        expect(expectRight(parseTitle(pre + title + post))).toBe(title);
      }),
      runs,
    );
  });

  it("gives Left validation/title for blank strings", () => {
    fc.assert(
      fc.property(whitespace, (blank) => {
        expect(expectLeft(parseTitle(blank))).toEqual({
          kind: "validation",
          field: "title",
          message: "Title is required",
        });
      }),
      runs,
    );
  });

  it("gives Left validation/title for strings over 120 characters after trimming", () => {
    const long = fc
      .string({ minLength: 121, maxLength: 400 })
      .filter((s) => s.trim().length > 120);
    fc.assert(
      fc.property(long, (s) => {
        expect(expectLeft(parseTitle(s))).toEqual({
          kind: "validation",
          field: "title",
          message: "Keep it under 120 characters",
        });
      }),
      runs,
    );
  });

  it("gives Left validation/title for any non-string", () => {
    const nonString = fc.anything().filter((x) => typeof x !== "string");
    fc.assert(
      fc.property(nonString, (raw) => {
        const err = expectLeft(parseTitle(raw));
        expect(err).toMatchObject({ kind: "validation", field: "title" });
      }),
      runs,
    );
  });

  it("is Right exactly when the trimmed length is 1–120, for any string", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 200 }), (s) => {
        const len = s.trim().length;
        expect(parseTitle(s).isRight()).toBe(len >= 1 && len <= 120);
      }),
      runs,
    );
  });
});

/** A positive integer string: plain decimal digits, no leading zero, within the safe range. */
const isPositiveIntString = (s: string) =>
  /^[1-9][0-9]*$/.test(s) && Number.isSafeInteger(Number(s));

describe("parseId", () => {
  it("gives Right(n) for String(n) of any positive safe integer", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }), (n) => {
        expect(expectRight(parseId(String(n)))).toBe(n);
      }),
      runs,
    );
  });

  it("is Right exactly when the input is a positive integer string", () => {
    const candidates = fc.oneof(
      fc.string(),
      fc.integer().map(String),
      fc.double().map(String),
      fc.stringMatching(/^[+-]?0*[0-9]{1,20}(\.0)?$/),
    );
    fc.assert(
      fc.property(candidates, (s) => {
        const result = parseId(s);
        expect(result.isRight()).toBe(isPositiveIntString(s));
        if (result.isLeft()) {
          expect(expectLeft(result)).toMatchObject({
            kind: "validation",
            field: "id",
          });
        }
      }),
      runs,
    );
  });

  it.each([
    "",
    "0",
    "-1",
    "007",
    "0x10",
    "0b11",
    "1e3",
    " 5",
    "5 ",
    "+5",
    "5.0",
    "1.5",
    "abc",
    "Infinity",
    "9007199254740993",
  ])("rejects %j", (raw) => {
    expect(parseId(raw).isLeft()).toBe(true);
  });
});
