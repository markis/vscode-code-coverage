import { existsSync, promises as fs } from "fs";
import { isAbsolute, join, relative, sep } from "path";
import { RelativePattern, Uri, workspace, WorkspaceFolder } from "vscode";
import { findBaseDir } from "./base-dir";
import { countBranches } from "./count-branches";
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
 * report covers it. Reports that can't be used don't affect the others. Excluded files are left
 * out. The log tells why results may be missing.
 */
export async function loadCoverage(
  searchCriteria: string,
  log: (message: string) => void,
): Promise<LoadedCoverage> {
  const reports: string[] = [];
  const foldersWithoutReport: string[] = [];
  const hitsByFile = new Map<string, FileHits>();
  const isExcluded = createExcludeFilter();
  const excluded = new Set<string>();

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
          if (isExcluded(fsPath)) {
            excluded.add(fsPath);
            continue;
          }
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

  const [firstExcluded] = excluded;
  if (excluded.size === 1) {
    log(`Excluded ${firstExcluded}`);
  } else if (excluded.size) {
    log(`Excluded ${excluded.size} files, like ${firstExcluded}`);
  }

  const coverageByFile = new Map<string, Coverage>();
  hitsByFile.forEach(({ lines, records, reportedAt }, file) => {
    const details = Array.from(lines, ([line, hit]) => ({ line, hit }));
    const hit = details.filter((line) => line.hit > 0).length;
    coverageByFile.set(file, {
      lines: { found: details.length, hit, details },
      branches: countBranches(records),
      reportedAt,
    });
  });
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
  // Starting from the folder the pattern names keeps the search from walking the whole
  // workspace. files.exclude isn't used, because coverage folders are often hidden with it.
  const { dir, rest } = splitFixedDir(searchCriteria);
  const files = dir
    ? await workspace.findFiles(
        new RelativePattern(Uri.joinPath(folder.uri, dir), rest),
        null,
      )
    : await workspace.findFiles(
        new RelativePattern(folder, searchCriteria),
        // Any folder could hold reports, so dependencies and git data are left out. VS Code
        // applies files.exclude as well then.
        searchExclude(searchCriteria),
      );
  const paths = files.map((file) => file.fsPath);
  if (searchCriteria.includes("node_modules")) return paths;

  // Dependencies can ship their own reports
  return paths.filter(
    (path) =>
      !relative(folder.uri.fsPath, path).split(sep).includes("node_modules"),
  );
}

const SKIPPED_DIRS = ["node_modules", ".git"];

/** The folders that aren't searched for reports, unless the search pattern names them. */
export function searchExclude(searchCriteria: string): string | null {
  const segments = searchCriteria.split(/[\\/]/);
  const skipped = SKIPPED_DIRS.filter((dir) => !segments.includes(dir));
  if (!skipped.length) return null;
  return skipped.length === 1
    ? `**/${skipped[0]}/**`
    : `**/{${skipped.join(",")}}/**`;
}

/**
 * A pattern for the folders that can hold reports, like "{coverage,coverage/lcov}" for
 * "coverage/lcov/*.info". Folders are only listed up to the first glob character.
 * @returns undefined if reports are right in the workspace folder, or the first folder
 * is a glob, since then any folder could hold them
 */
/** Splits "coverage/**\/lcov.info" into the folders before the first glob and the rest. */
export function splitFixedDir(searchCriteria: string): {
  dir: string;
  rest: string;
} {
  const segments = searchCriteria.split(/[\\/]/);
  let fixed = 0;
  while (fixed < segments.length - 1 && !/[*?[\]{}]/.test(segments[fixed])) {
    fixed++;
  }
  return {
    dir: segments.slice(0, fixed).join("/"),
    rest: segments.slice(fixed).join("/"),
  };
}

export function reportFoldersPattern(
  searchCriteria: string,
): string | undefined {
  const dirs: string[] = [];
  const segments = searchCriteria.split(/[\\/]/).slice(0, -1);
  for (const segment of segments) {
    if (/[*?[\]{}]/.test(segment)) break;
    dirs.push(dirs.length ? `${dirs[dirs.length - 1]}/${segment}` : segment);
  }
  if (!dirs.length) return undefined;
  // Braces even around one folder, because a plain path gets a watcher of its own, which
  // stops working on some systems when the folder is moved away
  return `{${dirs.join(",")}}`;
}
