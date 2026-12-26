import type { Column, ColumnSetup, FileItem, Output, Reading, Setup, Step } from '../types';
import { START_READING } from '../lib/read';
import type { Cloud, SyncState } from './cloud';
import { readOutput } from './settings';

export const SETUPS_KEY = 'harsh-convert-presets-v1';
export const CLIENT_KEY = 'harsh-convert-client-id-v1';

type Data = Record<string, unknown>;

/** How every saved setup is stored, here and in the cloud. The newest `updatedAtMs` wins. */
export interface Envelope {
  schemaVersion: 1;
  id: string;
  updatedAtMs: number;
  clientId: string;
  deleted: boolean;
  data?: Data;
}
export type EnvelopeMap = Record<string, Envelope>;

export interface SavedSetup {
  id: string;
  name: string;
  updatedAtMs: number;
  /** The columns of the file it was made with. */
  names: string[];
  output: Output;
  /** Work out the setup for a file with these columns. Setups from the first version kept columns by position. */
  fit: (columns: readonly Column[], files: readonly FileItem[]) => Setup;
}

export const isRecord = (value: unknown): value is Data => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, usual = '') => (typeof value === 'string' ? value : usual);
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
const number = (value: unknown, usual: number) => (typeof value === 'number' && Number.isFinite(value) ? value : usual);

export function readEnvelope(value: unknown, id: string): Envelope | null {
  if (!isRecord(value)) return null;
  const { updatedAtMs, clientId, deleted, data } = value;
  if (value.id !== id || typeof updatedAtMs !== 'number' || !Number.isFinite(updatedAtMs) || typeof deleted !== 'boolean') return null;
  if (!deleted && !isRecord(data)) return null;
  const base = { schemaVersion: 1 as const, id, updatedAtMs: Math.max(0, Math.round(updatedAtMs)), clientId: text(clientId), deleted };
  return deleted ? base : { ...base, data: data as Data };
}

/** The later edit wins. Two edits in the same millisecond are settled the same way on every device. */
export function newer(a: Envelope | undefined, b: Envelope): Envelope {
  if (!a) return b;
  if (a.updatedAtMs !== b.updatedAtMs) return a.updatedAtMs > b.updatedAtMs ? a : b;
  return b.clientId > a.clientId ? b : a;
}

/** Drop keys with nothing in them, which the cloud won't take. */
export function compact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(compact) as T;
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, compact(item)])) as T;
}

/* What a setup holds */

const STEP_TYPES = new Set(['replace', 'rows', 'repeats', 'split', 'join', 'part', 'fill', 'change', 'sort', 'math', 'match', 'group', 'stack', 'turn', 'number']);
const LAYOUTS = new Set(['separated', 'aligned', 'ruled', 'pairs', 'json', 'log', 'pattern', 'html', 'latex', 'lines']);
const BY_NAME = 'name:';

function readReading(value: unknown): Reading {
  if (!isRecord(value)) return START_READING;
  const flag = (item: unknown) => (typeof item === 'boolean' ? item : null);
  return {
    layout: LAYOUTS.has(text(value.layout)) ? value.layout as Reading['layout'] : null,
    separator: typeof value.separator === 'string' && value.separator ? value.separator : null,
    pattern: text(value.pattern, START_READING.pattern), part: typeof value.part === 'string' ? value.part : null, names: flag(value.names),
    skip: typeof value.skip === 'number' && value.skip >= 0 ? Math.floor(value.skip) : null, comment: text(value.comment, START_READING.comment),
    quotes: flag(value.quotes) ?? true, trim: flag(value.trim) ?? true, blanks: flag(value.blanks) ?? true,
    decimal: value.decimal === 'comma' || value.decimal === 'point' ? value.decimal : null, dates: value.dates === 'day' || value.dates === 'month' ? value.dates : null, encoding: null,
  };
}

/** Steps typed by hand on single cells and rows belong to one file, so a saved setup leaves them out. */
const lasting = (steps: readonly Step[]) => steps.filter((step) => step.type !== 'edit' && step.type !== 'remove');

/** What to save from a file's setup. A look-up remembers the other file by its name. */
export function setupData(name: string, file: FileItem, names: readonly string[], output: Output, files: readonly FileItem[]): Data {
  const steps = lasting(file.steps).map((step) => (step.type === 'match' ? { ...step, file: `${BY_NAME}${files.find((item) => item.id === step.file)?.name ?? ''}` } : step));
  return compact({ version: 2, name, names: [...names], reading: { ...file.reading, encoding: null }, steps, columns: file.columns, order: file.order, output }) as unknown as Data;
}

