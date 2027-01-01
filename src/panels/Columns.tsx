import { ArrowDown, ArrowUp, Copy, GripVertical } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useApp } from '../context';
import { statsOf, type ViewColumn } from '../lib/columns';
import { KIND_NAMES, isNumeric, show } from '../lib/kinds';
import { restyle, type Look } from '../lib/names';
import { usualTotal } from '../lib/sheets';
import { DATE_LOOKS, readDate, showSerial } from '../lib/when';
import type { ColumnSetup, FileItem, Kind, StepType, Total } from '../types';
import { Bars } from '../ui/Bars';
import { CheckField, SelectField, TextField } from '../ui/fields';
import { SHORT_KINDS } from '../ui/Grid';
import { BackButton, Facts, Section, count, number } from '../ui/parts';
import { withCells } from '../edits';
import { cellKey } from '../lib/steps';
import { startStep } from './stepStart';

/** Change what someone chose for one column. A choice of `undefined` goes back to following the data. */
export function withColumn(file: FileItem, key: string, patch: Partial<ColumnSetup>): FileItem {
  const next = Object.fromEntries(Object.entries({ ...file.columns.find((column) => column.key === key), ...patch, key }).filter(([, value]) => value !== undefined)) as unknown as ColumnSetup;
  const rest = file.columns.filter((column) => column.key !== key);
  return { ...file, columns: Object.keys(next).length > 1 ? [...rest, next] : rest };
}

/** Go back to what the cells themselves say. */
const AS_FOUND: Partial<ColumnSetup> = { kind: undefined, decimals: undefined, thousands: undefined, look: undefined, dayFirst: undefined, total: undefined };

/** Put one column straight after another, or first. */
export function placeAfter(keys: readonly string[], key: string, after: string | null): string[] {
  const rest = keys.filter((item) => item !== key);
  rest.splice(after === null ? 0 : rest.indexOf(after) + 1, 0, key);
  return rest;
}

const LOOKS: ReadonlyArray<readonly [Look, string]> = [['title', 'First Name'], ['sentence', 'First name'], ['snake', 'first_name']];

export function Columns() {
  const { done, item } = useApp();
  const column = done.view.columns.find((one) => one.key === item);
  return column ? <OneColumn key={column.key} column={column} /> : <AllColumns />;
}

