export type FormatMode =
  | 'auto'
  | 'tsv'
  | 'csv'
  | 'pipe'
  | 'semicolon'
  | 'whitespace'
  | 'keyvalue'
  | 'jsonl'
  | 'lines';

export type ColumnType =
  | 'auto'
  | 'text'
  | 'integer'
  | 'decimal'
  | 'scientific'
  | 'currency'
  | 'percent'
  | 'boolean'
  | 'date';

export interface ParseOptions {
  format: FormatMode;
  hasHeader: boolean;
  skipLeadingLines: number;
  ignoreComments: boolean;
  commentPrefix: string;
  trimCells: boolean;
  dropBlankRows: boolean;
  skipRepeatedHeaders: boolean;
}

export interface TransformPipeline {
  dedupeMode: 'none' | 'all' | 'column';
  dedupeCol: number;
  dropPattern: string;
  dropUseRegex: boolean;
  keepPattern: string;
  keepUseRegex: boolean;
  findText: string;
  replaceText: string;
  findCol: number; // -1 = all columns
  findUseRegex: boolean;
  splitCol: number; // -1 = disabled
  splitDelim: string;
  splitKeepOriginal: boolean;
  mergeColA: number; // -1 = disabled
  mergeColB: number; // -1 = disabled
  mergeSep: string;
  mergeNewName: string;
}

export const DEFAULT_TRANSFORMS: TransformPipeline = {
  dedupeMode: 'none',
  dedupeCol: 0,
  dropPattern: '',
  dropUseRegex: false,
  keepPattern: '',
  keepUseRegex: false,
  findText: '',
  replaceText: '',
  findCol: -1,
  findUseRegex: false,
  splitCol: -1,
  splitDelim: ':',
  splitKeepOriginal: true,
  mergeColA: -1,
  mergeColB: -1,
  mergeSep: ' ',
  mergeNewName: '',
};

export interface TransformResult {
  sheet: ParsedSheetData;
  sourceRowIndices: number[];
  origRowCount: number;
  origColCount: number;
  removedByDrop: number;
  removedByKeep: number;
  removedByDedupe: number;
  replacedCells: number;
  splitAdded: number;
  mergeAdded: number;
  derivedColFlags: boolean[];
  error: string | null;
}

export interface ColumnProfile {
  name: string;
  index: number;
  type: Exclude<ColumnType, 'auto'>;
  totalRows: number;
  nonEmptyCount: number;
  missingCount: number;
  missingPct: number;
  uniqueCount: number;
  leadingZeroCount: number;
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  topSamples: Array<{ value: string; count: number }>;
}

export interface ConvertPreset {
  id: string;
  name: string;
  options: ParseOptions;
  freezeHeader: boolean;
  autoFilter: boolean;
  zebraStriping?: boolean;
  autoFitWidths?: boolean;
  includeSummary: boolean;
  headerTheme: 'cobalt' | 'slate' | 'emerald' | 'minimal';
  combineIntoOneSheet?: boolean;
  transforms?: TransformPipeline;
}

export interface ParsedSheetData {
  id: string;
  sourceName: string;
  sheetName: string;
  detectedFormat: Exclude<FormatMode, 'auto'>;
  confidence: 'high' | 'medium' | 'low';
  headers: string[];
  rows: string[][];
  columnTypes: ColumnType[];
  includedColumns: boolean[];
  skippedLines: number;
}

export const DEFAULT_PARSE_OPTIONS: ParseOptions = {
  format: 'auto',
  hasHeader: true,
  skipLeadingLines: 0,
  ignoreComments: true,
  commentPrefix: '#',
  trimCells: true,
  dropBlankRows: true,
  skipRepeatedHeaders: true,
};

