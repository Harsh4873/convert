import type { AppContext } from '../context';
import type { NewStep } from '../lib/checks';
import { isNumeric } from '../lib/kinds';
import { usualTotal } from '../lib/sheets';
import type { StepType } from '../types';

/** What most cells of a column are split by. */
function usualMark(values: readonly string[]): string {
  const filled = values.filter((value) => value.trim()).slice(0, 500);
  let best = ',';
  let most = 0;
  for (const mark of [';', '|', ',', ' / ', '/', ' - ', '\n', ':', ' ', '-', '_']) {
    const has = filled.filter((value) => value.trim().includes(mark)).length;
    if (has > most * 1.2) { best = mark; most = has; }
  }
  return best;
}

interface Named { key: string; name: string }
/** The first column that another table has too. */
export const sharedColumn = (mine: readonly Named[], theirs: readonly Named[]) => {
  const names = new Set(theirs.map((column) => column.name.trim().toLowerCase()));
  return mine.find((column) => names.has(column.name.trim().toLowerCase()))?.key;
};

/** A new step, filled in as far as the table allows. */
export function startStep(type: StepType, { work, file, done, doneOf }: Pick<AppContext, 'work' | 'file' | 'done' | 'doneOf'>, chosen: string | null = null): NewStep {
  const { view } = done;
  const columns = view.columns.filter((column) => !column.hidden);
  const { rows } = view.table;
  const isText = (key: string | undefined) => { const column = columns.find((item) => item.key === key); return column ? !isNumeric(column.format.kind) : false; };
  const firstText = columns.find((column) => isText(column.key))?.key ?? columns[0]?.key ?? '';
  const isNumber = columns.filter((column) => column.format.kind === 'number' || column.format.kind === 'money');
  // Amounts come before numbers that only name things, such as an order number.
  const isAmount = isNumber.filter((column) => usualTotal({ name: column.name, format: column.format }) === 'sum');
  const numbers = [...isAmount, ...isNumber.filter((column) => !isAmount.includes(column))].map((column) => column.key);
  const key = chosen ?? '';
  switch (type) {
    case 'replace': return { type, columns: chosen ? [chosen] : null, find: '', put: '', how: 'part', caps: false };
    case 'rows': return { type, keep: true, column: chosen ?? firstText, test: 'has', value: '' };
    case 'repeats': return { type, columns: chosen ? [chosen] : null, last: false };
    case 'split': {
      const column = key || (columns.find((item) => isText(item.key) && rows.some((row) => /[;|,/]/.test(row[item.at])))?.key ?? firstText);
      const at = columns.find((item) => item.key === column)?.at ?? 0;
      return { type, column, by: usualMark(rows.slice(0, 2000).map((row) => row[at] ?? '')), into: 'columns', most: 0, keep: false };
    }
    case 'join': return { type, columns: chosen ? [chosen] : [], by: ' ', name: '', keep: false };
    case 'part': return { type, column: key || firstText, take: 'before', a: '', b: '', name: '' };
    case 'fill': return { type, columns: chosen ? [chosen] : columns.filter((column) => column.found.filled < rows.length).slice(0, 1).map((column) => column.key), how: 'above', value: '' };
    case 'change': return { type, columns: chosen ? [chosen] : null, to: 'tidy' };
    case 'sort': return { type, by: [{ column: key || (columns[0]?.key ?? ''), down: false }] };
    case 'math': {
      const a = numbers.includes(key) ? key : numbers[0] ?? '';
      return { type, a, op: '*', b: numbers.find((item) => item !== a) ?? '', value: '', name: '' };
    }
    case 'match': {
      const others = work.files.filter((item) => item.id !== file.id);
      const only = others.length === 1 ? others[0] : undefined;
      return { type, file: only?.id ?? '', mine: key || ((only && sharedColumn(columns, doneOf(only).view.columns)) ?? columns[0]?.key ?? ''), theirs: '', bring: [], only: false };
    }
    case 'group': {
      const by = key || firstText;
      return { type, by: [by], totals: numbers.filter((item) => item !== by).slice(0, 1).map((column) => ({ column, how: 'sum' as const })) };
    }
    case 'stack': return { type, columns: [], name: '', value: '' };
    case 'turn': return { type };
    case 'number': return { type, name: '' };
    case 'edit': return { type, cells: {} };
    default: return { type: 'remove', rows: [] };
  }
}
