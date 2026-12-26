import { describe, expect, it } from 'vitest';
import { newFile } from './data/open';
import { typedCells, withCells, withoutCell, withoutRows } from './edits';
import { Engine } from './lib/engine';
import { startStep } from './panels/stepStart';
import type { FileItem, StepType } from './types';

const open = (text: string, id = 'f'): FileItem => ({ ...newFile(`${id}.csv`, { text }, text.length), id });
const engine = new Engine();
const done = (file: FileItem) => engine.done(file, [file]);
const rows = (file: FileItem) => done(file).view.table.rows;

describe('typing over cells', () => {
  it('gathers typing into one step, and drops a cell typed back to what it was', () => {
    let file = open('a,b\n1,2\n3,4');
    file = withCells(file, done(file), { '0|a': '9' });
    file = withCells(file, done(file), { '1|b': 'x', '0|b': 'y' });
    expect(file.steps).toHaveLength(1);
    expect(rows(file)).toEqual([['9', 'y'], ['3', 'x']]);
    file = withCells(file, done(file), { '0|a': '1' });
    expect([...typedCells(file.steps)].sort()).toEqual(['0|b', '1|b']);
    file = withCells(file, done(file), { '0|b': '2', '1|b': '4' });
    expect(file.steps).toEqual([]);
    expect(withCells(file, done(file), { '0|a': '1' })).toBe(file);
  });

  it('starts another step once something else has been done since', () => {
    let file = open('a,b\n2,x\n1,y');
    file = withCells(file, done(file), { '0|a': '5' });
    file = { ...file, steps: [...file.steps, { id: 's', on: true, type: 'sort', by: [{ column: 'a', down: false }] }] };
    file = withCells(file, done(file), { '0|a': '0' });
    expect(file.steps.map((step) => step.type)).toEqual(['edit', 'sort', 'edit']);
    // The row keeps its place in the order it was sorted into.
    expect(rows(file)).toEqual([['1', 'y'], ['0', 'x']]);
    expect(rows(withoutCell(file, '0|a'))).toEqual([['1', 'y'], ['2', 'x']]);
  });

  it('takes rows out, and leaves the rest as they were numbered', () => {
    let file = withoutRows(open('a,b\n1,2\n3,4\n5,6'), [1]);
    file = withoutRows(file, [1, 0]);
    expect(file.steps).toHaveLength(1);
    expect(rows(file)).toEqual([['5', '6']]);
    expect(rows(withCells(file, done(file), { '2|a': '7' }))).toEqual([['7', '6']]);
  });
});

describe('a new step', () => {
  const start = (type: StepType, files: FileItem[], chosen: string | null = null) => startStep(type, { work: { files, output: {} as never }, file: files[0], done: engine.done(files[0], files), doneOf: (file) => engine.done(file, files) }, chosen);
  const orders = open('Order,Item,Colors,Qty,Price,Note\n1,Lamp,red; blue,2,$5.00,\n2,Rug,green; red,1,$9.50,late', 'orders');

  it('is filled in as far as the table allows', () => {
    expect(start('split', [orders])).toMatchObject({ column: 'Colors', by: ';' });
    expect(start('fill', [orders])).toMatchObject({ columns: ['Note'], how: 'above' });
    expect(start('math', [orders])).toMatchObject({ a: 'Qty', b: 'Price' });
    expect(start('math', [orders], 'Price')).toMatchObject({ a: 'Price', b: 'Qty' });
    expect(start('group', [orders])).toMatchObject({ by: ['Item'], totals: [{ column: 'Qty', how: 'sum' }] });
    expect(start('sort', [orders], 'Item')).toMatchObject({ by: [{ column: 'Item', down: false }] });
  });

  it('looks things up by the column both files have', () => {
    const prices = open('Price,item\n$5,Lamp', 'prices');
    expect(start('match', [orders])).toMatchObject({ file: '', mine: 'Order' });
    expect(start('match', [orders, prices])).toMatchObject({ file: 'prices', mine: 'Item' });
    expect(start('match', [orders, prices, open('x,y\n1,2', 'other')])).toMatchObject({ file: '' });
  });

  it('works on a table with no rows', () => {
    const empty = open('a,b,c', 'empty');
    for (const type of ['replace', 'rows', 'repeats', 'split', 'join', 'part', 'fill', 'change', 'sort', 'math', 'match', 'group', 'stack', 'turn', 'number'] as const) {
      const step = start(type, [empty]);
      expect(() => engine.done({ ...empty, steps: [{ ...step, id: 's', on: true } as never] }, [empty])).not.toThrow();
    }
  });
});
