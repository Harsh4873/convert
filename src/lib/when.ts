const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY_NAME = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\.?,?\\s+)?';
const CLOCK = '(\\d{1,2}):([0-5]\\d)(?::([0-5]\\d|60)(?:[.,](\\d{1,9}))?)?\\s*([ap]\\.?m\\.?)?';
const ZONE = '\\s*(?:Z|UTC|GMT|[A-Z]{3,4}|[+-]\\d{2}:?\\d{2})?';

const YEAR_FIRST = new RegExp(`^(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?:(?:[T ]|\\s+)${CLOCK}${ZONE})?$`, 'i');
const YEAR_LAST = new RegExp(`^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{4}|\\d{2})(?:,?\\s+${CLOCK}${ZONE})?$`, 'i');
const DAY_WORD = new RegExp(`^${DAY_NAME}(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${MONTH}\\.?,?[\\s-]+(\\d{4}|\\d{2})(?:,?\\s+${CLOCK}${ZONE})?$`, 'i');
const WORD_DAY = new RegExp(`^${DAY_NAME}${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?:,?\\s+${CLOCK}${ZONE})?$`, 'i');
/** What the date command and many logs print: Fri Dec 25 14:01:02 CST 2026. */
const SYSTEM = new RegExp(`^${DAY_NAME}${MONTH}\\s+(\\d{1,2})\\s+${CLOCK}(?:\\s+[A-Z]{3,4})?\\s+(\\d{4})$`, 'i');
const ACCESS_LOG = /^(\d{1,2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s+[+-]\d{4})?$/;
const COMPACT = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/;

export type DateStyle = 'iso' | 'slashes' | 'dots' | 'dashes' | 'day-word' | 'word-day';

export interface DateRead {
  /** Days since the start Excel counts from, with the time as a part of a day. */
  serial: number;
  hasTime: boolean;
  seconds: boolean;
  style: DateStyle;
  /** Set when only one order fits: 25/12/2026 has the day first. */
  order: 'month' | 'day' | null;
  /** The same digits would be a different date the other way round. */
  unclear: boolean;
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The day number Excel uses. Dates before March 1900 have none it gets right. */
export function serialOf(year: number, month: number, day: number): number | null {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  const days = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000);
  return days >= 61 && year <= 9999 ? days : null;
}

function clock(hour: string | undefined, minute: string | undefined, second: string | undefined, part: string | undefined, half: string | undefined): number | null {
  if (hour === undefined) return 0;
  let hours = Number(hour);
  if (half) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (half[0].toLowerCase() === 'p' ? 12 : 0);
  }
  if (hours > 23) return null;
  return (hours * 3600 + Number(minute) * 60 + Number(second ?? 0) + Number(`0.${part ?? 0}`)) / 86_400;
}

const fullYear = (text: string) => (text.length === 2 ? Number(text) + (Number(text) < 70 ? 2000 : 1900) : Number(text));
const monthNumber = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

/** A date, with or without a time. A time zone is left alone: the time stays as it was written. */
export function readDate(raw: string, dayFirst = false): DateRead | null {
  const text = raw.trim();
  if (text.length < 6 || text.length > 45) return null;
  const made = (year: number, month: number, day: number, time: (string | undefined)[], style: DateStyle, order: DateRead['order'] = null, unclear = false): DateRead | null => {
    const serial = serialOf(year, month, day);
    const part = clock(time[0], time[1], time[2], time[3], time[4]);
    if (serial === null || part === null) return null;
    return { serial: serial + part, hasTime: time[0] !== undefined, seconds: time[2] !== undefined, style, order, unclear };
  };
  const first = text.charCodeAt(0);
  if (first >= 48 && first <= 57) {
    let match = YEAR_FIRST.exec(text);
    if (match) return made(Number(match[1]), Number(match[3]), Number(match[4]), match.slice(5, 10), 'iso');
    match = YEAR_LAST.exec(text);
    if (match) {
      const a = Number(match[1]);
      const b = Number(match[3]);
      const order = a > 12 ? 'day' : b > 12 ? 'month' : null;
      const style = match[2] === '/' ? 'slashes' : match[2] === '.' ? 'dots' : 'dashes';
      const day = order === 'day' || (order === null && (dayFirst || style === 'dots'));
      return made(fullYear(match[4]), day ? b : a, day ? a : b, match.slice(5, 10), style, style === 'dots' ? null : order, order === null && a !== b && style !== 'dots');
    }
    match = DAY_WORD.exec(text);
    if (match) return made(fullYear(match[3]), monthNumber(match[2]), Number(match[1]), match.slice(4, 9), 'day-word');
    match = ACCESS_LOG.exec(text);
    if (match) return made(Number(match[3]), monthNumber(match[2]), Number(match[1]), [match[4], match[5], match[6]], 'day-word');
    return null;
  }
  let match = WORD_DAY.exec(text);
  if (match) return made(Number(match[3]), monthNumber(match[1]), Number(match[2]), match.slice(4, 9), 'word-day');
  match = SYSTEM.exec(text);
  if (match) return made(Number(match[8]), monthNumber(match[1]), Number(match[2]), match.slice(3, 8), 'word-day');
  match = DAY_WORD.exec(text);
  return match && made(fullYear(match[3]), monthNumber(match[2]), Number(match[1]), match.slice(4, 9), 'day-word');
}

