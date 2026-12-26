# Convert

Free, zero-upload browser converter that turns `.txt`, `.tsv`, `.csv`, `.log`, `.out`, Markdown tables, `key: value` blocks, and JSONL into styled multi-sheet Excel (`.xlsx`) workbooks at `https://harsh.bet/convert/`.

## Why it stays free forever

All parsing and `.xlsx` workbook generation run directly in the browser via `exceljs`. Raw files never upload to Firebase Storage or any server, so hosting costs stay zero. Optional Google sign-in only syncs small reusable parsing presets under `convert_users/{vaultId}` in the shared `pickledgerpro` owner vault.

## Features

Five hash-routed tabs (`#convert`, `#columns`, `#clean`, `#presets`, `#settings`) plus documentation at `https://harsh.bet/convert/documentation/`:

- **Auto-detection:** TSV, CSV, pipe/Markdown tables (strips divider rows), semicolon, whitespace/fixed-width CLI output (Slurm, R, pandas), `key: value` blocks, JSONL/NDJSON, and raw lines — plus four built-in sample outputs.
- **Columns & Types:** Reorder columns, bulk header formatting (`Trim`, `snake_case`, `Title Case`), include/exclude toggles, type overrides (preserving leading-zero IDs), and live column profiling (missing %, unique count, min/max/mean/median, top samples).
- **Clean & Transform:** Non-destructive rules for find & replace, regex drop/keep filters, deduplication, column splitting, and merging two columns with live before/after counts.
- **Workbook & Presets:** Sheet ordering, combine-all-files (`_source_file`), frozen header row, AutoFilter, zebra striping, auto-fit widths, four header themes, optional `Summary` stats sheet, reusable syncable presets (JSON import/export), and local metadata-only export history.
- **Quick edits & exports:** Sortable, filterable, paginated preview with inline cell editing and one-click `.xlsx`, `.csv`, `.tsv`, `.json`, or Copy TSV.

## Verification

```bash
npm ci
npm test
npm run typecheck
npm run build
```
