import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PARSE_OPTIONS,
  DEFAULT_TRANSFORMS,
  SAMPLE_OUTPUTS,
  applyHeaderTransform,
  applyTransforms,
  coerceCellValue,
  inferColumnType,
  parseTextToSheet,
  profileColumn,
  sanitizeSheetName,
  serializeDelimited,
  serializeJson,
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

  it('flattens JSONL event logs and preserves leading-zero IDs', () => {
    const sheet = parseTextToSheet(SAMPLE_OUTPUTS.jsonl.text, SAMPLE_OUTPUTS.jsonl.name, DEFAULT_PARSE_OPTIONS, 'sj', new Set());
    expect(sheet.detectedFormat).toBe('jsonl');
    expect(sheet.headers).toContain('metrics.reads');
    const idIdx = sheet.headers.indexOf('sample_id');
    expect(sheet.columnTypes[idIdx]).toBe('text');
  });

  it('sanitizes Excel sheet names and preserves leading zeros on IDs', () => {
    const used = new Set<string>();
    expect(sanitizeSheetName('a/b:c?d*e[f]g.txt', used).length).toBeLessThanOrEqual(31);
    expect(sanitizeSheetName('a/b:c?d*e[f]g.txt', used).endsWith('_2')).toBe(true);
    expect(inferColumnType(['00412', '00891', '01234'])).toBe('text');
  });

  it('respects excluded columns when serializing CSV and JSON', () => {
    const sheet = parseTextToSheet('a,b,c\n1,2,3', 'x.csv', DEFAULT_PARSE_OPTIONS, 's5', new Set());
    sheet.includedColumns = [true, false, true];
    expect(serializeDelimited(sheet, ',')).toBe('a,c\n1,3');
    const parsed = JSON.parse(serializeJson(sheet)) as Array<Record<string, unknown>>;
    expect(parsed).toEqual([{ a: 1, c: 3 }]);
  });

  it('applies non-destructive transforms: dedupe, drop/keep regex, replace, split, merge', () => {
    const base = parseTextToSheet(
      [
        'id,code,note',
        '1,0:1,NA',
        '2,1:0,keep_me',
        '2,1:0,keep_me',
        '3,0:0,drop_me',
      ].join('\n'),
      't.csv',
      DEFAULT_PARSE_OPTIONS,
      't1',
      new Set(),
    );
    const res = applyTransforms(base, {
      ...DEFAULT_TRANSFORMS,
      dedupeMode: 'all',
      dropPattern: 'drop_me',
      keepPattern: '^[12]\\t',
      keepUseRegex: true,
      findText: 'NA',
      replaceText: '',
      findCol: 2,
      splitCol: 1,
      splitDelim: ':',
      splitKeepOriginal: true,
      mergeColA: 0,
      mergeColB: 1,
      mergeSep: '-',
      mergeNewName: 'id_code',
    });
    expect(res.error).toBeNull();
    expect(res.removedByDrop).toBe(1);
    expect(res.removedByDedupe).toBe(1);
    expect(res.replacedCells).toBe(1);
    expect(res.splitAdded).toBe(2);
    expect(res.mergeAdded).toBe(1);
    expect(res.sheet.rows).toHaveLength(2);
    expect(res.sheet.headers).toEqual(['id', 'code', 'note', 'code_1', 'code_2', 'id_code']);
    expect(res.sheet.rows[0][2]).toBe('');
    expect(res.sheet.rows[0][5]).toBe('1-0:1');
  });

  it('profiles numeric and leading-zero columns accurately', () => {
    const profNum = profileColumn('score', 0, ['10', '20', '', '30'], 'integer');
    expect(profNum.missingCount).toBe(1);
    expect(profNum.missingPct).toBeCloseTo(25, 1);
    expect(profNum.min).toBe(10);
    expect(profNum.max).toBe(30);
    expect(profNum.mean).toBeCloseTo(20, 4);
    expect(profNum.median).toBeCloseTo(20, 4);

    const profId = profileColumn('zip', 1, ['00123', '00456', '00123'], 'auto');
    expect(profId.type).toBe('text');
    expect(profId.leadingZeroCount).toBe(3);
    expect(profId.uniqueCount).toBe(2);
  });

  it('transforms column headers in bulk', () => {
    expect(applyHeaderTransform('  First Name  ', 'trim')).toBe('First Name');
    expect(applyHeaderTransform('FirstName (USD)', 'snake')).toBe('first_name_usd');
    expect(applyHeaderTransform('dnds_diff_score', 'title')).toBe('Dnds Diff Score');
  });

  it('generates a valid .xlsx workbook buffer with summary sheet', async () => {
    const sheet = parseTextToSheet('gene\tp_val\tcount\nRv0667\t2.1e-6\t12\nRv1908c\t1.3e-4\t8', 'results.tsv', DEFAULT_PARSE_OPTIONS, 's6', new Set());
    const buf = await buildXlsxBuffer({
      sheets: [sheet],
      combineIntoOneSheet: false,
      freezeHeader: true,
      autoFilter: true,
      zebraStriping: true,
      autoFitWidths: true,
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
