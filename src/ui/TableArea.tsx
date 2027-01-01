import { Search, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useApp } from '../context';
import { typedCells, withCells, withoutCell, withoutRows } from '../edits';
import { linesOf } from '../lib/cells';
import type { NewStep } from '../lib/checks';
import { shownColumns } from '../lib/columns';
import { show, valueOf } from '../lib/kinds';
import { cellKey, runStep } from '../lib/steps';
import { layoutName } from '../panels/Reading';
import type { Kind, RowId } from '../types';
import { Choice } from './fields';
import { Grid, type CellRange, type GridHandle, type Spot } from './Grid';
import { Lines, WHY } from './Lines';
import { count, number } from './parts';

/** Only some rows, and why. */
export interface Only { text: string; ids: ReadonlySet<string>; step?: NewStep }
export type Mode = 'table' | 'text';

export function TableArea({ only, onOnly, mode, onMode, line, onLine, findBox }: {
  only: Only | null; onOnly: (only: Only | null) => void; mode: Mode; onMode: (mode: Mode) => void; line: number | null; onLine: (line: number | null) => void; findBox: RefObject<HTMLInputElement>;
}) {
  const { file, done, item, go, changeFile, addStep, toast } = useApp();
  const { view, read } = done;
  const { table, habits } = view;
  const [spot, setSpot] = useState<Spot | null>(null);
  const [range, setRange] = useState<CellRange | null>(null);
  const [find, setFind] = useState('');
  const wanted = useDeferredValue(find).trim().toLowerCase();
  const grid = useRef<GridHandle>(null);
  const columns = useMemo(() => shownColumns(view), [view]);
  const changed = useMemo(() => typedCells(file.steps), [file.steps]);
  const lines = useMemo(() => (file.text === undefined ? null : linesOf(file.text)), [file.text]);
  const sorted = useMemo(() => {
    const step = [...file.steps].reverse().find((one) => one.on && one.type === 'sort');
    return new Map(step?.type === 'sort' ? step.by.map((by) => [by.column, by.down ? 'descending' as const : 'ascending' as const]) : []);
  }, [file.steps]);

  const rows = useMemo(() => {
    if (!only && !wanted) return null;
    const out: number[] = [];
    table.rows.forEach((row, index) => {
      if (only && !only.ids.has(String(table.ids[index]))) return;
      if (wanted && !columns.some((column) => row[column.at].toLowerCase().includes(wanted) || (column.format.kind !== 'text' && show(row[column.at], column.format, habits.blanks).text.toLowerCase().includes(wanted)))) return;
      out.push(index);
    });
    return out;
  }, [table, columns, habits.blanks, only, wanted]);

  // Rows that were all dealt with leave nothing to show.
  useEffect(() => { if (only && !table.ids.some((id) => only.ids.has(String(id)))) onOnly(null); }, [only, table, onOnly]);

  const showAll = () => { onOnly(null); setFind(''); grid.current?.focus(); };
  /** Keep or remove the rows on show, with a step in words where one gives exactly these. */
  const settle = (keep: boolean) => {
    const here = new Set(rows);
    const words: NewStep | undefined = only ? (wanted ? undefined : only.step) : { type: 'rows', keep: true, column: null, test: 'has', value: find.trim() };
    if (words?.type === 'rows') {
      const step = { ...words, keep };
      const after = new Set(runStep(table, { ...step, id: 'x', on: true }, { habits, other: () => '' }).table.ids);
      if (table.ids.every((id, index) => after.has(id) === (here.has(index) === keep))) { addStep(step); showAll(); return; }
    }
    const gone = table.ids.filter((_, index) => here.has(index) !== keep);
    changeFile(keep ? 'Keep these rows' : 'Remove these rows', (one) => withoutRows(one, gone));
    toast(`Removed ${count(gone.length, 'row')}.`);
    showAll();
  };

  const place = spot ? table.ids.findIndex((id) => String(id) === String(spot.id)) : -1;
  const column = spot ? columns.find((one) => one.key === spot.key) : undefined;
  const leftOut = read.leftOut.length;
  const rangeStats = useMemo(() => {
    if (!range) return null;
    const totalRows = rows ? rows.length : table.rows.length;
    let cells = 0;
    let nums = 0;
    let total = 0;
    for (let r = range.startRow; r <= range.endRow && r < totalRows; r += 1) {
      const rowIndex = rows ? rows[r] : r;
      for (let c = range.startCol; c <= range.endCol && c < columns.length; c += 1) {
        cells += 1;
        const col = columns[c];
        const parsed = valueOf(table.rows[rowIndex][col.at], col.format, habits.blanks);
        if (parsed.type === 'number' && Number.isFinite(parsed.value)) { nums += 1; total += parsed.value; }
      }
    }
    if (cells <= 1) return null;
    return { cells, nums, total, average: nums > 0 ? total / nums : null };
  }, [range, rows, table.rows, columns, habits.blanks]);

  return (
    <>
      <div className="tools">
        {lines && <Choice label="Show" hideLabel value={mode} onChange={onMode} options={[['table', 'Table'], ['text', 'Original']]} />}
        <div className="search">
          <Search size={17} aria-hidden="true" />
          <input
            ref={findBox} className="input" type="search" aria-label="Find in the table" placeholder="Find" value={find} spellCheck={false} disabled={mode === 'text'}
            onChange={(event) => setFind(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); setFind(''); grid.current?.focus(); } else if (event.key === 'Enter' || event.key === 'ArrowDown') { event.preventDefault(); grid.current?.focus(); } }}
          />
        </div>
        <p className="tools-note">
          <span>{count(table.rows.length, 'row')}, {count(columns.length, 'column')}</span>
          {file.cells ? <span>From a spreadsheet</span> : (
            <button type="button" className="link" onClick={() => go('reading')}>
              Read as {layoutName(read.used.layout, read.used.separator).replace(/^[A-Z](?=[a-z ])/, (letter) => letter.toLowerCase()).replace(/^a pattern you write$/, 'your pattern')}{leftOut > 0 ? `, ${count(leftOut, 'line')} left out` : ''}
            </button>
          )}
        </p>
      </div>

      {rows && mode === 'table' && (
        <div className="only" role="status">
          <p>{only && <strong>{only.text}. </strong>}{rows.length === 0 ? `Nothing has “${find.trim()}” in it.` : `Showing ${number(rows.length)} of ${count(table.rows.length, 'row')}.`}{rows.length > 0 && rows.length < table.rows.length && ' The download still has every row.'}</p>
          <div className="buttons">
            {rows.length > 0 && rows.length < table.rows.length && <button type="button" className="btn btn-small" onClick={() => settle(true)}>Keep only these</button>}
            {rows.length > 0 && rows.length < table.rows.length && <button type="button" className="btn btn-small" onClick={() => settle(false)}>Remove these</button>}
            <button type="button" className="btn btn-small" onClick={showAll}>Show all</button>
          </div>
        </div>
      )}

      {mode === 'text' && lines ? (
        <>
          <Lines lines={lines} leftOut={read.leftOut} names={read.namesLine} spot={line} onSpot={onLine} label={`The original text of ${file.name}`} />
          <LineBar line={line} lines={lines} onRow={(id) => { onMode('table'); showAll(); const keepKey = spot && columns.some((c) => c.key === spot.key) ? spot.key : columns[0]?.key ?? ''; setSpot({ id, key: keepKey }); setRange(null); setTimeout(() => grid.current?.reveal(id), 0); }} />
        </>
      ) : columns.length === 0 ? <p className="nothing">Every column is left out. Tick one under Columns.</p> : (
        <>
          <Grid
            ref={grid} view={view} only={rows} spot={spot} onSpot={setSpot} range={range} onRange={setRange} column={item} onColumn={(key, byKey) => go('columns', key, byKey)} changed={changed} sorted={sorted} label={file.name}
            onCells={(cells) => changeFile(Object.keys(cells).length > 1 ? 'Paste into cells' : 'Type over a cell', (one) => withCells(one, done, cells))}
          />
          {table.rows.length === 0 && <p className="nothing">{file.steps.some((step) => step.on) ? 'No rows are left after the steps under Clean up.' : 'There are names here, but no rows under them.'}</p>}
          {rangeStats ? (
            <section className="cell-bar" aria-label="Selected range">
              <div className="cell-text">
                <strong>{count(rangeStats.cells, 'cell')} selected</strong>
                <p>
                  {rangeStats.nums > 0
                    ? `Sum ${Number(rangeStats.total.toPrecision(12)).toLocaleString('en-US')} · Average ${Number(rangeStats.average!.toPrecision(8)).toLocaleString('en-US')} (${count(rangeStats.nums, 'number')})`
                    : 'Press Cmd/Ctrl+C to copy the selected cells.'}
                </p>
              </div>
              <div className="cell-tools">
                <button
                  type="button" className="btn btn-small"
                  onClick={() => {
                    if (!range) return;
                    const totalRows = rows ? rows.length : table.rows.length;
                    const linesOut: string[] = [];
                    for (let r = range.startRow; r <= range.endRow && r < totalRows; r += 1) {
                      const rowIndex = rows ? rows[r] : r;
                      const outRow: string[] = [];
                      for (let c = range.startCol; c <= range.endCol && c < columns.length; c += 1) outRow.push(table.rows[rowIndex][columns[c].at]);
                      linesOut.push(outRow.join('\t'));
                    }
                    void navigator.clipboard?.writeText(linesOut.join('\n')).then(() => toast(`Copied ${count(rangeStats.cells, 'cell')}.`)).catch(() => toast('The browser didn’t allow copying.'));
                  }}
                >Copy range
                </button>
                <button type="button" className="icon-btn" aria-label="Clear range selection" onClick={() => setRange(null)}><X size={17} aria-hidden="true" /></button>
              </div>
            </section>
          ) : place >= 0 && column ? (
            <CellBar
              key={`${spot!.id} ${spot!.key}`} text={table.rows[place][column.at]} where={`${column.name}, row ${number(place + 1)}`} shown={show(table.rows[place][column.at], column.format, habits.blanks)} kind={column.format.kind}
              line={typeof spot!.id === 'number' ? read.lines[spot!.id] : undefined} typed={changed.has(cellKey(spot!.id, spot!.key))}
              onEdit={() => grid.current?.edit()} onCopy={() => { void navigator.clipboard?.writeText(table.rows[place][column.at]).then(() => toast('Copied cell value.')).catch(() => toast('The browser didn’t allow copying.')); }} onBack={() => { changeFile('Put a cell back', (one) => withoutCell(one, cellKey(spot!.id, spot!.key))); grid.current?.focus(); }}
              onLine={(next) => { onLine(next); onMode('text'); }} onClose={() => { setSpot(null); grid.current?.focus(); }}
              onRemove={() => {
                const { id } = spot!;
                const next = table.ids[place + 1] ?? table.ids[place - 1];
                changeFile('Remove a row', (one) => withoutRows(one, [id]));
                setSpot(next === undefined ? null : { id: next, key: spot!.key });
                toast(`Removed row ${number(place + 1)}.`);
                grid.current?.focus();
              }}
            />
          ) : <p className="cell-bar is-empty">Choose a cell to see all of it. Double-click or start typing to change it. A column’s name opens its settings.</p>}
        </>
      )}
    </>
  );
}