export function sanitizeSheetName(raw: string, existingNames: Set<string>): string {
  const base = raw
    .replace(/\.(txt|tsv|csv|log|out|dat|md|jsonl|ndjson)$/i, '')
    .replace(/[:\\/?*[\]]/g, '_')
    .trim()
    .slice(0, 31) || 'Sheet';
  let candidate = base;
  let n = 2;
  while (existingNames.has(candidate.toLowerCase())) {
    const suffix = `_${n}`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    n += 1;
  }
  existingNames.add(candidate.toLowerCase());
  return candidate;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function isMarkdownSeparatorLine(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

export function detectFormat(lines: string[]): { format: Exclude<FormatMode, 'auto'>; confidence: 'high' | 'medium' | 'low' } {
  const sample = lines.filter((l) => l.trim().length > 0).slice(0, 40);
  if (sample.length === 0) return { format: 'lines', confidence: 'low' };

  // JSONL check
  const jsonHits = sample.filter((l) => {
    const t = l.trim();
    if (!t.startsWith('{') || !t.endsWith('}')) return false;
    try {
      JSON.parse(t);
      return true;
    } catch {
      return false;
    }
  }).length;
  if (jsonHits >= Math.max(1, Math.floor(sample.length * 0.75))) {
    return { format: 'jsonl', confidence: 'high' };
  }

  // Delimiter consistency check
  const candidates: Array<{ fmt: Exclude<FormatMode, 'auto'>; delim: string }> = [
    { fmt: 'tsv', delim: '\t' },
    { fmt: 'pipe', delim: '|' },
    { fmt: 'csv', delim: ',' },
    { fmt: 'semicolon', delim: ';' },
  ];

  let best: { fmt: Exclude<FormatMode, 'auto'>; score: number } | null = null;
  for (const { fmt, delim } of candidates) {
    const filtered = fmt === 'pipe' ? sample.filter((l) => !isMarkdownSeparatorLine(l)) : sample;
    const counts = filtered.map((l) => {
      const cells = splitDelimitedLine(l, delim);
      if (fmt === 'pipe') {
        if (l.trim().startsWith('|') && cells[0].trim() === '') cells.shift();
        if (l.trim().endsWith('|') && cells[cells.length - 1].trim() === '') cells.pop();
      }
      return cells.length;
    });
    const multiCol = counts.filter((c) => c >= 2).length;
    if (multiCol < Math.max(1, Math.floor(filtered.length * 0.6))) continue;
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    const modeCount = Math.max(...freq.values());
    const consistency = modeCount / Math.max(1, counts.length);
    const boost = fmt === 'tsv' ? 1.15 : fmt === 'pipe' ? 1.08 : 1.0;
    const score = consistency * boost * (multiCol / filtered.length);
    if (!best || score > best.score) best = { fmt, score };
  }
  if (best && best.score >= 0.72) {
    return { format: best.fmt, confidence: best.score >= 0.9 ? 'high' : 'medium' };
  }

  // Key: Value / Key = Value check
  const kvHits = sample.filter((l) => /^[A-Za-z0-9_.\-/ ]{1,36}\s*[:=]\s+.+$/.test(l.trim())).length;
  if (kvHits >= Math.max(2, Math.floor(sample.length * 0.65))) {
    return { format: 'keyvalue', confidence: 'medium' };
  }

  // Whitespace / fixed-width table check (2+ spaces or aligned multi-token rows)
  const wsCounts2 = sample.map((l) => l.trim().split(/\s{2,}/).filter(Boolean).length);
  const multiWs2 = wsCounts2.filter((c) => c >= 2).length;
  if (multiWs2 >= Math.max(2, Math.floor(sample.length * 0.7))) {
    return { format: 'whitespace', confidence: 'medium' };
  }
  const wsCounts1 = sample.map((l) => l.trim().split(/\s+/).filter(Boolean).length);
  const firstCount = wsCounts1[0] ?? 0;
  if (firstCount >= 2 && wsCounts1.filter((c) => c === firstCount).length >= Math.max(2, Math.floor(sample.length * 0.75))) {
    return { format: 'whitespace', confidence: 'medium' };
  }

  return { format: 'lines', confidence: 'low' };
}

function parseKeyValueBlocks(lines: string[], trimCells: boolean): { headers: string[]; rows: string[][] } {
  const blocks: Array<Record<string, string>> = [];
  const keyOrder: string[] = [];
  const seenKeys = new Set<string>();
  let current: Record<string, string> = {};

  const pushCurrent = () => {
    if (Object.keys(current).length > 0) {
      blocks.push(current);
      current = {};
    }
  };

  for (const raw of lines) {
    if (!raw.trim()) {
      pushCurrent();
      continue;
    }
    const m = raw.match(/^\s*([^:=]+?)\s*[:=]\s*(.*)\s*$/);
    if (!m) continue;
    const key = trimCells ? m[1].trim() : m[1];
    const val = trimCells ? m[2].trim() : m[2];
    if (key in current) pushCurrent();
    current[key] = val;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      keyOrder.push(key);
    }
  }
  pushCurrent();

  return {
    headers: keyOrder,
    rows: blocks.map((b) => keyOrder.map((k) => b[k] ?? '')),
  };
}

function flattenJsonRow(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flattenJsonRow(v as Record<string, unknown>, key));
    } else if (Array.isArray(v)) {
      out[key] = JSON.stringify(v);
    } else {
      out[key] = v === null || v === undefined ? '' : String(v);
    }
  }
  return out;
}

