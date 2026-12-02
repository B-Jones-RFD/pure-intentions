/**
 * Collecting errors across independent fields. Either.sequence and Either.do stop at the
 * first Left, which suits dependent checks but makes a form report one error per submit.
 */
import { Either } from "@b-jones-rfd/func-help";

// func-help 0.6.4 uses these internally but doesn't export them.
type LeftOf<E> = E extends Either<infer L, any> ? L : never;
type RightOf<E> = E extends Either<any, infer R> ? R : never;
type Rights<T> = { -readonly [K in keyof T]: RightOf<T[K]> };

/**
 * Like Either.sequence, but collects every Left instead of stopping at the first.
 * Right(the values, as a tuple) when every field is Right; otherwise Left(every Left, in field order).
 */
export const validateAll = <const T extends readonly Either<any, any>[]>(
  fields: T,
): Either<LeftOf<T[number]>[], Rights<T>> => {
  const lefts: LeftOf<T[number]>[] = [];
  const rights: unknown[] = [];
  for (const field of fields) {
    field.fold(
      (l) => lefts.push(l),
      (r) => rights.push(r),
    );
  }
  return lefts.length > 0
    ? Either.left<LeftOf<T[number]>[], Rights<T>>(lefts)
    : Either.right<Rights<T>, LeftOf<T[number]>[]>(rights as Rights<T>);
};
