import type { Column, Format, RowId, Step, Table, Test, Total } from '../types';
import { findFormat, isNumeric, valueOf, type Found, type Habits } from './kinds';
import { readMoney, readNumber } from './numbers';
import { showSerial } from './when';

export interface StepResult {
  table: Table;
  /** What happened, in a few words. */
  did: string;
  /** Why it couldn't run. The table is left as it was. */
  problem?: string;
}

export interface World {
  habits: Habits;
  /** The finished table of another open file, or a reason it can't be used. */
  other: (file: string) => { name: string; table: Table } | string;
}

export const count = (number: number, one: string, many = `${one}s`) => `${number.toLocaleString('en-US')} ${number === 1 ? one : many}`;

/** Where a column is. Saved steps also find it in another file, where only its capitals may differ. */
export function placeOf(table: Pick<Table, 'columns'>, key: string): number {
  const exact = table.columns.findIndex((column) => column.key === key);
  if (exact >= 0) return exact;
  const loose = key.trim().toLowerCase();
  return table.columns.findIndex((column) => column.key.trim().toLowerCase() === loose || column.name.trim().toLowerCase() === loose);
}

const formats = new WeakMap<Table, Map<string, Found>>();
/** What a column holds, worked out once for each table. */
export function foundIn(table: Table, at: number, habits: Habits): Found {
  let known = formats.get(table);
  if (!known) { known = new Map(); formats.set(table, known); }
  const key = `${at} ${habits.comma} ${habits.dayFirst} ${habits.blanks}`;
  let found = known.get(key);
  if (!found) {
    found = findFormat(table.rows.map((row) => row[at] ?? ''), table.columns[at].name, habits);
    known.set(key, found);
  }
  return found;
}

const tidy = (raw: string) => raw.replace(/[\s\u00a0]+/g, ' ').trim();
const same = (raw: string) => tidy(raw).toLowerCase();
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** A name no other column has. */
export function freeName(columns: readonly Column[], wanted: string): string {
  const used = new Set(columns.map((column) => column.name.toLowerCase()));
  const name = wanted.trim() || 'New column';
  if (!used.has(name.toLowerCase())) return name;
  let number = 2;
  while (used.has(`${name} ${number}`.toLowerCase())) number += 1;
  return `${name} ${number}`;
}

function makePattern(text: string, flags: string): RegExp | string {
  try {
    return new RegExp(text, flags);
  } catch {
    return 'That pattern has a mistake in it. Look for a bracket that isn’t closed.';
  }
}

/** Put new columns after a place, with their cells for every row. */
function insert(table: Table, after: number, added: Column[], cells: (row: string[], index: number) => string[], drop: readonly number[] = []): Table {
  const gone = new Set(drop);
  const columns: Column[] = [];
  const order: number[] = [];
  table.columns.forEach((column, index) => {
    if (!gone.has(index)) { columns.push(column); order.push(index); }
    if (index === after) { columns.push(...added); order.push(-1); }
  });
  if (after < 0) { columns.unshift(...added); order.unshift(-1); }
  return {
    columns, ids: table.ids,
    rows: table.rows.map((row, index) => {
      const out: string[] = [];
      for (const from of order) if (from < 0) out.push(...cells(row, index)); else out.push(row[from]);
      return out;
    }),
  };
}

const keepRows = (table: Table, keep: (row: string[], index: number) => boolean): Table => {
  const rows: string[][] = [];
  const ids: RowId[] = [];
  table.rows.forEach((row, index) => { if (keep(row, index)) { rows.push(row); ids.push(table.ids[index]); } });
  return { columns: table.columns, rows, ids };
};

const byRows = (before: number, after: number) => (before === after ? 'No rows to remove' : `Removed ${count(before - after, 'row')}`);
const cellsChanged = (number: number) => (number === 0 ? 'Nothing to change' : `Changed ${count(number, 'cell')}`);

