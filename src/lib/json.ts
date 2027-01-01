/** Rows and columns found in JSON. */
export interface Records {
  names: string[];
  rows: string[][];
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const isObject = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Digits past what JavaScript can hold are kept by reading the number as text. */
const LONG_NUMBER = /"(?:\\.|[^"\\])*"|(?<![.\d])-?\d{16,}(?![\d.eE])/g;
const NOT_JSON = /"(?:\\.|[^"\\])*"|\b(?:NaN|-?Infinity)\b/g;

function parse(text: string): Json | undefined {
  const safe = /\d{16}/.test(text) ? text.replace(LONG_NUMBER, (match) => (match[0] === '"' ? match : `"${match}"`)) : text;
  try {
    return JSON.parse(safe) as Json;
  } catch {
    // Python writes NaN, which isn't JSON.
    if (!/\b(?:NaN|Infinity)\b/.test(safe)) return undefined;
    try {
      return JSON.parse(safe.replace(NOT_JSON, (match) => (match[0] === '"' ? match : 'null'))) as Json;
    } catch {
      return undefined;
    }
  }
}

/** Values written one after another, on their own lines or spread over several. */
function parseMany(text: string): { values: Json[]; bad: number[] } | null {
  const lines = text.split(/\r\n|\r|\n/);
  const values: Json[] = [];
  const bad: number[] = [];
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const value = parse(line.trim().replace(/,$/, ''));
    if (value === undefined || typeof value !== 'object') bad.push(index + 1);
    else values.push(value);
  });
  if (values.length > 0 && bad.length <= values.length * 0.25) return { values, bad };

  const spread: Json[] = [];
  let depth = 0;
  let start = -1;
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const letter = text[index];
    if (quoted) {
      if (letter === '\\') index += 1;
      else if (letter === '"') quoted = false;
    } else if (letter === '"') quoted = true;
    else if (letter === '{' || letter === '[') { if (depth === 0) start = index; depth += 1; } else if (letter === '}' || letter === ']') {
      depth -= 1;
      if (depth < 0) return null;
      if (depth === 0) {
        const value = parse(text.slice(start, index + 1));
        if (value === undefined) return null;
        spread.push(value);
      }
    } else if (depth === 0 && !/[\s,]/.test(letter)) return null;
  }
  return depth === 0 && spread.length > 0 ? { values: spread, bad: [] } : null;
}

export interface JsonRead { value: Json; many: boolean; bad: number[] }

export function readJson(text: string): JsonRead | null {
  const start = text.trimStart()[0];
  if (start !== '{' && start !== '[') return null;
  const whole = parse(text);
  if (whole !== undefined && typeof whole === 'object') return { value: whole, many: false, bad: [] };
  const many = parseMany(text);
  return many && { value: many.values, many: true, bad: many.bad };
}

const write = (value: Json | undefined): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return Array.isArray(value) && value.every((item) => typeof item !== 'object' || item === null) ? value.map(write).join(', ') : JSON.stringify(value);
  return String(value);
};

function flatten(value: { [key: string]: Json }, into: Map<string, string>, before = '') {
  for (const [key, item] of Object.entries(value)) {
    const name = before ? `${before}.${key}` : key;
    if (isObject(item) && Object.keys(item).length > 0) flatten(item, into, name);
    else into.set(name, isObject(item) ? '' : write(item));
  }
}

function rowsOf(items: Json[]): Records {
  if (items.length > 0 && items.every(Array.isArray)) {
    const rows = (items as Json[][]).map((item) => item.map(write));
    const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
    // Rows as lists usually start with the names.
    const [first] = items as Json[][];
    if (items.length > 1 && first.length === width && first.every((cell) => typeof cell === 'string')) return { names: rows[0], rows: rows.slice(1) };
    return { names: Array.from({ length: width }, () => ''), rows };
  }
  if (!items.some(isObject)) return { names: ['Value'], rows: items.map((item) => [write(item)]) };
  const names = new Map<string, number>();
  const flat = items.map((item) => {
    const cells = new Map<string, string>();
    if (isObject(item)) flatten(item, cells);
    else cells.set('Value', write(item));
    for (const name of cells.keys()) if (!names.has(name)) names.set(name, names.size);
    return cells;
  });
  const order = [...names.keys()];
  return { names: order, rows: flat.map((cells) => order.map((name) => cells.get(name) ?? '')) };
}

/** Every list of rows inside a value, largest first, with the path to it. */
function listsIn(value: Json, path = '', depth = 0): Array<{ path: string; items: Json[] }> {
  if (Array.isArray(value)) return [{ path, items: value }];
  if (!isObject(value) || depth > 4) return [];
  return Object.entries(value).flatMap(([key, item]) => listsIn(item, path ? `${path}.${key}` : key, depth + 1));
}

export interface JsonTable extends Records { parts: Array<{ id: string; name: string }>; part: string | null; single?: boolean }

/** Find the rows in a JSON value. A web service often wraps them in an object next to other details. */
export function tableFromJson(value: Json, chosen: string | null): JsonTable {
  if (Array.isArray(value)) return { ...rowsOf(value), parts: [], part: null };
  const single = value as { [key: string]: Json };
  const entries = Object.entries(single);

  // Columns stored side by side: {"name": ["a", "b"], "count": [1, 2]}
  const [firstList] = entries;
  if (entries.length > 1 && entries.every(([, item]) => Array.isArray(item) && item.length === (firstList[1] as Json[]).length && item.every((cell) => typeof cell !== 'object' || cell === null)) && (firstList[1] as Json[]).length > 0) {
    return { names: entries.map(([key]) => key), rows: (firstList[1] as Json[]).map((_, index) => entries.map(([, item]) => write((item as Json[])[index]))), parts: [], part: null };
  }

  const lists = listsIn(single).filter(({ items }) => items.some((item) => typeof item === 'object' && item !== null));
  if (lists.length > 0) {
    const parts = lists.map(({ path, items }) => ({ id: path, name: `${path} (${items.length})` }));
    const used = lists.find(({ path }) => path === chosen) ?? lists.reduce((best, list) => (list.items.length > best.items.length ? list : best));
    return { ...rowsOf(used.items), parts, part: used.path };
  }

  // Records filed under their own keys: {"a1": {"name": "x"}, "a2": {"name": "y"}}
  if (entries.length > 1 && entries.every(([, item]) => isObject(item))) {
    const table = rowsOf(entries.map(([, item]) => item));
    return { names: ['Key', ...table.names], rows: table.rows.map((row, index) => [entries[index][0], ...row]), parts: [], part: null };
  }

  const cells = new Map<string, string>();
  flatten(single, cells);
  return { names: ['Name', 'Value'], rows: [...cells], parts: [], part: null, single: true };
}