function AllColumns() {
  const { done, go, changeFile } = useApp();
  const { columns, table } = done.view;
  const [find, setFind] = useState('');
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const wanted = find.trim().toLowerCase();
  const seen = wanted ? columns.filter((column) => column.name.toLowerCase().includes(wanted)) : columns;
  const hidden = columns.filter((column) => column.hidden).length;
  const keys = columns.map((column) => column.key);

  const each = (label: string, make: (column: ViewColumn, index: number) => Partial<ColumnSetup>, of = columns) => changeFile(label, (file) => of.reduce((next, column, index) => withColumn(next, column.key, make(column, index)), file));
  const setAll = (hide: boolean) => each(hide ? 'Untick columns' : 'Tick columns', () => ({ hidden: hide || undefined }), seen);
  const writeLike = (look: Look) => { const next = restyle(columns.map((column) => column.was), look); each('Column names', (column, index) => ({ name: next[index] === column.was ? undefined : next[index] })); };

  return (
    <>
      <Section
        title={count(columns.length, 'column')} note="Ticked columns are in the download. Choose a name to change it or see what it holds."
        action={columns.length > 1 && <button type="button" className="btn btn-quiet btn-small" onClick={() => setAll(hidden === 0)}>{hidden > 0 ? 'Tick all' : 'Untick all'}</button>}
      >
        {columns.length > 12 && <TextField label="Find a column" type="search" value={find} onChange={setFind} />}
        <ul className="column-list">
          {seen.map((column, shownIndex) => {
            const blank = table.rows.length - column.found.filled;
            const fullIndex = keys.indexOf(column.key);
            const moveCol = (by: number) => {
              const targetIdx = fullIndex + by;
              if (targetIdx < 0 || targetIdx >= keys.length) return;
              const after = by < 0 ? (keys[targetIdx - 1] ?? null) : keys[targetIdx];
              changeFile('Column order', (file) => ({ ...file, order: placeAfter(keys, column.key, after) }));
            };
            return (
              <li
                key={column.key} className={`${column.hidden ? 'is-off' : ''}${over === column.key && held !== column.key ? ' is-over' : ''}`} draggable={!wanted}
                onDragStart={(event) => { setHeld(column.key); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', column.name); }}
                onDragOver={(event) => { if (held) { event.preventDefault(); setOver(column.key); } }}
                onDragEnd={() => { setHeld(null); setOver(null); }}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (held && held !== column.key) {
                    const down = keys.indexOf(held) < keys.indexOf(column.key);
                    const after = down ? column.key : keys[keys.indexOf(column.key) - 1] ?? null;
                    changeFile('Column order', (file) => ({ ...file, order: placeAfter(keys, held, after) }));
                  }
                  setHeld(null);
                  setOver(null);
                }}
              >
                <input type="checkbox" aria-label={`Include ${column.name}`} checked={!column.hidden} onChange={(event) => changeFile(event.target.checked ? `Tick ${column.name}` : `Untick ${column.name}`, (file) => withColumn(file, column.key, { hidden: event.target.checked ? undefined : true }))} />
                <button type="button" onClick={() => go('columns', column.key)}>
                  <span>{column.name}</span>
                  <small>{SHORT_KINDS[column.format.kind]}{blank > 0 && (blank === table.rows.length ? ', all blank' : `, ${number(blank)} blank`)}</small>
                </button>
                {!wanted && columns.length > 1 && (
                  <span className="step-tools">
                    <button type="button" className="icon-btn" aria-label={`Move ${column.name} up`} disabled={shownIndex === 0} onClick={() => moveCol(-1)}><ArrowUp size={15} aria-hidden="true" /></button>
                    <button type="button" className="icon-btn" aria-label={`Move ${column.name} down`} disabled={fullIndex >= keys.length - 1} onClick={() => moveCol(1)}><ArrowDown size={15} aria-hidden="true" /></button>
                  </span>
                )}
                <GripVertical className="grip" size={16} aria-hidden="true" />
              </li>
            );
          })}
        </ul>
        {seen.length === 0 && <p className="section-note">No column has “{find.trim()}” in its name.</p>}
      </Section>
      {columns.length > 1 && (
        <Section title="Every column at once">
          <div className="add-group">
            <h3>Write the names like</h3>
            <div className="chips">
              {LOOKS.map(([look, example]) => <button key={look} type="button" className="btn btn-small" onClick={() => writeLike(look)}>{example}</button>)}
              {columns.some((column) => column.setup?.name) && <button type="button" className="btn btn-small" onClick={() => each('Column names', () => ({ name: undefined }))}>The way they were</button>}
            </div>
          </div>
          <div className="add-group">
            <h3>What they hold</h3>
            <div className="chips">
              <button type="button" className="btn btn-small" onClick={() => each('All as text', () => ({ ...AS_FOUND, kind: 'text' }))}>Keep it all as text</button>
              {columns.some((column) => column.setup?.kind) && <button type="button" className="btn btn-small" onClick={() => each('What columns hold', () => AS_FOUND)}>Work it out again</button>}
            </div>
          </div>
        </Section>
      )}
    </>
  );
}

const TOTALS: ReadonlyArray<readonly [Total | 'none', string]> = [['none', 'Nothing'], ['sum', 'Total'], ['average', 'Average'], ['count', 'How many are filled in'], ['least', 'Lowest'], ['most', 'Highest']];
const ACTIONS: ReadonlyArray<readonly [StepType, string, 'any' | 'text']> = [
  ['rows', 'Keep or remove rows', 'any'], ['sort', 'Sort by it', 'any'], ['replace', 'Find and replace', 'any'], ['fill', 'Fill blanks', 'any'], ['group', 'Group by it', 'any'], ['split', 'Split it', 'text'], ['part', 'Take a part of it', 'text'], ['change', 'Tidy spaces or capitals', 'text'],
];

