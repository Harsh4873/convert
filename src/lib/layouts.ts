import type { Line } from './cells';

/* Tables drawn with lines */

const UPRIGHT = /[│┃║┆┇┊┋╎╏▏▕]/g;
const RULE = /^[\s|+:\-=_~·.─━═┄┅┈┉╌╍┼╋╪╬╫┌┏┐┓└┗┘┛├┣┝┤┫┥┬┳┯┴┻┷┴╞╡╤╧╒╕╘╛╔╗╚╝╠╣╦╩╟╢╥╨╓╖╙╜╭╮╰╯╾╼┠┨┰┸┿╂┡┩╇]+$/;

/** A line drawn between rows, such as |---|---| or +-----+. */
export const isRule = (line: string, underNames = false) => RULE.test(line) && (underNames ? /[-=─━═]/ : /[-=─━═_~]{2}|[┼╋╪╬├┌└╞╭╰┏┗┡╔╚╠]/).test(line) && !/^\s*[.·]+\s*$/.test(line);

const straight = (line: string) => line.replace(UPRIGHT, '|');
const hasPipe = (line: string) => straight(line).replace(/\\\|/g, '').includes('|');

export function cutRuled(line: string): string[] {
  const text = straight(line).trim();
  const cells = text.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
  if (text.startsWith('|')) cells.shift();
  if (text.endsWith('|') && !text.endsWith('\\|') && cells.length > 0) cells.pop();
  return cells;
}

export interface Block { rows: Line[]; rules: number[]; from: number; to: number; names: boolean }

/** Every table drawn with lines in a text. Paragraphs around them are not part of any. */
export function ruledBlocks(lines: readonly string[]): Block[] {
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    if (!hasPipe(lines[index]) && !(isRule(lines[index]) && index + 1 < lines.length && hasPipe(lines[index + 1]))) { index += 1; continue; }
    const from = index;
    while (index < lines.length && (hasPipe(lines[index]) || isRule(lines[index]))) index += 1;
    const block = readBlock(lines, from, index);
    if (block) blocks.push(block);
  }
  return blocks;
}

function readBlock(lines: readonly string[], from: number, to: number): Block | null {
  const rules: number[] = [];
  const groups: Line[][] = [[]];
  let seen = 0;
  for (let index = from; index < to; index += 1) {
    if (isRule(lines[index], seen === 1 && rules.length <= 1)) {
      rules.push(index + 1);
      if (groups[groups.length - 1].length > 0) groups.push([]);
      continue;
    }
    seen += 1;
    groups[groups.length - 1].push({ cells: cutRuled(lines[index]), line: index + 1 });
  }
  const filled = groups.filter((group) => group.length > 0);
  if (filled.length === 0 || rules.length === 0) return null;
  // With a line under every row, a row can run over several lines of text.
  const everyRow = filled.length >= 3 && filled.some((group) => group.length > 1);
  const rows = everyRow
    ? filled.map((group) => ({ line: group[0].line, cells: group[0].cells.map((_, column) => group.map((line) => line.cells[column] ?? '').filter(Boolean).join(' ')) }))
    : filled.flat();
  if (rows.every((row) => row.cells.length < 2) && rows.length < 2) return null;
  return { rows, rules, from: from + 1, to, names: filled.length > 1 };
}

/* Columns lined up with spaces */

const openTabs = (line: string) => {
  if (!line.includes('\t')) return line;
  let out = '';
  for (const letter of line) out += letter === '\t' ? ' '.repeat(8 - (out.length % 8)) : letter;
  return out;
};

const DASHES = /^\s*[-=]{2,}(?:\s+[-=]{2,})+\s*$/;

/** Where each column starts, found from the gaps that run down the whole text. */
export function findEdges(lines: readonly string[], names: boolean): number[] | null {
  const open = lines.map(openTabs);
  const drawn = open.findIndex((line, index) => index < 6 && DASHES.test(line));
  if (drawn >= 0) return [...open[drawn].matchAll(/[-=]+/g)].map((match) => match.index);

  const sample = open.filter((line) => line.trim()).slice(0, 2000);
  if (sample.length < 2) return null;
  const width = sample.reduce((most, line) => Math.max(most, line.length), 0);
  const used = new Uint8Array(width + 1);
  for (const line of sample) for (let index = 0; index < line.length; index += 1) if (line.charCodeAt(index) !== 32) used[index] = 1;
  const parts: Array<[number, number]> = [];
  for (let index = 0; index < width; index += 1) {
    if (!used[index]) continue;
    const from = index;
    while (index < width && used[index]) index += 1;
    parts.push([from, index]);
  }
  // A gap between two words that happen to line up isn't a column unless it has a name above it.
  const head = sample[0];
  const kept = names ? parts.filter(([from, to], index) => index === 0 || head.slice(from, to).trim()) : parts;
  return kept.length > 1 ? kept.map(([from]) => from) : null;
}

/** Cut a line at the edges. A word that runs past its column stays whole. */
export function cutAligned(raw: string, edges: readonly number[]): string[] {
  const line = openTabs(raw);
  const cells: string[] = [];
  let from = 0;
  for (let column = 0; column < edges.length; column += 1) {
    let to = column + 1 < edges.length ? edges[column + 1] : line.length;
    if (to < line.length && line[to] !== ' ' && line[to - 1] !== ' ' && line[to - 1] !== undefined) {
      const back = line.lastIndexOf(' ', to - 1) + 1;
      const ahead = line.indexOf(' ', to);
      // Text runs over to the right, numbers to the left.
      to = back > edges[column] && back > from ? back : ahead < 0 ? line.length : ahead;
    }
    cells.push(line.slice(from, Math.max(from, to)).trim());
    from = Math.max(from, to);
  }
  return cells;
}

