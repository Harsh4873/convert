import ExcelJS from 'exceljs';
import { coerceCellValue, sanitizeSheetName, type ColumnType, type ParsedSheetData } from './parser';

export interface ExportWorkbookOptions {
  sheets: ParsedSheetData[];
  combineIntoOneSheet: boolean;
  freezeHeader: boolean;
  autoFilter: boolean;
  zebraStriping?: boolean;
  autoFitWidths?: boolean;
  includeSummary: boolean;
  headerTheme: 'cobalt' | 'slate' | 'emerald' | 'minimal';
}

const THEME_HEX = {
  cobalt: { fill: 'FF265C9E', font: 'FFFFFFFF' },
  slate: { fill: 'FF2B2D2F', font: 'FFFFFFFF' },
  emerald: { fill: 'FF1B7A54', font: 'FFFFFFFF' },
  minimal: { fill: 'FFEAECEF', font: 'FF171714' },
} as const;

function numFmtForType(t: ColumnType): string | undefined {
  switch (t) {
    case 'integer':
      return '#,##0';
    case 'decimal':
      return '#,##0.00##';
    case 'scientific':
      return '0.00E+00';
    case 'currency':
      return '$#,##0.00';
    case 'percent':
      return '0.0%';
    case 'date':
      return 'yyyy-mm-dd';
    default:
      return undefined;
  }
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function styleWorksheet(
  ws: ExcelJS.Worksheet,
  headers: string[],
  rows: string[][],
  types: ColumnType[],
  opts: ExportWorkbookOptions,
) {
  const headerColors = THEME_HEX[opts.headerTheme];
  const zebraEnabled = opts.zebraStriping ?? true;
  const autoFit = opts.autoFitWidths ?? true;

  const headerRow = ws.addRow(headers);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: headerColors.font }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: headerColors.fill } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FF808080' } },
    };
  });

  const colWidths = headers.map((h) => Math.max(12, Math.min(48, h.length + 4)));

  rows.forEach((rawRow, rIdx) => {
    const typedValues = headers.map((_, cIdx) => coerceCellValue(rawRow[cIdx] ?? '', types[cIdx] ?? 'text'));
    const row = ws.addRow(typedValues);
    const zebra = zebraEnabled && rIdx % 2 === 1;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const colIdx = colNumber - 1;
      const fmt = numFmtForType(types[colIdx] ?? 'text');
      if (fmt && (typeof cell.value === 'number' || cell.value instanceof Date)) {
        cell.numFmt = fmt;
      }
      if (zebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F7F5' } };
      }
      if (autoFit) {
        const len = String(rawRow[colIdx] ?? '').length;
        if (len + 3 > colWidths[colIdx]) {
          colWidths[colIdx] = Math.min(54, len + 3);
        }
      }
    });
  });

  colWidths.forEach((w, i) => {
    ws.getColumn(i + 1).width = autoFit ? w : 16;
  });

  if (opts.freezeHeader) {
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  if (opts.autoFilter && headers.length > 0) {
    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: Math.max(1, rows.length + 1), column: headers.length },
    };
  }
}

export async function buildXlsxBuffer(opts: ExportWorkbookOptions): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'harsh.bet/convert';
  wb.created = new Date();

  const usedNames = new Set<string>();
  const exportedSheets: Array<{ name: string; headers: string[]; rows: string[][]; types: ColumnType[] }> = [];

  if (opts.combineIntoOneSheet && opts.sheets.length > 1) {
    const unionHeaders: string[] = ['_source_file'];
    const headerTypes: ColumnType[] = ['text'];
    const seen = new Set<string>(['_source_file']);
    for (const s of opts.sheets) {
      s.headers.forEach((h, i) => {
        if (!s.includedColumns[i]) return;
        if (!seen.has(h)) {
          seen.add(h);
          unionHeaders.push(h);
          headerTypes.push(s.columnTypes[i] ?? 'text');
        }
      });
    }
    const mergedRows: string[][] = [];
    for (const s of opts.sheets) {
      const idxByName = new Map<string, number>();
      s.headers.forEach((h, i) => {
        if (s.includedColumns[i]) idxByName.set(h, i);
      });
      for (const r of s.rows) {
        mergedRows.push(unionHeaders.map((h) => {
          if (h === '_source_file') return s.sourceName;
          const idx = idxByName.get(h);
          return idx !== undefined ? (r[idx] ?? '') : '';
        }));
      }
    }
    const name = sanitizeSheetName('Combined', usedNames);
    const ws = wb.addWorksheet(name);
    styleWorksheet(ws, unionHeaders, mergedRows, headerTypes, opts);
    exportedSheets.push({ name, headers: unionHeaders, rows: mergedRows, types: headerTypes });
  } else {
    for (const s of opts.sheets) {
      const idxs = s.includedColumns.map((inc, i) => (inc ? i : -1)).filter((i) => i >= 0);
      if (idxs.length === 0) continue;
      const headers = idxs.map((i) => s.headers[i]);
      const types = idxs.map((i) => s.columnTypes[i] ?? 'text');
      const rows = s.rows.map((r) => idxs.map((i) => r[i] ?? ''));
      const name = sanitizeSheetName(s.sheetName, usedNames);
      const ws = wb.addWorksheet(name);
      styleWorksheet(ws, headers, rows, types, opts);
      exportedSheets.push({ name, headers, rows, types });
    }
  }

  if (opts.includeSummary && exportedSheets.length > 0) {
    const sumName = sanitizeSheetName('Summary', usedNames);
    const ws = wb.addWorksheet(sumName);
    const headerRow = ws.addRow(['Sheet', 'Column', 'Type', 'Rows', 'Missing', 'Min', 'Max', 'Mean', 'Median']);
    const hc = THEME_HEX[opts.headerTheme];
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: hc.font } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hc.fill } };
    });

    for (const sh of exportedSheets) {
      sh.headers.forEach((h, cIdx) => {
        const t = sh.types[cIdx];
        const vals = sh.rows.map((r) => (r[cIdx] ?? '').trim());
        const missing = vals.filter((v) => !v).length;
        const isNum = t === 'integer' || t === 'decimal' || t === 'scientific' || t === 'currency' || t === 'percent';
        let minV: number | string = '';
        let maxV: number | string = '';
        let meanV: number | string = '';
        let medV: number | string = '';
        if (isNum) {
          const nums = vals
            .filter(Boolean)
            .map((v) => coerceCellValue(v, t))
            .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
          if (nums.length > 0) {
            minV = Math.min(...nums);
            maxV = Math.max(...nums);
            meanV = nums.reduce((a, b) => a + b, 0) / nums.length;
            medV = median(nums);
          }
        }
        ws.addRow([sh.name, h, t, vals.length, missing, minV, maxV, meanV, medV]);
      });
    }
    [18, 22, 12, 9, 9, 14, 14, 14, 14].forEach((w, i) => {
      ws.getColumn(i + 1).width = w;
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  return await wb.xlsx.writeBuffer();
}
