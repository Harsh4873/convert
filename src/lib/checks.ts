import type { ColumnSetup, Reading, RowId, Step } from '../types';
import { isNumeric, saysBlank, valueOf } from './kinds';
import type { ReadResult } from './read';
import { count, usualSpelling } from './steps';
import { shownColumns, type View, type ViewColumn } from './columns';
import { readDate, showSerial } from './when';

type Bare<T> = T extends Step ? Omit<T, 'id' | 'on'> : never;
export type NewStep = Bare<Step>;

/** Something worth a look, with a way to deal with it. */
export interface Check {
  id: string;
  text: string;
  label?: string;
  step?: NewStep;
  reading?: Partial<Reading>;
  columns?: ColumnSetup[];
  /** Rows to show on their own. */
  rows?: RowId[];
}

const names = (items: readonly string[], most = 3) => (items.length > most ? `${items.slice(0, most - 1).join(', ')} and ${items.length - most + 1} more` : items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0]);
const short = (text: string) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 24 ? `${line.slice(0, 22)}…` : line; };
const KIND_WORDS: Partial<Record<ViewColumn['format']['kind'], [string, string]>> = {
  number: ['a number', 'numbers'], money: ['an amount', 'amounts'], percent: ['a percent', 'percents'], date: ['a date', 'dates'], datetime: ['a date', 'dates'], time: ['a time', 'times'], truth: ['true or false', 'true or false'], link: ['a link', 'links'],
};

const UNIT = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*([A-Za-zµμ°²³/%][A-Za-zµμ°²³/%0-9]{0,7})$/;

