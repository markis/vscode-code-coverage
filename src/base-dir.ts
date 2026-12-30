import { existsSync } from "fs";
import { dirname, isAbsolute, join, normalize, sep } from "path";
import { RelativePattern, workspace, WorkspaceFolder } from "vscode";

/**
 * Relative paths start at the directory the tests ran in. That is the workspace folder, unless
 * a directory closer to the report has more of its files, like a package in a monorepo. If none
 * of them have any, the report may be stored outside of the package it belongs to.
 */
export async function findBaseDir(
  folder: WorkspaceFolder,
  report: string,
  sourceFiles: string[],
): Promise<string> {
  const files = sourceFiles
    .filter((file) => !isAbsolute(file))
    .slice(0, 50)
    .map((file) => normalize(file));
  const countFiles = (dir: string) =>
    files.filter((file) => existsSync(join(dir, file))).length;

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
  if (mostFound) return baseDir;
  return (await searchBaseDir(folder, report, files)) ?? baseDir;
}

/**
 * Searches the workspace folder for the directory that has the most of the files. A tie goes to
 * the one named like the report's directory, e.g. apps/web for coverage/apps/web/lcov.info.
 */
async function searchBaseDir(
  folder: WorkspaceFolder,
  report: string,
  files: string[],
): Promise<string | undefined> {
  // Leave out the names that would mean something else in a glob pattern
  const names = files.filter((file) => !/^\.\.|[[\]{},*?]/.test(file));
  if (!names.length) return undefined;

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

  const [first, second] = Array.from(filesByDir, ([dir, found]) => ({
    dir,
    found,
    sameNames: countSameNames(dir, dirname(report)),
  })).sort((a, b) => b.found - a.found || b.sameNames - a.sameNames);

  // The results of another package would be misleading, so don't guess
  const isTie =
    first?.found === second?.found && first?.sameNames === second?.sameNames;
  return isTie ? undefined : first.dir;
}

/** Counts the names that two paths have in common at the end. */
function countSameNames(a: string, b: string): number {
  const names = b.split(sep).reverse();
  const reversed = a.split(sep).reverse();
  const different = reversed.findIndex((name, i) => name !== names[i]);
  return different < 0 ? reversed.length : different;
}
