// src/server/datasets.ts
// CSV parsing, schema validation, outlier/missing/duplicate detection (never auto-deletes rows).
import crypto from "node:crypto";
import type { ExperimentSchemaConfig } from "../db/schema.ts";

export function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

export function parseCsvText(csvText: string): {
  headers: string[];
  rows: Array<Record<string, unknown>>;
} {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error("CSV must include a header row and at least one data row.");
  }

  const splitCsvLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = splitCsvLine(lines[0]).map((h) => h.trim()).filter(Boolean);
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 1; i < Math.min(lines.length, 10001); i++) {
    const vals = splitCsvLine(lines[i]);
    const row: Record<string, unknown> = { __row_index: i };
    headers.forEach((h, idx) => {
      const raw = vals[idx] ?? "";
      if (raw === "") {
        row[h] = null;
      } else {
        const num = Number(raw);
        row[h] = Number.isFinite(num) && raw !== "" ? num : raw;
      }
    });
    rows.push(row);
  }
  return { headers, rows };
}

export interface DatasetValidationReport {
  row_count: number;
  missing_cells: Array<{ row_index: number; column: string }>;
  duplicate_row_indices: number[];
  outlier_flags: Array<{ row_index: number; column: string; value: number; z_score: number }>;
  range_violations: Array<{ row_index: number; column: string; value: number; bound: string }>;
  categorical_violations: Array<{ row_index: number; column: string; value: string }>;
  schema_matched_columns: string[];
  unmatched_schema_columns: string[];
}

export function validateDatasetRows(
  rows: Array<Record<string, unknown>>,
  schema: ExperimentSchemaConfig,
  columnMapping: Record<string, string> = {}
): DatasetValidationReport {
  const allVars = [...schema.independent_variables, ...schema.dependent_variables];
  const sampleKeys = rows.length > 0 ? Object.keys(rows[0]).filter((k) => k !== "__row_index") : [];
  const resolveCol = (varKey: string) => columnMapping[varKey] || varKey;

  const missingCells: DatasetValidationReport["missing_cells"] = [];
  const rangeViolations: DatasetValidationReport["range_violations"] = [];
  const categoricalViolations: DatasetValidationReport["categorical_violations"] = [];
  const seenSignatures = new Set<string>();
  const duplicateRowIndices: number[] = [];
  const outlierFlags: DatasetValidationReport["outlier_flags"] = [];

  const matched: string[] = [];
  const unmatched: string[] = [];
  for (const v of allVars) {
    const col = resolveCol(v.key);
    if (sampleKeys.includes(col)) matched.push(v.key);
    else unmatched.push(v.key);
  }

  // Row-wise checks
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowIdx = Number(row.__row_index ?? i + 1);
    const sigObj: Record<string, unknown> = {};
    for (const k of sampleKeys) sigObj[k] = row[k] ?? null;
    const sig = JSON.stringify(sigObj);
    if (seenSignatures.has(sig)) duplicateRowIndices.push(rowIdx);
    seenSignatures.add(sig);

    for (const col of sampleKeys) {
      if (row[col] === null || row[col] === undefined || row[col] === "") {
        missingCells.push({ row_index: rowIdx, column: col });
      }
    }

    for (const v of allVars) {
      const col = resolveCol(v.key);
      if (!sampleKeys.includes(col)) continue;
      const val = row[col];
      if (val === null || val === undefined || val === "") continue;
      if (v.variable_type === "numerical") {
        const num = Number(val);
        if (!Number.isFinite(num)) continue;
        if (v.min_value !== null && v.min_value !== undefined && num < v.min_value) {
          rangeViolations.push({ row_index: rowIdx, column: col, value: num, bound: `< ${v.min_value}` });
        }
        if (v.max_value !== null && v.max_value !== undefined && num > v.max_value) {
          rangeViolations.push({ row_index: rowIdx, column: col, value: num, bound: `> ${v.max_value}` });
        }
      } else if (v.allowed_values && v.allowed_values.length > 0) {
        const strVal = String(val);
        if (!v.allowed_values.includes(strVal)) {
          categoricalViolations.push({ row_index: rowIdx, column: col, value: strVal });
        }
      }
    }
  }

  // Statistical z-score outliers (> 2.5 sigma) across numeric columns
  for (const col of sampleKeys) {
    const numericEntries = rows
      .map((r, i) => ({ rowIdx: Number(r.__row_index ?? i + 1), val: Number(r[col]) }))
      .filter((e) => Number.isFinite(e.val) && rows[0][col] !== null);
    if (numericEntries.length < 5) continue;
    const mean = numericEntries.reduce((a, b) => a + b.val, 0) / numericEntries.length;
    const variance =
      numericEntries.reduce((a, b) => a + (b.val - mean) ** 2, 0) / numericEntries.length;
    const std = Math.sqrt(variance);
    if (std === 0) continue;
    for (const e of numericEntries) {
      const z = (e.val - mean) / std;
      if (Math.abs(z) >= 2.5) {
        outlierFlags.push({
          row_index: e.rowIdx,
          column: col,
          value: e.val,
          z_score: Number(z.toFixed(2)),
        });
      }
    }
  }

  return {
    row_count: rows.length,
    missing_cells: missingCells.slice(0, 100),
    duplicate_row_indices: duplicateRowIndices,
    outlier_flags: outlierFlags.slice(0, 100),
    range_violations: rangeViolations.slice(0, 100),
    categorical_violations: categoricalViolations.slice(0, 100),
    schema_matched_columns: matched,
    unmatched_schema_columns: unmatched,
  };
}
