/** A Logger that keeps every line in memory, and an Env built on it, for tests. */
import type { Env, Logger, Repo } from "../src/app/ports.js";

export type LogLine = {
  level: "info" | "error";
  msg: string;
  fields: Record<string, unknown>;
};

export type CollectingLogger = { readonly log: Logger; readonly lines: LogLine[] };

export const makeCollectingLogger = (): CollectingLogger => {
  const lines: LogLine[] = [];
  return {
    lines,
    log: {
      info: (msg, fields = {}) => void lines.push({ level: "info", msg, fields }),
      error: (msg, fields = {}) => void lines.push({ level: "error", msg, fields }),
    },
  };
};

export const TEST_REQUEST_ID = "req-test";

/** The Env a use case reads, for running one directly without execute. */
export const testEnv = (
  repo: Repo,
  log: Logger = makeCollectingLogger().log,
  requestId: string = TEST_REQUEST_ID,
): Env => ({ repo, log, requestId });
