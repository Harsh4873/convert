import type { Output, Total } from '../types';
import { excelPattern, ownFormat, show, valueOf } from './kinds';
import { isCode, readNumber } from './numbers';
import { usualTotal, type Sheet } from './sheets';
import { zip, type ZipFile } from './zip';

export const MOST_ROWS = 1_048_576;
export const MOST_COLUMNS = 16_384;
export const MOST_LETTERS = 32_767;
const MOST_LINKS = 65_530;

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const COLORS: Record<Output['color'], { head: string; text: string; stripe: string } | null> = {
  green: { head: '1D6B4F', text: 'FFFFFF', stripe: 'EFF6F2' },
  blue: { head: '27559E', text: 'FFFFFF', stripe: 'EFF3FA' },
  gray: { head: 'E3E6EA', text: '1C2430', stripe: 'F5F6F8' },
  none: null,
};

// eslint-disable-next-line no-control-regex
const NOT_ALLOWED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const escapeXml = (text: string) => text.replace(NOT_ALLOWED, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Excel reads _x000D_ as a letter code, so text that happens to look like one is marked. */
const cellText = (text: string) => escapeXml(text.replace(/\r\n?/g, '\n').replace(/_(?=x[\da-fA-F]{4}_)/g, '_x005F_'));

const LETTERS: string[] = [];
/** A, B … Z, AA for a column counted from 0. */
export function letterOf(index: number): string {
  if (LETTERS[index]) return LETTERS[index];
  let text = '';
  for (let number = index + 1; number > 0; number = Math.floor((number - 1) / 26)) text = String.fromCharCode(65 + ((number - 1) % 26)) + text;
  LETTERS[index] = text;
  return text;
}

/** Sheet names Excel accepts: 31 characters, none of : \ / ? * [ ], and no two alike. */
export function sheetNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  const cut = (text: string, length: number) => text.slice(0, length).replace(/[\ud800-\udbff]$/, '').trim();
  return names.map((given, index) => {
    // eslint-disable-next-line no-control-regex
    const clean = given.replace(/[:\\/?*[\]\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').trim();
    const base = /^history$/i.test(clean) ? `${clean} 1` : cut(clean, 31).replace(/'+$/, '') || `Sheet ${index + 1}`;
    let name = base;
    for (let number = 2; used.has(name.toLowerCase()); number += 1) name = `${cut(base, 30 - String(number).length)} ${number}`;
    used.add(name.toLowerCase());
    return name;
  });
}

const BUILT_IN: Record<string, number> = { General: 0, 0: 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, '@': 49 };

type Look = 'cell' | 'head' | 'link' | 'total';

class Styles {
  private patterns = new Map<string, number>();
  private known = new Map<string, number>();
  private list: string[] = [];

  constructor(private color: Output['color']) { this.id('General', 'cell', false, false); }

  id(pattern: string, look: Look, wrap: boolean, top: boolean): number {
    const key = `${pattern}\u0000${look}${wrap}${top}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    let format = BUILT_IN[pattern];
    if (format === undefined) {
      format = this.patterns.get(pattern) ?? 164 + this.patterns.size;
      this.patterns.set(pattern, format);
    }
    const font = { cell: 0, head: 1, link: 2, total: 3 }[look];
    const fill = look === 'head' && this.color !== 'none' ? 2 : 0;
    const border = look === 'head' && this.color === 'none' ? 1 : look === 'total' ? 2 : 0;
    const align = wrap || top || look === 'head' ? `<alignment${look === 'head' ? ' vertical="center"' : top ? ' vertical="top"' : ''}${wrap ? ' wrapText="1"' : ''}/>` : '';
    this.list.push(`<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${align ? ` applyAlignment="1">${align}</xf>` : '/>'}`);
    this.known.set(key, this.list.length - 1);
    return this.list.length - 1;
  }

  xml(): string {
    const color = COLORS[this.color];
    const font = (extra: string, ink = '') => `<font>${extra}<sz val="11"/>${ink ? `<color rgb="FF${ink}"/>` : ''}<name val="Calibri"/><family val="2"/></font>`;
    const edge = (side: 'top' | 'bottom' | '') => `<border><left/><right/>${side === 'top' ? '<top style="thin"><color rgb="FF8A8F98"/></top>' : '<top/>'}${side === 'bottom' ? '<bottom style="thin"><color rgb="FF8A8F98"/></bottom>' : '<bottom/>'}<diagonal/></border>`;
    const patterns = [...this.patterns].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${escapeXml(code)}"/>`).join('');
    return `${HEAD}<styleSheet xmlns="${MAIN}">${patterns ? `<numFmts count="${this.patterns.size}">${patterns}</numFmts>` : ''}`
      + `<fonts count="4">${font('')}${font('<b/>', color?.text)}${font('<u/>', '0563C1')}${font('<b/>')}</fonts>`
      + `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF${color?.head ?? 'FFFFFF'}"/><bgColor indexed="64"/></patternFill></fill></fills>`
      + `<borders count="3">${edge('')}${edge('bottom')}${edge('top')}</borders>`
      + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.list.length}">${this.list.join('')}</cellXfs>`
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + `<dxfs count="1"><dxf><fill><patternFill patternType="solid"><fgColor rgb="FF${color?.stripe ?? 'F5F6F8'}"/><bgColor rgb="FF${color?.stripe ?? 'F5F6F8'}"/></patternFill></fill></dxf></dxfs></styleSheet>`;
  }
}

class Strings {
  private known = new Map<string, number>();
  uses = 0;
  id(text: string): number {
    this.uses += 1;
    let id = this.known.get(text);
    if (id === undefined) { id = this.known.size; this.known.set(text, id); }
    return id;
  }

  * xml(): Generator<string> {
    yield `${HEAD}<sst xmlns="${MAIN}" count="${this.uses}" uniqueCount="${this.known.size}">`;
    for (const text of this.known.keys()) yield `<si><t${/^\s|\s$|\n|  /.test(text) ? ' xml:space="preserve"' : ''}>${cellText(text)}</t></si>`;
    yield '</sst>';
  }
}

const wide = (text: string) => {
  let most = 0;
  for (const line of text.length > 400 ? [text.slice(0, 400)] : text.split('\n')) {
    let width = 0;
    for (const letter of line) width += letter.codePointAt(0)! > 0x2e7f ? 2 : 1;
    most = Math.max(most, width);
  }
  return most;
};

const TOTAL_CODES: Record<Total, number> = { sum: 109, average: 101, count: 103, least: 105, most: 104, first: 0, list: 0 };

export interface Written { blob: Blob; notes: string[] }

interface Plan extends Sheet { title: string; from: number; to: number }

/** Write tables to an Excel file, one sheet each. */
export async function writeXlsx(sheets: readonly Sheet[], output: Pick<Output, 'color' | 'freeze' | 'filter' | 'stripes' | 'totals'>, mostRows = MOST_ROWS): Promise<Written> {
  const notes: string[] = [];
  const styles = new Styles(output.color);
  const strings = new Strings();
  let cut = 0;
  let plainLinks = 0;

  const plans: Array<Omit<Plan, 'title'>> = [];
  for (const sheet of sheets) {
    if (sheet.columns.length > MOST_COLUMNS) throw new Error(`${sheet.name} has ${sheet.columns.length.toLocaleString('en-US')} columns, and Excel holds ${MOST_COLUMNS.toLocaleString('en-US')}. Leave some out first.`);
    const each = mostRows - 1 - (output.totals ? 1 : 0);
    const pages = Math.max(1, Math.ceil(sheet.rows.length / each));
    if (pages > 1) notes.push(`${sheet.name} has more rows than one Excel sheet holds, so it takes up ${pages} sheets.`);
    for (let page = 0; page < pages; page += 1) plans.push({ ...sheet, from: page * each, to: Math.min(sheet.rows.length, (page + 1) * each) });
  }
  const titles = sheetNames(plans.map((plan) => plan.name));

  const links: Array<string[] | null> = plans.map((plan) => (plan.columns.some(({ format }) => format.kind === 'link' || format.kind === 'mixed') ? [] : null));

  function* sheetXml(plan: Omit<Plan, 'title'>, number: number): Generator<string> {
    const { rows, at, columns, blanks, from, to } = plan;
    const count = to - from;
    const width = columns.length;
    const letters = columns.map((_, index) => letterOf(index));
    const end = letters[width - 1] ?? 'A';

    // Look through the sheet once for what decides how its cells are laid out.
    let top = false;
    const digits = columns.map(({ format }) => format.kind === 'text' || format.kind === 'mixed');
    const codes = columns.map(() => false);
    for (let index = from; index < to; index += 1) {
      const row = rows[index];
      for (let column = 0; column < width; column += 1) {
        if (!digits[column]) continue;
        const raw = row[at[column]];
        if (!top && raw.includes('\n')) top = true;
        if (!codes[column] && raw.length < 40 && raw.length > 0 && (isCode(raw) || readNumber(raw) !== null)) codes[column] = true;
      }
    }
    const patterns = columns.map(({ format }, column) => (format.kind === 'text' && codes[column] ? '@' : excelPattern(format)));
    const base = patterns.map((pattern) => styles.id(pattern, 'cell', false, top));
    const step = Math.max(1, Math.floor(count / 4000));
    const widths = columns.map(({ name, format }, column) => {
      let most = 0;
      for (let index = from; index < to; index += step) {
        const raw = rows[index][at[column]];
        if (raw) most = Math.max(most, wide(format.kind === 'text' ? raw : show(raw, format, blanks).text));
      }
      return Math.min(60, Math.max(8, most + 2, wide(name) * 1.1 + (output.filter ? 4 : 2)));
    });

    yield `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${end}${count + 1 + (output.totals ? 1 : 0)}"/>`;
    yield `<sheetViews><sheetView${number === 1 ? ' tabSelected="1"' : ''} workbookViewId="0">${output.freeze && count > 0 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`;
    yield `<cols>${widths.length ? widths.map((item, index) => `<col min="${index + 1}" max="${index + 1}" width="${item.toFixed(2)}"${base[index] ? ` style="${base[index]}"` : ''} customWidth="1"/>`).join('') : '<col min="1" max="1" width="12" customWidth="1"/>'}</cols><sheetData>`;
    const head = styles.id('General', 'head', false, false);
    yield `<row r="1" ht="20" customHeight="1">${columns.map(({ name }, index) => `<c r="${letters[index]}1" s="${head}" t="s"><v>${strings.id(name)}</v></c>`).join('')}</row>`;

    const own = links[number - 1];
    const ids = new Map<string, number>();
    const refs: string[] = [];
    const cellOf = (raw: string, column: number, line: number): string => {
      let { format } = columns[column];
      let style = base[column];
      if (format.kind === 'mixed') {
        format = ownFormat(raw, format);
        style = styles.id(format.kind === 'text' && (isCode(raw) || readNumber(raw) !== null) ? '@' : excelPattern(format), 'cell', false, top);
      }
      const value = valueOf(raw, format, blanks);
      const ref = `<c r="${letters[column]}${line}"`;
      const put = (text: string, id: number) => {
        let kept = text;
        if (kept.length > MOST_LETTERS) { kept = kept.slice(0, MOST_LETTERS).replace(/[\ud800-\udbff]$/, ''); cut += 1; }
        const wrapped = kept.includes('\n') ? styles.id(format.kind === 'text' ? patterns[column] === 'General' || patterns[column] === '@' ? patterns[column] : 'General' : 'General', 'cell', true, top) : id;
        return `${ref}${wrapped ? ` s="${wrapped}"` : ''} t="s"><v>${strings.id(kept)}</v></c>`;
      };
      switch (value.type) {
        case 'blank': return '';
        case 'number': {
          if (value.symbol !== undefined && (value.symbol !== format.symbol || value.symbolAfter !== format.symbolAfter)) style = styles.id(excelPattern(format, value.symbol, value.symbolAfter), 'cell', false, top);
          return `${ref}${style ? ` s="${style}"` : ''}><v>${value.value}</v></c>`;
        }
        case 'truth': return `${ref}${style ? ` s="${style}"` : ''} t="b"><v>${value.value ? 1 : 0}</v></c>`;
        case 'link': {
          let address = '';
          try { address = new URL(value.text).href; } catch { /* It stays as text. */ }
          if (!own || !address || address.length > 2000) return put(value.text, style);
          if (refs.length >= MOST_LINKS) { plainLinks += 1; return put(value.text, style); }
          let id = ids.get(address);
          if (id === undefined) { own.push(address); id = own.length; ids.set(address, id); }
          refs.push(`<hyperlink ref="${letters[column]}${line}" r:id="rId${id}"/>`);
          return put(value.text, styles.id('General', 'link', false, top));
        }
        default: return put(value.text, style);
      }
    };
    let held = '';
    for (let index = from; index < to; index += 1) {
      const line = index - from + 2;
      const row = rows[index];
      let cells = '';
      for (let column = 0; column < width; column += 1) { const raw = row[at[column]]; if (raw) cells += cellOf(raw, column, line); }
      held += `<row r="${line}">${cells}</row>`;
      if (held.length > 60_000) { yield held; held = ''; }
    }
    if (output.totals && count > 0) {
      const line = count + 2;
      const kinds = columns.map(usualTotal);
      const label = kinds.findIndex((kind) => kind === 'none');
      const lead = kinds.findIndex((kind) => kind !== 'none');
      held += `<row r="${line}">${columns.map((column, index) => {
        const kind = kinds[index];
        const pattern = kind === 'count' ? '#,##0' : kind === 'none' ? 'General' : excelPattern(column.format);
        const ref = `<c r="${letters[index]}${line}" s="${styles.id(pattern, 'total', false, false)}"`;
        if (kind === 'none' || !TOTAL_CODES[kind]) return index === label && lead >= 0 ? `${ref} t="s"><v>${strings.id(columns.length > 1 && kinds.every((item) => item === 'none' || item === 'sum') ? 'Total' : 'Totals')}</v></c>` : `${ref}/>`;
        const numbers: number[] = [];
        let filled = 0;
        for (let item = from; item < to; item += 1) {
          const value = valueOf(rows[item][at[index]], column.format, blanks);
          if (value.type !== 'blank') filled += 1;
          if (value.type === 'number') numbers.push(value.value);
        }
        const sum = numbers.reduce((total, item) => total + item, 0);
        if (kind !== 'count' && numbers.length === 0) return `${ref}/>`;
        const result = kind === 'count' ? filled : kind === 'average' ? sum / numbers.length : kind === 'sum' ? sum : numbers.reduce((best, item) => (kind === 'least' ? Math.min(best, item) : Math.max(best, item)));
        return `${ref}><f>SUBTOTAL(${TOTAL_CODES[kind]},${letters[index]}2:${letters[index]}${count + 1})</f><v>${result}</v></c>`;
      }).join('')}</row>`;
    }
    yield `${held}</sheetData>`;
    const area = `A1:${end}${count + 1}`;
    if (output.filter && count > 0) yield `<autoFilter ref="${area}"/>`;
    if (output.stripes && count > 1) yield `<conditionalFormatting sqref="A2:${end}${count + 1}"><cfRule type="expression" dxfId="0" priority="1"><formula>MOD(ROW(),2)=1</formula></cfRule></conditionalFormatting>`;
    if (refs.length > 0) yield `<hyperlinks>${refs.join('')}</hyperlinks>`;
    yield '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/>';
    const marked = columns.flatMap((_, index) => (codes[index] && count > 0 ? [`${letters[index]}2:${letters[index]}${count + 1}`] : []));
    if (marked.length > 0) yield `<ignoredErrors>${marked.map((ref) => `<ignoredError sqref="${ref}" numberStoredAsText="1"/>`).join('')}</ignoredErrors>`;
    yield '</worksheet>';
  }

  const quoted = titles.map((title) => `'${escapeXml(title.replace(/'/g, "''"))}'`);
  const areas = plans.flatMap((plan, index) => {
    const count = plan.to - plan.from;
    if (count === 0 || plan.columns.length === 0) return [];
    const area = `${quoted[index]}!$A$1:$${letterOf(plan.columns.length - 1)}$${count + 1}`;
    return [...(output.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${area}</definedName>`] : []), `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${quoted[index]}!$1:$1</definedName>`];
  });
  const lazy = (make: () => Iterable<string>): Iterable<string> => ({ [Symbol.iterator]: () => make()[Symbol.iterator]() });
  const kind = (name: string) => `application/vnd.openxmlformats-officedocument.spreadsheetml.${name}+xml`;
  const files: ZipFile[] = [
    { name: '[Content_Types].xml', parts: [`${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${kind('sheet.main')}"/>${plans.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${kind('worksheet')}"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${kind('styles')}"/><Override PartName="/xl/sharedStrings.xml" ContentType="${kind('sharedStrings')}"/></Types>`] },
    { name: '_rels/.rels', parts: [`${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`] },
    { name: 'xl/workbook.xml', parts: [`${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><workbookPr/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="17000"/></bookViews><sheets>${titles.map((title, index) => `<sheet name="${escapeXml(title)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${areas.length ? `<definedNames>${areas.join('')}</definedNames>` : ''}</workbook>`] },
    { name: 'xl/_rels/workbook.xml.rels', parts: [`${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${plans.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${plans.length + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${plans.length + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`] },
    ...plans.flatMap((plan, index): ZipFile[] => [
      { name: `xl/worksheets/sheet${index + 1}.xml`, parts: lazy(() => sheetXml(plan, index + 1)) },
      ...(links[index] ? [{ name: `xl/worksheets/_rels/sheet${index + 1}.xml.rels`, parts: lazy(() => [`${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${links[index]!.map((address, link) => `<Relationship Id="rId${link + 1}" Type="${REL}/hyperlink" Target="${escapeXml(address)}" TargetMode="External"/>`).join('')}</Relationships>`]) }] : []),
    ]),
    { name: 'xl/styles.xml', parts: lazy(() => [styles.xml()]) },
    { name: 'xl/sharedStrings.xml', parts: lazy(() => strings.xml()) },
  ];
  const blob = await zip(files, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  if (cut > 0) notes.push(`${cut === 1 ? 'One cell was' : `${cut.toLocaleString('en-US')} cells were`} longer than the 32,767 characters Excel allows, so the end was cut off.`);
  if (plainLinks > 0) notes.push(`Excel allows 65,530 links on a sheet, so ${plainLinks.toLocaleString('en-US')} are plain text.`);
  return { blob, notes };
}