/** 20261225 only counts as a date when someone says so, or the column is called one. */
export function readCompactDate(raw: string): DateRead | null {
  const match = COMPACT.exec(raw.trim());
  const serial = match && serialOf(Number(match[1]), Number(match[2]), Number(match[3]));
  if (!match || !serial) return null;
  const part = clock(match[4], match[5], match[6], undefined, undefined);
  return part === null ? null : { serial: serial + part, hasTime: match[4] !== undefined, seconds: match[4] !== undefined, style: 'iso', order: null, unclear: false };
}

/** Seconds or milliseconds counted from 1970, which many programs store. */
export function readUnixTime(raw: string): DateRead | null {
  const text = raw.trim();
  if (!/^\d{10}(?:\.\d+)?$|^\d{13}$/.test(text)) return null;
  const seconds = text.length === 13 ? Number(text) / 1000 : Number(text);
  return { serial: seconds / 86_400 + 25_569, hasTime: true, seconds: true, style: 'iso', order: null, unclear: false };
}

export interface TimeRead { serial: number; seconds: boolean; half: boolean; long: boolean; tenths: boolean }
const TIME = /^(?:(\d{1,4})-)?(\d{1,4}):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,9}))?)?\s*([ap]\.?m\.?)?$/i;

/** A time of day or how long something took: 14:32, 2:32 PM, 00:14:22, 1-02:03:04. */
export function readTime(raw: string): TimeRead | null {
  const match = TIME.exec(raw.trim());
  if (!match) return null;
  const [, days, hour, minute, second, part, half] = match;
  let hours = Number(hour);
  if (half) {
    if (hours < 1 || hours > 12 || days) return null;
    hours = (hours % 12) + (half[0].toLowerCase() === 'p' ? 12 : 0);
  }
  const total = Number(days ?? 0) * 86_400 + hours * 3600 + Number(minute) * 60 + Number(second ?? 0) + Number(`0.${part ?? 0}`);
  return { serial: total / 86_400, seconds: second !== undefined, half: Boolean(half), long: Boolean(days) || hours > 23, tenths: part !== undefined };
}

const pad = (value: number, size = 2) => String(value).padStart(size, '0');

export interface Parts { year: number; month: number; day: number; hour: number; minute: number; second: number; days: number }
export function partsOf(serial: number): Parts {
  // Work in whole seconds, so 0.1 + 0.2 never turns 9:00 into 8:59:59.
  const seconds = Math.round(serial * 86_400);
  const days = Math.floor(seconds / 86_400);
  const rest = seconds - days * 86_400;
  const date = new Date(Date.UTC(1899, 11, 30) + days * 86_400_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: Math.floor(rest / 3600), minute: Math.floor(rest / 60) % 60, second: rest % 60, days };
}

/** Show a day number the way one of the Excel patterns in this app would. */
export function showSerial(serial: number, look: string): string {
  const { year, month, day, hour, minute, second, days } = partsOf(serial);
  const half = look.includes('AM/PM');
  const twelve = hour % 12 || 12;
  return look.replace(/\[h\]|yyyy|yy|mmmm|mmm|mm|m|dd|d|hh|h|ss|AM\/PM/g, (code, at: number) => {
    const before = look.slice(0, at);
    switch (code) {
      case 'yyyy': return String(year);
      case 'yy': return pad(year % 100);
      case 'mmm': return SHORT_MONTHS[month - 1];
      // The same letters mean minutes after an hour.
      case 'mm': return /h\]?:$/.test(before) ? pad(minute) : pad(month);
      case 'm': return String(month);
      case 'dd': return pad(day);
      case 'd': return String(day);
      case '[h]': return String(days * 24 + hour);
      case 'hh': return pad(half ? twelve : hour);
      case 'h': return String(half ? twelve : hour);
      case 'ss': return pad(second);
      case 'AM/PM': return hour < 12 ? 'AM' : 'PM';
      default: return code;
    }
  });
}

export const isoOf = (serial: number, withTime: boolean) => showSerial(serial, withTime ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd');

export const DATE_LOOKS: ReadonlyArray<string> = ['yyyy-mm-dd', 'm/d/yyyy', 'd/m/yyyy', 'dd.mm.yyyy', 'd mmm yyyy', 'mmm d, yyyy'];

/** The pattern closest to how a date was written. */
export function lookOf(style: DateStyle, dayFirst: boolean): string {
  if (style === 'slashes') return dayFirst ? 'd/m/yyyy' : 'm/d/yyyy';
  if (style === 'dots') return 'dd.mm.yyyy';
  if (style === 'day-word') return 'd mmm yyyy';
  return style === 'word-day' ? 'mmm d, yyyy' : 'yyyy-mm-dd';
}
