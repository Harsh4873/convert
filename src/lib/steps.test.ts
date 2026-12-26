import { describe, expect, it } from 'vitest';
import type { Step, Table } from '../types';
import { cellKey, runStep, sayStep, type World } from './steps';

const table = (names: string, ...rows: string[]): Table => ({
  columns: names.split(',').map((name) => ({ key: name, name })), rows: rows.map((row) => row.split(',')), ids: rows.map((_, index) => index),
});
const world: World = { habits: { comma: false, dayFirst: false, blanks: true }, other: () => 'That file isn’t open any more.' };
type Loose<T> = T extends Step ? Omit<T, 'id' | 'on'> : never;
const run = (from: Table, step: Loose<Step>, id = 's1', here = world) => runStep(from, { ...step, id, on: true } as Step, here);
const names = (from: Table) => from.columns.map((column) => column.name);

describe('splitting and joining', () => {
  const people = table('Name,First,Last,City', 'Ann Lee,Ann,Lee,Rome', 'Bo Park,Bo,Park,Oslo');

  it('joins the right columns after a split has moved them', () => {
    const split = run(people, { type: 'split', column: 'Name', by: ' ', into: 'columns', most: 0, keep: false }).table;
    expect(names(split)).toEqual(['Name 1', 'Name 2', 'First', 'Last', 'City']);
    const joined = run(split, { type: 'join', columns: ['First', 'Last'], by: ' ', name: 'Full name', keep: false }, 's2').table;
    expect(names(joined)).toEqual(['Name 1', 'Name 2', 'Full name', 'City']);
    expect(joined.rows).toEqual([['Ann', 'Lee', 'Ann Lee', 'Rome'], ['Bo', 'Park', 'Bo Park', 'Oslo']]);
  });

  it('gives the same answer when the split column is kept', () => {
    const split = run(people, { type: 'split', column: 'Name', by: ' ', into: 'columns', most: 0, keep: true }).table;
    const joined = run(split, { type: 'join', columns: ['First', 'Last'], by: ' ', name: '', keep: true }, 's2').table;
    expect(names(joined)).toEqual(['Name', 'Name 1', 'Name 2', 'First', 'Last', 'First and Last', 'City']);
    expect(joined.rows[0]).toEqual(['Ann Lee', 'Ann', 'Lee', 'Ann', 'Lee', 'Ann Lee', 'Rome']);
  });

  it('can join the columns a split just made', () => {
    const split = run(people, { type: 'split', column: 'Name', by: ' ', into: 'columns', most: 0, keep: false }).table;
    expect(run(split, { type: 'join', columns: ['s1:2', 's1:1'], by: ', ', name: 'Sorted', keep: false }, 's2').table.rows[0]).toEqual(['Lee, Ann', 'Ann', 'Lee', 'Rome']);
  });

  it('splits into rows, stops at a number of parts, and leaves blanks out of a join', () => {
    const tags = table('id,tags', '1,a;b;c', '2,', '3,d');
    const rows = run(tags, { type: 'split', column: 'tags', by: ';', into: 'rows', most: 0, keep: false });
    expect(rows.table.rows).toEqual([['1', 'a'], ['1', 'b'], ['1', 'c'], ['2', ''], ['3', 'd']]);
    expect(rows.did).toBe('Added 2 rows');
    expect(new Set(rows.table.ids).size).toBe(5);
    expect(run(tags, { type: 'split', column: 'tags', by: ';', into: 'columns', most: 2, keep: false }).table.rows[0]).toEqual(['1', 'a', 'b;c']);
    expect(run(table('a,b,c', 'x,,z'), { type: 'join', columns: ['a', 'b', 'c'], by: '-', name: 'all', keep: false }).table.rows).toEqual([['x-z']]);
  });

  it('says so when there is nothing to split', () => {
    expect(run(people, { type: 'split', column: 'City', by: ';', into: 'columns', most: 0, keep: false }).did).toBe('“;” isn’t in City');
  });
});

