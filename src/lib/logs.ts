import type { Records } from './json';

const STAMP = '\\d{4}[-/]\\d{2}[-/]\\d{2}[T ]\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?(?:\\s?(?:Z|UTC|[+-]\\d{2}:?\\d{2}))?';
const LEVEL = 'TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERR(?:OR)?|CRIT(?:ICAL)?|FATAL|SEVERE';

interface Shape { names: string[]; match: RegExp }
const SHAPES: Shape[] = [
  { names: ['Time', 'Level', 'Source', 'Message'], match: new RegExp(`^\\[?(${STAMP})\\]?[\\s,|-]*\\[?(${LEVEL})\\]?:?\\s+(?:[-|]\\s*)?\\[?([\\w.$/]+)\\]?\\s*(?:[-|]|:)\\s+(.*)$`, 'i') },
  { names: ['Time', 'Source', 'Level', 'Message'], match: new RegExp(`^\\[?(${STAMP})\\]?\\s*[-|]\\s*([\\w.$/]+)\\s*[-|]\\s*(${LEVEL})\\s*[-|:]\\s*(.*)$`, 'i') },
  { names: ['Time', 'Level', 'Message'], match: new RegExp(`^\\[?(${STAMP})\\]?[\\s,|-]*\\[?(${LEVEL})\\]?\\s*[-|:]?\\s*(.*)$`, 'i') },
  { names: ['Level', 'Time', 'Message'], match: new RegExp(`^\\[?(${LEVEL})\\]?\\s*[-|:]?\\s*\\[?(${STAMP})\\]?\\s*[-|:]?\\s*(.*)$`, 'i') },
  { names: ['Address', 'User', 'Time', 'Method', 'Path', 'Status', 'Size', 'Came from', 'Browser'], match: /^(\S+) \S+ (\S+) \[([^\]]+)\] "([A-Z]+) (.*?)(?: HTTP\/[\d.]+)?" (\d{3}) (\d+|-)(?: "([^"]*)" "([^"]*)")?.*$/ },
  { names: ['Time', 'Computer', 'Program', 'Process', 'Message'], match: /^([A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2}) (\S+) ([^\s:[]+)(?:\[(\d+)\])?: (.*)$/ },
  { names: ['Time', 'Message'], match: new RegExp(`^\\[?(${STAMP})\\]?\\s*[-|:]?\\s+(.*)$`) },
];

const PAIR = /([A-Za-z_][\w.-]*)=(?:"((?:\\.|[^"\\])*)"|(\S*))/g;
/** Lines made of name=value, such as level=info msg="started" port=80. */
function pairsIn(line: string): Map<string, string> | null {
  const cells = new Map<string, string>();
  let covered = 0;
  for (const match of line.matchAll(PAIR)) {
    cells.set(match[1], match[2]?.replace(/\\"/g, '"') ?? match[3]);
    covered += match[0].length + 1;
  }
  return cells.size >= 2 && covered >= line.trim().length * 0.7 ? cells : null;
}

const enough = (count: number, total: number) => total >= 2 && count >= total * 0.6;

/** The kind of log a sample of lines comes from, or null. */
export function findLog(lines: readonly string[]): Shape | 'pairs' | null {
  const starts = lines.filter((line) => line.trim() && !/^\s/.test(line));
  if (enough(starts.filter((line) => pairsIn(line)).length, starts.length)) return 'pairs';
  return SHAPES.find((shape) => enough(starts.filter((line) => shape.match.test(line)).length, starts.length)) ?? null;
}

export interface LogRead extends Records { lines: number[]; unread: number[] }

/** Lines that don't start a new entry, such as the rest of an error, belong to the one above. */
function follow(lines: readonly string[], names: string[], cut: (line: string) => string[] | null): LogRead {
  const rows: string[][] = [];
  const at: number[] = [];
  const unread: number[] = [];
  lines.forEach((line, index) => {
    const cells = cut(line);
    if (cells) { rows.push(cells); at.push(index + 1); return; }
    if (!line.trim()) return;
    const last = rows[rows.length - 1];
    if (last) last[last.length - 1] += `\n${line.trimEnd()}`;
    else unread.push(index + 1);
  });
  return { names, rows, lines: at, unread };
}

export function readLog(lines: readonly string[]): LogRead | null {
  const shape = findLog(lines.slice(0, 400));
  if (!shape) return null;
  if (shape === 'pairs') {
    const names: string[] = [];
    const rows: Array<Map<string, string>> = [];
    const at: number[] = [];
    const unread: number[] = [];
    lines.forEach((line, index) => {
      const cells = pairsIn(line);
      if (!cells) { if (line.trim()) unread.push(index + 1); return; }
      for (const name of cells.keys()) if (!names.includes(name)) names.push(name);
      rows.push(cells);
      at.push(index + 1);
    });
    return { names, rows: rows.map((cells) => names.map((name) => cells.get(name) ?? '')), lines: at, unread };
  }
  const read = follow(lines, shape.names, (line) => shape.match.exec(line)?.slice(1).map((cell) => cell ?? '') ?? null);
  // Leave out parts no line has, such as the browser in a short access log.
  const used = read.names.map((_, index) => read.rows.some((row) => row[index] && row[index] !== '-'));
  return { ...read, names: read.names.filter((_, index) => used[index]), rows: read.rows.map((row) => row.filter((_, index) => used[index])) };
}

/** Turn {Time} [{Level}] {Message} into something that can cut a line into those parts. */
export function patternParts(pattern: string): { names: string[]; match: RegExp } | null {
  const pieces = pattern.split(/\{([^{}]*)\}/);
  if (pieces.length < 3) return null;
  const names: string[] = [];
  let source = '^\\s*';
  pieces.forEach((piece, index) => {
    if (index % 2 === 0) {
      source += piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      return;
    }
    names.push(piece.trim() || `Part ${names.length + 1}`);
    source += index === pieces.length - 2 && !pieces[index + 1].trim() ? '(.*)' : '(.*?)';
  });
  return { names, match: new RegExp(`${source}\\s*$`) };
}

export function readPattern(lines: readonly string[], pattern: string): LogRead | null {
  const parts = patternParts(pattern);
  if (!parts) return null;
  const rows: string[][] = [];
  const at: number[] = [];
  const unread: number[] = [];
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const cells = parts.match.exec(line);
    if (cells) { rows.push(cells.slice(1)); at.push(index + 1); } else unread.push(index + 1);
  });
  return { names: parts.names, rows, lines: at, unread };
}
