/**
 * Turns a { columns, rows } table into clipboard formats.
 * Plain text is tab-separated, so it pastes into separate cells in Sheets and Excel.
 * HTML is a <table>, which Docs, Slack, Notion and email paste as a real table.
 */
// eslint-disable-next-line no-var
var TableFormat = (() => {
  "use strict";

  /** Past this many cells, HTML is skipped: it gets large and spreadsheets use the plain text anyway. */
  const HTML_CELL_LIMIT = 200_000;

  const cellText = (v) =>
    v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);

  const tsvCell = (v) => cellText(v).replace(/[\t\r\n]+/g, " ");

  const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  const htmlCell = (v) => cellText(v).replace(/[&<>"]/g, (ch) => ESCAPES[ch]);

  function toTSV({ columns, rows }, { header = true } = {}) {
    const lines = rows.map((r) => r.map(tsvCell).join("\t"));
    if (header) lines.unshift(columns.map(tsvCell).join("\t"));
    return lines.join("\n");
  }

  function toHTML({ columns, rows }, { header = true } = {}) {
    if (rows.length * Math.max(columns.length, 1) > HTML_CELL_LIMIT) return null;
    const tr = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${htmlCell(c)}</${tag}>`).join("")}</tr>`;
    const head = header ? `<thead>${tr(columns, "th")}</thead>` : "";
    const body = `<tbody>${rows.map((r) => tr(r, "td")).join("")}</tbody>`;
    return `<meta charset="utf-8"><table>${head}${body}</table>`;
  }

  return { toTSV, toHTML };
})();