/** Look through a finished table for things people usually want to fix. */
export function findChecks(view: View, read: ReadResult): Check[] {
  const { table, habits } = view;
  const { rows, ids } = table;
  const columns = shownColumns(view);
  const checks: Check[] = [];
  if (rows.length === 0) return checks;

  // Dates that could be read two ways
  const unclear = columns.filter((column) => column.found.unclear && (column.format.kind === 'date' || column.format.kind === 'datetime') && column.setup?.dayFirst === undefined && column.setup?.kind === undefined);
  if (unclear.length > 0) {
    const [column] = unclear;
    const example = rows.map((row) => row[column.at]).find((raw) => readDate(raw, column.format.dayFirst)?.unclear);
    const say = (dayFirst: boolean) => showSerial(Math.floor(readDate(example!, dayFirst)!.serial), 'mmm d, yyyy');
    if (example) {
      checks.push({
        id: 'dates', text: `${short(example)} in ${column.name} is read as ${say(column.format.dayFirst)}.`, label: `Read it as ${say(!column.format.dayFirst)}`,
        reading: { dates: column.format.dayFirst ? 'month' : 'day' },
      });
    }
  }

  // Cells that don't fit their column
  for (const column of columns) {
    const words = KIND_WORDS[column.format.kind];
    if (!words || (column.found.odd === 0 && !column.setup?.kind)) continue;
    const odd: Array<{ id: RowId; text: string }> = [];
    rows.forEach((row, index) => { const value = valueOf(row[column.at], column.format, habits.blanks); if (value.type === 'text' && value.odd) odd.push({ id: ids[index], text: row[column.at] }); });
    if (odd.length === 0) continue;
    checks.push({
      id: `odd ${column.key}`, text: `${count(odd.length, 'cell')} in ${column.name} ${odd.length === 1 ? `isn’t ${words[0]}` : `aren’t ${words[1]}`}: ${names([...new Set(odd.map((item) => short(item.text)))])}.`, label: odd.length === 1 ? 'Show it' : 'Show them', rows: odd.map((item) => item.id),
    });
  }

  // A total at the bottom would be counted twice
  const last = rows[rows.length - 1];
  const label = columns.map((column) => last[column.at].trim()).find(Boolean) ?? '';
  if (rows.length > 2 && /^(?:grand |sub-?)?totals?\b|^sum\b/i.test(label)) {
    const adds = columns.some((column) => {
      if (column.format.kind !== 'number' && column.format.kind !== 'money') return false;
      const numbers = rows.map((row) => { const value = valueOf(row[column.at], column.format, habits.blanks); return value.type === 'number' ? value.value : 0; });
      const total = numbers.pop()!;
      return total !== 0 && Math.abs(numbers.reduce((sum, value) => sum + value, 0) - total) < Math.max(0.011, Math.abs(total) * 1e-6);
    });
    if (adds) checks.push({ id: 'total', text: 'The last row is a total of the rows above it.', label: 'Remove it', step: { type: 'remove', rows: [ids[ids.length - 1]] } });
  }

  // Exact repeats
  const seen = new Set<string>();
  let repeats = 0;
  for (const row of rows) {
    const key = columns.map((column) => row[column.at].trim().toLowerCase()).join('\u0000');
    if (seen.has(key)) repeats += 1; else seen.add(key);
  }
  if (repeats > 0) {
    const all = columns.length === view.columns.length;
    checks.push({ id: 'repeats', text: `${count(repeats, 'row')} ${repeats === 1 ? 'repeats' : 'repeat'} another row.`, label: repeats === 1 ? 'Remove it' : 'Remove them', step: { type: 'repeats', columns: all ? null : columns.map((column) => column.key), last: false } });
  }

  const empty = columns.filter((column) => column.found.filled === 0);
  if (empty.length > 0 && empty.length < columns.length) {
    checks.push({ id: 'empty', text: empty.length === 1 ? `${empty[0].name} is empty.` : `${empty.length} columns are empty: ${names(empty.map((column) => column.name))}.`, label: empty.length === 1 ? 'Leave it out' : 'Leave them out', columns: empty.map((column) => ({ key: column.key, hidden: true })) });
  }

  const sample = rows.length > 20_000 ? rows.slice(0, 20_000) : rows;
  columns.forEach((column, place) => {
    const { at } = column;
    if (column.found.filled === 0) return;
    const values = sample.map((row) => row[at]);

    // A name written once for a whole group of rows
    if (place < 3 && rows.length > 3 && !isNumeric(column.format.kind) && values[0].trim()) {
      const filled = values.filter((value) => value.trim());
      const runs = filled.length > 1 && filled.every((value, index) => index === 0 || value.trim() !== filled[index - 1].trim());
      const rest = columns.filter((other) => other !== column && other.found.filled >= rows.length * 0.95);
      if (runs && filled.length <= values.length * 0.6 && rest.length > 0 && new Set(filled.map((value) => value.trim())).size === filled.length) {
        checks.push({ id: `fill ${column.key}`, text: `${column.name} is only filled in on the first row of each group.`, label: 'Fill in the rest', step: { type: 'fill', columns: [column.key], how: 'above', value: '' } });
        return;
      }
    }
    if (column.format.kind !== 'text') return;

    const usual = usualSpelling(values);
    if (usual.size > 0) {
      const [key, best] = [...usual][0];
      const other = values.find((value) => value.replace(/\s+/g, ' ').trim().toLowerCase() === key && value !== best)!;
      const spaces = other.replace(/\s+/g, ' ').trim() === best;
      checks.push({
        id: `spelling ${column.key}`,
        text: usual.size > 1 ? `${usual.size} values in ${column.name} are written in more than one way, such as ${short(best)} and ${spaces ? 'the same with extra spaces' : short(other)}.` : `${short(best)} in ${column.name} is also written ${spaces ? 'with extra spaces' : short(other)}.`,
        label: 'Use one spelling', step: { type: 'change', columns: [column.key], to: 'common' },
      });
    }

    // Numbers that carry their unit
    if (!habits.comma) {
      const units = new Map<string, number>();
      let filled = 0;
      for (const value of values) {
        if (!value.trim() || (habits.blanks && saysBlank(value))) continue;
        filled += 1;
        const unit = UNIT.exec(value.trim())?.[1];
        if (unit) units.set(unit, (units.get(unit) ?? 0) + 1);
      }
      const [unit, times] = [...units].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
      if (filled > 2 && times === filled && !table.columns.some((other) => other.name === `${column.name} (${unit})`)) {
        checks.push({ id: `unit ${column.key}`, text: `${column.name} holds numbers with ${unit} after them, so Excel can’t add them up.`, label: 'Make a column of numbers', step: { type: 'part', column: column.key, take: 'number', a: '', b: '', name: `${column.name} (${unit})` } });
      }
    }
  });

  for (const [index, text] of read.notes.entries()) checks.push({ id: `note ${index}`, text });
  if (read.used.layout === 'lines' && columns.length === 1 && rows.length > 1) checks.push({ id: 'lines', text: 'No columns were found, so each line is one cell.' });
  return checks;
}