describe('finding and replacing', () => {
  const list = table('a,b', 'N/A,1.5 (est)', 'n/a now,2');
  it('replaces part of a cell, a whole cell or a pattern', () => {
    expect(run(list, { type: 'replace', columns: null, find: 'n/a', put: '', how: 'part', caps: false })).toMatchObject({ table: { rows: [['', '1.5 (est)'], [' now', '2']] }, did: 'Changed 2 cells' });
    expect(run(list, { type: 'replace', columns: null, find: 'n/a', put: '-', how: 'cell', caps: false }).table.rows).toEqual([['-', '1.5 (est)'], ['n/a now', '2']]);
    expect(run(list, { type: 'replace', columns: null, find: 'n/a', put: '-', how: 'cell', caps: true }).did).toBe('Nothing to change');
    expect(run(list, { type: 'replace', columns: ['b'], find: '(\\d)\\.(\\d)', put: '$2.$1', how: 'pattern', caps: false }).table.rows[0][1]).toBe('5.1 (est)');
  });

  it('takes signs in the words as they are', () => {
    expect(run(table('a', 'x.y'), { type: 'replace', columns: null, find: '.', put: '$&', how: 'part', caps: false }).table.rows).toEqual([['x$&y']]);
    expect(run(list, { type: 'replace', columns: null, find: '(', put: '', how: 'pattern', caps: false }).problem).toContain('mistake');
  });

  it('leaves the table it was given alone', () => {
    const before = JSON.stringify(list);
    run(list, { type: 'replace', columns: null, find: 'n', put: 'm', how: 'part', caps: false });
    expect(JSON.stringify(list)).toBe(before);
  });
});

describe('choosing rows', () => {
  const sales = table('Item,Price,Date', 'Pear,$4.50,2026-01-05', 'Apple,$12.00,2026-02-01', 'apple,,2026-03-09', 'Fig,$0.75,2025-12-31');
  const items = (step: Partial<Extract<Step, { type: 'rows' }>>) => run(sales, { type: 'rows', keep: true, column: 'Item', test: 'is', value: '', ...step }).table.rows.map((row) => row[0]);
  it('compares words, money and dates', () => {
    expect(items({ value: 'apple' })).toEqual(['Apple', 'apple']);
    expect(items({ column: 'Price', test: 'over', value: '1' })).toEqual(['Pear', 'Apple']);
    expect(items({ column: 'Price', test: 'under', value: '$4.50' })).toEqual(['Fig']);
    expect(items({ column: 'Price', test: 'is', value: '12' })).toEqual(['Apple']);
    expect(items({ column: 'Price', test: 'blank' })).toEqual(['apple']);
    expect(items({ column: 'Date', test: 'over', value: 'Jan 31, 2026' })).toEqual(['Apple', 'apple']);
    expect(items({ keep: false, test: 'starts', value: 'a' })).toEqual(['Pear', 'Fig']);
    expect(items({ test: 'pattern', value: '^.{3}$' })).toEqual(['Fig']);
  });

  it('looks in every column when none is chosen', () => {
    expect(items({ column: null, test: 'has', value: '2026-02' })).toEqual(['Apple']);
    expect(items({ column: null, test: 'blank' })).toEqual(['apple']);
    expect(items({ column: null, test: 'filled' })).toEqual(['Pear', 'Apple', 'Fig']);
    expect(items({ column: null, test: 'hasnt', value: 'apple' })).toEqual(['Pear', 'Fig']);
  });

  it('says what is missing', () => {
    expect(run(sales, { type: 'rows', keep: true, column: 'Price', test: 'over', value: 'lots' }).problem).toBe('“lots” isn’t a number or date to compare with.');
    expect(run(sales, { type: 'rows', keep: true, column: 'Cost', test: 'blank', value: '' })).toMatchObject({ problem: 'There’s no column called Cost.', table: sales });
    expect(run(sales, { type: 'rows', keep: true, column: 'Item', test: 'has', value: '' }).problem).toBe('Add something to compare with.');
  });
});

