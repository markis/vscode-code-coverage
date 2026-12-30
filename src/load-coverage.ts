import { existsSync, promises as fs } from "fs";
import { dirname, isAbsolute, join, relative, sep } from "path";
import { RelativePattern, Uri, workspace, WorkspaceFolder } from "vscode";
import { Coverage } from "./coverage-info";
import { LcovRecord, parseLcov } from "./parse-lcov";

export interface LoadedCoverage {
  /** The paths of the reports that were found */
  reports: string[];
  coverageByFile: Map<string, Coverage>;
}

/**
 * Finds the reports in the workspace and combines them: a line is covered if any report
 * covers it. Reports that can't be used are logged and don't affect the others.
 */
export async function loadCoverage(
  searchCriteria: string,
  log: (message: string) => void,
): Promise<LoadedCoverage> {
  const reports: string[] = [];
  const hitsByFile = new Map<string, Map<number, number>>();
  const reportedAt = new Map<string, number>();

  for (const folder of workspace.workspaceFolders ?? []) {
    for (const report of await findReports(folder, searchCriteria)) {
      reports.push(report);
      try {
        const { mtimeMs } = await fs.stat(report);
        const records = parseLcov(await fs.readFile(report, "utf8"));
        if (!records.length) log(`${report} has no coverage data`);

        const baseDir = findBaseDir(folder.uri.fsPath, report, records);
        for (const { file, lines } of records) {
          const path = isAbsolute(file) ? file : join(baseDir, file);
          // Uri.file() normalizes the path the way VS Code does for open documents
          const { fsPath } = Uri.file(path);
          const hits = hitsByFile.get(fsPath) ?? new Map<number, number>();
          hitsByFile.set(fsPath, hits);
          reportedAt.set(
            fsPath,
            Math.max(mtimeMs, reportedAt.get(fsPath) ?? 0),
          );
          for (const { line, hit } of lines) {
            hits.set(line, (hits.get(line) ?? 0) + hit);
          }
        }
      } catch (error) {
        log(`Couldn't read ${report}: ${error}`);
      }
    }
  }

  const coverageByFile = new Map<string, Coverage>();
  hitsByFile.forEach((hits, file) => {
    const details = Array.from(hits, ([line, hit]) => ({ line, hit }));
    const hit = details.filter((line) => line.hit > 0).length;
    coverageByFile.set(file, {
      lines: { found: details.length, hit, details },
      reportedAt: reportedAt.get(file)!,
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

/**
 * Relative paths start at the directory the tests ran in. That is the workspace folder, unless
 * a directory closer to the report has more of its files, like a package in a monorepo.
 */
function findBaseDir(
  folder: string,
  report: string,
  records: LcovRecord[],
): string {
  const files = records
    .map(({ file }) => file)
    .filter((file) => !isAbsolute(file))
    .slice(0, 50);
  const countFiles = (dir: string) =>
    files.filter((file) => existsSync(join(dir, file))).length;

  let baseDir = folder;
  let mostFound = countFiles(folder);
  let dir = dirname(report);
  while (dir !== folder && dir !== dirname(dir)) {
    const found = countFiles(dir);
    if (found > mostFound) {
      baseDir = dir;
      mostFound = found;
    }
    dir = dirname(dir);
  }
  return baseDir;
}
