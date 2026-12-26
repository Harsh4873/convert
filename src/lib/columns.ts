import type { ColumnSetup, Format, RowId, Setup, Table } from '../types';
import { applySetup, isNumeric, show, showNumber, valueOf, type Found, type Habits } from './kinds';
import { foundIn } from './steps';
import { showSerial } from './when';

export interface ViewColumn {
  key: string;
  name: string;
  /** Its name before anyone changed it. */
  was: string;
  /** Where it is in each row. */
  at: number;
  hidden: boolean;
  found: Found;
  format: Format;
  setup?: ColumnSetup;
}

export interface View {
  table: Table;
  habits: Habits;
  /** Every column in the chosen order, hidden ones included. */
  columns: ViewColumn[];
}

/** The chosen order, with columns it doesn't know placed next to the one they came after. */
export function orderOf(keys: readonly string[], order: readonly string[]): string[] {
  const here = new Set(keys);
  const out = order.filter((key, index) => here.has(key) && order.indexOf(key) === index);
  if (out.length === 0) return [...keys];
  const placed = new Set(out);
  keys.forEach((key, index) => {
    if (placed.has(key)) return;
    out.splice(index > 0 ? out.indexOf(keys[index - 1]) + 1 : 0, 0, key);
    placed.add(key);
  });
  return out;
}

export function viewOf(table: Table, setup: Pick<Setup, 'columns' | 'order'>, habits: Habits, mixed: string | null = null): View {
  const places = new Map(table.columns.map((column, index) => [column.key, index]));
  const setups = new Map(setup.columns.map((item) => [item.key, item]));
  const columns = orderOf(table.columns.map((column) => column.key), setup.order).map((key): ViewColumn => {
    const at = places.get(key)!;
    const column = table.columns[at];
    const own = setups.get(key);
    const found = foundIn(table, at, habits);
    const start: Format = key === mixed && found.format.kind === 'text' ? { ...found.format, kind: 'mixed', comma: habits.comma, dayFirst: habits.dayFirst } : found.format;
    return {
      key, at, found, setup: own, was: column.was ?? column.name, name: column.name, hidden: own?.hidden ?? false,
      format: applySetup(start, own, () => table.rows.map((row) => row[at]), habits),
    };
  });
  return { table, habits, columns };
}

export const shownColumns = (view: View) => view.columns.filter((column) => !column.hidden);

/** Write a value the way the column shows its cells. A mean gets one more digit, and long sums get commas. */
export function showValue(value: number, format: Format, of: 'cell' | 'sum' | 'mean' = 'cell'): string {
  const mean = of === 'mean';
  switch (format.kind) {
    case 'date':
    case 'datetime':
    case 'time': return showSerial(value, format.look);
    case 'percent': return `${showNumber(value * 100, { ...format, decimals: mean ? Math.min(6, (format.decimals ?? 0) + 1) : format.decimals })}%`;
    case 'money': {
      const text = showNumber(Math.abs(value), { ...format, thousands: true });
      const minus = value < 0 ? '-' : '';
      return format.symbolAfter ? `${minus}${text} ${format.symbol}` : `${minus}${format.symbol}${/[A-Za-z.]$/.test(format.symbol) ? ' ' : ''}${text}`;
    }
    default: {
      if (format.power) return showNumber(value, format);
      const decimals = mean && format.decimals === 0 && !Number.isInteger(value) ? 1 : format.decimals;
      return showNumber(mean && decimals === null ? Number(value.toPrecision(6)) : value, { ...format, decimals, thousands: format.thousands || (of !== 'cell' && Math.abs(value) >= 10_000) });
    }
  }
}

export interface Stats {
  filled: number;
  blank: number;
  different: number;
  /** The values that turn up most, when any repeat. */
  common: Array<{ text: string; count: number }>;
  /** Cells that don't fit the column. */
  odd: Array<{ id: RowId; text: string }>;
  numbers?: { least: string; most: string; middle: string; average?: string; total?: string };
  /** How many values fall in each of a row of equal steps from the lowest to the highest. */
  bars?: { counts: number[]; from: string[]; to: string[] };
  /** The fewest and most characters in a cell of text. */
  letters?: { least: number; most: number };
}

const STEPS = 12;

/** Figures about one column. */
export function statsOf(view: View, column: ViewColumn): Stats {
  const { rows, ids } = view.table;
  const { format, at } = column;
  const counts = new Map<string, { text: string; count: number }>();
  const odd: Stats['odd'] = [];
  const numbers: number[] = [];
  let filled = 0;
  let fewest = Infinity;
  let longest = 0;
  const numeric = isNumeric(format.kind);
  for (let index = 0; index < rows.length; index += 1) {
    const raw = rows[index][at];
    const value = format.kind === 'mixed' ? (raw.trim() ? { type: 'text' as const, text: raw, odd: false } : { type: 'blank' as const }) : valueOf(raw, format, view.habits.blanks);
    if (value.type === 'blank') continue;
    filled += 1;
    if (value.type === 'number') numbers.push(value.value);
    if (value.type === 'text' && value.odd) odd.push({ id: ids[index], text: raw });
    fewest = Math.min(fewest, raw.length);
    longest = Math.max(longest, raw.length);
    const key = value.type === 'number' ? `n${value.value}` : raw.replace(/\s+/g, ' ').trim().toLowerCase();
    const seen = counts.get(key);
    if (seen) seen.count += 1; else counts.set(key, { text: raw, count: 1 });
  }
  const common = counts.size < filled ? [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5).filter((item) => item.count > 1).map((item) => ({ text: show(item.text, format, view.habits.blanks).text, count: item.count })) : [];
  const stats: Stats = { filled, blank: rows.length - filled, different: counts.size, common, odd };
  if (!numeric) return filled > 0 ? { ...stats, letters: { least: fewest, most: longest } } : stats;
  if (numbers.length === 0) return stats;

  const sorted = Float64Array.from(numbers).sort();
  const least = sorted[0];
  const most = sorted[sorted.length - 1];
  const half = sorted.length / 2;
  const middle = sorted.length % 2 ? sorted[Math.floor(half)] : (sorted[half - 1] + sorted[half]) / 2;
  const total = sorted.reduce((sum, value) => sum + value, 0);
  const isDate = format.kind === 'date' || format.kind === 'datetime';
  const say = (value: number, of?: 'cell' | 'sum' | 'mean') => showValue(value, format, of);
  stats.numbers = {
    least: say(least), most: say(most), middle: say(isDate ? Math.floor(middle) : middle, 'mean'),
    ...(isDate ? {} : { average: say(total / sorted.length, 'mean') }),
    ...(isDate || format.kind === 'percent' ? {} : { total: say(Number(total.toPrecision(15)), 'sum') }),
  };
  if (most > least && sorted.length > 4) {
    // Whole numbers in a small range get a bar each, so none has a gap beside it.
    const all = numbers.every(Number.isInteger);
    const steps = all && most - least < STEPS * 2 ? Math.min(STEPS * 2, most - least + 1) : STEPS;
    const each = all && most - least < STEPS * 2;
    const width = each ? 1 : (most - least) / steps;
    const bars = Array<number>(steps).fill(0);
    for (const value of sorted) bars[Math.min(steps - 1, Math.floor((value - least) / width))] += 1;
    stats.bars = {
      counts: bars,
      from: bars.map((_, index) => say(least + index * width, each ? 'cell' : 'mean')),
      to: bars.map((_, index) => say(each ? least + index : least + (index + 1) * width, each ? 'cell' : 'mean')),
    };
  }
  return stats;
}
