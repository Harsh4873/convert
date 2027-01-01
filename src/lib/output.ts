import type { Format, Output, OutputType } from '../types';
import { isNumeric, show, valueOf } from './kinds';
import { plainText, type Sheet } from './sheets';

export const TYPES: Record<OutputType, { name: string; ending: string; mime: string; about: string }> = {
  xlsx: { name: 'Excel', ending: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', about: 'A spreadsheet with real numbers and dates' },
  csv: { name: 'CSV', ending: 'csv', mime: 'text/csv;charset=utf-8', about: 'Commas between cells' },
  tsv: { name: 'Tabs', ending: 'tsv', mime: 'text/tab-separated-values;charset=utf-8', about: 'Tabs between cells' },
  json: { name: 'JSON', ending: 'json', mime: 'application/json;charset=utf-8', about: 'A list of records' },
  sql: { name: 'SQL', ending: 'sql', mime: 'application/sql;charset=utf-8', about: 'INSERT statements (and optional CREATE TABLE) for a database' },
  md: { name: 'Markdown', ending: 'md', mime: 'text/markdown;charset=utf-8', about: 'A table for notes and GitHub' },
  tex: { name: 'LaTeX', ending: 'tex', mime: 'application/x-tex;charset=utf-8', about: 'A table for a paper' },
  html: { name: 'Web page', ending: 'html', mime: 'text/html;charset=utf-8', about: 'A page with the table on it' },
};

type Writer = (raw: string, column: number) => string;

function* separated(sheet: Sheet, separator: string, cell: Writer): Generator<string> {
  const quote = (text: string) => (text.includes(separator) || /["\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  yield `${sheet.columns.map((column) => quote(column.name)).join(separator)}\r\n`;
  for (const row of sheet.rows) yield `${sheet.at.map((at, index) => quote(cell(row[at], index))).join(separator)}\r\n`;
}

/** Names of their own, so no value in a record hides another. */
function keysOf(sheet: Sheet): string[] {
  const used = new Set<string>();
  return sheet.columns.map(({ name }) => {
    let key = name;
    for (let number = 2; used.has(key); number += 1) key = `${name} ${number}`;
    used.add(key);
    return key;
  });
}

function* json(sheet: Sheet): Generator<string> {
  const keys = keysOf(sheet).map((key) => JSON.stringify(key));
  const value = (raw: string, format: Format): string => {
    const read = valueOf(raw, format, sheet.blanks);
    if (read.type === 'blank') return 'null';
    if (read.type === 'truth') return String(read.value);
    if (read.type === 'number' && (format.kind === 'number' || format.kind === 'money' || format.kind === 'percent')) return JSON.stringify(read.value);
    return JSON.stringify(plainText(raw, format, sheet.blanks));
  };
  yield '[';
  for (let index = 0; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index];
    yield `${index ? ',' : ''}\n  {${sheet.at.map((at, column) => `${keys[column]}: ${value(row[at], sheet.columns[column].format)}`).join(', ')}}`;
  }
  yield sheet.rows.length ? '\n]\n' : ']\n';
}

const widthOf = (text: string) => { let width = 0; for (const letter of text) width += letter.codePointAt(0)! > 0x2e7f ? 2 : 1; return width; };

function sqlIdentifier(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `t_${cleaned}` : cleaned;
}

function sqlType(sheet: Sheet, index: number): string {
  const format = sheet.columns[index].format;
  const at = sheet.at[index];
  if (format.kind === 'truth') return 'BOOLEAN';
  if (format.kind === 'date') return 'DATE';
  if (format.kind === 'datetime') return 'TIMESTAMP';
  if (format.kind === 'number' || format.kind === 'money' || format.kind === 'percent') {
    let sawNumber = false;
    let allInt = format.kind === 'number' && !format.power;
    for (const row of sheet.rows) {
      const read = valueOf(row[at], format, sheet.blanks);
      if (read.type === 'blank') continue;
      if (read.type !== 'number' || !Number.isFinite(read.value)) return 'TEXT';
      sawNumber = true;
      if (allInt && !Number.isSafeInteger(read.value)) allInt = false;
    }
    if (!sawNumber) return 'TEXT';
    return allInt ? 'INTEGER' : 'REAL';
  }
  return 'TEXT';
}

function* sql(sheet: Sheet, includeSchema = false, customTable = ''): Generator<string> {
  const tableName = sqlIdentifier(customTable.trim() || sheet.name, 'data');
  const used = new Set<string>();
  const cols = sheet.columns.map((column, index) => {
    const base = sqlIdentifier(column.name, `col_${index + 1}`);
    let name = base;
    for (let n = 2; used.has(name); n += 1) name = `${base}_${n}`;
    used.add(name);
    return `"${name}"`;
  });
  if (includeSchema) {
    const defs = cols.map((name, index) => `  ${name} ${sqlType(sheet, index)}`).join(',\n');
    yield `CREATE TABLE "${tableName}" (\n${defs}\n);\n\n`;
  }
  const colList = cols.join(', ');
  const literal = (raw: string, format: Format): string => {
    const read = valueOf(raw, format, sheet.blanks);
    if (read.type === 'blank') return 'NULL';
    if (read.type === 'truth') return read.value ? 'TRUE' : 'FALSE';
    if (read.type === 'number' && (format.kind === 'number' || format.kind === 'money' || format.kind === 'percent') && Number.isFinite(read.value)) {
      return String(read.value);
    }
    const text = plainText(raw, format, sheet.blanks);
    return `'${text.replace(/'/g, "''")}'`;
  };
  for (const row of sheet.rows) {
    yield `INSERT INTO "${tableName}" (${colList}) VALUES (${sheet.at.map((at, column) => literal(row[at], sheet.columns[column].format)).join(', ')});\n`;
  }
}

function* markdown(sheet: Sheet, cell: Writer): Generator<string> {
  const clean = (text: string) => text.replace(/\\(?=\|)/g, '\\\\').replace(/\|/g, '\\|').replace(/\s*\r?\n\s*/g, '<br>').trim();
  const names = sheet.columns.map((column) => clean(column.name) || ' ');
  const right = sheet.columns.map((column) => isNumeric(column.format.kind));
  const short = sheet.rows.length <= 2000;
  const rows = short ? sheet.rows.map((row) => sheet.at.map((at, index) => clean(cell(row[at], index)))) : null;
  const widths = names.map((name, index) => (rows ? Math.min(48, rows.reduce((most, row) => Math.max(most, widthOf(row[index])), Math.max(3, widthOf(name)))) : 3));
  const line = (cells: string[]) => `| ${cells.map((text, index) => { const space = ' '.repeat(Math.max(0, widths[index] - widthOf(text))); return right[index] ? space + text : text + space; }).join(' | ')} |\n`;
  yield line(names);
  yield `|${widths.map((width, index) => (right[index] ? ` ${'-'.repeat(width - 1)}: ` : ` ${'-'.repeat(width)} `)).join('|')}|\n`;
  if (rows) for (const row of rows) yield line(row);
  else for (const row of sheet.rows) yield line(sheet.at.map((at, index) => clean(cell(row[at], index))));
}

const TEX: Record<string, string> = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', '<': '\\textless{}', '>': '\\textgreater{}' };

function* latex(sheet: Sheet, cell: Writer): Generator<string> {
  const clean = (text: string) => text.replace(/[\\~^<>]|[&%$#_{}]/g, (letter) => TEX[letter] ?? `\\${letter}`).replace(/\s*\r?\n\s*/g, ' ');
  yield '% Needs \\usepackage{booktabs}\n';
  yield `\\begin{tabular}{${sheet.columns.map((column) => (isNumeric(column.format.kind) ? 'r' : 'l')).join('')}}\n\\toprule\n`;
  yield `${sheet.columns.map((column) => clean(column.name)).join(' & ')} \\\\\n\\midrule\n`;
  for (const row of sheet.rows) yield `${sheet.at.map((at, index) => clean(cell(row[at], index))).join(' & ')} \\\\\n`;
  yield '\\bottomrule\n\\end{tabular}\n';
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (letter) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[letter]!);

function* htmlTable(sheet: Sheet, cell: Writer): Generator<string> {
  const right = sheet.columns.map((column) => (isNumeric(column.format.kind) ? ' style="text-align:right"' : ''));
  yield `<table>\n<thead><tr>${sheet.columns.map((column, index) => `<th${right[index]}>${escapeHtml(column.name)}</th>`).join('')}</tr></thead>\n<tbody>\n`;
  for (const row of sheet.rows) yield `<tr>${sheet.at.map((at, index) => `<td${right[index]}>${escapeHtml(cell(row[at], index)).replace(/\n/g, '<br>')}</td>`).join('')}</tr>\n`;
  yield '</tbody>\n</table>\n';
}

function* webPage(sheet: Sheet, cell: Writer): Generator<string> {
  yield `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(sheet.name)}</title>\n<style>\nbody { margin: 24px; font: 15px/1.45 system-ui, sans-serif; color: #1c1c1c; }\ntable { border-collapse: collapse; }\nth, td { padding: 6px 12px; border-bottom: 1px solid #ddd; text-align: left; vertical-align: top; }\nth { position: sticky; top: 0; background: #f4f4f4; }\n</style>\n</head>\n<body>\n`;
  yield* htmlTable(sheet, cell);
  yield '</body>\n</html>\n';
}

/** Write a table as text, a piece at a time. */
export function* writeText(sheet: Sheet, type: Exclude<OutputType, 'xlsx'>, output: Pick<Output, 'plain' | 'sqlSchema' | 'sqlTable'>): Generator<string> {
  const formats = sheet.columns.map((column) => column.format);
  const cell: Writer = output.plain ? (raw, column) => plainText(raw, formats[column], sheet.blanks) : (raw) => raw;
  const shown: Writer = output.plain ? cell : (raw, column) => show(raw, formats[column], sheet.blanks).text;
  switch (type) {
    case 'csv': yield* separated(sheet, ',', cell); break;
    case 'tsv': yield* separated(sheet, '\t', cell); break;
    case 'json': yield* json(sheet); break;
    case 'sql': yield* sql(sheet, output.sqlSchema, output.sqlTable); break;
    case 'md': yield* markdown(sheet, shown); break;
    case 'tex': yield* latex(sheet, shown); break;
    default: yield* webPage(sheet, shown);
  }
}

export function htmlPreview(sheet: Sheet, output: Pick<Output, 'plain'>): Generator<string> {
  const formats = sheet.columns.map((column) => column.format);
  const shown: Writer = output.plain ? (raw, column) => plainText(raw, formats[column], sheet.blanks) : (raw, column) => show(raw, formats[column], sheet.blanks).text;
  return htmlTable(sheet, shown);
}

/** The table for the clipboard: one form keeps its cells in a spreadsheet, the other in a document. */
export function clipboardForms(sheet: Sheet): { text: string; html: string } {
  const shown: Writer = (raw, column) => show(raw, sheet.columns[column].format, sheet.blanks).text;
  return { text: [...separated(sheet, '\t', shown)].join('').replace(/\r\n$/, ''), html: [...htmlTable(sheet, shown)].join('') };
}
