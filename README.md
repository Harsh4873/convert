# Convert

Free, zero-upload browser converter that turns `.txt`, `.tsv`, `.csv`, `.log`, `.out`, Markdown tables, `key: value` blocks, and JSONL into styled multi-sheet Excel (`.xlsx`) workbooks at `https://harsh.bet/convert/`.

## Why it stays free forever

All parsing and `.xlsx` workbook generation run directly in the browser via `exceljs`. Raw files never upload to Firebase Storage or any server, so hosting costs stay zero. Optional Google sign-in only syncs small reusable parsing presets under `convert_users/{vaultId}` in the shared `pickledgerpro` owner vault.

## Features

- **Auto-detection:** TSV, CSV, pipe/Markdown tables (strips divider rows), semicolon, whitespace/fixed-width CLI output (Slurm, R, pandas), `key: value` blocks, JSONL/NDJSON, and raw lines.
- **Real Excel cell typing:** Infers `integer`, `decimal`, `scientific`, `currency`, `percent`, `boolean`, `date`, and `text` (preserving leading-zero IDs), with per-column overrides.
- **Multi-file workbooks:** Drop multiple files for separate worksheets, or merge them into one sheet with a `_source_file` column.
- **Styled output:** Frozen header row, AutoFilter, zebra striping, auto-fit column widths, four header themes, and an optional `Summary` sheet with missing counts and numeric min/max/mean/median.
- **Quick edits & exports:** Inline header/cell editing, column exclusion, live filtering, pagination, and one-click `.xlsx`, `.csv`, `.tsv`, or Copy TSV.

## Verification

```bash
npm ci
npm test
npm run typecheck
npm run build
```
