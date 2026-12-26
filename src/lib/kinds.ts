import type { ColumnSetup, Format, Kind, Reading } from '../types';
import { isCode, readMoney, readNumber, readPercent } from './numbers';
import { lookOf, readCompactDate, readDate, readTime, readUnixTime, showSerial, type DateRead, type DateStyle } from './when';

export const TEXT: Format = { kind: 'text', decimals: null, thousands: false, power: false, symbol: '', symbolAfter: false, comma: false, dayFirst: false, look: '' };

export const KIND_NAMES: Record<Kind, string> = {
  text: 'Text', number: 'Number', money: 'Money', percent: 'Percent', date: 'Date', datetime: 'Date and time', time: 'Time', truth: 'True or false', link: 'Link', mixed: 'Each cell on its own',
};

const BLANKS = new Set(['', 'na', 'n/a', '#n/a', 'nan', 'null', 'none', 'nil', '-', '--', '---', '–', '—', '\\n', '.', '?', 'missing']);
/** Whether a cell only says that there is nothing in it. */
export const saysBlank = (raw: string) => raw.length < 9 && BLANKS.has(raw.trim().toLowerCase());
const isEmpty = (raw: string) => raw === '' || !raw.trim();

/** How this file writes numbers and dates, for columns that don't show it themselves. */
export interface Habits { comma: boolean; dayFirst: boolean; blanks: boolean }

export interface Found {
  format: Format;
  /** Cells with something in them. */
  filled: number;
  /** Cells that don't fit the kind and stay text. */
  odd: number;
  /** Cells such as NA that count as blank. */
  markers: number;
  /** Dates in it could be read with the day or the month first. */
  unclear: boolean;
}

/** Look through a whole table once for how it writes numbers and dates. */
export function habitsOf(rows: readonly string[][], reading: Pick<Reading, 'decimal' | 'dates' | 'blanks'>): Habits {
  let comma = 0;
  let point = 0;
  let day = 0;
  let month = 0;
  const step = Math.max(1, Math.floor(rows.length / 3000));
  for (let index = 0; index < rows.length; index += step) {
    for (const cell of rows[index]) {
      if (cell.length < 3 || cell.length > 45) continue;
      const hasMark = cell.includes('.') || cell.includes(',');
      if (hasMark) {
        const bare = cell.replace(/[^\d.,()+\-eE]/g, '');
        if (readNumber(bare, false)?.style === 'point') point += 1;
        else if (readNumber(bare, true)?.style === 'comma') comma += 1;
      }
      if (cell.includes('/') || cell.includes('-')) {
        const order = readDate(cell)?.order;
        if (order === 'day') day += 1;
        else if (order === 'month') month += 1;
      }
    }
  }
  return {
    comma: reading.decimal ? reading.decimal === 'comma' : comma > 0 && point < comma,
    dayFirst: reading.dates ? reading.dates === 'day' : day > month,
    blanks: reading.blanks,
  };
}