function OneColumn({ column }: { column: ViewColumn }) {
  const app = useApp();
  const { work, done, go, changeFile, addStep, showRows, toast } = app;
  const { view } = done;
  const { format, setup, key, at } = column;
  const stats = useMemo(() => statsOf(view, column), [view, column]);
  const set = (label: string, patch: Partial<ColumnSetup>, join?: string) => changeFile(label, (item) => withColumn(item, key, patch), join);
  const keys = view.columns.map((item) => item.key);
  const before = keys[keys.indexOf(key) - 1] ?? '';
  const isDate = format.kind === 'date' || format.kind === 'datetime';
  const { rows, ids } = view.table;
  const sample = useMemo(() => {
    for (const row of rows) { const read = isDate ? readDate(row[at], format.dayFirst) : null; if (read) return read.serial; }
    return 46_000;
  }, [rows, at, isDate, format.dayFirst]);
  const slashes = isDate && rows.some((row) => readDate(row[at])?.order || readDate(row[at])?.unclear);
  const start = KIND_NAMES[column.found.format.kind];
  const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const copyColumn = async (unique: boolean) => {
    const raw = rows.map((row) => show(row[at], format, view.habits.blanks).text);
    const list = unique
      ? [...new Map(raw.filter((value) => value.trim().length > 0).map((value) => [plain(value), value.trim()])).values()]
      : raw.map((value) => value.replace(/\r?\n/g, ' '));
    try {
      await navigator.clipboard.writeText(list.join('\n'));
      toast(`Copied ${count(list.length, unique ? 'unique value' : 'value')}.`);
    } catch {
      toast('The browser didn’t allow copying.');
    }
  };

  return (
    <>
      <BackButton onClick={() => go('columns', null)}>All columns</BackButton>
      <Section title={column.name}>
        <TextField
          label="Name" value={setup?.name ?? column.name} placeholder={column.was} hint={column.name !== column.was ? `It was ${column.was}.` : undefined}
          onChange={(name) => set('Column name', { name: name === column.was ? undefined : name }, `name ${key}`)}
        />
        <SelectField
          label="Holds" value={setup?.kind ?? ''}
          onChange={(value) => set('What a column holds', { ...AS_FOUND, kind: (value || undefined) as Kind | undefined })}
        >
          <option value="">Worked out: {start.toLowerCase()}</option>
          {(Object.keys(KIND_NAMES) as Kind[]).map((kind) => <option key={kind} value={kind}>{KIND_NAMES[kind]}</option>)}
        </SelectField>
        {(format.kind === 'number' || format.kind === 'money' || format.kind === 'percent') && !format.power && (
          <SelectField label="Digits after the point" value={format.decimals === null ? 'own' : String(format.decimals)} onChange={(value) => set('Digits shown', { decimals: value === 'own' ? null : Number(value) })}>
            {format.kind === 'number' && <option value="own">As many as each number has</option>}
            {[0, 1, 2, 3, 4, 5, 6].concat(format.decimals !== null && format.decimals > 6 ? [format.decimals] : []).map((digits) => <option key={digits} value={digits}>{digits}</option>)}
          </SelectField>
        )}
        {(format.kind === 'number' || format.kind === 'money') && !format.power && <CheckField label="Commas in thousands" hint="1,234 rather than 1234" checked={format.thousands} onChange={(thousands) => set('Commas in numbers', { thousands })} />}
        {isDate && (
          <SelectField label="Dates look like" value={format.look.replace(/ h+:mm(?::ss)?$/, '')} onChange={(look) => set('How dates look', { look })}>
            {[...new Set([format.look.replace(/ h+:mm(?::ss)?$/, ''), ...DATE_LOOKS])].map((look) => <option key={look} value={look}>{showSerial(Math.floor(sample), look)}</option>)}
          </SelectField>
        )}
        {slashes && (
          <SelectField label="A date like 5/4/2026 is" value={format.dayFirst ? 'day' : 'month'} onChange={(value) => set('Date order', { dayFirst: value === 'day', look: undefined })}>
            <option value="month">May 4, month first</option>
            <option value="day">April 5, day first</option>
          </SelectField>
        )}
        {work.output.type === 'xlsx' && work.output.totals && (
          <SelectField label="In the totals row" value={usualTotal({ name: column.name, format, total: setup?.total })} onChange={(total) => set('Totals row', { total: total as Total | 'none' })}>
            {TOTALS.filter(([id]) => (isDate ? id === 'none' || id === 'count' || id === 'least' || id === 'most' : isNumeric(format.kind) || id === 'none' || id === 'count')).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </SelectField>
        )}
        {view.columns.length > 1 && (
          <SelectField label="Comes after" value={before} onChange={(after) => changeFile('Column order', (item) => ({ ...item, order: placeAfter(keys, key, after || null) }))}>
            <option value="">Nothing, it is first</option>
            {view.columns.filter((item) => item.key !== key).map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
          </SelectField>
        )}
        <CheckField label="Include it in the download" checked={!column.hidden} onChange={(checked) => set(checked ? `Tick ${column.name}` : `Untick ${column.name}`, { hidden: checked ? undefined : true })} />
        {setup && <div className="buttons"><button type="button" className="btn btn-small" onClick={() => changeFile(`Changes to ${column.name}`, (item) => ({ ...item, columns: item.columns.filter((one) => one.key !== key) }))}>Undo my changes to this column</button></div>}
      </Section>

      <Section title="What is in it">
        {stats.bars && <Bars bars={stats.bars} />}
        <Facts
          items={[
            ['Filled in', stats.blank > 0 ? `${number(stats.filled)} of ${number(stats.filled + stats.blank)}` : number(stats.filled)],
            ['Different values', number(stats.different)],
            stats.numbers && [isDate ? 'Earliest' : 'Lowest', stats.numbers.least], stats.numbers && [isDate ? 'Latest' : 'Highest', stats.numbers.most],
            stats.numbers?.average !== undefined && ['Average', stats.numbers.average], stats.numbers && ['Middle', stats.numbers.middle],
            stats.numbers?.total !== undefined && ['Total', stats.numbers.total],
            stats.letters && ['Characters in a cell', stats.letters.least === stats.letters.most ? number(stats.letters.most) : `${number(stats.letters.least)} to ${number(stats.letters.most)}`],
          ]}
        />
        {stats.odd.length > 0 && (
          <p className="section-note">
            {count(stats.odd.length, 'cell')} {stats.odd.length === 1 ? 'doesn’t' : 'don’t'} fit and {stats.odd.length === 1 ? 'stays' : 'stay'} as text.{' '}
            <button type="button" className="link" onClick={() => showRows(stats.odd.map((cell) => cell.id), `${column.name} doesn’t fit`)}>{stats.odd.length === 1 ? 'Show it' : 'Show them'}</button>
            {' · '}
            <button
              type="button" className="link"
              onClick={() => {
                const cleared = Object.fromEntries(stats.odd.map((cell) => [cellKey(cell.id, key), '']));
                changeFile(`Clear odd cells in ${column.name}`, (item) => withCells(item, done, cleared));
                toast(`Cleared ${count(stats.odd.length, 'odd cell')} in ${column.name}.`);
              }}
            >{stats.odd.length === 1 ? 'Clear it' : 'Clear them'}
            </button>
          </p>
        )}
        <div className="buttons">
          <button type="button" className="btn btn-small" onClick={() => { void copyColumn(false); }}><Copy size={15} aria-hidden="true" />Copy values</button>
          <button type="button" className="btn btn-small" onClick={() => { void copyColumn(true); }}><Copy size={15} aria-hidden="true" />Copy unique</button>
        </div>
      </Section>

      {stats.common.length > 0 && (
        <Section title="Most common">
          <ul className="common">
            {stats.common.map((item) => (
              <li key={item.text}>
                <button
                  type="button" title="Show these rows"
                  onClick={() => showRows(ids.filter((_, index) => plain(show(rows[index][at], format, view.habits.blanks).text) === plain(item.text)), `${column.name} is ${item.text}`, { type: 'rows', keep: true, column: key, test: 'is', value: item.text })}
                >
                  <span>{item.text.length > 80 ? `${item.text.slice(0, 78)}…` : item.text}</span><small>{number(item.count)}</small>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Change what is in it" note="Each of these adds a step under Clean up.">
        <div className="chips">
          {ACTIONS.filter(([, , needs]) => needs === 'any' || !isNumeric(format.kind)).map(([type, name]) => (
            <button key={type} type="button" className="btn btn-small" onClick={() => addStep(startStep(type, app, key), true)}>{name}</button>
          ))}
        </div>
      </Section>
    </>
  );
}
