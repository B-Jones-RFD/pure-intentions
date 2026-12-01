import { Hono } from "hono";
import type { Execute } from "../app/execute.js";
import { todoRoutes } from "./routes/todos.js";

/** Builds the HTTP app with no I/O of its own; tests can drive it via app.request(). */
export const createApp = (execute: Execute) =>
  new Hono().route("/", todoRoutes(execute));
