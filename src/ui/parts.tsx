import { ChevronLeft } from 'lucide-react';
import { createContext, useContext, type ReactNode } from 'react';

export const number = (value: number) => value.toLocaleString('en-US');
export const count = (value: number, one: string, many = `${one}s`) => `${number(value)} ${value === 1 ? one : many}`;
export const list = (items: readonly string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] ?? '');

/** Titles follow on from the page's own title, or from a dialog's. */
const Level = createContext(2);
export const InDialog = ({ children }: { children: ReactNode }) => <Level.Provider value={3}>{children}</Level.Provider>;

/** One part of the side panel. */
export function Section({ title, note, action, children, className = '' }: { title?: string; note?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string }) {
  const Title = useContext(Level) === 2 ? 'h2' : 'h3';
  return (
    <section className={`section ${className}`}>
      {(title || action) && (
        <header className="section-head">
          {title && <Title>{title}</Title>}
          {action}
        </header>
      )}
      {note && <p className="section-note">{note}</p>}
      {children}
    </section>
  );
}

export function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" className="btn btn-quiet btn-small back" onClick={onClick}><ChevronLeft size={18} aria-hidden="true" />{children}</button>;
}

/** Pairs of a name and a figure. */
export function Facts({ items }: { items: ReadonlyArray<readonly [string, ReactNode] | null | false | undefined> }) {
  return (
    <dl className="facts">
      {items.flatMap((item) => (item ? [<div key={item[0]}><dt>{item[0]}</dt><dd>{item[1]}</dd></div>] : []))}
    </dl>
  );
}