const MANY: Partial<Record<Kind, string>> = { number: 'numbers', money: 'amounts', percent: 'percents', date: 'dates', datetime: 'dates', time: 'times', truth: 'true and false', link: 'links' };

/** Everything in the chosen cell, and what can be done with it. */
function CellBar({ text, where, shown, kind, line, typed, onCopy, onEdit, onBack, onLine, onRemove, onClose }: {
  text: string; where: string; shown: { text: string; odd: boolean }; kind: Kind; line?: number; typed: boolean; onCopy: () => void; onEdit: () => void; onBack: () => void; onLine: (line: number) => void; onRemove: () => void; onClose: () => void;
}) {
  return (
    <section className="cell-bar" aria-label="Chosen cell">
      <div className="cell-text">
        <strong>{where}</strong>
        <p>{text || <i>Blank</i>}</p>
        {shown.odd ? <small>This doesn’t fit a column of {MANY[kind]}, so it stays as text.</small> : shown.text !== text && text && <small>{shown.text ? `Goes in as ${shown.text}` : 'Counts as blank'}</small>}
      </div>
      <div className="cell-tools">
        <button type="button" className="btn btn-small" onClick={onCopy}>Copy</button>
        <button type="button" className="btn btn-small" onClick={onEdit}>Edit</button>
        {typed && <button type="button" className="btn btn-small" onClick={onBack}>Put back</button>}
        {line !== undefined && <button type="button" className="btn btn-quiet btn-small" onClick={() => onLine(line)}>See line {number(line)}</button>}
        <button type="button" className="btn btn-quiet btn-small" onClick={onRemove}>Remove row</button>
        <button type="button" className="icon-btn" aria-label="Close this" onClick={onClose}><X size={17} aria-hidden="true" /></button>
      </div>
    </section>
  );
}

