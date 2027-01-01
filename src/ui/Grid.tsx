import { ArrowDown, ArrowUp } from 'lucide-react';
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent } from 'react';
import type { Kind, RowId } from '../types';
import { splitCells } from '../lib/cells';
import { shownColumns, type View, type ViewColumn } from '../lib/columns';
import { isNumeric, show } from '../lib/kinds';
import { cellKey } from '../lib/steps';

export const ROW = 32;
const HEAD = 52;
const GUTTER = 58;
/** Browsers stop at about 17 million pixels, so a longer table scrolls in larger steps. */
const TALLEST = 12_000_000;

export const SHORT_KINDS: Record<Kind, string> = { text: 'Text', number: 'Number', money: 'Money', percent: 'Percent', date: 'Date', datetime: 'Date and time', time: 'Time', truth: 'True or false', link: 'Link', mixed: 'Mixed' };

export interface Spot { id: RowId; key: string }
export interface CellRange { startRow: number; startCol: number; endRow: number; endCol: number }
export interface GridHandle { edit: () => void; focus: () => void; reveal: (id: RowId) => void }

interface GridProps {
  view: View;
  /** The rows to show, by where they are in the table. Null shows them all. */
  only: readonly number[] | null;
  spot: Spot | null;
  onSpot: (spot: Spot | null) => void;
  range?: CellRange | null;
  onRange?: (range: CellRange | null) => void;
  /** The column open in the side panel. */
  column: string | null;
  /** `byKey` when it was opened from the keyboard, so focus should follow. */
  onColumn: (key: string, byKey: boolean) => void;
  onCells: (cells: Record<string, string>) => void;
  /** Cells someone typed over. */
  changed: ReadonlySet<string>;
  sorted: ReadonlyMap<string, 'ascending' | 'descending'>;
  label: string;
}

const lettersWide = (text: string) => { let width = 0; for (const letter of text.length > 60 ? text.slice(0, 60) : text) width += letter.codePointAt(0)! > 0x2e7f ? 2 : 1; return width; };

function widthsOf(view: View, columns: readonly ViewColumn[]): number[] {
  const { rows } = view.table;
  const step = Math.max(1, Math.floor(rows.length / 150));
  return columns.map((column) => {
    let most = 0;
    for (let index = 0; index < rows.length; index += index < 60 ? 1 : step) most = Math.max(most, lettersWide(rows[index][column.at]));
    return Math.round(Math.min(330, Math.max(84, most * 7.7 + 26, lettersWide(column.name) * 8 + 34)));
  });
}

const oneLine = (text: string) => (text.length > 300 ? text.slice(0, 300) : text).replace(/\s*\n\s*/g, ' ↵ ');

