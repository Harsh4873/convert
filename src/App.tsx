import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Download,
  FileSpreadsheet,
  Moon,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_PARSE_OPTIONS,
  SAMPLE_OUTPUTS,
  parseTextToSheet,
  serializeDelimited,
  type ColumnType,
  type ConvertPreset,
  type FormatMode,
  type ParseOptions,
  type ParsedSheetData,
} from './parser';
import { buildXlsxBuffer } from './xlsxExport';
import { getOrCreateClientId, useConvertPresetSync, type VaultRecordEnvelope } from './vaultSync';

const PRESET_STORAGE_KEY = 'harsh-convert-presets-v1';
const FORMAT_OPTIONS: Array<{ value: FormatMode; label: string }> = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'tsv', label: 'TSV (tab)' },
  { value: 'csv', label: 'CSV (comma)' },
  { value: 'pipe', label: 'Pipe / Markdown (|)' },
  { value: 'semicolon', label: 'Semicolon (;)' },
  { value: 'whitespace', label: 'Whitespace / Fixed-width' },
  { value: 'keyvalue', label: 'Key: Value blocks' },
  { value: 'jsonl', label: 'JSONL / NDJSON' },
  { value: 'lines', label: 'Raw lines' },
];
const TYPE_OPTIONS: ColumnType[] = ['auto', 'text', 'integer', 'decimal', 'scientific', 'currency', 'percent', 'boolean', 'date'];

interface SourceInput {
  id: string;
  name: string;
  text: string;
}

