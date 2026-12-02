import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { Execute } from "../app/execute.js";
import { todoRoutes } from "./routes/todos.js";

/**
 * Builds the HTTP app. The only I/O of its own is serving ./public/styles,
 * read from disk at request time relative to the working directory.
 * Tests can drive it via app.request().
 */
export const createApp = (execute: Execute) =>
  new Hono()
    .use("/styles/*", serveStatic({ root: "./public" }))
    .route("/", todoRoutes(execute));
