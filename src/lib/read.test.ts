import { describe, expect, it } from 'vitest';
import type { Reading } from '../types';
import { splitCells } from './cells';
import { decode, looksBinary } from './encoding';
import { START_READING, read, readCells } from './read';

const reading = (over: Partial<Reading> = {}): Reading => ({ ...START_READING, ...over });
const names = (text: string, over?: Partial<Reading>) => read(text, reading(over)).table.columns.map((column) => column.name);
const rows = (text: string, over?: Partial<Reading>) => read(text, reading(over)).table.rows;
const layout = (text: string) => { const { used } = read(text, reading()); return used.separator === null ? used.layout : `${used.layout} ${JSON.stringify(used.separator)}`; };
const left = (text: string, over?: Partial<Reading>) => read(text, reading(over)).leftOut.map(({ line, why }) => `${line} ${why}`);

describe('cutting separated text', () => {
  it('keeps separators, quotes and line breaks inside a quoted cell', () => {
    expect(splitCells('a,"b, ""c""\nd",e\r\nf,g,h', ',')).toEqual([{ line: 1, cells: ['a', 'b, "c"\nd', 'e'] }, { line: 3, cells: ['f', 'g', 'h'] }]);
  });

  it('takes a stray quote mark for what it is', () => {
    expect(splitCells('5" pipe,2\n"Best" pizza,3\n"never closed,4\nnext,5', ',').map((row) => row.cells)).toEqual([['5" pipe', '2'], ['"Best" pizza', '3'], ['"never closed', '4'], ['next', '5']]);
  });

  it('knows quotes written with a backslash, and separators longer than one letter', () => {
    expect(splitCells('"say \\"hi\\"",2', ',')[0].cells).toEqual(['say "hi"', '2']);
    expect(splitCells('a||b||"c||d"', '||')[0].cells).toEqual(['a', 'b', 'c||d']);
  });

  it('gets through a million cells quickly', () => {
    const text = Array.from({ length: 200_000 }, (_, index) => `${index},name ${index},"x, y",4.5,ok`).join('\n');
    const start = performance.now();
    expect(rows(text)).toHaveLength(200_000);
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

describe('working out the layout', () => {
  it.each([
    ['separated ","', 'name,note,n\nAnn,hi,3\nBob,yo,4'],
    ['separated ";"', 'Name;Preis;Menge\nBrot;3,50;1,5\nMilch;1,99;2,0'],
    ['separated "\\t"', 'a\tb, c\n1\t2, 3\n4\t5, 6'],
    ['separated ","', 'id,tags,n\n1,a;b,2\n2,c;d,3'],
    ['separated ";"', 'sep=;\na;b\n1;2'],
    ['separated " "', 'x y z\n1 2 3\n4 5 6'],
    ['aligned', 'NAME      READY   STATUS\nweb-abc   1/1     Running now\napi               Pending'],
    ['ruled', ' id | name\n----+------\n  1 | Ana\n(1 row)'],
    ['ruled', '| a | b |\n|---|---|\n| 1 | 2 |'],
    ['pairs', 'Name: My computer\nMemory: 16 GB'],
    ['json', '[{"a":1}]'],
    ['json', '{"a":1}\n{"a":2}'],
    ['log', '2026-12-24 12:00:01 INFO Started\n2026-12-24 12:00:02 ERROR Failed'],
    ['html', '<table><tr><td>1</td></tr></table>'],
    ['latex', 'a & b \\\\\n1 & 2 \\\\'],
    ['lines', 'Olive oil\nBrown rice\nSea salt'],
    ['lines', 'Dear all, thanks for coming.\nWe had fun, and we will do it again.\nSee you, soon.'],
    ['separated ","', 'Paris, France\nRome, Italy'],
    ['lines', '[not json\nat all'],
    ['lines', ''],
  ])('finds %s', (expected, text) => {
    expect(layout(text)).toBe(expected);
  });
});

describe('separated text', () => {
  it('leaves out a title above the table and a count under it', () => {
    const text = 'Sales report\nMade on Dec 1 2026\n\nItem,Qty,Price\nA,1,2.50\nB,2,3.50\nTotal rows: 2';
    expect(names(text)).toEqual(['Item', 'Qty', 'Price']);
    expect(rows(text)).toEqual([['A', '1', '2.50'], ['B', '2', '3.50']]);
    expect(left(text)).toEqual(['1 above', '2 above', '7 below']);
    expect(names(text, { skip: 4 })).toEqual(['Column 1', 'Column 2', 'Column 3']);
  });

  it('keeps names written as a comment, and treats the rest as comments', () => {
    const text = '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\n1\t100\trs1\n1\t200\trs2';
    expect(names(text)).toEqual(['CHROM', 'POS', 'ID']);
    expect(left(text)).toEqual(['1 comment']);
    expect(names('#,Name,Qty\n1,A,4\n2,B,5')).toEqual(['#', 'Name', 'Qty']);
  });

  it('does not drop data that starts with the comment mark', () => {
    expect(rows('#ff0000,red\n#00ff00,green\n#0000ff,blue')).toHaveLength(3);
    expect(rows('color,name\n#ff0000,red\n#00ff00,green')).toHaveLength(2);
  });

  it('only takes the first row for names when it reads like names', () => {
    expect(names('1,2,3\n4,5,6')).toEqual(['Column 1', 'Column 2', 'Column 3']);
    expect(names('Country,2024,2025\nA,1.2,1.3\nB,2.2,2.3')).toEqual(['Country', '2024', '2025']);
    expect(rows('Ann,Paris\nBob,Rome\nAnn,Oslo')).toHaveLength(3);
    expect(rows('a,b\n1,2', { names: false })).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('gives columns names of their own', () => {
    const result = read('id,Name,name,,Name\n1,a,b,c,d\n2,e,f,g,h', reading());
    expect(result.table.columns.map((column) => column.name)).toEqual(['id', 'Name', 'name 2', 'Column 4', 'Name 3']);
    expect(result.notes).toEqual(['More than one column is called name and Name, so the later ones got a number.']);
  });

  it('says which rows have too many cells, and fills in short ones', () => {
    const result = read('a,b\n1,2\n3,4,5\n6\n7,8', reading());
    expect(result.table.rows).toEqual([['1', '2', ''], ['3', '4', '5'], ['6', '', ''], ['7', '8', '']]);
    expect(result.notes[0]).toBe('Line 3 has more cells than there are names. A separator inside the text can cause that.');
  });

  it('drops names repeated further down and an empty last column', () => {
    const text = 'a,b,\n1,2,\na,b,\n3,4,';
    expect(names(text)).toEqual(['a', 'b']);
    expect(rows(text)).toEqual([['1', '2'], ['3', '4']]);
    expect(left(text)).toEqual(['3 repeat']);
  });

  it('remembers the line each row starts on', () => {
    expect(read('a,b\n"x\ny",1\nz,2', reading()).lines).toEqual([2, 4]);
  });
});

describe('text lined up in columns', () => {
  it('keeps a blank cell blank instead of sliding the rest over', () => {
    const text = 'JobID    Name       State      Memory   Exit\n101      train      DONE       18.4G    0:0\n102      eval                  9.1G     0:0\n103      test       FAILED              1:0';
    expect(rows(text)).toEqual([['101', 'train', 'DONE', '18.4G', '0:0'], ['102', 'eval', '', '9.1G', '0:0'], ['103', 'test', 'FAILED', '', '1:0']]);
  });

  it('uses the dashes under the names when they are there', () => {
    const text = '       JobID    JobName ExitCode \n------------ ---------- -------- \n1234              train      0:0 \n1234.batch                   0:0 ';
    expect(names(text)).toEqual(['JobID', 'JobName', 'ExitCode']);
    expect(rows(text)).toEqual([['1234', 'train', '0:0'], ['1234.batch', '', '0:0']]);
  });

  it('keeps names and values made of several words together', () => {
    const text = 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1        50G   20G   30G  40% /\ntmpfs           7.8G     0  7.8G   0% /dev/shm';
    expect(names(text)).toEqual(['Filesystem', 'Size', 'Used', 'Avail', 'Use%', 'Mounted on']);
    expect(rows('POD    RESTARTS      AGE\nweb    0             5d\napi    12 (2m ago)   3h')).toEqual([['web', '0', '5d'], ['api', '12 (2m ago)', '3h']]);
  });

  it('reads what Python and R print, with row numbers or names at the side', () => {
    expect(names('      name  score\n0      Ana   9.50\n1      Ben   7.25')).toEqual(['Row', 'name', 'score']);
    expect(names('        mpg cyl\nMazda    21   6\nDatsun   22   4')).toEqual(['Column 1', 'mpg', 'cyl']);
  });
});

describe('tables drawn with lines', () => {
  it('reads tables from databases, Markdown and the terminal', () => {
    expect(rows('+----+------+\n| id | name |\n+----+------+\n|  1 | Ada  |\n|  2 |      |\n+----+------+\n2 rows in set (0.00 sec)')).toEqual([['1', 'Ada'], ['2', '']]);
    expect(rows('| Item | Price |\n|:--|--:|\n| Milk \\| cream | $3.79 |')).toEqual([['Milk | cream', '$3.79']]);
    expect(rows('┌──────┬───────┐\n│ name │ count │\n├──────┼───────┤\n│ a    │ 1     │\n└──────┴───────┘')).toEqual([['a', '1']]);
  });

  it('joins text that runs over several lines when every row is boxed', () => {
    const text = '+---+-------+\n| a | note  |\n+===+=======+\n| 1 | one   |\n|   | more  |\n+---+-------+\n| 2 | two   |\n+---+-------+';
    expect(rows(text)).toEqual([['1', 'one more'], ['2', 'two']]);
  });

  it('offers each table when a text holds several', () => {
    const text = '# Notes\n\n| a |b |\n|---|---|\n| 1 | 2 |\n\nThen:\n\n| c | d |\n|---|---|\n| 3 | 4 |\n| 5 | 6 |';
    const result = read(text, reading());
    expect(result.parts.map((part) => part.name)).toEqual(['Table 1, line 3 (2 rows)', 'Table 2, line 9 (3 rows)']);
    expect(result.table.columns[0].name).toBe('c');
    expect(names(text, { part: '0' })).toEqual(['a', 'b']);
  });
});

describe('names and values', () => {
  it('makes a row for each group, or for each name when there is one group', () => {
    const groups = 'Store: Corner Market\nTotal: $68.42\n\nStore: Barn Warehouse\nTotal: $124.19\nItems: 9';
    expect(names(groups)).toEqual(['Store', 'Total', 'Items']);
    expect(rows(groups)).toEqual([['Corner Market', '$68.42', ''], ['Barn Warehouse', '$124.19', '9']]);
    const one = read('Name: My computer\nAddress: http://a.b/c\nPrice = $1,200.00', reading());
    expect(one.table.rows).toEqual([['Name', 'My computer'], ['Address', 'http://a.b/c'], ['Price', '$1,200.00']]);
    expect(one.mixed).toBe('Value');
  });

  it('starts a new group when a name comes round again, and joins a value that runs on', () => {
    expect(rows('id: 1\nnote: first\n  and more\nid: 2\nnote: second')).toEqual([['1', 'first and more'], ['2', 'second']]);
  });

  it('keeps the section of a settings file', () => {
    expect(rows('[server]\nport = 80\n; comment\n[client]\nname = x')).toEqual([['server', 'port', '80'], ['client', 'name', 'x']]);
  });
});

describe('JSON', () => {
  it('finds the rows inside a reply from a web service', () => {
    const text = '{"page":1,"items":[{"id":"007","owner":{"name":"Ana"},"tags":["a","b"]},{"id":"008","owner":{"name":"Ben"},"extra":null}]}';
    expect(names(text)).toEqual(['id', 'owner.name', 'tags', 'extra']);
    expect(rows(text)).toEqual([['007', 'Ana', 'a, b', ''], ['008', 'Ben', '', '']]);
  });

  it('keeps every digit of a long number, and reads NaN as blank', () => {
    expect(rows('[{"id":12345678901234567890,"v":NaN},{"id":2,"v":1.5}]')).toEqual([['12345678901234567890', ''], ['2', '1.5']]);
  });

  it('reads one value on each line, records spread over lines, lists of lists and columns', () => {
    const lines = read('{"a":1}\n{"a":2}\n{"a":\n{"a":4}\n{"a":5}', reading());
    expect(lines.table.rows).toEqual([['1'], ['2'], ['4'], ['5']]);
    expect(lines.leftOut).toEqual([{ line: 3, why: 'unread' }]);
    expect(rows('{\n "a": 1\n}\n{\n "a": 2\n}')).toEqual([['1'], ['2']]);
    expect(rows('[["n","v"],["x",1]]')).toEqual([['x', '1']]);
    expect(rows('{"n":["x","y"],"v":[1,2]}')).toEqual([['x', '1'], ['y', '2']]);
    expect(rows('{"x1":{"v":1},"x2":{"v":2}}')).toEqual([['x1', '1'], ['x2', '2']]);
  });

  it('says so when JSON was chosen but can’t be read', () => {
    expect(read('{"a":', reading({ layout: 'json' })).notes).toEqual(['This isn’t JSON that can be read. Look for a missing bracket or comma.']);
  });
});

describe('logs and patterns', () => {
  it('splits a log and keeps the rest of an error with its line', () => {
    const text = '2026-12-24 12:00:01,123 INFO app.db - Connected\n2026-12-24 12:00:02,400 ERROR app.web - Failed\nTraceback:\n  line 2\n2026-12-24 12:00:03,000 INFO app.db - Done';
    expect(names(text)).toEqual(['Time', 'Level', 'Source', 'Message']);
    expect(rows(text)[1]).toEqual(['2026-12-24 12:00:02,400', 'ERROR', 'app.web', 'Failed\nTraceback:\n  line 2']);
  });

  it('knows web server logs, system logs and name=value lines', () => {
    expect(rows('10.0.0.1 - - [25/Dec/2026:14:01:02 +0000] "GET /a HTTP/1.1" 200 5120\n10.0.0.2 - - [25/Dec/2026:14:01:09 +0000] "GET /b HTTP/1.1" 404 -')[0]).toEqual(['10.0.0.1', '25/Dec/2026:14:01:02 +0000', 'GET', '/a', '200', '5120']);
    expect(names('Dec 25 14:01:02 host sshd[812]: Accepted\nDec 25 14:01:03 host cron: Ran')).toEqual(['Time', 'Computer', 'Program', 'Process', 'Message']);
    expect(rows('level=info msg="server started" port=80\nlevel=warn msg="slow" ms=900')).toEqual([['info', 'server started', '80', ''], ['warn', 'slow', '', '900']]);
  });

  it('follows a pattern someone wrote', () => {
    const text = '[a1] 5 apples (fresh)\n[b2] 12 pears (old)\nnothing here';
    const result = read(text, reading({ layout: 'pattern', pattern: '[{Code}] {Count} {Fruit} ({State})' }));
    expect(result.table.columns.map((column) => column.name)).toEqual(['Code', 'Count', 'Fruit', 'State']);
    expect(result.table.rows).toEqual([['a1', '5', 'apples', 'fresh'], ['b2', '12', 'pears', 'old']]);
    expect(result.leftOut).toEqual([{ line: 3, why: 'unread' }]);
  });
});

describe('web pages, LaTeX and Excel cells', () => {
  it('reads tables copied from a page, with cells that span others', () => {
    const text = '<table><tr><th>A</th><th>B</th><th>C</th></tr><tr><td rowspan="2">x</td><td colspan=2>wide &amp; &lt;b&gt;</td></tr><tr><td>1&nbsp;000</td><td>p<br>q</td></tr></table>';
    expect(rows(text)).toEqual([['x', 'wide & <b>', ''], ['x', '1 000', 'p\nq']]);
  });

  it('reads a table from a paper', () => {
    expect(rows('\\begin{tabular}{lr}\n\\toprule\nName & Score \\\\\n\\midrule\nA \\& B & \\textbf{3.5} \\\\\nC & $2.1$ \\\\ \\bottomrule\n\\end{tabular}')).toEqual([['A & B', '3.5'], ['C', '2.1']]);
  });

  it('finds the table inside a sheet that starts lower down', () => {
    const result = readCells([['Report', '', ''], ['', '', ''], ['Item', 'Qty', 'Price'], ['A', '1', '2.5'], ['B', '2', '3.5']], reading({ skip: 1 }));
    expect(result.table.rows).toEqual([['A', '1', '2.5'], ['B', '2', '3.5']]);
  });
});

describe('files that aren’t plain UTF-8', () => {
  const bytes = (...values: number[]) => new Uint8Array(values).buffer;
  it('reads older encodings and UTF-16, and says when it is guessing', () => {
    expect(decode(bytes(0x43, 0x61, 0x66, 0xe9))).toEqual({ text: 'Café', encoding: 'windows-1252', sure: false });
    expect(decode(bytes(0xcf, 0xf0, 0xe8), 'windows-1251').text).toBe('При');
    expect(decode(bytes(0xff, 0xfe, 0x61, 0, 0x62, 0)).text).toBe('ab');
    expect(decode(bytes(0x61, 0, 0x62, 0, 0x63, 0, 0x64, 0)).text).toBe('abcd');
    expect(decode(bytes(0xef, 0xbb, 0xbf, 0x61)).text).toBe('a');
  });

  it('takes terminal colors out, and knows a file that isn’t text', () => {
    expect(decode(new TextEncoder().encode('\u001b[1;32mok\u001b[0m').buffer as ArrayBuffer).text).toBe('ok');
    expect(looksBinary(bytes(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13))).toBe(true);
    expect(looksBinary(new TextEncoder().encode('a,b\n1,2').buffer as ArrayBuffer)).toBe(false);
  });
});