/** Point a setup's columns at the ones this file has, where only their capitals or spaces may differ. */
function fitColumns(setup: Setup, columns: readonly Column[], files: readonly FileItem[]): Setup {
  const loose = new Map(columns.map((column) => [column.key.trim().toLowerCase(), column.key]));
  const here = new Set(columns.map((column) => column.key));
  const key = (name: string) => (here.has(name) ? name : loose.get(name.trim().toLowerCase()) ?? name);
  return {
    reading: setup.reading, order: setup.order.map(key), columns: setup.columns.map((column) => ({ ...column, key: key(column.key) })),
    steps: setup.steps.map((step) => (step.type === 'match' && step.file.startsWith(BY_NAME) ? { ...step, file: files.find((file) => file.name === step.file.slice(BY_NAME.length))?.id ?? '' } : step)),
  };
}

/* The first version of the app */

const OLD_LAYOUTS: Record<string, Pick<Reading, 'layout' | 'separator'>> = {
  tsv: { layout: 'separated', separator: '\t' }, csv: { layout: 'separated', separator: ',' }, semicolon: { layout: 'separated', separator: ';' }, whitespace: { layout: 'separated', separator: ' ' },
  pipe: { layout: 'ruled', separator: null }, keyvalue: { layout: 'pairs', separator: null }, jsonl: { layout: 'json', separator: null }, lines: { layout: 'lines', separator: null },
};

function oldReading(options: Data): Reading {
  const skip = number(options.skipLeadingLines, 0);
  return {
    ...START_READING, ...OLD_LAYOUTS[text(options.format)], names: options.hasHeader === false ? false : null, skip: skip > 0 ? Math.floor(skip) : null,
    comment: options.ignoreComments === false ? '' : text(options.commentPrefix, '#') || '#', trim: options.trimCells !== false,
  };
}

/** Its clean-up rules ran in this order, and named columns by where they stood in the file. */
function oldSteps(rules: Data, columns: readonly Column[]): Step[] {
  const steps: Step[] = [];
  const at = (value: unknown) => columns[number(value, -1)]?.key;
  const base = () => ({ id: `s${steps.length + 1}`, on: true });
  const find = text(rules.findText);
  if (find) {
    const column = at(rules.findCol);
    steps.push({ ...base(), type: 'replace', columns: column === undefined ? null : [column], find, put: text(rules.replaceText), how: rules.findUseRegex === true ? 'pattern' : 'part', caps: true });
  }
  for (const [keep, pattern, regex] of [[false, rules.dropPattern, rules.dropUseRegex], [true, rules.keepPattern, rules.keepUseRegex]] as const) {
    const value = text(pattern).trim();
    if (value) steps.push({ ...base(), type: 'rows', keep, column: null, test: regex === true ? 'pattern' : 'has', value });
  }
  if (rules.dedupeMode === 'all' || rules.dedupeMode === 'column') {
    const column = at(rules.dedupeCol) ?? columns[0]?.key;
    steps.push({ ...base(), type: 'repeats', columns: rules.dedupeMode === 'column' && column !== undefined ? [column] : null, last: false });
  }
  const split = at(rules.splitCol);
  const by = text(rules.splitDelim);
  if (split !== undefined && by) steps.push({ ...base(), type: 'split', column: split, by, into: 'columns', most: 8, keep: rules.splitKeepOriginal !== false });
  const [a, b] = [at(rules.mergeColA), at(rules.mergeColB)];
  if (a !== undefined && b !== undefined) steps.push({ ...base(), type: 'join', columns: [a, b], by: text(rules.mergeSep), name: text(rules.mergeNewName).trim(), keep: true });
  return steps;
}

const OLD_COLORS: Record<string, Output['color']> = { cobalt: 'blue', emerald: 'green', slate: 'gray', minimal: 'none' };

export function readSetup({ id, updatedAtMs, data }: Envelope): SavedSetup | null {
  if (!data) return null;
  const name = text(data.name).trim() || 'Untitled setup';
  if (data.version === 2) {
    const steps = (Array.isArray(data.steps) ? data.steps : []).filter((step): step is Step => isRecord(step) && STEP_TYPES.has(text(step.type)) && typeof step.id === 'string').map((step) => ({ ...step, on: step.on !== false }));
    const columns = (Array.isArray(data.columns) ? data.columns : []).filter((column): column is Data & ColumnSetup => isRecord(column) && typeof column.key === 'string');
    const setup: Setup = { reading: readReading(data.reading), steps, columns, order: texts(data.order) };
    return { id, name, updatedAtMs, names: texts(data.names), output: readOutput(data.output), fit: (here, files) => fitColumns(setup, here, files) };
  }
  if (!isRecord(data.options)) return null;
  const reading = oldReading(data.options);
  const rules = isRecord(data.transforms) ? data.transforms : {};
  const output = readOutput({ freeze: data.freezeHeader, filter: data.autoFilter, stripes: data.zebraStriping, about: data.includeSummary, color: OLD_COLORS[text(data.headerTheme)], which: data.combineIntoOneSheet === true ? 'stacked' : 'each' });
  return { id, name, updatedAtMs, names: [], output, fit: (columns) => ({ reading, steps: oldSteps(rules, columns), columns: [], order: [] }) };
}