describe('repeats, blanks and capitals', () => {
  it('drops repeats, going by some columns or all of them', () => {
    const list = table('id,name,n', '1,Ann,5', '2,ann ,6', '1,Ann,5', '3,Bo,7');
    expect(run(list, { type: 'repeats', columns: null, last: false })).toMatchObject({ did: 'Removed 1 row', table: { ids: [0, 1, 3] } });
    expect(run(list, { type: 'repeats', columns: ['name'], last: false }).table.ids).toEqual([0, 3]);
    expect(run(list, { type: 'repeats', columns: ['name'], last: true }).table.ids).toEqual([2, 3]);
    expect(run(table('a', '1', '2'), { type: 'repeats', columns: null, last: false }).did).toBe('No repeats found');
  });

  it('fills blanks from above or with a value', () => {
    const list = table('Group,x', ',1', 'A,2', ',3', 'B,', ',5');
    expect(run(list, { type: 'fill', columns: ['Group'], how: 'above', value: '' }).table.rows.map((row) => row[0])).toEqual(['', 'A', 'A', 'B', 'B']);
    expect(run(list, { type: 'fill', columns: null, how: 'value', value: '0' }).did).toBe('Filled 4 cells');
  });

  it('changes capitals and tidies spaces', () => {
    const change = (raw: string, to: Extract<Step, { type: 'change' }>['to']) => run({ columns: [{ key: 'a', name: 'a' }], rows: [[raw]], ids: [0] }, { type: 'change', columns: null, to }).table.rows[0][0];
    expect(change('  too   many\u00a0spaces ', 'tidy')).toBe('too many spaces');
    expect(change('one \n  two  ', 'tidy')).toBe('one\ntwo');
    expect(change("o'neil's SMITH-JONES école", 'title')).toBe("O'neil's Smith-Jones École");
    expect(change('“HELLO there”', 'sentence')).toBe('“Hello there”');
    expect(change('straße', 'upper')).toBe('STRASSE');
    const cities = table('City', 'Rome', 'ROME', 'rome ', 'Rome', 'oslo', 'Oslo', 'Bern');
    expect(run(cities, { type: 'change', columns: ['City'], to: 'common' })).toMatchObject({ did: 'Changed 3 cells', table: { rows: [['Rome'], ['Rome'], ['Rome'], ['Rome'], ['Oslo'], ['Oslo'], ['Bern']] } });
  });
});

describe('sorting', () => {
  it('sorts by value, keeps blanks last, and breaks ties by the next column', () => {
    const list = table('n,when,v', 'item 10,1/9/2026,$5', 'item 9,12/1/2025,$100', 'Item 2,,$5', 'item 9,2/1/2026,');
    const order = (...by: Array<{ column: string; down: boolean }>) => run(list, { type: 'sort', by }).table.ids;
    expect(order({ column: 'n', down: false })).toEqual([2, 1, 3, 0]);
    expect(order({ column: 'v', down: true })).toEqual([1, 0, 2, 3]);
    expect(order({ column: 'when', down: false })).toEqual([1, 0, 3, 2]);
    expect(order({ column: 'when', down: true })).toEqual([3, 0, 1, 2]);
    expect(order({ column: 'v', down: false }, { column: 'n', down: false })).toEqual([2, 0, 1, 3]);
  });

  it('puts words after numbers in a column that is mostly numbers', () => {
    const list = { ...table('n', ...Array.from({ length: 12 }, (_, index) => String(12 - index)), 'pending') };
    expect(run(list, { type: 'sort', by: [{ column: 'n', down: false }] }).table.rows.map((row) => row[0]).slice(-2)).toEqual(['12', 'pending']);
  });
});

describe('taking part of a cell', () => {
  const list = table('note', 'Order #1042: 3.5 kg [fresh]', 'none');
  const take = (step: Partial<Extract<Step, { type: 'part' }>>) => run(list, { type: 'part', column: 'note', take: 'number', a: '', b: '', name: 'x', ...step }).table.rows.map((row) => row[1]);
  it('finds it in each way', () => {
    expect(take({})).toEqual(['1042', '']);
    expect(take({ take: 'before', a: ':' })).toEqual(['Order #1042', '']);
    expect(take({ take: 'after', a: ': ' })).toEqual(['3.5 kg [fresh]', '']);
    expect(take({ take: 'between', a: '[', b: ']' })).toEqual(['fresh', '']);
    expect(take({ take: 'first', a: '5' })).toEqual(['Order', 'none']);
    expect(take({ take: 'last', a: '2' })).toEqual(['h]', 'ne']);
    expect(take({ take: 'pattern', a: '([\\d.]+) kg' })).toEqual(['3.5', '']);
  });
});

