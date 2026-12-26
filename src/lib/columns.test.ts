import { describe, expect, it } from 'vitest';
import type { FileItem, Setup, Step } from '../types';
import { findChecks } from './checks';
import { orderOf, shownColumns, statsOf } from './columns';
import { Engine } from './engine';
import { START_READING } from './read';

const file = (text: string, over: Partial<Setup> = {}, id = 'f1'): FileItem => ({ id, name: `${id}.csv`, size: text.length, text, reading: START_READING, steps: [], columns: [], order: [], ...over });
const open = (text: string, over: Partial<Setup> = {}) => new Engine().done(file(text, over), []);
const checks = (text: string, over: Partial<Setup> = {}) => { const done = open(text, over); return findChecks(done.view, done.read).map((check) => check.text); };

describe('the order of columns', () => {
  it('keeps a chosen order and puts new columns next to their neighbor', () => {
    expect(orderOf(['a', 'b', 'c'], [])).toEqual(['a', 'b', 'c']);
    expect(orderOf(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b']);
    expect(orderOf(['a', 'b', 'b2', 'c'], ['c', 'b', 'a'])).toEqual(['c', 'b', 'b2', 'a']);
    expect(orderOf(['new', 'a', 'b'], ['b', 'a'])).toEqual(['new', 'b', 'a']);
    expect(orderOf(['a'], ['gone', 'a', 'a'])).toEqual(['a']);
  });

  it('renames, hides and retypes columns without touching the data', () => {
    const { view } = open('id,Total,Note\n1,5,x\n2,6,y', { columns: [{ key: 'Total', name: 'Amount', kind: 'money' }, { key: 'Note', hidden: true }], order: ['Total', 'id', 'Note'] });
    expect(shownColumns(view).map((column) => [column.name, column.was, column.format.kind])).toEqual([['Amount', 'Total', 'money'], ['id', 'id', 'number']]);
  });
});

describe('figures about a column', () => {
  it('counts, adds up and finds the middle', () => {
    const { view } = open(`item,price,when\n${['Pear,$1.50,2026-01-05', 'Fig,$2.50,2026-03-01', 'Pear,$11.00,', 'Plum,n/a,2026-02-01', 'pear,tbd,2026-02-03', ...Array.from({ length: 20 }, () => 'Nut,$1.00,2026-01-05')].join('\n')}`);
    const [item, price, when] = view.columns.map((column) => statsOf(view, column));
    expect(item).toMatchObject({ filled: 25, blank: 0, different: 4, common: [{ text: 'Nut', count: 20 }, { text: 'Pear', count: 3 }], letters: { least: 3, most: 4 } });
    expect(price).toMatchObject({ filled: 24, blank: 1, numbers: { least: '$1.00', most: '$11.00', middle: '$1.00', average: '$1.52', total: '$35.00' }, odd: [{ id: 4, text: 'tbd' }] });
    expect(when.numbers).toEqual({ least: '2026-01-05', most: '2026-03-01', middle: '2026-01-05' });
    expect(price.bars!.counts.reduce((sum, value) => sum + value, 0)).toBe(23);
  });

  it('gives whole numbers in a small range a bar each', () => {
    const { view } = open(`score,x\n${[1, 2, 2, 3, 5, 5, 5].map((value) => `${value},a${value}`).join('\n')}`);
    expect(statsOf(view, view.columns[0]).bars).toEqual({ counts: [1, 2, 1, 0, 3], from: ['1', '2', '3', '4', '5'], to: ['1', '2', '3', '4', '5'] });
  });

  it('copes with a column too long to spread into one call', () => {
    const { view } = open(`n\n${Array.from({ length: 180_000 }, (_, index) => index).join('\n')}`);
    expect(statsOf(view, view.columns[0]).numbers).toMatchObject({ least: '0', most: '179999', total: '16,199,910,000' });
  });
});

describe('things to check', () => {
  it('points at repeats, spellings, empty columns and cells that don’t fit', () => {
    const rows = Array.from({ length: 12 }, (_, index) => `${index},Rome,${index}.50,`);
    expect(checks(['id,City,Price,Note', ...rows, '12,ROME,pending,', '3,Rome,3.50,'].join('\n'))).toEqual([
      '1 cell in Price isn’t a number: pending.', '1 row repeats another row.', 'Note is empty.', 'Rome in City is also written ROME.',
    ]);
  });

  it('asks about dates that read two ways, and says which way it chose', () => {
    const text = 'Sold,x\n5/4/2026,a\n6/7/2026,b';
    expect(checks(text)).toEqual(['5/4/2026 in Sold is read as May 4, 2026.']);
    const done = open(text, { reading: { ...START_READING, dates: 'day' } });
    expect(findChecks(done.view, done.read)[0].text).toBe('5/4/2026 in Sold is read as Apr 5, 2026.');
    expect(checks('Sold,x\n25/4/2026,a\n6/7/2026,b')).toEqual([]);
  });

  it('knows a total row only when the sum is right', () => {
    expect(checks('Item,Cost\nA,$1.10\nB,$2.20\nC,$3.30\nTotal,$6.60')).toEqual(['The last row is a total of the rows above it.']);
    expect(checks('Item,Cost\nA,$1.10\nB,$2.20\nC,$3.30\nTotal,$9.99')).toEqual([]);
  });

  it('offers to fill in a group’s name and to pull numbers out of units', () => {
    expect(checks('Region,Shop,Sold\nNorth,A,1\n,B,2\n,C,3\nSouth,D,4\n,E,5')).toEqual(['Region is only filled in on the first row of each group.']);
    expect(checks('Item,Weight\nA,3.5 kg\nB,12 kg\nC,1 kg')).toEqual(['Weight holds numbers with kg after them, so Excel can’t add them up.']);
    expect(checks('Item,Size\nA,3.5 kg\nB,12 g\nC,1 kg')).toEqual([]);
  });

  it('stays quiet about a clean table', () => {
    expect(checks('Item,Qty\nA,1\nB,2\nC,3')).toEqual([]);
  });
});

describe('running everything', () => {
  const sort = (column: string): Step => ({ id: 's1', on: true, type: 'sort', by: [{ column, down: true }] });
  it('does again only what changed', () => {
    const engine = new Engine();
    const first = file('a,b\n1,x\n2,y', { steps: [sort('a')] });
    const one = engine.done(first, [first]);
    const again = engine.done({ ...first, columns: [{ key: 'b', hidden: true }] }, [first]);
    expect(again.view.table).toBe(one.view.table);
    expect(again.view.columns[1].hidden).toBe(true);
    const off = { ...first, steps: [{ ...first.steps[0], on: false }] };
    expect(engine.done(off, [off]).steps).toEqual([null]);
    expect(engine.done(off, [off]).view.table.rows[0]).toEqual(['1', 'x']);
  });

  it('looks things up in another file, and stops two files from going round in circles', () => {
    const look = (id: string, other: string, bring: string): Step => ({ id, on: true, type: 'match', file: other, mine: 'k', theirs: 'k', bring: [bring], only: false });
    const a = file('k,v\n1,x\n2,y', { steps: [look('s1', 'b', 'w')] }, 'a');
    const b = file('k,w\n1,p\n2,q', {}, 'b');
    const engine = new Engine();
    expect(engine.done(a, [a, b]).view.table.rows).toEqual([['1', 'x', 'p'], ['2', 'y', 'q']]);
    const circle = { ...b, steps: [look('s2', 'a', 'v')] };
    const done = engine.done(a, [a, circle]);
    expect(done.steps[0]!.problem).toBeUndefined();
    expect(done.view.table.rows[0]).toEqual(['1', 'x', 'p']);
    expect(engine.done(circle, [a, circle]).view.table.rows[0]).toEqual(['1', 'p', 'x']);
    expect(engine.done(a, [a]).steps[0]!.problem).toBe('The file it looks in isn’t open any more.');
  });

  it('passes a new name on to later steps, and to columns they make', () => {
    const steps: Step[] = [
      { id: 's1', on: true, type: 'math', a: 'amt', op: '*', b: '', value: '2', name: '' },
      { id: 's2', on: true, type: 'group', by: ['who'], totals: [{ column: 's1:1', how: 'sum' }] },
    ];
    const { view } = open('who,amt\nA,1\nA,2', { steps, columns: [{ key: 'amt', name: 'Amount' }, { key: 's1:1', name: 'Double' }] });
    expect(view.columns.map((column) => column.name)).toEqual(['who', 'Total of Double']);
    expect(open('who,amt\nA,1', { columns: [{ key: 'amt', name: ' ' }] }).view.columns[1].name).toBe('amt');
  });

  it('carries on past a step that can’t run', () => {
    const done = open('a,b\n1,x\n2,y', { steps: [sort('gone'), { ...sort('a'), id: 's2' }] });
    expect(done.steps[0]!.problem).toBe('There’s no column called gone.');
    expect(done.view.table.rows[0]).toEqual(['2', 'y']);
  });
});
