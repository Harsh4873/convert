/** How a text is laid out. */
export type Layout = 'separated' | 'aligned' | 'ruled' | 'pairs' | 'json' | 'log' | 'pattern' | 'html' | 'latex' | 'lines';

/** Choices about how one file is read. Null means Convert works it out. */
export interface Reading {
  layout: Layout | null;
  /** For separated text. One space stands for any run of spaces, two for runs of two or more. */
  separator: string | null;
  /** For lines that follow a pattern, such as {Time} [{Level}] {Message}. */
  pattern: string;
  /** Which table to use when a file holds several. */
  part: string | null;
  names: boolean | null;
  skip: number | null;
  /** Lines starting with this are left out. */
  comment: string;
  quotes: boolean;
  trim: boolean;
  /** NA, null and - count as blank in columns of numbers and dates. */
  blanks: boolean;
  decimal: 'point' | 'comma' | null;
  dates: 'month' | 'day' | null;
  encoding: string | null;
}

export interface Column {
  /** Stays the same when the column is renamed. */
  key: string;
  name: string;
  /** Its own name, once someone has given it another. */
  was?: string;
}

export type RowId = number | string;

export interface Table {
  columns: Column[];
  rows: string[][];
  ids: RowId[];
}

export type Kind = 'text' | 'number' | 'money' | 'percent' | 'date' | 'datetime' | 'time' | 'truth' | 'link' | 'mixed';

/** What a column holds and how it is written in the spreadsheet. */
export interface Format {
  kind: Kind;
  /** Digits after the decimal point, or null to show each number as it is. */
  decimals: number | null;
  thousands: boolean;
  /** Written like 2.1E-06. */
  power: boolean;
  symbol: string;
  symbolAfter: boolean;
  /** Numbers are read with a decimal comma. */
  comma: boolean;
  dayFirst: boolean;
  /** The Excel pattern for dates and times. */
  look: string;
}

/** What someone changed about a column. Anything left out follows the data. */
export interface ColumnSetup {
  key: string;
  name?: string;
  hidden?: boolean;
  kind?: Kind;
  decimals?: number | null;
  thousands?: boolean;
  dayFirst?: boolean;
  look?: string;
  /** What the totals row shows for it. */
  total?: Total | 'none';
}

export type Test = 'is' | 'isnt' | 'has' | 'hasnt' | 'starts' | 'ends' | 'blank' | 'filled' | 'over' | 'under' | 'pattern';
export type Total = 'sum' | 'average' | 'count' | 'least' | 'most' | 'first' | 'list';

interface StepBase { id: string; on: boolean }
export type Step = StepBase & (
  | { type: 'replace'; columns: string[] | null; find: string; put: string; how: 'part' | 'cell' | 'pattern'; caps: boolean }
  | { type: 'rows'; keep: boolean; column: string | null; test: Test; value: string }
  | { type: 'repeats'; columns: string[] | null; last: boolean }
  | { type: 'split'; column: string; by: string; into: 'columns' | 'rows'; most: number; keep: boolean }
  | { type: 'join'; columns: string[]; by: string; name: string; keep: boolean }
  | { type: 'part'; column: string; take: 'before' | 'after' | 'between' | 'first' | 'last' | 'number' | 'pattern'; a: string; b: string; name: string }
  | { type: 'fill'; columns: string[] | null; how: 'above' | 'value'; value: string }
  | { type: 'change'; columns: string[] | null; to: 'tidy' | 'upper' | 'lower' | 'title' | 'sentence' | 'common' }
  | { type: 'sort'; by: Array<{ column: string; down: boolean }> }
  | { type: 'math'; a: string; op: '+' | '-' | '*' | '/'; b: string; value: string; name: string }
  | { type: 'match'; file: string; mine: string; theirs: string; bring: string[]; only: boolean; keepMode?: 'all' | 'matched' | 'unmatched' }
  | { type: 'group'; by: string[]; totals: Array<{ column: string; how: Total }> }
  | { type: 'stack'; columns: string[]; name: string; value: string }
  | { type: 'turn' }
  | { type: 'number'; name: string }
  | { type: 'edit'; cells: Record<string, string> }
  | { type: 'remove'; rows: RowId[] }
);
export type StepType = Step['type'];

/** Everything done to one file, apart from the file itself. */
export interface Setup {
  reading: Reading;
  steps: Step[];
  columns: ColumnSetup[];
  /** Column keys in the chosen order. Empty keeps the order they were read in. */
  order: string[];
}

export interface FileItem extends Setup {
  id: string;
  name: string;
  /** The name of its sheet, when someone chose one. */
  sheet?: string;
  size: number;
  text?: string;
  /** Kept only when the file isn't plain UTF-8, so another encoding can be tried. */
  bytes?: ArrayBuffer;
  /** Cells from an Excel file, which need no reading. */
  cells?: string[][];
}

export type OutputType = 'xlsx' | 'csv' | 'tsv' | 'json' | 'sql' | 'md' | 'tex' | 'html';

/** Everything open right now. Undo steps through these. */
export interface Work {
  files: FileItem[];
  output: Output;
}

/** How the download looks. */
export interface Output {
  type: OutputType;
  which: 'each' | 'stacked' | 'one' | 'zip';
  color: 'green' | 'blue' | 'gray' | 'none';
  freeze: boolean;
  filter: boolean;
  stripes: boolean;
  totals: boolean;
  about: boolean;
  /** For text files: rewrite numbers and dates as 1234.5 and 2026-12-25. */
  plain: boolean;
  /** For SQL downloads: include a CREATE TABLE statement before the INSERT rows. */
  sqlSchema?: boolean;
  /** Optional custom SQL table name. */
  sqlTable?: string;
  /** Optional column name to split downloads into one sheet/file per value. */
  splitBy?: string;
}