describe('sums and groups', () => {
  const list = table('Item,Qty,Price,Sold', 'Pear,2,$1.10,2026-01-30', 'Apple,3,$0.10,2026-01-31', 'pear,x,$2.00,2026-02-02', 'Fig,4,,');
  it('works out a new column', () => {
    const work = (step: Partial<Extract<Step, { type: 'math' }>>) => run(list, { type: 'math', a: 'Qty', op: '*', b: 'Price', value: '', name: '', ...step });
    expect(work({}).table.rows.map((row) => row[3])).toEqual(['$2.2', '$0.3', '', '']);
    expect(names(work({}).table)[3]).toBe('Qty × Price');
    expect(work({}).did).toBe('Worked out 2 of 4 rows');
    expect(work({ a: 'Price', op: '/', b: 'Price' }).table.rows[0][3]).toBe('1');
    expect(work({ a: 'Sold', op: '+', b: '', value: '2' }).table.rows.map((row) => row[4])).toEqual(['2026-02-01', '2026-02-02', '2026-02-04', '']);
    expect(work({ a: 'Price', op: '*', b: '', value: '10%' }).table.rows[2][3]).toBe('$0.2');
    expect(work({ a: 'Item', op: '+', b: 'Qty' }).problem).toBe('Those columns have no numbers to work with.');
    expect(work({ b: '', value: 'some' }).problem).toBe('Add a number or choose a second column.');
  });

  it('adds up without stray digits', () => {
    const cents = table('g,v', 'a,0.1', 'a,0.2');
    expect(run(cents, { type: 'group', by: ['g'], totals: [{ column: 'v', how: 'sum' }] }).table.rows).toEqual([['a', '0.3']]);
  });

  it('groups rows and totals each group', () => {
    const grouped = run(list, { type: 'group', by: ['Item'], totals: [{ column: 'Price', how: 'sum' }, { column: 'Qty', how: 'count' }, { column: 'Sold', how: 'most' }, { column: '', how: 'count' }] });
    expect(names(grouped.table)).toEqual(['Item', 'Total of Price', 'Count of Qty', 'Highest of Sold', 'Rows']);
    expect(grouped.table.rows).toEqual([['Pear', '$3.1', '2', '2026-02-02', '2'], ['Apple', '$0.1', '1', '2026-01-31', '1'], ['Fig', '', '1', '', '1']]);
    expect(grouped.did).toBe('Made 3 groups from 4 rows');
  });
});

describe('looking things up in another file', () => {
  const orders = table('sku,qty', 'A1,2', 'b2,1', 'C3,9');
  const prices = table('Code,Price,Note', 'a1,$3,x', 'B2,$4,', 'B2,$5,');
  const open: World = { ...world, other: (file) => (file === 'f2' ? { name: 'prices.csv', table: prices } : 'That file isn’t open any more.') };
  it('brings columns over, uses the first of several, and can drop the rest', () => {
    const step = { type: 'match', file: 'f2', mine: 'sku', theirs: 'Code', bring: ['Price'], only: false } as const;
    const result = run(orders, { ...step, bring: ['Price'] }, 's1', open);
    expect(result.table.rows).toEqual([['A1', '2', '$3'], ['b2', '1', '$4'], ['C3', '9', '']]);
    expect(result.did).toBe('Matched 2 of 3 rows. 1 row had more than one match, so the first was used');
    expect(run(orders, { ...step, bring: [], only: true }, 's1', open).table.ids).toEqual([0, 1]);
    expect(run(orders, { ...step, bring: ['Price'], file: 'gone' }, 's1', open).problem).toBe('That file isn’t open any more.');
  });
});

describe('changing the shape', () => {
  it('turns columns into rows, swaps sides and numbers rows', () => {
    const wide = table('City,2025,2026', 'Rome,1,2', 'Oslo,3,4');
    const long = run(wide, { type: 'stack', columns: ['2025', '2026'], name: 'Year', value: 'Rain' }).table;
    expect(names(long)).toEqual(['City', 'Year', 'Rain']);
    expect(long.rows).toEqual([['Rome', '2025', '1'], ['Rome', '2026', '2'], ['Oslo', '2025', '3'], ['Oslo', '2026', '4']]);
    const turned = run(wide, { type: 'turn' }).table;
    expect(names(turned)).toEqual(['City', 'Rome', 'Oslo']);
    expect(turned.rows).toEqual([['2025', '1', '3'], ['2026', '2', '4']]);
    // Each column is its own, so giving one a new name leaves the rest alone.
    expect(new Set(turned.columns.map((column) => column.key)).size).toBe(3);
    expect(run(wide, { type: 'number', name: '' }).table.rows[1]).toEqual(['2', 'Oslo', '3', '4']);
  });
});