export function inferColumnType(values: string[]): Exclude<ColumnType, 'auto'> {
  const nonEmpty = values.map((v) => v.trim()).filter(Boolean).slice(0, 500);
  if (nonEmpty.length === 0) return 'text';

  const checkAll = (fn: (s: string) => boolean) => nonEmpty.every(fn);
  const checkMost = (fn: (s: string) => boolean) => nonEmpty.filter(fn).length / nonEmpty.length >= 0.9;

  if (checkAll((s) => /^(true|false|yes|no)$/i.test(s))) return 'boolean';
  if (checkMost((s) => /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/.test(s) || /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s))) {
    return 'date';
  }
  if (checkMost((s) => /^-?\$[\d,]+(?:\.\d+)?$/.test(s))) return 'currency';
  if (checkMost((s) => /^-?\d+(?:\.\d+)?%$/.test(s))) return 'percent';
  if (checkMost((s) => /^-?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(s))) return 'scientific';
  if (checkMost((s) => {
    if (/^0\d+$/.test(s) && s.length > 1) return false; // Preserve leading-zero IDs
    return /^-?\d{1,3}(?:,\d{3})*$|^-?\d+$/.test(s);
  })) return 'integer';
  if (checkMost((s) => /^-?(?:\d{1,3}(?:,\d{3})*|\d+)\.\d+$/.test(s) || /^-?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(s))) {
    return 'decimal';
  }
  return 'text';
}

