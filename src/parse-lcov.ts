import { LineCoverageInfo } from "./coverage-info";

export interface LcovRecord {
  file: string;
  lines: LineCoverageInfo[];
}

/**
 * Reads the line coverage of each source file in an lcov report. Lines and entries that
 * aren't valid are skipped, so text that isn't a report has no records.
 */
export function parseLcov(report: string): LcovRecord[] {
  const records: LcovRecord[] = [];

  for (const entry of report.split("\n")) {
    const separator = entry.indexOf(":");
    const type = entry.slice(0, separator).trim().toUpperCase();
    const value = entry.slice(separator + 1).trim();

    if (type === "SF") {
      records.push({ file: value, lines: [] });
    } else if (type === "DA") {
      const [line, hit] = value.split(",").map(Number);
      if (line >= 1 && hit >= 0) {
        records[records.length - 1]?.lines.push({ line, hit });
      }
    }
  }

  return records;
}