/** What became of the chosen line, and a way to say where the names are. */
function LineBar({ line, lines, onRow }: { line: number | null; lines: readonly string[]; onRow: (id: RowId) => void }) {
  const { done, changeFile } = useApp();
  const { read } = done;
  if (line === null || line > lines.length) return <p className="cell-bar is-empty">{read.leftOut.length > 0 ? 'Faded lines aren’t in the table. ' : ''}Choose a line to see where it went, or to say that it holds the names.</p>;
  const why = read.leftOut.find((item) => item.line === line)?.why;
  const isNames = read.namesLine === line;
  // A cell with line breaks in it carries its row on to the next lines.
  let row = -1;
  if (!why && !isNames) for (let index = 0; index < read.lines.length && read.lines[index] <= line; index += 1) row = index;
  const blank = !lines[line - 1].trim();
  return (
    <section className="cell-bar" aria-label="Chosen line">
      <div className="cell-text">
        <strong>Line {number(line)}</strong>
        <p>{blank ? 'This line is blank.' : isNames ? 'The column names come from this line.' : why ? `Left out. ${WHY[why]}.` : row >= 0 ? `This is row ${number(row + 1)} of the table.` : 'This line isn’t in the table.'}</p>
      </div>
      <div className="cell-tools">
        {row >= 0 && !blank && <button type="button" className="btn btn-small" onClick={() => onRow(row)}>See the row</button>}
        {read.canName && !isNames && !blank && <button type="button" className="btn btn-small" onClick={() => changeFile('Where the names are', (item) => ({ ...item, reading: { ...item.reading, skip: line - 1, names: true } }))}>The names are here</button>}
        {read.canName && !blank && (why || isNames) && <button type="button" className="btn btn-small" onClick={() => changeFile('Where the table starts', (item) => ({ ...item, reading: { ...item.reading, skip: line - 1, names: false } }))}>Rows start here</button>}
      </div>
    </section>
  );
}
