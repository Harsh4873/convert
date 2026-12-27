import { Bookmark, CircleHelp, Columns3, Download, FileText, ListChecks, PanelRightClose, PanelRightOpen, Plus, Redo2, Settings2, Table2, Undo2, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppProvider, type AppContext, type Go, type Panel } from './context';
import type { Cloud } from './data/cloud';
import { createDesk } from './data/desk';
import { buildDownload, saveBlob, sheetsFor } from './data/download';
import { EXAMPLES } from './data/examples';
import { forgetDesk, keepDesk, loadDesk, type Kept } from './data/keep';
import { newFile, newId, openFiles, pastedText, type Opened } from './data/open';
import { addRecent, readRecent, saveRecent, type Recent } from './data/recent';
import { hasSession } from './data/session';
import { readSettings, saveSettings } from './data/settings';
import { SETUPS_KEY, createSetups, readSetup, setupData, setupsFile, setupsInFile, type SavedSetup } from './data/setups';
import { watchTheme } from './data/theme';
import { findChecks } from './lib/checks';
import { Engine } from './lib/engine';
import { clipboardForms } from './lib/output';
import { Clean } from './panels/Clean';
import { Columns } from './panels/Columns';
import { DownloadPanel } from './panels/Download';
import { Reading } from './panels/Reading';
import { HELP, SettingsDialog } from './panels/Settings';
import { SetupsDialog } from './panels/Setups';
import { AddFile, StartPage } from './panels/Start';
import type { FileItem, Work } from './types';
import { Dialog } from './ui/Dialog';
import { Section, count, number } from './ui/parts';
import { TableArea, type Mode, type Only } from './ui/TableArea';

const PANELS: ReadonlyArray<readonly [Panel, string, LucideIcon]> = [['table', 'Table', Table2], ['reading', 'Reading', FileText], ['columns', 'Columns', Columns3], ['clean', 'Clean up', ListChecks], ['download', 'Download', Download]];

const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();

interface Route { panel: Panel | null; item: string | null }

function readHash(): Route {
  const [name, ...rest] = location.hash.slice(1).split('/');
  const panel = PANELS.find(([id]) => id === name)?.[0] ?? null;
  try {
    return { panel, item: panel && rest.length > 0 ? decodeURIComponent(rest.join('/')) || null : null };
  } catch {
    return { panel, item: null };
  }
}

/** Which part is open lives in the address, so the back button steps through them. */
function useRoute(): [Route, (panel: Panel, item: string | null) => void] {
  const [route, setRoute] = useState(readHash);
  useEffect(() => {
    const read = () => setRoute(readHash());
    window.addEventListener('hashchange', read);
    window.addEventListener('popstate', read);
    return () => {
      window.removeEventListener('hashchange', read);
      window.removeEventListener('popstate', read);
    };
  }, []);
  const go = useCallback((panel: Panel, item: string | null) => {
    const next = `#${panel}${item === null ? '' : `/${encodeURIComponent(item)}`}`;
    if (location.hash === next) return;
    const now = readHash();
    // Looking at one column after another is one place, not many.
    const same = now.panel === panel && now.item !== null && item !== null;
    history[same ? 'replaceState' : 'pushState'](null, '', next);
    setRoute({ panel, item });
  }, []);
  return [route, go];
}

function useNarrow(): boolean {
  const query = '(max-width: 860px)';
  const [narrow, setNarrow] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const change = () => setNarrow(list.matches);
    change();
    list.addEventListener?.('change', change);
    return () => list.removeEventListener?.('change', change);
  }, []);
  return narrow;
}

/** Let the page show what it is about to do before a long piece of work holds it up. */
const painted = () => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, 80);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(timer); resolve(); }, 0));
});

const namesKey = (names: readonly string[]) => names.map((name) => name.trim().toLowerCase()).join('\u0000');
const isField = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

function freshName(name: string, files: readonly FileItem[]): string {
  const used = new Set(files.map((file) => file.name));
  if (!used.has(name)) return name;
  let next = 2;
  while (used.has(`${name} ${next}`)) next += 1;
  return `${name} ${next}`;
}

interface Toast { id: number; text: string; undo?: () => void; files: readonly FileItem[] }
type Open = 'setups' | 'settings' | 'add' | null;
/** Pages of the earlier version that are dialogs now. */
const OLD_PAGES: Partial<Record<string, Open>> = { '#presets': 'setups', '#settings': 'settings' };

