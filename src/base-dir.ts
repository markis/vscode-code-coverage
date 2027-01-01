import { existsSync } from "fs";
import { dirname, isAbsolute, join, normalize, sep } from "path";
import { RelativePattern, workspace, WorkspaceFolder } from "vscode";

interface Candidate {
  dir: string;
  /** How many of the files it has */
  found: number;
  sameNames: number;
}

// Characters that mean something else in a glob pattern, like the brackets in [id].ts
const SPECIAL_CHARACTERS = /[[\]{},*?\\]/g;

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
  log: (message: string) => void,
): Promise<string> {
  const files = sourceFiles
    .filter((file) => !isAbsolute(file))
    .map((file) => normalize(file));
  const sample = files.slice(0, 50);
  const countFiles = (dir: string) =>
    sample.filter((file) => existsSync(join(dir, file))).length;
  const isMost = (found: number) => found * 2 > sample.length;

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
  if (isMost(mostFound)) return baseDir;

  // Don't search again on every reload if the last result still has all of the files
  const lastFound = foundDirs.get(report);
  if (lastFound && countFiles(lastFound) === sample.length) return lastFound;

  const candidates = (await searchDirs(folder, report, files))
    .slice(0, 20) // it takes time to check all of the files
    .map((candidate) => ({ ...candidate, found: countFiles(candidate.dir) }))
    .filter(({ found }) => isMost(found))
    .sort(compareCandidates);
  const [first] = candidates;
  if (!first) return baseDir;
  const best = candidates.filter((other) => !compareCandidates(first, other));
  if (best.length > 1) {
    // The results of another package would be misleading, so don't guess
    const [a, b] = best.map(({ dir }) => dir).sort();
    log(`${report} could belong to ${a} or ${b}`);
    return baseDir;
  }
  foundDirs.set(report, first.dir);
  return first.dir;
}

/**
 * The directory with the most files comes first. A tie goes to the one named like the report's
 * directory, e.g. apps/web for coverage/apps/web/lcov.info.
 */
function compareCandidates(a: Candidate, b: Candidate): number {
  return b.found - a.found || b.sameNames - a.sameNames;
}

/** Searches the workspace folder for directories that have some of the first files. */
async function searchDirs(
  folder: WorkspaceFolder,
  report: string,
  files: string[],
): Promise<Candidate[]> {
  // VS Code finds nothing at all if the pattern is longer than about 5000 characters
  const names = files.filter((file) => !file.startsWith("..")).slice(0, 20);
  if (!names.length) return [];

  // "?" stands for any character, so this can find other files, which are left out below
  const pattern = names
    .map((file) => file.split(sep).join("/").replace(SPECIAL_CHARACTERS, "?"))
    .join(",");
  const matches = await workspace.findFiles(
    new RelativePattern(folder, `**/{${pattern}}`),
    "**/{node_modules,.git}/**",
    // A report usually names far fewer files than this, and it's enough to find the folder
    1000,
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
  })).sort(compareCandidates);
}

/** Counts the names that two paths have in common at the end. */
function countSameNames(a: string, b: string): number {
  const names = b.split(sep).reverse();
  const reversed = a.split(sep).reverse();
  const different = reversed.findIndex((name, i) => name !== names[i]);
  return different < 0 ? reversed.length : different;
}
