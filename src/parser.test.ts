import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PARSE_OPTIONS,
  coerceCellValue,
  inferColumnType,
  parseTextToSheet,
  sanitizeSheetName,
  serializeDelimited,
} from './parser';
import { buildXlsxBuffer } from './xlsxExport';

describe('convert txt parser', () => {
  it('auto-detects TSV and scientific notation columns', () => {
    const tsv = 'gene\tp_val\tcount\nRv0667\t2.1e-6\t12\nRv1908c\t1.3e-4\t8';
    const sheet = parseTextToSheet(tsv, 'results.tsv', DEFAULT_PARSE_OPTIONS, 's1', new Set());
    expect(sheet.detectedFormat).toBe('tsv');
    expect(sheet.columnTypes).toEqual(['text', 'scientific', 'integer']);
    expect(coerceCellValue('2.1e-6', 'scientific')).toBeCloseTo(2.1e-6, 10);
  });

  it('auto-detects whitespace-aligned Slurm tables and skips comments', () => {
    const txt = [
      '# header comment',
      'JobID     Name        State      Exit',
      '101       run_a       COMPLETED  0:0',
      '102       run_b       FAILED     1:0',
    ].join('\n');
    const sheet = parseTextToSheet(txt, 'slurm.out', DEFAULT_PARSE_OPTIONS, 's2', new Set());
    expect(sheet.detectedFormat).toBe('whitespace');
    expect(sheet.headers).toEqual(['JobID', 'Name', 'State', 'Exit']);
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.skippedLines).toBe(1);
  });

  it('strips markdown table separator rows', () => {
    const md = '| Item | Price |\n| --- | --- |\n| Eggs | $2.48 |\n| Milk | $3.79 |';
    const sheet = parseTextToSheet(md, 'table.md', DEFAULT_PARSE_OPTIONS, 's3', new Set());
    expect(sheet.detectedFormat).toBe('pipe');
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.columnTypes[1]).toBe('currency');
    expect(coerceCellValue('$2.48', 'currency')).toBeCloseTo(2.48, 2);
  });

  it('groups key-value blocks separated by blank lines', () => {
    const kv = 'Store: H-E-B\nTotal: $42.10\n\nStore: Costco\nTotal: $88.00';
    const sheet = parseTextToSheet(kv, 'log.txt', DEFAULT_PARSE_OPTIONS, 's4', new Set());
    expect(sheet.detectedFormat).toBe('keyvalue');
    expect(sheet.headers).toEqual(['Store', 'Total']);
    expect(sheet.rows).toHaveLength(2);
  });

  it('sanitizes Excel sheet names and preserves leading zeros on IDs', () => {
    const used = new Set<string>();
    expect(sanitizeSheetName('a/b:c?d*e[f]g.txt', used).length).toBeLessThanOrEqual(31);
    expect(sanitizeSheetName('a/b:c?d*e[f]g.txt', used).endsWith('_2')).toBe(true);
    expect(inferColumnType(['00412', '00891', '01234'])).toBe('text');
  });

  it('respects excluded columns when serializing CSV', () => {
    const sheet = parseTextToSheet('a,b,c\n1,2,3', 'x.csv', DEFAULT_PARSE_OPTIONS, 's5', new Set());
    sheet.includedColumns = [true, false, true];
    expect(serializeDelimited(sheet, ',')).toBe('a,c\n1,3');
  });

  it('generates a valid .xlsx workbook buffer with summary sheet', async () => {
    const sheet = parseTextToSheet('gene\tp_val\tcount\nRv0667\t2.1e-6\t12\nRv1908c\t1.3e-4\t8', 'results.tsv', DEFAULT_PARSE_OPTIONS, 's6', new Set());
    const buf = await buildXlsxBuffer({
      sheets: [sheet],
      combineIntoOneSheet: false,
      freezeHeader: true,
      autoFilter: true,
      includeSummary: true,
      headerTheme: 'cobalt',
    });
    const bytes = new Uint8Array(buf);
    expect(bytes.byteLength).toBeGreaterThan(2000);
    // XLSX is a ZIP container starting with PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
});