type PresetEnvelopeMap = Record<string, VaultRecordEnvelope<Record<string, unknown>>>;

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function loadPresets(): PresetEnvelopeMap {
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PresetEnvelopeMap) : {};
  } catch {
    return {};
  }
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function App() {
  const clientIdRef = useRef(getOrCreateClientId('harsh-convert-client-id-v1'));
  const [presetMap, setPresetMap] = useState<PresetEnvelopeMap>(loadPresets);
  const presetMapRef = useRef(presetMap);
  presetMapRef.current = presetMap;

  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  );
  const [sources, setSources] = useState<SourceInput[]>([]);
  const [pasteText, setPasteText] = useState('');
  const [pasteName, setPasteName] = useState('pasted_output.txt');
  const [options, setOptions] = useState<ParseOptions>(DEFAULT_PARSE_OPTIONS);
  const [freezeHeader, setFreezeHeader] = useState(true);
  const [autoFilter, setAutoFilter] = useState(true);
  const [includeSummary, setIncludeSummary] = useState(true);
  const [combineIntoOneSheet, setCombineIntoOneSheet] = useState(false);
  const [headerTheme, setHeaderTheme] = useState<'cobalt' | 'slate' | 'emerald' | 'minimal'>('cobalt');

  const [sheetOverrides, setSheetOverrides] = useState<Record<string, Partial<ParsedSheetData>>>({});
  const [activeSourceId, setActiveSourceId] = useState<string>('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [filterText, setFilterText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  const persistPresets = useCallback((next: PresetEnvelopeMap) => {
    presetMapRef.current = next;
    setPresetMap(next);
    try {
      localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(next));
    } catch {
      setStatusMsg('Could not save preset locally.');
    }
  }, []);

  const getLocalMap = useCallback(() => new Map(Object.entries(presetMapRef.current)), []);
  const applyRemote = useCallback((incoming: VaultRecordEnvelope<Record<string, unknown>>[]) => {
    const next = { ...presetMapRef.current };
    for (const r of incoming) next[r.id] = r;
    persistPresets(next);
  }, [persistPresets]);

  const sync = useConvertPresetSync(getLocalMap, applyRemote);

  const presets = useMemo(() => {
    const out: ConvertPreset[] = [];
    for (const env of Object.values(presetMap)) {
      if (!env.deleted && env.data) out.push(env.data as unknown as ConvertPreset);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [presetMap]);

  const parsedSheets = useMemo(() => {
    const usedNames = new Set<string>();
    return sources.map((src) => {
      const base = parseTextToSheet(src.text, src.name, options, src.id, usedNames);
      const ov = sheetOverrides[src.id];
      if (!ov) return base;
      return {
        ...base,
        sheetName: ov.sheetName ?? base.sheetName,
        headers: ov.headers && ov.headers.length === base.headers.length ? ov.headers : base.headers,
        columnTypes: ov.columnTypes && ov.columnTypes.length === base.columnTypes.length ? ov.columnTypes : base.columnTypes,
        includedColumns: ov.includedColumns && ov.includedColumns.length === base.includedColumns.length ? ov.includedColumns : base.includedColumns,
        rows: ov.rows && ov.rows.length === base.rows.length ? ov.rows : base.rows,
      };
    });
  }, [sources, options, sheetOverrides]);

  const activeSheet = useMemo(
    () => parsedSheets.find((s) => s.id === activeSourceId) ?? parsedSheets[0] ?? null,
    [parsedSheets, activeSourceId],
  );

  const addFiles = async (files: FileList | File[]) => {
    const additions: SourceInput[] = [];
    for (const file of Array.from(files)) {
      const text = await file.text();
      additions.push({ id: uid('src'), name: file.name, text });
    }
    if (additions.length === 0) return;
    setSources((prev) => [...prev, ...additions]);
    setActiveSourceId(additions[0].id);
    setPage(0);
    setStatusMsg(`Loaded ${additions.length} file${additions.length === 1 ? '' : 's'} locally — zero data uploaded.`);
  };

  const addPasted = () => {
    if (!pasteText.trim()) return;
    const item: SourceInput = { id: uid('src'), name: pasteName.trim() || 'output.txt', text: pasteText };
    setSources((prev) => [...prev, item]);
    setActiveSourceId(item.id);
    setPasteText('');
    setPage(0);
  };

  const loadSample = (key: keyof typeof SAMPLE_OUTPUTS) => {
    const sample = SAMPLE_OUTPUTS[key];
    const item: SourceInput = { id: uid('src'), name: sample.name, text: sample.text };
    setSources((prev) => [...prev, item]);
    setActiveSourceId(item.id);
    setPage(0);
  };

  const removeSource = (id: string) => {
    setSources((prev) => prev.filter((s) => s.id !== id));
    setSheetOverrides((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    if (activeSourceId === id) setActiveSourceId('');
  };

  const updateOverride = (sheet: ParsedSheetData, patch: Partial<ParsedSheetData>) => {
    setSheetOverrides((prev) => ({
      ...prev,
      [sheet.id]: { ...prev[sheet.id], ...patch },
    }));
  };

  const savePreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    const preset: ConvertPreset = {
      id: uid('pre'),
      name,
      options,
      freezeHeader,
      autoFilter,
      includeSummary,
      headerTheme,
    };
    const env: VaultRecordEnvelope<Record<string, unknown>> = {
      schemaVersion: 1,
      id: preset.id,
      updatedAtMs: Date.now(),
      clientId: clientIdRef.current,
      deleted: false,
      data: preset as unknown as Record<string, unknown>,
    };
    persistPresets({ ...presetMapRef.current, [preset.id]: env });
    void sync.pushPreset(env);
    setNewPresetName('');
    setStatusMsg(`Saved preset "${name}".`);
  };

  const deletePreset = (id: string) => {
    const prev = presetMapRef.current[id];
    const tomb: VaultRecordEnvelope<Record<string, unknown>> = {
      schemaVersion: 1,
      id,
      updatedAtMs: Math.max(Date.now(), (prev?.updatedAtMs ?? 0) + 1),
      clientId: clientIdRef.current,
      deleted: true,
    };
    persistPresets({ ...presetMapRef.current, [id]: tomb });
    void sync.pushPreset(tomb);
  };

  const handleExportXlsx = async () => {
    if (parsedSheets.length === 0) return;
    setExporting(true);
    try {
      const buffer = await buildXlsxBuffer({
        sheets: parsedSheets,
        combineIntoOneSheet,
        freezeHeader,
        autoFilter,
        includeSummary,
        headerTheme,
      });
      const base = parsedSheets.length === 1 ? parsedSheets[0].sheetName : 'converted_workbook';
      downloadBlob(
        `${base}.xlsx`,
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      );
      setStatusMsg(`Downloaded ${base}.xlsx (${parsedSheets.reduce((s, sh) => s + sh.rows.length, 0)} rows).`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleCopyTsv = async () => {
    if (!activeSheet) return;
    try {
      await navigator.clipboard.writeText(serializeDelimited(activeSheet, '\t'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusMsg('Clipboard copy failed in this browser.');
    }
  };

  const filteredRows = useMemo(() => {
    if (!activeSheet) return [];
    const q = filterText.trim().toLowerCase();
    if (!q) return activeSheet.rows.map((cells, idx) => ({ idx, cells }));
    return activeSheet.rows
      .map((cells, idx) => ({ idx, cells }))
      .filter(({ cells }) => cells.some((c) => c.toLowerCase().includes(q)));
  }, [activeSheet, filterText]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filteredRows.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('harsh-theme', next);
    } catch {
      // ignore
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true"><FileSpreadsheet size={18} /></div>
          <div>
            <h1 className="brand-title">Convert</h1>
            <p className="brand-sub">.txt, .tsv, .log, Markdown & key-value → styled .xlsx</p>
          </div>
          <a href="/apps/" className="back-apps">Apps</a>
        </div>

        <div className="row-gap">
          <span className="chip chip-free" title="Files are parsed and converted entirely in browser RAM — zero server cost, zero uploads.">
            <ShieldCheck size={13} /> 100% Local · Free Forever
          </span>
          <button
            type="button"
            className="sync-badge"
            onClick={() => (sync.user ? void sync.signOut() : void sync.signIn())}
            title={sync.message ?? 'Optional: sync tiny parsing presets via owner vault. Files never upload.'}
          >
            <span className={`sync-dot ${sync.status}`} />
            {sync.user ? <Cloud size={13} /> : <CloudOff size={13} />}
            <span>{sync.status === 'synced' ? 'Presets synced' : sync.user ? 'Syncing…' : 'Sync presets'}</span>
          </button>
          <button type="button" className="icon-btn" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </header>

      {/* DROPZONE & PASTE */}
      <div className="card">
        <div
          className={`dropzone ${dragging ? 'dragging' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files.length > 0) void addFiles(e.dataTransfer.files);
          }}
        >
          <Upload size={26} style={{ color: 'var(--cobalt)', marginBottom: 8 }} />
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Drop one or multiple .txt / .log / .out / .tsv / .csv / .md files</div>
          <div className="muted-tiny" style={{ marginBottom: 14 }}>
            Multiple files become separate Excel sheets automatically (or combine into one). Nothing leaves your device.
          </div>
          <div className="row-gap" style={{ justifyContent: 'center' }}>
            <label className="btn btn-accent" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> Choose files
              <input
                type="file"
                multiple
                accept=".txt,.tsv,.csv,.log,.out,.dat,.md,.jsonl,.ndjson,text/*"
                hidden
                onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }}
              />
            </label>
            <button type="button" className="btn btn-sm" onClick={() => loadSample('hpc')}>Sample: Slurm output</button>
            <button type="button" className="btn btn-sm" onClick={() => loadSample('stats')}>Sample: Stats TSV</button>
            <button type="button" className="btn btn-sm" onClick={() => loadSample('kv')}>Sample: Key-value log</button>
          </div>
        </div>

        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontSize: '0.84rem', fontWeight: 600, color: 'var(--muted)' }}>
            Or paste raw text output directly
          </summary>
          <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <textarea
              className="textarea"
              rows={5}
              placeholder="Paste tab-separated, comma-separated, pipe table, whitespace table, key: value, or JSONL output…"
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
            />
            <div className="row-gap">
              <input className="input" style={{ width: 210 }} value={pasteName} onChange={(e) => setPasteName(e.target.value)} placeholder="Sheet filename.txt" />
              <button type="button" className="btn btn-accent btn-sm" onClick={addPasted} disabled={!pasteText.trim()}>
                <Plus size={13} /> Parse text
              </button>
            </div>
          </div>
        </details>
      </div>

      {statusMsg && (
        <div className="card" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderColor: 'var(--cobalt)' }}>
          <span style={{ fontSize: '0.84rem' }}>{statusMsg}</span>
          <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setStatusMsg(null)}><X size={13} /></button>
        </div>
      )}

      {parsedSheets.length > 0 && (
        <div className="layout-2">
          {/* LEFT CONTROLS */}
          <aside className="card" style={{ margin: 0 }}>
            <h2 className="card-title">Parse & Excel Options</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="muted-tiny">Format</label>
              <select className="select" value={options.format} onChange={(e) => { setOptions((o) => ({ ...o, format: e.target.value as FormatMode })); setSheetOverrides({}); }}>
                {FORMAT_OPTIONS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>

              <label className="option-row">
                <span>First row is header</span>
                <input type="checkbox" checked={options.hasHeader} onChange={(e) => { setOptions((o) => ({ ...o, hasHeader: e.target.checked })); setSheetOverrides({}); }} />
              </label>
              <label className="option-row">
                <span>Skip comment lines</span>
                <input type="checkbox" checked={options.ignoreComments} onChange={(e) => setOptions((o) => ({ ...o, ignoreComments: e.target.checked }))} />
              </label>
              {options.ignoreComments && (
                <div className="option-row">
                  <span className="muted-tiny">Prefix</span>
                  <input className="input" style={{ width: 70 }} value={options.commentPrefix} onChange={(e) => setOptions((o) => ({ ...o, commentPrefix: e.target.value }))} />
                </div>
              )}
              <div className="option-row">
                <span>Skip leading lines</span>
                <input className="input tnum" style={{ width: 70 }} type="number" min={0} value={options.skipLeadingLines} onChange={(e) => setOptions((o) => ({ ...o, skipLeadingLines: Math.max(0, Number(e.target.value) || 0) }))} />
              </div>
              <label className="option-row">
                <span>Skip repeated headers</span>
                <input type="checkbox" checked={options.skipRepeatedHeaders} onChange={(e) => setOptions((o) => ({ ...o, skipRepeatedHeaders: e.target.checked }))} />
              </label>
              <label className="option-row">
                <span>Trim whitespace</span>
                <input type="checkbox" checked={options.trimCells} onChange={(e) => setOptions((o) => ({ ...o, trimCells: e.target.checked }))} />
              </label>
              <label className="option-row">
                <span>Drop blank rows</span>
                <input type="checkbox" checked={options.dropBlankRows} onChange={(e) => setOptions((o) => ({ ...o, dropBlankRows: e.target.checked }))} />
              </label>

              <hr style={{ border: 0, borderTop: '1px solid var(--rule)', margin: '6px 0' }} />

              <strong style={{ fontSize: '0.84rem' }}>Workbook Polish</strong>
              <label className="option-row">
                <span>Freeze header row</span>
                <input type="checkbox" checked={freezeHeader} onChange={(e) => setFreezeHeader(e.target.checked)} />
              </label>
              <label className="option-row">
                <span>Enable AutoFilter</span>
                <input type="checkbox" checked={autoFilter} onChange={(e) => setAutoFilter(e.target.checked)} />
              </label>
              <label className="option-row">
                <span>Add Summary stats sheet</span>
                <input type="checkbox" checked={includeSummary} onChange={(e) => setIncludeSummary(e.target.checked)} />
              </label>
              {parsedSheets.length > 1 && (
                <label className="option-row">
                  <span>Combine files into 1 sheet</span>
                  <input type="checkbox" checked={combineIntoOneSheet} onChange={(e) => setCombineIntoOneSheet(e.target.checked)} />
                </label>
              )}
              <div className="option-row">
                <span>Header style</span>
                <select className="select" value={headerTheme} onChange={(e) => setHeaderTheme(e.target.value as typeof headerTheme)}>
                  <option value="cobalt">Cobalt</option>
                  <option value="emerald">Emerald</option>
                  <option value="slate">Slate</option>
                  <option value="minimal">Minimal</option>
                </select>
              </div>

              <hr style={{ border: 0, borderTop: '1px solid var(--rule)', margin: '6px 0' }} />

              <strong style={{ fontSize: '0.84rem' }}>Saved Presets (syncable)</strong>
              <div className="row-gap">
                <input className="input" style={{ flex: 1, minWidth: 100 }} placeholder="Preset name" value={newPresetName} onChange={(e) => setNewPresetName(e.target.value)} />
                <button type="button" className="btn btn-sm" onClick={savePreset} disabled={!newPresetName.trim()}><Save size={12} /> Save</button>
              </div>
              {presets.map((p) => (
                <div key={p.id} className="row-between" style={{ fontSize: '0.8rem' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, justifyContent: 'flex-start' }}
                    onClick={() => {
                      setOptions(p.options);
                      setFreezeHeader(p.freezeHeader);
                      setAutoFilter(p.autoFilter);
                      setIncludeSummary(p.includeSummary);
                      setHeaderTheme(p.headerTheme);
                      setStatusMsg(`Applied preset "${p.name}".`);
                    }}
                  >
                    {p.name}
                  </button>
                  <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => deletePreset(p.id)}><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          </aside>

          {/* RIGHT PREVIEW & EXPORT */}
          <div className="card" style={{ margin: 0, minWidth: 0 }}>
            <div className="sheet-tabs">
              {parsedSheets.map((sh) => (
                <button
                  key={sh.id}
                  type="button"
                  className={`sheet-tab ${activeSheet?.id === sh.id ? 'active' : ''}`}
                  onClick={() => { setActiveSourceId(sh.id); setPage(0); }}
                >
                  <span>{sh.sheetName}</span>
                  <span className="muted-tiny tnum">({sh.rows.length})</span>
                  <span
                    onClick={(e) => { e.stopPropagation(); removeSource(sh.id); }}
                    style={{ opacity: 0.65, display: 'inline-flex' }}
                    title="Remove file"
                  >
                    <X size={13} />
                  </span>
                </button>
              ))}
            </div>

            {activeSheet && (
              <>
                <div className="row-between" style={{ marginBottom: 12 }}>
                  <div className="row-gap">
                    <span className="chip chip-info">Detected: {activeSheet.detectedFormat.toUpperCase()} ({activeSheet.confidence})</span>
                    <span className="chip tnum">{activeSheet.rows.length} rows × {activeSheet.headers.length} cols</span>
                    {activeSheet.skippedLines > 0 && <span className="chip tnum">{activeSheet.skippedLines} skipped</span>}
                  </div>
                  <div className="row-gap">
                    <button type="button" className="btn btn-sm" onClick={() => void handleCopyTsv()}>
                      {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy TSV'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => downloadBlob(`${activeSheet.sheetName}.csv`, new Blob([serializeDelimited(activeSheet, ',')], { type: 'text/csv' }))}
                    >
                      .csv
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => downloadBlob(`${activeSheet.sheetName}.tsv`, new Blob([serializeDelimited(activeSheet, '\t')], { type: 'text/tab-separated-values' }))}
                    >
                      .tsv
                    </button>
                    <button type="button" className="btn btn-primary" onClick={() => void handleExportXlsx()} disabled={exporting}>
                      <Download size={15} /> {exporting ? 'Building…' : parsedSheets.length > 1 && !combineIntoOneSheet ? `Download .xlsx (${parsedSheets.length} sheets)` : 'Download .xlsx'}
                    </button>
                  </div>
                </div>

                <div className="row-between" style={{ marginBottom: 10 }}>
                  <div className="row-gap">
                    <label className="muted-tiny">Sheet name:</label>
                    <input
                      className="input"
                      style={{ width: 170 }}
                      value={activeSheet.sheetName}
                      onChange={(e) => updateOverride(activeSheet, { sheetName: e.target.value.slice(0, 31) })}
                    />
                  </div>
                  <div className="row-gap">
                    <div style={{ position: 'relative' }}>
                      <Search size={13} style={{ position: 'absolute', left: 9, top: 9, color: 'var(--muted)' }} />
                      <input
                        className="input"
                        style={{ paddingLeft: 28, width: 190 }}
                        placeholder="Filter rows…"
                        value={filterText}
                        onChange={(e) => { setFilterText(e.target.value); setPage(0); }}
                      />
                    </div>
                    <select className="select" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}>
                      <option value={50}>50 / page</option>
                      <option value={100}>100 / page</option>
                      <option value={250}>250 / page</option>
                    </select>
                  </div>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th className="rownum-col">#</th>
                        {activeSheet.headers.map((h, cIdx) => {
                          const inc = activeSheet.includedColumns[cIdx];
                          return (
                            <th key={cIdx} className={inc ? '' : 'excluded'}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 112 }}>
                                <div className="row-gap" style={{ flexWrap: 'nowrap', gap: 4 }}>
                                  <input
                                    type="checkbox"
                                    checked={inc}
                                    title="Include column in export"
                                    onChange={(e) => {
                                      const next = [...activeSheet.includedColumns];
                                      next[cIdx] = e.target.checked;
                                      updateOverride(activeSheet, { includedColumns: next });
                                    }}
                                  />
                                  <input
                                    className="input"
                                    style={{ padding: '2px 5px', fontWeight: 700, fontSize: '0.78rem', width: '100%' }}
                                    value={h}
                                    onChange={(e) => {
                                      const next = [...activeSheet.headers];
                                      next[cIdx] = e.target.value;
                                      updateOverride(activeSheet, { headers: next });
                                    }}
                                  />
                                </div>
                                <select
                                  className="select"
                                  style={{ padding: '2px 4px', fontSize: '0.71rem' }}
                                  value={activeSheet.columnTypes[cIdx]}
                                  onChange={(e) => {
                                    const next = [...activeSheet.columnTypes];
                                    next[cIdx] = e.target.value as ColumnType;
                                    updateOverride(activeSheet, { columnTypes: next });
                                  }}
                                >
                                  {TYPE_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
                                </select>
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map(({ idx, cells }) => (
                        <tr key={idx}>
                          <td className="rownum-col tnum">{idx + 1}</td>
                          {activeSheet.headers.map((_, cIdx) => (
                            <td key={cIdx} className={activeSheet.includedColumns[cIdx] ? '' : 'excluded'}>
                              <input
                                className="cell-input"
                                value={cells[cIdx] ?? ''}
                                onChange={(e) => {
                                  const nextRows = [...activeSheet.rows];
                                  const rowCopy = [...nextRows[idx]];
                                  rowCopy[cIdx] = e.target.value;
                                  nextRows[idx] = rowCopy;
                                  updateOverride(activeSheet, { rows: nextRows });
                                }}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {pageCount > 1 && (
                  <div className="row-between" style={{ marginTop: 10 }}>
                    <span className="muted-tiny tnum">
                      Showing {safePage * pageSize + 1}–{Math.min(filteredRows.length, (safePage + 1) * pageSize)} of {filteredRows.length} rows
                    </span>
                    <div className="row-gap">
                      <button type="button" className="btn btn-sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Prev</button>
                      <span className="muted-tiny tnum">Page {safePage + 1} / {pageCount}</span>
                      <button type="button" className="btn btn-sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Next</button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