const most = <T,>(counts: Map<T, number>): T | undefined => [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
const add = <T,>(counts: Map<T, number>, value: T) => { counts.set(value, (counts.get(value) ?? 0) + 1); };

function dateFormat(reads: { styles: Map<DateStyle, number>; time: boolean; seconds: boolean; day: number; month: number }, dayFirst: boolean): Format {
  const first = reads.day > reads.month || (reads.day === reads.month && dayFirst);
  const look = lookOf(most(reads.styles) ?? 'iso', first);
  return { ...TEXT, kind: reads.time ? 'datetime' : 'date', dayFirst: first, look: reads.time ? `${look} ${reads.seconds ? 'hh:mm:ss' : 'h:mm'}` : look };
}

const ENOUGH = 0.9;

/**
 * Work out what a column holds from everything in it. Nine in ten cells have to fit, and one code with a leading
 * zero is enough to keep the whole column as text.
 */
export function findFormat(values: readonly string[], name: string, habits: Habits): Found {
  const filled: string[] = [];
  let markers = 0;
  for (const raw of values) {
    if (isEmpty(raw)) continue;
    if (habits.blanks && saysBlank(raw)) markers += 1;
    else filled.push(raw);
  }
  const all = filled.length + markers;
  const text: Found = { format: TEXT, filled: all, odd: 0, markers: 0, unclear: false };
  if (filled.length === 0) return text;
  const need = filled.length * ENOUGH;
  /** Try a kind on every cell, giving up as soon as too many don't fit. */
  const tryAll = (fits: (raw: string) => boolean): number => {
    let misses = 0;
    for (const raw of filled) if (!fits(raw)) { misses += 1; if (filled.length - misses < need) return -1; }
    return misses;
  };
  const found = (format: Format, odd: number, unclear = false): Found => ({ format, filled: all, odd, markers, unclear });

  // Numbers
  let widest = 0;
  let same = true;
  let least = -1;
  let thousands = false;
  let power = 0;
  let code = false;
  let numbers = 0;
  let odd = tryAll((raw) => {
    const read = readNumber(raw, habits.comma);
    if (!read) return false;
    if (isCode(raw)) code = true;
    numbers += 1;
    if (read.power) power += 1;
    if (least >= 0 && read.decimals !== least) same = false;
    least = read.decimals;
    widest = Math.max(widest, read.decimals);
    thousands ||= read.thousands;
    return true;
  });
  if (odd >= 0) {
    if (code || /^(?:zip|postal|postcode|zip ?code|version|phone|fax)\b/i.test(name)) return text;
    if (/\bdate\b|^(?:day|dt|ymd)$/i.test(name.replace(/_/g, ' ')) && filled.every((raw) => readCompactDate(raw))) {
      return found({ ...TEXT, kind: 'date', look: 'yyyy-mm-dd' }, 0);
    }
    const allPower = power === numbers;
    const decimals = allPower || (same && widest <= 10) || thousands ? Math.min(widest, 10) : null;
    return found({ ...TEXT, kind: 'number', comma: habits.comma, decimals, thousands, power: allPower }, odd);
  }

  // Money, where a plain number may sit among amounts with a sign
  const symbols = new Map<string, number>();
  let after = 0;
  let marked = 0;
  widest = 0;
  thousands = false;
  odd = tryAll((raw) => {
    const read = readMoney(raw, habits.comma);
    if (read) { marked += 1; add(symbols, read.symbol); if (read.after) after += 1; }
    const plain = read ?? readNumber(raw, habits.comma);
    if (!plain) return false;
    widest = Math.max(widest, plain.decimals);
    thousands ||= plain.thousands;
    return true;
  });
  if (odd >= 0 && marked * 2 >= filled.length) {
    return found({ ...TEXT, kind: 'money', comma: habits.comma, decimals: widest === 1 ? 2 : Math.min(widest, 4), thousands: true, symbol: most(symbols)!, symbolAfter: after * 2 > marked }, odd);
  }

  widest = 0;
  odd = tryAll((raw) => { const read = readPercent(raw, habits.comma); if (read) widest = Math.max(widest, read.decimals); return read !== null; });
  if (odd >= 0) return found({ ...TEXT, kind: 'percent', comma: habits.comma, decimals: Math.min(widest, 6) }, odd);

  // Dates
  const reads = { styles: new Map<DateStyle, number>(), time: false, seconds: false, day: 0, month: 0 };
  let unclear = 0;
  odd = tryAll((raw) => {
    const read = readDate(raw, habits.dayFirst);
    if (!read) return false;
    add(reads.styles, read.style);
    reads.time ||= read.hasTime;
    reads.seconds ||= read.seconds;
    if (read.order) reads[read.order] += 1;
    if (read.unclear) unclear += 1;
    return true;
  });
  if (odd >= 0) return found(dateFormat(reads, habits.dayFirst), odd, unclear > 0 && reads.day === reads.month);

  let seconds = false;
  let half = false;
  let long = false;
  odd = tryAll((raw) => {
    const read = readTime(raw);
    if (!read) return false;
    seconds ||= read.seconds;
    half ||= read.half;
    long ||= read.long;
    return true;
  });
  if (odd >= 0) return found({ ...TEXT, kind: 'time', look: timeLook(seconds, half, long) }, odd);

  odd = tryAll((raw) => /^(?:true|false)$/i.test(raw.trim()));
  if (odd === 0) return found({ ...TEXT, kind: 'truth' }, 0);
  odd = tryAll((raw) => /^https?:\/\/\S+$/i.test(raw.trim()));
  if (odd >= 0) return { ...found({ ...TEXT, kind: 'link' }, odd), markers: 0 };
  return text;
}

const timeLook = (seconds: boolean, half: boolean, long: boolean) => (half ? (seconds ? 'h:mm:ss AM/PM' : 'h:mm AM/PM') : `${long || seconds ? '[h]' : 'h'}:mm${seconds ? ':ss' : ''}`);

/** What a cell holds once its column's kind is known. Text that doesn't fit stays text. */
export type Value =
  | { type: 'blank' }
  | { type: 'text'; text: string; odd: boolean }
  | { type: 'number'; value: number; symbol?: string; symbolAfter?: boolean }
  | { type: 'truth'; value: boolean }
  | { type: 'link'; text: string };

const BLANK: Value = { type: 'blank' };

const readAnyDate = (raw: string, dayFirst: boolean): DateRead | null => readDate(raw, dayFirst) ?? readCompactDate(raw) ?? readUnixTime(raw);

export function valueOf(raw: string, format: Format, blanks = true): Value {
  if (isEmpty(raw)) return BLANK;
  if (format.kind === 'text') return { type: 'text', text: raw, odd: false };
  if (blanks && saysBlank(raw)) return BLANK;
  const stays: Value = { type: 'text', text: raw, odd: true };
  switch (format.kind) {
    case 'number': {
      const read = readNumber(raw, format.comma) ?? readMoney(raw, format.comma) ?? readPercent(raw, format.comma);
      return read ? { type: 'number', value: read.value } : stays;
    }
    case 'money': {
      const read = readMoney(raw, format.comma);
      if (read) return { type: 'number', value: read.value, symbol: read.symbol, symbolAfter: read.after };
      const plain = readNumber(raw, format.comma);
      return plain ? { type: 'number', value: plain.value } : stays;
    }
    case 'percent': {
      const read = readPercent(raw, format.comma) ?? readNumber(raw, format.comma);
      return read ? { type: 'number', value: read.value } : stays;
    }
    case 'date':
    case 'datetime': {
      const read = readAnyDate(raw, format.dayFirst);
      if (!read) return stays;
      return { type: 'number', value: format.kind === 'date' ? Math.floor(read.serial + 1e-9) : read.serial };
    }
    case 'time': {
      const read = readTime(raw);
      if (read) return { type: 'number', value: read.serial };
      const date = readDate(raw, format.dayFirst);
      return date?.hasTime ? { type: 'number', value: date.serial - Math.floor(date.serial) } : stays;
    }
    case 'truth': {
      const word = raw.trim().toLowerCase();
      if (/^(?:true|yes|y|t|1|on)$/.test(word)) return { type: 'truth', value: true };
      return /^(?:false|no|n|f|0|off)$/.test(word) ? { type: 'truth', value: false } : stays;
    }
    case 'link':
      return /^(?:https?:\/\/|mailto:)\S+$/i.test(raw.trim()) ? { type: 'link', text: raw.trim() } : /^www\.\S+\.\S+$/i.test(raw.trim()) ? { type: 'link', text: `https://${raw.trim()}` } : stays;
    default:
      return { type: 'text', text: raw, odd: false };
  }
}

/** The kind for one cell, when a column holds a bit of everything. */
export const ownFormat = (raw: string, format: Format): Format => findFormat([raw], '', { comma: format.comma, dayFirst: format.dayFirst, blanks: true }).format;

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function showNumber(value: number, format: Pick<Format, 'decimals' | 'thousands' | 'power'>): string {
  if (format.power) return value.toExponential(format.decimals ?? undefined).replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  if (format.decimals === null) {
    const size = Math.abs(value);
    const text = String(Number(value.toPrecision(15)));
    if (!format.thousands || text.includes('e') || size < 1000) return text.replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
    const [whole, part] = text.split('.');
    return group(whole) + (part ? `.${part}` : '');
  }
  const [whole, part] = Math.abs(value).toFixed(format.decimals).split('.');
  const text = (format.thousands ? group(whole) : whole) + (part ? `.${part}` : '');
  return value < 0 && Number(value.toFixed(format.decimals)) !== 0 ? `-${text}` : text;
}

/** A cell the way Excel will show it. */
export function show(raw: string, format: Format, blanks = true): { text: string; odd: boolean } {
  const own = format.kind === 'mixed' ? ownFormat(raw, format) : format;
  const value = valueOf(raw, own, blanks);
  if (value.type === 'blank') return { text: '', odd: false };
  if (value.type === 'text') return { text: value.text, odd: value.odd };
  if (value.type === 'truth') return { text: value.value ? 'TRUE' : 'FALSE', odd: false };
  if (value.type === 'link') return { text: value.text, odd: false };
  switch (own.kind) {
    case 'percent': return { text: `${showNumber(value.value * 100, own)}%`, odd: false };
    case 'money': {
      const symbol = value.symbol ?? own.symbol;
      const text = showNumber(Math.abs(value.value), own);
      const minus = value.value < 0 ? '-' : '';
      return { text: (value.symbolAfter ?? own.symbolAfter) ? `${minus}${text} ${symbol}` : `${minus}${symbol}${/[A-Za-z.]$/.test(symbol) ? ' ' : ''}${text}`, odd: false };
    }
    case 'date':
    case 'datetime':
    case 'time': return { text: showSerial(value.value, own.look), odd: false };
    default: return { text: showNumber(value.value, own), odd: false };
  }
}

const isDateKind = (kind: Kind) => kind === 'date' || kind === 'datetime' || kind === 'time';
export const isNumeric = (kind: Kind) => kind === 'number' || kind === 'money' || kind === 'percent' || isDateKind(kind);

/** The format for a column once someone's own choices are laid over what was found. */
export function applySetup(found: Format, setup: ColumnSetup | undefined, values: () => readonly string[], habits: Habits): Format {
  if (!setup) return found;
  let format = found;
  if (setup.kind && setup.kind !== found.kind) {
    format = { ...TEXT, kind: setup.kind, comma: habits.comma, dayFirst: habits.dayFirst };
    if (isDateKind(setup.kind)) {
      const styles = new Map<DateStyle, number>();
      let day = 0;
      let month = 0;
      let seconds = false;
      let half = false;
      let long = false;
      for (const raw of values()) {
        if (setup.kind === 'time') {
          const time = readTime(raw);
          if (time) { seconds ||= time.seconds; half ||= time.half; long ||= time.long; }
          continue;
        }
        const read = readAnyDate(raw, habits.dayFirst);
        if (!read) continue;
        add(styles, read.style);
        seconds ||= read.seconds;
        if (read.order === 'day') day += 1;
        if (read.order === 'month') month += 1;
      }
      format = setup.kind === 'time' ? { ...format, look: timeLook(seconds, half, long) } : dateFormat({ styles, time: setup.kind === 'datetime', seconds, day, month }, habits.dayFirst);
    } else if (setup.kind === 'number' || setup.kind === 'money' || setup.kind === 'percent') {
      let widest = 0;
      let same = true;
      let before = -1;
      let thousands = false;
      const symbols = new Map<string, number>();
      let after = 0;
      for (const raw of values()) {
        const money = readMoney(raw, habits.comma);
        const read = money ?? readPercent(raw, habits.comma) ?? readNumber(raw, habits.comma);
        if (!read) continue;
        if (money) { add(symbols, money.symbol); if (money.after) after += 1; }
        if (before >= 0 && before !== read.decimals) same = false;
        before = read.decimals;
        widest = Math.max(widest, read.decimals);
        thousands ||= read.thousands;
      }
      const decimals = setup.kind === 'money' ? (widest > 0 ? Math.max(2, Math.min(widest, 4)) : 2) : same || thousands ? Math.min(widest, 10) : null;
      format = { ...format, decimals, thousands: thousands || setup.kind === 'money', symbol: setup.kind === 'money' ? most(symbols) ?? '$' : '', symbolAfter: after > 0 };
    }
  }
  if (setup.decimals !== undefined) format = { ...format, decimals: setup.decimals };
  if (setup.thousands !== undefined) format = { ...format, thousands: setup.thousands };
  if (isDateKind(format.kind) && format.kind !== 'time') {
    if (setup.dayFirst !== undefined && setup.dayFirst !== format.dayFirst) {
      const swapped = format.look.startsWith('m/d') ? format.look.replace('m/d', 'd/m') : format.look.startsWith('d/m') ? format.look.replace('d/m', 'm/d') : format.look;
      format = { ...format, dayFirst: setup.dayFirst, look: swapped };
    }
    if (setup.look) {
      const time = format.kind === 'datetime' ? / h+:mm(?::ss)?$/.exec(format.look)?.[0] ?? ' h:mm' : '';
      format = { ...format, look: setup.look + time };
    }
  }
  return format;
}

/** The pattern Excel uses to show a column. */
export function excelPattern(format: Format, symbol = format.symbol, symbolAfter = format.symbolAfter): string {
  const digits = (decimals: number) => (decimals > 0 ? `.${'0'.repeat(decimals)}` : '');
  const quoted = (text: string) => `"${text.replace(/"/g, '')}"`;
  switch (format.kind) {
    case 'number':
      if (format.power) return `0${digits(format.decimals ?? 1)}E+00`;
      return format.decimals === null ? 'General' : `${format.thousands ? '#,##0' : '0'}${digits(format.decimals)}`;
    case 'money': {
      const number = `${format.thousands ? '#,##0' : '0'}${digits(format.decimals ?? 2)}`;
      return symbolAfter ? `${number} ${quoted(symbol)}` : `${quoted(symbol + (/[A-Za-z.]$/.test(symbol) ? ' ' : ''))}${number}`;
    }
    case 'percent': return `0${digits(format.decimals ?? 0)}%`;
    case 'date':
    case 'datetime':
    case 'time': return format.look.replace(/ /g, '\\ ').replace(/,/g, '\\,').replace(/\\ AM\/PM/, ' AM/PM');
    default: return 'General';
  }
}
