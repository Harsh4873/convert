import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode;
}

/** A label above a control, with its hint or error tied to it for screen readers. */
export function Field({ label, hint, error, className = '', children }: FieldProps) {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, ...(hint || error ? { 'aria-describedby': note } : {}), ...(error ? { 'aria-invalid': true as const } : {}) })}
      {error ? <p id={note} className="field-error" role="alert">{error}</p> : hint ? <p id={note} className="field-hint">{hint}</p> : null}
    </div>
  );
}

type TextProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'className'> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: string | null;
  wrap?: string;
};

export function TextField({ label, value, onChange, hint, error, wrap, ...rest }: TextProps) {
  return (
    <Field label={label} hint={hint} error={error} className={wrap}>
      {(props) => <input spellCheck={false} autoComplete="off" {...rest} {...props} className="input" value={value} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  );
}

export function SelectField({ label, value, onChange, hint, error, wrap, children, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'className'> & {
  label: string; value: string; onChange: (value: string) => void; hint?: ReactNode; error?: string | null; wrap?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error} className={wrap}>
      {(field) => <select {...rest} {...field} className="input" value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>}
    </Field>
  );
}

export function CheckField({ label, checked, onChange, hint, disabled }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}{hint && <small>{hint}</small>}</span>
    </label>
  );
}

/** A few choices side by side. Arrow keys move between them, as with any radio buttons. */
export function Choice<T extends string>({ label, value, onChange, options, hideLabel }: {
  label: string; value: T; onChange: (value: T) => void; options: ReadonlyArray<readonly [T, string]>; hideLabel?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="choice">
      <legend className={hideLabel ? 'sr-only' : 'choice-label'}>{label}</legend>
      <div className="choice-row">
        {options.map(([id, text]) => (
          <label key={id} className={id === value ? 'is-on' : ''}>
            <input type="radio" name={name} value={id} checked={id === value} onChange={() => onChange(id)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface Option { key: string; name: string }

export function ColumnSelect({ options, value, placeholder = 'Choose a column', ...rest }: { label: string; options: readonly Option[]; value: string; onChange: (key: string) => void; placeholder?: string; hint?: ReactNode; wrap?: string }) {
  const known = options.some((option) => option.key === value);
  return (
    <SelectField {...rest} value={known ? value : ''}>
      {!known && <option value="">{value ? `${value.includes(':') ? 'A column' : value} (not in this table)` : placeholder}</option>}
      {options.map((option) => <option key={option.key} value={option.key}>{option.name}</option>)}
    </SelectField>
  );
}

/** Tick one or more columns. With `all`, nothing ticked means every column. */
export function ColumnsPick({ label, options, value, onChange, all }: { label: string; options: readonly Option[]; value: readonly string[] | null; onChange: (keys: string[] | null) => void; all?: string }) {
  const chosen = new Set(value ?? []);
  return (
    <fieldset className="pick">
      <legend className="choice-label">{label}</legend>
      {all && <CheckField label={all} checked={value === null} onChange={(checked) => onChange(checked ? null : [])} />}
      {value !== null && (
        <div className="pick-list">
          {options.map((option) => (
            <CheckField
              key={option.key} label={option.name} checked={chosen.has(option.key)}
              onChange={(checked) => onChange(checked ? [...(value ?? []), option.key] : (value ?? []).filter((key) => key !== option.key))}
            />
          ))}
        </div>
      )}
    </fieldset>
  );
}