/** The table. Only the cells in view are drawn, so a long file scrolls as easily as a short one. */
export const Grid = forwardRef<GridHandle, GridProps>(function Grid({ view, only, spot, onSpot, range, onRange, column, onColumn, onCells, changed, sorted, label }, handle) {
  const box = useRef<HTMLDivElement>(null);
  const base = useId();
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [size, setSize] = useState({ width: 900, height: 600 });
  const [draft, setDraft] = useState<string | null>(null);
  const anchor = useRef<{ row: number; col: number } | null>(null);
  /** Closing the field also takes the focus from it, which must not save it a second time. */
  const typing = useRef(false);
  /** The row the arrow keys are on, where -1 is the names. */
  const [headed, setHeaded] = useState(false);
  const columns = useMemo(() => shownColumns(view), [view]);
  const widths = useMemo(() => widthsOf(view, columns), [view, columns]);
  const lefts = useMemo(() => { let sum = GUTTER; return widths.map((width) => { const left = sum; sum += width; return left; }); }, [widths]);
  const total = (lefts[lefts.length - 1] ?? GUTTER) + (widths[widths.length - 1] ?? 0);
  const { rows, ids } = view.table;
  const count = only ? only.length : rows.length;
  const rowAt = useCallback((place: number) => (only ? only[place] : place), [only]);
  const places = useMemo(() => new Map(only ? only.map((row, place) => [String(ids[row]), place]) : ids.map((id, place) => [String(id), place])), [only, ids]);

  const row = spot ? places.get(String(spot.id)) ?? -1 : -1;
  const at = spot ? columns.findIndex((item) => item.key === spot.key) : -1;
  const isOn = row >= 0 && at >= 0;

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const measure = () => { if (element.clientHeight > 0) setSize({ width: element.clientWidth, height: element.clientHeight }); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const tall = count * ROW;
  const height = Math.min(tall, TALLEST);
  const room = Math.max(ROW, size.height - HEAD);
  const ratio = tall > height ? (tall - room) / (height - room) : 1;
  const first = Math.max(0, Math.floor((scroll.top * ratio) / ROW) - 6);
  const last = Math.min(count, Math.ceil((scroll.top * ratio + room) / ROW) + 6);
  let from = 0;
  while (from < columns.length - 1 && lefts[from] + widths[from] < scroll.left - 200) from += 1;
  let to = from;
  while (to < columns.length && lefts[to] < scroll.left + size.width + 200) to += 1;

  const reveal = useCallback((place: number, cell: number) => {
    const element = box.current;
    if (!element) return;
    const top = (place * ROW) / ratio;
    const seen = element.scrollTop;
    if (place * ROW < seen * ratio) element.scrollTop = top;
    else if ((place + 1) * ROW > seen * ratio + room) element.scrollTop = Math.max(0, ((place + 1) * ROW - room) / ratio);
    if (cell >= 0) {
      if (lefts[cell] - GUTTER < element.scrollLeft) element.scrollLeft = lefts[cell] - GUTTER;
      else if (lefts[cell] + widths[cell] > element.scrollLeft + size.width) element.scrollLeft = lefts[cell] + widths[cell] - size.width;
    }
    setScroll({ top: element.scrollTop, left: element.scrollLeft });
  }, [ratio, room, lefts, widths, size.width]);

  const move = useCallback((place: number, cell: number, extend = false) => {
    if (columns.length === 0) return;
    const nextCell = Math.max(0, Math.min(columns.length - 1, cell));
    if (place < 0 || count === 0) {
      setHeaded(true);
      onRange?.(null);
      anchor.current = null;
      onSpot(count > 0 ? { id: ids[rowAt(0)], key: columns[nextCell].key } : null);
      reveal(0, nextCell);
      return;
    }
    const nextRow = Math.min(count - 1, place);
    setHeaded(false);
    if (extend && isOn && !headed) {
      const origin = anchor.current ?? { row, col: at };
      anchor.current = origin;
      onRange?.({
        startRow: Math.min(origin.row, nextRow),
        startCol: Math.min(origin.col, nextCell),
        endRow: Math.max(origin.row, nextRow),
        endCol: Math.max(origin.col, nextCell),
      });
    } else {
      anchor.current = { row: nextRow, col: nextCell };
      onRange?.(null);
    }
    onSpot({ id: ids[rowAt(nextRow)], key: columns[nextCell].key });
    reveal(nextRow, nextCell);
  }, [at, columns, count, headed, ids, isOn, onRange, onSpot, reveal, row, rowAt]);

  const raw = isOn ? rows[rowAt(row)][columns[at].at] : '';
  const edit = useCallback((start?: string) => {
    if (!isOn) return;
    setHeaded(false);
    reveal(row, at);
    typing.current = true;
    setDraft(start ?? raw);
  }, [isOn, raw, reveal, row, at]);

  useImperativeHandle(handle, () => ({
    edit: () => edit(),
    focus: () => box.current?.focus({ preventScroll: true }),
    reveal: (id) => { const place = places.get(String(id)); if (place !== undefined) { onSpot({ id, key: spot?.key ?? columns[0]?.key ?? '' }); setHeaded(false); reveal(place, -1); } },
  }), [edit, places, reveal, onSpot, spot, columns]);

  // A new file or filter starts at the top.
  useEffect(() => { typing.current = false; setDraft(null); setHeaded(false); }, [view.table, only]);
  useEffect(() => {
    if (box.current) { box.current.scrollTop = 0; box.current.scrollLeft = 0; }
    setScroll({ top: 0, left: 0 });
  }, [label]);

  const finish = (save: boolean, down = 0, across = 0, stay = true) => {
    if (!typing.current) return;
    typing.current = false;
    const value = draft;
    setDraft(null);
    if (save && value !== null && isOn && value !== raw) onCells({ [cellKey(ids[rowAt(row)], columns[at].key)]: value });
    if (stay) box.current?.focus({ preventScroll: true });
    if (down || across) move(Math.max(0, row + down), at + across);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (draft !== null || event.target !== event.currentTarget) return;
    const far = event.metaKey || event.ctrlKey;
    const page = Math.max(1, Math.floor(room / ROW) - 1);
    const here = headed ? -1 : Math.max(0, row);
    const cell = Math.max(0, at);
    const start = !isOn && !headed;
    const go = (place: number, next: number) => { event.preventDefault(); move(start ? 0 : place, start ? 0 : next, event.shiftKey); };
    switch (event.key) {
      case 'ArrowDown': go(far ? count - 1 : here + 1, cell); return;
      case 'ArrowUp': go(far ? 0 : here - 1, cell); return;
      case 'ArrowRight': go(here, far ? columns.length - 1 : cell + 1); return;
      case 'ArrowLeft': go(here, far ? 0 : cell - 1); return;
      case 'Home': go(far ? 0 : here, 0); return;
      case 'End': go(far ? count - 1 : here, columns.length - 1); return;
      case 'PageDown': go(here + page, cell); return;
      case 'PageUp': go(Math.max(0, here - page), cell); return;
      case 'Enter':
      case 'F2':
        event.preventDefault();
        if (headed && at >= 0) onColumn(columns[at].key, true); else edit();
        return;
      case 'Escape': if (range) onRange?.(null); else if (spot) onSpot(null); return;
      case 'Backspace':
      case 'Delete': if (isOn && !headed && raw) { event.preventDefault(); onCells({ [cellKey(ids[rowAt(row)], columns[at].key)]: '' }); } return;
      // Let "/" bubble to the window Find shortcut instead of overwriting the selected cell.
      case '/': if (!far && !event.altKey) return; break;
      default: if (event.key.length === 1 && !far && !event.altKey && isOn && !headed && !event.nativeEvent.isComposing) { event.preventDefault(); if (event.key === ' ') edit(); else edit(event.key); }
    }
  };

  const onCopy = (event: ClipboardEvent) => {
    if (draft !== null || !isOn || event.target !== event.currentTarget) return;
    event.preventDefault();
    if (range) {
      const lines: string[] = [];
      for (let r = range.startRow; r <= range.endRow && r < count; r += 1) {
        const line: string[] = [];
        for (let c = range.startCol; c <= range.endCol && c < columns.length; c += 1) {
          line.push(rows[rowAt(r)][columns[c].at]);
        }
        lines.push(line.join('\t'));
      }
      event.clipboardData.setData('text/plain', lines.join('\n'));
      return;
    }
    event.clipboardData.setData('text/plain', headed ? columns[at].name : raw);
  };

  const onPaste = (event: ClipboardEvent) => {
    if (draft !== null || !isOn || headed || event.target !== event.currentTarget) return;
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    event.preventDefault();
    event.stopPropagation();
    const cells: Record<string, string> = {};
    splitCells(text.replace(/\r?\n$/, ''), '\t').forEach((line, down) => line.cells.forEach((cell, across) => {
      const target = columns[at + across];
      if (target && row + down < count) cells[cellKey(ids[rowAt(row + down)], target.key)] = cell;
    }));
    onCells(cells);
  };

  const press = (event: PointerEvent, place: number, cell: number) => {
    if (event.button !== 0) return;
    const again = row === place && at === cell && !headed;
    // On a touch screen a second tap opens the cell, as a double click does with a mouse.
    if (again && event.pointerType === 'touch') { edit(); return; }
    setHeaded(false);
    if (event.shiftKey && isOn && !headed) {
      const origin = anchor.current ?? { row, col: at };
      anchor.current = origin;
      onRange?.({
        startRow: Math.min(origin.row, place),
        startCol: Math.min(origin.col, cell),
        endRow: Math.max(origin.row, place),
        endCol: Math.max(origin.col, cell),
      });
    } else {
      anchor.current = { row: place, col: cell };
      onRange?.(null);
    }
    onSpot({ id: ids[rowAt(place)], key: columns[cell].key });
  };

  const seen = isOn && row >= first && row < last && at >= from && at < to;
  return (
    <div
      ref={box} className="grid" role="grid" tabIndex={0} aria-label={label} aria-rowcount={count + 1} aria-colcount={columns.length + 1}
      aria-activedescendant={headed && at >= from && at < to ? `${base}h${at}` : seen ? `${base}c` : undefined}
      onScroll={(event) => { if (event.currentTarget === event.target) setScroll({ top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft }); }}
      onKeyDown={onKeyDown} onCopy={onCopy} onPaste={onPaste}
    >
      <div className="grid-head" role="row" aria-rowindex={1} style={{ width: total, height: HEAD }}>
        <div className="grid-corner" role="columnheader" aria-colindex={1}><span className="sr-only">Row</span></div>
        {columns.slice(from, to).map((item, offset) => {
          const index = from + offset;
          const sort = sorted.get(item.key);
          return (
            <div
              key={item.key} id={`${base}h${index}`} role="columnheader" aria-colindex={index + 2} aria-sort={sort}
              className={`grid-name${item.key === column ? ' is-open' : ''}${headed && index === at ? ' is-on' : ''}`} style={{ left: lefts[index], width: widths[index] }}
            >
              <button type="button" tabIndex={-1} onClick={() => { setHeaded(true); box.current?.focus({ preventScroll: true }); onColumn(item.key, false); }} title={item.name}>
                <span>{item.name}{sort && (sort === 'ascending' ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />)}</span>
                <small>{SHORT_KINDS[item.format.kind]}</small>
              </button>
            </div>
          );
        })}
      </div>
      <div className="grid-body" role="presentation" style={{ width: total, height }}>
        {Array.from({ length: Math.max(0, last - first) }, (_, offset) => {
          const place = first + offset;
          const index = rowAt(place);
          const cells = rows[index];
          if (!cells) return null;
          return (
            <div key={ids[index]} role="row" aria-rowindex={place + 2} className={place === row ? 'grid-row is-on' : 'grid-row'} style={{ top: scroll.top + (place * ROW - scroll.top * ratio), width: total, height: ROW }}>
              <div className="grid-number" role="rowheader" aria-colindex={1}>{(index + 1).toLocaleString('en-US')}</div>
              {columns.slice(from, to).map((item, step) => {
                const cell = from + step;
                const isHere = place === row && cell === at;
                const inRange = Boolean(range && place >= range.startRow && place <= range.endRow && cell >= range.startCol && cell <= range.endCol);
                const text = cells[item.at];
                const { text: shown, odd } = show(text, item.format, view.habits.blanks);
                const marker = shown === '' && text.trim() !== '';
                const classes = `grid-cell${isNumeric(item.format.kind) && !odd ? ' is-number' : ''}${odd ? ' is-odd' : ''}${marker ? ' is-marker' : ''}${inRange ? ' is-in-range' : ''}${isHere && !headed ? ' is-on' : ''}${changed.has(cellKey(ids[index], item.key)) ? ' is-changed' : ''}`;
                return (
                  <div
                    key={item.key} id={isHere ? `${base}c` : undefined} role="gridcell" aria-colindex={cell + 2} aria-selected={isHere || undefined} className={classes} style={{ left: lefts[cell], width: widths[cell] }}
                    onPointerUp={(event) => press(event, place, cell)} onDoubleClick={() => edit()}
                  >
                    {isHere && draft !== null ? (
                      <textarea
                        autoFocus aria-label={`${item.name}, row ${index + 1}`} value={draft} rows={Math.min(6, draft.split('\n').length)} spellCheck={false}
                        onFocus={(event) => event.currentTarget.setSelectionRange(draft.length, draft.length)}
                        onChange={(event) => setDraft(event.target.value)} onBlur={() => finish(true, 0, 0, false)}
                        onPointerUp={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing) return;
                          if (event.key === 'Enter' && !event.shiftKey && !event.altKey) { event.preventDefault(); finish(true, 1); } else if (event.key === 'Tab') { event.preventDefault(); finish(true, 0, event.shiftKey ? -1 : 1); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
                        }}
                      />
                    ) : marker ? oneLine(text) : oneLine(shown)}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
});