/** Setups in a file someone saved from here, or from the first version. */
export function setupsInFile(raw: string): Array<{ id: string; data: Data }> {
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = Array.isArray(saved) ? saved : isRecord(saved) && Array.isArray(saved.presets) ? saved.presets : isRecord(saved) && Array.isArray(saved.setups) ? saved.setups : [];
  return list.flatMap((data: unknown) => {
    if (!isRecord(data) || typeof data.name !== 'string' || (data.version !== 2 && !isRecord(data.options))) return [];
    const { id, ...rest } = data;
    return [{ id: typeof id === 'string' && id.length > 0 && id.length <= 200 && !id.includes('/') ? id : '', data: compact(rest) }];
  });
}

export const setupsFile = (map: EnvelopeMap) => `${JSON.stringify({ app: 'harsh.bet/convert', exportedAt: new Date().toISOString(), setups: Object.values(map).flatMap(({ id, deleted, data }) => (deleted || !data ? [] : [{ ...data, id }])) }, null, 2)}\n`;

/* Saving them */

export type Problem = 'full' | 'blocked';
export interface SetupsState { list: SavedSetup[]; problem: Problem | null; sync: SyncState }
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readClientId(storage: Store | null): string {
  const made = `cli_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  try {
    const saved = storage?.getItem(CLIENT_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,128}$/.test(saved)) return saved;
    storage?.setItem(CLIENT_KEY, made);
  } catch {
    // Without storage this device gets a new id each visit, which is harmless.
  }
  return made;
}

function readMap(raw: string | null): EnvelopeMap {
  const out: EnvelopeMap = {};
  try {
    const saved: unknown = JSON.parse(raw ?? '{}');
    if (isRecord(saved)) for (const [id, value] of Object.entries(saved)) { const envelope = readEnvelope(value, id); if (envelope) out[id] = envelope; }
  } catch {
    // Nothing that can be read was saved.
  }
  return out;
}

export function createSetups(storage: Store | null, clientId = readClientId(storage), now: () => number = Date.now) {
  const listeners = new Set<() => void>();
  let cloud: Cloud | null = null;
  let map: EnvelopeMap = {};
  const read = () => Object.values(map).flatMap((envelope) => { const setup = envelope.deleted ? null : readSetup(envelope); return setup ? [setup] : []; }).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  let state: SetupsState = { list: [], problem: null, sync: { status: 'off' } };

  function publish(next: Partial<SetupsState>) {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  }

  /** Another tab may have saved since this one did. Take its setups in before writing. */
  function catchUp(raw: string | null) {
    const other = readMap(raw);
    for (const envelope of Object.values(other)) map = newer(map[envelope.id], envelope) === map[envelope.id] ? map : { ...map, [envelope.id]: envelope };
  }

  function save(): Problem | null {
    if (!storage) return null;
    try {
      catchUp(storage.getItem(SETUPS_KEY));
      storage.setItem(SETUPS_KEY, JSON.stringify(map));
      return null;
    } catch (error) {
      return error instanceof Error && error.name === 'QuotaExceededError' ? 'full' : 'blocked';
    }
  }

  function put(id: string, data: Data | null) {
    const envelope: Envelope = { schemaVersion: 1, id, updatedAtMs: Math.max(now(), (map[id]?.updatedAtMs ?? 0) + 1), clientId, deleted: data === null, ...(data ? { data } : {}) };
    map = { ...map, [id]: envelope };
    publish({ problem: save(), list: read() });
    cloud?.send([envelope]);
  }

  try {
    map = readMap(storage?.getItem(SETUPS_KEY) ?? null);
    state = { ...state, list: read() };
  } catch {
    state = { ...state, problem: 'blocked' };
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getState: () => state,
    getMap: () => map,
    put,
    rename(id: string, name: string) {
      const data = map[id]?.data;
      if (data && name.trim()) put(id, { ...data, name: name.trim() });
    },
    /** Remove one. Returns a way to bring it back. */
    remove(id: string): () => void {
      const data = map[id]?.data;
      put(id, null);
      return () => { if (data) put(id, data); };
    },
    receive(incoming: readonly Envelope[]) {
      const fresh = incoming.filter((envelope) => newer(map[envelope.id], envelope) !== map[envelope.id]);
      if (fresh.length === 0) return;
      map = { ...map, ...Object.fromEntries(fresh.map((envelope) => [envelope.id, envelope])) };
      publish({ problem: save(), list: read() });
    },
    otherTab(raw: string | null) {
      if (raw === null) map = {}; else catchUp(raw);
      publish({ list: read() });
    },
    reportSync(sync: SyncState) { publish({ sync }); },
    useCloud(next: Cloud | null) { cloud = next; },
  };
}
export type Setups = ReturnType<typeof createSetups>;
