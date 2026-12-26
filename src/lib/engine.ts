import type { ColumnSetup, FileItem, Reading, Step, Table } from '../types';
import { viewOf, type View } from './columns';
import { habitsOf, type Habits } from './kinds';
import { read, readCells, type ReadResult } from './read';
import { runStep, type StepResult } from './steps';

export interface Done {
  read: ReadResult;
  /** One for each step, in order. A step that is switched off has null. */
  steps: Array<StepResult | null>;
  /** The table each step started from, for its choices of columns. */
  before: Table[];
  view: View;
}

interface ReadMemo { text?: string; cells?: string[][]; reading: Reading; result: ReadResult; habits: Habits }
interface StepMemo { from: Table; step: Step; other: Table | null; habits: Habits; names: string; result: StepResult; next: Table }

/** Give columns the names someone chose, so later steps use them too. */
function rename(table: Table, names: ReadonlyMap<string, string>): Table {
  if (!table.columns.some((column) => names.has(column.key) && names.get(column.key) !== column.name)) return table;
  return { ...table, columns: table.columns.map((column) => { const name = names.get(column.key); return name && name !== column.name ? { key: column.key, name, was: column.was ?? column.name } : column; }) };
}

const namesIn = (columns: readonly ColumnSetup[]) => columns.flatMap((column): Array<[string, string]> => (column.name?.trim() ? [[column.key, column.name.trim()]] : []));

/** Reads files and runs their steps, doing again only what has changed. */
export class Engine {
  private reads = new Map<string, ReadMemo>();
  private steps = new Map<string, StepMemo[]>();
  private starts = new Map<string, { from: Table; names: string; table: Table }>();
  private views = new Map<string, { table: Table; columns: FileItem['columns']; order: string[]; habits: Habits; view: View }>();

  private read(file: FileItem): ReadMemo {
    const known = this.reads.get(file.id);
    if (known && known.text === file.text && known.cells === file.cells && known.reading === file.reading) return known;
    const result = file.cells ? readCells(file.cells, file.reading) : read(file.text ?? '', file.reading);
    const memo = { text: file.text, cells: file.cells, reading: file.reading, result, habits: habitsOf(result.table.rows, file.reading) };
    this.reads.set(file.id, memo);
    return memo;
  }

  done(file: FileItem, files: readonly FileItem[], from: readonly string[] = []): Done {
    const { result, habits } = this.read(file);
    const memos = this.steps.get(file.id) ?? [];
    const used: StepMemo[] = [];
    const steps: Done['steps'] = [];
    const before: Table[] = [];
    const chosen = namesIn(file.columns);
    const names = JSON.stringify(chosen);
    const map = new Map(chosen);
    const start = this.starts.get(file.id);
    let table = start && start.from === result.table && start.names === names ? start.table : rename(result.table, map);
    this.starts.set(file.id, { from: result.table, names, table });
    for (const step of file.steps) {
      before.push(table);
      if (!step.on) { steps.push(null); continue; }
      let other: { name: string; table: Table } | string | null = null;
      if (step.type === 'match' && step.file) {
        const target = files.find((item) => item.id === step.file);
        if (!target) other = 'The file it looks in isn’t open any more.';
        else if (target.id === file.id || from.includes(target.id)) other = 'These files look each other up, so this step was skipped.';
        else {
          const { view } = this.done(target, files, [...from, file.id]);
          other = { name: target.name, table: view.table };
        }
      }
      const otherTable = other && typeof other !== 'string' ? other.table : null;
      const known = memos.find((memo) => memo.step === step);
      let memo = known && known.from === table && known.other === otherTable && known.habits === habits && known.names === names && typeof other !== 'string' ? known : null;
      if (!memo) {
        const made = runStep(table, step, { habits, other: () => other ?? 'Choose the file to look in.' });
        memo = { from: table, step, other: otherTable, habits, names, result: made, next: rename(made.table, map) };
      }
      used.push(memo);
      steps.push(memo.result);
      table = memo.next;
    }
    // Looking something up from another file mustn't throw away this file's own results.
    if (from.length === 0 || memos.length === 0) this.steps.set(file.id, used);
    return { read: result, steps, before, view: this.view(file, table, habits, result.mixed) };
  }

  private view(file: FileItem, table: Table, habits: Habits, mixed: string | null): View {
    const known = this.views.get(file.id);
    if (known && known.table === table && known.columns === file.columns && known.order === file.order && known.habits === habits) return known.view;
    const view = viewOf(table, file, habits, mixed);
    this.views.set(file.id, { table, columns: file.columns, order: file.order, habits, view });
    return view;
  }

  /** Let go of files that are no longer open. */
  keep(ids: readonly string[]) {
    for (const map of [this.reads, this.steps, this.starts, this.views]) for (const id of [...map.keys()]) if (!ids.includes(id)) map.delete(id);
  }
}
