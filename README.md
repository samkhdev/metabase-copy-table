# Metabase Copy Table

Copy a Metabase question's results to your clipboard in one click, even when the **Download results** button is turned off.

It's for when you only want to drop a table into a spreadsheet, doc or Slack thread. You don't have to download a CSV and open it, or select cells by hand from the grid (which only shows the rows on screen).

## What you get

- A **Copy table** button at the bottom right of question, model and metric pages.
- The whole result set, not only the rows on screen.
- Data that pastes into separate cells in Google Sheets and Excel (tab-separated text).
- A formatted table when you paste into Google Docs, Slack or email (an HTML copy goes on the clipboard alongside the text).
- A keyboard shortcut: **Alt+Shift+C**.

## Install

The extension isn't on the Chrome Web Store, so you load it from this folder.

1. Download or clone this repo.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder.
4. Click the extension icon in the toolbar. Enter your Metabase address under **Metabase URL**, for example `https://metabase.example.com`, then click **Save**.
5. Allow access when Chrome asks. Reload any Metabase tabs you already had open.

The address is saved in your Chrome profile. It stays set after restarts and syncs to your other signed-in Chrome browsers. You can change it from the same popup at any time.

Tip: pin the extension (puzzle icon → pin) so the popup is one click away.

## Using it

1. Open a question in Metabase and wait for the results to load.
2. Click **Copy table**, or press **Alt+Shift+C**.
3. Paste wherever you need it.

The button tells you how many rows it copied. Click it again while it's copying to cancel.

It works on:

- New and edited questions (`/question#…`)
- Saved questions (`/question/123`), including filters set in the URL (`?status=active`)
- Models (`/model/…`) and metrics (`/metric/…`)

## Settings

Click the extension icon to open the popup.

| Setting | What it does |
|---|---|
| **Metabase URL** | Your main Metabase instance. The button runs there. |
| **Turn on/off for this site** | Turns the button on or off for the site in the current tab, so you can use more than one Metabase instance. |
| **Include header row** | Copies column names as the first row. On by default. |
| **Also copy as a formatted table** | Adds the HTML table for Docs, Slack and email. Turn it off if you only want plain text. On by default. |
| **Enabled sites** | Every site the button runs on. **Remove** turns a site off and gives back Chrome's access to it. |
| **Shortcut** | Opens `chrome://extensions/shortcuts` so you can change the key. |

## How many rows it copies

Metabase sends at most **2,000 rows** to the question page. Under that, you get everything.

For bigger results, the extension asks Metabase's export endpoint for the full set, the same one the download button uses. Whether that works depends on your Metabase permissions:

- **Downloads allowed:** you get every row.
- **Downloads turned off for you:** Metabase refuses the export. You get the first 2,000 rows, and the button says **Copied first 2,000 rows**.

If you need more than 2,000 rows and downloads are off, add filters or a summary so each copy fits under the limit, and copy in parts.

## Privacy

- Requests go only to your Metabase instance and use the session you're already signed in with. The extension can only read what your Metabase account can already see.
- Nothing is sent anywhere else. There are no analytics and no remote code.
- Chrome only gives the extension access to the sites you turn on.

## Troubleshooting

| Problem | Fix |
|---|---|
| No button on the page | Check the site is under **Enabled sites** in the popup, then reload the tab. The button only shows on question, model and metric pages, not dashboards. |
| "Not signed in to Metabase" | Your session expired. Sign in again and retry. |
| "Copied first 2,000 rows" | The full export was refused or failed. See [How many rows it copies](#how-many-rows-it-copies). |
| Pasted data lands in one cell | Paste with Ctrl/Cmd+V in a spreadsheet, not "paste special as text". In Docs, turn off **Also copy as a formatted table** if you want plain text. |
| Copying is slow | Each copy runs the query again, so a slow question is slow to copy. |

## Known limits

- Dashboards aren't supported yet.
- Each copy runs the query again rather than reusing the results on screen.
- If two columns have the same name, a result over 2,000 rows falls back to the first 2,000. That's because the export endpoint keys rows by column name, so duplicate names would merge.

## For developers

No build step and no dependencies. Edit the files, then click the reload icon on the extension's card in `chrome://extensions`.

```
manifest.json      MV3 manifest. No hard-coded hosts; site access is requested at runtime
background.js      Registers the content script for enabled sites and routes the keyboard shortcut
content.js         Floating button (Shadow DOM), copy flow and clipboard handling
lib/metabase.js    Metabase API: works out the question from the URL, fetches every row
lib/format.js      Table → TSV and HTML
popup.*            Metabase URL, per-site toggle, options and enabled sites
```

| Page | Requests |
|---|---|
| New or edited question | Card decoded from the URL hash → `POST /api/dataset` |
| Saved question | `GET /api/card/:id` (maps URL filters to parameters) → `POST /api/card/:id/query` |
| Result hit 2,000 rows | Fetched again from `/api/dataset/json` or `/api/card/:id/query/json` |
