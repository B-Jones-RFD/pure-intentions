import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  parseDue,
  parseId,
  parsePatch,
  parsePriority,
  parseTitle,
} from "../src/domain/parse.js";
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

  it("gives Left invalid/title for blank strings", () => {
    fc.assert(
      fc.property(whitespace, (blank) => {
        expect(expectLeft(parseTitle(blank))).toEqual({
          kind: "invalid",
          issues: [{ field: "title", message: "Title is required" }],
        });
      }),
      runs,
    );
  });

  it("gives Left invalid/title for strings over 120 characters after trimming", () => {
    const long = fc
      .string({ minLength: 121, maxLength: 400 })
      .filter((s) => s.trim().length > 120);
    fc.assert(
      fc.property(long, (s) => {
        expect(expectLeft(parseTitle(s))).toEqual({
          kind: "invalid",
          issues: [{ field: "title", message: "Keep it under 120 characters" }],
        });
      }),
      runs,
    );
  });

  it("gives Left invalid/title for any non-string", () => {
    const nonString = fc.anything().filter((x) => typeof x !== "string");
    fc.assert(
      fc.property(nonString, (raw) => {
        const err = expectLeft(parseTitle(raw));
        expect(err).toMatchObject({ kind: "invalid", issues: [{ field: "title" }] });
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
            kind: "invalid",
            issues: [{ field: "id" }],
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

/** An ISO date string for a real day, built from a Date so it's always valid. */
const realDate = fc
  .date({ min: new Date("0001-01-01T00:00:00Z"), max: new Date("9999-12-31T00:00:00Z"), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));

describe("parseDue", () => {
  it("gives Right(null) for a missing or empty value", () => {
    expect(expectRight(parseDue(undefined))).toBeNull();
    expect(expectRight(parseDue(""))).toBeNull();
  });

  it("gives Right(date) for any real calendar date", () => {
    fc.assert(
      fc.property(realDate, (d) => {
        expect(expectRight(parseDue(d))).toBe(d);
      }),
      runs,
    );
  });

  it.each(["2026-02-29", "2026-02-30", "2026-04-31", "2026-13-01", "2026-00-10", "2026-01-00", "2026-01-32"])(
    "rejects the impossible date %j",
    (raw) => {
      expect(expectLeft(parseDue(raw))).toEqual({
        kind: "invalid",
        issues: [{ field: "due", message: "Due date isn't a real date" }],
      });
    },
  );

  it("accepts Feb 29 in a leap year", () => {
    expect(expectRight(parseDue("2028-02-29"))).toBe("2028-02-29");
  });

  it.each(["tomorrow", "2026-1-5", "2026/01/05", " 2026-01-05", "2026-01-05T00:00", "20260105"])(
    "rejects the malformed date %j",
    (raw) => {
      expect(expectLeft(parseDue(raw))).toEqual({
        kind: "invalid",
        issues: [{ field: "due", message: "Use a date like 2026-12-31" }],
      });
    },
  );

  it("rejects a non-string", () => {
    expect(parseDue(20260105).isLeft()).toBe(true);
  });
});

describe("parsePriority", () => {
  it.each(["low", "normal", "high"])("accepts %j", (p) => {
    expect(expectRight(parsePriority(p))).toBe(p);
  });

  it("defaults a missing or empty value to normal", () => {
    expect(expectRight(parsePriority(undefined))).toBe("normal");
    expect(expectRight(parsePriority(""))).toBe("normal");
  });

  it.each(["urgent", "High", " low", 1])("rejects %j", (raw) => {
    expect(expectLeft(parsePriority(raw))).toMatchObject({
      kind: "invalid",
      issues: [{ field: "priority" }],
    });
  });
});

describe("parsePatch", () => {
  it("gives Right(patch) for valid fields", () => {
    expect(
      expectRight(parsePatch({ title: " Ship it ", due: "2026-12-31", priority: "high" })),
    ).toEqual({ title: "Ship it", due: "2026-12-31", priority: "high" });
  });

  it("applies the defaults for missing due and priority", () => {
    expect(expectRight(parsePatch({ title: "Ship it" }))).toEqual({
      title: "Ship it",
      due: null,
      priority: "normal",
    });
  });

  it("reports every bad field at once, in form order (AC-1)", () => {
    expect(expectLeft(parsePatch({ title: "", due: "2026-02-30", priority: "urgent" }))).toEqual({
      kind: "invalid",
      issues: [
        { field: "title", message: "Title is required" },
        { field: "due", message: "Due date isn't a real date" },
        { field: "priority", message: "Priority must be low, normal or high" },
      ],
    });
  });

  it("reports only the bad fields", () => {
    expect(expectLeft(parsePatch({ title: "ok", due: "nope" }))).toEqual({
      kind: "invalid",
      issues: [{ field: "due", message: "Use a date like 2026-12-31" }],
    });
  });
});