export function coerceCellValue(raw: string, type: ColumnType): string | number | boolean | Date {
  const s = raw.trim();
  if (!s) return '';
  if (type === 'text' || type === 'auto') return raw;
  if (type === 'boolean') return /^(true|yes|1)$/i.test(s);
  if (type === 'currency') {
    const n = Number(s.replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : raw;
  }
  if (type === 'percent') {
    const n = Number(s.replace(/[%,\s]/g, ''));
    return Number.isFinite(n) ? n / 100 : raw;
  }
  if (type === 'integer' || type === 'decimal' || type === 'scientific') {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : raw;
  }
  if (type === 'date') {
    const dt = new Date(s);
    return Number.isNaN(dt.getTime()) ? raw : dt;
  }
  return raw;
}

export function parseTextToSheet(
  rawText: string,
  sourceName: string,
  options: ParseOptions,
  sheetId: string,
  existingSheetNames: Set<string>,
): ParsedSheetData {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const allLines = normalized.split('\n');
  let skippedLines = 0;

  const usableLines: string[] = [];
  for (let i = 0; i < allLines.length; i += 1) {
    if (i < options.skipLeadingLines) {
      skippedLines += 1;
      continue;
    }
    const line = allLines[i];
    if (options.ignoreComments && options.commentPrefix && line.trimStart().startsWith(options.commentPrefix)) {
      skippedLines += 1;
      continue;
    }
    usableLines.push(line);
  }

  const detected = options.format === 'auto'
    ? detectFormat(usableLines)
    : { format: options.format, confidence: 'high' as const };

  let headers: string[] = [];
  let rows: string[][] = [];

  if (detected.format === 'keyvalue') {
    const kv = parseKeyValueBlocks(usableLines, options.trimCells);
    headers = kv.headers.length > 0 ? kv.headers : ['Key', 'Value'];
    rows = kv.rows;
  } else if (detected.format === 'jsonl') {
    const objs: Array<Record<string, string>> = [];
    const keyOrder: string[] = [];
    const seen = new Set<string>();
    for (const l of usableLines) {
      if (!l.trim()) continue;
      try {
        const parsed = JSON.parse(l) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        const flat = flattenJsonRow(parsed);
        objs.push(flat);
        for (const k of Object.keys(flat)) {
          if (!seen.has(k)) {
            seen.add(k);
            keyOrder.push(k);
          }
        }
      } catch {
        skippedLines += 1;
      }
    }
    headers = keyOrder;
    rows = objs.map((o) => keyOrder.map((k) => o[k] ?? ''));
  } else if (detected.format === 'lines') {
    const filtered = options.dropBlankRows ? usableLines.filter((l) => l.trim().length > 0) : usableLines;
    headers = ['Line', 'Text'];
    rows = filtered.map((l, idx) => [String(idx + 1), options.trimCells ? l.trim() : l]);
  } else {
    const filteredLines = usableLines.filter((l) => {
      if (options.dropBlankRows && !l.trim()) return false;
      if (detected.format === 'pipe' && isMarkdownSeparatorLine(l)) {
        skippedLines += 1;
        return false;
      }
      return true;
    });

    const useDoubleSpace =
      detected.format === 'whitespace'
      && filteredLines.filter((l) => l.trim().split(/\s{2,}/).filter(Boolean).length >= 2).length
        >= Math.max(1, Math.floor(filteredLines.length * 0.6));

    const matrix = filteredLines.map((line) => {
      let cells: string[];
      if (detected.format === 'tsv') cells = splitDelimitedLine(line, '\t');
      else if (detected.format === 'csv') cells = splitDelimitedLine(line, ',');
      else if (detected.format === 'semicolon') cells = splitDelimitedLine(line, ';');
      else if (detected.format === 'pipe') {
        cells = splitDelimitedLine(line, '|');
        if (line.trim().startsWith('|') && cells[0].trim() === '') cells.shift();
        if (line.trim().endsWith('|') && cells[cells.length - 1].trim() === '') cells.pop();
      } else {
        cells = useDoubleSpace
          ? line.trim().split(/\s{2,}/)
          : line.trim().split(/\s+/);
      }
      return options.trimCells ? cells.map((c) => c.trim()) : cells;
    });

    const maxCols = Math.max(1, ...matrix.map((r) => r.length));
    const padded = matrix.map((r) => (r.length < maxCols ? [...r, ...new Array(maxCols - r.length).fill('')] : r));

    if (options.hasHeader && padded.length > 0) {
      headers = padded[0].map((h, i) => h || `Column ${i + 1}`);
      rows = padded.slice(1);
      if (options.skipRepeatedHeaders) {
        const headerSig = headers.map((h) => h.toLowerCase().trim()).join('\u0000');
        rows = rows.filter((r) => {
          const isDup = r.map((c) => c.toLowerCase().trim()).join('\u0000') === headerSig;
          if (isDup) skippedLines += 1;
          return !isDup;
        });
      }
    } else {
      headers = Array.from({ length: maxCols }, (_, i) => `Column ${i + 1}`);
      rows = padded;
    }
  }

  const columnTypes: ColumnType[] = headers.map((_, colIdx) =>
    inferColumnType(rows.map((r) => r[colIdx] ?? '')),
  );

  return {
    id: sheetId,
    sourceName,
    sheetName: sanitizeSheetName(sourceName, existingSheetNames),
    detectedFormat: detected.format,
    confidence: detected.confidence,
    headers,
    rows,
    columnTypes,
    includedColumns: headers.map(() => true),
    skippedLines,
  };
}

export function applyHeaderTransform(header: string, mode: 'trim' | 'snake' | 'title'): string {
  const trimmed = header.trim().replace(/\s+/g, ' ');
  if (mode === 'trim') return trimmed;
  if (mode === 'snake') {
    return trimmed
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase() || 'column';
  }
  return trimmed
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function buildMatcher(pattern: string, useRegex: boolean): { test: (s: string) => boolean; error: string | null } {
  if (!pattern) return { test: () => false, error: null };
  if (useRegex) {
    try {
      const re = new RegExp(pattern, 'i');
      return { test: (s) => re.test(s), error: null };
    } catch (err) {
      return { test: () => false, error: err instanceof Error ? err.message : 'Invalid regex pattern.' };
    }
  }
  const needle = pattern.toLowerCase();
  return { test: (s) => s.toLowerCase().includes(needle), error: null };
}

export function hasActiveTransforms(pipeline: TransformPipeline): boolean {
  return Boolean(
    pipeline.dedupeMode !== 'none'
    || pipeline.dropPattern.trim()
    || pipeline.keepPattern.trim()
    || pipeline.findText.length > 0
    || pipeline.splitCol >= 0
    || (pipeline.mergeColA >= 0 && pipeline.mergeColB >= 0),
  );
}

export function applyTransforms(sheet: ParsedSheetData, pipeline: TransformPipeline): TransformResult {
  let headers = [...sheet.headers];
  let columnTypes = [...sheet.columnTypes];
  let includedColumns = [...sheet.includedColumns];
  let derivedColFlags = headers.map(() => false);
  let rows = sheet.rows.map((r) => [...r]);
  let sourceRowIndices = sheet.rows.map((_, i) => i);

  const origRowCount = rows.length;
  const origColCount = headers.length;
  let removedByDrop = 0;
  let removedByKeep = 0;
  let removedByDedupe = 0;
  let replacedCells = 0;
  let splitAdded = 0;
  let mergeAdded = 0;
  let error: string | null = null;

  // 1. Find & replace
  if (pipeline.findText.length > 0) {
    let re: RegExp | null = null;
    if (pipeline.findUseRegex) {
      try {
        re = new RegExp(pipeline.findText, 'g');
      } catch (err) {
        error = `Find regex error: ${err instanceof Error ? err.message : 'Invalid regex'}`;
      }
    }
    if (!error) {
      rows = rows.map((row) =>
        row.map((cell, cIdx) => {
          if (pipeline.findCol >= 0 && cIdx !== pipeline.findCol) return cell;
          const next = re
            ? cell.replace(re, pipeline.replaceText)
            : cell.split(pipeline.findText).join(pipeline.replaceText);
          if (next !== cell) replacedCells += 1;
          return next;
        }),
      );
    }
  }

  // 2. Drop matching rows
  if (pipeline.dropPattern.trim()) {
    const matcher = buildMatcher(pipeline.dropPattern.trim(), pipeline.dropUseRegex);
    if (matcher.error) {
      error = error ?? `Drop regex error: ${matcher.error}`;
    } else {
      const keptRows: string[][] = [];
      const keptIdx: number[] = [];
      rows.forEach((row, i) => {
        if (matcher.test(row.join('\t'))) {
          removedByDrop += 1;
        } else {
          keptRows.push(row);
          keptIdx.push(sourceRowIndices[i]);
        }
      });
      rows = keptRows;
      sourceRowIndices = keptIdx;
    }
  }

  // 3. Keep matching rows
  if (pipeline.keepPattern.trim()) {
    const matcher = buildMatcher(pipeline.keepPattern.trim(), pipeline.keepUseRegex);
    if (matcher.error) {
      error = error ?? `Keep regex error: ${matcher.error}`;
    } else {
      const keptRows: string[][] = [];
      const keptIdx: number[] = [];
      rows.forEach((row, i) => {
        if (matcher.test(row.join('\t'))) {
          keptRows.push(row);
          keptIdx.push(sourceRowIndices[i]);
        } else {
          removedByKeep += 1;
        }
      });
      rows = keptRows;
      sourceRowIndices = keptIdx;
    }
  }

  // 4. Deduplicate rows
  if (pipeline.dedupeMode !== 'none') {
    const seen = new Set<string>();
    const keptRows: string[][] = [];
    const keptIdx: number[] = [];
    const colIdx = pipeline.dedupeCol >= 0 && pipeline.dedupeCol < headers.length ? pipeline.dedupeCol : 0;
    rows.forEach((row, i) => {
      const key = pipeline.dedupeMode === 'column'
        ? (row[colIdx] ?? '').trim().toLowerCase()
        : row.map((c) => c.trim().toLowerCase()).join('\u0000');
      if (seen.has(key)) {
        removedByDedupe += 1;
      } else {
        seen.add(key);
        keptRows.push(row);
        keptIdx.push(sourceRowIndices[i]);
      }
    });
    rows = keptRows;
    sourceRowIndices = keptIdx;
  }

  // 5. Split column by delimiter
  if (
    pipeline.splitCol >= 0
    && pipeline.splitCol < headers.length
    && pipeline.splitDelim.length > 0
  ) {
    const colIdx = pipeline.splitCol;
    const delim = pipeline.splitDelim;
    const partsPerRow = rows.map((r) => (r[colIdx] ?? '').split(delim).map((p) => p.trim()));
    const maxParts = Math.min(8, Math.max(2, ...partsPerRow.map((p) => p.length)));
    const baseName = headers[colIdx] || `Column ${colIdx + 1}`;
    const newHeaders = Array.from({ length: maxParts }, (_, k) => `${baseName}_${k + 1}`);
    const newTypes: ColumnType[] = newHeaders.map((_, k) =>
      inferColumnType(partsPerRow.map((p) => p[k] ?? '')),
    );
    const newInc = newHeaders.map(() => true);
    const newDerived = newHeaders.map(() => true);

    if (pipeline.splitKeepOriginal) {
      headers = [...headers, ...newHeaders];
      columnTypes = [...columnTypes, ...newTypes];
      includedColumns = [...includedColumns, ...newInc];
      derivedColFlags = [...derivedColFlags, ...newDerived];
      rows = rows.map((r, i) => [
        ...r,
        ...Array.from({ length: maxParts }, (_, k) => partsPerRow[i][k] ?? ''),
      ]);
      splitAdded = maxParts;
    } else {
      headers = [...headers.slice(0, colIdx), ...newHeaders, ...headers.slice(colIdx + 1)];
      columnTypes = [...columnTypes.slice(0, colIdx), ...newTypes, ...columnTypes.slice(colIdx + 1)];
      includedColumns = [...includedColumns.slice(0, colIdx), ...newInc, ...includedColumns.slice(colIdx + 1)];
      derivedColFlags = [...derivedColFlags.slice(0, colIdx), ...newDerived, ...derivedColFlags.slice(colIdx + 1)];
      rows = rows.map((r, i) => [
        ...r.slice(0, colIdx),
        ...Array.from({ length: maxParts }, (_, k) => partsPerRow[i][k] ?? ''),
        ...r.slice(colIdx + 1),
      ]);
      splitAdded = maxParts - 1;
    }
  }

  // 6. Merge two columns
  if (
    pipeline.mergeColA >= 0
    && pipeline.mergeColB >= 0
    && pipeline.mergeColA < headers.length
    && pipeline.mergeColB < headers.length
  ) {
    const a = pipeline.mergeColA;
    const b = pipeline.mergeColB;
    const sep = pipeline.mergeSep;
    const name = pipeline.mergeNewName.trim() || `${headers[a]}_${headers[b]}`;
    const mergedVals = rows.map((r) => {
      const va = (r[a] ?? '').trim();
      const vb = (r[b] ?? '').trim();
      if (!va && !vb) return '';
      if (!va) return vb;
      if (!vb) return va;
      return `${va}${sep}${vb}`;
    });
    headers = [...headers, name];
    columnTypes = [...columnTypes, inferColumnType(mergedVals)];
    includedColumns = [...includedColumns, true];
    derivedColFlags = [...derivedColFlags, true];
    rows = rows.map((r, i) => [...r, mergedVals[i]]);
    mergeAdded = 1;
  }

  return {
    sheet: {
      ...sheet,
      headers,
      columnTypes,
      includedColumns,
      rows,
    },
    sourceRowIndices,
    origRowCount,
    origColCount,
    removedByDrop,
    removedByKeep,
    removedByDedupe,
    replacedCells,
    splitAdded,
    mergeAdded,
    derivedColFlags,
    error,
  };
}

function calcMedian(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function profileColumn(name: string, index: number, values: string[], declaredType: ColumnType): ColumnProfile {
  const resolvedType: Exclude<ColumnType, 'auto'> = declaredType === 'auto' ? inferColumnType(values) : declaredType;
  const totalRows = values.length;
  const trimmed = values.map((v) => v.trim());
  const nonEmpty = trimmed.filter(Boolean);
  const missingCount = totalRows - nonEmpty.length;
  const missingPct = totalRows > 0 ? (missingCount / totalRows) * 100 : 0;

  const freq = new Map<string, number>();
  let leadingZeroCount = 0;
  for (const v of nonEmpty) {
    freq.set(v, (freq.get(v) ?? 0) + 1);
    if (/^0\d+$/.test(v) && v.length > 1) leadingZeroCount += 1;
  }
  const uniqueCount = freq.size;
  const topSamples = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([value, count]) => ({ value, count }));

  const profile: ColumnProfile = {
    name,
    index,
    type: resolvedType,
    totalRows,
    nonEmptyCount: nonEmpty.length,
    missingCount,
    missingPct,
    uniqueCount,
    leadingZeroCount,
    topSamples,
  };

  if (
    resolvedType === 'integer'
    || resolvedType === 'decimal'
    || resolvedType === 'scientific'
    || resolvedType === 'currency'
    || resolvedType === 'percent'
  ) {
    const nums = nonEmpty
      .map((v) => coerceCellValue(v, resolvedType))
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .sort((a, b) => a - b);
    if (nums.length > 0) {
      profile.min = nums[0];
      profile.max = nums[nums.length - 1];
      profile.mean = nums.reduce((s, n) => s + n, 0) / nums.length;
      profile.median = calcMedian(nums);
    }
  }

  return profile;
}

export function serializeDelimited(sheet: ParsedSheetData, delimiter: ',' | '\t'): string {
  const idxs = sheet.includedColumns.map((inc, i) => (inc ? i : -1)).filter((i) => i >= 0);
  const esc = (v: string) => {
    if (delimiter === '\t') return v.replace(/[\t\r\n]/g, ' ');
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const headerLine = idxs.map((i) => esc(sheet.headers[i])).join(delimiter);
  const dataLines = sheet.rows.map((r) => idxs.map((i) => esc(r[i] ?? '')).join(delimiter));
  return [headerLine, ...dataLines].join('\n');
}

export function serializeJson(sheet: ParsedSheetData): string {
  const idxs = sheet.includedColumns.map((inc, i) => (inc ? i : -1)).filter((i) => i >= 0);
  const objects = sheet.rows.map((r) => {
    const obj: Record<string, unknown> = {};
    for (const i of idxs) {
      const val = coerceCellValue(r[i] ?? '', sheet.columnTypes[i] ?? 'text');
      obj[sheet.headers[i]] = val instanceof Date ? val.toISOString().slice(0, 10) : val;
    }
    return obj;
  });
  return JSON.stringify(objects, null, 2);
}

export const SAMPLE_OUTPUTS = {
  hpc: {
    name: 'slurm_results.txt',
    text: [
      '# Job export generated on cluster',
      'JobID       JobName          State      Elapsed     MaxRSS     ExitCode',
      '4829101     train_baseline   COMPLETED  00:14:22    18.4G      0:0',
      '4829102     eval_holdout     COMPLETED  00:06:08    9.1G       0:0',
      '4829103     ablation_v2      FAILED     00:02:19    4.2G       1:0',
      '4829104     ablation_v3      COMPLETED  00:18:45    21.7G      0:0',
      '4829104     ablation_v3      COMPLETED  00:18:45    21.7G      0:0',
    ].join('\n'),
  },
  stats: {
    name: 'model_metrics.tsv',
    text: [
      'gene_id\tsymbol\tdnds_diff\tp_value\tfdr\tsignificant',
      'Rv0667\trpoB\t1.84\t2.1e-6\t4.2e-4\ttrue',
      'Rv1908c\tkatG\t1.62\t1.3e-4\t1.1e-2\ttrue',
      'Rv3795\tembB\t0.91\t0.184\t0.412\tfalse',
      'Rv0005\tgyrB\t1.47\t8.4e-4\t2.9e-2\ttrue',
    ].join('\n'),
  },
  kv: {
    name: 'receipts_log.txt',
    text: [
      'Store: H-E-B',
      'Date: 2026-12-18',
      'Items: 14',
      'Total: $68.42',
      '',
      'Store: Costco',
      'Date: 2026-12-20',
      'Items: 9',
      'Total: $124.19',
      '',
      'Store: Local Market',
      'Date: 2026-12-22',
      'Items: 6',
      'Total: $29.50',
    ].join('\n'),
  },
  jsonl: {
    name: 'pipeline_events.jsonl',
    text: [
      '{"ts":"2026-12-24","stage":"align","sample_id":"00142","status":"ok","metrics":{"reads":14200,"q30":0.94}}',
      '{"ts":"2026-12-24","stage":"call","sample_id":"00142","status":"ok","metrics":{"reads":14180,"q30":0.93}}',
      '{"ts":"2026-12-24","stage":"align","sample_id":"00208","status":"warn","metrics":{"reads":9820,"q30":0.81}}',
      '{"ts":"2026-12-25","stage":"summary","sample_id":"00208","status":"ok","metrics":{"reads":9820,"q30":0.89}}',
    ].join('\n'),
  },
};
