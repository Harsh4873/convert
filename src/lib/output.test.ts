import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { FileItem, Output, OutputType, Setup } from '../types';
import { Engine } from './engine';
import { clipboardForms, writeText } from './output';
import { START_READING } from './read';
import { aboutSheet, sheetOf, stackSheets, type Sheet } from './sheets';
import { readXlsx } from './xlsx-read';
import { letterOf, sheetNames, writeXlsx } from './xlsx-write';
import { gunzip, unzip, zip } from './zip';

const viewOf = (text: string, over: Partial<Setup> = {}) => new Engine().done({ id: 'f', name: 'f', size: 0, text, reading: START_READING, steps: [], columns: [], order: [], ...over } as FileItem, []).view;
const sheet = (text: string, name = 'Data', over: Partial<Setup> = {}): Sheet => sheetOf(name, viewOf(text, over));
const look: Pick<Output, 'color' | 'freeze' | 'filter' | 'stripes' | 'totals'> = { color: 'green', freeze: true, filter: true, stripes: true, totals: false };
const write = (from: Sheet, type: Exclude<OutputType, 'xlsx'>, plain = false) => [...writeText(from, type, { plain })].join('');

async function open(blob: Blob) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await blob.arrayBuffer());
  return book;
}

const ORDERS = [
  'id,item,price,qty,share,sold,at,paid,link,note',
  '00412,Pear,"$1,204.50",1,12.5%,12/25/2026,14:32:05,true,https://example.com/a?b=1&c=2,"line one',
  'line two"',
  '00007,Fig,$3.00,-20,7%,1/5/2026,09:05:00,false,https://example.com/a?b=1&c=2,=1+1',
  '01000,"Quoted ""Plum"" & <co>",€2.50,3000,100%,NA,0:00:09,true,not a link,_x0041_ ok',
].join('\n');

