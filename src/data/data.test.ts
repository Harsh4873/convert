import { describe, expect, it } from 'vitest';
import type { FileItem, Step } from '../types';
import { findChecks } from '../lib/checks';
import { Engine } from '../lib/engine';
import { START_READING } from '../lib/read';
import { sheetOf } from '../lib/sheets';
import { readXlsx } from '../lib/xlsx-read';
import { writeXlsx } from '../lib/xlsx-write';
import { unzip, zip } from '../lib/zip';
import { START_OUTPUT, createDesk } from './desk';
import { buildDownload, peek, safeName, sheetsFor, usualName } from './download';
import { EXAMPLES } from './examples';
import { newFile, openBuffer, openFiles, pastedText, tablesFromWord } from './open';
import { addRecent, readRecent, saveRecent } from './recent';
import { hasSession } from './session';
import { SETUPS_KEY, createSetups, readSetup, setupData, setupsFile, setupsInFile, type Envelope } from './setups';
import { readSettings, saveSettings } from './settings';

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const textFile = (name: string, text: string): FileItem => ({ ...newFile(name, { text }, text.length), id: name });
const engine = new Engine();
const done = (files: FileItem[]) => (file: FileItem) => engine.done(file, files);

function memory(start: Record<string, string> = {}) {
  const map = new Map(Object.entries(start));
  return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, removeItem: (key: string) => { map.delete(key); } };
}

describe('opening files', () => {
  it('opens text, and keeps the bytes when the letters might need another encoding', async () => {
    const plain = await openBuffer('a.txt', bytes('a,b\n1,2'));
    expect(plain.files[0]).toMatchObject({ name: 'a.txt', text: 'a,b\n1,2' });
    expect(plain.files[0].bytes).toBeUndefined();
    const old = await openBuffer('b.txt', new Uint8Array([0x43, 0x61, 0x66, 0xe9]).buffer);
    expect(old.files[0].text).toBe('Café');
    expect(old.files[0].bytes).toBeDefined();
  });

  it('opens each sheet of a workbook, and files inside a zip', async () => {
    const files = [textFile('one.csv', 'id,v\n007,1\n008,2'), textFile('two.csv', 'x,y\n1,2')];
    const book = await buildDownload({ files, output: START_OUTPUT }, null, done(files));
    const opened = await openBuffer('Book.xlsx', await book.blob.arrayBuffer());
    expect(opened.files.map((file) => [file.name, file.sheet, file.cells])).toEqual([['Book, one', 'one', [['id', 'v'], ['007', '1'], ['008', '2']]], ['Book, two', 'two', [['x', 'y'], ['1', '2']]]]);
    const packed = await zip([{ name: 'in/a.csv', parts: ['a,b\n1,2'] }, { name: '__MACOSX/in/._a.csv', parts: ['junk'] }, { name: 'in/Book.xlsx', parts: new Uint8Array(await book.blob.arrayBuffer()) }, { name: 'in/pic.png', parts: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]) }]);
    const all = await openBuffer('all.zip', await packed.arrayBuffer());
    expect(all.files.map((file) => file.name)).toEqual(['a.csv', 'Book, one', 'Book, two']);
    expect(all.problems).toEqual(['pic.png: this isn’t a text or Excel file.']);
  });

  it('says what to do with files it can’t read', async () => {
    const problem = async (name: string, ...values: number[]) => (await openBuffer(name, new Uint8Array(values).buffer)).problems[0];
    expect(await problem('a.pdf', 0x25, 0x50, 0x44, 0x46, 0x2d)).toBe('a.pdf: this is a PDF. Open it, copy the table and paste it here.');
    expect(await problem('a.xls', 0xd0, 0xcf, 0x11, 0xe0, 0, 0)).toContain('older Excel file');
    expect(await problem('empty.csv')).toBe('empty.csv: there is nothing in this file.');
    expect(await problem('bad.zip', 0x50, 0x4b, 3, 4, 0, 0)).toBe('bad.zip: this file is damaged or isn’t complete.');
    const numbers = await zip([{ name: 'Index/Document.iwa', parts: ['x'] }]);
    expect((await openBuffer('a.numbers', await numbers.arrayBuffer())).problems[0]).toContain('Apple Numbers');
    const folder = { name: 'folder', arrayBuffer: () => Promise.reject(new Error('no')) } as unknown as File;
    expect((await openFiles([folder])).problems).toEqual(['folder: this couldn’t be read.']);
  });

  it('reads tables out of a Word document', async () => {
    const cell = (text: string) => `<w:tc><w:tcPr/><w:p w:rsidR="1"><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:tc>`;
    const xml = `<w:document><w:body><w:p><w:r><w:t>Intro</w:t></w:r></w:p><w:tbl><w:tr w:rsidR="1">${cell('Item')}${cell('Price')}</w:tr><w:tr>${cell('Pear &amp; fig')}${cell('$2.00')}</w:tr></w:tbl></w:body></w:document>`;
    expect(tablesFromWord(xml)).toEqual([[['Item', 'Price'], ['Pear & fig', '$2.00']]]);
    const document = await zip([{ name: 'word/document.xml', parts: [xml] }]);
    expect((await openBuffer('Notes.docx', await document.arrayBuffer())).files[0].cells).toHaveLength(2);
  });

  it('takes the better form of a table copied from a page', () => {
    const html = '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x<br>y</td></tr></table>';
    expect(pastedText('A\tB\n1\tx\ny', html)).toBe('A\tB\n1\t"x\ny"');
    expect(pastedText('A\tB\n1\t2', '<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>')).toBe('A\tB\n1\t2');
    expect(pastedText('plain words', '<p>plain words</p>')).toBe('plain words');
  });
});

