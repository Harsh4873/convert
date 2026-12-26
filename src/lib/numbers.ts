export interface NumberRead {
  value: number;
  /** Digits after the decimal point as written. */
  decimals: number;
  thousands: boolean;
  power: boolean;
  /** Written in a way only one style allows: 3.5 has a decimal point, 3,5 a decimal comma. */
  style: 'point' | 'comma' | null;
}

const PLAIN = /^(\d*)(?:([.,])(\d*))?(?:[eE]([+-]?\d+))?$/;
const GROUPED = /^(\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.(\d+))?$/;
const GROUPED_COMMA = /^(\d{1,3}(?:\.\d{3})+)(?:,(\d+))?$/;
const GROUPED_SPACE = /^(\d{1,3}(?:[ \u00a0\u202f'’]\d{3})+)(?:([.,])(\d+))?$/;

/** A number as people and programs write it: 1,234.50, (1,234), 12-, 2.1e-6, 1 234,5. Null when it isn't one. */
export function readNumber(raw: string, comma = false): NumberRead | null {
  let text = raw.trim();
  if (!text || text.length > 60) return null;
  const last = text.charCodeAt(text.length - 1);
  if (last !== 41 && last !== 45 && last !== 46 && (last < 48 || last > 57)) return null;
  let sign = 1;
  if (text[0] === '(' && last === 41) { sign = -1; text = text.slice(1, -1).trim(); }
  if (text[0] === '-' || text[0] === '\u2212') { sign = -sign; text = text.slice(1).trimStart(); } else if (text[0] === '+') text = text.slice(1);
  else if (sign === 1 && text.endsWith('-')) { sign = -1; text = text.slice(0, -1); }
  if (!text) return null;

  const plain = PLAIN.exec(text);
  if (plain && (plain[1] || plain[3])) {
    const [, whole, mark, part = '', power] = plain;
    if (mark && (mark === ',') !== comma) {
      // 1,234 with a decimal point elsewhere is a thousand, and 1.234 is one with a decimal comma.
      if (part.length === 3 && whole.length >= 1 && whole.length <= 3 && !power && !/^0\d/.test(whole) && whole !== '0') {
        return { value: sign * Number(whole + part), decimals: 0, thousands: true, power: false, style: null };
      }
      return null;
    }
    const value = Number(`${whole || '0'}.${part || '0'}${power ? `e${power}` : ''}`);
    if (!Number.isFinite(value)) return null;
    const unclear = mark && part.length === 3 && whole.length >= 1 && whole.length <= 3 && whole !== '0' && !power;
    return { value: sign * value, decimals: part.length, thousands: false, power: power !== undefined, style: mark && !unclear ? (comma ? 'comma' : 'point') : null };
  }

  const grouped = (comma ? GROUPED_COMMA : GROUPED).exec(text);
  if (grouped) {
    const part = grouped[2] ?? '';
    return { value: sign * Number(`${grouped[1].replace(/[.,]/g, '')}.${part || '0'}`), decimals: part.length, thousands: true, power: false, style: comma ? 'comma' : 'point' };
  }
  const spaced = GROUPED_SPACE.exec(text);
  if (spaced && (!spaced[2] || (spaced[2] === ',') === comma)) {
    const part = spaced[3] ?? '';
    return { value: sign * Number(`${spaced[1].replace(/\D/g, '')}.${part || '0'}`), decimals: part.length, thousands: true, power: false, style: spaced[2] ? (comma ? 'comma' : 'point') : null };
  }
  return null;
}

/** 007 and 02139 are codes, and so is anything longer than Excel can hold without changing digits. */
export function isCode(raw: string): boolean {
  const text = raw.trim();
  if (/^[+-]?0\d/.test(text) && /^[+-]?[\d]+$/.test(text)) return true;
  return text.length > 15 && /^[+-]?\d+$/.test(text) && text.replace(/^[+-]?0*/, '').length > 15;
}

const SYMBOLS = '$€£¥₹₩₽₺₫฿₴₦₱₪₡₲₵₸₼₾';
const CODES = 'USD|EUR|GBP|JPY|CNY|INR|CAD|AUD|NZD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|MXN|BRL|ZAR|KRW|SGD|HKD|TRY|kr|zł|Kč|Fr\\.';
const BEFORE = new RegExp(`^([-+\\u2212(]?)\\s*((?:[A-Z]{1,3})?[${SYMBOLS}]|(?:${CODES})(?![A-Za-z]))\\s*(.+)$`);
const AFTER = new RegExp(`^(.+?)\\s*([${SYMBOLS}]|(?:${CODES}))(\\)?)$`);

export interface MoneyRead extends NumberRead { symbol: string; after: boolean }

/** An amount with its currency on either side: $4.20, -£3, ($1,200.00), 12,50 €, 40 USD. */
export function readMoney(raw: string, comma = false): MoneyRead | null {
  const text = raw.trim();
  if (text.length < 2 || text.length > 40) return null;
  const before = BEFORE.exec(text);
  if (before) {
    const inside = before[1] === '(' ? before[3].replace(/\)$/, '') : before[3];
    if (before[1] === '(' && !before[3].endsWith(')')) return null;
    const number = readNumber(inside, comma);
    if (!number) return null;
    const minus = before[1] === '-' || before[1] === '\u2212' || before[1] === '(';
    return { ...number, value: minus ? -number.value : number.value, symbol: before[2], after: false };
  }
  const after = AFTER.exec(text);
  if (after) {
    const number = readNumber(after[1] + after[3], comma);
    return number && { ...number, symbol: after[2], after: true };
  }
  return null;
}

export function readPercent(raw: string, comma = false): NumberRead | null {
  const text = raw.trim();
  if (!text.endsWith('%')) return null;
  const number = readNumber(text.slice(0, -1), comma);
  return number && { ...number, value: Number((number.value / 100).toPrecision(15)) };
}