describe('Excel files', () => {
  it('keeps numbers, dates, money and codes as what they are', async () => {
    const { blob, notes } = await writeXlsx([sheet(ORDERS, 'Orders: 2026/12', { columns: [{ key: 'link', kind: 'link' }] })], look);
    expect(notes).toEqual([]);
    const page = (await open(blob)).worksheets[0];
    expect(page.name).toBe('Orders 2026 12');
    const row = page.getRow(2);
    expect(row.getCell(1)).toMatchObject({ value: '00412', numFmt: '@' });
    expect(row.getCell(3)).toMatchObject({ value: 1204.5, numFmt: '"$"#,##0.00' });
    expect(page.getCell('C4')).toMatchObject({ value: 2.5, numFmt: '"€"#,##0.00' });
    expect(row.getCell(4).value).toBe(1);
    expect(row.getCell(5)).toMatchObject({ value: 0.125, numFmt: '0.0%' });
    expect((row.getCell(6).value as Date).toISOString()).toBe('2026-12-25T00:00:00.000Z');
    expect(row.getCell(6).numFmt).toBe('m/d/yyyy');
    expect(page.getCell('F4').value).toBeNull();
    expect(row.getCell(7).numFmt).toBe('[h]:mm:ss');
    expect(row.getCell(8).value).toBe(true);
    expect(row.getCell(9).value).toMatchObject({ text: 'https://example.com/a?b=1&c=2', hyperlink: 'https://example.com/a?b=1&c=2' });
    expect(page.getCell('I4').value).toBe('not a link');
    expect(row.getCell(10).value).toBe('line one\nline two');
    expect(row.getCell(10).alignment).toMatchObject({ wrapText: true, vertical: 'top' });
    expect(page.getCell('J3').value).toBe('=1+1');
    expect(page.getCell('B4').value).toBe('Quoted "Plum" & <co>');
    expect(page.getCell('J4').value).toBe('_x0041_ ok');
    expect(page.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(page.autoFilter).toBe('A1:J4');
    expect(page.getCell('A1').font).toMatchObject({ bold: true, color: { argb: 'FFFFFFFF' } });
  });

  it('adds a totals row that leaves ids and years alone', async () => {
    const { blob } = await writeXlsx([sheet('Shop,Year,Sales,Score\nA,2025,1.5,3\nB,2026,2.25,4', 'S', { columns: [{ key: 'Score', total: 'average' }] })], { ...look, totals: true });
    const page = (await open(blob)).worksheets[0];
    expect(page.getCell('A4').value).toBe('Totals');
    expect(page.getCell('B4').value).toBeNull();
    expect(page.getCell('C4').value).toEqual({ formula: 'SUBTOTAL(109,C2:C3)', result: 3.75 });
    expect(page.getCell('D4').value).toEqual({ formula: 'SUBTOTAL(101,D2:D3)', result: 3.5 });
    expect(page.autoFilter).toBe('A1:D3');
  });

  it('carries on in another sheet when one is full, and cuts text Excel can’t hold', async () => {
    const long = await writeXlsx([sheet(`n,t\n${Array.from({ length: 10 }, (_, index) => `${index},a`).join('\n')}`)], look, 5);
    const book = await open(long.blob);
    expect(book.worksheets.map((page) => [page.name, page.rowCount])).toEqual([['Data', 5], ['Data 2', 5], ['Data 3', 3]]);
    expect(book.worksheets[2].getCell('A2').value).toBe(8);
    expect(long.notes).toEqual(['Data has more rows than one Excel sheet holds, so it takes up 3 sheets.']);
    const big = await writeXlsx([sheet(`a,b\n${'x'.repeat(40_000)},1`)], look);
    expect(big.notes[0]).toContain('32,767');
    expect(((await open(big.blob)).worksheets[0].getCell('A2').value as string).length).toBe(32_767);
  });

  it('drops characters a spreadsheet can’t hold instead of breaking the file', async () => {
    const { blob } = await writeXlsx([sheet('a,b\nx\u0001y\u000bz,\ud800 end\n😀,ok')], look);
    const page = (await open(blob)).worksheets[0];
    expect(page.getCell('A2').value).toBe('xyz');
    expect((page.getCell('B2').value as string).trim()).toBe('end');
    expect(page.getCell('A3').value).toBe('😀');
  });

  it('gives each cell its own kind in a list of settings', async () => {
    const { blob } = await writeXlsx([sheet('Name: My computer\nMemory: 16\nBought: 2026-12-25\nCode: 007')], look);
    const page = (await open(blob)).worksheets[0];
    expect([2, 3, 4, 5].map((row) => page.getCell(`B${row}`).value)).toEqual(['My computer', 16, new Date('2026-12-25T00:00:00.000Z'), '007']);
  });

  it('names sheets the way Excel allows', () => {
    expect(sheetNames(['a/b:c*[d]', "'quoted'", '', 'A B C D', 'History', `${'long '.repeat(9)}`, `${'long '.repeat(9)}`, 'x', 'X'])).toEqual(['a b c d', 'quoted', 'Sheet 3', 'A B C D 2', 'History 1', 'long long long long long long l', 'long long long long long long 2', 'x', 'X 2']);
    expect([0, 25, 26, 701, 702, 16_383].map(letterOf)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD']);
  });

  it('reads its own files back as they were', async () => {
    const text = 'id,price,sold,at,share,n,ok,note\n007,$1.50,2026-12-25,2026-12-25 14:01:02,12.5%,1234.5,true,a b\n008,$20.00,2026-01-05,2026-01-05 00:00:00,7%,2,false,';
    const { blob } = await writeXlsx([sheet(text), sheet('x,y\n1,2', 'Second')], look);
    const sheets = await readXlsx(await blob.arrayBuffer());
    expect(sheets.map((item) => item.name)).toEqual(['Data', 'Second']);
    expect(sheets[0].cells).toEqual([
      ['id', 'price', 'sold', 'at', 'share', 'n', 'ok', 'note'],
      ['007', '$1.50', '2026-12-25', '2026-12-25 14:01:02', '12.5%', '1234.5', 'TRUE', 'a b'],
      ['008', '$20', '2026-01-05', '2026-01-05 00:00:00', '7%', '2', 'FALSE', ''],
    ]);
  });

  it('reads files another program wrote', async () => {
    const book = new ExcelJS.Workbook();
    const page = book.addWorksheet('Books & more');
    page.addRow(['Zip', 'Price', 'Rate', 'When', 'Stamp', 'Long', 'Rich', 'Sum', 'Error']);
    page.addRow([2139, 1234.5, 0.0725, new Date('2026-12-25T00:00:00Z'), new Date('2026-12-25T14:01:02Z'), 0.1 + 0.2, { richText: [{ text: 'bold' }, { text: ' and not', font: { bold: true } }] }, { formula: 'B2*2', result: 2469 }, { error: '#N/A' }]);
    page.getCell('A2').numFmt = '00000';
    page.getCell('B2').numFmt = '[$€-407] #,##0.00';
    page.getCell('C2').numFmt = '0.00%';
    page.getCell('D2').numFmt = 'dd/mm/yyyy';
    page.getCell('E2').numFmt = 'yyyy-mm-dd hh:mm:ss';
    page.mergeCells('A4:C4');
    page.getCell('A4').value = 'Merged';
    book.addWorksheet('Empty');
    const hidden = book.addWorksheet('Hidden', { state: 'hidden' });
    hidden.addRow(['secret']);
    const sheets = await readXlsx(new Uint8Array(await book.xlsx.writeBuffer()).buffer);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].name).toBe('Books & more');
    expect(sheets[0].cells[1]).toEqual(['02139', '€1,234.50', '7.25%', '2026-12-25', '2026-12-25 14:01:02', '0.3', 'bold and not', '2469', '#N/A']);
    expect(sheets[0].cells[2][0]).toBe('Merged');
  });

  it('says what is wrong with a file it can’t open', async () => {
    await expect(readXlsx(new TextEncoder().encode('nothing like a zip file at all').buffer as ArrayBuffer)).rejects.toThrow('damaged');
    await expect(readXlsx(await (await zip([{ name: 'a.txt', parts: ['x'] }])).arrayBuffer())).rejects.toThrow('no workbook');
  });

  it('writes 100,000 rows quickly', async () => {
    const rows = Array.from({ length: 100_000 }, (_, index) => `${index},name ${index % 1000},$${index / 100},2026-01-${String((index % 28) + 1).padStart(2, '0')}`);
    const big = sheet(`id,name,price,day\n${rows.join('\n')}`);
    const start = performance.now();
    const { blob } = await writeXlsx([big], look);
    expect(performance.now() - start).toBeLessThan(6000);
    const [back] = await readXlsx(await blob.arrayBuffer());
    expect(back.cells).toHaveLength(100_001);
    expect(back.cells[100_000]).toEqual(['99999', 'name 999', '$999.99', '2026-01-12']);
  });
});