describe('undo', () => {
  it('steps back and forward, taking typing as one change', () => {
    const file = textFile('a.csv', 'a,b\n1,2');
    const desk = createDesk();
    desk.change('Add a.csv', (work) => ({ ...work, files: [file] }), { current: file.id });
    for (const name of ['N', 'Na', 'Nam']) desk.changeFile('Rename a', file.id, (item) => ({ ...item, columns: [{ key: 'a', name }] }), 'name a');
    expect(desk.getState()).toMatchObject({ undo: 'Rename a', redo: null, current: file.id });
    desk.setOutput({ color: 'blue' });
    desk.undo();
    expect(desk.getState().work.files[0].columns).toEqual([]);
    expect(desk.getState()).toMatchObject({ undo: 'Add a.csv', redo: 'Rename a', work: { output: { color: 'blue' } } });
    desk.redo();
    expect(desk.getState().work.files[0].columns).toEqual([{ key: 'a', name: 'Nam' }]);
    desk.undo();
    desk.undo();
    desk.undo();
    expect(desk.getState()).toMatchObject({ undo: null, current: null, work: { files: [] } });
    desk.redo();
    expect(desk.getState().current).toBe(file.id);
  });

  it('brings back a closed file, and forgets everything when asked to', () => {
    const files = [textFile('a', 'x'), textFile('b', 'y')];
    const desk = createDesk({ files, current: 'b' });
    desk.change('Close b', (work) => ({ ...work, files: work.files.filter((file) => file.id !== 'b') }));
    expect(desk.getState().current).toBe('a');
    desk.undo();
    expect(desk.getState()).toMatchObject({ current: 'b', redo: 'Close b' });
    desk.changeFile('Nothing', 'a', (file) => file);
    expect(desk.getState().undo).toBeNull();
    desk.clear();
    expect(desk.getState()).toMatchObject({ undo: null, redo: null, current: null });
  });
});

