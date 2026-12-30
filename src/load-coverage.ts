import { promises as fs } from "fs";
import { isAbsolute, join, relative, sep } from "path";
import { RelativePattern, Uri, workspace, WorkspaceFolder } from "vscode";
import { findBaseDir } from "./base-dir";
import { BranchCoverageInfo, Coverage } from "./coverage-info";
import { parseLcov } from "./parse-lcov";

export interface LoadedCoverage {
  /** The paths of the reports that were found */
  reports: string[];
  coverageByFile: Map<string, Coverage>;
}

interface FileHits {
  lines: Map<number, number>;
  branches: Map<string, BranchCoverageInfo>;
  reportedAt: number;
}

/**
 * Finds the reports in the workspace and combines them: a line or branch is covered if any
 * report covers it. Reports that can't be used are logged and don't affect the others.
 */
export async function loadCoverage(
  searchCriteria: string,
  log: (message: string) => void,
): Promise<LoadedCoverage> {
  const reports: string[] = [];
  const hitsByFile = new Map<string, FileHits>();

  for (const folder of workspace.workspaceFolders ?? []) {
    for (const report of await findReports(folder, searchCriteria)) {
      reports.push(report);
      try {
        const { mtimeMs } = await fs.stat(report);
        const records = parseLcov(await fs.readFile(report, "utf8"));
        if (!records.length) log(`${report} has no coverage data`);

        const baseDir = await findBaseDir(
          folder,
          report,
          records.map(({ file }) => file),
        );
        for (const { file, lines, branches } of records) {
          const path = isAbsolute(file) ? file : join(baseDir, file);
          // Uri.file() normalizes the path the way VS Code does for open documents
          const { fsPath } = Uri.file(path);
          const hits = hitsByFile.get(fsPath) ?? {
            lines: new Map(),
            branches: new Map(),
            reportedAt: 0,
          };
          hitsByFile.set(fsPath, hits);
          hits.reportedAt = Math.max(hits.reportedAt, mtimeMs);

          const linesNotRun = new Set<number>();
          for (const { line, hit } of lines) {
            hits.lines.set(line, (hits.lines.get(line) ?? 0) + hit);
            if (!hit) linesNotRun.add(line);
          }
          for (const branch of branches) {
            // Nothing is known about the branches of a line that didn't run
            if (linesNotRun.has(branch.line)) continue;
            const hit = (hits.branches.get(branch.id)?.hit ?? 0) + branch.hit;
            hits.branches.set(branch.id, { ...branch, hit });
          }
        }
      } catch (error) {
        log(`Couldn't read ${report}: ${error}`);
      }
    }
  }

  const coverageByFile = new Map<string, Coverage>();
  hitsByFile.forEach(({ lines, branches, reportedAt }, file) => {
    const details = Array.from(lines, ([line, hit]) => ({ line, hit }));
    const hit = details.filter((line) => line.hit > 0).length;
    coverageByFile.set(file, {
      lines: { found: details.length, hit, details },
      branches: Array.from(branches.values()),
      reportedAt,
    });
  });
  return { reports, coverageByFile };
}

export async function findReports(
  folder: WorkspaceFolder,
  searchCriteria: string,
): Promise<string[]> {
  const files = await workspace.findFiles(
    new RelativePattern(folder, searchCriteria),
    null, // coverage folders are often hidden with files.exclude
  );
  const paths = files.map((file) => file.fsPath);
  if (searchCriteria.includes("node_modules")) return paths;

  // Dependencies can ship their own reports
  return paths.filter(
    (path) =>
      !relative(folder.uri.fsPath, path).split(sep).includes("node_modules"),
  );
}
