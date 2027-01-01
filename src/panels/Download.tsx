import { ArrowDown, ArrowUp, Copy, Download as DownloadIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useApp } from '../context';
import { baseName, chosenFiles, peek, sheetsFor, usualName } from '../data/download';
import { formatName, type Recent } from '../data/recent';
import { TYPES, writeText } from '../lib/output';
import type { Output, OutputType } from '../types';
import { CheckField, Choice, SelectField, TextField } from '../ui/fields';
import { Section, count } from '../ui/parts';

const COLORS: ReadonlyArray<readonly [Output['color'], string]> = [['green', 'Green'], ['blue', 'Blue'], ['gray', 'Gray'], ['none', 'None']];
const day = (time: number) => new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(new Date(time).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });

export function DownloadPanel({ name, onName, busy, onDownload, onCopy, recent, onAgain, onClear }: {
  name: string; onName: (name: string) => void; busy: boolean; onDownload: () => void; onCopy: () => void; recent: readonly Recent[]; onAgain: (item: Recent) => void; onClear: () => void;
}) {
  const { work, file, doneOf, setOutput, changeOne, moveFile, toast } = useApp();
  const [copiedText, setCopiedText] = useState(false);
  const { output, files } = work;
  const excel = output.type === 'xlsx';
  const chosen = chosenFiles(work, file.id);
  const sheets = useMemo(() => sheetsFor(work, file.id, doneOf), [work, file.id, doneOf]);
  const rows = sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  const columns = Math.max(0, ...sheets.map((sheet) => sheet.columns.length));
  const emptySheet = sheets.some((sheet) => sheet.columns.length === 0);
  const activeSheet = useMemo(() => {
    const activeName = baseName(file.name).toLowerCase();
    return sheets.find((sheet) => sheet.name.toLowerCase() === (file.sheet?.trim().toLowerCase() || activeName)) ?? sheets[0];
  }, [sheets, file.name, file.sheet]);
  const splitOptions = useMemo(() => {
    const single = chosen.length === 1 ? doneOf(chosen[0]).view.columns : output.which === 'stacked' ? sheets[0]?.columns ?? [] : [];
    return single.map((col) => col.name);
  }, [chosen, doneOf, output.which, sheets]);
  const preview = useMemo(() => (activeSheet && !excel ? peek(activeSheet, work) : ''), [activeSheet, work, excel]);
  const zipped = (!excel || output.which === 'zip' || (Boolean(output.splitBy) && sheets.length > 1 && !excel)) && sheets.length > 1;
  const stacked = output.which === 'stacked' && files.length > 1;
  const named = excel && !stacked && !output.splitBy;

  return (
    <>
      <Section title="Download">
        <SelectField label="Format" value={output.type} onChange={(type) => setOutput({ type: type as OutputType })} hint={TYPES[output.type].about}>
          {(Object.keys(TYPES) as OutputType[]).map((type) => <option key={type} value={type}>{TYPES[type].name} (.{TYPES[type].ending})</option>)}
        </SelectField>
        {files.length > 1 && (
          <SelectField label="Open files" value={output.which} onChange={(which) => setOutput({ which: which as Output['which'] })} hint={output.which === 'stacked' ? 'Columns with the same name line up, and a first column says which file each row came from.' : undefined}>
            <option value="each">{excel ? 'A sheet for each file' : 'Each on its own, in a zip'}</option>
            {excel && <option value="zip">A workbook for each, in a zip</option>}
            <option value="stacked">All together in one table</option>
            <option value="one">Only {file.name}</option>
          </SelectField>
        )}
        {splitOptions.length > 0 && (
          <SelectField label="Split into sheets/files by" value={output.splitBy ?? ''} onChange={(splitBy) => setOutput({ splitBy })} hint={output.splitBy ? 'Up to 100 groups; extras go into Other.' : undefined}>
            <option value="">Don’t split</option>
            {splitOptions.map((colName) => <option key={colName} value={colName}>{colName}</option>)}
          </SelectField>
        )}
        <TextField label="File name" value={name} placeholder={usualName(work, file.id)} onChange={onName} maxLength={120} hint={`Ends in .${zipped ? 'zip' : TYPES[output.type].ending}`} />
        <p className="section-note">{zipped ? `${count(sheets.length, 'file')}, ` : excel && sheets.length > 1 ? `${count(sheets.length, 'sheet')}, ` : ''}{count(rows, 'row')} and {count(columns, 'column')}{sheets.length > 1 ? ' at most' : ''}</p>
        {emptySheet && <p className="field-error" role="alert">Every sheet needs at least one ticked column before downloading.</p>}
        <div className="buttons">
          <button type="button" className="btn btn-primary" disabled={busy || emptySheet} onClick={onDownload}><DownloadIcon size={18} aria-hidden="true" />{busy ? 'Working' : 'Download'}</button>
          <button type="button" className="btn" disabled={emptySheet} onClick={onCopy}><Copy size={18} aria-hidden="true" />Copy table</button>
          {!excel && activeSheet && activeSheet.rows.length <= 5000 && (
            <button
              type="button" className="btn" disabled={activeSheet.columns.length === 0}
              onClick={async () => {
                try {
                  const full = [...writeText(activeSheet, output.type as Exclude<OutputType, 'xlsx'>, output)].join('');
                  await navigator.clipboard.writeText(full);
                  setCopiedText(true);
                  setTimeout(() => setCopiedText(false), 1800);
                  toast(`Copied ${activeSheet.name} as ${TYPES[output.type].name}.`);
                } catch {
                  toast('The browser didn’t allow copying. Try Download instead.');
                }
              }}
            >
              <Copy size={18} aria-hidden="true" />{copiedText ? 'Copied' : `Copy .${TYPES[output.type].ending}`}
            </button>
          )}
        </div>
      </Section>

      {excel ? (
        <Section title="In the spreadsheet">
          <Choice label="Color of the names" value={output.color} onChange={(color) => setOutput({ color })} options={COLORS} />
          <CheckField label="Keep the names in view when scrolling" checked={output.freeze} onChange={(freeze) => setOutput({ freeze })} />
          <CheckField label="Filter buttons on the names" checked={output.filter} onChange={(filter) => setOutput({ filter })} />
          <CheckField label="Shade every other row" checked={output.stripes} onChange={(stripes) => setOutput({ stripes })} />
          <CheckField label="Totals under the last row" hint={output.totals ? 'Open a column to change what is worked out for it.' : undefined} checked={output.totals} onChange={(totals) => setOutput({ totals })} />
          <CheckField label="A second sheet about the columns" hint="What each one holds, how many blanks, lowest, highest and average" checked={output.about} onChange={(about) => setOutput({ about })} />
        </Section>
      ) : (
        <Section title="In the file">
          {output.type === 'json' ? <p className="section-note">Numbers stay numbers, dates are written like 2026-12-25 and blank cells are null.</p>
            : output.type === 'sql' ? (
              <>
                <CheckField label="Include CREATE TABLE at the top" checked={Boolean(output.sqlSchema)} onChange={(sqlSchema) => setOutput({ sqlSchema })} />
                <TextField label="Table name" value={output.sqlTable ?? ''} placeholder={activeSheet?.name || 'data'} maxLength={80} onChange={(sqlTable) => setOutput({ sqlTable })} />
                <p className="section-note">Columns with odd text stay TEXT. Numbers and true/false stay unquoted, blanks become NULL, and apostrophes are doubled safely.</p>
              </>
            )
              : (
            <CheckField
              label="Write numbers and dates plainly" checked={output.plain} onChange={(plain) => setOutput({ plain })}
              hint={output.type === 'csv' || output.type === 'tsv' ? '1234.5 and 2026-12-25, which other programs read more easily. Otherwise cells stay the way they were written.' : '1234.5 and 2026-12-25 instead of $1,234.50 and Dec 25, 2026.'}
            />
          )}
          {preview && <pre className="peek" tabIndex={0} aria-label="The first lines of the file">{preview}</pre>}
        </Section>
      )}

      {(named || (stacked && chosen.length > 1)) && (
        <Section title={stacked ? 'Order of the files' : chosen.length === 1 ? 'Sheet name' : 'Sheets'}>
          {chosen.map((item, index) => (
            <div key={item.id} className="sheet">
              {named ? (
                <TextField
                  label={chosen.length === 1 ? 'Name' : item.name} wrap={chosen.length === 1 ? 'bare' : ''} value={item.sheet ?? ''} placeholder={baseName(item.name).slice(0, 31)} maxLength={31}
                  onChange={(sheet) => changeOne(item.id, 'Sheet name', (one) => ({ ...one, sheet: sheet || undefined }), 'sheet')}
                />
              ) : <span>{item.name}</span>}
              {chosen.length > 1 && (
                <span className="step-tools">
                  <button type="button" className="icon-btn" aria-label={`Move up: ${item.name}`} disabled={index === 0} onClick={() => moveFile(item.id, -1)}><ArrowUp size={16} aria-hidden="true" /></button>
                  <button type="button" className="icon-btn" aria-label={`Move down: ${item.name}`} disabled={index === chosen.length - 1} onClick={() => moveFile(item.id, 1)}><ArrowDown size={16} aria-hidden="true" /></button>
                </span>
              )}
            </div>
          ))}
        </Section>
      )}

      {recent.length > 0 && (
        <Section title="Past downloads" action={<button type="button" className="btn btn-quiet btn-small" onClick={onClear}>Clear</button>}>
          <ul className="recent">
            {recent.slice(0, 12).map((item) => (
              <li key={item.id}>
                <span>{item.filename}<small>{day(item.timestamp)}, {formatName(item.format)}, {count(item.rowCount, 'row')}</small></span>
                {item.setup && <button type="button" className="btn btn-small" aria-label={`Use the setup from ${item.filename} again`} onClick={() => onAgain(item)}>Use again</button>}
              </li>
            ))}
          </ul>
          <p className="section-note">Only the name, the size and what was done are remembered here, never what was in a file.</p>
        </Section>
      )}
    </>
  );
}
