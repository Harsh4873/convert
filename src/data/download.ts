import type { FileItem, Work } from '../types';
import type { Done } from '../lib/engine';
import { TYPES, htmlPreview, writeText } from '../lib/output';
import { aboutSheet, sheetOf, stackSheets, type Sheet } from '../lib/sheets';
import { writeXlsx } from '../lib/xlsx-write';
import { zip, type ZipFile } from '../lib/zip';

export interface Built {
  blob: Blob;
  name: string;
  notes: string[];
  rows: number;
  columns: number;
  sheets: number;
}

export const baseName = (name: string) => name.replace(/\.(?:gz|zip)$/i, '').replace(/\.[A-Za-z0-9]{1,8}$/, '').trim() || name;
export const sheetName = (file: FileItem) => file.sheet?.trim() || baseName(file.name);

/** The files a download is made from. */
export const chosenFiles = (work: Work, current: string | null) => (work.output.which === 'one' ? work.files.filter((file) => file.id === current) : work.files);

/** A name for the download when nobody has typed one. */
export function usualName(work: Work, current: string | null): string {
  const files = chosenFiles(work, current);
  if (files.length === 0) return 'table';
  const [first] = files;
  if (files.length === 1) return baseName(first.name);
  const books = new Set(files.filter((file) => file.sheet && file.name.includes(', ')).map((file) => file.name.split(', ')[0]));
  return books.size === 1 && files.every((file) => file.sheet && file.name.includes(', ')) ? [...books][0] : `${baseName(first.name)} and ${files.length - 1} more`;
}

// eslint-disable-next-line no-control-regex
export const safeName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120) || 'table';

/** Split a single table into one sheet per unique value in a chosen column. */
function splitSheetBy(sheet: Sheet, columnName: string): Sheet[] {
  const colIndex = sheet.columns.findIndex((column) => column.name === columnName);
  if (colIndex < 0) return [sheet];
  const at = sheet.at[colIndex];
  const groups = new Map<string, { label: string; rows: string[][] }>();
  for (const row of sheet.rows) {
    const label = row[at]?.trim() || 'Blank';
    const key = label.toLowerCase();
    const bucket = groups.get(key) ?? { label, rows: [] };
    bucket.rows.push(row);
    groups.set(key, bucket);
  }
  const ordered = [...groups.values()];
  if (ordered.length <= 1) return [sheet];
  const limited = ordered.length > 99
    ? [...ordered.slice(0, 99), { label: 'Other', rows: ordered.slice(99).flatMap((group) => group.rows) }]
    : ordered;
  return limited.map((group) => ({ ...sheet, name: group.label, rows: group.rows }));
}

/** The tables a download would hold, one for each sheet or file. */
export function sheetsFor(work: Work, current: string | null, done: (file: FileItem) => Done): Sheet[] {
  const files = chosenFiles(work, current);
  const sheets = files.map((file) => sheetOf(sheetName(file), done(file).view));
  const combined = work.output.which === 'stacked' && sheets.length > 1 ? [stackSheets(files.map((file, index) => ({ ...sheets[index], name: file.name })))] : sheets;
  if (work.output.splitBy && combined.length === 1) return splitSheetBy(combined[0], work.output.splitBy);
  return combined;
}

export async function buildDownload(work: Work, current: string | null, done: (file: FileItem) => Done, given = ''): Promise<Built> {
  const { output } = work;
  const files = chosenFiles(work, current);
  const sheets = sheetsFor(work, current, done);
  const base = safeName(given.trim() || usualName(work, current));
  const { ending, mime } = TYPES[output.type];
  const name = base.toLowerCase().endsWith(`.${ending}`) ? base : `${base}.${ending}`;
  const totals = { rows: sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0), columns: Math.max(0, ...sheets.map((sheet) => sheet.columns.length)), sheets: sheets.length };
  if (output.type === 'xlsx') {
    if (output.which === 'zip' && sheets.length > 1) {
      const used = new Set<string>();
      const notes: string[] = [];
      const packed: ZipFile[] = [];
      for (let index = 0; index < sheets.length; index += 1) {
        const sheet = sheets[index];
        const file = files[index];
        const all = output.about && !output.splitBy && file ? [sheet, aboutSheet([{ name: file.name, view: done(file).view }])] : [sheet];
        const built = await writeXlsx(all, output);
        notes.push(...built.notes);
        const wanted = safeName(sheet.name);
        let own = wanted;
        for (let number = 2; used.has(own.toLowerCase()); number += 1) own = `${wanted} ${number}`;
        used.add(own.toLowerCase());
        packed.push({ name: `${own}.xlsx`, parts: new Uint8Array(await built.blob.arrayBuffer()) });
      }
      return { blob: await zip(packed, 'application/zip', new Date()), name: `${base.replace(/\.(?:xlsx|zip)$/i, '')}.zip`, notes, ...totals };
    }
    const all = output.about ? [...sheets, aboutSheet(files.map((file) => ({ name: file.name, view: done(file).view })))] : sheets;
    const { blob, notes } = await writeXlsx(all, output);
    return { blob, name, notes, ...totals };
  }
  const type = output.type;
  // Without this mark Excel shows letters such as é wrongly when it opens a CSV file.
  const accented = (text: string) => /[^\u0000-\u007f]/.test(text);
  const mark = (sheet: Sheet) => (type === 'csv' && (sheet.columns.some((column) => accented(column.name)) || sheet.rows.some((row) => sheet.at.some((at) => accented(row[at])))) ? '\ufeff' : '');
  const parts = function* parts(sheet: Sheet): Generator<string> { yield mark(sheet); yield* writeText(sheet, type, output); };
  if (sheets.length === 1) return { blob: new Blob([...joined(parts(sheets[0]))], { type: mime }), name, notes: [], ...totals };
  const used = new Set<string>();
  const packed = sheets.map((sheet) => {
    const wanted = safeName(sheet.name);
    let own = wanted;
    for (let number = 2; used.has(own.toLowerCase()); number += 1) own = `${wanted} ${number}`;
    used.add(own.toLowerCase());
    return { name: `${own}.${ending}`, parts: { [Symbol.iterator]: () => parts(sheet) } };
  });
  return { blob: await zip(packed, 'application/zip', new Date()), name: `${base.replace(new RegExp(`\\.(?:${ending}|zip)$`, 'i'), '')}.zip`, notes: [], ...totals };
}

/** Gather small pieces into larger ones, so a long file isn't a million tiny parts. */
function* joined(parts: Iterable<string>): Generator<string> {
  let held = '';
  for (const part of parts) {
    held += part;
    if (held.length > 262_144) { yield held; held = ''; }
  }
  if (held) yield held;
}

/** The first lines of a text download, to look at before saving it. */
export function peek(sheet: Sheet, work: Work, lines = 12): string {
  if (work.output.type === 'xlsx') return '';
  let out = '';
  let count = 0;
  // Infer SQL schema from all rows while stopping emission early for long previews.
  const source = work.output.type === 'sql'
    ? writeText(sheet, 'sql', work.output)
    : work.output.type === 'html'
      ? htmlPreview({ ...sheet, rows: sheet.rows.slice(0, 40) }, work.output)
      : writeText({ ...sheet, rows: sheet.rows.slice(0, 40) }, work.output.type, work.output);
  for (const part of source) {
    out += part;
    count += part.split('\n').length - 1;
    if (count >= lines) break;
  }
  return out.split(/\r?\n/).slice(0, lines).join('\n').trimEnd();
}

export function saveBlob(blob: Blob, name: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
