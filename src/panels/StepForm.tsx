import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useApp } from '../context';
import { TEST_NAMES } from '../lib/steps';
import { show } from '../lib/kinds';
import type { Step, StepType, Table, Test, Total } from '../types';
import { CheckField, Choice, ColumnSelect, ColumnsPick, SelectField, TextField, type Option } from '../ui/fields';
import { count, number } from '../ui/parts';
import { sharedColumn } from './stepStart';

type Of<T extends StepType> = Extract<Step, { type: T }>;
interface FormProps<T extends StepType> { step: Of<T>; set: (patch: Partial<Of<T>>, join?: string) => void; columns: readonly Option[]; table: Table }

const MARKS: ReadonlyArray<readonly [string, string]> = [[',', 'Comma'], [';', 'Semicolon'], ['|', 'Vertical bar'], ['/', 'Slash'], ['-', 'Hyphen'], ['_', 'Underscore'], [':', 'Colon'], [' ', 'Space'], ['\n', 'New line'], ['\t', 'Tab']];

/** A mark to split or join with, from a list or typed. */
function MarkField({ label, value, onChange, none }: { label: string; value: string; onChange: (value: string, join?: string) => void; none?: string }) {
  /** The box stays while someone types in it, even when what is there so far is also in the list. */
  const [typing, setTyping] = useState(false);
  const known = !typing && (MARKS.some(([mark]) => mark === value) || (none !== undefined && value === ''));
  return (
    <>
      <SelectField label={label} value={known ? `m${value}` : 'other'} onChange={(next) => { setTyping(next === 'other'); onChange(next === 'other' ? '' : next.slice(1)); }}>
        {none !== undefined && <option value="m">{none}</option>}
        {MARKS.map(([mark, name]) => <option key={mark} value={`m${mark}`}>{name}</option>)}
        <option value="other">Something else</option>
      </SelectField>
      {!known && <TextField label="Type it" autoFocus={typing} value={value} onChange={(next) => onChange(next, 'mark')} />}
    </>
  );
}

function Replace({ step, set, columns }: FormProps<'replace'>) {
  return (
    <>
      <TextField label={step.how === 'pattern' ? 'Pattern to find' : 'Find'} value={step.find} onChange={(find) => set({ find }, 'find')} autoFocus={!step.find} hint={step.how === 'pattern' ? 'A regular expression, such as \\d+ for a run of digits.' : undefined} />
      <TextField label="Put this in its place" value={step.put} onChange={(put) => set({ put }, 'put')} placeholder="Nothing" hint={step.how === 'pattern' ? '$1 stands for the first part in brackets.' : undefined} />
      <SelectField label="Where it has to be" value={step.how} onChange={(how) => set({ how: how as Of<'replace'>['how'] })}>
        <option value="part">Anywhere in a cell</option>
        <option value="cell">The whole cell</option>
        <option value="pattern">A pattern</option>
      </SelectField>
      <CheckField label="Capitals have to match" checked={step.caps} onChange={(caps) => set({ caps })} />
      <ColumnsPick label="Look in" all="Every column" options={columns} value={step.columns} onChange={(next) => set({ columns: next })} />
    </>
  );
}

const TESTS = Object.keys(TEST_NAMES) as Test[];

