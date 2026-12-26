import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Check,
  Cloud,
  CloudOff,
  Columns3,
  Copy,
  Download,
  FileSpreadsheet,
  Filter,
  FolderCog,
  Moon,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_PARSE_OPTIONS,
  DEFAULT_TRANSFORMS,
  SAMPLE_OUTPUTS,
  applyHeaderTransform,
  applyTransforms,
  hasActiveTransforms,
  inferColumnType,
  parseTextToSheet,
  profileColumn,
  serializeDelimited,
  serializeJson,
  type ColumnType,
  type ConvertPreset,
  type FormatMode,
  type ParseOptions,
  type ParsedSheetData,
  type TransformPipeline,
} from './parser';
import { buildXlsxBuffer } from './xlsxExport';
import { getOrCreateClientId, useConvertPresetSync, type VaultRecordEnvelope } from './vaultSync';

type ConvertTab = 'convert' | 'columns' | 'clean' | 'presets' | 'settings';
type ThemeMode = 'dark' | 'light' | 'system';

const TAB_LIST: Array<{ id: ConvertTab; label: string }> = [
  { id: 'convert', label: 'Convert' },
  { id: 'columns', label: 'Columns & Types' },
  { id: 'clean', label: 'Clean & Transform' },
  { id: 'presets', label: 'Workbook & Presets' },
  { id: 'settings', label: 'Settings' },
];

const PRESET_STORAGE_KEY = 'harsh-convert-presets-v1';
const HISTORY_STORAGE_KEY = 'harsh-convert-history-v1';
const THEME_STORAGE_KEY = 'harsh-theme';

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

interface SheetOverride {
  sheetName?: string;
  columnOrder?: number[];
  headers?: string[];
  columnTypes?: ColumnType[];
  includedColumns?: boolean[];
  rows?: string[][];
}

interface ExportLogEntry {
  id: string;
  timestamp: string;
  filename: string;
  format: 'xlsx' | 'csv' | 'tsv' | 'json';
  sheetCount: number;
  rowCount: number;
  colCount: number;
}

type PresetEnvelopeMap = Record<string, VaultRecordEnvelope<Record<string, unknown>>>;

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function readTabFromHash(): ConvertTab {
  const h = window.location.hash.replace(/^#/, '');
  return TAB_LIST.some((t) => t.id === h) ? (h as ConvertTab) : 'convert';
}

function loadPresets(): PresetEnvelopeMap {
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PresetEnvelopeMap) : {};
  } catch {
    return {};
  }
}

