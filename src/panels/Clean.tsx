import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useApp } from '../context';
import type { Check } from '../lib/checks';
import type { Step, StepType } from '../types';
import { BackButton, Section, number } from '../ui/parts';
import { sayStep } from '../lib/steps';
import { withColumn } from './Columns';
import { StepForm } from './StepForm';
import { startStep } from './stepStart';

const GROUPS: ReadonlyArray<readonly [string, ReadonlyArray<readonly [StepType, string]>]> = [
  ['Rows', [['rows', 'Keep or remove rows'], ['repeats', 'Remove repeats'], ['sort', 'Sort'], ['group', 'Group and add up'], ['number', 'Number the rows']]],
  ['Cells', [['replace', 'Find and replace'], ['fill', 'Fill blanks'], ['change', 'Spaces, capitals and spelling']]],
  ['Columns', [['split', 'Split a column'], ['join', 'Join columns'], ['part', 'Take a part of a column'], ['math', 'Work out a new column'], ['match', 'Look up from another file'], ['stack', 'Turn columns into rows'], ['turn', 'Swap rows and columns']]],
];
export const STEP_NAMES = Object.fromEntries([...GROUPS.flatMap(([, steps]) => steps), ['edit', 'Cells typed over'], ['remove', 'Rows taken out']]) as Record<StepType, string>;

export function Clean({ checks, offer, onSave }: { checks: readonly Check[]; offer: ReactNode; onSave: () => void }) {
  const { file, item } = useApp();
  const index = file.steps.findIndex((step) => step.id === item);
  return index >= 0 ? <OneStep key={file.steps[index].id} step={file.steps[index]} index={index} /> : <AllSteps checks={checks} offer={offer} onSave={onSave} />;
}

/** Names for the columns a step uses, as they were when it ran. */
function useSay() {
  const { work, file, done, doneOf } = useApp();
  return (step: Step, index: number) => {
    const table = done.before[index];
    const lookupFile = step.type === 'match' ? work.files.find((other) => other.id === step.file && other.id !== file.id) : undefined;
    const lookupCols = lookupFile ? doneOf(lookupFile).view.columns : undefined;
    const nameOf = (key: string) => table?.columns.find((column) => column.key === key)?.name ?? lookupCols?.find((column) => column.key === key)?.name ?? (key.includes(':') || !key ? 'a column' : key);
    return sayStep(step, nameOf, (id) => work.files.find((other) => other.id === id && other.id !== file.id)?.name ?? 'another file');
  };
}

