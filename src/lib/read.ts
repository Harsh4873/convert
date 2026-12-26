import type { Column, Layout, Reading, Table } from '../types';
import { isBlankLine, linesOf, splitCells, type Line } from './cells';
import { tablesFromHtml } from './html';
import { readJson, tableFromJson } from './json';
import { cutAligned, findEdges, isDashes, latexShare, pairShare, readLatex, readPairs, ruledBlocks } from './layouts';
import { findLog, readLog, readPattern } from './logs';
import { readMoney, readNumber, readPercent } from './numbers';
import { readDate, readTime } from './when';

export const START_READING: Reading = {
  layout: null, separator: null, pattern: '{Time} {Message}', part: null, names: null, skip: null, comment: '#', quotes: true, trim: true, blanks: true, decimal: null, dates: null, encoding: null,
};

export type Why = 'skipped' | 'above' | 'comment' | 'rule' | 'repeat' | 'below' | 'unread';
export interface LeftOut { line: number; why: Why }

export interface ReadResult {
  table: Table;
  used: { layout: Layout; separator: string | null; names: boolean; skip: number; part: string | null };
  /** The tables to choose from when a file holds several. */
  parts: Array<{ id: string; name: string }>;
  leftOut: LeftOut[];
  /** Things worth checking, in plain words. */
  notes: string[];
  /** The line each row starts on, or empty when the text has no lines to point at. */
  lines: number[];
  /** The line the names were taken from. */
  namesLine: number | null;
  /** Whether the first row could hold the names, so the choice makes sense. */
  canName: boolean;
  /** A column where every cell is a different thing, such as the values in a list of settings. */
  mixed: string | null;
}

const SAMPLE = 120_000;
const isValue = (cell: string) => readNumber(cell) !== null || readMoney(cell) !== null || readPercent(cell) !== null || readDate(cell) !== null || readTime(cell) !== null || /^(?:true|false)$/i.test(cell.trim());

