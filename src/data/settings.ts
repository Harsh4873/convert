import type { Output } from '../types';
import { START_OUTPUT } from './desk';

const KEY = 'harsh-convert-settings-v1';

export interface Settings {
  /** Open files are still there on the next visit. */
  keep: boolean;
  output: Output;
}

const oneOf = <T extends string>(value: unknown, options: readonly T[], usual: T): T => (options.includes(value as T) ? value as T : usual);
const yes = (value: unknown, usual: boolean) => (typeof value === 'boolean' ? value : usual);

export function readOutput(value: unknown): Output {
  const saved = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof Output, unknown>>;
  return {
    type: oneOf(saved.type, ['xlsx', 'csv', 'tsv', 'json', 'sql', 'md', 'tex', 'html'], START_OUTPUT.type),
    which: oneOf(saved.which, ['each', 'stacked', 'one', 'zip'], START_OUTPUT.which),
    color: oneOf(saved.color, ['green', 'blue', 'gray', 'none'], START_OUTPUT.color),
    freeze: yes(saved.freeze, START_OUTPUT.freeze), filter: yes(saved.filter, START_OUTPUT.filter), stripes: yes(saved.stripes, START_OUTPUT.stripes),
    totals: yes(saved.totals, START_OUTPUT.totals), about: yes(saved.about, START_OUTPUT.about), plain: yes(saved.plain, START_OUTPUT.plain),
    sqlSchema: yes(saved.sqlSchema, false),
    sqlTable: typeof saved.sqlTable === 'string' ? saved.sqlTable.slice(0, 80) : '',
    splitBy: typeof saved.splitBy === 'string' ? saved.splitBy.slice(0, 80) : '',
  };
}

export function readSettings(storage: Pick<Storage, 'getItem'> | null): Settings {
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null') as { keep?: unknown; output?: unknown } | null;
    return { keep: yes(saved?.keep, true), output: readOutput(saved?.output) };
  } catch {
    return { keep: true, output: START_OUTPUT };
  }
}

export function saveSettings(storage: Pick<Storage, 'setItem'> | null, settings: Settings) {
  try {
    storage?.setItem(KEY, JSON.stringify(settings));
  } catch {
    // The choice still holds for this visit.
  }
}
