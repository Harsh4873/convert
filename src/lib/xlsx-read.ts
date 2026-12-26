import { decodeEntities } from './html';
import { showNumber } from './kinds';
import { isoOf, showSerial } from './when';
import { unzip } from './zip';

export interface BookSheet { name: string; cells: string[][] }

const attribute = (text: string, name: string) => new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(text)?.slice(1).find((item) => item !== undefined);
const plain = (text: string) => decodeEntities(text).replace(/_x([\da-fA-F]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16))).replace(/\r\n?/g, '\n');
/** The text of a cell, without the reading aids that sit beside Japanese words. */
const textIn = (xml: string) => {
  let out = '';
  for (const match of xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) out += match[1];
  return plain(out);
};

const DATE_IDS = new Set([14, 15, 16, 17, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58]);
const TIME_IDS = new Set([18, 19, 20, 21, 32, 33, 45, 46, 47, 55, 56]);
const BUILT_IN: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00' };

type Shape = { kind: 'date' | 'datetime' | 'time' | 'percent' } | { kind: 'money'; symbol: string; after: boolean } | { kind: 'number'; decimals: number | null; thousands: boolean; pad: number };

/** What a number format shows: a date, money, a percent or a number. */
export function shapeOf(id: number, code: string | undefined): Shape {
  if (id === 22) return { kind: 'datetime' };
  if (!code && DATE_IDS.has(id)) return { kind: 'date' };
  if (!code && TIME_IDS.has(id)) return { kind: 'time' };
  if (!code && (id === 5 || id === 6 || id === 7 || id === 8 || id === 42 || id === 44)) return { kind: 'money', symbol: '$', after: false };
  const first = (code ?? BUILT_IN[id] ?? 'General').split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)[0];
  const symbol = /\[\$([^\]-]+)(?:-[^\]]*)?\]/.exec(first)?.[1] ?? /[$€£¥₹₩₽₪฿₫₱₺₴]/.exec(first)?.[0] ?? /"\s*((?:US|CA|AU|NZ|HK|S)?\$|[A-Z]{3}|kr\.?|zł|Kč|Ft|CHF|R\$)\s*"/.exec(first)?.[1];
  const bare = first.replace(/"[^"]*"|\\.|_.|\*.|\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '');
  if (/[ydhs]|\[h|m(?!ajor)/i.test(bare) && !/general|[#0]/i.test(bare.replace(/s\.0+/gi, 's'))) {
    const day = /[yd]/i.test(bare) || (/m/i.test(bare) && !/[hs]/i.test(bare));
    return { kind: day ? (/[hs]/i.test(bare) ? 'datetime' : 'date') : 'time' };
  }
  if (bare.includes('%')) return { kind: 'percent' };
  if (symbol) return { kind: 'money', symbol: symbol.trim(), after: first.indexOf(symbol) > first.search(/[#0]/) };
  const decimals = /\.(0+)/.exec(bare)?.[1].length;
  return { kind: 'number', decimals: decimals ?? (/^[#,]*0$/.test(bare) ? 0 : null), thousands: /[#0],[#0]/.test(bare), pad: /^0{2,}$/.test(bare) ? bare.length : 0 };
}

/** A number the way the sheet showed it, without losing any of its digits. */
export function writeNumber(value: number, shape: Shape, early: boolean): string {
  const exact = Number(value.toPrecision(15));
  const serial = early ? exact + 1462 : exact;
  switch (shape.kind) {
    case 'date': return serial >= 61 ? isoOf(Math.floor(serial), false) : String(exact);
    case 'datetime': return serial >= 61 ? isoOf(serial, true) : String(exact);
    case 'time': return exact >= 0 ? showSerial(exact < 400 ? exact : exact % 1, '[h]:mm:ss') : String(exact);
    case 'percent': return `${Number((exact * 100).toPrecision(15))}%`;
    case 'money': {
      const text = showNumber(Math.abs(exact), { decimals: Number(exact.toFixed(2)) === exact && !Number.isInteger(exact) ? 2 : null, thousands: true, power: false });
      const minus = exact < 0 ? '-' : '';
      return shape.after ? `${minus}${text} ${shape.symbol}` : `${minus}${shape.symbol}${/[A-Za-z.]$/.test(shape.symbol) ? ' ' : ''}${text}`;
    }
    default: {
      if (shape.pad && Number.isInteger(exact) && exact >= 0) return String(exact).padStart(shape.pad, '0');
      const kept = shape.decimals !== null && Math.abs(exact) < 1e15 && Number(exact.toFixed(Math.min(shape.decimals, 20))) === exact ? Math.min(shape.decimals, 20) : null;
      return showNumber(exact, { decimals: kept, thousands: shape.thousands, power: false });
    }
  }
}

const placeOf = (ref: string) => {
  let column = 0;
  for (let index = 0; index < ref.length; index += 1) {
    const code = ref.charCodeAt(index);
    if (code < 65) break;
    column = column * 26 + (code & 31);
  }
  return column - 1;
};

function readSheet(xml: string, shared: readonly string[], shapes: readonly Shape[], early: boolean): string[][] {
  const rows: string[][] = [];
  let width = 0;
  for (const [, , body] of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    if (!body) continue;
    const row: string[] = [];
    let next = 0;
    for (const [, attributes, inside] of body.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attribute(attributes, 'r');
      const column = ref ? placeOf(ref) : next;
      next = column + 1;
      if (!inside) continue;
      const type = attribute(attributes, 't') ?? 'n';
      let text = '';
      if (type === 'inlineStr') text = textIn(inside);
      else {
        const value = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inside)?.[1];
        if (value === undefined) continue;
        if (type === 's') text = shared[Number(value)] ?? '';
        else if (type === 'b') text = value.trim() === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'n') { const number = Number(value); text = value.trim() && Number.isFinite(number) ? writeNumber(number, shapes[Number(attribute(attributes, 's') ?? 0)] ?? shapes[0], early) : value; } else if (type === 'd') text = value.replace(/T00:00:00(?:\.0+)?Z?$/, '');
        else text = plain(value);
      }
      if (text === '') continue;
      while (row.length < column) row.push('');
      row[column] = text;
    }
    if (!row.some((cell) => cell.trim())) continue;
    width = Math.max(width, row.length);
    rows.push(row);
  }
  for (const row of rows) while (row.length < width) row.push('');
  return rows;
}

/** Every sheet of an Excel file that has something on it. */
export async function readXlsx(buffer: ArrayBuffer): Promise<BookSheet[]> {
  const book = unzip(buffer);
  const decoder = new TextDecoder();
  const get = async (name: string) => { const bytes = await book.read(name); return bytes ? decoder.decode(bytes) : ''; };
  if (book.names.some((name) => name.endsWith('workbook.bin'))) throw new Error('This is a binary Excel file (.xlsb). Save it as .xlsx in Excel, then add that.');
  const start = [...(await get('_rels/.rels')).matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)].map(([, item]) => item).find((item) => /officeDocument["']/.test(item));
  const main = (start && attribute(start, 'Target')?.replace(/^\//, '')) || 'xl/workbook.xml';
  const folder = main.slice(0, main.lastIndexOf('/') + 1);
  const workbook = await get(main);
  if (!workbook) throw new Error('There is no workbook in this file.');
  const targets = new Map([...(await get(`${folder}_rels/${main.slice(folder.length)}.rels`)).matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)].map(([, item]) => {
    const target = attribute(item, 'Target') ?? '';
    return [attribute(item, 'Id') ?? '', { path: target.startsWith('/') ? target.slice(1) : `${folder}${target}`.replace(/[^/]+\/\.\.\//g, ''), type: attribute(item, 'Type') ?? '' }];
  }));
  const part = (type: string, usual: string) => [...targets.values()].find((item) => item.type.endsWith(`/${type}`))?.path ?? `${folder}${usual}`;

  const styles = await get(part('styles', 'styles.xml'));
  const codes = new Map([...styles.matchAll(/<(?:\w+:)?numFmt\b([^>]*)>/g)].map(([, item]) => [Number(attribute(item, 'numFmtId')), decodeEntities(attribute(item, 'formatCode') ?? '')]));
  const formats = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(styles)?.[1] ?? '';
  const shapes = [...formats.matchAll(/<(?:\w+:)?xf\b([^>]*)>/g)].map(([, item]) => { const id = Number(attribute(item, 'numFmtId') ?? 0); return shapeOf(id, codes.get(id)); });
  if (shapes.length === 0) shapes.push(shapeOf(0, undefined));
  const shared = [...(await get(part('sharedStrings', 'sharedStrings.xml'))).matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(([, item]) => (item ? textIn(item) : ''));
  const early = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/.test(workbook);

  const sheets = [...workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*)>/g)].map(([, item]) => ({
    name: decodeEntities(attribute(item, 'name') ?? 'Sheet'), hidden: /hidden/i.test(attribute(item, 'state') ?? ''), target: targets.get(/\s\w+:id\s*=\s*["']([^"']*)["']/.exec(item)?.[1] ?? ''),
  })).filter((sheet) => sheet.target?.type.endsWith('/worksheet'));
  const seen = sheets.some((sheet) => !sheet.hidden) ? sheets.filter((sheet) => !sheet.hidden) : sheets;
  const out: BookSheet[] = [];
  for (const sheet of seen) {
    const cells = readSheet(await get(sheet.target!.path), shared, shapes, early);
    if (cells.length > 0) out.push({ name: sheet.name, cells });
  }
  return out;
}