function loadHistory(): ExportLogEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ExportLogEntry[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore
  }
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'system') {
    return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return mode;
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function formatStat(val: number | undefined): string {
  if (val === undefined || !Number.isFinite(val)) return '—';
  if (Math.abs(val) > 0 && (Math.abs(val) < 0.001 || Math.abs(val) >= 1_000_000)) {
    return val.toExponential(2);
  }
  return Number.isInteger(val) ? val.toLocaleString() : val.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

function reorder<T>(arr: T[], from: number, to: number): T[] {
  const copy = [...arr];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

export function App() {
  const clientIdRef = useRef(getOrCreateClientId('harsh-convert-client-id-v1'));
  const [activeTab, setActiveTab] = useState<ConvertTab>(readTabFromHash);
  const [presetMap, setPresetMap] = useState<PresetEnvelopeMap>(loadPresets);
  const presetMapRef = useRef(presetMap);
  presetMapRef.current = presetMap;
  const [history, setHistory] = useState<ExportLogEntry[]>(loadHistory);

  const [themeMode, setThemeMode] = useState<ThemeMode>(loadThemeMode);
  const [sources, setSources] = useState<SourceInput[]>([]);
  const [pasteText, setPasteText] = useState('');
  const [pasteName, setPasteName] = useState('pasted_output.txt');

  const [options, setOptions] = useState<ParseOptions>(DEFAULT_PARSE_OPTIONS);
  const [transforms, setTransforms] = useState<TransformPipeline>(DEFAULT_TRANSFORMS);
  const [freezeHeader, setFreezeHeader] = useState(true);
  const [autoFilter, setAutoFilter] = useState(true);
  const [zebraStriping, setZebraStriping] = useState(true);
  const [autoFitWidths, setAutoFitWidths] = useState(true);
  const [includeSummary, setIncludeSummary] = useState(true);
  const [combineIntoOneSheet, setCombineIntoOneSheet] = useState(false);
  const [headerTheme, setHeaderTheme] = useState<'cobalt' | 'slate' | 'emerald' | 'minimal'>('cobalt');
  const [workbookName, setWorkbookName] = useState('');

  const [sheetOverrides, setSheetOverrides] = useState<Record<string, SheetOverride>>({});
  const [activeSourceId, setActiveSourceId] = useState<string>('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [filterText, setFilterText] = useState('');
  const [sortState, setSortState] = useState<{ col: number; dir: 'asc' | 'desc' } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renamingPresetName, setRenamingPresetName] = useState('');

  useEffect(() => {
    const onHash = () => setActiveTab(readTabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(themeMode);
    };
    apply();
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // ignore
    }
    if (themeMode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);

  const navigateTab = (tab: ConvertTab) => {
    setActiveTab(tab);
    if (window.location.hash !== `#${tab}`) {
      window.history.replaceState(null, '', `#${tab}`);
    }
  };

  const persistPresets = useCallback((next: PresetEnvelopeMap) => {
    presetMapRef.current = next;
    setPresetMap(next);
    try {
      localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(next));
    } catch {
      setStatusMsg('Could not save preset locally.');
    }
  }, []);

  const recordExport = useCallback((entry: Omit<ExportLogEntry, 'id' | 'timestamp'>) => {
    const full: ExportLogEntry = {
      id: uid('exp'),
      timestamp: new Date().toISOString(),
      ...entry,
    };
    setHistory((prev) => {
      const next = [full, ...prev].slice(0, 50);
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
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

  // Step 1: Parse + apply column order / rename / type / include / edited rows overrides
  const baseSheets = useMemo<ParsedSheetData[]>(() => {
    const usedNames = new Set<string>();
    return sources.map((src) => {
      const base = parseTextToSheet(src.text, src.name, options, src.id, usedNames);
      const ov = sheetOverrides[src.id];
      if (!ov) return base;
      const colCount = base.headers.length;
      const validOrder = ov.columnOrder && ov.columnOrder.length === colCount && ov.columnOrder.every((i) => i >= 0 && i < colCount)
        ? ov.columnOrder
        : base.headers.map((_, i) => i);
      const rawHeaders = ov.headers && ov.headers.length === colCount ? ov.headers : base.headers;
      const rawTypes = ov.columnTypes && ov.columnTypes.length === colCount ? ov.columnTypes : base.columnTypes;
      const rawInc = ov.includedColumns && ov.includedColumns.length === colCount ? ov.includedColumns : base.includedColumns;
      const rawRows = ov.rows && ov.rows.length === base.rows.length ? ov.rows : base.rows;

      return {
        ...base,
        sheetName: ov.sheetName ?? base.sheetName,
        headers: validOrder.map((i) => rawHeaders[i]),
        columnTypes: validOrder.map((i) => rawTypes[i]),
        includedColumns: validOrder.map((i) => rawInc[i]),
        rows: rawRows.map((r) => validOrder.map((i) => r[i] ?? '')),
      };
    });
  }, [sources, options, sheetOverrides]);

  // Step 2: Apply non-destructive transform pipeline to every sheet
  const transformResults = useMemo(
    () => baseSheets.map((s) => applyTransforms(s, transforms)),
    [baseSheets, transforms],
  );

  const finalSheets = useMemo(() => transformResults.map((r) => r.sheet), [transformResults]);

  const activeIdx = useMemo(() => {
    const found = baseSheets.findIndex((s) => s.id === activeSourceId);
    return found >= 0 ? found : 0;
  }, [baseSheets, activeSourceId]);

  const activeBaseSheet = baseSheets[activeIdx] ?? null;
  const activeTransform = transformResults[activeIdx] ?? null;
  const activeSheet = activeTransform?.sheet ?? null;
  const transformsActive = hasActiveTransforms(transforms);

  const activeColumnProfiles = useMemo(() => {
    if (!activeSheet) return [];
    return activeSheet.headers.map((h, idx) =>
      profileColumn(h, idx, activeSheet.rows.map((r) => r[idx] ?? ''), activeSheet.columnTypes[idx] ?? 'auto'),
    );
  }, [activeSheet]);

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
    setSortState(null);
    setStatusMsg(`Loaded ${additions.length} file${additions.length === 1 ? '' : 's'} locally — zero data uploaded.`);
  };

  const addPasted = () => {
    if (!pasteText.trim()) return;
    const item: SourceInput = { id: uid('src'), name: pasteName.trim() || 'output.txt', text: pasteText };
    setSources((prev) => [...prev, item]);
    setActiveSourceId(item.id);
    setPasteText('');
    setPage(0);
    setSortState(null);
  };

  const loadSample = (key: keyof typeof SAMPLE_OUTPUTS) => {
    const sample = SAMPLE_OUTPUTS[key];
    const item: SourceInput = { id: uid('src'), name: sample.name, text: sample.text };
    setSources((prev) => [...prev, item]);
    setActiveSourceId(item.id);
    setPage(0);
    setSortState(null);
  };

  const removeSource = (id: string) => {
    setSources((prev) => prev.filter((s) => s.id !== id));
    setSheetOverrides((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    if (activeSourceId === id) setActiveSourceId('');
    setSortState(null);
  };

  const moveSource = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= sources.length) return;
    setSources((prev) => reorder(prev, index, target));
  };

  // Helpers to map active base-sheet edits back into un-reordered raw slot indices
  const getOrderForSource = (srcId: string, colCount: number): number[] => {
    const ov = sheetOverrides[srcId]?.columnOrder;
    return ov && ov.length === colCount ? ov : Array.from({ length: colCount }, (_, i) => i);
  };

  const updateBaseOverride = (sheet: ParsedSheetData, patch: Partial<SheetOverride>) => {
    setSheetOverrides((prev) => ({
      ...prev,
      [sheet.id]: { ...prev[sheet.id], ...patch },
    }));
  };

  const updateBaseColumnField = (
    sheet: ParsedSheetData,
    displayIdx: number,
    field: 'headers' | 'columnTypes' | 'includedColumns',
    value: string | ColumnType | boolean,
  ) => {
    const order = getOrderForSource(sheet.id, sheet.headers.length);
    const rawIdx = order[displayIdx];
    const prev = sheetOverrides[sheet.id];
    const current = prev?.[field] && prev[field]!.length === sheet.headers.length
      ? [...prev[field]!]
      : order.reduce((acc, oIdx, dIdx) => {
        acc[oIdx] = (sheet[field] as Array<string | ColumnType | boolean>)[dIdx];
        return acc;
      }, new Array<string | ColumnType | boolean>(sheet.headers.length));
    current[rawIdx] = value;
    updateBaseOverride(sheet, { [field]: current } as Partial<SheetOverride>);
  };

  const moveBaseColumn = (sheet: ParsedSheetData, from: number, delta: -1 | 1) => {
    const to = from + delta;
    if (to < 0 || to >= sheet.headers.length) return;
    const order = getOrderForSource(sheet.id, sheet.headers.length);
    updateBaseOverride(sheet, { columnOrder: reorder(order, from, to) });
    setSortState(null);
  };

  const bulkUpdateBaseHeaders = (sheet: ParsedSheetData, mode: 'trim' | 'snake' | 'title') => {
    const order = getOrderForSource(sheet.id, sheet.headers.length);
    const nextHeaders = new Array<string>(sheet.headers.length);
    sheet.headers.forEach((h, dIdx) => {
      nextHeaders[order[dIdx]] = applyHeaderTransform(h, mode);
    });
    updateBaseOverride(sheet, { headers: nextHeaders });
    setStatusMsg(`Updated ${sheet.headers.length} headers (${mode}).`);
  };

  const bulkUpdateBaseTypes = (sheet: ParsedSheetData, mode: 'text' | 'auto') => {
    const order = getOrderForSource(sheet.id, sheet.headers.length);
    const nextTypes = new Array<ColumnType>(sheet.headers.length);
    sheet.headers.forEach((_, dIdx) => {
      const vals = sheet.rows.map((r) => r[dIdx] ?? '');
      nextTypes[order[dIdx]] = mode === 'text' ? 'text' : inferColumnType(vals);
    });
    updateBaseOverride(sheet, { columnTypes: nextTypes });
    setStatusMsg(mode === 'text' ? 'Forced all base columns to text.' : 'Re-inferred all base column types.');
  };

  const includeAllColumns = (sheet: ParsedSheetData, value: boolean) => {
    updateBaseOverride(sheet, { includedColumns: sheet.headers.map(() => value) });
  };

  const editCellValue = (displayRowIdx: number, displayColIdx: number, value: string) => {
    if (!activeBaseSheet || !activeTransform) return;
    if (activeTransform.derivedColFlags[displayColIdx]) return;
    // Map transformed display column index back to base sheet column index if split replaced original
    if (transforms.splitCol >= 0 && !transforms.splitKeepOriginal) {
      setStatusMsg('Inline cell edits are paused while Split replaces the original column. Toggle "Keep original column" or edit in raw mode.');
      return;
    }
    if (displayColIdx >= activeBaseSheet.headers.length) return;
    const baseRowIdx = activeTransform.sourceRowIndices[displayRowIdx];
    if (baseRowIdx === undefined || baseRowIdx < 0) return;

    const order = getOrderForSource(activeBaseSheet.id, activeBaseSheet.headers.length);
    const rawColIdx = order[displayColIdx];
    const prevRows = sheetOverrides[activeBaseSheet.id]?.rows;
    const baseRows = prevRows && prevRows.length === activeBaseSheet.rows.length
      ? prevRows.map((r) => [...r])
      : activeBaseSheet.rows.map((r) => {
        const raw = new Array<string>(activeBaseSheet.headers.length).fill('');
        order.forEach((oIdx, dIdx) => { raw[oIdx] = r[dIdx] ?? ''; });
        return raw;
      });
    baseRows[baseRowIdx][rawColIdx] = value;
    updateBaseOverride(activeBaseSheet, { rows: baseRows });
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
      zebraStriping,
      autoFitWidths,
      includeSummary,
      headerTheme,
      combineIntoOneSheet,
      transforms,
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

  const applyPreset = (p: ConvertPreset) => {
    setOptions(p.options);
    setFreezeHeader(p.freezeHeader);
    setAutoFilter(p.autoFilter);
    setZebraStriping(p.zebraStriping ?? true);
    setAutoFitWidths(p.autoFitWidths ?? true);
    setIncludeSummary(p.includeSummary);
    setHeaderTheme(p.headerTheme);
    if (p.combineIntoOneSheet !== undefined) setCombineIntoOneSheet(p.combineIntoOneSheet);
    if (p.transforms) setTransforms({ ...DEFAULT_TRANSFORMS, ...p.transforms });
    setSheetOverrides({});
    setStatusMsg(`Applied preset "${p.name}".`);
  };

  const saveRenamedPreset = (preset: ConvertPreset) => {
    const name = renamingPresetName.trim();
    if (!name) return;
    const updated: ConvertPreset = { ...preset, name };
    const prev = presetMapRef.current[preset.id];
    const env: VaultRecordEnvelope<Record<string, unknown>> = {
      schemaVersion: 1,
      id: preset.id,
      updatedAtMs: Math.max(Date.now(), (prev?.updatedAtMs ?? 0) + 1),
      clientId: clientIdRef.current,
      deleted: false,
      data: updated as unknown as Record<string, unknown>,
    };
    persistPresets({ ...presetMapRef.current, [preset.id]: env });
    void sync.pushPreset(env);
    setRenamingPresetId(null);
    setRenamingPresetName('');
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

  const exportPresetsJson = () => {
    downloadBlob(
      'convert-presets.json',
      new Blob([JSON.stringify({ app: 'harsh.bet/convert', exportedAt: new Date().toISOString(), presets }, null, 2)], {
        type: 'application/json',
      }),
    );
    setStatusMsg(`Exported ${presets.length} preset${presets.length === 1 ? '' : 's'}.`);
  };

  const importPresetsJson = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { presets?: ConvertPreset[] } | ConvertPreset[];
      const list = Array.isArray(parsed) ? parsed : parsed.presets ?? [];
      if (!Array.isArray(list) || list.length === 0) {
        setStatusMsg('No presets found in that JSON file.');
        return;
      }
      const next = { ...presetMapRef.current };
      for (const raw of list) {
        if (!raw || typeof raw.name !== 'string' || !raw.options) continue;
        const id = raw.id || uid('pre');
        const env: VaultRecordEnvelope<Record<string, unknown>> = {
          schemaVersion: 1,
          id,
          updatedAtMs: Date.now(),
          clientId: clientIdRef.current,
          deleted: false,
          data: { ...raw, id } as unknown as Record<string, unknown>,
        };
        next[id] = env;
        void sync.pushPreset(env);
      }
      persistPresets(next);
      setStatusMsg(`Imported ${list.length} preset${list.length === 1 ? '' : 's'}.`);
    } catch {
      setStatusMsg('Invalid preset JSON file.');
    }
  };

  const handleExportXlsx = async () => {
    if (finalSheets.length === 0) return;
    setExporting(true);
    try {
      const buffer = await buildXlsxBuffer({
        sheets: finalSheets,
        combineIntoOneSheet,
        freezeHeader,
        autoFilter,
        zebraStriping,
        autoFitWidths,
        includeSummary,
        headerTheme,
      });
      const fallbackBase = finalSheets.length === 1 ? finalSheets[0].sheetName : 'converted_workbook';
      const cleanCustom = workbookName.trim().replace(/\.xlsx$/i, '').replace(/[:\\/?*[\]]/g, '_');
      const base = cleanCustom || fallbackBase;
      const filename = `${base}.xlsx`;
      downloadBlob(
        filename,
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      );
      const totalRows = finalSheets.reduce((s, sh) => s + sh.rows.length, 0);
      const maxCols = Math.max(0, ...finalSheets.map((sh) => sh.includedColumns.filter(Boolean).length));
      recordExport({ filename, format: 'xlsx', sheetCount: finalSheets.length, rowCount: totalRows, colCount: maxCols });
      setStatusMsg(`Downloaded ${filename} (${totalRows.toLocaleString()} rows across ${finalSheets.length} sheet${finalSheets.length === 1 ? '' : 's'}).`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportFlat = (format: 'csv' | 'tsv' | 'json') => {
    if (!activeSheet) return;
    const filename = `${activeSheet.sheetName}.${format}`;
    if (format === 'json') {
      downloadBlob(filename, new Blob([serializeJson(activeSheet)], { type: 'application/json' }));
    } else {
      const delim = format === 'csv' ? ',' : '\t';
      const mime = format === 'csv' ? 'text/csv' : 'text/tab-separated-values';
      downloadBlob(filename, new Blob([serializeDelimited(activeSheet, delim)], { type: mime }));
    }
    recordExport({
      filename,
      format,
      sheetCount: 1,
      rowCount: activeSheet.rows.length,
      colCount: activeSheet.includedColumns.filter(Boolean).length,
    });
    setStatusMsg(`Downloaded ${filename}.`);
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

  const toggleSort = (colIdx: number) => {
    setSortState((prev) => {
      if (!prev || prev.col !== colIdx) return { col: colIdx, dir: 'asc' };
      if (prev.dir === 'asc') return { col: colIdx, dir: 'desc' };
      return null;
    });
    setPage(0);
  };

  const filteredSortedRows = useMemo(() => {
    if (!activeSheet) return [];
    const q = filterText.trim().toLowerCase();
    let list = activeSheet.rows.map((cells, idx) => ({ idx, cells }));
    if (q) {
      list = list.filter(({ cells }) => cells.some((c) => c.toLowerCase().includes(q)));
    }
    if (sortState && sortState.col < activeSheet.headers.length) {
      const col = sortState.col;
      const mult = sortState.dir === 'asc' ? 1 : -1;
      const colType = activeSheet.columnTypes[col];
      const numeric = colType === 'integer' || colType === 'decimal' || colType === 'scientific' || colType === 'currency' || colType === 'percent';
      list = [...list].sort((a, b) => {
        const av = (a.cells[col] ?? '').trim();
        const bv = (b.cells[col] ?? '').trim();
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;
        if (numeric) {
          const an = Number(av.replace(/[$,%\s]/g, ''));
          const bn = Number(bv.replace(/[$,%\s]/g, ''));
          if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * mult;
        }
        return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * mult;
      });
    }
    return list;
  }, [activeSheet, filterText, sortState]);

  const pageCount = Math.max(1, Math.ceil(filteredSortedRows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filteredSortedRows.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const storageBytes = useMemo(() => {
    try {
      const p = localStorage.getItem(PRESET_STORAGE_KEY)?.length ?? 0;
      const h = localStorage.getItem(HISTORY_STORAGE_KEY)?.length ?? 0;
      return p + h;
    } catch {
      return 0;
    }
  }, [presetMap, history]);

  const renderEmptyTabPrompt = (title: string, desc: string) => (
    <div className="empty-state">
      <div style={{ fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>{title}</div>
      <div className="muted-tiny" style={{ marginBottom: 14 }}>{desc}</div>
      <div className="row-gap" style={{ justifyContent: 'center' }}>
        <button type="button" className="btn btn-accent btn-sm" onClick={() => navigateTab('convert')}>Go to Convert</button>
        <button type="button" className="btn btn-sm" onClick={() => { loadSample('hpc'); navigateTab('convert'); }}>Load Slurm sample</button>
        <button type="button" className="btn btn-sm" onClick={() => { loadSample('jsonl'); navigateTab('convert'); }}>Load JSONL sample</button>
      </div>
    </div>
  );

  const sheetSelectorStrip = parsedSheetTabs();
  function parsedSheetTabs() {
    if (finalSheets.length === 0) return null;
    return (
      <div className="sheet-tabs">
        {finalSheets.map((sh) => (
          <button
            key={sh.id}
            type="button"
            className={`sheet-tab ${activeSheet?.id === sh.id ? 'active' : ''}`}
            onClick={() => { setActiveSourceId(sh.id); setPage(0); setSortState(null); }}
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
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true"><FileSpreadsheet size={18} /></div>
          <div>
            <h1 className="brand-title">Convert</h1>
            <p className="brand-sub">.txt, .tsv, .log, Markdown &amp; JSONL → styled .xlsx</p>
          </div>
          <a href="/apps/" className="back-apps">Apps</a>
          <a href="/convert/documentation/" className="back-apps" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <BookOpen size={13} /> Help
          </a>
        </div>

        <div className="row-gap">
          <span className="chip chip-free" title="Files are parsed and converted entirely in browser RAM — zero server cost, zero uploads.">
            <ShieldCheck size={13} /> 100% Local · Free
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
          <button
            type="button"
            className="icon-btn"
            onClick={() => setThemeMode(resolveTheme(themeMode) === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle theme"
          >
            {resolveTheme(themeMode) === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </header>

      <nav className="tabs" aria-label="Convert sections">
        {TAB_LIST.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab ${activeTab === t.id ? 'active' : ''}`}
            onClick={() => navigateTab(t.id)}
          >
            {t.id === 'convert' && <FileSpreadsheet size={15} />}
            {t.id === 'columns' && <Columns3 size={15} />}
            {t.id === 'clean' && <Filter size={15} />}
            {t.id === 'presets' && <FolderCog size={15} />}
            {t.id === 'settings' && <Settings size={15} />}
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {statusMsg && (
        <div className="banner">
          <span>{statusMsg}</span>
          <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setStatusMsg(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* TAB 1: CONVERT */}
      {activeTab === 'convert' && (
        <>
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
              <div style={{ fontWeight: 700, marginBottom: 4 }}>Drop one or multiple .txt / .log / .out / .tsv / .csv / .md / .jsonl files</div>
              <div className="muted-tiny" style={{ marginBottom: 14 }}>
                Multiple files become separate Excel sheets automatically (or combine into one in Workbook &amp; Presets). Nothing leaves your device.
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
                <button type="button" className="btn btn-sm" onClick={() => loadSample('hpc')}>Sample: Slurm</button>
                <button type="button" className="btn btn-sm" onClick={() => loadSample('stats')}>Sample: Stats TSV</button>
                <button type="button" className="btn btn-sm" onClick={() => loadSample('kv')}>Sample: Key-value</button>
                <button type="button" className="btn btn-sm" onClick={() => loadSample('jsonl')}>Sample: JSONL</button>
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
                  <input className="input" style={{ width: 220 }} value={pasteName} onChange={(e) => setPasteName(e.target.value)} placeholder="Sheet filename.txt" />
                  <button type="button" className="btn btn-accent btn-sm" onClick={addPasted} disabled={!pasteText.trim()}>
                    <Plus size={13} /> Parse text
                  </button>
                </div>
              </div>
            </details>
          </div>

          {finalSheets.length > 0 && (
            <div className="layout-2">
              <aside className="card" style={{ margin: 0 }}>
                <h2 className="card-title">Quick Parse Controls</h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label className="field">
                    <span>Format / Delimiter</span>
                    <select className="select" value={options.format} onChange={(e) => { setOptions((o) => ({ ...o, format: e.target.value as FormatMode })); setSheetOverrides({}); }}>
                      {FORMAT_OPTIONS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                  </label>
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
                      <span className="muted-tiny">Comment prefix</span>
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

                  <hr className="divider" />
                  <div className="row-between">
                    <span className="muted-tiny">Transform rules</span>
                    <button type="button" className="btn btn-sm" onClick={() => navigateTab('clean')}>
                      {transformsActive ? 'Edit rules' : 'Add rules'}
                    </button>
                  </div>
                  <div className="row-between">
                    <span className="muted-tiny">Schema &amp; profiling</span>
                    <button type="button" className="btn btn-sm" onClick={() => navigateTab('columns')}>
                      Open Columns
                    </button>
                  </div>
                </div>
              </aside>

              <div className="card" style={{ margin: 0, minWidth: 0 }}>
                {sheetSelectorStrip}

                {activeSheet && activeBaseSheet && (
                  <>
                    <div className="row-between" style={{ marginBottom: 12 }}>
                      <div className="row-gap">
                        <span className="chip chip-info">Detected: {activeSheet.detectedFormat.toUpperCase()} ({activeSheet.confidence})</span>
                        <span className="chip tnum">{activeSheet.rows.length} rows × {activeSheet.headers.length} cols</span>
                        {activeSheet.skippedLines > 0 && <span className="chip tnum">{activeSheet.skippedLines} skipped</span>}
                        {transformsActive && <span className="chip chip-warn">Transforms active</span>}
                      </div>
                      <div className="row-gap">
                        <button type="button" className="btn btn-sm" onClick={() => void handleCopyTsv()}>
                          {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy TSV'}
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => handleExportFlat('csv')}>.csv</button>
                        <button type="button" className="btn btn-sm" onClick={() => handleExportFlat('tsv')}>.tsv</button>
                        <button type="button" className="btn btn-sm" onClick={() => handleExportFlat('json')}>.json</button>
                        <button type="button" className="btn btn-primary" onClick={() => void handleExportXlsx()} disabled={exporting}>
                          <Download size={15} /> {exporting ? 'Building…' : finalSheets.length > 1 && !combineIntoOneSheet ? `Download .xlsx (${finalSheets.length} sheets)` : 'Download .xlsx'}
                        </button>
                      </div>
                    </div>

                    <div className="row-between" style={{ marginBottom: 10 }}>
                      <div className="row-gap">
                        <label className="muted-tiny">Sheet name:</label>
                        <input
                          className="input"
                          style={{ width: 175 }}
                          value={activeBaseSheet.sheetName}
                          onChange={(e) => updateBaseOverride(activeBaseSheet, { sheetName: e.target.value.slice(0, 31) })}
                        />
                      </div>
                      <div className="row-gap">
                        <div style={{ position: 'relative' }}>
                          <Search size={13} style={{ position: 'absolute', left: 9, top: 9, color: 'var(--muted)' }} />
                          <input
                            className="input"
                            style={{ paddingLeft: 28, width: 195 }}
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
                              const isDerived = activeTransform?.derivedColFlags[cIdx] ?? false;
                              const isSorted = sortState?.col === cIdx;
                              return (
                                <th key={cIdx} className={inc ? '' : 'excluded'}>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 120 }}>
                                    <div className="row-between" style={{ flexWrap: 'nowrap', gap: 4 }}>
                                      <span style={{ fontWeight: 700, fontSize: '0.79rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {h} {isDerived && <span className="muted-tiny">(derived)</span>}
                                      </span>
                                      <button
                                        type="button"
                                        className={`sort-btn ${isSorted ? 'active' : ''}`}
                                        onClick={() => toggleSort(cIdx)}
                                        title="Sort column"
                                      >
                                        {isSorted ? (sortState.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} />}
                                      </button>
                                    </div>
                                    <div className="row-between" style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>
                                      <span>{activeSheet.columnTypes[cIdx]}</span>
                                      {!inc && <span>hidden</span>}
                                    </div>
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
                              {activeSheet.headers.map((_, cIdx) => {
                                const isDerived = activeTransform?.derivedColFlags[cIdx] ?? false;
                                return (
                                  <td key={cIdx} className={activeSheet.includedColumns[cIdx] ? '' : 'excluded'}>
                                    <input
                                      className="cell-input"
                                      value={cells[cIdx] ?? ''}
                                      readOnly={isDerived}
                                      title={isDerived ? 'Derived by transform rule — edit source column or rule.' : undefined}
                                      onChange={(e) => editCellValue(idx, cIdx, e.target.value)}
                                    />
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {pageCount > 1 && (
                      <div className="row-between" style={{ marginTop: 10 }}>
                        <span className="muted-tiny tnum">
                          Showing {safePage * pageSize + 1}–{Math.min(filteredSortedRows.length, (safePage + 1) * pageSize)} of {filteredSortedRows.length} rows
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
        </>
      )}

      {/* TAB 2: COLUMNS & TYPES */}
      {activeTab === 'columns' && (
        activeBaseSheet && activeSheet ? (
          <>
            {sheetSelectorStrip}
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Base Columns</div>
                <div className="kpi-value">{activeBaseSheet.headers.length}</div>
                <div className="kpi-sub">{activeBaseSheet.includedColumns.filter(Boolean).length} included</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Output Columns</div>
                <div className="kpi-value">{activeSheet.headers.length}</div>
                <div className="kpi-sub">{transformsActive ? 'Includes active transforms' : 'Matches base schema'}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Rows Profiled</div>
                <div className="kpi-value">{activeSheet.rows.length.toLocaleString()}</div>
                <div className="kpi-sub">{activeSheet.detectedFormat.toUpperCase()}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Leading-Zero IDs</div>
                <div className="kpi-value">
                  {activeColumnProfiles.filter((p) => p.leadingZeroCount > 0).length}
                </div>
                <div className="kpi-sub">Columns kept safe as text</div>
              </div>
            </div>

            <div className="card">
              <div className="row-between" style={{ marginBottom: 12 }}>
                <div>
                  <h2 className="card-title">Schema Editor</h2>
                  <p className="muted-tiny" style={{ margin: 0 }}>Reorder, rename, include/exclude, or override Excel types on base columns.</p>
                </div>
                <div className="row-gap">
                  <button type="button" className="btn btn-sm" onClick={() => includeAllColumns(activeBaseSheet, true)}>Include all</button>
                  <button type="button" className="btn btn-sm" onClick={() => bulkUpdateBaseTypes(activeBaseSheet, 'text')}>Force all text</button>
                  <button type="button" className="btn btn-sm" onClick={() => bulkUpdateBaseTypes(activeBaseSheet, 'auto')}>Auto-infer all</button>
                  <button type="button" className="btn btn-sm" onClick={() => bulkUpdateBaseHeaders(activeBaseSheet, 'trim')}>Trim</button>
                  <button type="button" className="btn btn-sm" onClick={() => bulkUpdateBaseHeaders(activeBaseSheet, 'snake')}>snake_case</button>
                  <button type="button" className="btn btn-sm" onClick={() => bulkUpdateBaseHeaders(activeBaseSheet, 'title')}>Title Case</button>
                </div>
              </div>

              <div className="table-wrap" style={{ maxHeight: 400 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Export</th>
                      <th>Header Name</th>
                      <th>Excel Type</th>
                      <th>Sample Values</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeBaseSheet.headers.map((h, idx) => (
                      <tr key={idx}>
                        <td>
                          <div className="row-gap" style={{ gap: 4, flexWrap: 'nowrap' }}>
                            <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} disabled={idx === 0} onClick={() => moveBaseColumn(activeBaseSheet, idx, -1)} aria-label="Move column up"><ArrowUp size={12} /></button>
                            <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} disabled={idx === activeBaseSheet.headers.length - 1} onClick={() => moveBaseColumn(activeBaseSheet, idx, 1)} aria-label="Move column down"><ArrowDown size={12} /></button>
                          </div>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={activeBaseSheet.includedColumns[idx]}
                            onChange={(e) => updateBaseColumnField(activeBaseSheet, idx, 'includedColumns', e.target.checked)}
                          />
                        </td>
                        <td>
                          <input
                            className="input"
                            style={{ minWidth: 160, width: '100%', padding: '4px 7px' }}
                            value={h}
                            onChange={(e) => updateBaseColumnField(activeBaseSheet, idx, 'headers', e.target.value)}
                          />
                        </td>
                        <td>
                          <select
                            className="select"
                            style={{ padding: '4px 7px' }}
                            value={activeBaseSheet.columnTypes[idx]}
                            onChange={(e) => updateBaseColumnField(activeBaseSheet, idx, 'columnTypes', e.target.value as ColumnType)}
                          >
                            {TYPE_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </td>
                        <td className="muted-tiny" style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {activeBaseSheet.rows.slice(0, 3).map((r) => r[idx] || '∅').join(' · ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <h2 className="card-title">Live Column Profiling</h2>
              <p className="muted-tiny" style={{ marginTop: 0 }}>Computed on the transformed output that lands in your Excel workbook.</p>
              <div className="table-wrap" style={{ maxHeight: 460 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Column</th>
                      <th>Type</th>
                      <th>Missing</th>
                      <th>Unique</th>
                      <th>Min</th>
                      <th>Max</th>
                      <th>Mean</th>
                      <th>Median</th>
                      <th>Flags / Top Samples</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeColumnProfiles.map((p) => {
                      const isDerived = activeTransform?.derivedColFlags[p.index] ?? false;
                      return (
                        <tr key={p.index}>
                          <td style={{ fontWeight: 600 }}>
                            {p.name} {isDerived && <span className="chip chip-info" style={{ marginLeft: 4 }}>Derived</span>}
                          </td>
                          <td><span className="chip">{p.type}</span></td>
                          <td className="tnum">{p.missingCount} ({p.missingPct.toFixed(1)}%)</td>
                          <td className="tnum">{p.uniqueCount.toLocaleString()}</td>
                          <td className="tnum">{formatStat(p.min)}</td>
                          <td className="tnum">{formatStat(p.max)}</td>
                          <td className="tnum">{formatStat(p.mean)}</td>
                          <td className="tnum">{formatStat(p.median)}</td>
                          <td className="muted-tiny">
                            {p.leadingZeroCount > 0 && <span className="chip chip-warn" style={{ marginRight: 6 }}>{p.leadingZeroCount} leading-zero</span>}
                            {p.topSamples.map((s) => `${s.value} (${s.count})`).join(', ') || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          renderEmptyTabPrompt('Load a file to edit columns', 'Once a text file or sample is loaded, you can reorder columns, bulk-format headers, and inspect live statistics.')
        )
      )}

      {/* TAB 3: CLEAN & TRANSFORM */}
      {activeTab === 'clean' && (
        activeSheet && activeTransform ? (
          <>
            {sheetSelectorStrip}
            {activeTransform.error && (
              <div className="banner danger">
                <span>{activeTransform.error}</span>
              </div>
            )}
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Rows (Before → After)</div>
                <div className="kpi-value">{activeTransform.origRowCount} → {activeSheet.rows.length}</div>
                <div className="kpi-sub">
                  {activeTransform.removedByDrop + activeTransform.removedByKeep + activeTransform.removedByDedupe} removed
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Columns (Before → After)</div>
                <div className="kpi-value">{activeTransform.origColCount} → {activeSheet.headers.length}</div>
                <div className="kpi-sub">+{activeTransform.splitAdded + activeTransform.mergeAdded} derived</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Cells Replaced</div>
                <div className="kpi-value">{activeTransform.replacedCells}</div>
                <div className="kpi-sub">Find &amp; replace matches</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Deduped Rows</div>
                <div className="kpi-value">{activeTransform.removedByDedupe}</div>
                <div className="kpi-sub">Drop: {activeTransform.removedByDrop} · Keep filter: {activeTransform.removedByKeep}</div>
              </div>
            </div>

            <div className="card">
              <div className="row-between" style={{ marginBottom: 12 }}>
                <div>
                  <h2 className="card-title">Non-Destructive Transform Rules</h2>
                  <p className="muted-tiny" style={{ margin: 0 }}>Rules run in order (Find/Replace → Drop → Keep → Dedupe → Split → Merge) without touching your source file.</p>
                </div>
                <button type="button" className="btn btn-sm" disabled={!transformsActive} onClick={() => setTransforms(DEFAULT_TRANSFORMS)}>
                  <RotateCcw size={13} /> Clear all rules
                </button>
              </div>

              <div className="grid-2">
                <div className="rule-card">
                  <strong>1. Find &amp; Replace</strong>
                  <label className="field">
                    <span>Target column</span>
                    <select className="select" value={transforms.findCol} onChange={(e) => setTransforms((t) => ({ ...t, findCol: Number(e.target.value) }))}>
                      <option value={-1}>All columns</option>
                      {activeBaseSheet?.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                    </select>
                  </label>
                  <div className="row-gap">
                    <input className="input" style={{ flex: 1 }} placeholder="Find (e.g. NA)" value={transforms.findText} onChange={(e) => setTransforms((t) => ({ ...t, findText: e.target.value }))} />
                    <input className="input" style={{ flex: 1 }} placeholder="Replace with" value={transforms.replaceText} onChange={(e) => setTransforms((t) => ({ ...t, replaceText: e.target.value }))} />
                  </div>
                  <label className="option-row">
                    <span className="muted-tiny">Use regular expression</span>
                    <input type="checkbox" checked={transforms.findUseRegex} onChange={(e) => setTransforms((t) => ({ ...t, findUseRegex: e.target.checked }))} />
                  </label>
                </div>

                <div className="rule-card">
                  <strong>2. Drop / Keep Matching Rows</strong>
                  <label className="field">
                    <span>Drop rows matching</span>
                    <input className="input" placeholder="e.g. FAILED or ^DEBUG" value={transforms.dropPattern} onChange={(e) => setTransforms((t) => ({ ...t, dropPattern: e.target.value }))} />
                  </label>
                  <label className="option-row">
                    <span className="muted-tiny">Drop uses regex</span>
                    <input type="checkbox" checked={transforms.dropUseRegex} onChange={(e) => setTransforms((t) => ({ ...t, dropUseRegex: e.target.checked }))} />
                  </label>
                  <label className="field">
                    <span>Keep only rows matching</span>
                    <input className="input" placeholder="e.g. COMPLETED" value={transforms.keepPattern} onChange={(e) => setTransforms((t) => ({ ...t, keepPattern: e.target.value }))} />
                  </label>
                  <label className="option-row">
                    <span className="muted-tiny">Keep uses regex</span>
                    <input type="checkbox" checked={transforms.keepUseRegex} onChange={(e) => setTransforms((t) => ({ ...t, keepUseRegex: e.target.checked }))} />
                  </label>
                </div>

                <div className="rule-card">
                  <strong>3. Deduplicate Rows</strong>
                  <label className="field">
                    <span>Mode</span>
                    <select className="select" value={transforms.dedupeMode} onChange={(e) => setTransforms((t) => ({ ...t, dedupeMode: e.target.value as TransformPipeline['dedupeMode'] }))}>
                      <option value="none">Off</option>
                      <option value="all">Exact match across all columns</option>
                      <option value="column">Unique by a single column</option>
                    </select>
                  </label>
                  {transforms.dedupeMode === 'column' && (
                    <label className="field">
                      <span>Key column</span>
                      <select className="select" value={transforms.dedupeCol} onChange={(e) => setTransforms((t) => ({ ...t, dedupeCol: Number(e.target.value) }))}>
                        {activeBaseSheet?.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                      </select>
                    </label>
                  )}
                </div>

                <div className="rule-card">
                  <strong>4. Split Column by Delimiter</strong>
                  <label className="field">
                    <span>Column to split</span>
                    <select className="select" value={transforms.splitCol} onChange={(e) => setTransforms((t) => ({ ...t, splitCol: Number(e.target.value) }))}>
                      <option value={-1}>Off</option>
                      {activeBaseSheet?.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                    </select>
                  </label>
                  <div className="option-row">
                    <span className="muted-tiny">Delimiter</span>
                    <input className="input" style={{ width: 90 }} value={transforms.splitDelim} onChange={(e) => setTransforms((t) => ({ ...t, splitDelim: e.target.value }))} />
                  </div>
                  <label className="option-row">
                    <span className="muted-tiny">Keep original column</span>
                    <input type="checkbox" checked={transforms.splitKeepOriginal} onChange={(e) => setTransforms((t) => ({ ...t, splitKeepOriginal: e.target.checked }))} />
                  </label>
                </div>

                <div className="rule-card">
                  <strong>5. Merge Two Columns</strong>
                  <div className="row-gap">
                    <select className="select" style={{ flex: 1 }} value={transforms.mergeColA} onChange={(e) => setTransforms((t) => ({ ...t, mergeColA: Number(e.target.value) }))}>
                      <option value={-1}>Column A (off)</option>
                      {activeBaseSheet?.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                    </select>
                    <select className="select" style={{ flex: 1 }} value={transforms.mergeColB} onChange={(e) => setTransforms((t) => ({ ...t, mergeColB: Number(e.target.value) }))}>
                      <option value={-1}>Column B (off)</option>
                      {activeBaseSheet?.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                    </select>
                  </div>
                  <div className="row-gap">
                    <input className="input" style={{ width: 100 }} placeholder="Separator" value={transforms.mergeSep} onChange={(e) => setTransforms((t) => ({ ...t, mergeSep: e.target.value }))} />
                    <input className="input" style={{ flex: 1 }} placeholder="New column name" value={transforms.mergeNewName} onChange={(e) => setTransforms((t) => ({ ...t, mergeNewName: e.target.value }))} />
                  </div>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <h2 className="card-title" style={{ margin: 0 }}>Result Preview (first 8 rows)</h2>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleExportXlsx()} disabled={exporting}>
                  <Download size={13} /> Download .xlsx
                </button>
              </div>
              <div className="table-wrap" style={{ maxHeight: 300 }}>
                <table>
                  <thead>
                    <tr>
                      <th className="rownum-col">#</th>
                      {activeSheet.headers.map((h, i) => <th key={i}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {activeSheet.rows.slice(0, 8).map((r, rIdx) => (
                      <tr key={rIdx}>
                        <td className="rownum-col tnum">{rIdx + 1}</td>
                        {activeSheet.headers.map((_, cIdx) => <td key={cIdx}>{r[cIdx] ?? ''}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          renderEmptyTabPrompt('Load a file to build transform rules', 'Deduplicate Slurm runs, drop noisy log lines with regex, replace NA values, or split and merge columns.')
        )
      )}

      {/* TAB 4: WORKBOOK & PRESETS */}
      {activeTab === 'presets' && (
        <div className="grid-2">
          <div>
            <div className="card">
              <h2 className="card-title">Workbook Polish &amp; Filename</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label className="field">
                  <span>Output filename (optional)</span>
                  <input className="input" placeholder="e.g. experiment_summary.xlsx" value={workbookName} onChange={(e) => setWorkbookName(e.target.value)} />
                </label>
                <label className="option-row">
                  <span>Freeze header row</span>
                  <input type="checkbox" checked={freezeHeader} onChange={(e) => setFreezeHeader(e.target.checked)} />
                </label>
                <label className="option-row">
                  <span>Enable AutoFilter</span>
                  <input type="checkbox" checked={autoFilter} onChange={(e) => setAutoFilter(e.target.checked)} />
                </label>
                <label className="option-row">
                  <span>Zebra striping on data rows</span>
                  <input type="checkbox" checked={zebraStriping} onChange={(e) => setZebraStriping(e.target.checked)} />
                </label>
                <label className="option-row">
                  <span>Auto-fit column widths</span>
                  <input type="checkbox" checked={autoFitWidths} onChange={(e) => setAutoFitWidths(e.target.checked)} />
                </label>
                <label className="option-row">
                  <span>Add Summary stats sheet</span>
                  <input type="checkbox" checked={includeSummary} onChange={(e) => setIncludeSummary(e.target.checked)} />
                </label>
                <label className="option-row">
                  <span>Combine all files into 1 sheet (<code>_source_file</code>)</span>
                  <input type="checkbox" checked={combineIntoOneSheet} onChange={(e) => setCombineIntoOneSheet(e.target.checked)} />
                </label>
                <label className="field">
                  <span>Header color theme</span>
                  <select className="select" value={headerTheme} onChange={(e) => setHeaderTheme(e.target.value as typeof headerTheme)}>
                    <option value="cobalt">Cobalt</option>
                    <option value="emerald">Emerald</option>
                    <option value="slate">Slate</option>
                    <option value="minimal">Minimal</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="card">
              <h2 className="card-title">Sheet Order</h2>
              {sources.length === 0 ? (
                <p className="muted-tiny" style={{ margin: 0 }}>No files loaded yet. Add files in the Convert tab to arrange worksheet order.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {finalSheets.map((sh, idx) => (
                    <div key={sh.id} className="row-between" style={{ padding: '7px 10px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid var(--rule)' }}>
                      <div>
                        <strong style={{ fontSize: '0.84rem' }}>{sh.sheetName}</strong>
                        <div className="muted-tiny">{sh.sourceName} · {sh.rows.length} rows</div>
                      </div>
                      <div className="row-gap" style={{ gap: 4 }}>
                        <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} disabled={idx === 0} onClick={() => moveSource(idx, -1)} aria-label="Move sheet up"><ArrowUp size={12} /></button>
                        <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} disabled={idx === sources.length - 1} onClick={() => moveSource(idx, 1)} aria-label="Move sheet down"><ArrowDown size={12} /></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div>
            <div className="card">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <h2 className="card-title" style={{ margin: 0 }}>Saved Presets (syncable)</h2>
                <div className="row-gap">
                  <button type="button" className="btn btn-sm" onClick={exportPresetsJson} disabled={presets.length === 0}>Export JSON</button>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    Import JSON
                    <input type="file" accept=".json,application/json" hidden onChange={(e) => { void importPresetsJson(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                </div>
              </div>
              <p className="muted-tiny" style={{ marginTop: 0 }}>Presets capture parse options, transform rules, and workbook polish — never raw file contents.</p>
              <div className="row-gap" style={{ marginBottom: 10 }}>
                <input className="input" style={{ flex: 1 }} placeholder="Preset name (e.g. Slurm runs)" value={newPresetName} onChange={(e) => setNewPresetName(e.target.value)} />
                <button type="button" className="btn btn-accent btn-sm" onClick={savePreset} disabled={!newPresetName.trim()}>
                  <Save size={13} /> Save
                </button>
              </div>
              {presets.length === 0 ? (
                <p className="muted-tiny" style={{ margin: 0 }}>No saved presets yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {presets.map((p) => (
                    <div key={p.id} className="row-between" style={{ padding: '7px 10px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid var(--rule)' }}>
                      {renamingPresetId === p.id ? (
                        <div className="row-gap" style={{ flex: 1 }}>
                          <input className="input" style={{ flex: 1, padding: '4px 7px' }} value={renamingPresetName} onChange={(e) => setRenamingPresetName(e.target.value)} />
                          <button type="button" className="btn btn-sm" onClick={() => saveRenamedPreset(p)}>Save</button>
                          <button type="button" className="btn btn-sm" onClick={() => setRenamingPresetId(null)}>Cancel</button>
                        </div>
                      ) : (
                        <>
                          <button type="button" className="btn btn-sm" style={{ flex: 1, justifyContent: 'flex-start' }} onClick={() => applyPreset(p)}>
                            {p.name} <span className="muted-tiny">({p.options.format}, {p.headerTheme})</span>
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => { setRenamingPresetId(p.id); setRenamingPresetName(p.name); }}>Rename</button>
                          <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => deletePreset(p.id)} aria-label="Delete preset"><Trash2 size={13} /></button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <h2 className="card-title" style={{ margin: 0 }}>Export History (Local Metadata Only)</h2>
                {history.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setHistory([]);
                      try { localStorage.removeItem(HISTORY_STORAGE_KEY); } catch { /* ignore */ }
                    }}
                  >
                    Clear log
                  </button>
                )}
              </div>
              {history.length === 0 ? (
                <p className="muted-tiny" style={{ margin: 0 }}>Exports are logged locally with filename, format, row/column counts, and timestamp — never raw cell data.</p>
              ) : (
                <div className="table-wrap" style={{ maxHeight: 280 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>File</th>
                        <th>Fmt</th>
                        <th>Sheets</th>
                        <th>Size</th>
                        <th>When</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((item) => (
                        <tr key={item.id}>
                          <td>{item.filename}</td>
                          <td><span className="chip">{item.format}</span></td>
                          <td className="tnum">{item.sheetCount}</td>
                          <td className="tnum">{item.rowCount}×{item.colCount}</td>
                          <td className="muted-tiny">{new Date(item.timestamp).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SETTINGS */}
      {activeTab === 'settings' && (
        <div className="grid-2">
          <div className="card">
            <h2 className="card-title">Appearance &amp; Documentation</h2>
            <label className="field" style={{ marginBottom: 12 }}>
              <span>Theme</span>
              <select className="select" value={themeMode} onChange={(e) => setThemeMode(e.target.value as ThemeMode)}>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">Match system</option>
              </select>
            </label>
            <p className="muted-tiny">
              Need reference documentation for delimiter detectors, transform order, or Excel type rules?
            </p>
            <a className="btn btn-sm" href="/convert/documentation/"><BookOpen size={13} /> Open Convert Documentation</a>
          </div>

          <div className="card">
            <h2 className="card-title">Zero-Cost Architecture &amp; Privacy</h2>
            <p className="muted-tiny" style={{ marginTop: 0 }}>
              Parsing and Excel workbook assembly run strictly in browser memory with <code>exceljs</code>. Raw files never leave your device and never touch Firebase Storage, keeping hosting costs at zero.
            </p>
            <div className="kpi-grid" style={{ marginBottom: 10 }}>
              <div className="kpi-card">
                <div className="kpi-label">Local Storage Used</div>
                <div className="kpi-value">{(storageBytes / 1024).toFixed(1)} KB</div>
                <div className="kpi-sub">{presets.length} presets · {history.length} log entries</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Owner-Vault Sync</div>
                <div className="kpi-value" style={{ fontSize: '1.05rem' }}>{sync.status}</div>
                <div className="kpi-sub">{sync.user ? 'Signed in (presets only)' : 'Signed out (local only)'}</div>
              </div>
            </div>
            <div className="row-gap">
              <button type="button" className="btn btn-sm" onClick={() => (sync.user ? void sync.signOut() : void sync.signIn())}>
                {sync.user ? 'Sign out' : 'Sign in to sync presets'}
              </button>
              <button type="button" className="btn btn-sm" onClick={exportPresetsJson} disabled={presets.length === 0}>
                Backup presets JSON
              </button>
              <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                Restore presets JSON
                <input type="file" accept=".json,application/json" hidden onChange={(e) => { void importPresetsJson(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            </div>
          </div>

          <div className="card">
            <h2 className="card-title">Local Data Maintenance</h2>
            <p className="muted-tiny" style={{ marginTop: 0 }}>
              Clearing local presets only removes the copy in this browser unless you delete individual presets while signed in.
            </p>
            <div className="row-gap">
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  setHistory([]);
                  try { localStorage.removeItem(HISTORY_STORAGE_KEY); } catch { /* ignore */ }
                  setStatusMsg('Cleared local export log.');
                }}
              >
                Clear export history
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  persistPresets({});
                  setStatusMsg('Cleared local preset cache.');
                }}
              >
                Clear local preset cache
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
