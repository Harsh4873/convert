export const ENCODINGS: ReadonlyArray<[string, string]> = [
  ['utf-8', 'UTF-8'], ['windows-1252', 'Western European'], ['windows-1250', 'Central European'], ['windows-1251', 'Cyrillic'],
  ['windows-1253', 'Greek'], ['windows-1254', 'Turkish'], ['shift_jis', 'Japanese'], ['gb18030', 'Chinese, simplified'], ['big5', 'Chinese, traditional'],
  ['euc-kr', 'Korean'], ['utf-16le', 'UTF-16'], ['utf-16be', 'UTF-16, big-endian'],
];

export interface Decoded { text: string; encoding: string; sure: boolean }

/** Terminal colors and other codes that aren't part of the text. */
// eslint-disable-next-line no-control-regex
const CODES = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\))/g;

export const cleanText = (text: string) => {
  const plain = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return plain.includes('\u001b') ? plain.replace(CODES, '') : plain;
};

/** Text without a mark at the start can still be UTF-16, which puts a zero in every other byte. */
function guessWide(bytes: Uint8Array): string | null {
  const size = Math.min(bytes.length, 2000);
  let even = 0;
  let odd = 0;
  for (let index = 0; index < size; index += 1) if (bytes[index] === 0) { if (index % 2) odd += 1; else even += 1; }
  if (odd > size * 0.2 && even < size * 0.05) return 'utf-16le';
  if (even > size * 0.2 && odd < size * 0.05) return 'utf-16be';
  return null;
}

/** Turn a file into text. Older programs save in other encodings, so `sure` says whether this one is a guess. */
export function decode(buffer: ArrayBuffer, chosen: string | null = null): Decoded {
  const bytes = new Uint8Array(buffer);
  const as = (encoding: string, sure: boolean): Decoded => ({ text: cleanText(new TextDecoder(encoding).decode(bytes)), encoding, sure });
  if (chosen) return as(chosen, true);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le', true);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be', true);
  const wide = guessWide(bytes);
  if (wide) return as(wide, true);
  try {
    return { text: cleanText(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), encoding: 'utf-8', sure: true };
  } catch {
    return as('windows-1252', false);
  }
}

/** Pictures, PDFs and other files that aren't text at all. */
export function looksBinary(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4000));
  if (bytes.length === 0 || guessWide(bytes) || (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return false;
  let odd = 0;
  for (const byte of bytes) if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13 && byte !== 12 && byte !== 27) odd += 1;
  return odd > bytes.length * 0.02;
}
