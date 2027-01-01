import type { FileItem, Output, Work } from '../types';

const NAME = 'convert-app';
const DESK = 'desk';
const CONTENT = 'content';
const KEY = 'open';
/** Past this, saving takes long enough to notice. */
const LARGEST = 60_000_000;

type Content = Pick<FileItem, 'text' | 'bytes' | 'cells'> & { encoding?: string | null };
interface Saved { version: 1; files: Array<Omit<FileItem, keyof Content>>; output: Output; current: string | null }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DESK);
      request.result.createObjectStore(CONTENT);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('blocked'));
  });
}

const ask = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const finished = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onerror = () => reject(transaction.error);
  transaction.onabort = () => reject(transaction.error);
});

const sizeOf = (file: FileItem) => (file.text?.length ?? 0) + (file.bytes?.byteLength ?? 0) + (file.cells ? file.size * 2 : 0);

export type Kept = 'yes' | 'large' | 'blocked';

const storedEnc = new Map<string, string | null>();

/** Keep what is open for the next visit, unless it is too large or the browser won't allow it. */
export async function keepDesk(work: Work, current: string | null): Promise<Kept> {
  if (typeof indexedDB === 'undefined') return 'blocked';
  let base: IDBDatabase | null = null;
  try {
    base = await open();
    const fits = work.files.reduce((sum, file) => sum + sizeOf(file), 0) <= LARGEST;
    const transaction = base.transaction([DESK, CONTENT], 'readwrite');
    const desk = transaction.objectStore(DESK);
    const content = transaction.objectStore(CONTENT);
    if (!fits || work.files.length === 0) {
      desk.clear();
      content.clear();
      storedEnc.clear();
    } else {
      const there = new Set((await ask(content.getAllKeys())).map(String));
      const here = new Set(work.files.map((file) => file.id));
      for (const key of there) if (!here.has(key)) { content.delete(key); storedEnc.delete(key); }
      for (const { id, text, bytes, cells, reading } of work.files) {
        const enc = reading.encoding ?? null;
        // Re-write content when a file is new or its chosen text encoding changed.
        if (!there.has(id) || (storedEnc.has(id) && storedEnc.get(id) !== enc)) {
          content.put({ text, bytes, cells, encoding: enc } satisfies Content, id);
          storedEnc.set(id, enc);
        }
      }
      const saved: Saved = { version: 1, files: work.files.map(({ text: _text, bytes: _bytes, cells: _cells, ...rest }) => rest), output: work.output, current };
      desk.put(saved, KEY);
    }
    await finished(transaction);
    return fits ? 'yes' : 'large';
  } catch {
    return 'blocked';
  } finally {
    base?.close();
  }
}

export async function loadDesk(): Promise<{ work: Work; current: string | null } | null> {
  if (typeof indexedDB === 'undefined') return null;
  let base: IDBDatabase | null = null;
  try {
    base = await open();
    const transaction = base.transaction([DESK, CONTENT], 'readonly');
    const saved = await ask(transaction.objectStore(DESK).get(KEY)) as Saved | undefined;
    if (!saved || saved.version !== 1 || !Array.isArray(saved.files)) return null;
    const content = transaction.objectStore(CONTENT);
    const files: FileItem[] = [];
    for (const file of saved.files) {
      const inside = await ask(content.get(file.id)) as Content | undefined;
      if (inside && (typeof inside.text === 'string' || Array.isArray(inside.cells))) {
        storedEnc.set(file.id, inside.encoding ?? file.reading?.encoding ?? null);
        files.push({ ...file, ...(inside.text === undefined ? {} : { text: inside.text }), ...(inside.bytes ? { bytes: inside.bytes } : {}), ...(inside.cells ? { cells: inside.cells } : {}) });
      }
    }
    return files.length > 0 ? { work: { files, output: saved.output }, current: saved.current } : null;
  } catch {
    return null;
  } finally {
    base?.close();
  }
}

/** Remove what was kept. */
export async function forgetDesk(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}
