import {
  DocumentFilter,
  languages,
  RelativePattern,
  TextDocument,
  Uri,
  workspace,
} from "vscode";

/**
 * @param exclude Glob patterns that are relative to each workspace folder, set to false to turn
 * them off. A pattern that matches a folder also excludes everything in it.
 * @returns A function that tells if a file is excluded
 */
export function createExcludeFilter(
  exclude: Record<string, boolean>,
): (file: string) => boolean {
  const filters: DocumentFilter[] = [];
  for (const folder of workspace.workspaceFolders ?? []) {
    for (const [key, isEnabled] of Object.entries(exclude)) {
      if (!isEnabled) continue;
      const pattern = key.replace(/^\/|\/$/g, ""); // "/legacy/" works in files.exclude too
      filters.push(
        { pattern: new RelativePattern(folder, pattern) },
        { pattern: new RelativePattern(folder, `${pattern}/**`) },
      );
    }
  }
  // VS Code has no function to match paths, but this one needs nothing else of the document
  return (file) =>
    languages.match(filters, { uri: Uri.file(file) } as TextDocument) > 0;
}
