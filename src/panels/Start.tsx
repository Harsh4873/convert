import { useRef, useState } from 'react';
import { EXAMPLES } from '../data/examples';
import { Field } from '../ui/fields';
import { Section } from '../ui/parts';

/** Ways to add a file. The whole page is this until something is open. */
export function AddFile({ onFiles, onText, onExample, first }: { onFiles: (files: File[]) => void; onText: (text: string, html: string) => void; onExample: (id: string) => void; first?: boolean }) {
  const [text, setText] = useState('');
  /** The other form of what was pasted, for as long as nobody has changed the text. */
  const html = useRef('');
  const pasting = useRef(false);
  const add = () => { if (text.trim()) onText(text, html.current); };
  return (
    <>
      <label className="drop">
        <strong>Choose files</strong>
        <span>or drop them anywhere on this page</span>
        <input type="file" multiple onChange={(event) => { onFiles([...(event.target.files ?? [])]); event.target.value = ''; }} />
      </label>
      <form className="paste" onSubmit={(event) => { event.preventDefault(); add(); }}>
        <Field label="Or paste text or a table">
          {(props) => (
            <textarea
              {...props} className="input mono" rows={first ? 6 : 4} spellCheck={false} value={text} placeholder={'Name    Size\nReport  12 KB'}
              onPaste={(event) => { html.current = text ? '' : event.clipboardData.getData('text/html'); pasting.current = true; }}
              onChange={(event) => { if (!pasting.current) html.current = ''; pasting.current = false; setText(event.target.value); }}
              onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); add(); } }}
            />
          )}
        </Field>
        <button type="submit" className="btn btn-primary" disabled={!text.trim()}>Turn into a table</button>
      </form>
      <Section title="Try an example">
        <ul className="examples">
          {EXAMPLES.map((example) => <li key={example.id}><button type="button" onClick={() => onExample(example.id)}><span>{example.name}</span><small>{example.about}</small></button></li>)}
        </ul>
      </Section>
    </>
  );
}

export function StartPage(props: Parameters<typeof AddFile>[0]) {
  return (
    <main className="start" id="main" tabIndex={-1}>
      <h1>Turn text into a spreadsheet</h1>
      <p>Text, logs, CSV, JSON and copied tables come out as Excel files with real numbers and dates. You can clean them up on the way.</p>
      <AddFile {...props} first />
      <Section title="What it reads">
        <ul className="reads">
          <li>Text with commas, tabs, semicolons, bars or spaces between cells</li>
          <li>Output copied from a terminal, with or without lines drawn around it</li>
          <li>Server logs, settings files and lists of names and values</li>
          <li>JSON, web pages, Markdown and LaTeX tables</li>
          <li>Excel files, Word tables, and zip files with any of these inside</li>
        </ul>
        <p className="section-note">Files are read in this browser and never uploaded.</p>
      </Section>
    </main>
  );
}
