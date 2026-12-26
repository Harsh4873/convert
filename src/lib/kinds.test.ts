import { describe, expect, it } from 'vitest';
import type { ColumnSetup, Format } from '../types';
import { TEXT, applySetup, excelPattern, findFormat, habitsOf, show, valueOf, type Habits } from './kinds';
import { isCode, readMoney, readNumber, readPercent } from './numbers';
import { readCompactDate, readDate, readTime, readUnixTime, serialOf, showSerial } from './when';

const plain: Habits = { comma: false, dayFirst: false, blanks: true };
const found = (values: string[], name = '', habits = plain) => findFormat(values, name, habits);
const shown = (values: string[], name = '', habits = plain) => { const { format } = found(values, name, habits); return values.map((raw) => show(raw, format).text); };
const pattern = (values: string[], name = '', habits = plain) => { const { format } = found(values, name, habits); return `${format.kind} ${excelPattern(format)}`; };

describe('numbers', () => {
  it.each([
    ['12', 12], ['-3.5', -3.5], ['+4', 4], ['.5', 0.5], ['1,234', 1234], ['1,234,567.89', 1234567.89], ['12,34,567', 1234567], ['(1,234.50)', -1234.5], ['12-', -12], ['−7', -7],
    ['2.1e-6', 0.0000021], ['1E5', 100000], ['1 234.5', 1234.5], ["1'234", 1234], ['0', 0], ['5.', 5],
    ['', null], ['12a', null], ['1,23', null], ['1.2.3', null], ['--5', null], ['12:30', null], ['e5', null], ['-', null], ['1,2345', null], ['Infinity', null],
  ])('reads %s', (raw, value) => {
    expect(readNumber(raw)?.value ?? null).toBe(value);
  });

  it('reads numbers with a decimal comma', () => {
    expect(['3,50', '1.234,56', '1 234,5', '1.234', '12,5e3'].map((raw) => readNumber(raw, true)?.value)).toEqual([3.5, 1234.56, 1234.5, 1234, 12500]);
    expect(readNumber('3.50', true)).toBeNull();
  });

  it('reads money with the sign on either side', () => {
    const read = (raw: string, comma = false) => { const money = readMoney(raw, comma); return money && [money.value, money.symbol, money.after]; };
    expect(read('$4.20')).toEqual([4.2, '$', false]);
    expect(read('-£3')).toEqual([-3, '£', false]);
    expect(read('($1,200.00)')).toEqual([-1200, '$', false]);
    expect(read('$-5')).toEqual([-5, '$', false]);
    expect(read('12,50 €', true)).toEqual([12.5, '€', true]);
    expect(read('40 USD')).toEqual([40, 'USD', true]);
    expect(read('USD 40')).toEqual([40, 'USD', false]);
    expect(read('US$40')).toEqual([40, 'US$', false]);
    expect(read('Fr day')).toBeNull();
    expect(read('$x')).toBeNull();
  });

  it('keeps percents exact', () => {
    expect(readPercent('12.5%')?.value).toBe(0.125);
    expect(readPercent('7%')?.value).toBe(0.07);
    expect(readPercent('110 %')?.value).toBe(1.1);
  });

  it('knows a code from a number', () => {
    expect(['007', '02139', '-05', '1234567890123456', '0', '0.5', '100', '123456789012345'].map(isCode)).toEqual([true, true, true, true, false, false, false, false]);
  });
});

