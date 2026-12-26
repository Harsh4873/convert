import { createContext, useContext } from 'react';
import type { NewStep } from './lib/checks';
import type { Done } from './lib/engine';
import type { FileItem, Output, RowId, Work } from './types';

export type Panel = 'table' | 'reading' | 'columns' | 'clean' | 'download';
export type Go = (panel: Panel, item?: string | null, focus?: boolean) => void;

export interface AppContext {
  work: Work;
  file: FileItem;
  done: Done;
  doneOf: (file: FileItem) => Done;
  /** The column or step open in the panel. */
  item: string | null;
  go: Go;
  changeFile: (label: string, make: (file: FileItem) => FileItem, join?: string) => void;
  changeOne: (id: string, label: string, make: (file: FileItem) => FileItem, join?: string) => void;
  /** Change every other open file, as one step for undo. */
  changeOthers: (label: string, make: (file: FileItem) => FileItem) => void;
  /** Move an open file along the row, which is also the order of the sheets. */
  moveFile: (id: string, by: number) => void;
  setOutput: (output: Partial<Output>) => void;
  /** Add a clean-up step at the end, and open it when it needs filling in. */
  addStep: (step: NewStep, open?: boolean) => void;
  /** Show only some rows. The step is what would keep just these. */
  showRows: (rows: readonly RowId[], text: string, step?: NewStep) => void;
  showLine: (line: number) => void;
  toast: (text: string, undo?: () => void) => void;
}

const Context = createContext<AppContext | null>(null);
export const AppProvider = Context.Provider;

export function useApp(): AppContext {
  const app = useContext(Context);
  if (!app) throw new Error('This needs an open file.');
  return app;
}