describe('zip files', () => {
  it('packs and unpacks, with names in any language', async () => {
    const blob = await zip([{ name: 'ä/одна.txt', parts: ['one ', 'two'] }, { name: 'b.bin', parts: new Uint8Array([1, 2, 3]) }], 'application/zip', new Date(2026, 11, 25, 14, 1, 2));
    const packed = unzip(await blob.arrayBuffer());
    expect(packed.names).toEqual(['ä/одна.txt', 'b.bin']);
    expect(new TextDecoder().decode((await packed.read('ä/одна.txt'))!)).toBe('one two');
    expect([...(await packed.read('b.bin'))!]).toEqual([1, 2, 3]);
    expect(await packed.read('none')).toBeNull();
  });

  it('opens gzip files', async () => {
    const pressed = await new Response(new Blob(['a,b\n1,2']).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    expect(new TextDecoder().decode(await gunzip(pressed))).toBe('a,b\n1,2');
  });
});

describe('text files', () => {
  const small = sheet('Item,Price,Sold,Note\nPear,"$1,204.50",12/25/2026,"a, ""b"""\nFig | co,NA,1/5/2026,"two\nlines"');
  it('writes values as they were, or plain enough for any program', () => {
    expect(write(small, 'csv')).toBe('Item,Price,Sold,Note\r\nPear,"$1,204.50",12/25/2026,"a, ""b"""\r\nFig | co,NA,1/5/2026,"two\nlines"\r\n');
    expect(write(small, 'csv', true)).toBe('Item,Price,Sold,Note\r\nPear,1204.5,2026-12-25,"a, ""b"""\r\nFig | co,,2026-01-05,"two\nlines"\r\n');
    expect(write(small, 'tsv', true).split('\r\n')[1]).toBe('Pear\t1204.5\t2026-12-25\t"a, ""b"""');
  });

  it('writes JSON with real numbers and no lost columns', () => {
    const records = sheet('a,b,c\n1,true,x\n,false,2026', 'S', { columns: [{ key: 'c', name: 'a' }] });
    expect(JSON.parse(write(records, 'json'))).toEqual([{ a: 1, b: true, 'a 2': 'x' }, { a: null, b: false, 'a 2': '2026' }]);
    expect(JSON.parse(write(small, 'json'))[0]).toEqual({ Item: 'Pear', Price: 1204.5, Sold: '2026-12-25', Note: 'a, "b"' });
    expect(JSON.parse(write(sheet('a,b'), 'json'))).toEqual([{ 'Column 1': 'a', 'Column 2': 'b' }]);
    expect(viewOf('{"x": 0.1234567890123456}').table.columns.map((c) => c.name)).toEqual(['Name', 'Value']);
  });

  it('writes SQL INSERT statements with safe quoting and typed literals', () => {
    const out = write(sheet("Name,Price,Paid,Note\nO'Brien,$12.50,true,ok\nAnn,NA,false,hi"), 'sql');
    expect(out).toBe([
      'INSERT INTO "data" ("name", "price", "paid", "note") VALUES (\'O\'\'Brien\', 12.5, TRUE, \'ok\');',
      'INSERT INTO "data" ("name", "price", "paid", "note") VALUES (\'Ann\', NULL, FALSE, \'hi\');',
      '',
    ].join('\n'));
    const withSchema = [...writeText(sheet('Count,Price,Paid,Day,Name\n3,$4.50,true,2026-12-25,Ann'), 'sql', { plain: false, sqlSchema: true })].join('');
    expect(withSchema).toContain('CREATE TABLE "data" (\n  "count" INTEGER,\n  "price" REAL,\n  "paid" BOOLEAN,\n  "day" DATE,\n  "name" TEXT\n);\n\nINSERT INTO "data"');
    const oddFallback = [...writeText(sheet('Item,Price\nA,$4.50\nB,$5.00\nC,$6.00\nD,call for price'), 'sql', { plain: false, sqlSchema: true, sqlTable: 'Items List' })].join('');
    expect(oddFallback).toContain('CREATE TABLE "items_list" (\n  "item" TEXT,\n  "price" TEXT\n);');
  });

  it('writes tables for Markdown, papers and web pages', () => {
    expect(write(small, 'md')).toBe([
      '| Item      |     Price |       Sold | Note         |',
      '| --------- | --------: | ---------: | ------------ |',
      '| Pear      | $1,204.50 | 12/25/2026 | a, "b"       |',
      '| Fig \\| co |           |   1/5/2026 | two<br>lines |', '',
    ].join('\n'));
    expect(write(sheet('Name,Share\nA_1 & B,5%\nC,10%'), 'tex')).toContain('A\\_1 \\& B & 5\\% \\\\');
    expect(write(sheet('Name,x\n<b>,1\ny,2'), 'html')).toContain('<td>&lt;b&gt;</td><td style="text-align:right">1</td>');
  });

  it('copies a table for spreadsheets and documents', () => {
    const forms = clipboardForms(sheet('a,b\n1,$2.5\n3,$4'));
    expect(forms.text).toBe('a\tb\r\n1\t$2.50\r\n3\t$4.00');
    expect(forms.html).toContain('<th style="text-align:right">b</th>');
  });
});

describe('putting files under one another', () => {
  it('matches columns by name and keeps dates right when files write them differently', () => {
    const us = sheet('Date,Total,Shop\n12/25/2026,$1.50,A\n1/5/2026,$2.00,B', 'us.csv');
    const eu = sheet('total;date;Extra\n"3,50 €";25.12.2026;x\n"4,25 €";05.01.2026;y', 'eu.csv');
    const all = stackSheets([us, eu]);
    expect(all.columns.map((column) => [column.name, column.format.kind])).toEqual([['File', 'text'], ['Date', 'date'], ['Total', 'money'], ['Shop', 'text'], ['Extra', 'text']]);
    expect(JSON.parse(write(all, 'json')).map((row: Record<string, unknown>) => [row.File, row.Date, row.Total, row.Shop, row.Extra])).toEqual([
      ['us.csv', '2026-12-25', 1.5, 'A', null], ['us.csv', '2026-01-05', 2, 'B', null], ['eu.csv', '2026-12-25', 3.5, null, 'x'], ['eu.csv', '2026-01-05', 4.25, null, 'y'],
    ]);
    expect(clipboardForms(all).text.split('\r\n')[3]).toBe('eu.csv\t12/25/2026\t3.50 €\t\tx');
  });

  it('falls back to text when files disagree about a column', () => {
    const all = stackSheets([sheet('File,v\na,1\nb,2'), sheet('File,v\nc,x\nd,y')]);
    expect(all.columns.map((column) => [column.name, column.format.kind])).toEqual([['File name', 'text'], ['File', 'text'], ['v', 'text']]);
    expect(all.rows.map((row) => row[2])).toEqual(['1', '2', 'x', 'y']);
  });
});

describe('the sheet about the columns', () => {
  it('lists what each column holds', () => {
    const about = aboutSheet([{ name: 'a.csv', view: viewOf('Item,Price\nPear,$1.50\nPear,$2.50\nFig,') }]);
    expect(about.columns.map((column) => column.name)).toEqual(['Column', 'Holds', 'Filled', 'Blank', 'Different', 'Lowest', 'Highest', 'Average', 'Total', 'Most common']);
    expect(about.rows).toEqual([['Item', 'Text', '3', '0', '2', '', '', '', '', 'Pear (2)'], ['Price', 'Money', '2', '1', '2', '$1.50', '$2.50', '$2.00', '$4.00', '']]);
  });
});
