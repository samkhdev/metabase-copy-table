"use strict";

const DEFAULT_SETTINGS = { includeHeader: true, richCopy: true };

const $ = (id) => document.getElementById(id);

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function originOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.origin : null;
  } catch {
    return null;
  }
}

const send = (msg) => chrome.runtime.sendMessage(msg);

async function getOrigins() {
  return (await chrome.storage.sync.get({ origins: [] })).origins;
}

// ---------- Metabase URL (the user's default instance, kept in sync storage) ----------

function normalizeUrl(value) {
  const text = value.trim();
  if (!text) return null;
  return originOf(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
}

async function renderDefault() {
  const { defaultOrigin } = await chrome.storage.sync.get({ defaultOrigin: "" });
  const input = $("default-url");
  const status = $("default-status");
  // Don't clobber what the user is typing when other sections re-render.
  if (document.activeElement !== input) input.value = defaultOrigin;
  if (!defaultOrigin) {
    status.textContent = "Set your Metabase address to turn the Copy button on there.";
  } else if ((await getOrigins()).includes(defaultOrigin)) {
    status.textContent = "";
  } else {
    status.textContent = "Saved but turned off. Click Save to turn it back on.";
  }
}

$("default-form").onsubmit = async (e) => {
  e.preventDefault();
  const status = $("default-status");
  const origin = normalizeUrl($("default-url").value);
  if (!origin) {
    status.textContent = "Enter a valid http(s) address.";
    return;
  }
  // Must be the first await: Chrome only shows the permission prompt during a user gesture.
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) {
    status.textContent = "Permission denied, so the button can't run on that site.";
    return;
  }
  const { defaultOrigin: previous } = await chrome.storage.sync.get({ defaultOrigin: "" });
  await chrome.storage.sync.set({ defaultOrigin: origin });
  const tab = await activeTab();
  await send({ type: "enable-origin", origin, tabId: originOf(tab?.url) === origin ? tab.id : null });
  // Replacing the default turns the old one off, so stale sites don't pile up.
  if (previous && previous !== origin) await send({ type: "disable-origin", origin: previous });
  $("default-url").blur();
  render();
};

// ---------- Current site ----------

async function renderSite() {
  const tab = await activeTab();
  const origin = originOf(tab?.url);
  const status = $("site-status");
  const toggle = $("site-toggle");

  if (!origin) {
    status.textContent = "Open a Metabase page to enable the Copy button there.";
    toggle.hidden = true;
    return;
  }

  const enabled = (await getOrigins()).includes(origin);
  status.textContent = enabled
    ? `On for ${origin}. The button shows on question pages.`
    : `Off for ${origin}.`;
  toggle.hidden = false;
  toggle.textContent = enabled ? "Turn off for this site" : "Turn on for this site";
  toggle.className = enabled ? "secondary" : "";

  toggle.onclick = async () => {
    if (enabled) {
      await send({ type: "disable-origin", origin });
    } else {
      // Must run straight from the click: Chrome only shows the permission prompt during a user gesture.
      const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
      if (!granted) return;
      await send({ type: "enable-origin", origin, tabId: tab.id });
    }
    render();
  };
}

// ---------- Options ----------

async function renderOptions() {
  const settings = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const box = $(key);
    box.checked = settings[key];
    box.onchange = () => chrome.storage.sync.set({ [key]: box.checked });
  }
}

// ---------- Enabled sites ----------

async function renderOrigins() {
  const list = $("origins");
  list.replaceChildren();
  const origins = await getOrigins();
  if (!origins.length) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "None yet.";
    list.append(li);
    return;
  }
  for (const origin of origins) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = origin.replace(/^https?:\/\//, "");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.onclick = async () => { await send({ type: "disable-origin", origin }); render(); };
    li.append(name, remove);
    list.append(li);
  }
}

// ---------- Shortcut ----------

async function renderShortcut() {
  const commands = await chrome.commands.getAll();
  const cmd = commands.find((c) => c.name === "copy-table");
  $("shortcut").textContent = cmd?.shortcut || "not set";
  $("change-shortcut").onclick = (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  };
}

function render() {
  renderDefault();
  renderSite();
  renderOrigins();
}

render();
renderOptions();
renderShortcut();
