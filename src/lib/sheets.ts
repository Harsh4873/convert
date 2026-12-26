import type { Format, Total } from '../types';
import { KIND_NAMES, TEXT, findFormat, saysBlank, showNumber, valueOf } from './kinds';
import { shownColumns, statsOf, type View } from './columns';
import { isoOf, showSerial } from './when';

export interface SheetColumn { name: string; format: Format; total?: Total | 'none' }

/** One finished table, ready to be written in any format. */
export interface Sheet {
  name: string;
  columns: SheetColumn[];
  rows: readonly string[][];
  /** Where each column is in a row. */
  at: number[];
  /** NA and - count as blank among numbers and dates. */
  blanks: boolean;
}

export const sheetOf = (name: string, view: View): Sheet => {
  const columns = shownColumns(view);
  return { name, columns: columns.map((column) => ({ name: column.name, format: column.format, total: column.setup?.total })), rows: view.table.rows, at: columns.map((column) => column.at), blanks: view.habits.blanks };
};

/** A cell as plain text any program can read: 1234.5, 2026-12-25, true. */
export function plainText(raw: string, format: Format, blanks: boolean): string {
  const value = valueOf(raw, format, blanks);
  switch (value.type) {
    case 'blank': return '';
    case 'truth': return value.value ? 'true' : 'false';
    case 'number':
      if (format.kind === 'date') return isoOf(value.value, false);
      if (format.kind === 'datetime') return isoOf(value.value, true);
      if (format.kind === 'time') return showSerial(value.value, '[h]:mm:ss');
      return showNumber(value.value, { decimals: null, thousands: false, power: false });
    default: return value.text;
  }
}

/** Written so that it reads the same whatever file it came from. */
function sharedText(raw: string, format: Format, blanks: boolean): string {
  const plain = plainText(raw, format, blanks);
  const value = valueOf(raw, format, blanks);
  if (value.type !== 'number') return plain;
  if (format.kind === 'percent') return `${Number((value.value * 100).toPrecision(15))}%`;
  if (format.kind !== 'money') return plain;
  const symbol = value.symbol ?? format.symbol;
  const minus = value.value < 0 ? '-' : '';
  const amount = plain.replace('-', '');
  return (value.symbolAfter ?? format.symbolAfter) ? `${minus}${amount} ${symbol}` : `${minus}${symbol}${/[A-Za-z.]$/.test(symbol) ? ' ' : ''}${amount}`;
}

/** Put several tables under one another, matching columns by name, with the file each row came from. */
export function stackSheets(sheets: readonly Sheet[], name = 'All files'): Sheet {
  const columns: Array<{ name: string; from: number[] }> = [];
  const known = new Map<string, number>();
  sheets.forEach((sheet, file) => {
    const seen = new Map<string, number>();
    sheet.columns.forEach((column, place) => {
      const base = column.name.trim().toLowerCase();
      const again = (seen.get(base) ?? 0) + 1;
      seen.set(base, again);
      const key = `${base}\u0000${again}`;
      let at = known.get(key);
      if (at === undefined) {
        at = columns.length;
        known.set(key, at);
        columns.push({ name: column.name, from: sheets.map(() => -1) });
      }
      columns[at].from[file] = place;
    });
  });
  const plain: boolean[] = [];
  const formats = columns.map((column, index): Format => {
    const used = sheets.flatMap((sheet, file) => {
      const place = column.from[file];
      if (place < 0) return [];
      const { format } = sheet.columns[place];
      // A column with nothing in it doesn't say what kind it is.
      return format.kind === 'text' && sheet.rows.every((row) => !row[sheet.at[place]].trim()) ? [] : [format];
    });
    const [first] = used;
    if (!first) { plain[index] = false; return TEXT; }
    const alike = used.every((format) => format.kind === first.kind && format.comma === first.comma && format.dayFirst === first.dayFirst);
    plain[index] = !alike;
    if (used.every((format) => format.kind === first.kind)) {
      const decimals = used.some((format) => format.decimals === null) ? null : Math.max(...used.map((format) => format.decimals!));
      return { ...first, decimals, thousands: used.some((format) => format.thousands), power: used.every((format) => format.power), ...(alike ? {} : { comma: false, dayFirst: false }) };
    }
    return { ...TEXT, kind: 'mixed' };
  });
  const rows: string[][] = [];
  sheets.forEach((sheet, file) => {
    const places = columns.map((column) => (column.from[file] < 0 ? -1 : sheet.at[column.from[file]]));
    const own = columns.map((column) => (column.from[file] < 0 ? TEXT : sheet.columns[column.from[file]].format));
    for (const row of sheet.rows) rows.push([sheet.name, ...places.map((place, index) => (place < 0 ? '' : plain[index] ? sharedText(row[place], own[index], sheet.blanks) : row[place]))]);
  });
  formats.forEach((format, index) => {
    if (format.kind === 'mixed') formats[index] = findFormat(rows.map((row) => row[index + 1]), columns[index].name, { comma: false, dayFirst: false, blanks: true }).format;
  });
  const taken = new Set(columns.map((column) => column.name.toLowerCase()));
  const fileName = ['File', 'File name', 'From file'].find((item) => !taken.has(item.toLowerCase())) ?? 'Source file';
  return {
    name, rows, at: [0, ...columns.map((_, index) => index + 1)], blanks: sheets.every((sheet) => sheet.blanks),
    columns: [{ name: fileName, format: TEXT }, ...columns.map((column, index) => ({ name: column.name, format: formats[index] }))],
  };
}

