/**
 * Keeps one store's changes from interleaving across requests.
 *
 * `exclusive` runs tasks one at a time, in the order they were queued. A transaction holds
 * the gate for its whole run, so the repo methods called inside it must not queue again (they
 * would wait for the transaction they are part of). `within` marks them: AsyncLocalStorage
 * carries the transaction's value through every promise the work creates, and `current()`
 * returns it there, and only there. Another request running at the same time sees undefined.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type Gate<Tx> = {
  /** The value of the transaction this code runs inside, or undefined outside one. */
  current(): Tx | undefined;
  /** Runs `task` once every task queued before it has settled. */
  exclusive<A>(task: () => Promise<A>): Promise<A>;
  /** Runs `task` with `tx` as the current transaction. */
  within<A>(tx: Tx, task: () => Promise<A>): Promise<A>;
};

export const makeGate = <Tx>(): Gate<Tx> => {
  const storage = new AsyncLocalStorage<Tx>();
  let tail: Promise<unknown> = Promise.resolve();
  return {
    current: () => storage.getStore(),
    exclusive: (task) => {
      const run = tail.then(task);
      tail = run.catch(() => undefined); // a failed task must not stop the ones after it
      return run;
    },
    within: (tx, task) => storage.run(tx, task),
  };
};