function AllSteps({ checks, offer, onSave }: { checks: readonly Check[]; offer: ReactNode; onSave: () => void }) {
  const app = useApp();
  const { work, file, done, go, changeFile, changeOthers, addStep, showRows, toast } = app;
  const say = useSay();
  const { steps } = file;
  const others = work.files.filter((item) => item.id !== file.id);
  const move = (index: number, by: number) => changeFile('Step order', (item) => {
    const next = item.steps.slice();
    const [step] = next.splice(index, 1);
    next.splice(index + by, 0, step);
    return { ...item, steps: next };
  });
  const remove = (step: Step) => changeFile('Remove a step', (item) => ({ ...item, steps: item.steps.filter((other) => other.id !== step.id) }));
  const changed = steps.some((step) => step.type !== 'edit' && step.type !== 'remove') || file.columns.length > 0 || file.order.length > 0;

  function follow(check: Check) {
    const { step, reading, columns, rows } = check;
    if (step) addStep(step);
    else if (rows) showRows(rows, check.text.split(':')[0]);
    else if (reading) changeFile('Reading choice', (item) => ({ ...item, reading: { ...item.reading, ...reading } }));
    else if (columns) changeFile('Leave out columns', (item) => columns.reduce((next, { key, ...patch }) => withColumn(next, key, patch), item));
  }

  return (
    <>
      {offer}
      {checks.length > 0 && (
        <Section title="Worth a look">
          <ul className="checks">
            {checks.map((check) => (
              <li key={check.id}>
                <p>{check.text}</p>
                {check.label && <button type="button" className="btn btn-small" onClick={() => follow(check)}>{check.label}</button>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Steps" note={steps.length === 0 ? 'Nothing has been changed yet. Pick a step below, or double-click a cell to type over it.' : 'They run from the top down. Your file itself never changes.'}>
        {steps.length > 0 && (
          <ol className="steps">
            {steps.map((step, index) => {
              const result = done.steps[index];
              const text = say(step, index);
              return (
                <li key={step.id} className={step.on ? '' : 'is-off'}>
                  <input type="checkbox" aria-label={`Use this step: ${text}`} checked={step.on} onChange={(event) => changeFile(event.target.checked ? 'Turn a step on' : 'Turn a step off', (item) => ({ ...item, steps: item.steps.map((other) => (other.id === step.id ? { ...other, on: event.target.checked } : other)) }))} />
                  <button type="button" className="step-text" onClick={() => go('clean', step.id)}>
                    <span>{text}</span>
                    <small className={result?.problem ? 'is-problem' : ''}>{!step.on ? 'Off' : result?.problem ?? result?.did}</small>
                  </button>
                  <span className="step-tools">
                    {steps.length > 1 && <button type="button" className="icon-btn" aria-label={`Move up: ${text}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} aria-hidden="true" /></button>}
                    {steps.length > 1 && <button type="button" className="icon-btn" aria-label={`Move down: ${text}`} disabled={index === steps.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} aria-hidden="true" /></button>}
                    <button type="button" className="icon-btn" aria-label={`Remove this step: ${text}`} onClick={() => remove(step)}><X size={16} aria-hidden="true" /></button>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {changed && (
          <div className="buttons">
            <button type="button" className="btn btn-small" onClick={onSave}>Save as a setup</button>
            {others.length > 0 && (
              <button
                type="button" className="btn btn-small"
                onClick={() => {
                  changeOthers('Same steps', (item) => ({ ...item, steps: steps.filter((step) => step.type !== 'edit' && step.type !== 'remove').map((step) => ({ ...step })), columns: file.columns, order: file.order }));
                  toast(others.length === 1 ? 'The other file has the same steps now.' : `The other ${number(others.length)} files have the same steps now.`);
                }}
              >
                Do the same to the other {others.length === 1 ? 'file' : `${number(others.length)} files`}
              </button>
            )}
          </div>
        )}
      </Section>

      <Section title="Add a step">
        {GROUPS.map(([title, types]) => (
          <div key={title} className="add-group">
            <h3>{title}</h3>
            <div className="chips">
              {types.map(([type, name]) => <button key={type} type="button" className="btn btn-small" onClick={() => addStep(startStep(type, app), true)}>{name}</button>)}
            </div>
          </div>
        ))}
      </Section>
    </>
  );
}

function OneStep({ step, index }: { step: Step; index: number }) {
  const { done, go, changeFile, showRows } = useApp();
  const say = useSay();
  const result = done.steps[index];
  const table = done.before[index];
  const after = done.before[index + 1] ?? done.view.table;
  const change = (next: Step, join?: string) => changeFile(STEP_NAMES[step.type], (item) => ({ ...item, steps: item.steps.map((other) => (other.id === step.id ? next : other)) }), join && `${step.id} ${join}`);
  const status = useMemo(() => (!step.on ? 'This step is off.' : result?.problem ?? `${result?.did ?? ''}.`.replace(/\.\.$/, '.')), [step.on, result]);
  const changedIds = useMemo(() => {
    if (!step.on || !table || !after || result?.problem) return [];
    const beforeMap = new Map(table.ids.map((id, rowIdx) => [String(id), table.rows[rowIdx]]));
    const idsOut: Array<number | string> = [];
    after.ids.forEach((id, rowIdx) => {
      const prev = beforeMap.get(String(id));
      const cur = after.rows[rowIdx];
      if (!prev || prev.length !== cur.length || prev.some((val, colIdx) => val !== cur[colIdx])) {
        idsOut.push(id);
      }
    });
    return idsOut;
  }, [step.on, table, after, result?.problem]);
  return (
    <>
      <BackButton onClick={() => go('clean', null)}>All steps</BackButton>
      <Section title={STEP_NAMES[step.type]}>
        <StepForm step={step} table={table} onChange={change} />
        <p className={result?.problem ? 'result is-problem' : 'result'} role="status">{status}</p>
        <div className="buttons">
          <button type="button" className="btn btn-primary btn-small" onClick={() => go('clean', null)}>Done</button>
          {changedIds.length > 0 && changedIds.length < after.rows.length && (
            <button type="button" className="btn btn-small" onClick={() => showRows(changedIds, `Changed by ${STEP_NAMES[step.type].toLowerCase()}`)}>
              Show {number(changedIds.length)} changed
            </button>
          )}
          <button type="button" className="btn btn-small" onClick={() => { go('clean', null); changeFile('Remove a step', (item) => ({ ...item, steps: item.steps.filter((other) => other.id !== step.id) })); }}>Remove this step</button>
        </div>
        <span className="sr-only">{say(step, index)}</span>
      </Section>
    </>
  );
}
