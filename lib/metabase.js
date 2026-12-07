/**
 * Metabase API helpers: work out which question the page shows and fetch its full result set.
 * No DOM or UI code lives here, so it can be reused (and unit-tested) on its own.
 */
// eslint-disable-next-line no-var
var MetabaseApi = (() => {
  "use strict";

  /** /api/dataset and /api/card/:id/query stop at 2,000 rows (Metabase's interactive limit). */
  const ROW_CAP = 2000;

  /** Question-like pages: /question, /question/123-slug, /model/45, /metric/6 */
  const QUESTION_PATH = /^\/(?:question|model|metric)(?:\/(\d+))?(?:[-/]|$)/;

  /** Parameter types whose value Metabase expects as an array, even for a single value. */
  const ARRAY_PARAM = /(?:^category$|^id$|\/=$|\/!=$|contains|starts-with|ends-with|between)/;

  class MetabaseError extends Error {
    constructor(message) {
      super(message);
      this.name = "MetabaseError";
    }
  }

  async function request(path, { method = "POST", body, signal } = {}) {
    const res = await fetch(path, {
      method,
      signal,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (res.status === 401) throw new MetabaseError("Not signed in to Metabase");

    let json;
    try {
      json = await res.json();
    } catch {
      throw new MetabaseError(`Unexpected response (HTTP ${res.status})`);
    }

    // A query that fails comes back as HTTP 202 with { status: "failed", error }.
    if (!res.ok || json?.status === "failed" || (json && !Array.isArray(json) && json.error)) {
      throw new MetabaseError(json?.error || json?.message || `HTTP ${res.status}`);
    }
    return json;
  }

  /** Ad-hoc and edited questions keep the whole card, base64-encoded, in the URL hash. */
  function decodeCardFromHash(hash) {
    const raw = (hash || "").replace(/^#/, "");
    if (!raw) return null;
    try {
      let b64 = decodeURIComponent(raw).replace(/-/g, "+").replace(/_/g, "/");
      b64 += "=".repeat((4 - (b64.length % 4)) % 4);
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return null;
    }
  }

  /**
   * True when the query has something to run: SQL text for a native question, or a data source for
   * a notebook question. A brand-new question has neither, and Metabase rejects it with errors like
   * "Assert failed: (seq sql)". Handles both the legacy and the newer stage-based (pMBQL) format.
   */
  function isRunnable(q) {
    if (!q || typeof q !== "object") return false;
    const hasText = (v) => typeof v === "string" && v.trim() !== "";

    if (Array.isArray(q.stages)) {
      const stage = q.stages[0] || {};
      if (stage["lib/type"] === "mbql.stage/native") return hasText(stage.native);
      return stage["source-table"] != null || stage["source-card"] != null;
    }
    if (q.type === "native") return hasText(q.native?.query);
    if (q.type === "query") {
      return q.query?.["source-table"] != null || q.query?.["source-query"] != null;
    }
    return false;
  }

  /**
   * Works out which question the page shows from the URL.
   * @returns {{type:"adhoc", datasetQuery:object} | {type:"saved", cardId:number, search:string} | null}
   */
  function resolveQuestion(loc = window.location) {
    const match = loc.pathname.match(QUESTION_PATH);
    if (!match) return null;

    // An edited saved question also has a hash, and the hash wins because it holds the edits.
    const card = decodeCardFromHash(loc.hash);
    if (card?.dataset_query) {
      // An unfinished question (no SQL yet, no table picked) has nothing to copy.
      return isRunnable(card.dataset_query) ? { type: "adhoc", datasetQuery: card.dataset_query } : null;
    }

    if (match[1]) return { type: "saved", cardId: Number(match[1]), search: loc.search };
    return null;
  }

  /** Maps filter values in the URL (?zone=9&status=a&status=b) to the card's parameters. */
  async function savedCardParameters(cardId, search, signal) {
    const query = new URLSearchParams(search);
    if (!query.toString()) return [];

    const card = await request(`/api/card/${cardId}`, { method: "GET", signal });
    return (card.parameters || [])
      .filter((p) => query.has(p.slug))
      .map((p) => {
        const values = query.getAll(p.slug);
        const asArray = values.length > 1 || ARRAY_PARAM.test(p.type || "");
        return { id: p.id, type: p.type, target: p.target, value: asArray ? values : values[0] };
      });
  }

  const fromQueryResult = (qp) => ({
    columns: qp.data.cols.map((c) => c.display_name || c.name),
    rows: qp.data.rows,
  });

  const fromExport = (objects) => {
    const columns = objects.length ? Object.keys(objects[0]) : [];
    return { columns, rows: objects.map((o) => columns.map((c) => o[c])) };
  };

  /**
   * Runs the question and returns every row.
   * Results under 2,000 rows need one request. A capped result is fetched again through the
   * export endpoint, which returns everything (Metabase's export limit is about 1M rows).
   * @returns {Promise<{columns:string[], rows:any[][], complete:boolean}>}
   */
  async function fetchTable(question, { signal } = {}) {
    let first, exportPath, exportBody;

    if (question.type === "adhoc") {
      first = await request("/api/dataset", { body: question.datasetQuery, signal });
      exportPath = "/api/dataset/json";
      exportBody = { query: question.datasetQuery, format_rows: false };
    } else {
      const parameters = await savedCardParameters(question.cardId, question.search, signal);
      first = await request(`/api/card/${question.cardId}/query`, { body: { parameters }, signal });
      exportPath = `/api/card/${question.cardId}/query/json`;
      exportBody = { parameters, format_rows: false };
    }

    const table = fromQueryResult(first);
    if (table.rows.length < ROW_CAP) return { ...table, complete: true };

    try {
      const full = fromExport(await request(exportPath, { body: exportBody, signal }));
      // Export rows are keyed by column name, so duplicate names collapse. In that case fall back.
      if (full.columns.length === table.columns.length) return { ...full, complete: true };
    } catch (err) {
      if (err.name === "AbortError") throw err;
      console.warn("[Metabase Copy Table] full export failed, using first 2,000 rows", err);
    }
    return { ...table, complete: false };
  }

  return { ROW_CAP, MetabaseError, resolveQuestion, fetchTable, decodeCardFromHash, isRunnable };
})();
