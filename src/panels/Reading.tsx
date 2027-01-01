import { useEffect, useState } from 'react';
import { useApp } from '../context';
import { startReading } from '../data/open';
import { linesOf } from '../lib/cells';
import { ENCODINGS, decode } from '../lib/encoding';
import { patternParts } from '../lib/logs';
import type { Layout, Reading as ReadingChoices } from '../types';
import { CheckField, SelectField, TextField } from '../ui/fields';
import { WHY } from '../ui/Lines';
import { Section, count, number } from '../ui/parts';

const SEPARATORS: ReadonlyArray<readonly [string, string]> = [[',', 'Commas'], ['\t', 'Tabs'], [';', 'Semicolons'], ['|', 'Vertical bars'], [' ', 'Spaces'], ['  ', 'Two or more spaces']];
const LAYOUTS: ReadonlyArray<readonly [Exclude<Layout, 'separated'>, string]> = [
  ['aligned', 'Columns lined up with spaces'], ['ruled', 'A table drawn with lines'], ['pairs', 'Names and values'], ['json', 'JSON'], ['log', 'Log lines'], ['pattern', 'A pattern you write'], ['html', 'A web page'], ['latex', 'A LaTeX table'], ['lines', 'One cell for each line'],
];

/** How a file was read, in a few words. */
export function layoutName(layout: Layout, separator: string | null): string {
  if (layout !== 'separated') return LAYOUTS.find(([id]) => id === layout)![1];
  return SEPARATORS.find(([id]) => id === separator)?.[1] ?? (separator ? `Cells split at “${separator}”` : 'Commas');
}