function Rows({ step, set, columns, table }: FormProps<'rows'>) {
  const { done } = useApp();
  const listId = useId();
  const at = step.column === null ? -1 : table.columns.findIndex((column) => column.key === step.column);
  const values = at >= 0 && (step.test === 'is' || step.test === 'isnt') ? [...new Set(table.rows.slice(0, 5000).map((row) => row[at].trim()).filter(Boolean))].slice(0, 40) : [];
  const kind = done.view.columns.find((column) => column.key === step.column)?.format;
  const example = kind && at >= 0 && (step.test === 'over' || step.test === 'under') ? table.rows.map((row) => show(row[at], kind).text).find(Boolean) : undefined;
  return (
    <>
      <Choice label="Rows that fit" hideLabel value={step.keep ? 'keep' : 'drop'} onChange={(value) => set({ keep: value === 'keep' })} options={[['keep', 'Keep rows'], ['drop', 'Remove rows']]} />
      <SelectField label="Where" value={step.column ?? '*'} onChange={(column) => set({ column: column === '*' ? null : column })}>
        <option value="*">Any column</option>
        {at < 0 && step.column !== null && <option value={step.column}>A column that isn’t here</option>}
        {columns.map((column) => <option key={column.key} value={column.key}>{column.name}</option>)}
      </SelectField>
      <SelectField label="Test" value={step.test} onChange={(test) => set({ test: test as Test })}>
        {TESTS.map((test) => <option key={test} value={test}>{TEST_NAMES[test]}</option>)}
      </SelectField>
      {step.test !== 'blank' && step.test !== 'filled' && (
        <TextField
          label={step.test === 'pattern' ? 'Pattern' : 'This'} value={step.value} autoFocus={!step.value} list={values.length > 0 ? listId : undefined} onChange={(value) => set({ value }, 'value')}
          hint={step.test === 'pattern' ? 'A regular expression, such as ^A for cells that start with A.' : example ? `Written like ${example}` : step.test === 'is' || step.test === 'isnt' ? 'Capitals don’t matter.' : undefined}
        />
      )}
      {values.length > 0 && <datalist id={listId}>{values.map((value) => <option key={value} value={value} />)}</datalist>}
    </>
  );
}

function Repeats({ step, set, columns }: FormProps<'repeats'>) {
  return (
    <>
      <ColumnsPick label="Rows are repeats when these match" all="Every column" options={columns} value={step.columns} onChange={(next) => set({ columns: next })} />
      <Choice label="Keep" value={step.last ? 'last' : 'first'} onChange={(value) => set({ last: value === 'last' })} options={[['first', 'The first one'], ['last', 'The last one']]} />
    </>
  );
}

function Split({ step, set, columns }: FormProps<'split'>) {
  return (
    <>
      <ColumnSelect label="Column" options={columns} value={step.column} onChange={(column) => set({ column })} />
      <MarkField label="Split at each" value={step.by} onChange={(by, join) => set({ by }, join)} />
      <Choice label="Turn the parts into" value={step.into} onChange={(into) => set({ into })} options={[['columns', 'Columns'], ['rows', 'Rows']]} />
      {step.into === 'columns' && (
        <>
          <SelectField label="At most" value={String(step.most)} onChange={(most) => set({ most: Number(most) })} hint={step.most > 1 ? 'Anything left over stays in the last column.' : undefined}>
            <option value="0">As many columns as it takes</option>
            {[2, 3, 4, 5, 6, 8, 10].map((most) => <option key={most} value={most}>{most} columns</option>)}
          </SelectField>
          <CheckField label="Keep the original column too" checked={step.keep} onChange={(keep) => set({ keep })} />
        </>
      )}
    </>
  );
}

function Join({ step, set, columns }: FormProps<'join'>) {
  return (
    <>
      <ColumnsPick label="Columns, in the order you tick them" options={columns} value={step.columns} onChange={(next) => set({ columns: next ?? [] })} />
      <MarkField label="Between them" value={step.by} none="Nothing" onChange={(by, join) => set({ by }, join)} />
      <TextField label="Name of the new column" value={step.name} placeholder={step.columns.map((key) => columns.find((column) => column.key === key)?.name ?? key).join(' and ') || 'New column'} onChange={(name) => set({ name }, 'name')} />
      <CheckField label="Keep the original columns too" checked={step.keep} onChange={(keep) => set({ keep })} />
    </>
  );
}

const TAKES: ReadonlyArray<readonly [Of<'part'>['take'], string]> = [
  ['before', 'What comes before something'], ['after', 'What comes after something'], ['between', 'What is between two things'], ['first', 'The first few characters'], ['last', 'The last few characters'], ['number', 'The first number in it'], ['pattern', 'What fits a pattern'],
];

