const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', deg: '°', times: '×', minus: '−', plusmn: '±', euro: '€', pound: '£', yen: '¥', cent: '¢', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', frac12: '½',
};

export const decodeEntities = (text: string) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, number: string, hex: string, name: string) => {
  if (name) return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? match;
  const code = number ? Number(number) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
});

const textOf = (html: string) => decodeEntities(html
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
  .replace(/\s+/g, ' ')
  .replace(/<br\b[^>]*>|<\/(?:p|div|li)>/gi, '\n')
  .replace(/<[^>]*>/g, ''))
  .split('\n').map((line) => line.replace(/[ \u00a0]+/g, ' ').trim()).filter(Boolean).join('\n');

const spanOf = (attributes: string, name: string) => Math.min(1000, Math.max(1, Number(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, 'i').exec(attributes)?.[1] ?? 1)));

export interface HtmlTable { name: string; rows: string[][]; names: boolean }

/** The tables in a web page or in something copied from one. A cell that spans several is repeated down, and blank across. */
export function tablesFromHtml(html: string): HtmlTable[] {
  const out: HtmlTable[] = [];
  for (const [, inside] of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows: string[][] = [];
    let held: Array<{ left: number; text: string } | undefined> = [];
    let names = false;
    for (const [, row] of inside.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/tr>|<tr\b|$)/gi)) {
      const cells: string[] = [];
      const next: typeof held = [];
      const takeHeld = () => {
        while (held[cells.length]) {
          const item = held[cells.length]!;
          if (item.left > 1) next[cells.length] = { left: item.left - 1, text: item.text };
          cells.push(item.text);
        }
      };
      let heads = 0;
      let count = 0;
      for (const [, tag, attributes, body] of row.matchAll(/<(t[hd])\b([^>]*)>([\s\S]*?)(?=<\/t[hd]>|<t[hd]\b|$)/gi)) {
        takeHeld();
        const text = textOf(body);
        const down = spanOf(attributes, 'rowspan');
        const across = spanOf(attributes, 'colspan');
        count += 1;
        if (tag.toLowerCase() === 'th') heads += 1;
        for (let index = 0; index < across; index += 1) {
          if (down > 1) next[cells.length] = { left: down - 1, text: index ? '' : text };
          cells.push(index ? '' : text);
        }
      }
      takeHeld();
      held = next;
      if (count === 0) continue;
      if (rows.length === 0) names = heads === count;
      rows.push(cells);
    }
    if (rows.length === 0) continue;
    const caption = /<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(inside);
    out.push({ name: caption ? textOf(caption[1]) : '', rows, names });
  }
  return out;
}
