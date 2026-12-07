/**
 * Service worker: keeps the content script registered for every Metabase origin the user enabled,
 * and passes the keyboard shortcut on to the active tab.
 *
 * Origins are registered at runtime (chrome.scripting.registerContentScripts), not hard-coded in
 * the manifest, so the same build works for any Metabase instance.
 */
"use strict";

const SCRIPT_ID = "metabase-copy-table";
const SCRIPT_FILES = ["lib/metabase.js", "lib/format.js", "content.js"];

const toPattern = (origin) => `${origin}/*`;

async function getOrigins() {
  const { origins } = await chrome.storage.sync.get({ origins: [] });
  return origins;
}

/** Re-registers the content script for exactly the enabled origins we still have permission for. */
let syncQueue = Promise.resolve();
function syncContentScripts() {
  // Run one at a time: registering the same id twice at once throws.
  syncQueue = syncQueue.then(async () => {
    const origins = await getOrigins();
    const granted = [];
    for (const origin of origins) {
      if (await chrome.permissions.contains({ origins: [toPattern(origin)] })) granted.push(origin);
    }

    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    if (!granted.length) return;

    await chrome.scripting.registerContentScripts([{
      id: SCRIPT_ID,
      matches: granted.map(toPattern),
      js: SCRIPT_FILES,
      runAt: "document_idle",
      persistAcrossSessions: true,
    }]);
  }).catch((err) => console.error("[Metabase Copy Table] sync failed", err));
  return syncQueue;
}

async function enableOrigin(origin, tabId) {
  const origins = await getOrigins();
  if (!origins.includes(origin)) await chrome.storage.sync.set({ origins: [...origins, origin] });
  await syncContentScripts();
  // Inject now so the user doesn't have to reload the tab.
  if (tabId != null) {
    await chrome.scripting.executeScript({ target: { tabId }, files: SCRIPT_FILES }).catch(() => {});
  }
}

async function disableOrigin(origin) {
  const origins = await getOrigins();
  await chrome.storage.sync.set({ origins: origins.filter((o) => o !== origin) });
  // Give back the host permission now that the site is off.
  await chrome.permissions.remove({ origins: [toPattern(origin)] }).catch(() => {});
  await syncContentScripts();
}

chrome.runtime.onInstalled.addListener(syncContentScripts);
chrome.runtime.onStartup.addListener(syncContentScripts);
chrome.permissions.onRemoved.addListener(syncContentScripts);

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    "enable-origin": () => enableOrigin(msg.origin, msg.tabId),
    "disable-origin": () => disableOrigin(msg.origin),
  };
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler().then(() => sendResponse({ ok: true }), (err) => sendResponse({ ok: false, error: String(err) }));
  return true; // Tells Chrome the response comes later, asynchronously.
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "copy-table" || !tab?.id) return;
  // Fails quietly when the tab has no content script (not an enabled Metabase site).
  await chrome.tabs.sendMessage(tab.id, { type: "copy-table" }).catch(() => {});
});
