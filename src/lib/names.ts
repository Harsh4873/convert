export type Look = 'title' | 'sentence' | 'snake';

const INITIALS = new Set(['id', 'sku', 'url', 'ip', 'usd', 'eur', 'gbp', 'vat', 'zip', 'cpu', 'gpu', 'ram', 'kb', 'mb', 'gb', 'ms']);
const capital = (word: string) => word.replace(/\p{L}/u, (letter) => letter.toUpperCase());

/** The words in a name, however they were run together: unit_price, unitPrice and Unit-Price are all two. */
function wordsIn(name: string): string[] {
  const joined = /^\p{L}{2,}(?:-[\p{L}\d]{2,})+$/u.test(name) ? name.replace(/-/g, ' ') : name;
  return joined.replace(/(\p{Ll}|\d)(?=\p{Lu}\p{L})/gu, '$1 ').replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1 ').split(/[\s_]+/).filter(Boolean);
}

function rewrite(name: string, look: Look): string {
  const words = wordsIn(name.trim());
  if (look === 'snake') return words.join('_').replace(/[^\p{L}\p{M}\d]+/gu, '_').replace(/^_+|_+$/g, '').toLowerCase();
  const shouting = !/\p{Ll}/u.test(name) && (words.length > 1 || name.length > 4);
  return words.map((word, index) => {
    const bare = word.replace(/[^\p{L}]/gu, '');
    if (INITIALS.has(bare.toLowerCase())) return word.toUpperCase();
    // Something like NASA stays as it is, unless every word is written that way.
    if (!shouting && bare.length > 1 && bare === bare.toUpperCase()) return word;
    const low = shouting || /^\p{Lu}?\p{Ll}*$/u.test(bare) ? word.toLowerCase() : word;
    return look === 'title' || index === 0 ? capital(low) : low;
  }).join(' ');
}

/** Write every column's name the same way. Two that come out alike are told apart with a number. */
export function restyle(names: readonly string[], look: Look): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = rewrite(name, look) || name;
    let next = base;
    for (let number = 2; used.has(next.toLowerCase()); number += 1) next = `${base}${look === 'snake' ? '_' : ' '}${number}`;
    used.add(next.toLowerCase());
    return next;
  });
}
