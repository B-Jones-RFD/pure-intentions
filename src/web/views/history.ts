import { html } from "hono/html";
import type { Available } from "../../domain/history.js";
import { TODOS_CHANGED } from "./toolbar.js";

/**
 * A keyboard trigger for the history buttons: Ctrl+Z (or Cmd+Z) for undo, with Shift for
 * redo. Ignored while typing in a field, so the field's own undo still works there.
 */
const shortcut = (shift: boolean) =>
  `keydown[(ctrlKey||metaKey)&&${shift ? "" : "!"}shiftKey&&key.toLowerCase()=='z'&&!target.closest('input,textarea,select')] from:body`;

/**
 * The undo and redo buttons. Each re-renders the list (#todo-list) with the stats
 * out-of-band. Like the bulk buttons, the nav re-fetches itself on `todos-changed`, which every
 * change sends, undo and redo included, so the disabled states follow the history.
 */
export const historyButtons = ({ undo, redo }: Available) =>
  html`<nav
    id="history"
    class="history"
    aria-label="History"
    hx-get="/toolbar/history"
    hx-trigger="${TODOS_CHANGED} from:body"
    hx-swap="outerHTML"
  >
    <button
      class="icon"
      title="Undo (Ctrl+Z)"
      aria-label="Undo"
      hx-post="/undo"
      hx-trigger="click, ${shortcut(false)}"
      hx-target="#todo-list"
      hx-swap="innerHTML"
      ${undo ? "" : "disabled"}
    >
      ↶ Undo
    </button>
    <button
      class="icon"
      title="Redo (Ctrl+Shift+Z)"
      aria-label="Redo"
      hx-post="/redo"
      hx-trigger="click, ${shortcut(true)}"
      hx-target="#todo-list"
      hx-swap="innerHTML"
      ${redo ? "" : "disabled"}
    >
      ↷ Redo
    </button>
  </nav>`;
