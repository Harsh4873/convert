import { newId } from './data/open';
import type { Done } from './lib/engine';
import type { FileItem, RowId, Step } from './types';

/** The last step, when it is one that new typing or removing can join. */
const lastOf = <T extends Step['type']>(file: FileItem, type: T) => {
  const last = file.steps[file.steps.length - 1];
  return last?.type === type && last.on ? last as Extract<Step, { type: T }> : null;
};

/** Type over cells. Typing the old value back leaves nothing to remember. */
export function withCells(file: FileItem, done: Done, cells: Readonly<Record<string, string>>): FileItem {
  const last = lastOf(file, 'edit');
  const rest = last ? file.steps.slice(0, -1) : file.steps;
  const base = (last && done.before[file.steps.length - 1]) || done.view.table;
  const rows = new Map(base.ids.map((id, index) => [String(id), index]));
  const places = new Map(base.columns.map((column, index) => [column.key, index]));
  const all = { ...last?.cells, ...cells };
  const kept = Object.fromEntries(Object.entries(all).filter(([key, value]) => {
    const bar = key.indexOf('|');
    const row = rows.get(key.slice(0, bar));
    const at = places.get(key.slice(bar + 1));
    return row === undefined || at === undefined || base.rows[row][at] !== value;
  }));
  if (Object.keys(kept).length === 0) return last ? { ...file, steps: rest } : file;
  return { ...file, steps: [...rest, { id: last?.id ?? newId('s'), on: true, type: 'edit', cells: kept }] };
}

/** Put a cell back to what it was before anyone typed over it. */
export function withoutCell(file: FileItem, key: string): FileItem {
  return {
    ...file, steps: file.steps.flatMap((step): Step[] => {
      if (step.type !== 'edit' || !(key in step.cells)) return [step];
      const cells = Object.fromEntries(Object.entries(step.cells).filter(([other]) => other !== key));
      return Object.keys(cells).length > 0 ? [{ ...step, cells }] : [];
    }),
  };
}

export function withoutRows(file: FileItem, rows: readonly RowId[]): FileItem {
  const last = lastOf(file, 'remove');
  const rest = last ? file.steps.slice(0, -1) : file.steps;
  return { ...file, steps: [...rest, { id: last?.id ?? newId('s'), on: true, type: 'remove', rows: [...new Set([...(last?.rows ?? []), ...rows])] }] };
}

/** Every cell someone typed over, as `row|column`. */
export function typedCells(steps: readonly Step[]): Set<string> {
  const out = new Set<string>();
  for (const step of steps) if (step.type === 'edit' && step.on) for (const key of Object.keys(step.cells)) out.add(key);
  return out;
}
