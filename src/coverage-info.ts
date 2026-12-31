export interface LineCoverageInfo {
  hit: number;
  line: number;
}

export interface BranchCoverageInfo {
  hit: number;
  /** Not the same in reports from different tools */
  id: string;
  line: number;
}

export interface BranchCounts {
  found: number;
  hit: number;
}

export interface Coverage {
  lines: {
    found: number;
    hit: number;
    details: LineCoverageInfo[];
  };
  /** The branches of the lines that ran, by line number */
  branches: Map<number, BranchCounts>;
  /** When the newest report that covers the file was written, in milliseconds since 1970 */
  reportedAt: number;
}

/**
 * @returns The first and last line number of each block of adjacent uncovered lines,
 * e.g. [[1, 3], [5, 7], [9, 9]]. Line numbers start at 1.
 */
export function getUncoveredRanges(
  coverage: Coverage,
): Array<[number, number]> {
  const uncovered = coverage.lines.details
    .filter(({ hit }) => hit === 0)
    .map(({ line }) => line)
    .sort((a, b) => a - b);

  const ranges: Array<[number, number]> = [];
  for (const line of uncovered) {
    const last = ranges[ranges.length - 1];
    if (last && line === last[1] + 1) {
      last[1] = line;
    } else {
      ranges.push([line, line]);
    }
  }
  return ranges;
}