describe('saved setups', () => {
  const old = (transforms: Record<string, unknown>, options: Record<string, unknown> = {}): Envelope => ({
    schemaVersion: 1, id: 'p1', updatedAtMs: 5, clientId: 'cli_aaaaaaaa', deleted: false,
    data: { id: 'p1', name: 'Weekly', options: { format: 'auto', hasHeader: true, skipLeadingLines: 0, ignoreComments: true, commentPrefix: '#', trimCells: true, dropBlankRows: true, skipRepeatedHeaders: true, ...options }, freezeHeader: true, autoFilter: false, includeSummary: true, headerTheme: 'cobalt', transforms },
  });

  it('runs a preset from the first version on the columns it meant, split and merge together', () => {
    const file = textFile('p.csv', 'Name,First,Last\nAnn Lee,Ann,Lee\nBo Park,Bo,Park');
    const setup = readSetup(old({ dedupeMode: 'none', dedupeCol: -1, dropPattern: '', keepPattern: '', findText: '', findCol: -1, splitCol: 0, splitDelim: ' ', splitKeepOriginal: false, mergeColA: 1, mergeColB: 2, mergeSep: '-', mergeNewName: 'Both' }))!;
    expect(setup.output).toMatchObject({ color: 'blue', filter: false, freeze: true, about: true });
    const fitted = { ...file, ...setup.fit(engine.done(file, [file]).read.table.columns, [file]) };
    const { view } = new Engine().done(fitted, [fitted]);
    expect(view.columns.map((column) => column.name)).toEqual(['Name 1', 'Name 2', 'First', 'Last', 'Both']);
    expect(view.table.rows[0]).toEqual(['Ann', 'Lee', 'Ann', 'Lee', 'Ann-Lee']);
  });

  it('keeps the old order of rules and the old choices about reading', () => {
    const setup = readSetup(old({ findText: 'x', replaceText: 'y', findCol: 1, findUseRegex: false, dropPattern: 'test', dropUseRegex: false, keepPattern: '^a', keepUseRegex: true, dedupeMode: 'column', dedupeCol: 0 }, { format: 'semicolon', hasHeader: false, skipLeadingLines: 2, ignoreComments: false }))!;
    const { reading, steps } = setup.fit([{ key: 'A', name: 'A' }, { key: 'B', name: 'B' }], []);
    expect(reading).toMatchObject({ layout: 'separated', separator: ';', names: false, skip: 2, comment: '' });
    expect(steps.map((step) => step.type)).toEqual(['replace', 'rows', 'rows', 'repeats']);
    expect(steps[0]).toMatchObject({ columns: ['B'], caps: true, how: 'part' });
    expect(steps[2]).toMatchObject({ keep: true, column: null, test: 'pattern', value: '^a' });
    expect(steps[3]).toMatchObject({ columns: ['A'] });
  });

  it('saves a setup that fits another file with the same columns, and finds the file a look-up needs', () => {
    const prices = textFile('prices.csv', 'sku,price\nA,$1');
    const steps: Step[] = [
      { id: 's1', on: true, type: 'match', file: prices.id, mine: 'SKU', theirs: 'sku', bring: ['price'], only: false },
      { id: 's2', on: true, type: 'edit', cells: { '0|SKU': 'x' } },
    ];
    const file: FileItem = { ...textFile('orders.csv', 'SKU,Qty\nA,2'), steps, columns: [{ key: 'Qty', name: 'Count', kind: undefined }], order: ['Qty', 'SKU'] };
    const storage = memory();
    const setups = createSetups(storage, 'cli_aaaaaaaa', () => 1000);
    setups.put('p2', setupData('Orders', file, ['SKU', 'Qty'], START_OUTPUT, [file, prices]));
    expect(storage.map.get(SETUPS_KEY)).not.toContain('undefined');
    const [saved] = createSetups(storage, 'cli_bbbbbbbb').getState().list;
    expect(saved).toMatchObject({ name: 'Orders', names: ['SKU', 'Qty'], output: START_OUTPUT });
    const other = { ...prices, id: 'new-id' };
    const fitted = saved.fit([{ key: 'sku', name: 'sku' }, { key: 'QTY ', name: 'QTY ' }], [other]);
    expect(fitted.steps).toEqual([{ ...steps[0], file: 'new-id' }]);
    expect(fitted).toMatchObject({ order: ['QTY ', 'sku'], columns: [{ key: 'QTY ', name: 'Count' }] });
  });

  it('renames, removes, brings back and merges by the newest edit', () => {
    const storage = memory({ [SETUPS_KEY]: JSON.stringify({ p1: old({}), broken: { id: 'broken' } }) });
    let clock = 100;
    const setups = createSetups(storage, 'cli_aaaaaaaa', () => (clock += 1));
    setups.rename('p1', ' Monthly ');
    expect(setups.getState().list.map((setup) => setup.name)).toEqual(['Monthly']);
    const back = setups.remove('p1');
    expect(setups.getState().list).toEqual([]);
    expect(JSON.parse(storage.map.get(SETUPS_KEY)!).p1).toMatchObject({ deleted: true });
    back();
    expect(setups.getState().list).toHaveLength(1);
    setups.receive([{ ...old({}), updatedAtMs: 3 }]);
    expect(setups.getState().list[0].name).toBe('Monthly');
    setups.receive([{ ...old({}), updatedAtMs: 9999 }]);
    expect(setups.getState().list[0].name).toBe('Weekly');
    // Saving in one tab doesn't lose what another tab saved.
    const other = createSetups(storage, 'cli_bbbbbbbb', () => 200);
    other.put('p9', { ...old({}).data, name: 'Other' });
    setups.put('p8', { ...old({}).data, name: 'Mine' });
    expect(setups.getState().list.map((setup) => setup.name)).toEqual(['Mine', 'Other', 'Weekly']);
  });

  it('goes out to a file and comes back, from this version or the first', () => {
    const file = textFile('a.csv', 'x,y\n1,2');
    const store = createSetups(memory(), 'cli_testing');
    store.put('one', setupData('One', file, ['x', 'y'], START_OUTPUT, [file]));
    store.put('gone', setupData('Gone', file, ['x'], START_OUTPUT, [file]));
    store.remove('gone');
    const list = setupsInFile(setupsFile(store.getMap()));
    expect(list.map(({ id, data }) => [id, data.name, data.names])).toEqual([['one', 'One', ['x', 'y']]]);
    const old = { id: 'p1', name: 'Old', options: { format: 'csv' }, transforms: {} };
    expect(setupsInFile(JSON.stringify({ presets: [old, { name: 'Broken' }, null] })).map((item) => item.id)).toEqual(['p1']);
    expect(setupsInFile(JSON.stringify([{ ...old, id: 'has/slash' }]))[0].id).toBe('');
    expect(['', 'nope', '{}', '[]', 'null', '{"setups":5}'].map(setupsInFile)).toEqual([[], [], [], [], [], []]);
  });

  it('still works when storage is blocked or full', () => {
    const blocked = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    const setups = createSetups(blocked, 'cli_aaaaaaaa');
    expect(setups.getState().problem).toBe('blocked');
    const full = memory();
    const store = createSetups({ ...full, setItem: () => { const error = new Error('full'); error.name = 'QuotaExceededError'; throw error; } }, 'cli_aaaaaaaa');
    store.put('p1', old({}).data!);
    expect(store.getState()).toMatchObject({ problem: 'full', list: [{ name: 'Weekly' }] });
  });
});