function Part({ step, set, columns }: FormProps<'part'>) {
  const letters = step.take === 'first' || step.take === 'last';
  return (
    <>
      <ColumnSelect label="From" options={columns} value={step.column} onChange={(column) => set({ column })} />
      <SelectField label="Take" value={step.take} onChange={(take) => set({ take: take as Of<'part'>['take'], a: '', b: '' })}>
        {TAKES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </SelectField>
      {step.take === 'before' && <TextField label="Before this" value={step.a} autoFocus onChange={(a) => set({ a }, 'a')} />}
      {(step.take === 'after' || step.take === 'between') && <TextField label="After this" value={step.a} autoFocus onChange={(a) => set({ a }, 'a')} />}
      {step.take === 'between' && <TextField label="And before this" value={step.b} onChange={(b) => set({ b }, 'b')} />}
      {letters && <TextField label="How many characters" type="number" min={1} inputMode="numeric" value={step.a} autoFocus onChange={(a) => set({ a }, 'a')} />}
      {step.take === 'pattern' && <TextField label="Pattern" value={step.a} autoFocus onChange={(a) => set({ a }, 'a')} hint="A regular expression. With a part in brackets, only that part is taken." />}
      <TextField label="Name of the new column" value={step.name} placeholder={`${columns.find((column) => column.key === step.column)?.name ?? 'Column'}, ${step.take === 'number' ? 'number' : 'part'}`} onChange={(name) => set({ name }, 'name')} />
    </>
  );
}

function Fill({ step, set, columns }: FormProps<'fill'>) {
  return (
    <>
      <Choice label="Fill blank cells with" value={step.how} onChange={(how) => set({ how })} options={[['above', 'The cell above'], ['value', 'The same thing']]} />
      {step.how === 'value' && <TextField label="Fill in" value={step.value} autoFocus onChange={(value) => set({ value }, 'value')} />}
      <ColumnsPick label="In" all="Every column" options={columns} value={step.columns} onChange={(next) => set({ columns: next })} />
    </>
  );
}

function Change({ step, set, columns }: FormProps<'change'>) {
  return (
    <>
      <SelectField label="Change" value={step.to} onChange={(to) => set({ to: to as Of<'change'>['to'] })}>
        <option value="tidy">Tidy up extra spaces</option>
        <option value="common">Use one spelling for the same words</option>
        <option value="title">Capitalize Each Word</option>
        <option value="sentence">Capitalize the first word</option>
        <option value="upper">ALL CAPITALS</option>
        <option value="lower">all lowercase</option>
      </SelectField>
      {step.to === 'common' && <p className="field-hint">Oslo, oslo and OSLO all become the one used most.</p>}
      <ColumnsPick label="In" all="Every column" options={columns} value={step.columns} onChange={(next) => set({ columns: next })} />
    </>
  );
}

function Sort({ step, set, columns }: FormProps<'sort'>) {
  const change = (index: number, patch: Partial<Of<'sort'>['by'][number]>) => set({ by: step.by.map((item, place) => (place === index ? { ...item, ...patch } : item)) });
  const free = columns.find((column) => !step.by.some((item) => item.column === column.key));
  return (
    <>
      {step.by.map((item, index) => (
        <div className="pair" key={index}>
          <ColumnSelect label={index === 0 ? 'Sort by' : 'Then by'} options={columns} value={item.column} onChange={(column) => change(index, { column })} />
          <SelectField label="Order" value={item.down ? 'down' : 'up'} onChange={(value) => change(index, { down: value === 'down' })}>
            <option value="up">Lowest or A first</option>
            <option value="down">Highest or Z first</option>
          </SelectField>
          {step.by.length > 1 && <button type="button" className="icon-btn" aria-label={`Remove from the sort: ${columns.find((column) => column.key === item.column)?.name ?? item.column}`} onClick={() => set({ by: step.by.filter((_, place) => place !== index) })}><X size={16} aria-hidden="true" /></button>}
        </div>
      ))}
      {free && step.by.length < 4 && <button type="button" className="btn btn-small" onClick={() => set({ by: [...step.by, { column: free.key, down: false }] })}><Plus size={16} aria-hidden="true" />Another column</button>}
      <p className="field-hint">Blank cells always go last.</p>
    </>
  );
}

function Maths({ step, set, columns }: FormProps<'math'>) {
  return (
    <>
      <ColumnSelect label="Start with" options={columns} value={step.a} onChange={(a) => set({ a })} />
      <SelectField label="Then" value={step.op} onChange={(op) => set({ op: op as Of<'math'>['op'] })}>
        <option value="+">Add</option>
        <option value="-">Take away</option>
        <option value="*">Multiply by</option>
        <option value="/">Divide by</option>
      </SelectField>
      <SelectField label="This" value={step.b || '#'} onChange={(b) => set({ b: b === '#' ? '' : b })}>
        <option value="#">A number I type</option>
        {step.b && !columns.some((column) => column.key === step.b) && <option value={step.b}>A column that isn’t here</option>}
        {columns.map((column) => <option key={column.key} value={column.key}>{column.name}</option>)}
      </SelectField>
      {!step.b && <TextField label="Number" inputMode="decimal" value={step.value} autoFocus onChange={(value) => set({ value }, 'value')} hint="1.08, 15% and $5 all work. A date plus 30 is 30 days later." />}
      <TextField label="Name of the new column" value={step.name} placeholder="Named after what it does" onChange={(name) => set({ name }, 'name')} />
    </>
  );
}

function Match({ step, set, columns }: FormProps<'match'>) {
  const { work, file, doneOf } = useApp();
  const others = work.files.filter((item) => item.id !== file.id);
  const other = others.find((item) => item.id === step.file);
  const theirs: Option[] = other ? doneOf(other).view.columns.map((column) => ({ key: column.key, name: column.name })) : [];
  const alike = (name: string) => theirs.find((column) => column.name.trim().toLowerCase() === name.trim().toLowerCase())?.key ?? '';
  const nameOf = (key: string) => columns.find((column) => column.key === key)?.name ?? '';
  const chosen = step.theirs || alike(nameOf(step.mine));
  if (others.length === 0) return <p className="field-hint">Open the other file first. Then this step can look things up in it, the way VLOOKUP does.</p>;
  return (
    <>
      <SelectField label="Look in" value={other ? step.file : ''} onChange={(id) => { const next = others.find((item) => item.id === id); set({ file: id, theirs: '', bring: [], mine: (next && sharedColumn(columns, doneOf(next).view.columns)) ?? step.mine }); }}>
        {!other && <option value="">{step.file ? 'A file that isn’t open' : 'Choose a file'}</option>}
        {others.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SelectField>
      {other && (
        <>
          <ColumnSelect label="Match this column" options={columns} value={step.mine} onChange={(mine) => set({ mine })} />
          <ColumnSelect label={`With this one in ${other.name}`} options={theirs} value={chosen} onChange={(next) => set({ theirs: next })} />
          <ColumnsPick label="Bring over" options={theirs.filter((column) => column.key !== chosen)} value={step.bring} onChange={(bring) => set({ bring: bring ?? [] })} />
          <Choice
            label="Which rows to keep"
            value={step.keepMode ?? (step.only ? 'matched' : 'all')}
            onChange={(keepMode) => set({ keepMode, only: keepMode === 'matched' })}
            options={[['all', 'All rows'], ['matched', 'Only matches'], ['unmatched', 'No match']] as const}
          />
        </>
      )}
    </>
  );
}

const TOTALS: ReadonlyArray<readonly [Total, string]> = [['sum', 'Total'], ['average', 'Average'], ['count', 'How many'], ['least', 'Lowest'], ['most', 'Highest'], ['first', 'First one'], ['list', 'A list of them']];

function Group({ step, set, columns }: FormProps<'group'>) {
  const change = (index: number, patch: Partial<Of<'group'>['totals'][number]>) => set({ totals: step.totals.map((item, place) => (place === index ? { ...item, ...patch } : item)) });
  return (
    <>
      <ColumnsPick label="One row for each" options={columns} value={step.by} onChange={(by) => set({ by: by ?? [] })} />
      {step.totals.map((item, index) => (
        <div className="pair" key={index}>
          <SelectField label="Show the" value={item.how} onChange={(how) => change(index, { how: how as Total })}>
            {TOTALS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </SelectField>
          <SelectField label="Of" value={item.column} onChange={(column) => change(index, { column, ...(column ? {} : { how: 'count' as const }) })}>
            <option value="">Rows</option>
            {columns.map((column) => <option key={column.key} value={column.key}>{column.name}</option>)}
          </SelectField>
          <button type="button" className="icon-btn" aria-label={`Remove this figure: ${TOTALS.find(([id]) => id === item.how)![1]} of ${columns.find((column) => column.key === item.column)?.name ?? 'rows'}`} onClick={() => set({ totals: step.totals.filter((_, place) => place !== index) })}><X size={16} aria-hidden="true" /></button>
        </div>
      ))}
      <button type="button" className="btn btn-small" onClick={() => set({ totals: [...step.totals, { column: '', how: 'count' }] })}><Plus size={16} aria-hidden="true" />Add a figure</button>
      {step.totals.length === 0 && <p className="field-hint">With no figures, it counts the rows in each group.</p>}
    </>
  );
}

function Stack({ step, set, columns }: FormProps<'stack'>) {
  return (
    <>
      <ColumnsPick label="Columns to turn into rows" options={columns} value={step.columns} onChange={(next) => set({ columns: next ?? [] })} />
      <p className="field-hint">With Jan, Feb and Mar ticked, each row becomes three: one for each month.</p>
      <TextField label="Column for the names" value={step.name} placeholder="Name" onChange={(name) => set({ name }, 'name')} />
      <TextField label="Column for the values" value={step.value} placeholder="Value" onChange={(value) => set({ value }, 'value')} />
    </>
  );
}

function Edit({ step, set, table }: FormProps<'edit'>) {
  const cells = Object.entries(step.cells);
  const places = new Map(table.ids.map((id, index) => [String(id), index]));
  return (
    <>
      <ul className="typed">
        {cells.slice(0, 100).map(([key, value]) => {
          const bar = key.indexOf('|');
          const row = places.get(key.slice(0, bar));
          const at = table.columns.findIndex((column) => column.key === key.slice(bar + 1));
          const was = row === undefined || at < 0 ? null : table.rows[row][at];
          const where = row === undefined || at < 0 ? 'A cell that is no longer here' : `${table.columns[at].name}, row ${number(row + 1)}`;
          return (
            <li key={key}>
              <span>
                {where}
                <small>{was === null ? value || 'Blank' : <><del>{was || 'Blank'}</del> <ins>{value || 'Blank'}</ins></>}</small>
              </span>
              <button type="button" className="btn btn-quiet btn-small" aria-label={`Put back: ${where}`} onClick={() => set({ cells: Object.fromEntries(cells.filter(([other]) => other !== key)) })}>Put back</button>
            </li>
          );
        })}
      </ul>
      {cells.length > 100 && <p className="field-hint">And {number(cells.length - 100)} more.</p>}
    </>
  );
}

function Remove({ step, set, table }: FormProps<'remove'>) {
  const rows = new Map(table.ids.map((id, index) => [String(id), index]));
  return (
    <>
      <ul className="typed">
        {step.rows.slice(0, 100).map((id) => {
          const row = rows.get(String(id));
          const where = row === undefined ? 'A row that is no longer here' : `Row ${number(row + 1)}`;
          return (
            <li key={id}>
              <span>
                {where}
                <small>{row === undefined ? '' : table.rows[row].filter((cell) => cell.trim()).slice(0, 4).join(', ') || 'Blank'}</small>
              </span>
              <button type="button" className="btn btn-quiet btn-small" aria-label={`Bring back: ${where}`} onClick={() => set({ rows: step.rows.filter((other) => other !== id) })}>Bring back</button>
            </li>
          );
        })}
      </ul>
      {step.rows.length > 100 && <p className="field-hint">And {count(step.rows.length - 100, 'more row')}.</p>}
    </>
  );
}

const FORMS: { [T in StepType]: ((props: FormProps<T>) => JSX.Element) | null } = {
  replace: Replace, rows: Rows, repeats: Repeats, split: Split, join: Join, part: Part, fill: Fill, change: Change, sort: Sort, math: Maths, match: Match, group: Group, stack: Stack, turn: null,
  number: ({ step, set }) => <TextField label="Name of the new column" value={step.name} placeholder="No." onChange={(name) => set({ name }, 'name')} />,
  edit: Edit, remove: Remove,
};

/** The choices for one step. Every change shows in the table straight away. */
export function StepForm({ step, table, onChange }: { step: Step; table: Table; onChange: (step: Step, join?: string) => void }) {
  const Form = FORMS[step.type] as ((props: { step: Step; set: (patch: Partial<Step>, join?: string) => void; columns: readonly Option[]; table: Table }) => JSX.Element) | null;
  if (!Form) return <p className="field-hint">The first column becomes the names, and every other column becomes a row.</p>;
  return <Form step={step} set={(patch, join) => onChange({ ...step, ...patch } as Step, join)} columns={table.columns} table={table} />;
}