export const isDashes = (line: string) => DASHES.test(line);

/* Name: value */

const PAIR = /^\s*([^\s:=#][^:=]{0,80}?)\s*(?::(?=\s|$)|=)\s*(.*)$/;
const SECTION = /^\s*\[([^\][]+)\]\s*$/;
const BREAK = /^\s*(?:[-=*_]{3,}|\*{2,}.*\*{2,})\s*$/;

/** How much of a text is made of names and values. */
export function pairShare(lines: readonly string[]): number {
  const filled = lines.filter((line) => line.trim() && !BREAK.test(line) && !SECTION.test(line) && !/^\s*[#;]/.test(line));
  return filled.length < 2 ? 0 : filled.filter((line) => /[A-Za-z\u00c0-\uffff]/.test(PAIR.exec(line)?.[1] ?? '')).length / filled.length;
}

export interface PairsRead { names: string[]; rows: string[][]; lines: number[]; unread: number[]; single: boolean }

/** One row for each group of names and values, or one row for each name when there is only one group. */
export function readPairs(lines: readonly string[], comment: string): PairsRead {
  interface Group { line: number; cells: Map<string, string> }
  const groups: Group[] = [];
  const unread: number[] = [];
  let group: Group | null = null;
  let section = '';
  let last = '';
  lines.forEach((line, index) => {
    if (!line.trim() || BREAK.test(line)) { group = null; return; }
    const heading = SECTION.exec(line);
    if (heading) { group = null; section = heading[1].trim(); return; }
    if ((comment && line.trimStart().startsWith(comment)) || /^\s*;/.test(line)) { unread.push(index + 1); return; }
    const match = PAIR.exec(line);
    if (!match) {
      if (group && last) group.cells.set(last, [group.cells.get(last), line.trim()].filter(Boolean).join(' '));
      else unread.push(index + 1);
      return;
    }
    const name = match[1].trim();
    if (!group || group.cells.has(name)) {
      group = { line: index + 1, cells: new Map(section ? [['Section', section]] : []) };
      groups.push(group);
    }
    group.cells.set(name, match[2].trim().replace(/^"(.*)"$/, '$1'));
    last = name;
  });
  const names: string[] = [];
  const known = new Set<string>();
  for (const { cells } of groups) for (const name of cells.keys()) if (!known.has(name)) { known.add(name); names.push(name); }
  const shared = names.filter((name) => groups.filter(({ cells }) => cells.has(name)).length > 1).length;
  if (groups.length === 1 || (section && shared <= 1)) {
    // Settings files give every section names of its own, so one row for each name reads better.
    const withSection = groups.some(({ cells }) => cells.has('Section'));
    const rows: string[][] = [];
    const at: number[] = [];
    for (const { line, cells } of groups) {
      let offset = 0;
      for (const [name, value] of cells) {
        if (name === 'Section') continue;
        rows.push(withSection ? [cells.get('Section') ?? '', name, value] : [name, value]);
        at.push(line + offset);
        offset += 1;
      }
    }
    return { names: withSection ? ['Section', 'Name', 'Value'] : ['Name', 'Value'], rows, lines: at, unread, single: true };
  }
  return { names, rows: groups.map(({ cells }) => names.map((name) => cells.get(name) ?? '')), lines: groups.map(({ line }) => line), unread, single: false };
}

/* LaTeX */

const plainLatex = (cell: string) => cell
  .replace(/\\multicolumn\{\d+\}\{[^}]*\}\{([^}]*)\}/g, '$1')
  .replace(/\\(?:textbf|textit|emph|texttt|mathrm|mathbf|text|underline)\{([^{}]*)\}/g, '$1')
  .replace(/\\times\s*10\^\{?([-+]?\d+)\}?/g, 'e$1')
  .replace(/\\(?:toprule|midrule|bottomrule|hline|centering)\b|\\cmidrule(?:\([^)]*\))?\{[^}]*\}/g, '')
  .replace(/\\([&%$#_{}])/g, '$1')
  .replace(/(?<!\\)\$([^$]*)\$/g, '$1')
  .replace(/~/g, ' ')
  .trim();

export const latexShare = (lines: readonly string[]) => {
  const filled = lines.filter((line) => line.trim() && !/^\s*(?:%|\\(?:begin|end|toprule|midrule|bottomrule|hline|caption|label|centering))/.test(line));
  return filled.length === 0 ? 0 : filled.filter((line) => /(?<!\\)&/.test(line) && /\\\\/.test(line)).length / filled.length;
};

export function readLatex(lines: readonly string[]): { rows: Line[]; unread: number[] } {
  const rows: Line[] = [];
  const unread: number[] = [];
  let held = '';
  let from = 0;
  lines.forEach((line, index) => {
    const text = line.replace(/(?<!\\)%.*$/, '');
    if (!text.trim()) return;
    if (/^\s*\\(?:begin|end|caption|label|centering|small|footnotesize)/.test(text)) { unread.push(index + 1); return; }
    if (!held) from = index + 1;
    held += `${held ? ' ' : ''}${text.trim()}`;
    const end = /\\\\(?:\[[^\]]*\])?/.exec(held);
    if (end) {
      const row = held.slice(0, end.index).split(/(?<!\\)&/).map(plainLatex);
      if (row.length > 1 || row[0]) rows.push({ cells: row, line: from });
      held = held.slice(end.index + end[0].length).trim();
      from = index + 1;
    } else if (!text.includes('&') && plainLatex(held) === '') held = '';
  });
  return { rows, unread };
}
