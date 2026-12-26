import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LeftOut, Why } from '../lib/read';

export const LINE = 24;
const TALLEST = 12_000_000;

export const WHY: Record<Why, string> = {
  skipped: 'Skipped', above: 'Above the table', comment: 'A comment', rule: 'Not a row', repeat: 'The names again', below: 'Below the table', unread: 'Didn’t fit',
};

/** The text as it came in, with the lines that aren't in the table marked. */
export function Lines({ lines, leftOut, names, spot, onSpot, label }: {
  lines: readonly string[]; leftOut: readonly LeftOut[]; names: number | null; spot: number | null; onSpot: (line: number) => void; label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [room, setRoom] = useState(600);
  const why = useMemo(() => new Map(leftOut.map((item) => [item.line, item.why])), [leftOut]);
  const widest = useMemo(() => Math.min(5000, lines.reduce((most, line) => Math.max(most, line.length), 0)), [lines]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const measure = () => { if (element.clientHeight > 0) setRoom(element.clientHeight); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const tall = lines.length * LINE;
  const height = Math.min(tall, TALLEST);
  const ratio = tall > height ? (tall - room) / (height - room) : 1;
  const first = Math.max(0, Math.floor((top * ratio) / LINE) - 8);
  const last = Math.min(lines.length, Math.ceil((top * ratio + room) / LINE) + 8);

  // Bring a line into view when something else points at it.
  useEffect(() => {
    const element = box.current;
    if (!element || spot === null) return;
    const place = (spot - 1) * LINE;
    if (place < element.scrollTop * ratio || place + LINE > element.scrollTop * ratio + room) {
      element.scrollTop = Math.max(0, (place - room / 3) / ratio);
      setTop(element.scrollTop);
    }
  }, [spot, ratio, room]);

  return (
    <div
      ref={box} className="lines" role="listbox" tabIndex={0} aria-label={label} aria-activedescendant={spot !== null && spot > first && spot <= last ? `line-${spot}` : undefined}
      onScroll={(event) => setTop(event.currentTarget.scrollTop)}
      onKeyDown={(event) => {
        const by = { ArrowDown: 1, ArrowUp: -1, PageDown: Math.floor(room / LINE), PageUp: -Math.floor(room / LINE) }[event.key];
        if (by === undefined || event.target !== event.currentTarget) return;
        event.preventDefault();
        onSpot(Math.min(lines.length, Math.max(1, (spot ?? 0) + by)));
      }}
    >
      <div role="presentation" style={{ position: 'relative', height, minWidth: `calc(${widest}ch + 220px)` }}>
        {Array.from({ length: Math.max(0, last - first) }, (_, offset) => {
          const line = first + offset + 1;
          const reason = why.get(line);
          return (
            <div
              key={line} id={`line-${line}`} role="option" aria-selected={line === spot} className={`line${reason ? ' is-out' : ''}${line === names ? ' is-names' : ''}${line === spot ? ' is-on' : ''}`}
              style={{ top: top + ((line - 1) * LINE - top * ratio), height: LINE }} onClick={() => onSpot(line)}
            >
              <span className="line-number">{line.toLocaleString('en-US')}</span>
              <span className="line-text">{lines[line - 1].slice(0, 5000)}</span>
              {(reason || line === names) && <span className="line-why">{reason ? WHY[reason] : 'Names'}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
