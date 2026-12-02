/** Helpers for reading the HTML the routes return. */

/** The stats panel in `body` (the first one), or "" if there is none. */
export const statsPanelIn = (body: string): string =>
  body.match(/<section\s+id="stats"[\s\S]*?<\/section>/)?.[0] ?? "";

/** `body` without the stats panel, trimmed: what the response's main target gets. */
export const withoutStats = (body: string): string =>
  body.replace(statsPanelIn(body), "").trim();

/** The panel's numbers by label, e.g. { total: "3", active: "2", …, complete: "33%" }. */
export const statValues = (body: string): Record<string, string> =>
  Object.fromEntries(
    [
      ...statsPanelIn(body).matchAll(
        /<span class="stat-value">([^<]*)<\/span><span class="stat-label">([^<]*)<\/span>/g,
      ),
    ].map(([, value, label]) => [label, value]),
  );