describe('dates and times', () => {
  const iso = (raw: string, dayFirst = false) => { const read = readDate(raw, dayFirst); return read && showSerial(read.serial, read.hasTime ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd'); };
  it.each([
    ['2026-12-25', '2026-12-25'], ['2026/1/5', '2026-01-05'], ['2026-12-25T14:01:02Z', '2026-12-25 14:01:02'], ['2026-12-25 09:05', '2026-12-25 09:05:00'], ['2026-12-25 12:00:01,123', '2026-12-25 12:00:01'],
    ['12/25/2026', '2026-12-25'], ['25/12/2026', '2026-12-25'], ['12/25/26', '2026-12-25'], ['1/2/1999 3:04 PM', '1999-01-02 15:04:00'], ['25.12.2026', '2026-12-25'], ['05.04.2026', '2026-04-05'],
    ['25 Dec 2026', '2026-12-25'], ['5-Jan-26', '2026-01-05'], ['Dec 25, 2026', '2026-12-25'], ['December 25th, 2026', '2026-12-25'], ['Fri, 25 Dec 2026 14:01:02 GMT', '2026-12-25 14:01:02'], ['Fri Dec 25 14:01:02 CST 2026', '2026-12-25 14:01:02'],
    ['25/Dec/2026:14:01:02 +0000', '2026-12-25 14:01:02'], ['12/25/2026 12:00 AM', '2026-12-25 00:00:00'],
    ['2026-02-30', null], ['13/13/2026', null], ['1.2.3', null], ['2026-13-01', null], ['march 10', null], ['MARCH1', null], ['SEPT2', null], ['1-2', null], ['10/12', null], ['1850-01-01', null],
  ])('reads %s', (raw, expected) => {
    expect(iso(raw)).toBe(expected);
  });

  it('never moves a date by a day, whatever the time zone', () => {
    for (let day = serialOf(1950, 1, 1)!; day < serialOf(2050, 1, 1)!; day += 97) expect(readDate(showSerial(day, 'yyyy-mm-dd'))!.serial).toBe(day);
    expect(serialOf(2026, 12, 25)).toBe(46381);
    expect(serialOf(1900, 3, 1)).toBe(61);
  });

  it('reads the day first when the rest of the column shows it', () => {
    expect(iso('5/4/2026')).toBe('2026-05-04');
    expect(iso('5/4/2026', true)).toBe('2026-04-05');
    expect(shown(['25/12/2026', '5/4/2026'])).toEqual(['25/12/2026', '5/4/2026']);
    const { format, unclear } = found(['25/12/2026', '5/4/2026']);
    expect(format.dayFirst).toBe(true);
    expect(unclear).toBe(false);
    expect(found(['5/4/2026', '6/7/2026']).unclear).toBe(true);
  });

  it('reads times, long runs and times with AM or PM', () => {
    expect(shown(['00:14:22', '26:01:00', '1-02:03:04'])).toEqual(['0:14:22', '26:01:00', '26:03:04']);
    expect(shown(['2:32 PM', '9:05 am'])).toEqual(['2:32 PM', '9:05 AM']);
    expect(pattern(['14:32', '09:05'])).toBe('time h:mm');
    expect(readTime('0:0')).toBeNull();
    expect(readTime('13:00 PM')).toBeNull();
  });

  it('reads dates written as digits only when asked to', () => {
    expect(found(['20261225', '20261226']).format.kind).toBe('number');
    expect(found(['20261225', '20261226'], 'Order date').format.kind).toBe('date');
    expect(showSerial(readCompactDate('20261225')!.serial, 'd mmm yyyy')).toBe('25 Dec 2026');
    expect(showSerial(readUnixTime('1766671262')!.serial, 'yyyy-mm-dd hh:mm:ss')).toBe('2025-12-25 14:01:02');
    expect(readUnixTime('1766671262000')!.serial).toBeCloseTo(readUnixTime('1766671262')!.serial, 8);
  });
});

describe('what a column holds', () => {
  it('keeps codes as text, even when only one has a leading zero or shows up late', () => {
    expect(found(['1', '2', '03']).format.kind).toBe('text');
    expect(found([...Array(5000).fill('12'), '007']).format.kind).toBe('text');
    expect(found(['12345678901234567', '5']).format.kind).toBe('text');
    expect(found(['10001', '94110'], 'Zip code').format.kind).toBe('text');
    expect(found(['SEPT2', 'MARCH1']).format.kind).toBe('text');
  });

  it('shows numbers the way they were written', () => {
    expect(pattern(['2025', '2026'])).toBe('number 0');
    expect(pattern(['1,200', '35'])).toBe('number #,##0');
    expect(pattern(['1.50', '22.00'])).toBe('number 0.00');
    expect(pattern(['1.5', '22.25'])).toBe('number General');
    expect(pattern(['2.1e-6', '1.3e-4'])).toBe('number 0.0E+00');
    expect(shown(['0.184', '2.1e-7'])).toEqual(['0.184', '2.1E-07']);
    expect(shown(['1234.5', '3'])).toEqual(['1234.5', '3']);
    expect(pattern(['$4.20', '$1,000'])).toBe('money "$"#,##0.00');
    expect(pattern(['4,20 €', '3,10 €'], '', { ...plain, comma: true })).toBe('money #,##0.00 "€"');
    expect(pattern(['12%', '7.5%'])).toBe('percent 0.0%');
  });

  it('counts NA as blank among numbers but not in text', () => {
    const numbers = found(['1', 'NA', '3', '-']);
    expect([numbers.format.kind, numbers.markers, numbers.odd]).toEqual(['number', 2, 0]);
    expect(found(['None', 'Some']).markers).toBe(0);
    expect(valueOf('NA', numbers.format)).toEqual({ type: 'blank' });
    expect(valueOf('NA', TEXT)).toEqual({ type: 'text', text: 'NA', odd: false });
    expect(found(['1', 'NA'], '', { ...plain, blanks: false }).format.kind).toBe('text');
  });

  it('allows a few cells that don’t fit, and says how many', () => {
    const values = [...Array.from({ length: 19 }, (_, index) => String(index)), 'pending'];
    expect(found(values)).toMatchObject({ format: { kind: 'number' }, odd: 1 });
    expect(show('pending', found(values).format)).toEqual({ text: 'pending', odd: true });
    expect(found(['1', '2', 'x']).format.kind).toBe('text');
  });

  it('works out the decimal comma and the day first from the whole table', () => {
    const rows = [['Brot', '3,50', '1.234', '05.04.2026'], ['Milch', '1.200,99', '2.000', '25.12.2026']];
    const habits = habitsOf(rows, { decimal: null, dates: null, blanks: true });
    expect(habits.comma).toBe(true);
    expect(rows.map((row) => valueOf(row[2], findFormat(rows.map((item) => item[2]), '', habits).format))).toEqual([{ type: 'number', value: 1234 }, { type: 'number', value: 2000 }]);
    expect(habitsOf([['1,234', '3.5'], ['2,000', '4.5']], { decimal: null, dates: null, blanks: true }).comma).toBe(false);
    expect(habitsOf([['25/12/2026', '1/2/2026']], { decimal: null, dates: null, blanks: true }).dayFirst).toBe(true);
  });

  it('knows true and false, links, and leaves yes and no as words', () => {
    expect(found(['true', 'False']).format.kind).toBe('truth');
    expect(found(['yes', 'no']).format.kind).toBe('text');
    expect(found(['https://a.b/c', 'http://d.e']).format.kind).toBe('link');
  });

  it('follows what someone chose for a column', () => {
    const values = ['5/4/2026', '6/7/2026'];
    const change = (setup: Partial<ColumnSetup>, from = values): Format => applySetup(found(from).format, { key: 'x', ...setup }, () => from, plain);
    expect(show(values[0], change({ dayFirst: true })).text).toBe('5/4/2026');
    expect(show(values[0], change({ dayFirst: true, look: 'yyyy-mm-dd' })).text).toBe('2026-04-05');
    expect(show(values[0], change({ look: 'd mmm yyyy' })).text).toBe('4 May 2026');
    expect(show('yes', change({ kind: 'truth' }, ['yes', 'no'])).text).toBe('TRUE');
    expect(show('00412', change({ kind: 'number' }, ['00412'])).text).toBe('412');
    expect(show('5', change({ kind: 'money' }, ['5'])).text).toBe('$5.00');
    expect(show('2.345', change({ decimals: 1 }, ['2.345'])).text).toBe('2.3');
    expect(show('1766671262', change({ kind: 'datetime' }, ['1766671262'])).text).toBe('2025-12-25 14:01:02');
    expect(show('$1,200.00', change({ kind: 'mixed' }, ['a'])).text).toBe('$1,200.00');
    expect(show('007', change({ kind: 'mixed' }, ['a'])).text).toBe('007');
  });
});
