# Convert

Turn text, logs, CSV files and copied tables into a clean spreadsheet.

https://harsh.bet/convert/

## What it does

- Reads text with anything between its cells, terminal output, server logs, lists of names and values, JSON, web pages, Markdown and LaTeX tables, Excel files, Word tables, and zip files with any of these inside. It works out the layout, and you can choose another or write a pattern.
- Knows numbers, money, percentages, dates, times and true or false from plain text, and leaves codes such as 00412 alone.
- Points at likely mistakes: repeated rows, one name spelled two ways, a total that would be counted twice, dates that could be read two ways.
- Cleans up in steps that can be changed, moved or turned off later: keep or remove rows, repeats, sorting, groups, find and replace, blanks, splitting and joining columns, sums, look-ups from another file, and turning a table on its side.
- Lets you type over any cell, with undo.
- Writes Excel files with real numbers and dates, and CSV, tabs, JSON, SQL (`INSERT` with optional `CREATE TABLE` and custom table name), Markdown, LaTeX and web pages. Several files can go in one workbook, a zip or one table, and single tables can be split into sheets or zipped files by any column.
- Saves a setup for files that keep coming back, and offers it when it sees the same columns.
- Works offline and installs as an app. Files are read in the browser and never uploaded.

## Run it

```sh
npm ci
npm run dev
```

Checks before publishing:

```sh
npm test
npm run typecheck
npm run build
```

## Where things are

| Path | What it holds |
| --- | --- |
| `src/lib/read.ts`, `layouts.ts`, `logs.ts`, `json.ts`, `html.ts` | Working out a layout and turning text into rows |
| `src/lib/kinds.ts`, `numbers.ts`, `when.ts` | Telling what a column holds |
| `src/lib/steps.ts` | Every clean-up step |
| `src/lib/checks.ts` | The things listed under "Worth a look" |
| `src/lib/engine.ts` | Runs a file from its text to the finished table, and only does again what changed |
| `src/lib/xlsx-write.ts`, `xlsx-read.ts`, `zip.ts` | Excel and zip files, written and read without a library |
| `src/lib/output.ts` | The other formats |
| `src/data/` | Opening files, undo, setups, past downloads, settings and what is kept for the next visit |
| `src/panels/` | One file for each panel |
| `src/ui/` | The table, form fields and dialogs |
| `public/documentation/` | The help page |

A column keeps one key for life, so a step still finds it after it is renamed or moved. Nothing a step does changes the text a file came with.

Setups are kept in `localStorage` under `harsh-convert-presets-v1` as small envelopes with a time and a device id. The newest edit wins, and a removed setup stays behind as a marker so it can't come back from another device. Sync is only set up for the site owner and uses the same envelopes under `convert_users/{vaultId}`. Open files are kept in IndexedDB on the device.

`exceljs` is only used by the tests, to check that another program can read the Excel files.

`firestore.rules` is shared by several apps in the same Firebase project. Deploying it replaces the rules for all of them, so keep it identical across those repositories.

## Deploy

A push to `main` runs the checks and publishes the built site to GitHub Pages. It does not deploy the Firestore rules.
