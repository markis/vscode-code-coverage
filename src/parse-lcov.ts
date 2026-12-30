import { BranchCoverageInfo, LineCoverageInfo } from "./coverage-info";

export interface LcovRecord {
  file: string;
  lines: LineCoverageInfo[];
  branches: BranchCoverageInfo[];
}

// <line>,<block>,<branch>,<taken>. The branch can be text with commas in it, and taken is "-"
// if the condition was never evaluated.
const BRANCH = /^((\d+),\d+,.*),(\d+|-)$/;

/**
 * Reads the line and branch coverage of each source file in an lcov report. Entries that
 * aren't valid are skipped, so text that isn't a report has no records. So are the branches
 * for exceptions, which have an "e" before the block: compilers add those to most calls.
 */
export function parseLcov(report: string): LcovRecord[] {
  const records: LcovRecord[] = [];

  for (const entry of report.split("\n")) {
    const separator = entry.indexOf(":");
    const type = entry.slice(0, separator).trim().toUpperCase();
    const value = entry.slice(separator + 1).trim();

    if (type === "SF") {
      records.push({ file: value, lines: [], branches: [] });
    } else if (type === "DA") {
      const [line, hit] = value.split(",").map(Number);
      if (line >= 1 && hit >= 0) {
        records[records.length - 1]?.lines.push({ line, hit });
      }
    } else if (type === "BRDA") {
      const [, id, line, taken] = BRANCH.exec(value) ?? [];
      if (Number(line) >= 1) {
        const hit = taken === "-" ? 0 : Number(taken);
        records[records.length - 1]?.branches.push({
          line: Number(line),
          id,
          hit,
        });
      }
    }
  }

  return records;
}