/** Cut a line at spaces, keeping quoted words together. */
const cutSpaces = (line: string, wide: boolean): string[] => (wide ? line.trim().split(/\s{2,}/) : (line.trim().match(/"[^"]*"(?=\s|$)|\S+/g) ?? ['']).map((cell) => cell.replace(/^"(.*)"$/, '$1')));

/** The most common number of cells in a row, ignoring rows with only one. */
function usualWidth(rows: readonly Line[]): number {
  const counts = new Map<number, number>();
  for (const { cells } of rows) if (cells.length > 1) counts.set(cells.length, (counts.get(cells.length) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 1;
}

const WEIGHTS: Array<[string, number]> = [['\t', 1.3], ['|', 1.08], [';', 1.06], [',', 1]];

function findSeparator(sample: string, quotes: boolean): { separator: string; share: number } | null {
  const told = /^sep=(.)\s*[\r\n]/i.exec(sample);
  if (told) return { separator: told[1], share: 1 };
  let best: { separator: string; share: number; score: number } | null = null;
  for (const [separator, weight] of WEIGHTS) {
    if (!sample.includes(separator)) continue;
    const rows = splitCells(sample, separator, quotes, 400).filter((row) => !isBlankLine(row));
    const width = usualWidth(rows);
    if (width < 2) continue;
    const from = rows.findIndex((row) => row.cells.length === width);
    const table = rows.slice(from);
    const share = table.filter((row) => row.cells.length === width).length / table.length;
    if (share < 0.6 || (table.length < 2 && rows.length > 1)) continue;
    // Two parts around a comma is how sentences look too.
    const pairs = table.filter((row) => row.cells.length === 2);
    if (separator === ',' && width === 2 && pairs.every((row) => row.cells[1].startsWith(' ') && !isValue(row.cells[1]))) {
      const words = pairs.reduce((sum, row) => sum + row.cells[1].trim().split(/\s+/).length, 0) / pairs.length;
      const small = pairs.filter((row) => /^ +\p{Ll}/u.test(row.cells[1])).length;
      if (share < 0.95 || words > 3 || small > pairs.length / 2) continue;
    }
    const score = share * (1 + Math.log2(width) * 0.15) * weight;
    if (!best || score > best.score) best = { separator, share, score };
  }
  return best;
}

/** Spaces between columns, in the simplest way that fits. */
function findSpaces(lines: readonly string[]): { layout: Layout; separator: string | null } | null {
  const filled = lines.filter((line) => line.trim()).slice(0, 400);
  if (filled.length < 2) return null;
  if (filled.slice(0, 6).some(isDashes)) return { layout: 'aligned', separator: null };
  const share = (cut: (line: string) => string[]) => {
    const widths = filled.map((line) => cut(line).length);
    const width = usualWidth(filled.map((line, index) => ({ cells: Array(widths[index]).fill(''), line: index })));
    return { width, share: widths.filter((item) => item === width).length / filled.length, first: widths[0] === width };
  };
  const loose = share((line) => cutSpaces(line, false));
  const wide = share((line) => cutSpaces(line, true));
  const gaps = filled.filter((line) => /\S\s{2,}\S/.test(line)).length >= filled.length * 0.5;
  const typed = () => {
    const rows = filled.slice(1).map((line) => cutSpaces(line, false));
    return Array.from({ length: loose.width }, (_, column) => rows.filter((row) => row[column] !== undefined && isValue(row[column])).length >= rows.length * 0.8).some(Boolean);
  };
  if (loose.width >= 2 && loose.share >= 0.95 && loose.first && (gaps || typed())) return { layout: 'separated', separator: ' ' };
  const edges = gaps ? findEdges(filled, true) : null;
  if (edges && edges.length >= 2 && (wide.width <= edges.length || wide.share < 0.9)) return { layout: 'aligned', separator: null };
  if (wide.width >= 2 && wide.share >= 0.8) return { layout: 'separated', separator: '  ' };
  return edges ? { layout: 'aligned', separator: null } : null;
}

/** Work out how a text is laid out. */
export function detect(text: string, comment = '#', quotes = true): { layout: Layout; separator: string | null } {
  const cut = text.length > SAMPLE ? text.lastIndexOf('\n', SAMPLE) : text.length;
  const sample = text.slice(0, cut > 0 ? cut : SAMPLE);
  const lines = linesOf(sample);
  const filled = lines.filter((line) => line.trim());
  if (filled.length === 0) return { layout: 'lines', separator: null };
  if (/^\s*[[{]/.test(text) && readJson(text)) return { layout: 'json', separator: null };
  if (/<table\b/i.test(sample) && tablesFromHtml(text).length > 0) return { layout: 'html', separator: null };
  if (/^sep=./i.test(sample)) return { layout: 'separated', separator: findSeparator(sample, quotes)?.separator ?? ',' };
  if (ruledBlocks(lines).some((block) => block.rows.length > 1 && block.rows[0].cells.length > 0)) return { layout: 'ruled', separator: null };
  if (/\\begin\{(?:tabular|longtable|table)/.test(sample) || latexShare(lines) >= 0.6) return { layout: 'latex', separator: null };
  if (findLog(filled.slice(0, 400))) return { layout: 'log', separator: null };

  const said = filled.filter((line) => !comment || !line.trimStart().startsWith(comment));
  const data = said.length > 0 ? said : filled;
  const pairs = pairShare(data);
  if (pairs >= 0.85) return { layout: 'pairs', separator: null };
  const found = findSeparator(data.join('\n'), quotes);
  if (found) return { layout: 'separated', separator: found.separator };
  const spaced = findSpaces(data);
  if (spaced) return spaced;
  return { layout: pairs >= 0.6 ? 'pairs' : 'lines', separator: null };
}

const shapeOf = (cell: string) => (/^\S+@\S+$/.test(cell.trim()) ? '@' : cell.trim().replace(/[\p{L}\d]/gu, 'x'));

/** The first row holds names when it reads differently from the rows under it. */
export function looksLikeNames(first: readonly string[], rest: readonly string[][]): boolean {
  const cells = first.map((cell) => cell.trim());
  const filled = cells.filter(Boolean);
  // Names repeated further down say nothing about what is under them.
  const sample = rest.slice(0, 200).filter((row) => row.some((cell, column) => cell.trim() !== cells[column]));
  if (filled.length === 0 || sample.length === 0) return false;
  const values = cells.map((cell) => Boolean(cell) && isValue(cell));
  const typedBelow = cells.map((_, column) => {
    const below = sample.map((row) => (row[column] ?? '').trim()).filter(Boolean);
    return below.length > 0 && below.filter(isValue).length >= below.length * 0.8;
  });
  if (cells.some((cell, column) => cell && !values[column] && typedBelow[column])) return true;
  // Years across the top are names too, as long as the numbers under them aren't years.
  const isYear = (cell: string) => /^(?:19|20)\d{2}$/.test(cell.trim());
  if (values.some(Boolean)) {
    return cells.every((cell, column) => !values[column] || (isYear(cell) && !sample.every((row) => isYear(row[column] ?? '')))) && values.filter(Boolean).length < cells.length;
  }
  // AB-104 over AB-105 is a list of codes, not a name.
  if (cells.some((cell, column) => /[\d#@/]/.test(cell) && sample.length > 1 && sample.every((row) => shapeOf(row[column] ?? '') === shapeOf(cell)))) return false;
  const lower = new Set(filled.map((cell) => cell.toLowerCase()));
  if (lower.size < filled.length) return false;
  // A name never turns up again as a value in its own column.
  const again = cells.filter((cell, column) => cell && sample.some((row) => (row[column] ?? '').trim() === cell)).length;
  return again === 0 || again < filled.length * 0.3;
}

/** Give every column a name of its own. */
export function makeColumns(names: readonly string[], width: number, rows: readonly string[][]): { columns: Column[]; doubled: string[] } {
  const used = new Map<string, number>();
  const doubled = new Set<string>();
  const columns = Array.from({ length: width }, (_, index) => {
    const given = (names[index] ?? '').replace(/\s+/g, ' ').trim();
    let name = given || `Column ${index + 1}`;
    if (!given && index === 0 && names.slice(1).some(Boolean) && rows.length > 0 && rows.every((row, at) => row[0] === String(at) || row[0] === String(at + 1))) name = 'Row';
    const before = used.get(name.toLowerCase());
    if (before) {
      if (given) doubled.add(name);
      let next = before + 1;
      while (used.has(`${name} ${next}`.toLowerCase())) next += 1;
      used.set(name.toLowerCase(), next);
      name = `${name} ${next}`;
    }
    used.set(name.toLowerCase(), Math.max(1, used.get(name.toLowerCase()) ?? 1));
    return { key: name, name };
  });
  return { columns, doubled: [...doubled] };
}

const list = (items: readonly (string | number)[], most = 5) => (items.length > most ? `${items.slice(0, most).join(', ')} and ${items.length - most} more` : items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : String(items[0]));

const FOOTER = /^\s*\(?\d[\d,]*\s+(?:rows?|records?|results?|entries|lines?)\b.*\)?\s*$/i;

interface Raw { rows: Line[]; leftOut: LeftOut[]; mixed?: boolean; names?: string[]; parts?: ReadResult['parts']; part?: string | null; separator?: string | null; notes?: string[]; named?: boolean; noLines?: boolean }

function readRaw(text: string, layout: Layout, separator: string | null, reading: Reading): Raw {
  const leftOut: LeftOut[] = [];
  const fixed = (read: { names: string[]; rows: string[][]; lines: number[]; unread: number[] }): Raw => ({
    names: read.names, rows: read.rows.map((cells, index) => ({ cells, line: read.lines[index] })), leftOut: read.unread.map((line) => ({ line, why: 'unread' })),
  });
  switch (layout) {
    case 'json': {
      const read = readJson(text);
      if (!read) return { rows: [], leftOut, notes: ['This isn’t JSON that can be read. Look for a missing bracket or comma.'] };
      const table = tableFromJson(read.value, reading.part);
      return {
        names: table.names, mixed: table.single, rows: table.rows.map((cells, index) => ({ cells, line: index + 1 })), leftOut: read.bad.map((line) => ({ line, why: 'unread' })), parts: table.parts, part: table.part, noLines: !read.many,
      };
    }
    case 'html': {
      const tables = tablesFromHtml(text);
      const parts = tables.length > 1 ? tables.map((table, index) => ({ id: String(index), name: `${table.name || `Table ${index + 1}`} (${table.rows.length} rows)` })) : [];
      const largest = tables.reduce((best, table, index) => (table.rows.length * table.rows[0].length > tables[best].rows.length * tables[best].rows[0].length ? index : best), 0);
      const part = tables[Number(reading.part ?? largest)] ? Number(reading.part ?? largest) : largest;
      const table = tables[part];
      if (!table) return { rows: [], leftOut, notes: ['There is no table in this page.'] };
      return { rows: table.rows.map((cells, index) => ({ cells, line: index + 1 })), leftOut, parts, part: String(part), named: table.names || undefined, noLines: true };
    }
    case 'log': {
      const read = readLog(linesOf(text));
      return read ? fixed(read) : { rows: linesOf(text).map((line, index) => ({ cells: [line], line: index + 1 })), names: ['Text'], leftOut, notes: ['The lines don’t follow a log format Convert knows. Describe them with a pattern instead.'] };
    }
    case 'pattern': {
      const read = readPattern(linesOf(text), reading.pattern);
      return read ? fixed(read) : { rows: [], leftOut, notes: ['Put each part you want in curly brackets, such as {Time} {Message}.'] };
    }
    case 'pairs': {
      const pairs = readPairs(linesOf(text), reading.comment);
      return { ...fixed(pairs), mixed: pairs.single };
    }
    case 'latex': {
      const read = readLatex(linesOf(text));
      return { rows: read.rows, leftOut: read.unread.map((line) => ({ line, why: 'rule' })) };
    }
    case 'ruled': {
      const lines = linesOf(text);
      const blocks = ruledBlocks(lines);
      if (blocks.length === 0) return { rows: lines.map((line, index) => ({ cells: line.split('|').map((cell) => cell.trim()), line: index + 1 })), leftOut };
      const parts = blocks.length > 1 ? blocks.map((block, index) => ({ id: String(index), name: `Table ${index + 1}, line ${block.from} (${block.rows.length} rows)` })) : [];
      const largest = blocks.reduce((best, block, index) => (block.rows.length > blocks[best].rows.length ? index : best), 0);
      const part = blocks[Number(reading.part ?? largest)] ? Number(reading.part ?? largest) : largest;
      const block = blocks[part];
      block.rules.forEach((line) => leftOut.push({ line, why: 'rule' }));
      lines.forEach((line, index) => { if (line.trim() && (index + 1 < block.from || index + 1 > block.to)) leftOut.push({ line: index + 1, why: index + 1 < block.from ? 'above' : 'below' }); });
      return { rows: block.rows, leftOut, parts, part: String(part), named: block.names || undefined };
    }
    case 'aligned': {
      const lines = linesOf(text);
      const skip = reading.skip ?? 0;
      const used = lines.map((line, index) => ({ line, at: index + 1 })).filter(({ line, at }) => {
        if (at <= skip || !line.trim()) return false;
        if (reading.comment && line.trimStart().startsWith(reading.comment)) { leftOut.push({ line: at, why: 'comment' }); return false; }
        if (isDashes(line)) { leftOut.push({ line: at, why: 'rule' }); return false; }
        return true;
      });
      const whole = lines.filter((line, index) => index >= skip && !(reading.comment && line.trimStart().startsWith(reading.comment)));
      const edges = findEdges(whole, reading.names !== false);
      return { rows: used.map(({ line, at }) => ({ cells: edges ? cutAligned(line, edges) : [line.trim()], line: at })), leftOut };
    }
    case 'lines': return { names: ['Text'], rows: linesOf(text).map((line, index) => ({ cells: [line], line: index + 1 })).filter(({ cells }) => cells[0].trim()), leftOut };
    default: {
      const used = separator ?? findSeparator(text.slice(0, SAMPLE), reading.quotes)?.separator ?? ',';
      if (used === ' ' || used === '  ') {
        return { rows: linesOf(text).map((line, index) => ({ cells: cutSpaces(line, used === '  '), line: index + 1 })), leftOut, separator: used };
      }
      const rows = splitCells(text, used, reading.quotes);
      if (/^sep=./i.test(text)) { rows.shift(); leftOut.push({ line: 1, why: 'rule' }); }
      return { rows, leftOut, separator: used };
    }
  }
}

/** Turn a text into a table, following any choices that were made and working out the rest. */
export function read(text: string, reading: Reading): ReadResult {
  const found = reading.layout === null || (reading.layout === 'separated' && reading.separator === null) ? detect(text, reading.comment, reading.quotes) : null;
  const layout = reading.layout ?? found!.layout;
  const separator = layout === 'separated' ? reading.separator ?? (found?.layout === 'separated' ? found.separator : null) : null;
  return finish(readRaw(text, layout, separator, reading), layout, reading);
}

/** Excel files come with their cells already apart. */
export const readCells = (cells: readonly string[][], reading: Reading): ReadResult => finish(
  { rows: cells.map((row, index) => ({ cells: row, line: index + 1 })), leftOut: [] }, 'separated', { ...reading, comment: '' },
);

function finish(raw: Raw, layout: Layout, reading: Reading): ReadResult {
  const { leftOut } = raw;
  const notes = raw.notes ?? [];
  const free = raw.names === undefined;
  let rows = raw.rows;
  let skip = 0;
  let first: Line | null = null;
  const separated = layout === 'separated';

  if (free) {
    rows = rows.filter((row) => !isBlankLine(row));
    if (reading.skip !== null) {
      skip = reading.skip;
      rows = rows.filter((row) => { if (row.line > skip) return true; leftOut.push({ line: row.line, why: 'skipped' }); return false; });
    }
    const starts = (row: Line) => Boolean(reading.comment) && row.cells[0].trimStart().startsWith(reading.comment);
    const bareRows = rows.filter((row) => !starts(row));
    const width = usualWidth((bareRows.length > 0 ? bareRows : rows).slice(0, 5000));

    if (separated && reading.comment && bareRows.length > 0) {
      // A line that starts with # is a comment, unless most lines do or it holds the names.
      const wide = rows.filter((row) => row.cells.length === width);
      const marked = wide.filter(starts).length;
      if (width === 1 || marked <= wide.length * 0.5) {
        const firstData = rows.findIndex((row) => !starts(row) && (row.cells.length === width || width === 1));
        const above = rows[firstData - 1];
        if (reading.names !== false && above && width > 1 && above.cells.length === width && starts(above)) {
          const bare = above.cells.map((cell, index) => (index === 0 ? cell.trimStart().slice(reading.comment.length).replace(/^#+/, '').trim() || reading.comment : cell));
          if (!bare.some(isValue)) first = { cells: bare, line: above.line };
        }
        rows = rows.filter((row) => { if (!starts(row)) return true; if (row !== above || !first) leftOut.push({ line: row.line, why: 'comment' }); return false; });
      }
    }

    if (reading.skip === null && width > 1 && !first) {
      // A title or a few details above the table have fewer cells than the table does.
      const from = rows.findIndex((row) => row.cells.length >= width || (width > 3 && row.cells.length >= width - 1 && row.cells.filter((cell) => cell.trim()).length > 2));
      if (from > 0 && from < rows.length - 1) {
        rows.slice(0, from).forEach((row) => leftOut.push({ line: row.line, why: 'above' }));
        skip = rows[from].line - 1;
        rows = rows.slice(from);
      }
    }
    while (rows.length > 1) {
      const last = rows[rows.length - 1];
      const only = last.cells.filter((cell) => cell.trim());
      const below = only.length === 1 && width > 2 && last.cells.length < width && last.cells.length === 1;
      if (!below && !(only.length === 1 && FOOTER.test(only[0]))) break;
      leftOut.push({ line: last.line, why: 'below' });
      rows = rows.slice(0, -1);
    }
  } else if (reading.skip) {
    skip = reading.skip;
    rows = rows.filter((row) => { if (row.line > skip) return true; leftOut.push({ line: row.line, why: 'skipped' }); return false; });
  }

  let names = raw.names ?? [];
  let hasNames = !free;
  if (free && !first && rows.length > 0) {
    hasNames = reading.names ?? raw.named ?? looksLikeNames(rows[0].cells, rows.slice(1, 201).map((row) => row.cells));
    if (hasNames) { [first] = rows; rows = rows.slice(1); }
  } else if (first) hasNames = true;
  if (first) {
    names = first.cells;
    const same = names.map((name) => name.trim()).join('\u0000');
    const before = rows.length;
    // Files joined end to end repeat their first line.
    if (names.length > 1) rows = rows.filter((row) => { if (row.cells.length !== names.length || row.cells[0].trim() !== names[0].trim() || row.cells.map((cell) => cell.trim()).join('\u0000') !== same) return true; leftOut.push({ line: row.line, why: 'repeat' }); return false; });
    if (rows.length < before) notes.push(`The names were repeated ${before - rows.length === 1 ? 'once' : `${before - rows.length} times`} further down. Those lines were left out.`);
  }

  let width = names.length;
  for (const row of rows) if (row.cells.length > width) width = row.cells.length;
  width = Math.max(1, width);
  if (free && names.length > 1 && rows.length > 0) {
    // R prints names for every column but the first.
    if (names.length === width - 1 && rows.every((row) => row.cells.length === width) && separated) names = ['', ...names];
    const long = rows.filter((row) => row.cells.length > names.length);
    if (long.length > 0) notes.push(`${long.length === 1 ? `Line ${long[0].line} has` : `Lines ${list(long.map((row) => row.line))} have`} more cells than there are names. A separator inside the text can cause that.`);
  }
  // Names often end with a separator that has nothing after it.
  if (width > 1 && !(names[width - 1] ?? '').trim() && rows.every((row) => !(row.cells[width - 1] ?? '').trim())) width -= 1;

  const cells = rows.map((row) => {
    const out = row.cells.length === width ? row.cells.slice() : Array.from({ length: width }, (_, index) => row.cells[index] ?? '');
    if (reading.trim) for (let index = 0; index < width; index += 1) out[index] = out[index].trim();
    return out;
  });
  const { columns, doubled } = makeColumns(names, width, cells);
  if (doubled.length > 0) notes.push(`More than one column is called ${list(doubled)}, so the later ones got a number.`);
  leftOut.sort((a, b) => a.line - b.line);
  return {
    table: { columns, rows: cells, ids: cells.map((_, index) => index) },
    used: { layout, separator: raw.separator ?? null, names: hasNames, skip, part: raw.part ?? null },
    parts: raw.parts ?? [], leftOut, notes, lines: raw.noLines ? [] : rows.map((row) => row.line), namesLine: raw.noLines || !first ? null : first.line, canName: free, mixed: raw.mixed ? columns[columns.length - 1].key : null,
  };
}
