import {
  DocumentFilter,
  languages,
  RelativePattern,
  TextDocument,
  Uri,
  workspace,
} from "vscode";
import {
  CONFIG_OPTION_EXCLUDE,
  CONFIG_SECTION_NAME,
} from "./extension-configuration";

/**
 * Reads the exclude setting of each workspace folder, with glob patterns that are relative to
 * the folder. A pattern that matches a folder also excludes everything in it.
 * @returns A function that tells if a file is excluded
 */
export function createExcludeFilter(): (file: string) => boolean {
  const filters: DocumentFilter[] = [];
  for (const folder of workspace.workspaceFolders ?? []) {
    const exclude = workspace
      .getConfiguration(CONFIG_SECTION_NAME, folder)
      .get<object>(CONFIG_OPTION_EXCLUDE);
    for (const [key, value] of Object.entries(exclude ?? {})) {
      // False turns off a pattern, and conditions like in files.exclude aren't supported
      if (value !== true) continue;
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