describe('settings and past downloads', () => {
  it('falls back to the usual choices', () => {
    expect(readSettings(null)).toEqual({ keep: true, output: START_OUTPUT });
    const storage = memory({ 'harsh-convert-settings-v1': '{"keep":false,"output":{"type":"zip","color":"gray","totals":"yes"}}' });
    expect(readSettings(storage)).toEqual({ keep: false, output: { ...START_OUTPUT, color: 'gray' } });
    saveSettings(storage, { keep: true, output: { ...START_OUTPUT, type: 'sql', sqlSchema: true } });
    expect(readSettings(storage).output).toMatchObject({ type: 'sql', sqlSchema: true });
    saveSettings(storage, { keep: true, output: { ...START_OUTPUT, type: 'csv' } });
    expect(readSettings(storage).output.type).toBe('csv');
  });

  it('reads the list the first version kept, and remembers how a file was handled', () => {
    const storage = memory({ 'harsh-convert-history-v1': JSON.stringify([{ id: 'a', timestamp: 5, filename: 'a.xlsx', format: 'xlsx', sheetCount: 1, rowCount: 10, colCount: 3 }, null, { id: 'b' }]) });
    const list = readRecent(storage);
    expect(list).toEqual([{ id: 'a', timestamp: 5, filename: 'a.xlsx', format: 'xlsx', sheetCount: 1, rowCount: 10, colCount: 3 }]);
    const next = addRecent(list, { ...list[0], id: 'c', timestamp: 9, names: ['x'], setup: { version: 2, steps: [] } });
    saveRecent(storage, next);
    expect(readRecent(storage).map((item) => [item.id, item.names])).toEqual([['c', ['x']], ['a', undefined]]);
    expect(addRecent([], { ...list[0], names: ['x'], setup: { long: 'x'.repeat(9000) } })[0].setup).toBeUndefined();
  });
});