export function Reading() {
  const { file, work, done, changeFile, changeOthers, showLine, toast } = useApp();
  const { reading } = file;
  const { used, parts, leftOut, canName } = done.read;
  const known = SEPARATORS.some(([id]) => id === reading.separator);
  const [other, setOther] = useState(false);
  /** Nothing typed yet, so the table stays as it was. */
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    if (reading.separator === null || known) { setOther(false); setEmpty(false); }
  }, [reading.separator, known]);
  const set = (label: string, patch: Partial<ReadingChoices>, join?: string) => changeFile(label, (item) => ({ ...item, reading: { ...item.reading, ...patch } }), join);

  const isOther = reading.layout === 'separated' && reading.separator !== null && (other || !known);
  const layout = reading.layout === null ? 'auto' : isOther ? 'other' : reading.layout === 'separated' ? `sep ${reading.separator ?? ''}` : reading.layout;
  const choose = (value: string) => {
    setOther(value === 'other');
    setEmpty(value === 'other');
    if (value === 'auto') set('Reading choice', { layout: null, separator: null, part: null });
    else if (value === 'other') set('Reading choice', { layout: 'separated', separator: used.separator ?? ',', part: null });
    else if (value.startsWith('sep ')) set('Reading choice', { layout: 'separated', separator: value.slice(4), part: null });
    else set('Reading choice', { layout: value as Layout, separator: null, part: null });
  };
  const start = startReading(file);
  const changed = (Object.keys(start) as Array<keyof ReadingChoices>).some((key) => key !== 'pattern' && start[key] !== reading[key]);
  const others = work.files.filter((item) => item.id !== file.id && Boolean(item.cells) === Boolean(file.cells));
  const lines = file.text === undefined ? [] : linesOf(file.text);
  const skipped = leftOut.filter((item) => item.why === 'above' || item.why === 'skipped').length;
  const text = !file.cells;

  return (
    <>
      <Section title="How this file is read" note={text ? 'Change these when rows or columns come out wrong.' : 'Excel keeps cells apart already, so there is little to choose.'}>
        {text && (
          <SelectField label="Layout" value={layout} onChange={choose}>
            <option value="auto">Worked out: {layoutName(used.layout, used.separator).replace(/^./, (letter) => letter.toLowerCase()).replace(/^json/, 'JSON')}</option>
            <optgroup label="Something between cells">
              {SEPARATORS.map(([id, name]) => <option key={id} value={`sep ${id}`}>{name}</option>)}
              <option value="other">Something else</option>
            </optgroup>
            <optgroup label="Other layouts">{LAYOUTS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</optgroup>
          </SelectField>
        )}
        {isOther && <TextField label="Between cells" autoFocus={empty} value={empty ? '' : reading.separator ?? ''} maxLength={12} onChange={(separator) => { setEmpty(!separator); if (separator) set('Reading choice', { separator }, 'separator'); }} hint="One or more characters, such as :: or ~" />}
        {reading.layout === 'pattern' && (
          <TextField
            label="Pattern for each line" value={reading.pattern} onChange={(pattern) => set('Pattern', { pattern }, 'pattern')}
            error={patternParts(reading.pattern) ? null : 'Put each part you want in curly brackets.'}
            hint={<>Curly brackets mark a column. For <code>[a1] 5 apples</code>, write <code>{'[{Code}] {Count} {Fruit}'}</code>. {count(done.read.table.rows.length, 'line')} {done.read.table.rows.length === 1 ? 'fits' : 'fit'}.</>}
          />
        )}
        {parts.length > 1 && (
          <SelectField label="Which table" value={used.part ?? ''} onChange={(part) => set('Table choice', { part })}>
            {parts.map((part) => <option key={part.id} value={part.id}>{part.name}</option>)}
          </SelectField>
        )}
        {canName && <CheckField label="The first row holds the column names" checked={used.names} onChange={(names) => set('Column names', { names })} />}
        {(canName || reading.skip !== null) && (
          <TextField
            label={text ? 'Lines to skip at the top' : 'Rows to skip at the top'} type="number" min={0} inputMode="numeric" value={reading.skip === null ? '' : String(reading.skip)} placeholder={skipped > 0 ? `${skipped}, worked out` : '0'}
            onChange={(value) => set('Lines to skip', { skip: value === '' ? null : Math.max(0, Math.floor(Number(value)) || 0) }, 'skip')}
          />
        )}
      </Section>

      <Section title="Numbers and dates">
        {text && (
          <SelectField label="Numbers are written like" value={reading.decimal ?? ''} onChange={(value) => set('Number style', { decimal: (value || null) as ReadingChoices['decimal'] })}>
            <option value="">Worked out from the file</option>
            <option value="point">1,234.50</option>
            <option value="comma">1.234,50</option>
          </SelectField>
        )}
        <SelectField label="A date like 5/4/2026 is" value={reading.dates ?? ''} onChange={(value) => set('Date order', { dates: (value || null) as ReadingChoices['dates'] })}>
          <option value="">Worked out from the file</option>
          <option value="month">May 4, month first</option>
          <option value="day">April 5, day first</option>
        </SelectField>
        <CheckField label="NA, null and - mean blank" hint="Only in columns of numbers or dates" checked={reading.blanks} onChange={(blanks) => set('Blank words', { blanks })} />
      </Section>

      <Section title="Small things">
        {text && <TextField label="Leave out lines starting with" value={reading.comment} maxLength={8} placeholder="Nothing" onChange={(comment) => set('Comment mark', { comment }, 'comment')} wrap="field-short" />}
        <CheckField label="Trim spaces around each cell" checked={reading.trim} onChange={(trim) => set('Trimming', { trim })} />
        {text && <CheckField label="Quote marks hold a cell together" checked={reading.quotes} onChange={(quotes) => set('Quote marks', { quotes })} />}
        {file.bytes && (
          <SelectField
            label="Letters look wrong?" value={reading.encoding ?? ''} hint="This file isn’t saved as UTF-8, so its letters were guessed."
            onChange={(value) => changeFile('Letters', (item) => ({ ...item, text: decode(item.bytes!, value || null).text, reading: { ...item.reading, encoding: value || null } }))}
          >
            <option value="">Guessed</option>
            {ENCODINGS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </SelectField>
        )}
        {(changed || others.length > 0) && (
          <div className="buttons">
            {changed && <button type="button" className="btn btn-small" onClick={() => { setOther(false); changeFile('Reading choices', (item) => ({ ...item, reading: startReading(item), ...(item.bytes ? { text: decode(item.bytes, null).text } : {}) })); }}>Undo all of these</button>}
            {changed && others.length > 0 && (
              <button
                type="button" className="btn btn-small"
                onClick={() => {
                  // Which table and which letters belong to one file only.
                  const patch = Object.fromEntries((Object.keys(start) as Array<keyof ReadingChoices>).filter((key) => key !== 'encoding' && key !== 'part' && start[key] !== reading[key]).map((key) => [key, reading[key]]));
                  if (Object.keys(patch).length === 0) { toast('Nothing to copy — only the file’s encoding or table changed.'); return; }
                  changeOthers('Reading choices', (item) => (Boolean(item.cells) === Boolean(file.cells) ? { ...item, reading: { ...item.reading, ...patch } } : item));
                  toast(others.length === 1 ? 'The other file is read the same way now.' : `The other ${number(others.length)} files are read the same way now.`);
                }}
              >
                Read the other {others.length === 1 ? 'file' : `${number(others.length)} files`} this way
              </button>
            )}
          </div>
        )}
      </Section>

      {leftOut.length > 0 && text && (
        <Section title={`${count(leftOut.length, 'line')} left out`}>
          <ul className="left-out">
            {leftOut.slice(0, 8).map(({ line, why }) => (
              <li key={`${line} ${why}`}>
                <button type="button" onClick={() => showLine(line)}>
                  <span>Line {number(line)}</span>
                  <small>{WHY[why]}</small>
                  <code>{(lines[line - 1] ?? '').trim().slice(0, 120) || ' '}</code>
                </button>
              </li>
            ))}
          </ul>
          {leftOut.length > 8 && <p className="section-note">And {number(leftOut.length - 8)} more. They are faded in the original text.</p>}
        </Section>
      )}
    </>
  );
}
