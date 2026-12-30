import { existsSync, promises as fs } from "fs";
import { isAbsolute, join, relative, sep } from "path";
import { RelativePattern, Uri, workspace, WorkspaceFolder } from "vscode";
import { findBaseDir } from "./base-dir";
import { countUncoveredBranches } from "./count-branches";
import { Coverage } from "./coverage-info";
import { createExcludeFilter } from "./exclude";
import { LcovRecord, parseLcov } from "./parse-lcov";

export interface LoadedCoverage {
  /** The paths of the reports that were found */
  reports: string[];
  coverageByFile: Map<string, Coverage>;
}

interface FileHits {
  lines: Map<number, number>;
  records: LcovRecord[];
  reportedAt: number;
}

/**
 * Finds the reports in the workspace and combines them: a line or branch is covered if any
 * report covers it. Reports that can't be used don't affect the others. Files that match one
 * of the exclude patterns are left out. The log tells why results may be missing.
 */
export async function loadCoverage(
  searchCriteria: string,
  exclude: Record<string, boolean>,
  log: (message: string) => void,
): Promise<LoadedCoverage> {
  const reports: string[] = [];
  const foldersWithoutReport: string[] = [];
  const hitsByFile = new Map<string, FileHits>();

  for (const folder of workspace.workspaceFolders ?? []) {
    const found = await findReports(folder, searchCriteria);
    if (!found.length) foldersWithoutReport.push(folder.uri.fsPath);
    for (const report of found) {
      reports.push(report);
      try {
        const { mtimeMs } = await fs.stat(report);
        const records = parseLcov(await fs.readFile(report, "utf8"));
        if (!records.length) {
          log(`${report} has no coverage data`);
          continue;
        }

        const files = new Set<string>();
        const baseDir = await findBaseDir(
          folder,
          report,
          records.map(({ file }) => file),
          log,
        );
        for (const record of records) {
          const { file, lines } = record;
          const path = isAbsolute(file) ? file : join(baseDir, file);
          // Uri.file() normalizes the path the way VS Code does for open documents
          const { fsPath } = Uri.file(path);
          files.add(fsPath);
          const hits: FileHits = hitsByFile.get(fsPath) ?? {
            lines: new Map(),
            records: [],
            reportedAt: 0,
          };
          hitsByFile.set(fsPath, hits);
          hits.reportedAt = Math.max(hits.reportedAt, mtimeMs);
          hits.records.push(record);
          for (const { line, hit } of lines) {
            hits.lines.set(line, (hits.lines.get(line) ?? 0) + hit);
          }
        }
        log(describeReport(report, Array.from(files)));
      } catch (error) {
        log(`Couldn't read ${report}: ${error}`);
      }
    }
  }

  if (foldersWithoutReport.length) {
    const folders = foldersWithoutReport.join(", ");
    log(`No reports match ${searchCriteria} in ${folders}`);
  }

  const coverageByFile = new Map<string, Coverage>();
  const isExcluded = createExcludeFilter(exclude);
  const excluded: string[] = [];
  hitsByFile.forEach(({ lines, records, reportedAt }, file) => {
    if (isExcluded(file)) {
      excluded.push(file);
      return;
    }
    const details = Array.from(lines, ([line, hit]) => ({ line, hit }));
    const hit = details.filter((line) => line.hit > 0).length;
    coverageByFile.set(file, {
      lines: { found: details.length, hit, details },
      uncoveredBranches: countUncoveredBranches(records),
      reportedAt,
    });
  });
  if (excluded.length === 1) {
    log(`Excluded ${excluded[0]}`);
  } else if (excluded.length) {
    log(`Excluded ${excluded.length} files, like ${excluded[0]}`);
  }
  return { reports, coverageByFile };
}

function describeReport(report: string, files: string[]): string {
  const count = files.length === 1 ? "1 file" : `${files.length} files`;
  const loaded = `Loaded ${count} from ${report}`;
  // A few files are enough to notice paths that are wrong, and take less time
  const checked = files.slice(0, 50);
  const missing = checked.filter((file) => !existsSync(file));
  if (!missing.length) return loaded;
  if (missing.length === 1) return `${loaded}, but ${missing[0]} doesn't exist`;

  const all = checked.length < files.length ? "the first 50" : "them";
  return `${loaded}, but ${missing.length} of ${all} don't exist, like ${missing[0]}`;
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
