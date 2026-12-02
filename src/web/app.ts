import { serveStatic } from "@hono/node-server/serve-static";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { Execute, ExecuteFor } from "../app/execute.js";
import { localToday } from "./http.js";
import { todoRoutes } from "./routes/todos.js";

/** What the request-id middleware puts on every request's context, for routes to read from c.var. */
export type AppEnv = { Variables: { requestId: string; execute: Execute } };

/**
 * Builds the HTTP app. The only I/O of its own is serving ./public/styles,
 * read from disk at request time relative to the working directory.
 * Tests can drive it via app.request(), pass `today` to fix the date that decides overdue,
 * and pass `newRequestId` to fix the request ids.
 *
 * Every request gets an id, its own `execute` (so use cases log with that id), and an
 * X-Request-Id response header.
 */
export const createApp = (
  executeFor: ExecuteFor,
  today: () => string = localToday,
  newRequestId: () => string = randomUUID,
) =>
  new Hono<AppEnv>()
    .use(async (c, next) => {
      const requestId = newRequestId();
      c.set("requestId", requestId);
      c.set("execute", executeFor(requestId));
      await next();
      c.res.headers.set("X-Request-Id", requestId);
    })
    .use("/styles/*", serveStatic({ root: "./public" }))
    .route("/", todoRoutes(today));