describe('typing over cells and removing rows', () => {
  const list = table('a,b', '1,2', '3,4');
  it('changes only those cells, wherever the row has gone', () => {
    const sorted = run(list, { type: 'sort', by: [{ column: 'a', down: true }] }).table;
    const edited = run(sorted, { type: 'edit', cells: { '0|b': 'new', '9|b': 'lost' } });
    expect(edited.table.rows).toEqual([['3', '4'], ['1', 'new']]);
    expect(edited.did).toBe('Changed 1 cell. 1 cell is no longer here');
    expect(run(list, { type: 'remove', rows: [0, 7] })).toMatchObject({ did: 'Removed 1 row', table: { rows: [['3', '4']] } });
  });

  it('finds a column again in another file when only its capitals differ', () => {
    expect(run(table('Total ,B', '1,2'), { type: 'fill', columns: ['total'], how: 'value', value: 'x' }).problem).toBeUndefined();
  });
});

describe('steps with nothing chosen', () => {
  it('leave the table alone', () => {
    const one = table('A,B', 'x,', 'x,');
    for (const step of [
      { type: 'replace', columns: [], find: 'x', put: 'y', how: 'part', caps: false }, { type: 'repeats', columns: [], last: false }, { type: 'fill', columns: [], how: 'value', value: 'z' }, { type: 'change', columns: [], to: 'upper' }, { type: 'change', columns: [], to: 'common' },
    ] as Array<Loose<Step>>) expect(run(one, step)).toEqual({ table: one, did: '', problem: 'Choose a column.' });
  });

  it('match on the column both files have when none is named', () => {
    const prices = table('Price,sku', '$2,a1');
    const here: World = { ...world, other: () => ({ name: 'prices.csv', table: prices }) };
    const orders = table('Order,SKU', '1,A1');
    const by = (mine: string) => run(orders, { type: 'match', file: 'f', mine, theirs: '', bring: ['Price'], only: false }, 's1', here);
    expect(by('SKU').table.rows).toEqual([['1', 'A1', '$2']]);
    expect(by('Order').problem).toBe('Choose the column in prices.csv to match with.');
  });

  it('keep a typed-over cell in a group whose name has a bar in it', () => {
    const grouped = run(table('A,B', 'x|y,1', 'x|y,2'), { type: 'group', by: ['A'], totals: [] }).table;
    const typed = run(grouped, { type: 'edit', cells: { [cellKey(grouped.ids[0], 'A')]: 'new' } }, 's2');
    expect(typed.table.rows[0][0]).toBe('new');
  });
});

describe('steps in words', () => {
  const say = (step: Loose<Step>) => sayStep({ ...step, id: 'x', on: true } as Step, (key) => key, () => 'prices.csv');
  it('reads as a sentence', () => {
    expect(say({ type: 'replace', columns: ['a', 'b'], find: 'x', put: '', how: 'part', caps: false })).toBe('Replace “x” with nothing in a and b');
    expect(say({ type: 'rows', keep: false, column: null, test: 'has', value: 'test' })).toBe('Remove rows where any column contains test');
    expect(say({ type: 'rows', keep: true, column: 'Total', test: 'over', value: '5' })).toBe('Keep rows where Total is more than 5');
    expect(say({ type: 'split', column: 'Name', by: ' ', into: 'columns', most: 0, keep: true })).toBe('Split Name at a space');
    expect(say({ type: 'match', file: 'f', mine: 'a', theirs: 'b', bring: ['Price'], only: false })).toBe('Bring Price from prices.csv');
    expect(say({ type: 'sort', by: [{ column: 'a', down: true }, { column: 'b', down: false }] })).toBe('Sort by a (highest first), then b');
  });
});

describe('large tables', () => {
  it('gets through 200,000 rows quickly', () => {
    const rows = Array.from({ length: 200_000 }, (_, index) => [String((index * 7919) % 200_000), `name ${index % 500}`, `$${(index % 900) / 10}`]);
    const big: Table = { columns: [{ key: 'n', name: 'n' }, { key: 'g', name: 'g' }, { key: 'v', name: 'v' }], rows, ids: rows.map((_, index) => index) };
    const start = performance.now();
    expect(run(big, { type: 'sort', by: [{ column: 'n', down: false }] }).table.rows[5][0]).toBe('5');
    expect(run(big, { type: 'group', by: ['g'], totals: [{ column: 'v', how: 'sum' }] }).table.rows).toHaveLength(500);
    expect(run(big, { type: 'repeats', columns: null, last: false }).table.rows).toHaveLength(200_000);
    expect(performance.now() - start).toBeLessThan(4000);
  });
});