/** A test for one cell. Numbers and dates are compared by value, words without their capitals. */
export function cellTest(test: Test, value: string, format: Format, blanks = false): ((raw: string) => boolean) | string {
  const wanted = same(value);
  if (test === 'pattern') {
    const pattern = makePattern(value, 'i');
    return typeof pattern === 'string' ? pattern : (raw) => pattern.test(raw);
  }
  const numeric = isNumeric(format.kind);
  const asNumber = (raw: string): number | null => {
    const read = valueOf(raw, numeric ? format : { ...format, kind: 'number' }, blanks);
    return read.type === 'number' ? read.value : null;
  };
  const number = asNumber(value);
  switch (test) {
    case 'blank': return (raw) => valueOf(raw, format, blanks).type === 'blank';
    case 'filled': return (raw) => valueOf(raw, format, blanks).type !== 'blank';
    case 'is': return (raw) => same(raw) === wanted || (numeric && number !== null && asNumber(raw) === number);
    case 'isnt': return (raw) => !(same(raw) === wanted || (numeric && number !== null && asNumber(raw) === number));
    case 'has': return (raw) => raw.toLowerCase().includes(value.toLowerCase());
    case 'hasnt': return (raw) => !raw.toLowerCase().includes(value.toLowerCase());
    case 'starts': return (raw) => same(raw).startsWith(wanted);
    case 'ends': return (raw) => same(raw).endsWith(wanted);
    default: {
      if (number === null) return value.trim() ? `“${value}” isn’t a number or date to compare with.` : 'Add a number or date to compare with.';
      return (raw) => { const cell = asNumber(raw); return cell !== null && (test === 'over' ? cell > number : cell < number); };
    }
  }
}

const ALL_CELLS: ReadonlySet<Test> = new Set(['isnt', 'hasnt', 'filled']);
const NEEDS_NOTHING: ReadonlySet<Test> = new Set(['blank', 'filled']);

/** A number as text a later step can read back, with its currency when it has one. */
const numberText = (value: number, symbol = '') => {
  const text = String(Number(value.toPrecision(15)));
  return symbol ? `${value < 0 ? '-' : ''}${symbol}${text.replace('-', '')}` : text;
};

interface Amount { value: number; symbol: string }
function amounts(table: Table, at: number, habits: Habits): (row: string[]) => Amount | null {
  const { format } = foundIn(table, at, habits);
  const used = isNumeric(format.kind) ? format : { ...format, kind: 'number' as const, comma: habits.comma };
  return (row) => {
    const read = valueOf(row[at], used, habits.blanks);
    return read.type === 'number' ? { value: read.value, symbol: used.kind === 'money' && !(read.symbolAfter ?? used.symbolAfter) ? read.symbol ?? used.symbol : '' } : null;
  };
}

function takePart(step: Extract<Step, { type: 'part' }>): ((raw: string) => string) | string {
  const { a, b } = step;
  switch (step.take) {
    case 'before': return a ? (raw) => { const at = raw.indexOf(a); return at < 0 ? '' : raw.slice(0, at).trim(); } : 'Say what comes after the part you want.';
    case 'after': return a ? (raw) => { const at = raw.indexOf(a); return at < 0 ? '' : raw.slice(at + a.length).trim(); } : 'Say what comes before the part you want.';
    case 'between': return a && b ? (raw) => { const from = raw.indexOf(a); const to = from < 0 ? -1 : raw.indexOf(b, from + a.length); return to < 0 ? '' : raw.slice(from + a.length, to).trim(); } : 'Say what comes before and after the part you want.';
    case 'first':
    case 'last': {
      const letters = Math.floor(Number(a));
      if (!(letters > 0)) return 'Say how many characters to take.';
      return step.take === 'first' ? (raw) => [...raw].slice(0, letters).join('') : (raw) => [...raw].slice(-letters).join('');
    }
    case 'number': return (raw) => {
      const match = /(?<![A-Za-z0-9])([-\u2212])?(\d{1,3}(?:,\d{3})+|\d+)(?:[.,](\d+))?/.exec(raw);
      if (!match) return '';
      const sign = match[1] ? '-' : '';
      return `${sign}${match[2].replace(/,/g, '')}${match[3] ? `.${match[3]}` : ''}`;
    };
    default: {
      if (!a) return 'Add a pattern to look for.';
      const pattern = makePattern(a, 'i');
      return typeof pattern === 'string' ? pattern : (raw) => { const match = pattern.exec(raw); return match ? match[1] ?? match[0] : ''; };
    }
  }
}

