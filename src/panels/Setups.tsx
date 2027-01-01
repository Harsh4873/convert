import { useState } from 'react';
import type { SavedSetup, SetupsState } from '../data/setups';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/fields';
import { Section, count, list } from '../ui/parts';

const PROBLEMS = {
  full: 'This browser is out of storage space, so your latest setup isn’t saved. Remove some setups or clear some space.',
  blocked: 'This browser is blocking storage, so setups won’t be here next time. Private windows often do this.',
};

export function SetupsDialog({ state, canSave, saveName, onClose, onSave, onUse, onRename, onRemove, onExport, onImport }: {
  state: SetupsState; canSave: boolean; saveName: string; onClose: () => void; onSave: (name: string) => void; onUse: (setup: SavedSetup) => void;
  onRename: (id: string, name: string) => void; onRemove: (setup: SavedSetup) => void; onExport: () => void; onImport: (file: File) => Promise<string>;
}) {
  const [name, setName] = useState(saveName);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [said, setSaid] = useState('');
  const same = state.list.some((setup) => setup.name.toLowerCase() === name.trim().toLowerCase());
  const save = () => { onSave(name.trim()); setSaid(same ? `Replaced ${name.trim()}.` : `Saved ${name.trim()}.`); };

  return (
    <Dialog title="Setups" onClose={onClose} actions={<button type="button" className="btn push" onClick={onClose}>Close</button>}>
      <p className="section-note">A setup remembers how a file is read, its columns, its steps and how the download looks, so the next file like it takes one click. Nothing from the file itself is saved.</p>
      {state.problem && <p className="notice notice-danger" role="alert">{PROBLEMS[state.problem]}</p>}
      {canSave && (
        <Section title="Save this file’s setup">
          <form className="inline-form" onSubmit={(event) => { event.preventDefault(); if (name.trim()) save(); }}>
            <TextField label="Name" wrap="bare" value={name} onChange={setName} maxLength={80} placeholder="Name it, such as Monthly orders" />
            <button type="submit" className="btn btn-primary" disabled={!name.trim()}>{same ? 'Replace' : 'Save'}</button>
          </form>
        </Section>
      )}
      <p role="status" className={said ? 'section-note' : 'sr-only'}>{said}</p>
      <Section title={state.list.length > 0 ? 'Saved' : undefined}>
        {state.list.length === 0 && <p className="section-note">Nothing is saved yet.</p>}
        <ul className="setups">
          {state.list.map((setup) => (
            <li key={setup.id}>
              {renaming?.id === setup.id ? (
                <form className="inline-form" onSubmit={(event) => { event.preventDefault(); if (renaming.name.trim()) { onRename(setup.id, renaming.name); setRenaming(null); } }}>
                  <TextField label="New name" wrap="bare" autoFocus value={renaming.name} maxLength={80} onChange={(next) => setRenaming({ id: setup.id, name: next })} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRenaming(null); } }} />
                  <button type="submit" className="btn">Rename</button>
                </form>
              ) : (
                <>
                  <span>{setup.name}<small>{setup.names.length > 0 ? `For files with ${list(setup.names.length > 3 ? [...setup.names.slice(0, 3), count(setup.names.length - 3, 'more column')] : setup.names)}` : 'From the earlier version of Convert'}</small></span>
                  <span className="setup-tools">
                    {canSave && <button type="button" className="btn btn-small" aria-label={`Use ${setup.name}`} onClick={() => onUse(setup)}>Use</button>}
                    <button type="button" className="btn btn-quiet btn-small" aria-label={`Rename ${setup.name}`} onClick={() => setRenaming({ id: setup.id, name: setup.name })}>Rename</button>
                    <button type="button" className="btn btn-quiet btn-small" aria-label={`Remove ${setup.name}`} onClick={() => onRemove(setup)}>Remove</button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </Section>
      <div className="buttons">
        {state.list.length > 0 && <button type="button" className="btn btn-small" onClick={onExport}>Save all to a file</button>}
        <label className="btn btn-small file-btn">
          Add from a file
          <input
            type="file" accept=".json,application/json" onChange={async (event) => {
              const input = event.currentTarget;
              const [file] = input.files ?? [];
              if (file) setSaid(await onImport(file));
              input.value = '';
            }}
          />
        </label>
      </div>
    </Dialog>
  );
}
