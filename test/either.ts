/**
 * Unwrap an Either in a test, failing with the other side's contents if it is the wrong case.
 * Built on `fold` only; func-help 0.6.4 has no getOrThrow (see the brief's func-help feedback).
 */
import type { Either } from "@b-jones-rfd/func-help";
import { inspect } from "node:util";
import { assert } from "vitest";

export const expectRight = <L, R>(either: Either<L, R>): R =>
  either.fold(
    (l) => assert.fail(`expected Right, got Left: ${inspect(l)}`),
    (r) => r,
  );

export const expectLeft = <L, R>(either: Either<L, R>): L =>
  either.fold(
    (l) => l,
    (r) => assert.fail(`expected Left, got Right: ${inspect(r)}`),
  );
