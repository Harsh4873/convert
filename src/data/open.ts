import type { FileItem, Reading } from '../types';
import { decode, looksBinary } from '../lib/encoding';
import { decodeEntities, tablesFromHtml } from '../lib/html';
import { START_READING } from '../lib/read';
import { splitCells } from '../lib/cells';
import { readXlsx } from '../lib/xlsx-read';
import { gunzip, unzip } from '../lib/zip';

export interface Opened { files: FileItem[]; problems: string[] }

const MOST_IN_ZIP = 40;
const LARGEST = 400_000_000;

export const newId = (letter: string) => `${letter}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Excel already says what is a number, so 1,234 there never means 1.234. */
const CELL_READING: Reading = { ...START_READING, decimal: 'point', comment: '' };
export const startReading = (file: Pick<FileItem, 'cells'>) => (file.cells ? CELL_READING : START_READING);

export const newFile = (name: string, content: Pick<FileItem, 'text' | 'bytes' | 'cells' | 'sheet'>, size: number): FileItem => (
  { id: newId('f'), name, size, reading: startReading(content), steps: [], columns: [], order: [], ...content }
);

/** Tables in a Word document. */
export function tablesFromWord(xml: string): string[][][] {
  return [...xml.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)].map(([, table]) => {
    const rows = [...table.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(([, row]) => [...row.matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].flatMap(([, cell]) => {
      const text = [...cell.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map(([, line]) => [...line.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g)].map((part) => (part[1] === undefined ? (part[0] === '<w:br/>' ? '\n' : ' ') : decodeEntities(part[1]))).join('')).join('\n').trim();
      const across = Number(/<w:gridSpan w:val="(\d+)"/.exec(cell)?.[1] ?? 1);
      return [text, ...Array.from({ length: Math.min(across, 100) - 1 }, () => '')];
    }));
    const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
    return rows.map((row) => [...row, ...Array.from({ length: width - row.length }, () => '')]);
  }).filter((rows) => rows.length > 1);
}

const starts = (bytes: Uint8Array, ...values: number[]) => values.every((value, index) => bytes[index] === value);
const message = (error: unknown) => (error instanceof Error ? error.message : 'It couldn’t be opened.');

/** Open anything Convert can read, looking at what is inside rather than at the end of its name. */
export async function openBuffer(name: string, buffer: ArrayBuffer, inside = false): Promise<Opened> {
  const none = (problem: string): Opened => ({ files: [], problems: [`${name}: ${problem}`] });
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) return none('there is nothing in this file.');
  if (bytes.length > LARGEST) return none('this file is too large to open in a browser.');
  try {
    if (starts(bytes, 0x50, 0x4b, 3, 4)) {
      const packed = unzip(buffer);
      const has = (path: string) => packed.names.includes(path);
      if (packed.names.some((path) => /^xl\/workbook\.(?:xml|bin)$/.test(path)) || (has('[Content_Types].xml') && packed.names.some((path) => /workbook\.xml$/.test(path)))) {
        const sheets = await readXlsx(buffer);
        if (sheets.length === 0) return none('every sheet in this workbook is empty.');
        const base = name.replace(/\.[^.]+$/, '');
        return { files: sheets.map((sheet) => newFile(sheets.length > 1 ? `${base}, ${sheet.name}` : name, { cells: sheet.cells, ...(sheets.length > 1 ? { sheet: sheet.name } : {}) }, bytes.length)), problems: [] };
      }
      if (has('word/document.xml')) {
        const tables = tablesFromWord(new TextDecoder().decode((await packed.read('word/document.xml'))!));
        if (tables.length === 0) return none('there is no table in this document.');
        return { files: tables.map((cells, index) => newFile(tables.length > 1 ? `${name.replace(/\.[^.]+$/, '')}, table ${index + 1}` : name, { cells }, bytes.length)), problems: [] };
      }
      if (packed.names.some((path) => path.endsWith('.iwa'))) return none('this is an Apple Numbers file. Export it from Numbers as Excel or CSV, then add that.');
      if (has('content.xml') && has('mimetype')) return none('this is an OpenDocument file. Save it as .xlsx or .csv, then add that.');
      if (has('ppt/presentation.xml')) return none('this is a presentation. Copy the table out of it and paste it here.');
      if (inside) return none('a zip inside a zip isn’t opened.');
      const names = packed.names.filter((path) => !path.endsWith('/') && !/(?:^|\/)(?:__MACOSX|\.)/.test(path));
      const opened: Opened = { files: [], problems: [] };
      for (const path of names.slice(0, MOST_IN_ZIP)) {
        const data = (await packed.read(path))!;
        const next = await openBuffer(path.slice(path.lastIndexOf('/') + 1), data.slice().buffer as ArrayBuffer, true);
        opened.files.push(...next.files);
        opened.problems.push(...next.problems);
      }
      if (names.length > MOST_IN_ZIP) opened.problems.push(`${name}: only the first ${MOST_IN_ZIP} files were opened.`);
      if (names.length === 0) return none('there is nothing in this zip.');
      return opened;
    }
    if (starts(bytes, 0x1f, 0x8b)) return openBuffer(name.replace(/\.gz$/i, ''), (await gunzip(buffer)).slice().buffer as ArrayBuffer, true);
  } catch (error) {
    const problem = message(error);
    return none(problem[0].toLowerCase() + problem.slice(1));
  }
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) return none('this is an older Excel file (.xls) or one with a password. Save it as .xlsx without a password, then add that.');
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46)) return none('this is a PDF. Open it, copy the table and paste it here.');
  if (looksBinary(buffer)) return none('this isn’t a text or Excel file.');
  const { text, encoding, sure } = decode(buffer);
  if (!text.trim()) return none('there is nothing in this file.');
  return { files: [newFile(name, { text, ...(encoding === 'utf-8' && sure ? {} : { bytes: buffer }) }, bytes.length)], problems: [] };
}

export async function openFiles(list: Iterable<File>): Promise<Opened> {
  const opened: Opened = { files: [], problems: [] };
  for (const file of list) {
    try {
      const next = await openBuffer(file.name, await file.arrayBuffer());
      opened.files.push(...next.files);
      opened.problems.push(...next.problems);
    } catch {
      // A folder dropped on the page can't be read as a file.
      opened.problems.push(`${file.name}: this couldn’t be read.`);
    }
  }
  return opened;
}

const quote = (cell: string) => (/["\t\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);

/** What to read from a paste. A table copied from a web page keeps its cells better in its other form. */
export function pastedText(text: string, html: string): string {
  if (!html) return text;
  const tables = tablesFromHtml(html).filter((table) => table.rows.length > 1 && table.rows.some((row) => row.length > 1));
  if (tables.length === 0) return text;
  const table = tables.reduce((best, item) => (item.rows.length > best.rows.length ? item : best));
  const width = Math.max(...table.rows.map((row) => row.length));
  const rows = splitCells(text.replace(/\r?\n$/, ''), '\t');
  if (rows.length === table.rows.length && rows.every((row) => row.cells.length === width)) return text;
  return table.rows.map((row) => row.map(quote).join('\t')).join('\n');
}
