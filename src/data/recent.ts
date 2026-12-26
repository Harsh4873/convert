import type { OutputType } from '../types';
import { TYPES } from '../lib/output';
import { compact, isRecord } from './setups';

const KEY = 'harsh-convert-history-v1';
const MOST = 30;
/** Every app here shares one small store, so a long setup isn't kept. */
const LONGEST = 6000;

/** One download. Nothing that was in the file is kept, only how it was handled. */
export interface Recent {
  id: string;
  timestamp: number;
  filename: string;
  format: string;
  sheetCount: number;
  rowCount: number;
  colCount: number;
  /** The columns of the file it came from, and what was done to it. */
  names?: string[];
  setup?: Record<string, unknown>;
}

const count = (value: unknown) => (typeof value === 'number' && value >= 0 ? value : 0);

export function readRecent(storage: Pick<Storage, 'getItem'> | null): Recent[] {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.flatMap((item): Recent[] => {
      if (!isRecord(item) || typeof item.filename !== 'string') return [];
      const timestamp = typeof item.timestamp === 'number' ? item.timestamp : Date.parse(String(item.timestamp));
      if (!Number.isFinite(timestamp)) return [];
      return [{
        id: String(item.id), timestamp, filename: item.filename, format: String(item.format ?? ''), sheetCount: count(item.sheetCount), rowCount: count(item.rowCount), colCount: count(item.colCount),
        ...(Array.isArray(item.names) ? { names: item.names.map(String) } : {}), ...(isRecord(item.setup) ? { setup: item.setup } : {}),
      }];
    }).sort((a, b) => b.timestamp - a.timestamp).slice(0, MOST);
  } catch {
    return [];
  }
}

export function saveRecent(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, list: readonly Recent[]) {
  try {
    if (list.length === 0) storage?.removeItem(KEY);
    else storage?.setItem(KEY, JSON.stringify(list));
  } catch {
    // A list of past downloads isn't worth a warning.
  }
}

export function addRecent(list: readonly Recent[], item: Recent): Recent[] {
  const setup = item.setup && JSON.stringify(item.setup).length <= LONGEST ? compact(item.setup) : undefined;
  return [{ ...item, setup, names: setup ? item.names : undefined }, ...list].slice(0, MOST);
}

export const formatName = (format: string) => TYPES[format as OutputType]?.name ?? format.toUpperCase();
