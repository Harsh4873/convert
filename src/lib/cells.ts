export interface Line {
  cells: string[];
  /** Where it starts in the file, counted from 1. */
  line: number;
}

const QUOTE = 34;
const SPACE = 32;
const LF = 10;
const CR = 13;
/** A quoted cell longer than this is a stray quote mark, not a cell. */
const MOST_LINES = 200;

/**
 * Cut separated text into rows of cells. A quoted cell can hold separators, quotes and line breaks.
 * A quote mark anywhere else, or one that is never closed, is just a character.
 */
export function splitCells(text: string, separator: string, quotes = true, limit = Infinity): Line[] {
  const out: Line[] = [];
  const size = text.length;
  const first = separator.charCodeAt(0);
  const long = separator.length > 1;
  // Some programs write \" inside a quoted cell instead of "".
  const slashed = quotes && /\\"[^,;\t|\r\n"]/.test(text) && !/[^\\,;\t|\r\n"]""[^,;\t|\r\n"]/.test(text);
  let line = 1;
  let at = 0;
  let unclosed = false;

  const isBreak = (index: number) => index >= size || text.charCodeAt(index) === LF || text.charCodeAt(index) === CR;
  const isSeparator = (index: number) => text.charCodeAt(index) === first && (!long || text.startsWith(separator, index));

  /** The end of the quoted cell that starts at `from`, or -1 when the quote is only a character. */
  function closing(from: number): number {
    for (let index = from; index < size; index += 1) {
      if (text.charCodeAt(index) !== QUOTE) continue;
      if (slashed && text[index - 1] === '\\' && text[index - 2] !== '\\') continue;
      if (text.charCodeAt(index + 1) === QUOTE) { index += 1; continue; }
      let next = index + 1;
      while (text.charCodeAt(next) === SPACE && !isSeparator(next)) next += 1;
      return isBreak(next) || isSeparator(next) ? index : -1;
    }
    unclosed = true;
    return -1;
  }

  while (at < size && out.length < limit) {
    const cells: string[] = [];
    const start = line;
    for (;;) {
      let quoted = false;
      if (quotes && !unclosed) {
        let open = at;
        while (text.charCodeAt(open) === SPACE && !isSeparator(open)) open += 1;
        if (text.charCodeAt(open) === QUOTE) {
          const end = closing(open + 1);
          const inside = end < 0 ? '' : text.slice(open + 1, end);
          const breaks = inside.includes('\n') || inside.includes('\r') ? inside.split(/\r\n|\r|\n/).length - 1 : 0;
          if (end >= 0 && breaks <= MOST_LINES) {
            cells.push(slashed ? inside.replace(/\\"/g, '"') : inside.replace(/""/g, '"'));
            line += breaks;
            at = end + 1;
            while (!isBreak(at) && !isSeparator(at)) at += 1;
            quoted = true;
          }
        }
      }
      if (!quoted) {
        const from = at;
        while (!isBreak(at) && !isSeparator(at)) at += 1;
        cells.push(text.slice(from, at));
      }
      if (isBreak(at)) break;
      at += separator.length;
    }
    out.push({ cells, line: start });
    if (at < size) at += text.charCodeAt(at) === CR && text.charCodeAt(at + 1) === LF ? 2 : 1;
    line += 1;
  }
  return out;
}

/** Lines of a text, whatever ends them. */
export const linesOf = (text: string): string[] => {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
};

export const isBlankLine = (line: Line) => line.cells.every((cell) => !cell.trim());