export function App() {
  const [settings, setSettings] = useState(() => readSettings(storage));
  const [desk] = useState(() => createDesk({ output: settings.output }));
  const [engine] = useState(() => new Engine());
  const [setups] = useState(() => createSetups(storage));
  const { work, current, undo, redo } = useSyncExternalStore(desk.subscribe, desk.getState);
  const saved = useSyncExternalStore(setups.subscribe, setups.getState);
  const [route, move] = useRoute();
  const narrow = useNarrow();
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [recent, setRecent] = useState(() => readRecent(storage));
  const [fileName, setFileName] = useState('');
  const [only, setOnly] = useState<Only | null>(null);
  const [mode, setMode] = useState<Mode>('table');
  const [line, setLine] = useState<number | null>(null);
  const [hidden, setHidden] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [kept, setKept] = useState<Kept>('yes');
  const [cloud, setCloud] = useState<Cloud | null>(null);
  const side = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  const findBox = useRef<HTMLInputElement>(null);
  const follow = useRef(false);

  const { files, output } = work;
  const file = files.find((item) => item.id === current) ?? null;
  const doneOf = useCallback((item: FileItem) => engine.done(item, files), [engine, files]);
  const done = useMemo(() => (file ? doneOf(file) : null), [file, doneOf]);
  const checks = useMemo(() => (done ? findChecks(done.view, done.read) : []), [done?.view, done?.read]);
  const panel: Panel = narrow ? route.panel ?? 'table' : route.panel && route.panel !== 'table' ? route.panel : 'clean';

  const say = useCallback((text: string, back?: () => void) => setToast({ id: Date.now(), text, undo: back, files: desk.getState().work.files }), [desk]);
  /** Once something else has changed, this would undo that instead. */
  const canUndo = toast?.undo && (toast.undo !== desk.undo || toast.files === work.files);

  /* What is kept between visits */

  const last = useRef<{ work: Work; current: string | null } | null>(null);
  useEffect(() => {
    let gone = false;
    void (settings.keep ? loadDesk() : Promise.resolve(null)).then((before) => {
      if (gone) return;
      // Something may have been added while the last visit was being read.
      if (desk.getState().work.files.length === 0) {
        if (before) desk.restore({ files: before.work.files, output: before.work.output }, before.current);
        last.current = desk.getState();
      }
      setReady(true);
    });
    return () => { gone = true; };
  }, [desk]);

  useEffect(() => {
    if (!ready || !settings.keep) return undefined;
    const save = () => {
      // Another tab may have saved since, so one where nothing has happened leaves that alone.
      if (last.current?.work === work && last.current.current === current) return;
      last.current = { work, current };
      void keepDesk(work, current).then(setKept);
    };
    const timer = setTimeout(save, 400);
    const leaving = () => { if (document.visibilityState === 'hidden') save(); };
    document.addEventListener('visibilitychange', leaving);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', leaving); };
  }, [ready, settings.keep, work, current]);

  useEffect(() => { saveSettings(storage, { ...settings, output }); }, [settings, output]);
  useEffect(() => { engine.keep(files.map((item) => item.id)); }, [engine, files]);
  useEffect(() => watchTheme(), []);
  useEffect(() => {
    const other = (event: StorageEvent) => { if (event.key === SETUPS_KEY || event.key === null) setups.otherTab(event.newValue); };
    window.addEventListener('storage', other);
    return () => window.removeEventListener('storage', other);
  }, [setups]);

  /** Loaded only for someone who is signed in or about to be, so nobody else waits for it. */
  const loading = useRef(false);
  const loadCloud = useCallback(() => {
    if (loading.current) return;
    loading.current = true;
    import('./data/cloud').then(({ connect }) => {
      const connected = connect({ getMap: setups.getMap, receive: setups.receive, reportSync: setups.reportSync });
      setups.useCloud(connected);
      setCloud(connected);
    }).catch(() => {
      loading.current = false;
      if (hasSession()) setups.reportSync({ status: 'offline' });
    });
  }, [setups]);
  useEffect(() => { if (hasSession()) loadCloud(); }, [loadCloud]);

  /* Opening and closing files */

  const add = useCallback(async (read: () => Promise<Opened> | Opened) => {
    setOpen(null);
    setProblems([]);
    setBusy('Opening');
    await painted();
    try {
      const opened = await read();
      if (opened.files.length > 0) {
        const taken = [...desk.getState().work.files];
        const fresh = opened.files.map((item) => { const next = { ...item, name: freshName(item.name, taken) }; taken.push(next); return next; });
        desk.change(fresh.length === 1 ? `Add ${fresh[0].name}` : `Add ${number(fresh.length)} files`, (now) => ({ ...now, files: [...now.files, ...fresh] }), { current: fresh[0].id });
        setMode('table');
        move('table', null);
      }
      setProblems(opened.problems);
    } finally {
      setBusy(null);
    }
  }, [desk, move]);

  const addFiles = useCallback((list: File[]) => { if (list.length > 0) void add(() => openFiles(list)); }, [add]);
  const addText = useCallback((text: string, html: string) => void add(() => { const table = pastedText(text, html); return { files: [newFile('Pasted text', { text: table }, table.length)], problems: [] }; }), [add]);
  const addExample = useCallback((id: string) => {
    const example = EXAMPLES.find((item) => item.id === id)!;
    void add(() => ({ files: [newFile(example.file, { text: example.text }, example.text.length)], problems: [] }));
  }, [add]);

  const close = (item: FileItem) => {
    desk.change(`Close ${item.name}`, (now) => ({ ...now, files: now.files.filter((other) => other.id !== item.id) }));
    say(`Closed ${item.name}.`, desk.undo);
  };

  useEffect(() => {
    const free = () => !document.querySelector('dialog[open]');
    const paste = (event: ClipboardEvent) => {
      if (isField(event.target) || !event.clipboardData || (!free() && open !== 'add')) return;
      const list = [...event.clipboardData.files];
      const text = event.clipboardData.getData('text/plain');
      if (list.length > 0 && !text) { event.preventDefault(); addFiles(list); } else if (text.trim()) { event.preventDefault(); addText(text, event.clipboardData.getData('text/html')); }
    };
    const carries = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'));
    const over = (event: DragEvent) => { if (carries(event)) { event.preventDefault(); setDropping(true); } };
    const leave = (event: DragEvent) => { if (!event.relatedTarget) setDropping(false); };
    const drop = (event: DragEvent) => { setDropping(false); if (carries(event)) { event.preventDefault(); addFiles([...event.dataTransfer!.files]); } };
    document.addEventListener('paste', paste);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      document.removeEventListener('paste', paste);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles, addText, open]);

  /* Moving around */

  const go = useCallback<Go>((next, item = null, focus = true) => { follow.current = focus; if (next !== 'table') setHidden(false); move(next, item); }, [move]);
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    const target = narrow && panel === 'table' ? main.current : side.current;
    // A field that has already taken the focus keeps it.
    if (target && !target.contains(document.activeElement)) target.focus({ preventScroll: true });
    side.current?.scrollTo?.(0, 0);
  }, [route, narrow, panel]);

  useEffect(() => {
    const follow = () => {
      const page = OLD_PAGES[location.hash];
      if (!page) return;
      history.replaceState(null, '', location.pathname);
      setOpen(page);
    };
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => { setOnly(null); setLine(null); if (file && !file.text) setMode('table'); }, [file?.id]);
  useEffect(() => { document.title = file ? `${file.name} - Convert` : 'Convert: turn text into a spreadsheet'; }, [file?.name]);
  const isOpen = file !== null;
  useEffect(() => { if (isOpen && document.activeElement === document.body) main.current?.focus({ preventScroll: true }); }, [isOpen]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(timer);
  }, [toast]);

  /* Downloading */

  const download = async () => {
    if (!file || !done || busy) return;
    setBusy('Making the file');
    await painted();
    try {
      const built = await buildDownload(work, file.id, doneOf, fileName);
      if (built.columns === 0) { say('Every column is left out, so there is nothing to download.'); return; }
      saveBlob(built.blob, built.name);
      const names = done.read.table.columns.map((column) => column.key);
      const item: Recent = { id: newId('d'), timestamp: Date.now(), filename: built.name, format: output.type, sheetCount: built.sheets, rowCount: built.rows, colCount: built.columns, names, setup: setupData(file.name, file, names, output, files) };
      const next = addRecent(recent, item);
      setRecent(next);
      saveRecent(storage, next);
      say([`Downloaded ${built.name}.`, ...built.notes].join(' '));
    } catch {
      say('The file couldn’t be made. It may be too large for this browser. Try CSV, or fewer rows.');
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!file) return;
    const [sheet] = sheetsFor({ ...work, output: { ...output, which: output.which === 'stacked' ? 'stacked' : 'one' } }, file.id, doneOf);
    const { text, html } = clipboardForms(sheet);
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard.write) await navigator.clipboard.writeText(text);
      else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
      say(`Copied ${count(sheet.rows.length, 'row')}. Paste ${sheet.rows.length === 1 ? 'it' : 'them'} into a spreadsheet or a document.`);
    } catch {
      say('The browser didn’t allow copying. Try again, or download the file.');
    }
  };

  /* Setups */

  const applySetup = (setup: Pick<SavedSetup, 'name' | 'fit' | 'output'>) => {
    if (!file) return;
    // Which columns there are depends on how the file is read, so read it the setup's way first.
    const { reading } = setup.fit([], []);
    const plain: FileItem = { ...file, reading, steps: [], columns: [], order: [] };
    const fitted = setup.fit(new Engine().done(plain, [plain]).read.table.columns, files.filter((item) => item.id !== file.id));
    desk.changeFile(`Use ${setup.name}`, file.id, (item) => ({ ...item, ...fitted, reading: { ...fitted.reading, encoding: item.reading.encoding } }));
    desk.setOutput(setup.output);
    setOpen(null);
    say(`Set up like ${setup.name}.`, desk.undo);
  };
  const setupOf = (item: Recent) => (item.setup ? readSetup({ schemaVersion: 1, id: item.id, updatedAtMs: item.timestamp, clientId: '', deleted: false, data: item.setup }) : null);
  const saveSetup = (name: string) => {
    if (!file || !done) return;
    const same = saved.list.find((setup) => setup.name.toLowerCase() === name.toLowerCase());
    setups.put(same?.id ?? newId('p'), setupData(name, file, done.read.table.columns.map((column) => column.key), output, files));
  };

  /** For a file nobody has touched yet that looks like one from before. */
  const offer = useMemo(() => {
    if (!file || !done || file.steps.length > 0 || file.columns.length > 0 || file.order.length > 0) return null;
    const here = namesKey(done.read.table.columns.map((column) => column.key));
    const match = saved.list.find((setup) => setup.names.length > 0 && namesKey(setup.names) === here);
    if (match) return { text: <>This file has the same columns as the ones <strong>{match.name}</strong> was saved for.</>, label: 'Use that setup', setup: match };
    const before = recent.find((item) => item.setup && item.names && namesKey(item.names) === here && ['steps', 'columns', 'order'].some((key) => { const list = item.setup![key]; return Array.isArray(list) && list.length > 0; }));
    const setup = before && setupOf(before);
    return setup ? { text: <>You made <strong>{before.filename}</strong> from a file with the same columns.</>, label: 'Do the same again', setup: { ...setup, name: before.filename } } : null;
  }, [file, done, saved.list, recent]);

  /* Keys */

  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !document.querySelector('dialog[open]') && !isField(event.target) && file) {
      event.preventDefault();
      setMode('table');
      if (narrow) move('table', null);
      setTimeout(() => { findBox.current?.focus(); findBox.current?.select(); }, 0);
      return;
    }
    if (!(event.metaKey || event.ctrlKey) || event.altKey || document.querySelector('dialog[open]')) return;
    const key = event.key.toLowerCase();
    if ((key === 'z' || key === 'y') && !isField(event.target)) {
      event.preventDefault();
      if (key === 'y' || event.shiftKey) desk.redo(); else desk.undo();
    } else if (key === 'f' && !event.shiftKey && file && document.activeElement !== findBox.current) {
      // The table only draws the rows in view, so the browser's own search would miss the rest.
      event.preventDefault();
      setMode('table');
      if (narrow) move('table', null);
      setTimeout(() => { findBox.current?.focus(); findBox.current?.select(); }, 0);
    } else if (key === 's' && file) {
      event.preventDefault();
      void download();
    }
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);

  const app: AppContext | null = file && done ? {
    work, file, done, doneOf, item: route.item, go, toast: say,
    changeFile: (label, make, join) => desk.changeFile(label, file.id, make, join ?? null),
    changeOne: (id, label, make, join) => desk.changeFile(label, id, make, join ?? null),
    changeOthers: (label, make) => desk.change(label, (now) => ({ ...now, files: now.files.map((item) => (item.id === file.id ? item : make(item))) })),
    moveFile: (id, by) => desk.change('File order', (now) => {
      const next = now.files.slice();
      const [moved] = next.splice(next.findIndex((item) => item.id === id), 1);
      next.splice(now.files.findIndex((item) => item.id === id) + by, 0, moved);
      return { ...now, files: next };
    }),
    setOutput: desk.setOutput,
    addStep: (step, showIt) => {
      const id = newId('s');
      desk.changeFile('Add a step', file.id, (item) => ({ ...item, steps: [...item.steps, { ...step, id, on: true }] }));
      if (showIt) go('clean', id);
    },
    showRows: (rows, text, step) => { setMode('table'); setOnly({ text, step, ids: new Set(rows.map(String)) }); if (narrow) go('table'); },
    showLine: (next) => { setMode('text'); setLine(next); if (narrow) go('table'); },
  } : null;

  const top = (
    <header className="top">
      <div className="brand"><img src="/convert/icon-192.png" width="30" height="30" alt="" /><span>Convert</span></div>
      {file && <h1 className="sr-only">{file.name}</h1>}
      <div className="top-tools">
        {(isOpen || undo || redo) && (
          <>
            <button type="button" className="icon-btn" disabled={!undo} title={undo ? `Undo: ${undo}` : undefined} aria-label={undo ? `Undo: ${undo}` : 'Undo'} onClick={() => desk.undo()}><Undo2 size={19} aria-hidden="true" /></button>
            <button type="button" className="icon-btn" disabled={!redo} title={redo ? `Redo: ${redo}` : undefined} aria-label={redo ? `Redo: ${redo}` : 'Redo'} onClick={() => desk.redo()}><Redo2 size={19} aria-hidden="true" /></button>
          </>
        )}
        <button type="button" className="icon-btn" title="Setups" aria-label="Setups" onClick={() => setOpen('setups')}><Bookmark size={19} aria-hidden="true" /></button>
        <button type="button" className={saved.sync.status === 'problem' ? 'icon-btn has-problem' : 'icon-btn'} title="Settings" aria-label={saved.sync.status === 'problem' ? 'Settings. Sync needs attention.' : 'Settings'} onClick={() => setOpen('settings')}><Settings2 size={19} aria-hidden="true" /></button>
        <a className="icon-btn" href={HELP} title="Help" aria-label="Help"><CircleHelp size={19} aria-hidden="true" /></a>
        {isOpen && <button type="button" className="btn btn-primary top-download" disabled={busy !== null} onClick={() => void download()}><Download size={18} aria-hidden="true" />Download</button>}
      </div>
    </header>
  );

  return (
    <div className={isOpen ? 'app' : 'app is-start'}>
      <a className="skip" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to the {isOpen ? 'table' : 'page'}</a>
      {top}

      {problems.length > 0 && (
        <div className="notice notice-danger" role="alert">
          <div>{problems.slice(0, 6).map((problem, index) => <p key={index}>{problem}</p>)}{problems.length > 6 && <p>And {number(problems.length - 6)} more.</p>}</div>
          <button type="button" className="icon-btn" aria-label="Close this" onClick={() => setProblems([])}><X size={18} aria-hidden="true" /></button>
        </div>
      )}

      {!ready ? <main id="main" tabIndex={-1} /> : !app ? <StartPage onFiles={addFiles} onText={addText} onExample={addExample} /> : (
        <AppProvider value={app}>
          <nav className="files" aria-label="Open files">
            <ul>
              {files.map((item) => (
                <li key={item.id} className={item.id === current ? 'is-on' : ''}>
                  <button type="button" aria-current={item.id === current ? 'true' : undefined} title={item.name} onClick={() => { desk.show(item.id); if (route.item) move(panel, null); }}>{item.name}</button>
                  <button type="button" className="icon-btn" aria-label={`Close ${item.name}`} onClick={() => close(item)}><X size={15} aria-hidden="true" /></button>
                </li>
              ))}
            </ul>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setOpen('add')}><Plus size={17} aria-hidden="true" />Add</button>
          </nav>

          <div className={`work${panel === 'table' ? ' is-table' : ''}${hidden ? ' is-wide' : ''}`}>
            <main id="main" ref={main} tabIndex={-1} aria-label="Table">
              <TableArea key={file!.id} only={only} onOnly={setOnly} mode={mode} onMode={setMode} line={line} onLine={setLine} findBox={findBox} />
            </main>
            <div className="side">
              <nav className="parts" aria-label="Parts of the app">
                {PANELS.map(([id, name, Icon]) => (
                  <a key={id} href={`#${id}`} className={id === 'table' ? 'only-narrow' : ''} aria-current={panel === id ? 'page' : undefined} onClick={() => setHidden(false)}>
                    <Icon size={18} aria-hidden="true" /><span>{name}</span>
                    {id === 'clean' && checks.length > 0 && <b><span className="sr-only">, worth a look: </span>{checks.length}</b>}
                  </a>
                ))}
                <button type="button" className="icon-btn only-wide" aria-expanded={!hidden} aria-label={hidden ? 'Show the side panel' : 'Hide the side panel'} title={hidden ? 'Show the side panel' : 'Hide the side panel'} onClick={() => setHidden(!hidden)}>
                  {hidden ? <PanelRightOpen size={18} aria-hidden="true" /> : <PanelRightClose size={18} aria-hidden="true" />}
                </button>
              </nav>
              {panel !== 'table' && !hidden && (
                <section className="panel" ref={side} tabIndex={-1} aria-label={PANELS.find(([id]) => id === panel)![1]}>
                  {panel === 'reading' && <Reading key={file!.id} />}
                  {panel === 'columns' && <Columns />}
                  {panel === 'clean' && (
                    <Clean
                      checks={checks} onSave={() => setOpen('setups')}
                      offer={offer && <Section title="Seen before"><p className="section-note">{offer.text}</p><div className="buttons"><button type="button" className="btn btn-small" onClick={() => applySetup(offer.setup)}>{offer.label}</button></div></Section>}
                    />
                  )}
                  {panel === 'download' && (
                    <DownloadPanel
                      name={fileName} onName={setFileName} busy={busy !== null} onDownload={() => void download()} onCopy={() => void copy()} recent={recent}
                      onAgain={(item) => { const setup = setupOf(item); if (setup) applySetup({ ...setup, name: item.filename }); }} onClear={() => { setRecent([]); saveRecent(storage, []); }}
                    />
                  )}
                </section>
              )}
            </div>
          </div>
        </AppProvider>
      )}

      {open === 'add' && <Dialog title="Add a file" onClose={() => setOpen(null)}><AddFile onFiles={addFiles} onText={addText} onExample={addExample} /></Dialog>}
      {open === 'setups' && (
        <SetupsDialog
          state={saved} canSave={isOpen} saveName="" onClose={() => setOpen(null)} onSave={saveSetup} onUse={applySetup} onRename={setups.rename}
          onRemove={(setup) => { const back = setups.remove(setup.id); say(`Removed ${setup.name}.`, back); }}
          onExport={() => saveBlob(new Blob([setupsFile(setups.getMap())], { type: 'application/json' }), 'convert-setups.json')}
          onImport={async (item) => {
            const list = setupsInFile(await item.text().catch(() => ''));
            for (const { id, data } of list) setups.put(id || newId('p'), data);
            return list.length > 0 ? `Added ${list.length === 1 ? '1 setup' : `${number(list.length)} setups`}.` : 'There are no setups in that file.';
          }}
        />
      )}
      {open === 'settings' && (
        <SettingsDialog
          keep={settings.keep} kept={kept} sync={saved.sync} cloud={cloud} loadCloud={loadCloud} onClose={() => setOpen(null)}
          onKeep={(keep) => { setSettings((now) => ({ ...now, keep })); last.current = null; if (!keep) void forgetDesk(); }}
          onForget={() => { desk.clear(); setRecent([]); saveRecent(storage, []); setFileName(''); setProblems([]); void forgetDesk(); setOpen(null); say('Every file is closed and past downloads are cleared.'); }}
        />
      )}

      {dropping && <div className="drop-over" aria-hidden="true"><p>Drop to open</p></div>}
      {busy && <p className="busy" role="status">{busy}…</p>}
      <div className="toast-area" role="status">
        {toast && (
          <div className="toast" key={toast.id}>
            <span>{toast.text}</span>
            {canUndo && <button type="button" onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}
          </div>
        )}
      </div>
    </div>
  );
}
