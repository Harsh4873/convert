import type { FileItem, Output, Work } from '../types';

export const START_OUTPUT: Output = { type: 'xlsx', which: 'each', color: 'green', freeze: true, filter: true, stripes: false, totals: false, about: false, plain: false, sqlSchema: false, sqlTable: '', splitBy: '' };

export interface DeskState {
  work: Work;
  /** The file being looked at. */
  current: string | null;
  /** What Undo and Redo would change, or null when there is nothing. */
  undo: string | null;
  redo: string | null;
}

interface Moment { work: Work; current: string | null; label: string }

const MOST = 100;

/** Everything open, and every change made to it. */
export function createDesk(start: Partial<Work> & { current?: string | null } = {}) {
  const listeners = new Set<() => void>();
  let past: Moment[] = [];
  let future: Moment[] = [];
  let joined: string | null = null;
  const files = start.files ?? [];
  let state: DeskState = {
    work: { files, output: { ...START_OUTPUT, ...start.output } },
    current: files.some((file) => file.id === start.current) ? start.current! : files[0]?.id ?? null, undo: null, redo: null,
  };

  function publish(work: Work, current: string | null) {
    const open = work.files.some((file) => file.id === current) ? current : work.files[0]?.id ?? null;
    state = { work, current: open, undo: past[past.length - 1]?.label ?? null, redo: future[future.length - 1]?.label ?? null };
    listeners.forEach((listener) => listener());
  }

  /** Change something. Changes with the same `join` in a row, such as letters typed into a field, undo as one. */
  function change(label: string, make: (work: Work) => Work, { join = null, current = state.current }: { join?: string | null; current?: string | null } = {}) {
    const next = make(state.work);
    if (next === state.work) return;
    if (join === null || join !== joined) past = [...past.slice(1 - MOST), { work: state.work, current: state.current, label }];
    joined = join;
    future = [];
    publish(next, current);
  }

  function step(from: Moment[], to: 'past' | 'future') {
    const moment = from.pop();
    if (!moment) return;
    const now: Moment = { work: state.work, current: state.current, label: moment.label };
    if (to === 'future') { future = [...future, now]; past = [...from]; } else { past = [...past, now]; future = [...from]; }
    joined = null;
    publish({ ...moment.work, output: state.work.output }, moment.current);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getState: () => state,
    change,
    changeFile(label: string, id: string, make: (file: FileItem) => FileItem, join: string | null = null) {
      change(label, (work) => {
        const files = work.files.map((file) => (file.id === id ? make(file) : file));
        return files.some((file, index) => file !== work.files[index]) ? { ...work, files } : work;
      }, { join: join && `${id} ${join}` });
    },
    /** How the download looks isn't part of the work, so Undo leaves it alone. */
    setOutput(output: Partial<Output>) {
      publish({ ...state.work, output: { ...state.work.output, ...output } }, state.current);
    },
    show(id: string) {
      joined = null;
      publish(state.work, id);
    },
    undo: () => step(past, 'future'),
    redo: () => step(future, 'past'),
    /** Close everything and forget the changes too. */
    clear() {
      past = [];
      future = [];
      joined = null;
      publish({ ...state.work, files: [] }, null);
    },
    /** Put back what was open last time. */
    restore(work: Partial<Work>, current: string | null) {
      publish({ files: work.files ?? [], output: { ...state.work.output, ...work.output } }, current);
    },
  };
}

export type Desk = ReturnType<typeof createDesk>;