const NEVER_SUMMED = /^(?:#|no\.?|row|id|.*[\s_-]id|key|code|year|month|day|week|hour|quarter|rank|age|index|lat(?:itude)?|lon(?:gitude)?|lng|zip.*|post(?:al )?code|phone|version|status|port|pid|chrom(?:osome)?|pos(?:ition)?|line|(?:order|invoice|ticket|receipt|account|case|page|batch|customer|student|employee|member|user)(?: ?(?:#|no\.?|num(?:ber)?))?)$/i;

/** What the totals row shows for a column unless someone chose otherwise. */
export const usualTotal = (column: SheetColumn): Total | 'none' => column.total ?? ((column.format.kind === 'number' || column.format.kind === 'money') && !NEVER_SUMMED.test(column.name.trim()) && !/(?:Id|ID)$/.test(column.name) ? 'sum' : 'none');

const short = (text: string) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 60 ? `${line.slice(0, 58)}…` : line; };

/** A sheet that lists every column and what is in it. */
export function aboutSheet(views: ReadonlyArray<{ name: string; view: View }>): Sheet {
  const count: Format = { ...TEXT, kind: 'number', decimals: 0, thousands: true };
  const names = ['Column', 'Holds', 'Filled', 'Blank', 'Different', 'Lowest', 'Highest', 'Average', 'Total', 'Most common'];
  const formats = [TEXT, TEXT, count, count, count, TEXT, TEXT, TEXT, TEXT, TEXT];
  const several = views.length > 1;
  const rows = views.flatMap(({ name, view }) => shownColumns(view).map((column) => {
    const stats = statsOf(view, column);
    const [common] = stats.common;
    const row = [
      column.name, KIND_NAMES[column.format.kind], String(stats.filled), String(stats.blank), String(stats.different), stats.numbers?.least ?? '', stats.numbers?.most ?? '', stats.numbers?.average ?? '',
      column.format.kind === 'time' || NEVER_SUMMED.test(column.name.trim()) ? '' : stats.numbers?.total ?? '', common ? `${short(common.text)} (${common.count.toLocaleString('en-US')})` : '',
    ];
    return several ? [name, ...row] : row;
  }));
  const columns = names.map((name, index) => ({ name, format: formats[index], total: 'none' as const }));
  return { name: 'About the columns', columns: several ? [{ name: 'File', format: TEXT }, ...columns] : columns, rows, at: (several ? ['File', ...names] : names).map((_, index) => index), blanks: false };
}

export const isBlank = (raw: string, format: Format, blanks: boolean) => !raw.trim() || (blanks && format.kind !== 'text' && saysBlank(raw));