/** For words written in more than one way, the way used most. */
export function usualSpelling(values: readonly string[]): Map<string, string> {
  const seen = new Map<string, Map<string, number>>();
  for (const raw of values) {
    if (!raw.trim()) continue;
    const key = same(raw);
    let ways = seen.get(key);
    if (!ways) { ways = new Map(); seen.set(key, ways); }
    ways.set(raw, (ways.get(raw) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  // When two ways are as common, one with capitals and no stray spaces reads better.
  const tidiness = (raw: string) => (raw === tidy(raw) ? 2 : 0) + (raw !== raw.toLowerCase() && raw !== raw.toUpperCase() ? 1 : 0);
  for (const [key, ways] of seen) if (ways.size > 1) out.set(key, tidy([...ways].sort((a, b) => b[1] - a[1] || tidiness(b[0]) - tidiness(a[0]))[0][0]));
  return out;
}

const inCase = (to: 'tidy' | 'upper' | 'lower' | 'title' | 'sentence') => (raw: string) => {
  if (to === 'tidy') return raw.split('\n').map(tidy).join('\n').trim();
  if (to === 'upper') return raw.toUpperCase();
  if (to === 'lower') return raw.toLowerCase();
  if (to === 'title') return raw.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
  return raw.toLowerCase().replace(/^(\P{L}*)(\p{L})/u, (_, before: string, letter: string) => before + letter.toUpperCase());
};

const TOTAL_NAMES: Record<Total, string> = { sum: 'Total', average: 'Average', count: 'Count', least: 'Lowest', most: 'Highest', first: 'First', list: 'List' };

export const cellKey = (row: RowId, column: string) => `${row}|${column}`;

/** Run one step on a table and say what it did. */
export function runStep(table: Table, step: Step, world: World): StepResult {
  const { habits } = world;
  const stop = (problem: string): StepResult => ({ table, did: '', problem });
  const none = (keys: string[] | null) => keys !== null && keys.length === 0;
  const missing = (key: string) => stop(key ? `There’s no column called ${key.includes(':') ? 'that any more' : key}.` : 'Choose a column.');
  /** The places of the chosen columns, or of all of them. */
  const places = (keys: string[] | null): number[] | string => {
    if (keys === null) return table.columns.map((_, index) => index);
    const out = keys.map((key) => placeOf(table, key));
    const lost = keys.find((_, index) => out[index] < 0);
    return lost === undefined ? out : lost;
  };
  const changeCells = (keys: string[] | null, change: (raw: string) => string): StepResult => {
    if (none(keys)) return missing('');
    const at = places(keys);
    if (typeof at === 'string') return missing(at);
    let changed = 0;
    const rows = table.rows.map((row) => {
      let out = row;
      for (const index of at) {
        const next = change(row[index]);
        if (next === row[index]) continue;
        if (out === row) out = row.slice();
        out[index] = next;
        changed += 1;
      }
      return out;
    });
    return { table: changed ? { ...table, rows } : table, did: cellsChanged(changed) };
  };

  switch (step.type) {
    case 'replace': {
      if (!step.find) return stop('Add something to look for.');
      if (step.how === 'cell') {
        const wanted = step.caps ? tidy(step.find) : same(step.find);
        return changeCells(step.columns, (raw) => ((step.caps ? tidy(raw) : same(raw)) === wanted ? step.put : raw));
      }
      const pattern = makePattern(step.how === 'pattern' ? step.find : step.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), step.caps ? 'g' : 'gi');
      if (typeof pattern === 'string') return stop(pattern);
      return changeCells(step.columns, step.how === 'pattern' ? (raw) => raw.replace(pattern, step.put) : (raw) => raw.replace(pattern, () => step.put));
    }

    case 'rows': {
      if (!NEEDS_NOTHING.has(step.test) && !step.value && step.test !== 'is' && step.test !== 'isnt') return stop('Add something to compare with.');
      let passes: (row: string[]) => boolean;
      if (step.column === null) {
        const formatsHere = table.columns.map((_, index) => foundIn(table, index, habits).format);
        const tests = formatsHere.map((format) => cellTest(step.test, step.value, format, habits.blanks));
        const wrong = tests.find((test) => typeof test === 'string');
        if (typeof wrong === 'string') return stop(wrong);
        const all = tests as Array<(raw: string) => boolean>;
        if (all.length === 0) return { table, did: 'No columns to check' };
        if (step.test === 'pattern') passes = (row) => all[0](row.join('\t'));
        else if (ALL_CELLS.has(step.test)) passes = (row) => row.every((cell, index) => all[index](cell));
        else passes = (row) => row.some((cell, index) => all[index](cell));
      } else {
        const at = placeOf(table, step.column);
        if (at < 0) return missing(step.column);
        const test = cellTest(step.test, step.value, foundIn(table, at, habits).format, habits.blanks);
        if (typeof test === 'string') return stop(test);
        passes = (row) => test(row[at]);
      }
      const next = keepRows(table, (row) => passes(row) === step.keep);
      return { table: next, did: step.keep ? `Kept ${count(next.rows.length, 'row')} of ${table.rows.length.toLocaleString('en-US')}` : byRows(table.rows.length, next.rows.length) };
    }

    case 'repeats': {
      if (none(step.columns)) return missing('');
      const at = places(step.columns);
      if (typeof at === 'string') return missing(at);
      const seen = new Set<string>();
      const keep = new Set<number>();
      const look = (index: number) => {
        const key = at.map((column) => same(table.rows[index][column])).join('\u0000');
        if (!seen.has(key)) { seen.add(key); keep.add(index); }
      };
      if (step.last) for (let index = table.rows.length - 1; index >= 0; index -= 1) look(index);
      else for (let index = 0; index < table.rows.length; index += 1) look(index);
      const next = keepRows(table, (_, index) => keep.has(index));
      return { table: next, did: next.rows.length === table.rows.length ? 'No repeats found' : byRows(table.rows.length, next.rows.length) };
    }

    case 'split': {
      const at = placeOf(table, step.column);
      if (at < 0) return missing(step.column);
      if (!step.by) return stop('Say what to split at.');
      const cut = (raw: string) => {
        const parts = (step.by === ' ' ? raw.trim().split(/\s+/) : raw.split(step.by)).map((part) => part.trim());
        const most = step.into === 'rows' ? 500 : step.most > 1 ? step.most : 500;
        return parts.length > most ? [...parts.slice(0, most - 1), parts.slice(most - 1).join(step.by === ' ' ? ' ' : step.by)] : parts;
      };
      if (step.into === 'rows') {
        const rows: string[][] = [];
        const ids: RowId[] = [];
        table.rows.forEach((row, index) => {
          const parts = cut(row[at]).filter(Boolean);
          (parts.length > 0 ? parts : ['']).forEach((part, number) => {
            const next = row.slice();
            next[at] = part;
            rows.push(next);
            ids.push(number ? `s:${table.ids[index]}:${number}` : table.ids[index]);
          });
        });
        const added = rows.length - table.rows.length;
        return { table: { ...table, rows, ids }, did: added ? `Added ${count(added, 'row')}` : 'Nothing to split' };
      }
      const parts = table.rows.map((row) => cut(row[at]));
      const width = parts.reduce((most, row) => Math.max(most, row.length), 1);
      if (width < 2) return { table, did: `“${step.by}” isn’t in ${table.columns[at].name}` };
      const made: Column[] = [];
      for (let index = 0; index < width; index += 1) made.push({ key: `${step.id}:${index + 1}`, name: freeName([...table.columns, ...made], `${table.columns[at].name} ${index + 1}`) });
      return { table: insert(table, at, made, (_, index) => made.map((__, part) => parts[index][part] ?? ''), step.keep ? [] : [at]), did: `Made ${count(width, 'column')}` };
    }

    case 'join': {
      if (step.columns.length < 2) return stop('Choose two or more columns.');
      const at = places(step.columns);
      if (typeof at === 'string') return missing(at);
      const rest = step.keep ? table.columns : table.columns.filter((_, index) => !at.includes(index));
      const name = freeName(rest, step.name || at.map((index) => table.columns[index].name).join(' and '));
      return { table: insert(table, Math.max(...at), [{ key: `${step.id}:1`, name }], (row) => [at.map((index) => row[index].trim()).filter(Boolean).join(step.by)], step.keep ? [] : at), did: `Made ${name}` };
    }

    case 'part': {
      const at = placeOf(table, step.column);
      if (at < 0) return missing(step.column);
      const take = takePart(step);
      if (typeof take === 'string') return stop(take);
      const name = freeName(table.columns, step.name || `${table.columns[at].name}, ${step.take === 'number' ? 'number' : 'part'}`);
      let filled = 0;
      const next = insert(table, at, [{ key: `${step.id}:1`, name }], (row) => { const part = take(row[at]); if (part) filled += 1; return [part]; });
      return { table: next, did: `Found it in ${filled.toLocaleString('en-US')} of ${count(table.rows.length, 'row')}` };
    }

    case 'fill': {
      if (none(step.columns)) return missing('');
      const at = places(step.columns);
      if (typeof at === 'string') return missing(at);
      const above = new Map<number, string>();
      let filled = 0;
      const rows = table.rows.map((row) => {
        let out = row;
        for (const index of at) {
          if (row[index].trim()) { above.set(index, row[index]); continue; }
          const value = step.how === 'above' ? above.get(index) ?? '' : step.value;
          if (!value) continue;
          if (out === row) out = row.slice();
          out[index] = value;
          filled += 1;
        }
        return out;
      });
      return { table: filled ? { ...table, rows } : table, did: filled ? `Filled ${count(filled, 'cell')}` : 'Nothing was blank' };
    }

    case 'change': {
      if (step.to !== 'common') return changeCells(step.columns, inCase(step.to));
      if (none(step.columns)) return missing('');
      const at = places(step.columns);
      if (typeof at === 'string') return missing(at);
      const usual = at.map((column) => usualSpelling(table.rows.map((row) => row[column])));
      let changed = 0;
      const rows = table.rows.map((row) => {
        let out = row;
        at.forEach((column, index) => {
          const next = usual[index].get(same(row[column]));
          if (next === undefined || next === row[column]) return;
          if (out === row) out = row.slice();
          out[column] = next;
          changed += 1;
        });
        return out;
      });
      return { table: changed ? { ...table, rows } : table, did: cellsChanged(changed) };
    }

    case 'sort': {
      if (step.by.length === 0) return stop('Choose a column to sort by.');
      const at = places(step.by.map((item) => item.column));
      if (typeof at === 'string') return missing(at);
      const keys = at.map((column) => {
        const { format } = foundIn(table, column, habits);
        const numeric = isNumeric(format.kind);
        return table.rows.map((row): number | string | null => {
          if (!row[column].trim()) return null;
          const read = numeric ? valueOf(row[column], format, habits.blanks) : null;
          return read?.type === 'number' ? read.value : read?.type === 'blank' ? null : row[column];
        });
      });
      const order = table.rows.map((_, index) => index).sort((a, b) => {
        for (let level = 0; level < keys.length; level += 1) {
          const one = keys[level][a];
          const two = keys[level][b];
          if (one === two) continue;
          // Blank cells go last either way.
          if (one === null) return 1;
          if (two === null) return -1;
          if (typeof one === 'number') {
            if (typeof two !== 'number') return -1;
            const difference = one - two;
            if (difference) return step.by[level].down ? -difference : difference;
            continue;
          }
          if (typeof two === 'number') return 1;
          const difference = collator.compare(one, two);
          if (difference) return step.by[level].down ? -difference : difference;
        }
        return a - b;
      });
      return { table: { ...table, rows: order.map((index) => table.rows[index]), ids: order.map((index) => table.ids[index]) }, did: `Sorted ${count(table.rows.length, 'row')}` };
    }

    case 'math': {
      const a = placeOf(table, step.a);
      if (a < 0) return missing(step.a);
      const b = step.b ? placeOf(table, step.b) : -1;
      if (step.b && b < 0) return missing(step.b);
      const fixed = step.b ? null : readMoney(step.value)?.value ?? readNumber(step.value, habits.comma)?.value ?? (step.value.trim().endsWith('%') ? (readNumber(step.value.trim().slice(0, -1), habits.comma)?.value ?? NaN) / 100 : null);
      if (!step.b && (fixed === null || Number.isNaN(fixed))) return stop('Add a number or choose a second column.');
      const kindA = foundIn(table, a, habits).format.kind;
      const kindB = b >= 0 ? foundIn(table, b, habits).format.kind : 'number';
      const isDate = (kind: string) => kind === 'date' || kind === 'datetime';
      const readA = amounts(table, a, habits);
      const readB = b >= 0 ? amounts(table, b, habits) : () => ({ value: fixed!, symbol: '' });
      const nameB = b >= 0 ? table.columns[b].name : step.value.trim();
      const signs = { '+': '+', '-': '−', '*': '×', '/': '÷' };
      const name = freeName(table.columns, step.name || `${table.columns[a].name} ${signs[step.op]} ${nameB}`);
      let made = 0;
      const next = insert(table, Math.max(a, b), [{ key: `${step.id}:1`, name }], (row) => {
        const one = readA(row);
        const two = readB(row);
        if (!one || !two || (step.op === '/' && two.value === 0)) return [''];
        const value = step.op === '+' ? one.value + two.value : step.op === '-' ? one.value - two.value : step.op === '*' ? one.value * two.value : one.value / two.value;
        made += 1;
        if (isDate(kindA) && !isDate(kindB) && (step.op === '+' || step.op === '-')) return [showSerial(value, kindA === 'date' ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm:ss')];
        // Dollars divided by dollars is a plain number.
        const symbol = step.op === '/' && one.symbol && two.symbol ? '' : one.symbol || (step.op === '/' ? '' : two.symbol);
        return [numberText(value, symbol)];
      });
      return made ? { table: next, did: `Worked out ${made.toLocaleString('en-US')} of ${count(table.rows.length, 'row')}` } : stop('Those columns have no numbers to work with.');
    }

    case 'match': {
      if (!step.file) return stop('Choose the file to look in.');
      const other = world.other(step.file);
      if (typeof other === 'string') return stop(other);
      const mine = placeOf(table, step.mine);
      if (mine < 0) return missing(step.mine);
      // Left open, it is the column with the same name.
      const theirs = placeOf(other.table, step.theirs || table.columns[mine].name);
      if (theirs < 0) return stop(step.theirs ? `${other.name} has no column called ${step.theirs}.` : `Choose the column in ${other.name} to match with.`);
      const bring = step.bring.map((key) => placeOf(other.table, key)).filter((index) => index >= 0);
      const keepMode = step.keepMode ?? (step.only ? 'matched' : 'all');
      if (bring.length === 0 && keepMode === 'all') return stop('Choose at least one column to bring over.');
      const rows = new Map<string, string[]>();
      const twice = new Set<string>();
      for (const row of other.table.rows) {
        const key = same(row[theirs]);
        if (!key) continue;
        if (rows.has(key)) twice.add(key); else rows.set(key, row);
      }
      const made: Column[] = [];
      for (const index of bring) made.push({ key: `${step.id}:${other.table.columns[index].key}`, name: freeName([...table.columns, ...made], other.table.columns[index].name) });
      let matched = 0;
      let doubled = 0;
      const hits = table.rows.map((row) => {
        const key = same(row[mine]);
        const hit = key ? rows.get(key) : undefined;
        if (hit) { matched += 1; if (twice.has(key)) doubled += 1; }
        return hit;
      });
      let next = made.length > 0 ? insert(table, table.columns.length - 1, made, (_, index) => bring.map((column) => hits[index]?.[column] ?? '')) : table;
      if (keepMode === 'matched') next = keepRows(next, (_, index) => hits[index] !== undefined);
      else if (keepMode === 'unmatched') next = keepRows(next, (_, index) => hits[index] === undefined);
      return { table: next, did: `Matched ${matched.toLocaleString('en-US')} of ${count(table.rows.length, 'row')}${doubled ? `. ${count(doubled, 'row')} had more than one match, so the first was used` : ''}` };
    }

    case 'group': {
      const by = places(step.by);
      if (typeof by === 'string') return missing(by);
      if (by.length === 0) return stop('Choose a column to group by.');
      const groups = new Map<string, number[]>();
      table.rows.forEach((row, index) => {
        const key = by.map((column) => same(row[column])).join('\u0000');
        const group = groups.get(key);
        if (group) group.push(index); else groups.set(key, [index]);
      });
      const columns: Column[] = by.map((index) => table.columns[index]);
      const totals = step.totals.length > 0 ? step.totals : [{ column: '', how: 'count' as Total }];
      const work: Array<(rows: number[]) => string> = [];
      const usedKeys = new Set<string>(columns.map((column) => column.key));
      for (const total of totals) {
        const at = total.column ? placeOf(table, total.column) : -1;
        if (total.column && at < 0) return missing(total.column);
        const name = at < 0 ? 'Rows' : `${TOTAL_NAMES[total.how]} of ${table.columns[at].name}`;
        const baseKey = `${step.id}:${total.how}:${total.column}`;
        let colKey = baseKey;
        for (let suffix = 2; usedKeys.has(colKey); suffix += 1) colKey = `${baseKey}:${suffix}`;
        usedKeys.add(colKey);
        columns.push({ key: colKey, name: freeName(columns, name) });
        const read = at < 0 ? null : amounts(table, at, habits);
        work.push((rows) => {
          if (at < 0) return String(rows.length);
          const cells = rows.map((index) => table.rows[index][at]);
          if (total.how === 'count') return String(cells.filter((cell) => cell.trim()).length);
          if (total.how === 'first') return cells.find((cell) => cell.trim()) ?? '';
          if (total.how === 'list') return [...new Map(cells.filter((cell) => cell.trim()).map((cell) => [same(cell), cell])).values()].join(', ');
          let found: Amount | null = null;
          let index = -1;
          let sum = 0;
          let used = 0;
          rows.forEach((row) => {
            const amount = read!(table.rows[row]);
            if (!amount) return;
            sum += amount.value;
            used += 1;
            if (!found || (total.how === 'least' && amount.value < found.value) || (total.how === 'most' && amount.value > found.value)) { found = amount; index = row; }
          });
          if (used === 0) return '';
          if (total.how === 'least' || total.how === 'most') return table.rows[index][at];
          return numberText(total.how === 'sum' ? sum : sum / used, (found as Amount | null)?.symbol);
        });
      }
      const rows: string[][] = [];
      const ids: RowId[] = [];
      for (const [key, members] of groups) {
        rows.push([...by.map((column) => table.rows[members[0]][column]), ...work.map((total) => total(members))]);
        // A bar parts the row from the column where a typed-over cell is kept.
        ids.push(`g:${key.replaceAll('|', '¦')}`);
      }
      return { table: { columns, rows, ids }, did: `Made ${count(rows.length, 'group')} from ${count(table.rows.length, 'row')}` };
    }

    case 'stack': {
      const at = places(step.columns);
      if (typeof at === 'string') return missing(at);
      if (at.length === 0) return stop('Choose the columns to turn into rows.');
      const rest = table.columns.map((_, index) => index).filter((index) => !at.includes(index));
      const kept = rest.map((index) => table.columns[index]);
      const nameColumn = { key: `${step.id}:name`, name: freeName(kept, step.name || 'Name') };
      const columns = [...kept, nameColumn, { key: `${step.id}:value`, name: freeName([...kept, nameColumn], step.value || 'Value') }];
      const rows: string[][] = [];
      const ids: RowId[] = [];
      table.rows.forEach((row, index) => at.forEach((column, number) => {
        rows.push([...rest.map((from) => row[from]), table.columns[column].name, row[column]]);
        ids.push(`st:${table.ids[index]}~${number}`);
      }));
      return { table: { columns, rows, ids }, did: `Made ${count(rows.length, 'row')} from ${table.rows.length.toLocaleString('en-US')}` };
    }

    case 'turn': {
      if (table.rows.length > 16_000) return stop('There are too many rows to turn into columns. Excel holds 16,384 columns.');
      const columns: Column[] = [{ key: `${step.id}:names`, name: table.columns[0]?.name ?? 'Name' }];
      table.rows.forEach((row, index) => columns.push({ key: `${step.id}:row ${table.ids[index]}`, name: freeName(columns, row[0]?.trim() || `Row ${index + 1}`) }));
      return {
        table: { columns, rows: table.columns.slice(1).map((column, index) => [column.name, ...table.rows.map((row) => row[index + 1])]), ids: table.columns.slice(1).map((column) => `t:${column.key.replaceAll('|', '¦')}`) },
        did: `${count(Math.max(0, table.columns.length - 1), 'row')} and ${count(columns.length, 'column')} now`,
      };
    }

    case 'number': return { table: insert(table, -1, [{ key: `${step.id}:1`, name: freeName(table.columns, step.name || 'No.') }], (_, index) => [String(index + 1)]), did: `Numbered ${count(table.rows.length, 'row')}` };

    case 'edit': {
      const rowAt = new Map(table.ids.map((id, index) => [String(id), index]));
      const rows = table.rows.slice();
      let done = 0;
      const all = Object.entries(step.cells);
      for (const [key, value] of all) {
        const bar = key.indexOf('|');
        const row = rowAt.get(key.slice(0, bar));
        const column = table.columns.findIndex((item) => item.key === key.slice(bar + 1));
        if (row === undefined || column < 0) continue;
        if (rows[row] === table.rows[row]) rows[row] = rows[row].slice();
        rows[row][column] = value;
        done += 1;
      }
      return { table: done ? { ...table, rows } : table, did: `${cellsChanged(done)}${done < all.length ? `. ${count(all.length - done, 'cell')} is no longer here`.replace(/(\d+ cells) is/, '$1 are') : ''}` };
    }

    case 'remove': {
      const gone = new Set(step.rows.map(String));
      const next = keepRows(table, (_, index) => !gone.has(String(table.ids[index])));
      return { table: next, did: byRows(table.rows.length, next.rows.length) };
    }

    default: return { table, did: '' };
  }
}

const quote = (text: string) => (text === '' ? 'nothing' : text === ' ' ? 'a space' : text === '\n' ? 'a new line' : text === '\t' ? 'a tab' : `“${text}”`);
const listed = (names: string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '');
const TESTS: Record<Test, string> = { is: 'is', isnt: 'isn’t', has: 'contains', hasnt: 'doesn’t contain', starts: 'starts with', ends: 'ends with', blank: 'is blank', filled: 'isn’t blank', over: 'is more than', under: 'is less than', pattern: 'fits the pattern' };
export const TEST_NAMES = TESTS;

/** A step in words. */
export function sayStep(step: Step, nameOf: (key: string) => string, fileName: (id: string) => string = () => 'another file'): string {
  const where = (columns: string[] | null) => (columns === null ? '' : ` in ${listed(columns.map(nameOf))}`);
  const as = (name: string) => (name.trim() ? ` as ${name.trim()}` : '');
  switch (step.type) {
    case 'replace': return `Replace ${quote(step.find)} with ${quote(step.put)}${where(step.columns)}`;
    case 'rows': return `${step.keep ? 'Keep' : 'Remove'} rows where ${step.column === null ? 'any column' : nameOf(step.column)} ${TESTS[step.test]}${NEEDS_NOTHING.has(step.test) ? '' : ` ${step.value === '' ? 'blank' : step.value}`}`;
    case 'repeats': return `Remove repeated rows${step.columns === null ? '' : `, going by ${listed(step.columns.map(nameOf))}`}`;
    case 'split': return `Split ${nameOf(step.column)} at ${quote(step.by)}${step.into === 'rows' ? ' into rows' : ''}`;
    case 'join': return `Join ${listed(step.columns.map(nameOf))}${as(step.name)}`;
    case 'part': {
      const what = { before: `the part before ${quote(step.a)}`, after: `the part after ${quote(step.a)}`, between: `the part between ${quote(step.a)} and ${quote(step.b)}`, first: `the first ${step.a} characters`, last: `the last ${step.a} characters`, number: 'the number', pattern: `what fits ${quote(step.a)}` }[step.take];
      return `Take ${what} from ${nameOf(step.column)}${as(step.name)}`;
    }
    case 'fill': return `Fill blanks${where(step.columns)} ${step.how === 'above' ? 'from the cell above' : `with ${quote(step.value)}`}`;
    case 'change': return `${{ tidy: 'Tidy spaces', upper: 'Make capitals', lower: 'Make lowercase', title: 'Capitalize each word', sentence: 'Capitalize the first word', common: 'Use one spelling' }[step.to]}${where(step.columns)}`;
    case 'sort': return `Sort by ${step.by.map((item) => `${nameOf(item.column)}${item.down ? ' (highest first)' : ''}`).join(', then ')}`;
    case 'math': return `${nameOf(step.a)} ${{ '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by' }[step.op]} ${step.b ? nameOf(step.b) : step.value}${as(step.name)}`;
    case 'match': {
      const mode = step.keepMode ?? (step.only ? 'matched' : 'all');
      if (step.bring.length > 0) return `Bring ${listed(step.bring.map(nameOf))} from ${fileName(step.file)}`;
      return `${mode === 'unmatched' ? 'Keep rows not in' : 'Keep rows that are in'} ${fileName(step.file)}`;
    }
    case 'group': return `Group by ${listed(step.by.map(nameOf))}`;
    case 'stack': return `Turn ${listed(step.columns.map(nameOf))} into rows`;
    case 'turn': return 'Swap rows and columns';
    case 'number': return 'Number the rows';
    case 'edit': return `Cells typed over (${Object.keys(step.cells).length})`;
    case 'remove': return `Remove ${count(step.rows.length, 'chosen row')}`;
    default: return '';
  }
}

