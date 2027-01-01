import { useState } from 'react';
import type { Stats } from '../lib/columns';
import { count } from './parts';

/** How the values of a column are spread, from the lowest to the highest. */
export function Bars({ bars }: { bars: NonNullable<Stats['bars']> }) {
  const [on, setOn] = useState<number | null>(null);
  const most = Math.max(...bars.counts);
  const say = (index: number) => {
    const { from, to } = bars;
    return `${from[index] === to[index] ? from[index] : `${from[index]} to ${to[index]}`}: ${count(bars.counts[index], 'row')}`;
  };
  const tallest = bars.counts.indexOf(most);
  return (
    <figure className="bars">
      <div className="bars-plot" role="group" aria-label={`Value distribution; most values are at ${say(tallest)}.`} onPointerLeave={() => setOn(null)}>
        {bars.counts.map((value, index) => (
          <span
            key={bars.from[index] + String(index)} tabIndex={0} role="img" aria-label={say(index)}
            className={index === on ? 'is-on' : ''} onPointerEnter={() => setOn(index)} onFocus={() => setOn(index)} onBlur={() => setOn(null)} onClick={() => setOn(index)}
          >
            <i style={{ height: value > 0 ? `${Math.max(3, (value / most) * 100)}%` : 0 }} />
          </span>
        ))}
      </div>
      <figcaption>
        {on === null ? <><span>{bars.from[0]}</span><span>{bars.to[bars.to.length - 1]}</span></> : <span>{say(on)}</span>}
      </figcaption>
    </figure>
  );
}
