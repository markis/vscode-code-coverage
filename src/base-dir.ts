import { existsSync } from "fs";
import { dirname, isAbsolute, join, normalize, sep } from "path";
import { RelativePattern, workspace, WorkspaceFolder } from "vscode";

// The directories that were found by searching, by report
const foundDirs = new Map<string, string>();

/**
 * Relative paths start at the directory the tests ran in. That is the workspace folder, unless
 * a directory closer to the report has more of its files, like a package in a monorepo. If none
 * of them has most of the files, the report may be stored outside of its package.
 */
export async function findBaseDir(
  folder: WorkspaceFolder,
  report: string,
  sourceFiles: string[],
): Promise<string> {
  const files = sourceFiles
    .filter((file) => !isAbsolute(file))
    .map((file) => normalize(file));
  const sample = files.slice(0, 50);
  const countFiles = (dir: string) =>
    sample.filter((file) => existsSync(join(dir, file))).length;
  const hasMostFiles = (dir: string) => countFiles(dir) * 2 > sample.length;

  const root = folder.uri.fsPath;
  let baseDir = root;
  let mostFound = countFiles(root);
  let dir = dirname(report);
  while (dir !== root && dir !== dirname(dir)) {
    const found = countFiles(dir);
    if (found > mostFound) {
      baseDir = dir;
      mostFound = found;
    }
    dir = dirname(dir);
  }
  if (hasMostFiles(baseDir)) return baseDir;

  // Don't search again on every reload if the last result still has all of the files
  const lastFound = foundDirs.get(report);
  if (lastFound && countFiles(lastFound) === sample.length) return lastFound;

  const dirs = await searchDirs(folder, report, files);
  const [first, second] = dirs.filter(({ dir }) => hasMostFiles(dir));
  if (!first) return baseDir;
  // The results of another package would be misleading, so don't guess
  if (first.found === second?.found && first.sameNames === second.sameNames) {
    return baseDir;
  }
  foundDirs.set(report, first.dir);
  return first.dir;
}

/**
 * Searches the workspace folder for directories that have some of the files. The one with the
 * most files comes first. A tie goes to the one named like the report's directory, e.g. apps/web
 * for coverage/apps/web/lcov.info.
 */
async function searchDirs(
  folder: WorkspaceFolder,
  report: string,
  files: string[],
): Promise<Array<{ dir: string; found: number; sameNames: number }>> {
  // Leave out the names that would mean something else in a glob pattern, and don't use too
  // many: VS Code finds nothing at all if the pattern is longer than about 5000 characters
  const names = files
    .filter((file) => !/^\.\.|[[\]{},*?]/.test(file))
    .slice(0, 20);
  if (!names.length) return [];

  const pattern = names.map((file) => file.split(sep).join("/")).join(",");
  const matches = await workspace.findFiles(
    new RelativePattern(folder, `**/{${pattern}}`),
    "**/node_modules/**",
  );
  const filesByDir = new Map<string, number>();
  for (const { fsPath } of matches) {
    for (const file of names) {
      if (!fsPath.endsWith(sep + file)) continue;
      const dir = fsPath.slice(0, -file.length - 1);
      filesByDir.set(dir, (filesByDir.get(dir) ?? 0) + 1);
    }
  }

  return Array.from(filesByDir, ([dir, found]) => ({
    dir,
    found,
    sameNames: countSameNames(dir, dirname(report)),
  })).sort((a, b) => b.found - a.found || b.sameNames - a.sameNames);
}

/** Counts the names that two paths have in common at the end. */
function countSameNames(a: string, b: string): number {
  const names = b.split(sep).reverse();
  const reversed = a.split(sep).reverse();
  const different = reversed.findIndex((name, i) => name !== names[i]);
  return different < 0 ? reversed.length : different;
}
