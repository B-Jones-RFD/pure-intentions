/** What the stats panel shows. Pure: `today` is passed in, so nothing here reads the clock. */
import { isOverdue, type Todo } from "./todo.js";

export type Stats = {
  total: number;
  active: number;
  done: number;
  /** Whole percent of todos done; 0 when there are none. */
  percent: number;
  overdue: number;
};

/** The counts a store can give cheaply; the rest is derived here, so every adapter agrees. */
export type StatCounts = { total: number; done: number; overdue: number };

export const statsFrom = ({ total, done, overdue }: StatCounts): Stats => ({
  total,
  active: total - done,
  done,
  percent: total === 0 ? 0 : Math.round((done / total) * 100),
  overdue,
});

/** Stats for a list held in memory (the JSON adapter and the test fake). */
export const statsOf = (todos: readonly Todo[], today: string): Stats =>
  statsFrom({
    total: todos.length,
    done: todos.filter((t) => t.done).length,
    overdue: todos.filter((t) => isOverdue(t, today)).length,
  });
