/**
 * Content script: puts a floating "Copy table" button on Metabase question pages.
 * Depends on lib/metabase.js (MetabaseApi) and lib/format.js (TableFormat), which load first.
 */
(() => {
  "use strict";

  // Guard against double injection: the popup can inject into a tab that already has the script.
  if (window.__metabaseCopyTable) return;
  window.__metabaseCopyTable = true;

  // Only run on real Metabase pages, even if the user enabled a broader origin.
  if (!document.getElementById("_metabaseBootstrap")) return;

  const DEFAULT_SETTINGS = { includeHeader: true, richCopy: true };
  const RESET_MS = { ok: 2200, warn: 4500, err: 5000 };

  // ---------- UI (Shadow DOM keeps Metabase's CSS from leaking in, and ours from leaking out) ----------

  const host = document.createElement("div");
  host.id = "metabase-copy-table";
  host.hidden = true;
  const root = host.attachShadow({ mode: "closed" });
  // A constructed stylesheet, not a <style> tag, because the page's CSP can block inline styles.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
      :host([hidden]) { display: none; }
      button {
        position: fixed; right: 20px; bottom: 60px; z-index: 2147483000;
        display: inline-flex; align-items: center; gap: 6px;
        padding: 9px 14px; border: 0; border-radius: 8px;
        background: #509ee3; color: #fff; cursor: pointer;
        font: 600 13px/1 Lato, system-ui, -apple-system, sans-serif;
        box-shadow: 0 4px 14px rgba(0,0,0,.18);
        transition: background .15s, transform .1s;
      }
      button:hover { background: #3f8bd0; }
      button:active { transform: scale(.97); }
      button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      button[data-state="busy"] { background: #7f9bb5; cursor: progress; }
      button[data-state="ok"]   { background: #2fa36b; }
      button[data-state="warn"] { background: #d08a1f; }
      button[data-state="err"]  { background: #d9534f; }
      svg { width: 14px; height: 14px; flex: none; }
  `);
  root.adoptedStyleSheets = [sheet];
  root.innerHTML = `
    <button type="button" aria-live="polite">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
           stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="9" y="9" width="12" height="12" rx="2"/>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
      </svg>
      <span>Copy table</span>
    </button>`;
  document.body.appendChild(host);

  const button = root.querySelector("button");
  const label = root.querySelector("span");
  button.title = "Copy every result row (Alt+Shift+C). Click again while copying to cancel.";

  let resetTimer = 0;
  function setState(state, text) {
    clearTimeout(resetTimer);
    button.dataset.state = state;
    label.textContent = text;
    if (RESET_MS[state]) resetTimer = setTimeout(() => setState("idle", "Copy table"), RESET_MS[state]);
  }

  // ---------- Show only on question pages; follow Metabase's client-side navigation ----------

  let lastHref = "";
  const updateVisibility = () => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    host.hidden = !MetabaseApi.resolveQuestion();
  };
  updateVisibility();
  // Metabase routes with history.pushState. currententrychange fires for that; navigatesuccess
  // doesn't reliably, which left the button showing on the home page and dashboards.
  if ("navigation" in window) window.navigation.addEventListener("currententrychange", updateVisibility);
  window.addEventListener("hashchange", updateVisibility);
  window.addEventListener("popstate", updateVisibility);
  // Safety net for anything the events miss. Cheap: it only compares a string until the URL changes.
  setInterval(updateVisibility, 500);

  // ---------- Clipboard ----------

  async function writeClipboard(text, html) {
    if (html && typeof ClipboardItem === "function") {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([text], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          }),
        ]);
        return;
      } catch { /* fall through */ }
    }
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch { /* fall through */ }

    // Last resort: a copy event works when the page lacks focus (allowed by clipboardWrite).
    const onCopy = (e) => {
      e.preventDefault();
      e.clipboardData.setData("text/plain", text);
      if (html) e.clipboardData.setData("text/html", html);
    };
    document.addEventListener("copy", onCopy, true);
    const ok = document.execCommand("copy");
    document.removeEventListener("copy", onCopy, true);
    if (!ok) throw new Error("Clipboard access was blocked");
  }

  // ---------- Copy flow ----------

  /** Turns Metabase's internal errors (Clojure assertions, schema dumps) into something readable. */
  function friendlyError(err) {
    const msg = String(err?.message || err);
    if (/assert failed|schema|invalid query|missing.*source/i.test(msg)) {
      return "Nothing to copy yet. Run the question first";
    }
    return `Failed: ${msg.slice(0, 70)}`;
  }

  let inFlight = null; // AbortController for the running copy

  async function copyTable() {
    if (inFlight) { inFlight.abort(); return; } // A second click cancels.

    const question = MetabaseApi.resolveQuestion();
    if (!question) { setState("err", "Nothing to copy yet. Run the question first"); return; }

    const controller = (inFlight = new AbortController());
    setState("busy", "Copying… (click to cancel)");
    try {
      const settings = await chrome.storage.sync.get(DEFAULT_SETTINGS);
      const table = await MetabaseApi.fetchTable(question, { signal: controller.signal });
      const opts = { header: settings.includeHeader };
      const text = TableFormat.toTSV(table, opts);
      const html = settings.richCopy ? TableFormat.toHTML(table, opts) : null;
      await writeClipboard(text, html);

      const n = table.rows.length.toLocaleString();
      if (table.complete) setState("ok", `Copied ${n} rows`);
      else setState("warn", `Copied first ${n} rows (full export failed)`);
    } catch (err) {
      if (err.name === "AbortError") setState("idle", "Copy table");
      else {
        console.error("[Metabase Copy Table]", err);
        setState("err", friendlyError(err));
      }
    } finally {
      inFlight = null;
    }
  }

  button.addEventListener("click", copyTable);

  // The shortcut is a chrome.commands entry (users can remap it at chrome://extensions/shortcuts).
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "copy-table" && !host.hidden) copyTable();
  });
})();
