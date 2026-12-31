import { BranchCoverageInfo, LineCoverageInfo } from "./coverage-info";
import { LcovRecord } from "./parse-lcov";

/**
 * Counts the branches that weren't taken on each line, from the results of a file in one or
 * more reports. Lines without any are left out.
 *
 * Reports from the same tool usually have the same branches on a line, so they are added up.
 * Other tools use different ids, and tools based on V8 even do so in each run. Which branches
 * are the same isn't known then, so the report with the fewest uncovered ones counts.
 */
export function countUncoveredBranches(
  records: LcovRecord[],
): Map<number, number> {
  const branchLines = new Set<number>();
  for (const { branches } of records) {
    for (const { line } of branches) branchLines.add(line);
  }

  // How often each branch was taken, by line and by the ids of the branches on it
  const takenByLine = new Map<number, Map<string, number[]>>();
  for (const line of branchLines) takenByLine.set(line, new Map());
  for (const record of records) {
    if (!record.branches.length) continue; // not every tool reports them
    findBranches(record).forEach((branches, line) => {
      const takenByIds = takenByLine.get(line);
      const ids = branches.map(({ id }) => id).join();
      const taken = takenByIds?.get(ids);
      takenByIds?.set(
        ids,
        branches.map(({ hit }, i) => hit + (taken?.[i] ?? 0)),
      );
    });
  }

  const counts = new Map<number, number>();
  takenByLine.forEach((takenByIds, line) => {
    const uncovered = Array.from(
      takenByIds.values(),
      (taken) => taken.filter((hit) => hit === 0).length,
    );
    const count = uncovered.length ? Math.min(...uncovered) : 0;
    if (count) counts.set(line, count);
  });
  return counts;
}

/** The branches of the lines that ran, by line number. Many lines have none. */
function findBranches(record: LcovRecord): Map<number, BranchCoverageInfo[]> {
  const branchesByLine = new Map<number, BranchCoverageInfo[]>();
  const linesWithTakenBranch = new Set(
    record.branches.filter(({ hit }) => hit > 0).map(({ line }) => line),
  );
  // Sorting keeps the entry of a line in front of its branches
  const entries = [...record.lines, ...record.branches].sort(
    (a, b) => a.line - b.line,
  );
  let didRun = false;
  for (const entry of entries) {
    if (!isBranch(entry)) {
      didRun = entry.hit > 0;
      if (didRun) branchesByLine.set(entry.line, []);
    } else if (didRun || linesWithTakenBranch.has(entry.line)) {
      // A line without an entry is part of a statement that starts before it. Usually that is
      // the last one, but there can be a callback in between that didn't run.
      const branches = branchesByLine.get(entry.line) ?? [];
      branchesByLine.set(entry.line, branches);
      branches.push(entry);
    }
  }
  return branchesByLine;
}

function isBranch(
  entry: LineCoverageInfo | BranchCoverageInfo,
): entry is BranchCoverageInfo {
  return "id" in entry;
}
