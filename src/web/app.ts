import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { Execute } from "../app/execute.js";
import { localToday } from "./http.js";
import { todoRoutes } from "./routes/todos.js";

/**
 * Builds the HTTP app. The only I/O of its own is serving ./public/styles,
 * read from disk at request time relative to the working directory.
 * Tests can drive it via app.request(), and pass `today` to fix the date that decides overdue.
 */
export const createApp = (
  execute: Execute,
  today: () => string = localToday,
) =>
  new Hono()
    .use("/styles/*", serveStatic({ root: "./public" }))
    .route("/", todoRoutes(execute, today));
