const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  return table;
})();

export function checksum(bytes: Uint8Array, start = 0): number {
  let value = ~start;
  for (let index = 0; index < bytes.length; index += 1) value = TABLE[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
  return ~value >>> 0;
}

export interface ZipFile {
  name: string;
  parts: Iterable<string> | Uint8Array;
}

const canPress = () => {
  try { return Boolean(new CompressionStream('deflate-raw')); } catch { return false; }
};

/** The day and time in the form zip files use. */
const stamp = (when: Date | null) => (when
  ? [(when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()]
  : [0, 33]);

/** Pack files into one zip. Text is pressed as it is made, so a long sheet never sits in memory whole. */
export async function zip(files: readonly ZipFile[], type = 'application/zip', when: Date | null = null): Promise<Blob> {
  const encoder = new TextEncoder();
  const press = canPress();
  const [time, day] = stamp(when);
  const out: BlobPart[] = [];
  const index: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    let check = 0;
    let size = 0;
    let packed = 0;
    const body: Uint8Array[] = [];
    const pieces = function* pieces(): Generator<Uint8Array<ArrayBuffer>> {
      if (file.parts instanceof Uint8Array) { yield file.parts as Uint8Array<ArrayBuffer>; return; }
      let held = '';
      for (const part of file.parts) {
        held += part;
        if (held.length > 65_536) { yield encoder.encode(held); held = ''; }
      }
      if (held) yield encoder.encode(held);
    };
    if (press) {
      const stream = new CompressionStream('deflate-raw');
      const writer = stream.writable.getWriter();
      const reading = (async () => {
        const reader = stream.readable.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          body.push(value);
          packed += value.length;
        }
      })();
      for (const piece of pieces()) {
        check = checksum(piece, check);
        size += piece.length;
        await writer.write(piece);
      }
      await writer.close();
      await reading;
    } else {
      for (const piece of pieces()) { check = checksum(piece, check); size += piece.length; packed += piece.length; body.push(piece); }
    }
    const head = new DataView(new ArrayBuffer(30 + name.length));
    const fields = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x0800, true);
      view.setUint16(at + 4, press ? 8 : 0, true);
      view.setUint16(at + 6, time, true);
      view.setUint16(at + 8, day, true);
      view.setUint32(at + 10, check, true);
      view.setUint32(at + 14, packed, true);
      view.setUint32(at + 18, size, true);
      view.setUint16(at + 22, name.length, true);
    };
    head.setUint32(0, 0x04034b50, true);
    fields(head, 4);
    new Uint8Array(head.buffer).set(name, 30);
    out.push(head.buffer, ...(body as BlobPart[]));

    const entry = new DataView(new ArrayBuffer(46 + name.length));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    fields(entry, 6);
    entry.setUint32(42, offset, true);
    new Uint8Array(entry.buffer).set(name, 46);
    index.push(new Uint8Array(entry.buffer));
    offset += 30 + name.length + packed;
  }
  const length = index.reduce((sum, item) => sum + item.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, length, true);
  end.setUint32(16, offset, true);
  return new Blob([...out, ...(index as BlobPart[]), end.buffer], { type });
}

async function inflate(bytes: Uint8Array, format: CompressionFormat): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const gunzip = (buffer: ArrayBuffer) => inflate(new Uint8Array(buffer), 'gzip');

export interface Packed {
  names: string[];
  read: (name: string) => Promise<Uint8Array | null>;
}

const LARGEST = 1_500_000_000;

/** Look inside a zip. Files are only unpacked when asked for. */
export function unzip(buffer: ArrayBuffer): Packed {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let end = bytes.length - 22;
  while (end >= 0 && !(bytes[end] === 0x50 && view.getUint32(end, true) === 0x06054b50)) end -= 1;
  if (end < 0) throw new Error('This file is damaged or isn’t complete.');
  let count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  // Very large files keep these numbers in a longer record.
  if ((at === 0xffffffff || count === 0xffff) && end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const long = Number(view.getBigUint64(end - 12, true));
    if (long < 0 || long + 56 > bytes.length) throw new Error('This file is damaged or isn’t complete.');
    count = Number(view.getBigUint64(long + 32, true));
    at = Number(view.getBigUint64(long + 48, true));
  }
  const entries = new Map<string, { method: number; packed: number; size: number; at: number; locked: boolean }>();
  const decoder = new TextDecoder();
  for (let item = 0; item < count && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; item += 1) {
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const entry = { method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), at: view.getUint32(at + 42, true), locked: (view.getUint16(at + 8, true) & 1) === 1 };
    for (let extra = at + 46 + nameLength, stop = extra + extraLength; extra + 4 <= stop;) {
      const id = view.getUint16(extra, true);
      const length = view.getUint16(extra + 2, true);
      if (id === 1) {
        let field = extra + 4;
        for (const key of ['size', 'packed', 'at'] as const) if (entry[key] === 0xffffffff && field + 8 <= stop) { entry[key] = Number(view.getBigUint64(field, true)); field += 8; }
      }
      extra += 4 + length;
    }
    entries.set(name, entry);
    at += 46 + nameLength + extraLength + view.getUint16(at + 32, true);
  }
  return {
    names: [...entries.keys()],
    read: async (name) => {
      const entry = entries.get(name) ?? entries.get(name.replace(/^\//, ''));
      if (!entry) return null;
      if (entry.locked) throw new Error('This file has a password. Remove it first, then add the file again.');
      if (entry.size > LARGEST) throw new Error('This file is too large to open here.');
      if (entry.at < 0 || entry.at + 30 > bytes.length) throw new Error('This file is damaged or isn’t complete.');
      const from = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
      if (from + entry.packed > bytes.length) throw new Error('This file is damaged or isn’t complete.');
      const packed = bytes.subarray(from, from + entry.packed);
      if (entry.method === 0) return packed;
      if (entry.method !== 8) throw new Error('This file is packed in a way Convert can’t open.');
      return inflate(packed, 'deflate-raw');
    },
  };
}