describe('downloads', () => {
  const files = [textFile('north.csv', 'Shop,Sales\nA,$1.50\nB,$2.00'), textFile('south.csv', 'Shop,Sales\nC,$3.25')];
  const work = { files, output: START_OUTPUT };
  it('makes a sheet for each file, one sheet for all, or only the open one', async () => {
    const each = await buildDownload(work, 'north.csv', done(files));
    expect(each).toMatchObject({ name: 'north and 1 more.xlsx', sheets: 2, rows: 3, columns: 2 });
    expect((await readXlsx(await each.blob.arrayBuffer())).map((sheet) => sheet.name)).toEqual(['north', 'south']);
    const stacked = await buildDownload({ files, output: { ...START_OUTPUT, which: 'stacked', about: true } }, null, done(files), 'All / shops');
    expect(stacked).toMatchObject({ name: 'All shops.xlsx', sheets: 1, rows: 3, columns: 3 });
    const sheets = await readXlsx(await stacked.blob.arrayBuffer());
    expect(sheets.map((sheet) => sheet.name)).toEqual(['All files', 'About the columns']);
    expect(sheets[0].cells[3]).toEqual(['south.csv', 'C', '$3.25']);
    expect(usualName({ files, output: { ...START_OUTPUT, which: 'one' } }, 'south.csv')).toBe('south');
    const zipped = await buildDownload({ files, output: { ...START_OUTPUT, which: 'zip', about: true } }, null, done(files), 'Books');
    expect(zipped).toMatchObject({ name: 'Books.zip', sheets: 2, rows: 3, columns: 2 });
    const unpacked = unzip(await zipped.blob.arrayBuffer());
    expect(unpacked.names).toEqual(['north.xlsx', 'south.xlsx']);
    const northBytes = (await unpacked.read('north.xlsx'))!;
    expect((await readXlsx(northBytes.slice().buffer)).map((sheet) => sheet.name)).toEqual(['north', 'About the columns']);
    const split = await buildDownload({ files: [textFile('orders.csv', 'City,Total\nAustin,10\nBoston,20\nAustin,30')], output: { ...START_OUTPUT, which: 'one', splitBy: 'City' } }, 'orders.csv', done([textFile('orders.csv', 'City,Total\nAustin,10\nBoston,20\nAustin,30')]), 'orders.zip');
    expect(split.sheets).toBe(2);
    expect((await readXlsx(await split.blob.arrayBuffer())).map((sheet) => sheet.name)).toEqual(['Austin', 'Boston']);
  });

  it('packs several text files into a zip, and marks a CSV that Excel would misread', async () => {
    const built = await buildDownload({ files: [files[0], { ...files[1], name: 'north.txt', id: 'x' }], output: { ...START_OUTPUT, type: 'csv' } }, null, (file) => engine.done(file, files), 'Shops');
    expect(built.name).toBe('Shops.zip');
    expect(unzip(await built.blob.arrayBuffer()).names).toEqual(['north.csv', 'north 2.csv']);
    const letters = textFile('é.csv', 'a,b\né,1');
    const one = await buildDownload({ files: [letters], output: { ...START_OUTPUT, type: 'csv' } }, null, done([letters]));
    expect([...new Uint8Array(await one.blob.arrayBuffer())].slice(0, 3)).toEqual([0xef, 0xbb, 0xbf]);
    const names = textFile('names.csv', 'año,b\n1,2');
    const two = await buildDownload({ files: [names], output: { ...START_OUTPUT, type: 'csv' } }, null, done([names]));
    expect([...new Uint8Array(await two.blob.arrayBuffer())].slice(0, 3)).toEqual([0xef, 0xbb, 0xbf]);
    expect(peek(sheetsFor({ files: [letters], output: START_OUTPUT }, null, done([letters]))[0], { files: [letters], output: { ...START_OUTPUT, type: 'md' } })).toBe('| a   |   b |\n| --- | --: |\n| é   |   1 |');
  });

  it('makes names a computer will accept', () => {
    expect(['a/b:c?.txt', ' .. ', 'x'.repeat(200)].map(safeName).map((name) => name.length > 100 ? name.length : name)).toEqual(['a b c .txt', 'table', 120]);
  });
});

describe('the examples', () => {
  it('are each read the way they should be', async () => {
    const shapes = EXAMPLES.map((example) => {
      const result = new Engine().done(textFile(example.file, example.text), []);
      return [example.id, result.read.used.layout, result.view.table.rows.length, result.view.columns.map((column) => column.format.kind).join(' '), findChecks(result.view, result.read).length];
    });
    expect(shapes).toEqual([
      ['orders', 'separated', 13, 'text text text date text number money truth', 3],
      ['disk', 'aligned', 5, 'text text text text percent text', 0],
      ['log', 'log', 6, 'datetime text text text', 0],
      ['plants', 'pairs', 3, 'text text text date money', 1],
      ['books', 'json', 4, 'text text text text number text number', 0],
      ['trails', 'ruled', 4, 'text text text time date', 2],
    ]);
    const book = await writeXlsx(EXAMPLES.map((example) => sheetOf(example.name, new Engine().done(textFile(example.file, example.text), []).view)), START_OUTPUT);
    expect(book.notes).toEqual([]);
  });

  it('starts from the usual reading', () => {
    expect(newFile('a', { text: 'x' }, 1).reading).toBe(START_READING);
    expect(newFile('a', { cells: [['x']] }, 1).reading).toMatchObject({ decimal: 'point', comment: '' });
  });
});

describe('noticing a saved sign-in', () => {
  const store = (...keys: string[]) => ({ length: keys.length, key: (index: number) => keys[index] ?? null });

  it('only counts the shared one, and nobody when storage is blocked', () => {
    expect(hasSession(store('firebase:authUser:key:something-else'))).toBe(false);
    expect(hasSession(store('other', 'firebase:authUser:key:harsh-bet-owner-vault-v1'))).toBe(true);
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('denied'); }, configurable: true });
    try {
      expect(hasSession()).toBe(false);
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before); else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});
